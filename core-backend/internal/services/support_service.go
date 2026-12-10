package services

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// Support ticket statuses: "open" waits on the support team, "answered" waits
// on the customer, "closed" is resolved (a new customer message reopens it).
const (
	SupportStatusOpen     = "open"
	SupportStatusAnswered = "answered"
	SupportStatusClosed   = "closed"

	SupportTeamName       = "Scrowpoint Support"
	maxSupportMessageLen  = 4000
	minSupportSessionLen  = 24
	maxSupportSessionLen  = 128
	supportPreviewLen     = 140
	supportWelcomeMessage = "Hi! Tell us what you need help with. Our support team reads every message and replies here. If you're signed in or leave your email, we'll also email you when we reply."
)

var (
	ErrSupportTicketNotFound  = errors.New("support ticket not found")
	ErrInvalidSupportSession  = errors.New("support session id must be 24-128 letters, numbers, '-' or '_'")
	ErrSupportMessageRequired = errors.New("support message text is required")
	ErrSupportMessageTooLong  = fmt.Errorf("support messages can be at most %d characters", maxSupportMessageLen)
	// ErrSupportConversationClosed: the chat has ended; the customer starts a
	// new one (staff can reopen it from the inbox).
	ErrSupportConversationClosed = errors.New("this chat has ended; start a new chat to keep talking to us")
	// ErrSupportConversationNotYours: the chat on this device belongs to a
	// different account (or to a guest while someone is signed in).
	ErrSupportConversationNotYours = errors.New("this chat belongs to another account; start a new chat")
	// ErrSupportAssignedElsewhere: another agent is answering this ticket.
	ErrSupportAssignedElsewhere = errors.New("another support agent is handling this ticket; take it over first")
	ErrSupportRatingNotAllowed  = errors.New("you can rate a chat once it has ended")
	ErrInvalidSupportRating     = fmt.Errorf("rating must be 1 to 5 and the comment at most %d characters", maxSupportRatingComment)
)

const maxSupportRatingComment = 1000

type CreateSupportTicketInput struct {
	SessionID      string `json:"sessionId"`
	UserID         string `json:"userId,omitempty"`
	UserEmail      string `json:"userEmail,omitempty"`
	UserName       string `json:"userName,omitempty"`
	OrderID        string `json:"orderId,omitempty"`
	Category       string `json:"category"`
	InitialMessage string `json:"message"`
	// SignedIn is set by the handler when the identity came from the session,
	// never from the request body.
	SignedIn bool `json:"-"`
}

type SendSupportMessageInput struct {
	SessionID string `json:"sessionId"`
	TicketID  string `json:"ticketId,omitempty"`
	UserID    string `json:"userId,omitempty"`
	UserEmail string `json:"userEmail,omitempty"`
	UserName  string `json:"userName,omitempty"`
	OrderID   string `json:"orderId,omitempty"`
	Category  string `json:"category,omitempty"`
	Text      string `json:"text"`
	SignedIn  bool   `json:"-"`
}

type SupportExchangeResponse struct {
	Ticket      *db.SupportTicket  `json:"ticket,omitempty"`
	UserMessage *db.SupportMessage `json:"userMessage"`
	// AgentReply is the automatic acknowledgement sent once, when a ticket is
	// opened. Later messages get no automatic reply; staff answer them.
	AgentReply *db.SupportMessage `json:"agentReply"`
	// NewTicket reports that this message opened the ticket.
	NewTicket bool `json:"-"`
}

// SupportTicketSummary is one row of the staff support inbox.
type SupportTicketSummary struct {
	db.SupportTicket
	LastMessage    string `json:"lastMessage"`
	LastSender     string `json:"lastSender"`
	MessageCount   int    `json:"messageCount"`
	CustomerWaited int64  `json:"customerWaitingSec"`
}

type SupportService struct {
	mu                sync.RWMutex
	ticketsByNumber   map[string]*db.SupportTicket
	ticketsBySession  map[string]*db.SupportTicket
	messagesBySession map[string][]*db.SupportMessage
	ticketSeq         int
}

