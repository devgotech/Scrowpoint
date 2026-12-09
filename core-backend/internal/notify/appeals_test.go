package notify

import (
	"reflect"
	"strings"
	"testing"
	"time"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

func TestRulingAndAppealEmails(t *testing.T) {
	at := time.Now().Add(24 * time.Hour)
	order := testOrder(db.EscrowStateDisputed)
	cases := []struct {
		ev   services.Event
		want map[string][]string
	}{
		{services.Event{Kind: services.EventDisputeRuled, Order: order, UserID: buyerID, Item: "split", Amount: 60000, ExpiresAt: &at},
			map[string][]string{"ada@example.com": {"dispute_verdict"}}},
		{services.Event{Kind: services.EventDisputeAppealed, Order: order, UserID: sellerID, Reason: "buyer", ExpiresAt: &at},
			map[string][]string{"tunde@example.com": {"dispute_appeal_received"}}},
		{services.Event{Kind: services.EventDisputeAppealDecided, Order: order, UserID: buyerID, Reason: "upheld", Item: "release_to_seller"},
			map[string][]string{"ada@example.com": {"dispute_appeal_decided"}}},
	}
	for _, tc := range cases {
		t.Run(string(tc.ev.Kind), func(t *testing.T) {
			mailer := &fakeMailer{}
			n := New(mailer, nil, lookup, "https://www.scrowpoint.test")
			n.Handle(tc.ev)
			n.Wait()
			if got := mailer.byRecipient(); !reflect.DeepEqual(got, tc.want) {
				t.Errorf("emails = %v, want %v", got, tc.want)
			}
		})
	}
	notices := inAppNotices(services.Event{Kind: services.EventDisputeAppealed, Order: order, UserID: sellerID, Reason: "buyer"})
	if len(notices) != 1 || !strings.Contains(notices[0].title, "buyer appealed") {
		t.Errorf("appeal notice = %+v", notices)
	}
	if got := RulingSummary("split", 60000, "NGN", true); !strings.Contains(got, "₦60,000") || !strings.Contains(got, "you keep") {
		t.Errorf("summary = %q", got)
	}
}
