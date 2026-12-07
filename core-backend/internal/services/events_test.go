package services

import (
	"context"
	"sync"
	"testing"
	"time"

	"core-backend/internal/db"
)

type eventRecorder struct {
	mu     sync.Mutex
	events []Event
}

func (r *eventRecorder) listen(ev Event) {
	r.mu.Lock()
	r.events = append(r.events, ev)
	r.mu.Unlock()
}

func (r *eventRecorder) kinds() []EventKind {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := make([]EventKind, len(r.events))
	for i, ev := range r.events {
		out[i] = ev.Kind
	}
	return out
}

func TestOrderLifecycleReportsEachStepOnce(t *testing.T) {
	escrow, orders, order, buyerID := escrowTestFixture(db.EscrowStateCreated)
	events, rec := NewEvents(), &eventRecorder{}
	events.Listen(rec.listen)
	orders.SetEvents(events)
	escrow.SetEvents(events)
	ctx := context.Background()

	if _, err := escrow.FundEscrow(ctx, order.ID, buyerID, db.PaymentMethodCard, "ref"); err != nil {
		t.Fatal(err)
	}
	if _, err := escrow.TransitionToInTransit(ctx, order.ID, order.Listing.SellerID, "TRK-1", "GIG", testProof(order.Listing.SellerID, "")); err != nil {
		t.Fatal(err)
	}
	delivered, err := orders.ConfirmReceipt(ctx, order.ID, buyerID)
	if err != nil {
		t.Fatal(err)
	}

	// Reminders: none while more than 12 hours are left, one inside that, never twice.
	if n := orders.SendInspectionReminders(time.Now()); n != 0 {
		t.Fatalf("reminded %d orders with 48 hours left", n)
	}
	late := delivered.InspectionExpiresAt.Add(-11 * time.Hour)
	if n := orders.SendInspectionReminders(late); n != 1 {
		t.Fatalf("reminders = %d, want 1", n)
	}
	if n := orders.SendInspectionReminders(late.Add(time.Hour)); n != 0 {
		t.Fatalf("reminder sent twice")
	}

	if _, err := orders.ConfirmReceipt(ctx, order.ID, buyerID); err != nil {
		t.Fatal(err)
	}

	want := []EventKind{EventOrderFunded, EventOrderShipped, EventOrderDelivered, EventOrderInspectionEnding, EventOrderReleased}
	got := rec.kinds()
	if len(got) != len(want) {
		t.Fatalf("events = %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("events = %v, want %v", got, want)
		}
	}
	shipped := rec.events[1].Order
	if shipped.TrackingNumber != "TRK-1" || shipped.TrackingCarrier != "GIG" || rec.events[1].SellerID() != order.Listing.SellerID {
		t.Fatalf("shipped event = %+v", shipped)
	}
	if rec.events[4].Order.EscrowState != db.EscrowStateCompleted {
		t.Fatalf("released event state = %s", rec.events[4].Order.EscrowState)
	}
	// Events carry copies: later changes to the order don't reach them.
	if rec.events[0].Order.EscrowState != db.EscrowStateFundsHeld {
		t.Fatalf("funded event was changed afterwards: %s", rec.events[0].Order.EscrowState)
	}
}

func TestRefundAndManualReleaseAreReported(t *testing.T) {
	for _, tc := range []struct {
		name string
		run  func(*EscrowService, *db.Order) error
		want EventKind
	}{
		{"refund", func(s *EscrowService, o *db.Order) error {
			_, err := s.RefundBuyer(context.Background(), o.ID, "ruling")
			return err
		}, EventOrderRefunded},
		{"release", func(s *EscrowService, o *db.Order) error {
			_, err := s.ReleaseFundsToSeller(context.Background(), o.ID, true, "ruling")
			return err
		}, EventOrderReleased},
	} {
		t.Run(tc.name, func(t *testing.T) {
			// Refunds and mediator releases happen from a dispute.
			escrow, _, order, buyerID := escrowTestFixture(db.EscrowStateCreated)
			if _, err := escrow.FundEscrow(context.Background(), order.ID, buyerID, db.PaymentMethodCard, "ref"); err != nil {
				t.Fatal(err)
			}
			order.EscrowState = db.EscrowStateDisputed
			events, rec := NewEvents(), &eventRecorder{}
			events.Listen(rec.listen)
			escrow.SetEvents(events)
			if err := tc.run(escrow, order); err != nil {
				t.Fatal(err)
			}
			if got := rec.kinds(); len(got) != 1 || got[0] != tc.want {
				t.Fatalf("events = %v, want [%s]", got, tc.want)
			}
		})
	}
}

func TestNilEventsAreSafe(t *testing.T) {
	escrow, _, order, buyerID := escrowTestFixture(db.EscrowStateCreated)
	if _, err := escrow.FundEscrow(context.Background(), order.ID, buyerID, db.PaymentMethodCard, "ref"); err != nil {
		t.Fatal(err)
	}
}
