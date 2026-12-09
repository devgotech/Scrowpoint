package notify

import (
	"reflect"
	"strings"
	"testing"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

func TestReturnCostEmails(t *testing.T) {
	cost := &db.ReturnCost{ID: uuid.New(), OrderID: uuid.New(), Amount: 6000, ClaimedAmount: 6500, Currency: "NGN"}
	repay := &db.Payout{SellerID: sellerID, Kind: db.PayoutKindReturnCost, Amount: 6000, Currency: "NGN"}
	account := &db.SavedPaymentMethod{MaskedDetails: "Access Bank •••• 1180"}
	cases := []struct {
		ev   services.Event
		want map[string][]string
	}{
		{services.Event{Kind: services.EventReturnCostApproved, UserID: sellerID, ReturnCost: cost, Item: "Apple iPhone 13"},
			map[string][]string{"tunde@example.com": {"return_cost_approved"}}},
		{services.Event{Kind: services.EventReturnCostDeclined, UserID: sellerID, ReturnCost: cost, Reason: "Wrong route on the receipt"},
			map[string][]string{"tunde@example.com": {"return_cost_declined"}}},
		{services.Event{Kind: services.EventReturnCostCharged, UserID: sellerID, ReturnCost: cost, Reason: "Screen was replaced"},
			map[string][]string{"tunde@example.com": {"return_cost_charged"}}},
		{services.Event{Kind: services.EventPayoutSent, Payout: repay, Account: account},
			map[string][]string{"tunde@example.com": {"return_cost_repaid"}}},
		{services.Event{Kind: services.EventPayoutHeld, Payout: repay, Account: &db.SavedPaymentMethod{}, Reason: "Add a bank account in your own name so we can pay you."},
			map[string][]string{"tunde@example.com": {"return_cost_repaid"}}},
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

	notices := inAppNotices(services.Event{Kind: services.EventPayoutSent, Payout: repay, Account: account})
	if len(notices) != 1 || !strings.Contains(notices[0].title, "return delivery cost") {
		t.Errorf("repaid notice = %+v", notices)
	}
	notices = inAppNotices(services.Event{Kind: services.EventReturnCostCharged, UserID: sellerID, ReturnCost: cost, Item: "Apple iPhone 13", Reason: "Screen was replaced"})
	if len(notices) != 1 || !strings.Contains(notices[0].message, "₦6,000") || !strings.Contains(notices[0].message, "Screen was replaced") {
		t.Errorf("charged notice = %+v", notices)
	}
}
