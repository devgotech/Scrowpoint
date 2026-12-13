package emails

import (
	"time"

	"core-backend/internal/services"
)

// Staff alerts: to the team, never to customers. Sent from
// alerts@mail.scrowpoint.com with no Reply-To. The support alerts are built;
// the rest are planned.

type internal struct{}

func (internal) Category() services.EmailCategory { return services.EmailInternal }

// SupportTicketAlert tells the support inbox about a new ticket (New) or a new
// customer message on an open one. Text is the customer's own words: it goes
// only to staff.
type SupportTicketAlert struct {
	internal
	New     bool
	Ticket  string
	From    string // "Ada Obi <ada@example.com> (signed in: account email)"
	Topic   string // the ticket category the customer picked
	OrderID string
	Text    string
}

func (e SupportTicketAlert) Name() string {
	if e.New {
		return "support_ticket_new"
	}
	return "support_customer_message"
}

func (e SupportTicketAlert) Build(links Links) (string, Content) {
	subject, heading := "["+e.Ticket+"] New message from a customer", "New message from a customer"
	if e.New {
		subject, heading = "["+e.Ticket+"] New support request", "New support request"
	}
	rows := []Detail{{Label: "Ticket", Value: e.Ticket}, {Label: "From", Value: e.From}}
	if e.Topic != "" {
		rows = append(rows, Detail{Label: "Category", Value: e.Topic})
	}
	if e.OrderID != "" {
		rows = append(rows, Detail{Label: "Order", Value: e.OrderID})
	}
	return subject, Content{
		Preheader: e.From,
		Heading:   heading,
		Details:   rows,
		Quote:     &Quote{From: "Message", Text: e.Text},
		Action:    &Action{Label: "Reply in the support inbox", URL: links.URL("/admin/support?ticket=" + e.Ticket)},
		Note:      "Replies sent from the inbox reach the customer in the chat and by email. Guest addresses are typed by the guest and not verified.",
	}
}

// RecoveryRequestAlert asks staff to review an account recovery request.
type RecoveryRequestAlert struct {
	internal
	UserEmail string
	RequestID string
	At        time.Time
}

func (RecoveryRequestAlert) Name() string { return "internal_recovery_request" }

func (e RecoveryRequestAlert) Build(links Links) (string, Content) {
	return "Account recovery request to review", Content{
		Heading:    "Account recovery to review",
		Paragraphs: []string{"A user confirmed a request to remove two-step sign-in. Check their identity before approving."},
		Details:    []Detail{{Label: "Account", Value: e.UserEmail}, {Label: "Request", Value: e.RequestID}, {Label: "Confirmed", Value: When(e.At)}},
		Action:     &Action{Label: "Open the admin dashboard", URL: links.URL("/admin")},
	}
}

// PayoutAccountHeldAlert asks staff to check a held payout account.
type PayoutAccountHeldAlert struct {
	internal
	UserEmail string
	LegalName string
	Account   string
	Reason    string
}

func (PayoutAccountHeldAlert) Name() string { return "internal_payout_account_held" }

func (e PayoutAccountHeldAlert) Build(links Links) (string, Content) {
	return "Payout account held: " + e.UserEmail, Content{
		Heading:    "Payout account held",
		Paragraphs: []string{"A payout account was held automatically and needs a person to approve or reject it."},
		Details:    []Detail{{Label: "Account holder", Value: e.UserEmail}, {Label: "Verified name", Value: e.LegalName}, {Label: "Bank account", Value: e.Account}, {Label: "Why", Value: e.Reason}},
		Action:     &Action{Label: "Open the admin dashboard", URL: links.URL("/admin")},
	}
}

// IdentityReviewAlert asks staff to review an identity check by hand.
type IdentityReviewAlert struct {
	internal
	UserEmail string
	JobID     string
}

func (IdentityReviewAlert) Name() string { return "internal_identity_review" }

func (e IdentityReviewAlert) Build(links Links) (string, Content) {
	return "Identity check needs manual review", Content{
		Heading:    "Identity check to review",
		Paragraphs: []string{"Smile ID couldn't decide on this check automatically. Review the selfie and ID."},
		Details:    []Detail{{Label: "Account", Value: e.UserEmail}, {Label: "Smile ID job", Value: e.JobID}},
		Action:     &Action{Label: "Open the admin dashboard", URL: links.URL("/admin")},
	}
}

// DisputeEscalatedAlert tells mediators a dispute is escalated, overdue or
// waiting with nobody assigned (Unassigned: the button opens the dispute
// queue, where they take it, rather than the case).
type DisputeEscalatedAlert struct {
	internal
	CaseID     string
	Order      Order
	Why        string // e.g. "Overdue: no decision after 72 hours"
	Unassigned bool
}

func (e DisputeEscalatedAlert) Name() string {
	if e.Unassigned {
		return "internal_dispute_unassigned"
	}
	return "internal_dispute_escalated"
}

func (e DisputeEscalatedAlert) Build(links Links) (string, Content) {
	action := &Action{Label: "Open the case", URL: links.URL("/admin/disputes/" + e.CaseID)}
	subject, heading := "Dispute "+e.CaseID+" needs attention", "Dispute needs attention"
	if e.Unassigned {
		action = &Action{Label: "Open the dispute queue", URL: links.URL("/admin/disputes")}
		subject, heading = "A dispute is waiting for someone to take it", "Nobody has taken this dispute"
	}
	return subject, Content{
		Heading:    heading,
		Paragraphs: []string{e.Why},
		Details:    append([]Detail{{Label: "Case", Value: e.CaseID}}, e.Order.details()...),
		Action:     action,
	}
}

// WebhookFailedAlert reports a failed Paystack or Smile ID webhook.
type WebhookFailedAlert struct {
	internal
	Provider string // "Paystack" or "Smile ID"
	Event    string
	Error    string
	At       time.Time
}

func (WebhookFailedAlert) Name() string { return "internal_webhook_failed" }

func (e WebhookFailedAlert) Build(Links) (string, Content) {
	return e.Provider + " webhook failed: " + e.Event, Content{
		Heading:    e.Provider + " webhook failed",
		Paragraphs: []string{"A webhook from " + e.Provider + " couldn't be processed. Check the Render logs and the provider's dashboard, then retry it from there."},
		Details:    []Detail{{Label: "Event", Value: e.Event}, {Label: "When", Value: When(e.At)}},
		Quote:      &Quote{From: "Error", Text: e.Error},
	}
}
