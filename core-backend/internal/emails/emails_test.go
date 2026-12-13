package emails

import (
	"bytes"
	"strings"
	"testing"
	"time"

	"core-backend/internal/services"
)

var pngMagic = []byte("\x89PNG\r\n\x1a\n")

func TestEverySampleRenders(t *testing.T) {
	renderer := MustNew("https://www.scrowpoint.test/")
	names := map[string]bool{}
	for _, email := range Samples() {
		msg, err := renderer.Message("ada@example.com", email)
		if err != nil {
			t.Fatalf("%s: %v", email.Name(), err)
		}
		names[msg.Template] = true
		if msg.Subject == "" || msg.Category == "" || msg.To != "ada@example.com" {
			t.Errorf("%s: message = %+v", email.Name(), msg)
		}
		_, content := email.Build(renderer.Links())
		if !strings.Contains(msg.Body, content.Heading) || !strings.Contains(msg.Body, "Scrowpoint") {
			t.Errorf("%s: text version lacks the heading:\n%s", email.Name(), msg.Body)
		}
		if strings.Contains(msg.Body, "\n\n\n") {
			t.Errorf("%s: text version has runs of blank lines", email.Name())
		}
		if len(msg.Inline) != 1 {
			t.Fatalf("%s: inline files = %d", email.Name(), len(msg.Inline))
		}
		art := msg.Inline[0]
		if !bytes.HasPrefix(art.Data, pngMagic) || art.ContentType != "image/png" {
			t.Errorf("%s: illustration is not a PNG", email.Name())
		}
		if !strings.Contains(msg.HTML, `src="cid:`+art.ContentID+`"`) {
			t.Errorf("%s: HTML doesn't reference cid:%s", email.Name(), art.ContentID)
		}
		if strings.Contains(msg.HTML, "localhost") || strings.Contains(msg.HTML, "scrowpoint.test//") {
			t.Errorf("%s: links don't use the base URL cleanly", email.Name())
		}
		if action := content.Action; action != nil && !strings.Contains(msg.Body, action.URL) {
			t.Errorf("%s: text version lacks the button link %s", email.Name(), action.URL)
		}
		if code := content.Code; code != "" && (!strings.Contains(msg.HTML, code) || !strings.Contains(msg.Body, code)) {
			t.Errorf("%s: code missing", email.Name())
		}
	}
	if len(names) < 50 {
		t.Fatalf("only %d distinct templates", len(names))
	}
}

func TestEveryCategoryHasItsOwnIllustration(t *testing.T) {
	renderer := MustNew("")
	seen := map[services.EmailCategory]string{}
	for _, email := range Samples() {
		msg, err := renderer.Message("a@example.com", email)
		if err != nil {
			t.Fatal(err)
		}
		seen[msg.Category] = string(msg.Inline[0].Data[:200]) + msg.Inline[0].Filename
	}
	unique := map[string]bool{}
	for _, v := range seen {
		unique[v] = true
	}
	if len(seen) != 8 || len(unique) != len(seen) {
		t.Fatalf("categories %d, distinct illustrations %d", len(seen), len(unique))
	}
}

