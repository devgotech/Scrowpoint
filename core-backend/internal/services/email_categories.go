package services

import (
	"os"
	"strings"
)

// EmailCategory groups the emails the app sends. Each category can have its own
// From address and Reply-To (SMTP_FROM_<CATEGORY>, SMTP_REPLY_TO_<CATEGORY>),
// and the email log counts sends per category. See
// context_docs/7_email_architecture.md.
type EmailCategory string

const (
	EmailSecurity     EmailCategory = "security"
	EmailOrders       EmailCategory = "orders"
	EmailPayments     EmailCategory = "payments"
	EmailVerification EmailCategory = "verification"
	EmailDisputes     EmailCategory = "disputes"
	EmailSupport      EmailCategory = "support"
	EmailOnboarding   EmailCategory = "onboarding"
	EmailInternal     EmailCategory = "internal"
)

// EmailCategories lists every category, in the order used for reports.
var EmailCategories = []EmailCategory{
	EmailSecurity, EmailOrders, EmailPayments, EmailVerification,
	EmailDisputes, EmailSupport, EmailOnboarding, EmailInternal,
}

// EmailMessage is one email to send. Template names the message (e.g.
// "password_reset") for the email log; it is never shown to the recipient.
// Body is the plain-text version and is always set. HTML and Inline are set by
// the emails package's templates: when HTML is set the email is sent as
// multipart/alternative (text and HTML), with Inline attached as images the
// HTML refers to by "cid:" + ContentID. Attachments are files the reader
// downloads (a statement PDF, a spreadsheet); with any, the email is sent as
// multipart/mixed around the text and HTML.
type EmailMessage struct {
	Category    EmailCategory
	Template    string
	To          string
	Subject     string
	Body        string
	HTML        string
	Inline      []InlineFile
	Attachments []Attachment
}

// Attachment is a file attached to an email for the reader to open or save.
type Attachment struct {
	Filename    string // e.g. "scrowpoint-statement-2026-12-01_to_2026-12-31.pdf"
	ContentType string // e.g. "application/pdf"
	Data        []byte
}

// InlineFile is an image embedded in an HTML email.
type InlineFile struct {
	ContentID   string // without angle brackets, e.g. "art-security@scrowpoint"
	ContentType string // e.g. "image/png"
	Filename    string
	Data        []byte
}

// emailIdentity is the From and Reply-To used for one category.
type emailIdentity struct {
	from    string
	replyTo string
}

// loadEmailIdentities reads SMTP_FROM_<CATEGORY> and SMTP_REPLY_TO_<CATEGORY>
// for every category. A missing From falls back to defaultFrom (SMTP_FROM_EMAIL);
// a missing Reply-To means none is set.
func loadEmailIdentities(defaultFrom string) map[EmailCategory]emailIdentity {
	identities := make(map[EmailCategory]emailIdentity, len(EmailCategories))
	for _, category := range EmailCategories {
		suffix := strings.ToUpper(string(category))
		from := strings.TrimSpace(os.Getenv("SMTP_FROM_" + suffix))
		if from == "" {
			from = defaultFrom
		}
		identities[category] = emailIdentity{
			from:    from,
			replyTo: strings.TrimSpace(os.Getenv("SMTP_REPLY_TO_" + suffix)),
		}
	}
	return identities
}
