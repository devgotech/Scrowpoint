package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/mail"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

// SupportViewer is the signed-in customer behind a support request, resolved
// from their session by the router. It is nil for guests.
type SupportViewer struct {
	UserID uuid.UUID
	Email  string
	Name   string
}

// EmailDeliverer sends an email and records it in the email log.
type EmailDeliverer interface {
	DeliverEmail(r *http.Request, msg services.EmailMessage) (bool, error)
}

type SupportHandler struct {
	supportService *services.SupportService
	mailer         EmailDeliverer
	inbox          string
	frontendURL    string
	limits         *supportLimiter
	// dispatch runs email sends. It starts a goroutine so the customer and
	// staff get their response at once instead of waiting on the mail
	// provider; tests replace it to run sends inline.
	dispatch func(func())
}

func NewSupportHandler(supportService *services.SupportService) *SupportHandler {
	inbox := strings.TrimSpace(os.Getenv("SUPPORT_INBOX_EMAIL"))
	if inbox == "" {
		inbox = "support@scrowpoint.com"
	}
	frontendURL := strings.TrimRight(strings.TrimSpace(os.Getenv("FRONTEND_BASE_URL")), "/")
	if frontendURL == "" {
		frontendURL = "https://scrowpoint.com"
	}
	return &SupportHandler{
		supportService: supportService,
		inbox:          inbox,
		frontendURL:    frontendURL,
		limits:         newSupportLimiter(),
		dispatch:       func(send func()) { go send() },
	}
}

// WithMailer turns on support emails: alerts to the support inbox, the
// "we've received your message" email and staff replies to customers.
func (h *SupportHandler) WithMailer(mailer EmailDeliverer) *SupportHandler {
	h.mailer = mailer
	return h
}

// HandleSupportMessages handles GET (read a conversation) and POST (send a
// message) on /api/support/messages.
func (h *SupportHandler) HandleSupportMessages(w http.ResponseWriter, r *http.Request, viewer *SupportViewer) {
	switch r.Method {
	case http.MethodGet:
		msgs, ticket, err := h.supportService.GetMessages(r.Context(), r.URL.Query().Get("sessionId"), viewer.userID())
		if err != nil {
			JSONError(w, http.StatusBadRequest, err.Error())
			return
		}
		JSONSuccess(w, http.StatusOK, map[string]interface{}{"messages": msgs, "ticket": ticket})

	case http.MethodPost:
		var req services.SendSupportMessageInput
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			JSONError(w, http.StatusBadRequest, "Invalid request payload")
			return
		}
		if err := applySupportIdentity(viewer, &req.SignedIn, &req.UserID, &req.UserEmail, &req.UserName); err != nil {
			JSONError(w, http.StatusBadRequest, err.Error())
			return
		}
		if !h.limits.allow("msg:"+req.SessionID, 30, 10*time.Minute) {
			JSONError(w, http.StatusTooManyRequests, "You're sending messages too quickly. Please wait a few minutes.")
			return
		}
		res, err := h.supportService.SendMessage(r.Context(), req)
		if err != nil {
			JSONError(w, supportErrorStatus(err), err.Error())
			return
		}
		h.afterCustomerMessage(r, res)
		JSONSuccess(w, http.StatusCreated, res)

	default:
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
	}
}

// CreateSupportTicket handles POST /api/support/tickets.
func (h *SupportHandler) CreateSupportTicket(w http.ResponseWriter, r *http.Request, viewer *SupportViewer) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	var req services.CreateSupportTicketInput
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	if err := applySupportIdentity(viewer, &req.SignedIn, &req.UserID, &req.UserEmail, &req.UserName); err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	if !h.limits.allow("ticket-ip:"+requestIP(r), 10, time.Hour) {
		JSONError(w, http.StatusTooManyRequests, "Too many support requests from this network. Please email "+h.inbox+".")
		return
	}
	res, err := h.supportService.CreateTicket(r.Context(), req)
	if err != nil {
		JSONError(w, supportErrorStatus(err), err.Error())
		return
	}
	h.afterCustomerMessage(r, res)
	JSONSuccess(w, http.StatusCreated, res)
}

// userID is the viewer's user id, or "" for a guest.
func (v *SupportViewer) userID() string {
	if v == nil {
		return ""
	}
	return v.UserID.String()
}

