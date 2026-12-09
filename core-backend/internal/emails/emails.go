// Package emails renders Scrowpoint's transactional emails: one shared layout
// (HTML and plain text) filled by a typed template per email, with the
// category's isometric illustration attached inline.
//
// Every email the app sends is a value of one of the template types in this
// package (PasswordReset, OrderShipped, ...). Build one and pass it to
// Renderer.Message to get a services.EmailMessage ready to send:
//
//	msg, err := renderer.Message(user.Email, emails.PasswordReset{ResetURL: link})
//
// The copy lives with each template type, so every email's words are in one
// place. The illustrations are built by tools/email-art (see its README) and
// embedded from art/. See context_docs/7_email_architecture.md for the
// categories, senders and the list of emails.
package emails

import (
	"bytes"
	"embed"
	"fmt"
	htmltemplate "html/template"
	"strings"
	"sync"
	texttemplate "text/template"
	"time"

	"core-backend/internal/services"
)

//go:embed layout.html layout.txt art/*.png
var files embed.FS

// Email is one transactional email. Each template type in this package
// implements it.
type Email interface {
	// Name is the template name recorded in the email log (e.g. "password_reset").
	Name() string
	// Category picks the sender, the Reply-To and the illustration.
	Category() services.EmailCategory
	// Build returns the subject and the content. links makes absolute URLs to
	// the website.
	Build(links Links) (subject string, content Content)
}

// Content is what one email says. The layout renders each part only when it
// is set, in this order: heading, greeting, paragraphs, code, steps, details,
// quote, action, after, note. Everything is plain text and is escaped.
type Content struct {
	Preheader  string   // the preview line inboxes show after the subject
	Heading    string   // the large title under the illustration
	Greeting   string   // "Hi Ada,"
	Paragraphs []string // the body
	Code       string   // a one-time code, shown large
	CodeNote   string   // under the code, e.g. "It expires in 10 minutes."
	Details    []Detail // label and value rows, e.g. order number and amount
	Quote      *Quote   // a message quoted in full, e.g. a support reply
	Steps      []string // numbered next steps
	Action     *Action  // the button
	After      []string // paragraphs after the button
	Note       string   // small print at the end, e.g. "If this wasn't you..."
}

// Detail is one row of a details table.
type Detail struct {
	Label string
	Value string
}

// Quote is a message shown in full, attributed to its author.
type Quote struct {
	From string
	Text string
}

// Action is the email's button.
type Action struct {
	Label string
	URL   string
}

// Links builds absolute links to the website.
type Links struct {
	Base string
}

// URL returns the absolute URL of a path on the website, e.g. "/support".
func (l Links) URL(path string) string {
	return strings.TrimRight(l.Base, "/") + path
}

// Renderer turns templates into messages. Make one with New and share it.
type Renderer struct {
	links Links
	html  *htmltemplate.Template
	text  *texttemplate.Template
	art   map[services.EmailCategory][]byte
	now   func() time.Time
}

// parsed holds the layouts and illustrations, which are the same for every
// renderer, so New is cheap enough to call per email.
var parsed struct {
	once sync.Once
	html *htmltemplate.Template
	text *texttemplate.Template
	art  map[services.EmailCategory][]byte
	err  error
}

// New returns a renderer whose links point at frontendURL, the website's base
// URL (FRONTEND_BASE_URL).
func New(frontendURL string) (*Renderer, error) {
	parsed.once.Do(func() { parsed.html, parsed.text, parsed.art, parsed.err = parse() })
	if parsed.err != nil {
		return nil, parsed.err
	}
	if frontendURL == "" {
		frontendURL = "http://localhost:3000"
	}
	return &Renderer{links: Links{Base: strings.TrimRight(frontendURL, "/")}, html: parsed.html, text: parsed.text, art: parsed.art, now: time.Now}, nil
}

func parse() (*htmltemplate.Template, *texttemplate.Template, map[services.EmailCategory][]byte, error) {
	html, err := htmltemplate.New("layout.html").Funcs(htmltemplate.FuncMap{"lines": splitLines, "add": func(a, b int) int { return a + b }}).ParseFS(files, "layout.html")
	if err != nil {
		return nil, nil, nil, fmt.Errorf("parse email layout: %w", err)
	}
	text, err := texttemplate.New("layout.txt").Funcs(texttemplate.FuncMap{"lines": splitLines, "add": func(a, b int) int { return a + b }}).ParseFS(files, "layout.txt")
	if err != nil {
		return nil, nil, nil, fmt.Errorf("parse email text layout: %w", err)
	}
	art := make(map[services.EmailCategory][]byte, len(services.EmailCategories))
	for _, category := range services.EmailCategories {
		data, err := files.ReadFile("art/" + artFile(category))
		if err != nil {
			return nil, nil, nil, fmt.Errorf("email art for %s: %w", category, err)
		}
		art[category] = data
	}
	return html, text, art, nil
}

