package notify

import (
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

func shipOrder(state db.EscrowState) *db.Order {
	o := testOrder(state)
	shipBy := time.Date(2026, 12, 8, 18, 0, 0, 0, time.UTC)
	o.ShipBy = &shipBy
	start := shipBy.Add(time.Hour)
	o.ShipCancel = &db.ShipCancel{StartedAt: start, ObjectBy: start.Add(24 * time.Hour)}
	o.ShipExtension = &db.ShipExtension{Reason: db.ShipExtensionHoliday, Status: db.ShipExtensionPending,
		RequestedAt: shipBy.Add(-10 * time.Hour), AnswerBy: shipBy.Add(2 * time.Hour), OldShipBy: shipBy, NewShipBy: shipBy.Add(48 * time.Hour)}
	return o
}

func TestShipDeadlineStepsEmailAndBellTheRightPeople(t *testing.T) {
	objected := shipOrder(db.EscrowStateInTransit)
	objected.ShipCancel.Outcome = db.ShipCancelObjected
	objected.ShipCancel.Objection = &db.ShipObjection{CourierDate: objected.ShipCancel.StartedAt.Add(-3 * time.Hour), Carrier: "GIG", TrackingNumber: "GIG-9"}
	refunded := shipOrder(db.EscrowStateRefunded)
	refunded.BuyerRefundAmount = refunded.TotalAmount
	auto := shipOrder(db.EscrowStateFundsHeld)
	auto.ShipExtension.Status = db.ShipExtensionAutoGranted

	cases := []struct {
		name       string
		ev         services.Event
		buyer      string // the buyer's emails, comma-separated
		seller     string
		buyerBell  bool
		sellerBell bool
		says       map[string][]string // recipient -> words their email must contain
	}{
		{"reminder", services.Event{Kind: services.EventOrderShipByDue, Order: shipOrder(db.EscrowStateFundsHeld), Amount: 24},
			"", "order_ship_by_reminder", false, true,
			map[string][]string{"tunde@example.com": {"24 hours left", "strike"}}},
		{"extension asked", services.Event{Kind: services.EventOrderShipExtensionAsked, Order: shipOrder(db.EscrowStateFundsHeld)},
			"order_ship_extension_requested", "", true, true,
			map[string][]string{"ada@example.com": {"2 more days", "a public holiday", "Answer by"}}},
		{"extension granted with no answer", services.Event{Kind: services.EventOrderShipExtensionAnswered, Order: auto},
			"order_ship_extension_answered", "order_ship_extension_answered", true, true, nil},
		{"cancel started", services.Event{Kind: services.EventOrderShipCancelStarted, Order: shipOrder(db.EscrowStateCancelPending)},
			"order_ship_cancel_started", "order_ship_cancel_started", true, true,
			map[string][]string{
				"tunde@example.com": {"Order cancelled: shipping time ran out", "If you already sent it, show proof within 24 hours. If you haven't, don't send it.", "Proof by"},
				"ada@example.com":   {"₦697,275", "including our fee", "I got it, keep the order"},
			}},
		{"seller objected", services.Event{Kind: services.EventOrderShipCancelObjected, Order: objected},
			"order_ship_cancel_objected", "", true, true,
			map[string][]string{"ada@example.com": {"This isn't right", "GIG-9"}}},
		{"buyer kept it", services.Event{Kind: services.EventOrderShipCancelKept, Order: shipOrder(db.EscrowStateInspectionPeriod)},
			"order_delivered", "order_ship_cancel_kept", true, true,
			map[string][]string{"tunde@example.com": {"no strike"}}},
		{"refunded", services.Event{Kind: services.EventOrderShipCancelRefunded, Order: refunded, Strikes: 1},
			"order_ship_cancel_refunded", "order_ship_cancel_refunded", true, true,
			map[string][]string{"ada@example.com": {"₦697,275", "including our fee"}, "tunde@example.com": {"strike 1 of 3 in 90 days", "off sale"}}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			mailer, inApp := &fakeMailer{}, &chatInApp{}
			n := New(mailer, nil, lookup, "https://www.scrowpoint.test").WithInApp(inApp)
			n.Handle(tc.ev)
			n.Wait()
			got := mailer.byRecipient()
			if strings.Join(got["ada@example.com"], ",") != tc.buyer || strings.Join(got["tunde@example.com"], ",") != tc.seller {
				t.Fatalf("sent %v, want buyer %q seller %q", got, tc.buyer, tc.seller)
			}
			for _, msg := range mailer.sent {
				for _, want := range tc.says[msg.To] {
					if !strings.Contains(msg.Subject+"\n"+msg.Body, want) {
						t.Errorf("%s's email lacks %q:\n%s\n%s", msg.To, want, msg.Subject, msg.Body)
					}
				}
			}
			bells := map[uuid.UUID]bool{}
			for _, notice := range inApp.notices {
				bells[notice.userID] = true
				if notice.title == "" || notice.body == "" || !strings.HasPrefix(notice.link, "/") {
					t.Errorf("notice = %+v", notice)
				}
			}
			if bells[buyerID] != tc.buyerBell || bells[sellerID] != tc.sellerBell {
				t.Fatalf("bells = %+v, want buyer %v seller %v", inApp.notices, tc.buyerBell, tc.sellerBell)
			}
		})
	}
}

func TestFundedEmailGivesTheSellerTheShipByTime(t *testing.T) {
	mailer := &fakeMailer{}
	n := New(mailer, nil, lookup, "https://www.scrowpoint.test")
	n.Handle(services.Event{Kind: services.EventOrderFunded, Order: shipOrder(db.EscrowStateFundsHeld)})
	n.Wait()
	for _, msg := range mailer.sent {
		if msg.To == "tunde@example.com" && (!strings.Contains(msg.Body, "Ship by") || !strings.Contains(msg.Body, "Tue 8 Dec 2026, 19:00 WAT")) {
			t.Fatalf("ship-now email lacks the deadline:\n%s", msg.Body)
		}
	}
}
