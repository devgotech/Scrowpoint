package notify

import (
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

// Every payout account change emails the seller from Security and adds a bell
// notice, naming the account by bank and last 4 digits only, in Lagos time,
// with a way to secure the account.
func TestPayoutAccountChangesAlertTheSellerAtOnce(t *testing.T) {
	at := time.Date(2026, 12, 12, 13, 5, 0, 0, time.UTC) // 2:05 PM in Lagos
	hold := at.Add(24 * time.Hour)
	account := func(business bool) *db.SavedPaymentMethod {
		m := &db.SavedPaymentMethod{ID: uuid.New(), UserID: sellerID, Type: db.PaymentMethodTypeBank, BankName: "GTBank",
			AccountNumberLast4: "4821", AccountName: "TUNDE BAKARE", MaskedDetails: "GTBank •••• 4821", UpdatedAt: at}
		if business {
			m.AccountType = "business"
			m.AccountName = "BAKARE GADGETS LTD"
		}
		return m
	}
	added, removed, promoted, business := account(false), account(false), account(false), account(true)
	added.PayoutHoldUntil, business.PayoutHoldUntil = &hold, &hold
	removed.DeletedAt = &at
	promoted.IsDefault = true
	cases := []struct {
		name  string
		ev    services.Event
		title string
		wants []string
	}{
		{"added", services.Event{Kind: services.EventPayoutAccountAdded, Account: added}, "Payout account added",
			[]string{"Payout account added", "Sun 13 Dec 2026, 14:05 WAT", "payouts to it start at"}},
		{"business added", services.Event{Kind: services.EventPayoutAccountAdded, Account: business}, "Payout account added",
			[]string{"Payout account added", "payouts to it start at"}},
		{"removed", services.Event{Kind: services.EventPayoutAccountRemoved, Account: removed}, "Payout account removed",
			[]string{"Payout account removed", "Sat 12 Dec 2026, 14:05 WAT"}},
		{"made default", services.Event{Kind: services.EventPayoutAccountDefault, Account: promoted}, "Default payout account changed",
			[]string{"is now the default bank account"}},
		{"auto-promoted", services.Event{Kind: services.EventPayoutAccountDefault, Account: promoted, Automatic: true}, "Default payout account changed",
			[]string{"Your default payout account was removed"}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			mailer, inApp := &fakeMailer{}, &chatInApp{}
			n := New(mailer, nil, lookup, "https://www.scrowpoint.test").WithInApp(inApp)
			n.Handle(tc.ev)
			n.Wait()
			if len(mailer.sent) != 1 || mailer.sent[0].To != "tunde@example.com" || mailer.sent[0].Template != "payout_account_changed" ||
				mailer.sent[0].Category != services.EmailSecurity {
				t.Fatalf("sent = %+v", mailer.sent)
			}
			body := mailer.sent[0].Body
			for _, want := range append(tc.wants, "GTBank •••• 4821", "Wasn't you? Secure your account",
				"https://www.scrowpoint.test/settings/profile#security") {
				if !strings.Contains(body, want) {
					t.Errorf("email lacks %q:\n%s", want, body)
				}
			}
			if len(inApp.notices) != 1 {
				t.Fatalf("notices = %+v", inApp.notices)
			}
			notice := inApp.notices[0]
			if notice.userID != sellerID || notice.title != tc.title || notice.link != "/settings/profile#security" ||
				!strings.Contains(notice.body, "GTBank •••• 4821") || !strings.Contains(notice.body, "WAT") ||
				!strings.Contains(notice.body, "Wasn't you? Secure your account.") {
				t.Fatalf("notice = %+v", notice)
			}
			// Masked to the last 4 digits: no account holder name, no other digits.
			for _, text := range []string{body, mailer.sent[0].HTML, notice.body} {
				if strings.Contains(text, "TUNDE BAKARE") || strings.Contains(text, "BAKARE GADGETS") || strings.Contains(text, "0123") {
					t.Errorf("unmasked details in %q", text)
				}
			}
		})
	}
}