// MustNew is New for callers that can't continue without email templates
// (they are embedded, so it only fails if the binary itself is broken).
func MustNew(frontendURL string) *Renderer {
	r, err := New(frontendURL)
	if err != nil {
		panic(err)
	}
	return r
}

// Links returns the renderer's link builder.
func (r *Renderer) Links() Links { return r.links }

// Message renders email for one recipient.
func (r *Renderer) Message(to string, email Email) (services.EmailMessage, error) {
	subject, content := email.Build(r.links)
	category := email.Category()
	cid := "art-" + string(category) + "@scrowpoint"
	view := layoutView{
		Content:  content,
		Subject:  subject,
		Eyebrow:  eyebrows[category],
		ArtSrc:   htmltemplate.URL("cid:" + cid),
		ArtAlt:   artAlt[category],
		Footer:   footerFor(category),
		Links:    r.links,
		Year:     r.now().Year(),
		Internal: category == services.EmailInternal,
	}
	if !view.Internal {
		view.Socials = socials
	}
	var html, text bytes.Buffer
	if err := r.html.Execute(&html, view); err != nil {
		return services.EmailMessage{}, fmt.Errorf("render %s: %w", email.Name(), err)
	}
	if err := r.text.Execute(&text, view); err != nil {
		return services.EmailMessage{}, fmt.Errorf("render %s text: %w", email.Name(), err)
	}
	return services.EmailMessage{
		Category: category,
		Template: email.Name(),
		To:       to,
		Subject:  subject,
		Body:     tidyText(text.String()),
		HTML:     html.String(),
		Inline: []services.InlineFile{{
			ContentID:   cid,
			ContentType: "image/png",
			Filename:    artFile(category),
			Data:        r.art[category],
		}},
	}, nil
}

type layoutView struct {
	Content
	Subject  string
	Eyebrow  string
	ArtSrc   htmltemplate.URL // cid: links are not in html/template's safe list, so it is marked here
	ArtAlt   string
	Footer   footer
	Links    Links
	Year     int
	Internal bool
	Socials  []Social // nil on staff alerts
}

type footer struct {
	Help   bool   // show "questions? reply or visit the help centre"
	Reason string // why the recipient got this email
}

func footerFor(category services.EmailCategory) footer {
	switch category {
	case services.EmailInternal:
		return footer{Reason: "Staff alert for the Scrowpoint team. It was sent automatically; replies are not read."}
	case services.EmailOnboarding:
		return footer{Help: true, Reason: "You're receiving this because you signed up for Scrowpoint or joined the waitlist."}
	case services.EmailSecurity:
		return footer{Help: true, Reason: "You're receiving this security email because it's about your Scrowpoint account."}
	default:
		return footer{Help: true, Reason: "You're receiving this because it's about your Scrowpoint account or one of your orders."}
	}
}

var eyebrows = map[services.EmailCategory]string{
	services.EmailSecurity:     "Account security",
	services.EmailOrders:       "Order update",
	services.EmailPayments:     "Payments",
	services.EmailVerification: "Identity check",
	services.EmailDisputes:     "Resolution centre",
	services.EmailSupport:      "Support",
	services.EmailOnboarding:   "Welcome",
	services.EmailInternal:     "Staff alert",
}

var artAlt = map[services.EmailCategory]string{
	services.EmailSecurity:     "Illustration: a key standing in a lock.",
	services.EmailOrders:       "Illustration: a parcel on a roller conveyor.",
	services.EmailPayments:     "Illustration: stacks of coins in a counting tray.",
	services.EmailVerification: "Illustration: an ID card under a document camera.",
	services.EmailDisputes:     "Illustration: a balance scale.",
	services.EmailSupport:      "Illustration: a counter bell beside a spike of tickets.",
	services.EmailOnboarding:   "Illustration: a mailbox with its flag raised.",
	services.EmailInternal:     "Illustration: a warning beacon on a switch box.",
}

func artFile(category services.EmailCategory) string { return string(category) + ".png" }

// splitLines keeps a multi-line message's line breaks in the HTML layout.
func splitLines(text string) []string {
	return strings.Split(strings.ReplaceAll(strings.ReplaceAll(text, "\r\n", "\n"), "\r", "\n"), "\n")
}

// tidyText collapses the blank lines the text layout leaves around parts that
// aren't set, so the plain-text version reads like a hand-written email.
func tidyText(text string) string {
	lines := strings.Split(text, "\n")
	out := make([]string, 0, len(lines))
	blank := true
	for _, line := range lines {
		line = strings.TrimRight(line, " \t\r") // \r: layout.txt may be checked out with CRLF
		if line == "" {
			if !blank {
				out = append(out, "")
			}
			blank = true
			continue
		}
		out = append(out, line)
		blank = false
	}
	return strings.TrimSpace(strings.Join(out, "\n")) + "\n"
}
