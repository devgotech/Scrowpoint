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

// The seller's return address: who is emailed and told in the bell, and
// that no email or notice is ever about chat or carries the address.
func TestReturnAddressNotices(t *testing.T) {
	at := time.Date(2026, 12, 14, 15, 0, 0, 0, time.UTC)
	order := testOrder(db.EscrowStateDisputed)
	for _, tc := range []struct {
		name  string
		ev    services.Event
		mails map[string]string
		to    uuid.UUID
		title string
	}{
		{"ruling, waiting for the address (buyer)", services.Event{Kind: services.EventDisputeReturnRequired, UserID: buyerID, AddressBy: &at},
			map[string]string{"ada@example.com": "dispute_return"}, buyerID, "The item goes back first"},
		{"ruling, waiting for the address (seller)", services.Event{Kind: services.EventDisputeReturnRequired, UserID: sellerID, AddressBy: &at},
			map[string]string{}, sellerID, "Give the return address"},
		{"seller accepted, waiting for the address", services.Event{Kind: services.EventDisputeReturnAccepted, UserID: buyerID, AddressBy: &at},
			map[string]string{"ada@example.com": "dispute_return"}, buyerID, "The seller accepted a return"},
		{"address ready", services.Event{Kind: services.EventDisputeReturnAddressReady, UserID: buyerID, ExpiresAt: &at},
			map[string]string{"ada@example.com": "dispute_return_address_ready"}, buyerID, "The return address is ready"},
		{"address changed", services.Event{Kind: services.EventDisputeReturnAddressReady, UserID: buyerID, ExpiresAt: &at, Reason: "changed"},
			map[string]string{"ada@example.com": "dispute_return_address_ready"}, buyerID, "The return address has changed"},
		{"reminder", services.Event{Kind: services.EventDisputeReturnAddressDue, UserID: sellerID, ExpiresAt: &at},
			map[string]string{"tunde@example.com": "dispute_return_address_due"}, sellerID, "Give the return address"},
		{"missed (buyer)", services.Event{Kind: services.EventDisputeReturnAddressMissed, UserID: buyerID},
			map[string]string{"ada@example.com": "dispute_return_address_missed"}, buyerID, "Refunded without a return"},
		{"missed (seller)", services.Event{Kind: services.EventDisputeReturnAddressMissed, UserID: sellerID},
			map[string]string{"tunde@example.com": "dispute_return_address_missed"}, sellerID, "The buyer is refunded"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			mailer, inApp := &fakeMailer{}, &chatInApp{}
			n := New(mailer, nil, lookup, "https://www.scrowpoint.test").WithInApp(inApp)
			ev := tc.ev
			ev.Order = order
			n.Handle(ev)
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
			if len(inApp.notices) != 1 || inApp.notices[0].userID != tc.to || inApp.notices[0].title != tc.title {
				t.Fatalf("notices = %+v", inApp.notices)
			}
			if body := strings.ToLower(inApp.notices[0].body); strings.Contains(body, "chat") {
				t.Fatalf("notice mentions chat: %q", body)
			}
		})
	}
}

func TestReturnAddressEmailWords(t *testing.T) {
	at := time.Date(2026, 12, 14, 15, 0, 0, 0, time.UTC)
	for name, e := range map[string]emails.Email{
		"waiting":        emails.DisputeReturn{UserName: "Ada", AddressBy: at, Ruled: true},
		"ready":          emails.DisputeReturnAddressReady{UserName: "Ada", ReturnBy: at},
		"due":            emails.DisputeReturnAddressDue{UserName: "Tunde", GiveBy: at},
		"missed buyer":   emails.DisputeReturnAddressMissed{UserName: "Ada", Role: emails.Buyer},
		"missed seller":  emails.DisputeReturnAddressMissed{UserName: "Tunde", Role: emails.Seller},
		"ruled, running": emails.DisputeReturn{UserName: "Ada", ReturnBy: at, Ruled: true},
	} {
		_, c := e.Build(emails.Links{})
		text := strings.ToLower(strings.Join(c.Paragraphs, " ") + " " + c.Note + " " + c.Preheader)
		if strings.Contains(text, "chat") {
			t.Errorf("%s mentions chat: %q", name, text)
		}
	}
	_, waiting := emails.DisputeReturn{UserName: "Ada", AddressBy: at}.Build(emails.Links{})
	if text := strings.Join(waiting.Paragraphs, " "); !strings.Contains(text, emails.When(at)) || !strings.Contains(text, "refunded without sending it back") {
		t.Fatalf("waiting email = %q", text)
	}
}