func NewSupportService() *SupportService {
	return &SupportService{
		ticketsByNumber:   make(map[string]*db.SupportTicket),
		ticketsBySession:  make(map[string]*db.SupportTicket),
		messagesBySession: make(map[string][]*db.SupportMessage),
		ticketSeq:         4100,
	}
}

// ValidSupportSessionID reports whether id is long and random-looking enough to
// act as the private key of a support conversation.
func ValidSupportSessionID(id string) bool {
	if len(id) < minSupportSessionLen || len(id) > maxSupportSessionLen {
		return false
	}
	for _, r := range id {
		switch {
		case r >= 'a' && r <= 'z', r >= 'A' && r <= 'Z', r >= '0' && r <= '9', r == '-', r == '_':
		default:
			return false
		}
	}
	return true
}

func supportWelcome(sessionID string) db.SupportMessage {
	return db.SupportMessage{
		ID:         uuid.NewSHA1(uuid.NameSpaceOID, []byte("support-welcome:"+sessionID)),
		SessionID:  sessionID,
		Sender:     "agent",
		SenderName: SupportTeamName,
		Text:       supportWelcomeMessage,
		Time:       "",
	}
}

// customerCopy returns m without staff-only fields.
func customerCopy(m *db.SupportMessage) db.SupportMessage {
	out := *m
	out.StaffUserID = ""
	if out.Time == "" && !out.CreatedAt.IsZero() {
		out.Time = out.CreatedAt.Format("03:04 PM")
	}
	return out
}

// GetMessages returns a conversation for the customer who holds sessionID. A
// conversation that hasn't started yet shows the welcome message, which is not
// stored, so unknown session ids create nothing.
//
// viewerUserID is the signed-in user ("" for a guest). A conversation started
// while signed in is shown only to that account, and a guest conversation only
// while nobody is signed in, so a shared device never shows one person's chat
// to another. Someone else's conversation looks like a fresh chat.
func (s *SupportService) GetMessages(ctx context.Context, sessionID, viewerUserID string) ([]db.SupportMessage, *db.SupportTicket, error) {
	sessionID = strings.TrimSpace(sessionID)
	if !ValidSupportSessionID(sessionID) {
		return nil, nil, ErrInvalidSupportSession
	}
	s.mu.RLock()
	defer s.mu.RUnlock()

	out := []db.SupportMessage{supportWelcome(sessionID)}
	ticket := s.ticketsBySession[sessionID]
	if ticket != nil && !supportViewerOwns(ticket, viewerUserID) {
		return out, nil, nil
	}
	for _, m := range s.messagesBySession[sessionID] {
		if ticket != nil && m.TicketID != "" && m.TicketID != ticket.TicketNumber {
			continue
		}
		if m.TicketID == "" {
			continue // welcome messages stored by older versions
		}
		out = append(out, customerCopy(m))
	}

	var ticketCopy *db.SupportTicket
	if ticket != nil {
		tc := customerTicketCopy(ticket)
		ticketCopy = &tc
	}
	return out, ticketCopy, nil
}

func (s *SupportService) CreateTicket(ctx context.Context, in CreateSupportTicketInput) (*SupportExchangeResponse, error) {
	text := strings.TrimSpace(in.InitialMessage)
	if text == "" {
		category := strings.TrimSpace(in.Category)
		if category == "" {
			category = "general"
		}
		text = fmt.Sprintf("Support ticket opened under category: %s", category)
	}
	return s.SendMessage(ctx, SendSupportMessageInput{
		SessionID: in.SessionID,
		UserID:    in.UserID,
		UserEmail: in.UserEmail,
		UserName:  in.UserName,
		OrderID:   in.OrderID,
		Category:  in.Category,
		Text:      text,
		SignedIn:  in.SignedIn,
	})
}

