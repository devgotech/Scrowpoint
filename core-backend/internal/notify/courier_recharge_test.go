package notify

import (
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/emails"
	"core-backend/internal/services"
)

// The seller is told about a courier cost charged on a refund: in the ruling
// (email and bell), and when the charge is made.
func TestCourierCostTellsTheSeller(t *testing.T) {
	at := time.Date(2026, 12, 20, 9, 0, 0, 0, time.UTC)
	order := testOrder(db.EscrowStateDisputed)
	charge := &db.CourierRecharge{ID: uuid.New(), OrderID: order.ID, SellerID: sellerID, Amount: 3200, Currency: "NGN"}

	mailer := &fakeMailer{}
	n := New(mailer, nil, lookup, "https://www.scrowpoint.test")
	n.Handle(services.Event{Kind: services.EventCourierCostCharged, UserID: sellerID, CourierRecharge: charge, Item: "Apple iPhone 13", Reason: "Screen was replaced"})
	n.Wait()
	if got, want := mailer.byRecipient(), map[string][]string{"tunde@example.com": {"courier_cost_charged"}}; !reflect.DeepEqual(got, want) {
		t.Errorf("emails = %v, want %v", got, want)
	}
	notices := inAppNotices(services.Event{Kind: services.EventCourierCostCharged, UserID: sellerID, CourierRecharge: charge, Reason: "Screen was replaced"})
	if len(notices) != 1 || !strings.Contains(notices[0].message, "₦3,200") || !strings.Contains(notices[0].message, "next payout") ||
		!strings.Contains(notices[0].message, services.OrderNumber(order.ID)) || !strings.Contains(notices[0].message, "Screen was replaced") {
		t.Errorf("charged notice = %+v", notices)
	}

	ruled := services.Event{Kind: services.EventDisputeRuled, Order: order, UserID: sellerID, Item: "refund_buyer", ExpiresAt: &at, CourierCost: 3200}
	notices = inAppNotices(ruled)
	if len(notices) != 1 || !strings.Contains(notices[0].message, "₦3,200 for the courier") || !strings.Contains(notices[0].message, "next payout") {
		t.Errorf("ruling notice = %+v", notices)
	}
	// Waived or not applicable: no mention. The buyer never hears of it.
	ruled.CourierCost = 0
	if notices = inAppNotices(ruled); len(notices) != 1 || strings.Contains(notices[0].message, "courier") {
		t.Errorf("waived ruling notice = %+v", notices)
	}
	ruled.CourierCost, ruled.UserID = 3200, buyerID
	if notices = inAppNotices(ruled); len(notices) != 1 || strings.Contains(notices[0].message, "courier") {
		t.Errorf("buyer ruling notice = %+v", notices)
	}

	_, with := emails.DisputeVerdict{UserName: "Tunde", Order: emails.Order{ID: "x", Ref: "#1A2B3C4D"}, Outcome: "Full refund", AppealBy: at, CourierCost: "₦3,200"}.Build(emails.Links{})
	if text := strings.Join(with.Paragraphs, " "); !strings.Contains(text, "₦3,200 for the courier on order #1A2B3C4D will be taken from your next payout") {
		t.Errorf("ruling email = %q", text)
	}
	_, without := emails.DisputeVerdict{UserName: "Tunde", Order: emails.Order{ID: "x"}, Outcome: "Full refund", AppealBy: at}.Build(emails.Links{})
	if text := strings.Join(without.Paragraphs, " "); strings.Contains(text, "courier") {
		t.Errorf("waived ruling email = %q", text)
	}
}