func TestCustomerTextIsEscaped(t *testing.T) {
	renderer := MustNew("https://www.scrowpoint.test")
	msg, err := renderer.Message("team@example.com", SupportTicketAlert{
		New: true, Ticket: "SUP-1", From: `<script>alert(1)</script> "x" <a@b.co>`,
		Text: `<img src=x onerror=alert(1)> <a href="https://evil.example">click</a>`,
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{"<script>", "<img src=x", `<a href="https://evil.example"`} {
		if strings.Contains(msg.HTML, bad) {
			t.Fatalf("HTML contains unescaped %q", bad)
		}
	}
	if !strings.Contains(msg.HTML, "&lt;script&gt;") {
		t.Fatal("expected the sender text to appear escaped")
	}
	if !strings.Contains(msg.Body, `<a href="https://evil.example">click</a>`) {
		t.Fatal("text version should carry the message as typed")
	}
}

func TestReceiptNeverRepeatsCustomerText(t *testing.T) {
	msg, err := MustNew("").Message("guest@example.com", SupportTicketReceived{UserName: "Click http://evil.example now", Ticket: "SUP-9"})
	if err != nil {
		t.Fatal(err)
	}
	// The greeting uses the first word of the name only.
	if strings.Contains(msg.HTML, "evil.example") || strings.Contains(msg.Body, "evil.example") {
		t.Fatal("receipt repeats text the guest typed")
	}
}

func TestInternalEmailsHideCustomerFooter(t *testing.T) {
	renderer := MustNew("https://www.scrowpoint.test")
	internal, _ := renderer.Message("team@example.com", WebhookFailedAlert{Provider: "Paystack", Event: "charge.success", Error: "x"})
	customer, _ := renderer.Message("a@example.com", Welcome{UserName: "Ada"})
	if strings.Contains(internal.HTML, "/legal/privacy") || !strings.Contains(customer.HTML, "/legal/privacy") {
		t.Fatal("footer links should show on customer emails only")
	}
}

func TestCustomerEmailsLinkEverySocialProfile(t *testing.T) {
	if len(socials) == 0 {
		t.Skip("no social profiles configured")
	}
	renderer := MustNew("https://www.scrowpoint.test")
	for _, email := range Samples() {
		msg, err := renderer.Message("a@example.com", email)
		if err != nil {
			t.Fatalf("%s: %v", email.Name(), err)
		}
		internal := msg.Category == services.EmailInternal
		for _, s := range socials {
			inHTML := strings.Contains(msg.HTML, `<a href="`+s.URL+`"`) && strings.Contains(msg.HTML, ">"+s.Name+"</a>")
			inText := strings.Contains(msg.Body, s.Name+": "+s.URL)
			if internal && (inHTML || inText) {
				t.Errorf("%s: staff alert links to %s", email.Name(), s.Name)
			}
			if !internal && (!inHTML || !inText) {
				t.Errorf("%s: footer lacks %s (html %v, text %v)", email.Name(), s.Name, inHTML, inText)
			}
		}
	}
}

// The buyer's dispute email states the 24-hour evidence rule and what
// happens if nothing is added, and when the time ends.
func TestBuyerDisputeEmailStatesTheEvidenceRule(t *testing.T) {
	due := time.Date(2026, 12, 11, 15, 0, 0, 0, time.UTC)
	_, c := DisputeOpened{UserName: "Ada", Role: Buyer, Reason: "Not as described", Due: due}.Build(Links{Base: "https://example.test"})
	body := strings.Join(c.Paragraphs, " ")
	for _, want := range []string{"within 24 hours, then press Submit", "If you add nothing, the dispute closes and the seller is paid", "you don't need photos"} {
		if !strings.Contains(body, want) {
			t.Errorf("buyer dispute email misses %q: %s", want, body)
		}
	}
	var dueShown bool
	for _, d := range c.Details {
		dueShown = dueShown || (d.Label == "Due" && d.Value == When(due))
	}
	if !dueShown {
		t.Errorf("buyer dispute email doesn't show when the 24 hours end: %+v", c.Details)
	}
}

func TestEvidenceReminderEmailSaysTheClockAndTheConsequence(t *testing.T) {
	due := time.Date(2026, 12, 11, 15, 0, 0, 0, time.UTC)
	_, c := DisputeEvidenceDue{UserName: "Ada", Reason: "Not as described", Due: due}.Build(Links{Base: "https://example.test"})
	body := c.Heading + " " + strings.Join(c.Paragraphs, " ")
	for _, want := range []string{"4 hours left", "press Submit", "the seller is paid"} {
		if !strings.Contains(body, want) {
			t.Errorf("reminder misses %q: %s", want, body)
		}
	}
}