// SendMessage adds a customer message, opening a ticket for the session if it
// has none. A closed chat is final for the customer: they start a new one.
func (s *SupportService) SendMessage(ctx context.Context, in SendSupportMessageInput) (*SupportExchangeResponse, error) {
	text := strings.TrimSpace(in.Text)
	if text == "" {
		return nil, ErrSupportMessageRequired
	}
	if utf8.RuneCountInString(text) > maxSupportMessageLen {
		return nil, ErrSupportMessageTooLong
	}
	sessionID := strings.TrimSpace(in.SessionID)
	if !ValidSupportSessionID(sessionID) {
		return nil, ErrInvalidSupportSession
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	now := time.Now()
	ticket, exists := s.ticketsBySession[sessionID]
	viewer := ""
	if in.SignedIn {
		viewer = strings.TrimSpace(in.UserID)
	}
	if exists && !supportViewerOwns(ticket, viewer) {
		return nil, ErrSupportConversationNotYours
	}
	if exists && ticket.Status == SupportStatusClosed {
		return nil, ErrSupportConversationClosed
	}
	newTicket := !exists
	if newTicket {
		category := strings.TrimSpace(in.Category)
		if category == "" {
			category = "general"
		}
		s.ticketSeq++
		ticket = &db.SupportTicket{
			ID:           uuid.New(),
			TicketNumber: fmt.Sprintf("SUP-%d", s.ticketSeq),
			SessionID:    sessionID,
			OrderID:      strings.TrimSpace(in.OrderID),
			Category:     category,
			CreatedAt:    now,
		}
		s.ticketsByNumber[ticket.TicketNumber] = ticket
		s.ticketsBySession[sessionID] = ticket
	}

	// The account's details stay current; a guest can only fill in what is blank.
	if in.SignedIn {
		ticket.SignedIn = true
		ticket.UserID = strings.TrimSpace(in.UserID)
		ticket.UserEmail = strings.TrimSpace(in.UserEmail)
		ticket.UserName = strings.TrimSpace(in.UserName)
	} else if !ticket.SignedIn {
		if ticket.UserEmail == "" {
			ticket.UserEmail = strings.TrimSpace(in.UserEmail)
		}
		if ticket.UserName == "" {
			ticket.UserName = strings.TrimSpace(in.UserName)
		}
	}
	if ticket.OrderID == "" {
		ticket.OrderID = strings.TrimSpace(in.OrderID)
	}
	ticket.Status = SupportStatusOpen
	ticket.UpdatedAt = now
	if ticket.WaitingSince == nil {
		waiting := now
		ticket.WaitingSince = &waiting
	}

	senderName := ticket.UserName
	if senderName == "" {
		senderName = "You"
	}
	userMsg := &db.SupportMessage{
		ID:         uuid.New(),
		TicketID:   ticket.TicketNumber,
		SessionID:  sessionID,
		Sender:     "user",
		SenderName: senderName,
		Text:       text,
		Time:       now.Format("03:04 PM"),
		CreatedAt:  now,
	}
	s.messagesBySession[sessionID] = append(s.messagesBySession[sessionID], userMsg)

	response := &SupportExchangeResponse{NewTicket: newTicket}
	if newTicket {
		ack := &db.SupportMessage{
			ID:         uuid.New(),
			TicketID:   ticket.TicketNumber,
			SessionID:  sessionID,
			Sender:     "agent",
			SenderName: SupportTeamName,
			Text:       supportAcknowledgement(ticket),
			Time:       now.Format("03:04 PM"),
			CreatedAt:  now.Add(time.Millisecond),
		}
		s.messagesBySession[sessionID] = append(s.messagesBySession[sessionID], ack)
		ackCopy := customerCopy(ack)
		response.AgentReply = &ackCopy
	}

	tc := customerTicketCopy(ticket)
	um := customerCopy(userMsg)
	response.Ticket = &tc
	response.UserMessage = &um
	return response, nil
}

func supportAcknowledgement(ticket *db.SupportTicket) string {
	reach := " Keep this chat open, or add your email so we can reach you."
	if ticket.UserEmail != "" {
		reach = fmt.Sprintf(" We'll also email %s when we reply.", ticket.UserEmail)
	}
	return fmt.Sprintf("Thanks, we've got your message. Your ticket number is %s. "+
		"A member of our support team will reply here as soon as possible.%s "+
		"If a problem with an order can't wait, you can also open a dispute from the order's escrow room.",
		ticket.TicketNumber, reach)
}

// ListTickets returns the staff inbox, newest activity first. status is one of
// open, answered, closed or all ("" means open).
// previewLocked returns the latest message a person wrote on this ticket (not
// the automatic acknowledgement, an agent message with no staff id),
// shortened, who wrote it, and how many messages the ticket has.
func (s *SupportService) previewLocked(ticket *db.SupportTicket) (text, sender string, count int) {
	for _, m := range s.messagesBySession[ticket.SessionID] {
		if m.TicketID != ticket.TicketNumber {
			continue
		}
		count++
		if m.Sender == "agent" && m.StaffUserID == "" {
			continue
		}
		text, sender = m.Text, m.Sender
	}
	if r := []rune(text); len(r) > supportPreviewLen {
		text = string(r[:supportPreviewLen]) + "…"
	}
	return text, sender, count
}

// SupportConversation is one chat in a customer's list of chats.
type SupportConversation struct {
	SessionID    string     `json:"sessionId"`
	TicketNumber string     `json:"ticketNumber"`
	Status       string     `json:"status"`
	CreatedAt    time.Time  `json:"createdAt"`
	UpdatedAt    time.Time  `json:"updatedAt"`
	ClosedAt     *time.Time `json:"closedAt,omitempty"`
	LastMessage  string     `json:"lastMessage"`
	LastSender   string     `json:"lastSender"`
	Rating       int        `json:"rating,omitempty"`
}

// MaxCustomerConversations caps a customer's chat list and the session ids a
// device may ask about.
const MaxCustomerConversations = 20

// CustomerConversations lists a customer's chats, newest first: every chat a
// signed-in account started (on any device), plus the chats whose session ids
// this device kept, where the viewer owns them (guests only see guest chats).
func (s *SupportService) CustomerConversations(viewerUserID string, sessionIDs []string) []SupportConversation {
	viewerUserID = strings.TrimSpace(viewerUserID)
	s.mu.RLock()
	defer s.mu.RUnlock()

	seen := map[string]bool{}
	var tickets []*db.SupportTicket
	add := func(t *db.SupportTicket) {
		if t != nil && !seen[t.SessionID] && supportViewerOwns(t, viewerUserID) {
			seen[t.SessionID] = true
			tickets = append(tickets, t)
		}
	}
	if viewerUserID != "" {
		for _, t := range s.ticketsBySession {
			if t.SignedIn && t.UserID == viewerUserID {
				add(t)
			}
		}
	}
	for i, id := range sessionIDs {
		if i >= MaxCustomerConversations {
			break
		}
		if id = strings.TrimSpace(id); ValidSupportSessionID(id) {
			add(s.ticketsBySession[id])
		}
	}

	sort.Slice(tickets, func(i, j int) bool { return ticketNewer(tickets[i], tickets[j]) })
	if len(tickets) > MaxCustomerConversations {
		tickets = tickets[:MaxCustomerConversations]
	}
	out := make([]SupportConversation, 0, len(tickets))
	for _, t := range tickets {
		text, sender, _ := s.previewLocked(t)
		out = append(out, SupportConversation{
			SessionID:    t.SessionID,
			TicketNumber: t.TicketNumber,
			Status:       t.Status,
			CreatedAt:    t.CreatedAt,
			UpdatedAt:    t.UpdatedAt,
			ClosedAt:     t.ClosedAt,
			LastMessage:  text,
			LastSender:   sender,
			Rating:       t.Rating,
		})
	}
	return out
}

func (s *SupportService) ListTickets(ctx context.Context, status string) []SupportTicketSummary {
	status = strings.TrimSpace(status)
	if status == "" {
		status = SupportStatusOpen
	}
	s.mu.RLock()
	defer s.mu.RUnlock()

	now := time.Now()
	out := make([]SupportTicketSummary, 0, len(s.ticketsByNumber))
	for _, ticket := range s.ticketsByNumber {
		if status != "all" && ticket.Status != status {
			continue
		}
		summary := SupportTicketSummary{SupportTicket: *ticket}
		summary.Activity = nil // the list stays light; the thread has the history
		summary.LastMessage, summary.LastSender, summary.MessageCount = s.previewLocked(ticket)
		if ticket.Status == SupportStatusOpen && ticket.WaitingSince != nil {
			summary.CustomerWaited = int64(now.Sub(*ticket.WaitingSince).Seconds())
		}
		out = append(out, summary)
	}
	sort.Slice(out, func(i, j int) bool { return ticketNewer(&out[i].SupportTicket, &out[j].SupportTicket) })
	return out
}

// GetTicketThread returns a ticket and its messages for staff.
func (s *SupportService) GetTicketThread(ctx context.Context, ticketNumber string) (*db.SupportTicket, []db.SupportMessage, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	ticket, ok := s.ticketsByNumber[strings.ToUpper(strings.TrimSpace(ticketNumber))]
	if !ok {
		return nil, nil, ErrSupportTicketNotFound
	}
	messages := make([]db.SupportMessage, 0)
	for _, m := range s.messagesBySession[ticket.SessionID] {
		if m.TicketID == ticket.TicketNumber {
			messages = append(messages, *m)
		}
	}
	tc := staffTicketCopy(ticket)
	return &tc, messages, nil
}

// isOwnTicket reports whether the signed-in account that opened the ticket is
// this staff member. A guest's ticket is never "own": a guest can type any
// email, so only the signed-in account id counts.
func isOwnTicket(ticket *db.SupportTicket, staffID uuid.UUID) bool {
	return ticket.SignedIn && ticket.UserID != "" && ticket.UserID == staffID.String()
}

// ReplyAsStaff adds a support team reply to a ticket. Only the assigned agent
// can reply; an unassigned ticket is assigned to whoever replies first, so two
// agents never answer the same customer at once.
func (s *SupportService) ReplyAsStaff(ctx context.Context, ticketNumber string, staffID uuid.UUID, staffName, text string) (*db.SupportTicket, *db.SupportMessage, error) {
	text = strings.TrimSpace(text)
	if text == "" {
		return nil, nil, ErrSupportMessageRequired
	}
	if utf8.RuneCountInString(text) > maxSupportMessageLen {
		return nil, nil, ErrSupportMessageTooLong
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	ticket, ok := s.ticketsByNumber[strings.ToUpper(strings.TrimSpace(ticketNumber))]
	if !ok {
		return nil, nil, ErrSupportTicketNotFound
	}
	if isOwnTicket(ticket, staffID) {
		return nil, nil, ErrOwnTicket
	}
	if ticket.Status == SupportStatusClosed {
		return nil, nil, ErrSupportConversationClosed
	}
	if ticket.AssignedTo != "" && ticket.AssignedTo != staffID.String() {
		return nil, nil, ErrSupportAssignedElsewhere
	}
	now := time.Now()
	if ticket.AssignedTo == "" {
		assignTicket(ticket, now, staffID, staffName)
		recordTicketEvent(ticket, now, staffID, staffName, "assigned to themselves by replying")
	}
	name := SupportTeamName
	if first := strings.Fields(strings.TrimSpace(staffName)); len(first) > 0 {
		name = first[0] + " · " + SupportTeamName
	}
	reply := &db.SupportMessage{
		ID:          uuid.New(),
		TicketID:    ticket.TicketNumber,
		SessionID:   ticket.SessionID,
		Sender:      "agent",
		SenderName:  name,
		StaffUserID: staffID.String(),
		Text:        text,
		Time:        now.Format("03:04 PM"),
		CreatedAt:   now,
	}
	s.messagesBySession[ticket.SessionID] = append(s.messagesBySession[ticket.SessionID], reply)
	ticket.Status = SupportStatusAnswered
	ticket.ClosedAt = nil
	ticket.WaitingSince = nil
	ticket.UpdatedAt = now
	recordTicketEvent(ticket, now, staffID, staffName, "replied")
	tc, rc := staffTicketCopy(ticket), *reply
	return &tc, &rc, nil
}

// SetTicketClosed closes a ticket, or reopens it for the support team, and
// records which staff member did it.
func (s *SupportService) SetTicketClosed(ctx context.Context, ticketNumber string, closed bool, staffID uuid.UUID, staffName string) (*db.SupportTicket, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	ticket, ok := s.ticketsByNumber[strings.ToUpper(strings.TrimSpace(ticketNumber))]
	if !ok {
		return nil, ErrSupportTicketNotFound
	}
	if isOwnTicket(ticket, staffID) {
		return nil, ErrOwnTicket
	}
	now := time.Now()
	if closed {
		ticket.Status = SupportStatusClosed
		ticket.ClosedAt = &now
		ticket.ClosedBy = "staff"
		ticket.WaitingSince = nil
	} else {
		ticket.Status = SupportStatusOpen
		ticket.ClosedAt = nil
		ticket.ClosedBy = ""
		ticket.WaitingSince = &now
	}
	ticket.UpdatedAt = now
	action := "reopened"
	if closed {
		action = "closed"
	}
	recordTicketEvent(ticket, now, staffID, staffName, action)
	tc := staffTicketCopy(ticket)
	return &tc, nil
}

// maxTicketEvents bounds a ticket's activity history.
const maxTicketEvents = 200

func recordTicketEvent(ticket *db.SupportTicket, at time.Time, staffID uuid.UUID, staffName, action string) {
	name := strings.TrimSpace(staffName)
	if name == "" {
		name = SupportTeamName
	}
	ticket.Activity = append(ticket.Activity, db.SupportTicketEvent{
		At: at, StaffID: staffID.String(), StaffName: name, Action: action,
	})
	if extra := len(ticket.Activity) - maxTicketEvents; extra > 0 {
		ticket.Activity = append([]db.SupportTicketEvent(nil), ticket.Activity[extra:]...)
	}
}

// staffTicketCopy copies a ticket, including its own copy of the activity.
func staffTicketCopy(ticket *db.SupportTicket) db.SupportTicket {
	tc := *ticket
	tc.Activity = append([]db.SupportTicketEvent(nil), ticket.Activity...)
	return tc
}

// customerTicketCopy copies a ticket without the staff activity, which names
// staff members and is not for customers.
func customerTicketCopy(ticket *db.SupportTicket) db.SupportTicket {
	tc := *ticket
	tc.Activity = nil
	tc.AssignedTo, tc.AssignedName, tc.AssignedAt = "", "", nil
	tc.RatedStaffID, tc.RatedStaffName = "", ""
	return tc
}

// supportViewerOwns reports whether the viewer (a user id, or "" for a guest)
// may see and write to the conversation.
func supportViewerOwns(ticket *db.SupportTicket, viewerUserID string) bool {
	viewerUserID = strings.TrimSpace(viewerUserID)
	if ticket.SignedIn && ticket.UserID != "" {
		return viewerUserID == ticket.UserID
	}
	return viewerUserID == ""
}

func assignTicket(ticket *db.SupportTicket, at time.Time, staffID uuid.UUID, staffName string) {
	name := strings.TrimSpace(staffName)
	if name == "" {
		name = SupportTeamName
	}
	ticket.AssignedTo = staffID.String()
	ticket.AssignedName = name
	assigned := at
	ticket.AssignedAt = &assigned
}

// recordCustomerEvent adds something the customer did to the staff activity.
func recordCustomerEvent(ticket *db.SupportTicket, at time.Time, action string) {
	ticket.Activity = append(ticket.Activity, db.SupportTicketEvent{At: at, StaffName: "Customer", Action: action})
	if extra := len(ticket.Activity) - maxTicketEvents; extra > 0 {
		ticket.Activity = append([]db.SupportTicketEvent(nil), ticket.Activity[extra:]...)
	}
}

func (s *SupportService) customerTicket(sessionID, viewerUserID string) (*db.SupportTicket, error) {
	sessionID = strings.TrimSpace(sessionID)
	if !ValidSupportSessionID(sessionID) {
		return nil, ErrInvalidSupportSession
	}
	ticket, ok := s.ticketsBySession[sessionID]
	if !ok {
		return nil, ErrSupportTicketNotFound
	}
	if !supportViewerOwns(ticket, viewerUserID) {
		return nil, ErrSupportConversationNotYours
	}
	return ticket, nil
}

// EndConversation lets the customer close their chat. Ending a chat that has
// already ended changes nothing.
func (s *SupportService) EndConversation(ctx context.Context, sessionID, viewerUserID string) (*db.SupportTicket, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	ticket, err := s.customerTicket(sessionID, viewerUserID)
	if err != nil {
		return nil, err
	}
	if ticket.Status != SupportStatusClosed {
		now := time.Now()
		ticket.Status = SupportStatusClosed
		ticket.ClosedAt = &now
		ticket.ClosedBy = "customer"
		ticket.WaitingSince = nil
		ticket.UpdatedAt = now
		recordCustomerEvent(ticket, now, "ended the chat")
	}
	tc := customerTicketCopy(ticket)
	return &tc, nil
}

// RateConversation stores the customer's 1–5 rating of an ended chat. It counts
// for the agent the ticket was assigned to, or else the last agent who
// replied. Rating again replaces the earlier rating.
func (s *SupportService) RateConversation(ctx context.Context, sessionID, viewerUserID string, rating int, comment string) (*db.SupportTicket, error) {
	comment = strings.TrimSpace(comment)
	if rating < 1 || rating > 5 || utf8.RuneCountInString(comment) > maxSupportRatingComment {
		return nil, ErrInvalidSupportRating
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	ticket, err := s.customerTicket(sessionID, viewerUserID)
	if err != nil {
		return nil, err
	}
	if ticket.Status != SupportStatusClosed {
		return nil, ErrSupportRatingNotAllowed
	}
	staffID, staffName := ticket.AssignedTo, ticket.AssignedName
	if staffID == "" {
		msgs := s.messagesBySession[ticket.SessionID]
		for i := len(msgs) - 1; i >= 0; i-- {
			if m := msgs[i]; m.TicketID == ticket.TicketNumber && m.StaffUserID != "" {
				staffID = m.StaffUserID
				staffName = strings.TrimSuffix(m.SenderName, " · "+SupportTeamName)
				break
			}
		}
	}
	now := time.Now()
	ticket.Rating = rating
	ticket.RatingComment = comment
	ticket.RatedAt = &now
	ticket.RatedStaffID = staffID
	ticket.RatedStaffName = staffName
	recordCustomerEvent(ticket, now, fmt.Sprintf("rated the chat %d/5", rating))
	tc := customerTicketCopy(ticket)
	return &tc, nil
}

// Ticket assignment actions.
const (
	SupportAssignClaim   = "claim"
	SupportAssignRelease = "release"
)

// AssignTicket lets an agent claim a ticket (taking it over if another agent
// had it) or release one they hold. Every change is in the ticket's activity.
func (s *SupportService) AssignTicket(ctx context.Context, ticketNumber, action string, staffID uuid.UUID, staffName string) (*db.SupportTicket, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	ticket, ok := s.ticketsByNumber[strings.ToUpper(strings.TrimSpace(ticketNumber))]
	if !ok {
		return nil, ErrSupportTicketNotFound
	}
	if isOwnTicket(ticket, staffID) {
		return nil, ErrOwnTicket
	}
	now := time.Now()
	me := staffID.String()
	switch action {
	case SupportAssignClaim:
		switch ticket.AssignedTo {
		case me:
			// already theirs
		case "":
			assignTicket(ticket, now, staffID, staffName)
			recordTicketEvent(ticket, now, staffID, staffName, "assigned to themselves")
		default:
			previous := ticket.AssignedName
			assignTicket(ticket, now, staffID, staffName)
			recordTicketEvent(ticket, now, staffID, staffName, "took over from "+previous)
		}
	case SupportAssignRelease:
		if ticket.AssignedTo != "" && ticket.AssignedTo != me {
			return nil, ErrSupportAssignedElsewhere
		}
		if ticket.AssignedTo == me {
			ticket.AssignedTo, ticket.AssignedName, ticket.AssignedAt = "", "", nil
			recordTicketEvent(ticket, now, staffID, staffName, "released the ticket")
		}
	default:
		return nil, fmt.Errorf("action must be %q or %q", SupportAssignClaim, SupportAssignRelease)
	}
	ticket.UpdatedAt = now
	tc := staffTicketCopy(ticket)
	return &tc, nil
}

// SupportAgentRating is one agent's customer ratings.
type SupportAgentRating struct {
	StaffID   string                 `json:"staffId"`
	StaffName string                 `json:"staffName"`
	Count     int                    `json:"count"`
	Average   float64                `json:"average"`
	Recent    []SupportRatingComment `json:"recent"`
}

type SupportRatingComment struct {
	TicketNumber string    `json:"ticketNumber"`
	Rating       int       `json:"rating"`
	Comment      string    `json:"comment,omitempty"`
	RatedAt      time.Time `json:"ratedAt"`
}

const supportRecentRatings = 5

// RatingsSummary returns each agent's ratings, best average first. With
// onlyStaffID set, it returns just that agent's.
func (s *SupportService) RatingsSummary(ctx context.Context, onlyStaffID string) []SupportAgentRating {
	s.mu.RLock()
	defer s.mu.RUnlock()
	byStaff := map[string]*SupportAgentRating{}
	totals := map[string]int{}
	for _, t := range s.ticketsByNumber {
		if t.Rating == 0 || t.RatedStaffID == "" || t.RatedAt == nil {
			continue
		}
		if onlyStaffID != "" && t.RatedStaffID != onlyStaffID {
			continue
		}
		agent := byStaff[t.RatedStaffID]
		if agent == nil {
			agent = &SupportAgentRating{StaffID: t.RatedStaffID, StaffName: t.RatedStaffName}
			byStaff[t.RatedStaffID] = agent
		}
		agent.Count++
		totals[t.RatedStaffID] += t.Rating
		agent.Recent = append(agent.Recent, SupportRatingComment{
			TicketNumber: t.TicketNumber, Rating: t.Rating, Comment: t.RatingComment, RatedAt: *t.RatedAt,
		})
	}
	out := make([]SupportAgentRating, 0, len(byStaff))
	for id, agent := range byStaff {
		agent.Average = float64(totals[id]) / float64(agent.Count)
		sort.Slice(agent.Recent, func(i, j int) bool { return agent.Recent[i].RatedAt.After(agent.Recent[j].RatedAt) })
		if len(agent.Recent) > supportRecentRatings {
			agent.Recent = agent.Recent[:supportRecentRatings]
		}
		out = append(out, *agent)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Average != out[j].Average {
			return out[i].Average > out[j].Average
		}
		return out[i].Count > out[j].Count
	})
	return out
}

// ticketNewer orders tickets most recently updated first. Tickets updated at
// the same instant (the map they come from has no order) are ordered by when
// they were opened, then by session id, so the list never shuffles.
func ticketNewer(a, b *db.SupportTicket) bool {
	if !a.UpdatedAt.Equal(b.UpdatedAt) {
		return a.UpdatedAt.After(b.UpdatedAt)
	}
	if !a.CreatedAt.Equal(b.CreatedAt) {
		return a.CreatedAt.After(b.CreatedAt)
	}
	return a.SessionID > b.SessionID
}
