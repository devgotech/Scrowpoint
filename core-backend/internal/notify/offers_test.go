package notify

import (
	"reflect"
	"strings"
	"testing"
	"time"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

func TestOfferEmailsAndNotices(t *testing.T) {
	due := time.Now().Add(48 * time.Hour)
	order := testOrder(db.EscrowStateDisputed)
	cases := []struct {
		ev   services.Event
		want map[string][]string
	}{
		{services.Event{Kind: services.EventDisputeOfferMade, Order: order, UserID: buyerID, Amount: 75000, ExpiresAt: &due},
			map[string][]string{"ada@example.com": {"dispute_offer_made"}}},
		{services.Event{Kind: services.EventDisputeOfferAccepted, Order: order, UserID: sellerID, Amount: 75000, Reason: "seller:accepted"},
			map[string][]string{"tunde@example.com": {"dispute_offer_answered"}}},
		{services.Event{Kind: services.EventDisputeOfferDeclined, Order: order, UserID: sellerID, Amount: 75000, Reason: "seller:expired"},
			map[string][]string{"tunde@example.com": {"dispute_offer_answered"}}},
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
	notices := inAppNotices(services.Event{Kind: services.EventDisputeOfferMade, Order: order, UserID: buyerID, Amount: 75000, ExpiresAt: &due})
	if len(notices) != 1 || notices[0].to != buyerID || !strings.Contains(notices[0].message, "₦75,000") {
		t.Errorf("offer notice = %+v", notices)
	}
	notices = inAppNotices(services.Event{Kind: services.EventDisputeOfferDeclined, Order: order, UserID: sellerID, Amount: 75000, Reason: "seller:expired"})
	if len(notices) != 1 || notices[0].to != sellerID || !strings.Contains(notices[0].message, "Nobody settled") {
		t.Errorf("declined notice = %+v", notices)
	}
}
