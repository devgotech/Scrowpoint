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
)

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
func (s *SupportService) GetMessages(ctx context.Context, sessionID string) ([]db.SupportMessage, *db.SupportTicket, error) {
	sessionID = strings.TrimSpace(sessionID)
	if !ValidSupportSessionID(sessionID) {
		return nil, nil, ErrInvalidSupportSession
	}
	s.mu.RLock()
	defer s.mu.RUnlock()

	out := []db.SupportMessage{supportWelcome(sessionID)}
	ticket := s.ticketsBySession[sessionID]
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
// has none and reopening it if it was answered or closed.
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

	// A signed-in identity always wins; a guest can only fill in what is blank.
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
	ticket.ClosedAt = nil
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
		for _, m := range s.messagesBySession[ticket.SessionID] {
			if m.TicketID != ticket.TicketNumber {
				continue
			}
			summary.MessageCount++
			// The preview shows the latest message a person wrote, not the
			// automatic acknowledgement (an agent message with no staff id).
			if m.Sender == "agent" && m.StaffUserID == "" {
				continue
			}
			summary.LastMessage = m.Text
			summary.LastSender = m.Sender
		}
		if r := []rune(summary.LastMessage); len(r) > supportPreviewLen {
			summary.LastMessage = string(r[:supportPreviewLen]) + "…"
		}
		if ticket.Status == SupportStatusOpen && ticket.WaitingSince != nil {
			summary.CustomerWaited = int64(now.Sub(*ticket.WaitingSince).Seconds())
		}
		out = append(out, summary)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].UpdatedAt.After(out[j].UpdatedAt) })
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

// ReplyAsStaff adds a support team reply to a ticket.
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
	name := SupportTeamName
	if first := strings.Fields(strings.TrimSpace(staffName)); len(first) > 0 {
		name = first[0] + " · " + SupportTeamName
	}
	now := time.Now()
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
	now := time.Now()
	if closed {
		ticket.Status = SupportStatusClosed
		ticket.ClosedAt = &now
		ticket.WaitingSince = nil
	} else {
		ticket.Status = SupportStatusOpen
		ticket.ClosedAt = nil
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
	return tc
}
