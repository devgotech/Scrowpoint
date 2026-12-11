package notify

import (
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/emails"
	"core-backend/internal/services"
)

// A final refund ruling that needs the item back: the buyer is emailed and
// told in the bell; the seller is told in the bell only.
func TestRulingReturnNotices(t *testing.T) {
	due := time.Date(2026, 12, 14, 15, 0, 0, 0, time.UTC)
	order := testOrder(db.EscrowStateDisputed)
	for _, tc := range []struct {
		name  string
		to    uuid.UUID
		mails map[string]string
		want  string
	}{
		{"buyer", buyerID, map[string]string{"ada@example.com": "dispute_return"}, "Send it back within 72 hours"},
		{"seller", sellerID, map[string]string{}, "The buyer is sending it back"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			mailer, inApp := &fakeMailer{}, &chatInApp{}
			n := New(mailer, nil, lookup, "https://www.scrowpoint.test").WithInApp(inApp)
			n.Handle(services.Event{Kind: services.EventDisputeReturnRequired, Order: order, UserID: tc.to, ExpiresAt: &due})
			n.Wait()
			got := mailer.byRecipient()
			if len(got) != len(tc.mails) {
				t.Fatalf("emails = %v, want %v", got, tc.mails)
			}
			for to, template := range tc.mails {
				if strings.Join(got[to], ",") != template {
					t.Fatalf("emails = %v, want %v", got, tc.mails)
				}
			}
			if len(inApp.notices) != 1 || inApp.notices[0].userID != tc.to || inApp.notices[0].title != tc.want ||
				!strings.Contains(inApp.notices[0].body, emails.When(due)) {
				t.Fatalf("notices = %+v", inApp.notices)
			}
		})
	}
}

func TestReturnFirstRulingWords(t *testing.T) {
	at := time.Date(2026, 12, 12, 9, 0, 0, 0, time.UTC)
	order := testOrder(db.EscrowStateDisputed)
	notices := inAppNotices(services.Event{Kind: services.EventDisputeRuled, Order: order, UserID: buyerID, Item: "refund_buyer", ExpiresAt: &at, ReturnFirst: true})
	if len(notices) != 1 || !strings.Contains(notices[0].message, "once the item is back") || !strings.Contains(notices[0].message, "72 hours") {
		t.Fatalf("ruled notice = %+v", notices)
	}
	notices = inAppNotices(services.Event{Kind: services.EventDisputeRuled, Order: order, UserID: buyerID, Item: "refund_buyer", ExpiresAt: &at})
	if len(notices) != 1 || !strings.Contains(notices[0].message, "The money moves on") {
		t.Fatalf("no-return ruled notice = %+v", notices)
	}

	_, verdict := emails.DisputeVerdict{UserName: "Ada", Outcome: ReturnFirstSummary(true), AppealBy: at, ReturnFirst: true}.Build(emails.Links{})
	if text := strings.Join(verdict.Paragraphs, " "); !strings.Contains(text, "72 hours to send the item back") || strings.Contains(text, "The money moves on") {
		t.Fatalf("verdict email = %q", text)
	}
	_, ret := emails.DisputeReturn{UserName: "Ada", ReturnBy: at, Ruled: true}.Build(emails.Links{})
	if text := strings.Join(ret.Paragraphs, " "); !strings.Contains(text, "ruling is final") || strings.Contains(text, "A return was agreed") {
		t.Fatalf("return email = %q", text)
	}
	_, shipped := emails.DisputeReturnShipped{UserName: "Tunde", CheckBy: at}.Build(emails.Links{})
	if text := strings.Join(shipped.Paragraphs, " "); !strings.Contains(text, "buyer is refunded") || !strings.Contains(text, emails.When(at)) {
		t.Fatalf("return shipped email = %q", text)
	}
}

// A day before a ruling's return check is due, the seller is emailed and
// told in the bell that silence refunds the buyer; the buyer gets nothing.
func TestReturnCheckDueReminder(t *testing.T) {
	due := time.Date(2026, 12, 14, 15, 0, 0, 0, time.UTC)
	order := testOrder(db.EscrowStateDisputed)
	mailer, inApp := &fakeMailer{}, &chatInApp{}
	n := New(mailer, nil, lookup, "https://www.scrowpoint.test").WithInApp(inApp)
	n.Handle(services.Event{Kind: services.EventDisputeReturnCheckDue, Order: order, UserID: sellerID, ExpiresAt: &due})
	n.Handle(services.Event{Kind: services.EventDisputeReturnCheckDue, Order: order, UserID: buyerID, ExpiresAt: &due})
	n.Wait()
	if got := mailer.byRecipient(); len(got) != 1 || strings.Join(got["tunde@example.com"], ",") != "dispute_return_check_due" {
		t.Fatalf("emails = %v", got)
	}
	if len(inApp.notices) != 1 || inApp.notices[0].userID != sellerID || inApp.notices[0].title != "Has it come back?" ||
		!strings.Contains(inApp.notices[0].body, "hasn't arrived") || !strings.Contains(inApp.notices[0].body, emails.When(due)) ||
		!strings.Contains(inApp.notices[0].body, "the buyer is refunded") {
		t.Fatalf("notices = %+v", inApp.notices)
	}
	_, mail := emails.DisputeReturnCheckDue{UserName: "Tunde", CheckBy: due}.Build(emails.Links{})
	if text := strings.Join(mail.Paragraphs, " "); !strings.Contains(text, "hasn't arrived or isn't as sent, by "+emails.When(due)) ||
		!strings.Contains(text, "If you don't, the buyer is refunded.") {
		t.Fatalf("reminder email = %q", text)
	}
}