// supportErrorStatus maps support service errors to HTTP statuses. 409 tells
// the chat window to start a fresh conversation.
func supportErrorStatus(err error) int {
	switch {
	case errors.Is(err, services.ErrSupportTicketNotFound):
		return http.StatusNotFound
	case errors.Is(err, services.ErrSupportConversationClosed),
		errors.Is(err, services.ErrSupportConversationNotYours),
		errors.Is(err, services.ErrSupportAssignedElsewhere),
		errors.Is(err, services.ErrSupportRatingNotAllowed):
		return http.StatusConflict
	default:
		return http.StatusBadRequest
	}
}

// EndConversation handles POST /api/support/conversation/end {sessionId}: the
// customer ends their chat.
func (h *SupportHandler) EndConversation(w http.ResponseWriter, r *http.Request, viewer *SupportViewer) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	var req struct {
		SessionID string `json:"sessionId"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	ticket, err := h.supportService.EndConversation(r.Context(), req.SessionID, viewer.userID())
	if err != nil {
		JSONError(w, supportErrorStatus(err), err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, map[string]interface{}{"ticket": ticket})
}

// RateConversation handles POST /api/support/rating {sessionId, rating, comment}:
// the customer rates an ended chat (1–5).
func (h *SupportHandler) RateConversation(w http.ResponseWriter, r *http.Request, viewer *SupportViewer) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	var req struct {
		SessionID string `json:"sessionId"`
		Rating    int    `json:"rating"`
		Comment   string `json:"comment"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	if !h.limits.allow("rate:"+req.SessionID, 10, time.Hour) {
		JSONError(w, http.StatusTooManyRequests, "Please wait before rating again.")
		return
	}
	ticket, err := h.supportService.RateConversation(r.Context(), req.SessionID, viewer.userID(), req.Rating, req.Comment)
	if err != nil {
		JSONError(w, supportErrorStatus(err), err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, map[string]interface{}{"ticket": ticket})
}

// applySupportIdentity replaces whatever identity the request body claims:
// signed-in customers get their account's details, guests keep only a typed
// name and (validated) email and can never claim a user id.
func applySupportIdentity(viewer *SupportViewer, signedIn *bool, userID, email, name *string) error {
	if viewer != nil {
		*signedIn = true
		*userID = viewer.UserID.String()
		*email = viewer.Email
		*name = viewer.Name
		return nil
	}
	*signedIn = false
	*userID = ""
	*name = strings.TrimSpace(*name)
	if len([]rune(*name)) > 80 {
		*name = string([]rune(*name)[:80])
	}
	*email = strings.TrimSpace(*email)
	if *email == "" {
		return nil
	}
	parsed, err := mail.ParseAddress(*email)
	if err != nil || parsed.Address != *email || parsed.Name != "" {
		return errors.New("please enter a valid email address")
	}
	*email = strings.ToLower(parsed.Address)
	return nil
}

// afterCustomerMessage emails the support inbox and, for a new ticket, sends
// the customer a receipt. Email problems are logged, never shown to the
// customer: their message is already saved and visible to staff.
func (h *SupportHandler) afterCustomerMessage(r *http.Request, res *services.SupportExchangeResponse) {
	if h.mailer == nil || res == nil || res.Ticket == nil || res.UserMessage == nil {
		return
	}
	ticket := res.Ticket

	// Team alert: every new ticket; follow-ups at most every 10 minutes per
	// ticket, so a chatty conversation doesn't flood the inbox.
	if res.NewTicket || h.limits.allow("team:"+ticket.TicketNumber, 1, 10*time.Minute) {
		if res.NewTicket {
			h.limits.allow("team:"+ticket.TicketNumber, 1, 10*time.Minute)
		}
		subject := fmt.Sprintf("[%s] New message from a customer", ticket.TicketNumber)
		template := "support_customer_message"
		if res.NewTicket {
			subject = fmt.Sprintf("[%s] New support request", ticket.TicketNumber)
			template = "support_ticket_new"
		}
		h.send(r, services.EmailMessage{
			Category: services.EmailInternal,
			Template: template,
			To:       h.inbox,
			Subject:  subject,
			Body:     h.teamAlertBody(ticket, res.UserMessage.Text),
		})
	}

	// Receipt for the customer, once per ticket. Guests can type any address,
	// so it never repeats their message (no one can use it to send their own
	// text from our domain) and each address gets at most 3 a day.
	if res.NewTicket && ticket.UserEmail != "" && h.limits.allow("receipt:"+ticket.UserEmail, 3, 24*time.Hour) {
		h.send(r, services.EmailMessage{
			Category: services.EmailSupport,
			Template: "support_ticket_received",
			To:       ticket.UserEmail,
			Subject:  fmt.Sprintf("We've received your message (%s)", ticket.TicketNumber),
			Body: fmt.Sprintf("Hi %s,\n\nThanks for contacting Scrowpoint Support. Your ticket number is %s.\n\n"+
				"A member of our team will reply as soon as possible, by email and in the support chat on %s/support.\n\n"+
				"If you didn't contact us, you can ignore this email.\n\nScrowpoint Support",
				greetingName(ticket.UserName), ticket.TicketNumber, h.frontendURL),
		})
	}
}

func (h *SupportHandler) teamAlertBody(ticket *db.SupportTicket, text string) string {
	who := "Guest"
	if ticket.UserName != "" {
		who = ticket.UserName
	}
	if ticket.UserEmail != "" {
		who += " <" + ticket.UserEmail + ">"
	}
	if ticket.SignedIn {
		who += " (signed in: account email)"
	} else {
		who += " (guest: typed, not verified)"
	}
	var b strings.Builder
	fmt.Fprintf(&b, "Ticket: %s\nFrom: %s\nCategory: %s\n", ticket.TicketNumber, who, ticket.Category)
	if ticket.OrderID != "" {
		fmt.Fprintf(&b, "Order: %s\n", ticket.OrderID)
	}
	fmt.Fprintf(&b, "\nMessage:\n%s\n\nReply in the support inbox: %s/admin/support?ticket=%s\n"+
		"(Replies sent from the inbox reach the customer in the chat and by email.)\n",
		text, h.frontendURL, ticket.TicketNumber)
	return b.String()
}

func greetingName(name string) string {
	if fields := strings.Fields(name); len(fields) > 0 {
		return fields[0]
	}
	return "there"
}

func (h *SupportHandler) send(r *http.Request, msg services.EmailMessage) {
	if h.mailer == nil {
		return
	}
	h.deliverLater(r, msg, func(err error) {
		// The address and the error can carry text the customer typed, so line
		// breaks are removed to keep them from forging extra log lines.
		log.Printf("[SUPPORT] %s email for %s failed: %s", msg.Template, logLine(services.MaskEmail(msg.To)), logLine(err.Error()))
	})
}

// supportEmailTimeout bounds one background send.
const supportEmailTimeout = 30 * time.Second

// deliverLater sends msg through dispatch. The request's context is cancelled
// as soon as the response is written, so the send gets its own context that
// keeps the request's values but not its cancellation, with a time limit.
func (h *SupportHandler) deliverLater(r *http.Request, msg services.EmailMessage, onError func(error)) {
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), supportEmailTimeout)
	detached := r.WithContext(ctx)
	h.dispatch(func() {
		defer cancel()
		if _, err := h.mailer.DeliverEmail(detached, msg); err != nil && onError != nil {
			onError(err)
		}
	})
}

