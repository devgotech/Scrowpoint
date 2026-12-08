package notify

import (
	"context"
	"errors"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

type fakeMailer struct {
	mu   sync.Mutex
	sent []services.EmailMessage
	fail bool
}

func (m *fakeMailer) Configured() bool { return true }

func (m *fakeMailer) SendMessage(_ context.Context, msg services.EmailMessage) error {
	m.mu.Lock()
	defer m.mu.Unlock()
	if m.fail {
		return errors.New("provider down")
	}
	m.sent = append(m.sent, msg)
	return nil
}

func (m *fakeMailer) byRecipient() map[string][]string {
	out := map[string][]string{}
	for _, msg := range m.sent {
		out[msg.To] = append(out[msg.To], msg.Template)
	}
	for _, list := range out {
		sort.Strings(list)
	}
	return out
}

var (
	buyerID  = uuid.MustParse("11111111-1111-1111-1111-111111111111")
	sellerID = uuid.MustParse("22222222-2222-2222-2222-222222222222")
)

func lookup(_ context.Context, id uuid.UUID) (*db.User, error) {
	switch id {
	case buyerID:
		return &db.User{ID: id, Name: "Ada Obi", Email: "ada@example.com"}, nil
	case sellerID:
		return &db.User{ID: id, Name: "Tunde Bakare", Email: "tunde@example.com"}, nil
	}
	return nil, errors.New("not found")
}

func testOrder(state db.EscrowState) *db.Order {
	ends := time.Date(2026, 12, 7, 18, 0, 0, 0, time.UTC)
	return &db.Order{
		ID: uuid.MustParse("3f2a9c1b-7d4e-4a8b-9c0d-1e2f3a4b5c6d"), BuyerID: buyerID, EscrowState: state,
		ItemPrice: 685000, PlatformFee: 10275, GatewayFee: 2000, TotalAmount: 697275, Currency: "NGN",
		TrackingNumber: "GIG-1", TrackingCarrier: "GIG Logistics", InspectionExpiresAt: &ends,
		Listing: &db.Listing{SellerID: sellerID, Brand: "Apple", Model: "iPhone 14 Pro"},
	}
}

func cancelledOrder(reason string) *db.Order {
	o := testOrder(db.EscrowStateCancelled)
	o.CancelReason = reason
	return o
}

func TestEachEventEmailsTheRightPeople(t *testing.T) {
	account := &db.SavedPaymentMethod{UserID: sellerID, BankName: "GTBank", AccountNumberLast4: "4821"}
	cases := []struct {
		ev   services.Event
		want map[string][]string
	}{
		{services.Event{Kind: services.EventOrderPlaced, Order: testOrder(db.EscrowStateCreated)},
			map[string][]string{}}, // nothing until Paystack confirms payment
		{services.Event{Kind: services.EventOrderFunded, Order: testOrder(db.EscrowStateFundsHeld)},
			map[string][]string{"ada@example.com": {"order_funds_held"}, "tunde@example.com": {"order_ship_now"}}},
		{services.Event{Kind: services.EventOrderShipped, Order: testOrder(db.EscrowStateInTransit)},
			map[string][]string{"ada@example.com": {"order_shipped"}}},
		{services.Event{Kind: services.EventOrderDelivered, Order: testOrder(db.EscrowStateInspectionPeriod)},
			map[string][]string{"ada@example.com": {"order_delivered"}}},
		{services.Event{Kind: services.EventOrderInspectionEnding, Order: testOrder(db.EscrowStateInspectionPeriod)},
			map[string][]string{"ada@example.com": {"order_inspection_ending"}}},
		{services.Event{Kind: services.EventOrderReleased, Order: testOrder(db.EscrowStateCompleted)},
			map[string][]string{"ada@example.com": {"order_receipt"}, "tunde@example.com": {"order_funds_released"}}},
		// Released by a mediator: the seller hears, the buyer gets no "thanks" receipt.
		{services.Event{Kind: services.EventOrderReleased, Order: testOrder(db.EscrowStateReleasedManual)},
			map[string][]string{"tunde@example.com": {"order_funds_released"}}},
		// The buyer cancelled it themselves: only the seller hears.
		{services.Event{Kind: services.EventOrderCancelled, Order: cancelledOrder(db.CancelReasonBuyer)},
			map[string][]string{"tunde@example.com": {"order_cancelled"}}},
		// Lapsed unpaid after 24 hours: both are told.
		{services.Event{Kind: services.EventOrderCancelled, Order: cancelledOrder(db.CancelReasonExpired)},
			map[string][]string{"ada@example.com": {"order_cancelled"}, "tunde@example.com": {"order_cancelled"}}},
		{services.Event{Kind: services.EventOrderRefunded, Order: testOrder(db.EscrowStateRefunded)},
			map[string][]string{"ada@example.com": {"refund_issued"}}},
		{services.Event{Kind: services.EventPayoutSent, Payout: &db.Payout{SellerID: sellerID, Amount: 674725, Currency: "NGN", Reference: "BH-1"}, Account: account},
			map[string][]string{"tunde@example.com": {"payout_sent"}}},
		{services.Event{Kind: services.EventPayoutAccountHeld, Account: account},
			map[string][]string{"tunde@example.com": {"payout_account_held"}}},
		{services.Event{Kind: services.EventPayoutAccountApproved, Account: account},
			map[string][]string{"tunde@example.com": {"payout_account_approved"}}},
		{services.Event{Kind: services.EventPayoutAccountRejected, Account: account, Reason: "Company account"},
			map[string][]string{"tunde@example.com": {"payout_account_rejected"}}},
	}
	for _, tc := range cases {
		t.Run(string(tc.ev.Kind)+"/"+stateOf(tc.ev), func(t *testing.T) {
			mailer, emailLog := &fakeMailer{}, services.NewEmailLog()
			n := New(mailer, emailLog, lookup, "https://www.scrowpoint.test")
			n.Handle(tc.ev)
			n.Wait()
			got := mailer.byRecipient()
			if len(got) != len(tc.want) {
				t.Fatalf("sent %v, want %v", got, tc.want)
			}
			for to, templates := range tc.want {
				if strings.Join(got[to], ",") != strings.Join(templates, ",") {
					t.Fatalf("sent %v, want %v", got, tc.want)
				}
			}
			for _, msg := range mailer.sent {
				if msg.HTML == "" || len(msg.Inline) != 1 {
					t.Fatalf("%s was not rendered from a template", msg.Template)
				}
			}
		})
	}
}

func stateOf(ev services.Event) string {
	if ev.Order != nil {
		return string(ev.Order.EscrowState)
	}
	return "payout"
}

func TestOrderEmailsShowTheRightDetails(t *testing.T) {
	mailer := &fakeMailer{}
	n := New(mailer, nil, lookup, "https://www.scrowpoint.test")
	n.Handle(services.Event{Kind: services.EventOrderReleased, Order: testOrder(db.EscrowStateCompleted)})
	n.Wait()
	for _, msg := range mailer.sent {
		if !strings.Contains(msg.Body, "#3F2A9C1B") || !strings.Contains(msg.Body, "Apple iPhone 14 Pro") ||
			!strings.Contains(msg.Body, "https://www.scrowpoint.test/") {
			t.Fatalf("%s lacks the order reference, item or links:\n%s", msg.Template, msg.Body)
		}
		switch msg.Template {
		case "order_funds_released": // the seller sees what they're paid: the item price
			if !strings.Contains(msg.Body, "₦685,000") || strings.Contains(msg.Body, "₦697,275") {
				t.Fatalf("seller amount wrong:\n%s", msg.Body)
			}
		case "order_receipt":
			for _, want := range []string{"₦685,000", "₦10,275", "₦2,000", "₦697,275", "/escrow/3f2a9c1b-7d4e-4a8b-9c0d-1e2f3a4b5c6d"} {
				if !strings.Contains(msg.Body, want) {
					t.Fatalf("receipt lacks %s:\n%s", want, msg.Body)
				}
			}
		}
	}
}

func TestUnknownRecipientsAndFailuresAreLogged(t *testing.T) {
	order := testOrder(db.EscrowStateFundsHeld)
	order.Listing.SellerID = uuid.New() // no such user: only the buyer is emailed
	mailer, emailLog := &fakeMailer{fail: true}, services.NewEmailLog()
	n := New(mailer, emailLog, lookup, "")
	n.Handle(services.Event{Kind: services.EventOrderFunded, Order: order})
	n.Wait()
	stats := emailLog.Stats(1)
	if stats.Totals[services.EmailResultFailed] != 1 || stats.Totals[services.EmailResultSent] != 0 {
		t.Fatalf("log totals = %+v", stats.Totals)
	}
}

func TestMoney(t *testing.T) {
	for _, tc := range []struct {
		amount   float64
		currency string
		want     string
	}{
		{685000, "NGN", "₦685,000"},
		{1250.5, "ngn", "₦1,250.50"},
		{999, "", "₦999"},
		{1234567.891, "NGN", "₦1,234,567.89"},
		{12, "USD", "USD 12.00"},
		{0.05, "NGN", "₦0.05"},
	} {
		if got := Money(tc.amount, tc.currency); got != tc.want {
			t.Errorf("Money(%v, %q) = %q, want %q", tc.amount, tc.currency, got, tc.want)
		}
	}
}
