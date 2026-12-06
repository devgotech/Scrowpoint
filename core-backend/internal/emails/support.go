package emails

import "core-backend/internal/services"

// Support emails to customers. Sent from support@mail.scrowpoint.com with
// replies going to support@. The staff alerts about tickets are in internal.go.

type support struct{}

func (support) Category() services.EmailCategory { return services.EmailSupport }

// SupportTicketReceived is the receipt for a new ticket. Guests can type any
// address, so it never repeats the customer's message: no one can use the
// form to send their own text from our domain.
type SupportTicketReceived struct {
	support
	UserName string
	Ticket   string
}

func (SupportTicketReceived) Name() string { return "support_ticket_received" }

func (e SupportTicketReceived) Build(links Links) (string, Content) {
	return "We've received your message (" + e.Ticket + ")", Content{
		Preheader:  "Your ticket number is " + e.Ticket + ". A person will reply soon.",
		Heading:    "We've got your message",
		Greeting:   greet(e.UserName),
		Paragraphs: []string{"Thanks for contacting Scrowpoint Support. A member of our team will reply as soon as possible, by email and in the support chat."},
		Details:    []Detail{{Label: "Ticket", Value: e.Ticket}},
		Action:     &Action{Label: "Open the support chat", URL: links.URL("/support")},
		Note:       "If you didn't contact us, you can ignore this email.",
	}
}

// SupportReply carries a staff reply to the customer.
type SupportReply struct {
	support
	UserName  string
	Ticket    string
	StaffName string
	Text      string
	Closed    bool // staff closed the chat with this reply
}

func (SupportReply) Name() string { return "support_reply" }

func (e SupportReply) Build(links Links) (string, Content) {
	from := e.StaffName
	if from == "" {
		from = "Scrowpoint Support"
	}
	next, action := "You can also reply to this email.", "Continue in the chat"
	if e.Closed {
		next, action = "We've closed this chat. If you need anything else, reply to this email or start a new chat.", "Start a new chat"
	}
	return "Reply from Scrowpoint Support (" + e.Ticket + ")", Content{
		Preheader: "New reply on ticket " + e.Ticket + ".",
		Heading:   "You have a reply",
		Greeting:  greet(e.UserName),
		Quote:     &Quote{From: from, Text: e.Text},
		Details:   []Detail{{Label: "Ticket", Value: e.Ticket}},
		Action:    &Action{Label: action, URL: links.URL("/support")},
		After:     []string{next},
	}
}