// logLine strips line breaks so a value can't start a new log entry.
func logLine(value string) string {
	value = strings.ReplaceAll(value, "\n", "")
	return strings.ReplaceAll(value, "\r", "")
}

// ListTickets handles GET /api/admin/support/tickets?status=open|answered|closed|all.
func (h *SupportHandler) ListTickets(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	status := r.URL.Query().Get("status")
	switch status {
	case "", services.SupportStatusOpen, services.SupportStatusAnswered, services.SupportStatusClosed, "all":
	default:
		JSONError(w, http.StatusBadRequest, "status must be open, answered, closed or all")
		return
	}
	tickets := h.supportService.ListTickets(r.Context(), status)
	JSONSuccess(w, http.StatusOK, map[string]interface{}{"tickets": tickets})
}

// GetTicket handles GET /api/admin/support/tickets/{number}.
func (h *SupportHandler) GetTicket(w http.ResponseWriter, r *http.Request, ticketNumber string) {
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	ticket, messages, err := h.supportService.GetTicketThread(r.Context(), ticketNumber)
	if err != nil {
		JSONError(w, http.StatusNotFound, err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, map[string]interface{}{"ticket": ticket, "messages": messages})
}

// ReplyToTicket handles POST /api/admin/support/tickets/{number}/reply
// {text, close}. The reply shows in the customer's chat and is emailed to them.
func (h *SupportHandler) ReplyToTicket(w http.ResponseWriter, r *http.Request, ticketNumber string, staffID uuid.UUID, staffName string) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	var req struct {
		Text  string `json:"text"`
		Close bool   `json:"close"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	ticket, reply, err := h.supportService.ReplyAsStaff(r.Context(), ticketNumber, staffID, staffName, req.Text)
	if err != nil {
		JSONError(w, supportErrorStatus(err), err.Error())
		return
	}
	if req.Close {
		if closed, err := h.supportService.SetTicketClosed(r.Context(), ticket.TicketNumber, true, staffID, staffName); err == nil {
			ticket = closed
		}
	}
	// emailed means a reply email was handed to the mail provider in the
	// background; failures are logged and appear in the email log.
	emailed := false
	if h.mailer != nil && ticket.UserEmail != "" {
		number := ticket.TicketNumber
		next := fmt.Sprintf("You can reply to this email or continue in the support chat on %s/support.", h.frontendURL)
		if ticket.Status == services.SupportStatusClosed {
			next = fmt.Sprintf("We've closed this chat. If you need anything else, reply to this email or start a new chat on %s/support.", h.frontendURL)
		}
		h.deliverLater(r, services.EmailMessage{
			Category: services.EmailSupport,
			Template: "support_reply",
			To:       ticket.UserEmail,
			Subject:  fmt.Sprintf("Reply from Scrowpoint Support (%s)", ticket.TicketNumber),
			Body: fmt.Sprintf("Hi %s,\n\n%s\n\n— %s\n\n%s\nTicket: %s\n",
				greetingName(ticket.UserName), reply.Text, reply.SenderName, next, ticket.TicketNumber),
		}, func(err error) {
			log.Printf("[SUPPORT] reply email for %s failed: %s", number, logLine(err.Error()))
		})
		emailed = true
	}
	JSONSuccess(w, http.StatusCreated, map[string]interface{}{"ticket": ticket, "message": reply, "emailed": emailed})
}

// SetTicketStatus handles POST /api/admin/support/tickets/{number}/status
// {status: "closed" | "open"}.
func (h *SupportHandler) SetTicketStatus(w http.ResponseWriter, r *http.Request, ticketNumber string, staffID uuid.UUID, staffName string) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	var req struct {
		Status string `json:"status"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || (req.Status != services.SupportStatusClosed && req.Status != services.SupportStatusOpen) {
		JSONError(w, http.StatusBadRequest, `status must be "closed" or "open"`)
		return
	}
	ticket, err := h.supportService.SetTicketClosed(r.Context(), ticketNumber, req.Status == services.SupportStatusClosed, staffID, staffName)
	if err != nil {
		JSONError(w, http.StatusNotFound, err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, map[string]interface{}{"ticket": ticket})
}

// AssignTicket handles POST /api/admin/support/tickets/{number}/assign
// {action: "claim" | "release"}. Claiming a ticket another agent holds takes
// it over (recorded in the ticket's activity).
func (h *SupportHandler) AssignTicket(w http.ResponseWriter, r *http.Request, ticketNumber string, staffID uuid.UUID, staffName string) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	var req struct {
		Action string `json:"action"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || (req.Action != services.SupportAssignClaim && req.Action != services.SupportAssignRelease) {
		JSONError(w, http.StatusBadRequest, `action must be "claim" or "release"`)
		return
	}
	ticket, err := h.supportService.AssignTicket(r.Context(), ticketNumber, req.Action, staffID, staffName)
	if err != nil {
		JSONError(w, supportErrorStatus(err), err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, map[string]interface{}{"ticket": ticket})
}

// Ratings handles GET /api/admin/support/ratings: customer ratings per agent.
// Admins see every agent; support agents see only their own.
func (h *SupportHandler) Ratings(w http.ResponseWriter, r *http.Request, staffID uuid.UUID, seeAll bool) {
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	only := ""
	if !seeAll {
		only = staffID.String()
	}
	JSONSuccess(w, http.StatusOK, map[string]interface{}{"agents": h.supportService.RatingsSummary(r.Context(), only), "all": seeAll})
}

// supportLimiter is a small in-memory sliding-window limiter. It resets on
// restart, which is fine for slowing down abuse.
type supportLimiter struct {
	mu   sync.Mutex
	hits map[string][]time.Time
}

func newSupportLimiter() *supportLimiter {
	return &supportLimiter{hits: make(map[string][]time.Time)}
}

// allow records a hit for key and reports whether it is within max per window.
func (l *supportLimiter) allow(key string, max int, window time.Duration) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	kept := l.hits[key][:0]
	for _, t := range l.hits[key] {
		if now.Sub(t) < window {
			kept = append(kept, t)
		}
	}
	if len(kept) >= max {
		l.hits[key] = kept
		return false
	}
	l.hits[key] = append(kept, now)
	if len(l.hits) > 10000 {
		for k, times := range l.hits {
			if len(times) == 0 || now.Sub(times[len(times)-1]) > 24*time.Hour {
				delete(l.hits, k)
			}
		}
	}
	return true
}
