package services

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// setShipBy moves an order's deadline (tests only).
func (f *moneyFixture) setShipBy(id uuid.UUID, at time.Time) {
	f.orders.Mu.Lock()
	t := at
	f.orders.OrdersByID[id].ShipBy = &t
	f.orders.Mu.Unlock()
}

// lateOrder is a paid, unsent order whose deadline passed an hour ago.
func (f *moneyFixture) lateOrder() *db.Order {
	f.t.Helper()
	order := f.paidOrder(100000)
	paid := time.Now().Add(-ShipByWindow - time.Hour)
	f.orders.Mu.Lock()
	f.orders.OrdersByID[order.ID].PaidAt = &paid
	f.orders.Mu.Unlock()
	f.setShipBy(order.ID, paid.Add(ShipByWindow))
	return order
}

// cancelPending is a late order the buyer cancelled now.
func (f *moneyFixture) cancelPending() (*db.Order, time.Time) {
	f.t.Helper()
	order := f.lateOrder()
	now := time.Now()
	if _, err := f.escrow.BuyerShipCancel(f.ctx, order.ID, f.buyer.ID, now); err != nil {
		f.t.Fatalf("buyer cancel: %v", err)
	}
	return order, now
}

func countKind(rec *eventRecorder, kind EventKind) int {
	n := 0
	for _, k := range rec.kinds() {
		if k == kind {
			n++
		}
	}
	return n
}

func TestShipBySetWhenFunded(t *testing.T) {
	f, _ := sellerCancelFixture(t)
	before := time.Now()
	order := f.paidOrder(100000)
	got := f.storedOrder(order.ID)
	if got.PaidAt == nil || got.ShipBy == nil {
		t.Fatalf("paidAt %v shipBy %v, want both set", got.PaidAt, got.ShipBy)
	}
	if got.PaidAt.Before(before) || !got.ShipBy.Equal(got.PaidAt.Add(ShipByWindow)) || ShipByWindow != 72*time.Hour {
		t.Fatalf("paidAt %v shipBy %v, want shipBy = paid + 3 days", got.PaidAt, got.ShipBy)
	}
}

func TestShipByRemindersGoOnceEach(t *testing.T) {
	f, rec := sellerCancelFixture(t)
	order := f.paidOrder(100000)
	now := time.Now()
	f.setShipBy(order.ID, now.Add(30*time.Hour))

	steps := []struct {
		at        time.Time
		reminded  int
		wantHours []float64
	}{
		{now, 0, nil}, // 30 hours left: nothing
		{now.Add(7 * time.Hour), 1, []float64{24}},     // 23 hours left
		{now.Add(8 * time.Hour), 0, []float64{24}},     // never twice
		{now.Add(25 * time.Hour), 1, []float64{24, 6}}, // 5 hours left
		{now.Add(26 * time.Hour), 0, []float64{24, 6}},
		{now.Add(31 * time.Hour), 0, []float64{24, 6}}, // passed: no more reminders
	}
	for i, step := range steps {
		run := f.escrow.ProcessShipDeadlines(f.ctx, step.at)
		if run.Reminded != step.reminded {
			t.Fatalf("step %d: reminded %d, want %d", i, run.Reminded, step.reminded)
		}
		var hours []float64
		for _, ev := range rec.events {
			if ev.Kind == EventOrderShipByDue {
				hours = append(hours, ev.Amount)
				if ev.SellerID() != f.seller.ID {
					t.Fatalf("reminder without the seller: %+v", ev)
				}
			}
		}
		if len(hours) != len(step.wantHours) {
			t.Fatalf("step %d: reminders %v, want %v", i, hours, step.wantHours)
		}
		for j := range hours {
			if hours[j] != step.wantHours[j] {
				t.Fatalf("step %d: reminders %v, want %v", i, hours, step.wantHours)
			}
		}
	}

	// First seen with 5 hours left (after a restart): only the 6-hour one.
	f2, rec2 := sellerCancelFixture(t)
	late := f2.paidOrder(100000)
	f2.setShipBy(late.ID, now.Add(5*time.Hour))
	f2.escrow.ProcessShipDeadlines(f2.ctx, now)
	f2.escrow.ProcessShipDeadlines(f2.ctx, now.Add(time.Minute))
	if n := countKind(rec2, EventOrderShipByDue); n != 1 {
		t.Fatalf("reminders = %d, want just the 6-hour one", n)
	}
	got := f2.storedOrder(late.ID)
	if got.ShipByReminded24hAt == nil || got.ShipByReminded6hAt == nil {
		t.Fatalf("markers = %v / %v, want both set", got.ShipByReminded24hAt, got.ShipByReminded6hAt)
	}
}

func TestShipExtensionOnceAcceptDeclineAndAutoGrant(t *testing.T) {
	ask := ShipExtensionInput{Reason: db.ShipExtensionHoliday}

	t.Run("checks", func(t *testing.T) {
		f, _ := sellerCancelFixture(t)
		order := f.paidOrder(100000)
		now := time.Now()
		if _, err := f.escrow.RequestShipExtension(f.ctx, order.ID, f.seller.ID, ShipExtensionInput{Reason: "bored"}, now); !errors.Is(err, ErrShipExtensionReason) {
			t.Fatalf("bad reason: %v", err)
		}
		if _, err := f.escrow.RequestShipExtension(f.ctx, order.ID, f.seller.ID, ShipExtensionInput{Reason: db.ShipExtensionOther}, now); !errors.Is(err, ErrShipExtensionNote) {
			t.Fatalf("other without words: %v", err)
		}
		if _, err := f.escrow.RequestShipExtension(f.ctx, order.ID, f.buyer.ID, ask, now); !errors.Is(err, ErrNotOrderSeller) {
			t.Fatalf("buyer asking: %v", err)
		}
		if _, err := f.escrow.RequestShipExtension(f.ctx, order.ID, f.seller.ID, ask, now.Add(ShipByWindow)); !errors.Is(err, ErrShipExtensionLate) {
			t.Fatalf("after the deadline: %v", err)
		}
		if _, err := f.escrow.RequestShipExtension(f.ctx, order.ID, f.seller.ID, ask, now); err != nil {
			t.Fatal(err)
		}
		if _, err := f.escrow.RequestShipExtension(f.ctx, order.ID, f.seller.ID, ask, now); !errors.Is(err, ErrShipExtensionUsed) {
			t.Fatalf("second request: %v", err)
		}
		if _, err := f.escrow.AnswerShipExtension(f.ctx, order.ID, f.seller.ID, true, now); !errors.Is(err, ErrNotOrderBuyer) {
			t.Fatalf("seller answering: %v", err)
		}
	})

	for _, tc := range []struct {
		name     string
		answer   func(f *moneyFixture, id uuid.UUID, requested time.Time)
		status   string
		extended bool
	}{
		{"accepted", func(f *moneyFixture, id uuid.UUID, at time.Time) {
			if _, err := f.escrow.AnswerShipExtension(f.ctx, id, f.buyer.ID, true, at.Add(time.Hour)); err != nil {
				f.t.Fatal(err)
			}
		}, db.ShipExtensionAccepted, true},
		{"declined", func(f *moneyFixture, id uuid.UUID, at time.Time) {
			if _, err := f.escrow.AnswerShipExtension(f.ctx, id, f.buyer.ID, false, at.Add(time.Hour)); err != nil {
				f.t.Fatal(err)
			}
		}, db.ShipExtensionDeclined, false},
		{"no answer in 12 hours", func(f *moneyFixture, id uuid.UUID, at time.Time) {
			if run := f.escrow.ProcessShipDeadlines(f.ctx, at.Add(11*time.Hour)); run.Granted != 0 {
				f.t.Fatalf("granted early: %+v", run)
			}
			if run := f.escrow.ProcessShipDeadlines(f.ctx, at.Add(ShipExtensionAnswerWindow)); run.Granted != 1 {
				f.t.Fatalf("not granted at 12 hours: %+v", run)
			}
			if run := f.escrow.ProcessShipDeadlines(f.ctx, at.Add(13*time.Hour)); run.Granted != 0 {
				f.t.Fatalf("granted twice: %+v", run)
			}
		}, db.ShipExtensionAutoGranted, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f, rec := sellerCancelFixture(t)
			order := f.paidOrder(100000)
			requested := time.Now()
			oldShipBy := *f.storedOrder(order.ID).ShipBy
			// A reminder already went for the old deadline.
			f.orders.Mu.Lock()
			sent := requested
			f.orders.OrdersByID[order.ID].ShipByReminded24hAt = &sent
			f.orders.Mu.Unlock()
			if _, err := f.escrow.RequestShipExtension(f.ctx, order.ID, f.seller.ID, ask, requested); err != nil {
				t.Fatal(err)
			}
			tc.answer(f, order.ID, requested)
			got := f.storedOrder(order.ID)
			if got.ShipExtension == nil || got.ShipExtension.Status != tc.status || got.ShipExtension.AnsweredAt == nil {
				t.Fatalf("extension = %+v, want %s", got.ShipExtension, tc.status)
			}
			want := oldShipBy
			if tc.extended {
				want = oldShipBy.Add(ShipExtensionTime)
				if got.ShipByReminded24hAt != nil {
					t.Fatal("reminders weren't reset for the new deadline")
				}
			}
			if !got.ShipBy.Equal(want) {
				t.Fatalf("shipBy = %v, want %v", got.ShipBy, want)
			}
			if countKind(rec, EventOrderShipExtensionAsked) != 1 || countKind(rec, EventOrderShipExtensionAnswered) != 1 {
				t.Fatalf("events = %v", rec.kinds())
			}
			if _, err := f.escrow.AnswerShipExtension(f.ctx, order.ID, f.buyer.ID, true, requested.Add(2*time.Hour)); !errors.Is(err, ErrShipExtensionNotPending) {
				t.Fatalf("answering again: %v", err)
			}
		})
	}
}

func TestBuyerCancelOnlyAfterTheDeadline(t *testing.T) {
	f, rec := sellerCancelFixture(t)
	order := f.paidOrder(100000)
	shipBy := *f.storedOrder(order.ID).ShipBy
	if _, err := f.escrow.BuyerShipCancel(f.ctx, order.ID, f.buyer.ID, shipBy.Add(-time.Minute)); !errors.Is(err, ErrShipByNotPassed) {
		t.Fatalf("before the deadline: %v", err)
	}
	if _, err := f.escrow.BuyerShipCancel(f.ctx, order.ID, f.seller.ID, shipBy); !errors.Is(err, ErrNotOrderBuyer) {
		t.Fatalf("seller cancelling: %v", err)
	}
	// A request for more time still waiting is declined by the cancel.
	f.orders.Mu.Lock()
	f.orders.OrdersByID[order.ID].ShipExtension = &db.ShipExtension{Reason: db.ShipExtensionHoliday, Status: db.ShipExtensionPending,
		AnswerBy: shipBy.Add(time.Hour), OldShipBy: shipBy, NewShipBy: shipBy.Add(ShipExtensionTime)}
	f.orders.Mu.Unlock()
	got, err := f.escrow.BuyerShipCancel(f.ctx, order.ID, f.buyer.ID, shipBy)
	if err != nil {
		t.Fatalf("at the deadline: %v", err)
	}
	if got.EscrowState != db.EscrowStateCancelPending || got.ShipCancel == nil || got.ShipCancel.Automatic ||
		!got.ShipCancel.ObjectBy.Equal(shipBy.Add(ShipCancelHold)) || got.ShipExtension.Status != db.ShipExtensionDeclined {
		t.Fatalf("order = %s %+v ext %+v", got.EscrowState, got.ShipCancel, got.ShipExtension)
	}
	// The money stays held: nothing refunded, nothing to the seller.
	if got.BuyerRefundAmount != 0 || got.SellerPayoutAmount != 0 {
		t.Fatalf("money moved: refund %.2f payout %.2f", got.BuyerRefundAmount, got.SellerPayoutAmount)
	}
	f.payments.SweepMoney(f.ctx, time.Now())
	if n := len(f.paystack.calls("/refund")); n != 0 {
		t.Fatalf("refunded during the 24 hours (%d calls)", n)
	}
	if _, err := f.escrow.BuyerShipCancel(f.ctx, order.ID, f.buyer.ID, shipBy); !errors.Is(err, ErrShipCancelState) {
		t.Fatalf("cancelling twice: %v", err)
	}
	if countKind(rec, EventOrderShipCancelStarted) != 1 {
		t.Fatalf("events = %v", rec.kinds())
	}
	// The seller's own cancel no longer applies: the refund is under way.
	if _, err := f.escrow.SellerCancel(f.ctx, order.ID, f.seller.ID, SellerCancelInput{Reason: db.SellerCancelCantShip}); !errors.Is(err, ErrSellerCancelState) {
		t.Fatalf("seller cancel during cancel_pending: %v", err)
	}
}

func TestCancelStartsOnItsOwnOnDay5(t *testing.T) {
	f, rec := sellerCancelFixture(t)
	order := f.paidOrder(100000)
	shipBy := *f.storedOrder(order.ID).ShipBy
	if run := f.escrow.ProcessShipDeadlines(f.ctx, shipBy.Add(ShipCancelAutoAfter-time.Minute)); run.AutoCancelled != 0 {
		t.Fatalf("cancelled before day 5: %+v", run)
	}
	day5 := shipBy.Add(ShipCancelAutoAfter)
	if run := f.escrow.ProcessShipDeadlines(f.ctx, day5); run.AutoCancelled != 1 {
		t.Fatalf("not cancelled on day 5: %+v", run)
	}
	got := f.storedOrder(order.ID)
	if got.EscrowState != db.EscrowStateCancelPending || !got.ShipCancel.Automatic || !got.ShipCancel.StartedAt.Equal(day5) {
		t.Fatalf("order = %s %+v", got.EscrowState, got.ShipCancel)
	}
	if run := f.escrow.ProcessShipDeadlines(f.ctx, day5.Add(time.Minute)); run.AutoCancelled != 0 {
		t.Fatalf("cancelled twice: %+v", run)
	}
	if countKind(rec, EventOrderShipCancelStarted) != 1 {
		t.Fatalf("events = %v", rec.kinds())
	}

	// After an extension, day 5 counts from the new deadline.
	f2, _ := sellerCancelFixture(t)
	o2 := f2.paidOrder(100000)
	day5 = f2.storedOrder(o2.ID).ShipBy.Add(ShipCancelAutoAfter)
	asked := time.Now()
	if _, err := f2.escrow.RequestShipExtension(f2.ctx, o2.ID, f2.seller.ID, ShipExtensionInput{Reason: db.ShipExtensionWaitingStock}, asked); err != nil {
		t.Fatal(err)
	}
	if _, err := f2.escrow.AnswerShipExtension(f2.ctx, o2.ID, f2.buyer.ID, true, asked); err != nil {
		t.Fatal(err)
	}
	if run := f2.escrow.ProcessShipDeadlines(f2.ctx, day5); run.AutoCancelled != 0 {
		t.Fatalf("an extended order cancelled on the old day 5: %+v", run)
	}
	if run := f2.escrow.ProcessShipDeadlines(f2.ctx, day5.Add(ShipExtensionTime)); run.AutoCancelled != 1 {
		t.Fatalf("not cancelled on the extended day 5: %+v", run)
	}
}

func TestObjectionDatedBeforeTheCancelSendsItBackOnItsWay(t *testing.T) {
	f, rec := sellerCancelFixture(t)
	order, cancelledAt := f.cancelPending()
	sentAt := cancelledAt.Add(-2 * time.Hour)
	in := ShipObjectionInput{PhotoKeys: []string{testProofKey(f.seller.ID)}, CourierDate: sentAt, Carrier: "GIG", TrackingNumber: "GIG-55"}

	// Checks first: the buyer can't object, someone else's photo is refused.
	if _, err := f.escrow.ObjectToShipCancel(f.ctx, order.ID, f.buyer.ID, ShipObjectionInput{PhotoKeys: []string{testProofKey(f.buyer.ID)}, CourierDate: sentAt}, time.Now()); !errors.Is(err, ErrNotOrderSeller) {
		t.Fatalf("buyer objecting: %v", err)
	}
	var proofErr *ShipmentProofError
	if _, err := f.escrow.ObjectToShipCancel(f.ctx, order.ID, f.seller.ID, ShipObjectionInput{PhotoKeys: []string{testProofKey(f.buyer.ID)}, CourierDate: sentAt}, time.Now()); !errors.As(err, &proofErr) {
		t.Fatalf("someone else's photo: %v", err)
	}
	paid := *f.storedOrder(order.ID).PaidAt
	if _, err := f.escrow.ObjectToShipCancel(f.ctx, order.ID, f.seller.ID, ShipObjectionInput{PhotoKeys: in.PhotoKeys, CourierDate: paid.Add(-time.Hour)}, time.Now()); !errors.Is(err, ErrShipObjectionDate) {
		t.Fatalf("dated before payment: %v", err)
	}

	got, err := f.escrow.ObjectToShipCancel(f.ctx, order.ID, f.seller.ID, in, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if got.EscrowState != db.EscrowStateInTransit || got.ShippedAt == nil || !got.ShippedAt.Equal(sentAt) ||
		got.TrackingCarrier != "GIG" || got.TrackingNumber != "GIG-55" {
		t.Fatalf("order = %s shipped %v %q %q", got.EscrowState, got.ShippedAt, got.TrackingCarrier, got.TrackingNumber)
	}
	if got.ShipCancel.Outcome != db.ShipCancelObjected || got.ShipCancel.Objection == nil || len(got.ShipCancel.Objection.PhotoKeys) != 1 {
		t.Fatalf("cancel = %+v", got.ShipCancel)
	}
	if n := f.mustStrikes(f.seller.ID).ActiveStrikes; n != 0 {
		t.Fatalf("strikes = %d, want none", n)
	}
	if countKind(rec, EventOrderShipCancelObjected) != 1 {
		t.Fatalf("events = %v", rec.kinds())
	}
	// The 24-hour sweep has nothing left to do.
	if run := f.escrow.ProcessShipDeadlines(f.ctx, cancelledAt.Add(ShipCancelHold+time.Minute)); run.Refunded != 0 {
		t.Fatalf("refunded after a valid objection: %+v", run)
	}
	// The buyer can still receive it normally.
	if _, err := f.orders.MarkReceived(f.ctx, order.ID, f.buyer.ID); err != nil {
		t.Fatalf("mark received after the objection: %v", err)
	}
}

func TestObjectionDatedAfterTheCancelOrLateIsRefused(t *testing.T) {
	f, _ := sellerCancelFixture(t)
	order, cancelledAt := f.cancelPending()
	keys := []string{testProofKey(f.seller.ID)}
	for _, at := range []time.Time{cancelledAt, cancelledAt.Add(time.Minute)} {
		if _, err := f.escrow.ObjectToShipCancel(f.ctx, order.ID, f.seller.ID, ShipObjectionInput{PhotoKeys: keys, CourierDate: at}, cancelledAt.Add(time.Hour)); !errors.Is(err, ErrShipObjectionDatedAfter) {
			t.Fatalf("dated %v: %v, want ErrShipObjectionDatedAfter", at.Sub(cancelledAt), err)
		}
	}
	if got := f.storedOrder(order.ID); got.EscrowState != db.EscrowStateCancelPending || got.ShipCancel.Outcome != "" || got.ShippedAt != nil {
		t.Fatalf("a refused objection changed the order: %s %+v", got.EscrowState, got.ShipCancel)
	}
	// After the 24 hours, even good proof is too late.
	if _, err := f.escrow.ObjectToShipCancel(f.ctx, order.ID, f.seller.ID, ShipObjectionInput{PhotoKeys: keys, CourierDate: cancelledAt.Add(-time.Hour)}, cancelledAt.Add(ShipCancelHold)); !errors.Is(err, ErrShipObjectionLate) {
		t.Fatalf("after 24 hours: %v", err)
	}
}

func TestNoObjectionIn24HoursRefundsEverythingWithAStrike(t *testing.T) {
	f, rec := sellerCancelFixture(t)
	order, cancelledAt := f.cancelPending()
	if run := f.escrow.ProcessShipDeadlines(f.ctx, cancelledAt.Add(ShipCancelHold-time.Minute)); run.Refunded != 0 {
		t.Fatalf("refunded early: %+v", run)
	}
	if run := f.escrow.ProcessShipDeadlines(f.ctx, cancelledAt.Add(ShipCancelHold)); run.Refunded != 1 {
		t.Fatalf("not refunded at 24 hours: %+v", run)
	}
	got := f.storedOrder(order.ID)
	if got.EscrowState != db.EscrowStateRefunded || got.CancelReason != db.CancelReasonShipDeadline || got.CancelledAt == nil ||
		got.ShipCancel.Outcome != db.ShipCancelRefunded || got.ShipCancel.EndedAt == nil {
		t.Fatalf("order = %s %q %+v", got.EscrowState, got.CancelReason, got.ShipCancel)
	}
	if got.BuyerRefundAmount != order.TotalAmount || !got.RefundIncludesFee || got.SellerPayoutAmount != 0 {
		t.Fatalf("refund %.2f fee %v payout %.2f, want %.2f with the fee", got.BuyerRefundAmount, got.RefundIncludesFee, got.SellerPayoutAmount, order.TotalAmount)
	}
	strikes := f.mustStrikes(f.seller.ID)
	if strikes.ActiveStrikes != 1 || strikes.Strikes[0].Reason != db.StrikeShipDeadlineMissed || strikes.Strikes[0].OrderID != order.ID {
		t.Fatalf("strikes = %+v", strikes)
	}
	if status := f.listingStatus(order.ListingID); status != db.ListingRemoved {
		t.Fatalf("listing = %s, want removed", status)
	}
	var refunded *Event
	for i, ev := range rec.events {
		if ev.Kind == EventOrderRefunded {
			t.Fatal("the dispute refund event went too")
		}
		if ev.Kind == EventOrderShipCancelRefunded {
			refunded = &rec.events[i]
		}
	}
	if refunded == nil || refunded.Strikes != 1 || refunded.SellerID() != f.seller.ID {
		t.Fatalf("event = %+v", refunded)
	}
	// Paystack gets the whole charge back, once.
	f.payments.SweepMoney(f.ctx, time.Now())
	calls := f.paystack.calls("/refund")
	if len(calls) != 1 || calls[0].body["amount"] != float64(koboOf(order.TotalAmount)) {
		t.Fatalf("refund calls = %+v", calls)
	}
	if run := f.escrow.ProcessShipDeadlines(f.ctx, cancelledAt.Add(ShipCancelHold+time.Hour)); run.Refunded != 0 {
		t.Fatalf("refunded twice: %+v", run)
	}
	if n := f.mustStrikes(f.seller.ID).ActiveStrikes; n != 1 {
		t.Fatalf("strikes after a second sweep = %d", n)
	}
}

func TestNothingShipsWhileCancelPending(t *testing.T) {
	f, _ := sellerCancelFixture(t)
	order, _ := f.cancelPending()
	if _, err := f.escrow.TransitionToInTransit(f.ctx, order.ID, f.seller.ID, "TRK1", "GIG", testProof(f.seller.ID, "")); !errors.Is(err, ErrShipDuringCancel) {
		t.Fatalf("mark shipped: %v, want ErrShipDuringCancel", err)
	}
	if got := f.storedOrder(order.ID); got.EscrowState != db.EscrowStateCancelPending || got.ShippedAt != nil {
		t.Fatalf("order = %s shipped %v", got.EscrowState, got.ShippedAt)
	}
}

func TestBuyerGotItAndKeepsTheOrder(t *testing.T) {
	f, rec := sellerCancelFixture(t)
	order, _ := f.cancelPending()
	if _, err := f.escrow.KeepShipCancelledOrder(f.ctx, order.ID, f.seller.ID, time.Now()); !errors.Is(err, ErrNotOrderBuyer) {
		t.Fatalf("seller keeping: %v", err)
	}
	now := time.Now()
	got, err := f.escrow.KeepShipCancelledOrder(f.ctx, order.ID, f.buyer.ID, now)
	if err != nil {
		t.Fatal(err)
	}
	if got.EscrowState != db.EscrowStateInspectionPeriod || got.InspectionExpiresAt == nil || !got.InspectionExpiresAt.Equal(now.Add(InspectionWindow)) ||
		got.ShipCancel.Outcome != db.ShipCancelKept {
		t.Fatalf("order = %s %v %+v", got.EscrowState, got.InspectionExpiresAt, got.ShipCancel)
	}
	if n := f.mustStrikes(f.seller.ID).ActiveStrikes; n != 0 {
		t.Fatalf("strikes = %d", n)
	}
	if countKind(rec, EventOrderShipCancelKept) != 1 {
		t.Fatalf("events = %v", rec.kinds())
	}
	if _, err := f.escrow.KeepShipCancelledOrder(f.ctx, order.ID, f.buyer.ID, now); !errors.Is(err, ErrShipKeepState) {
		t.Fatalf("keeping twice: %v", err)
	}
	// From here it's a normal order: the buyer can release.
	if _, err := f.escrow.BuyerRelease(f.ctx, order.ID, f.buyer.ID); err != nil {
		t.Fatalf("release after keeping: %v", err)
	}
}

func TestThisIsntRightOpensADispute(t *testing.T) {
	f, _ := sellerCancelFixture(t)
	disputes := NewDisputeService(f.orders, f.escrow, f.auth)
	order, cancelledAt := f.cancelPending()

	// Not before the seller has shown proof.
	if _, err := disputes.DisputeShipProof(f.ctx, order.ID, f.buyer.ID, ShipProofDisputeInput{}); !errors.Is(err, ErrShipProofDisputeState) {
		t.Fatalf("before proof: %v", err)
	}
	if _, err := f.escrow.ObjectToShipCancel(f.ctx, order.ID, f.seller.ID,
		ShipObjectionInput{PhotoKeys: []string{testProofKey(f.seller.ID)}, CourierDate: cancelledAt.Add(-time.Hour)}, time.Now()); err != nil {
		t.Fatal(err)
	}
	if _, err := disputes.DisputeShipProof(f.ctx, order.ID, f.seller.ID, ShipProofDisputeInput{}); !errors.Is(err, ErrNotOrderBuyer) {
		t.Fatalf("seller disputing: %v", err)
	}
	d, err := disputes.DisputeShipProof(f.ctx, order.ID, f.buyer.ID, ShipProofDisputeInput{Note: "The tracking number doesn't exist"})
	if err != nil {
		t.Fatal(err)
	}
	if d.IssueType != IssueNotReceived {
		t.Fatalf("issue = %q", d.IssueType)
	}
	got := f.storedOrder(order.ID)
	if got.EscrowState != db.EscrowStateDisputed || !got.ShipCancel.Disputed {
		t.Fatalf("order = %s %+v", got.EscrowState, got.ShipCancel)
	}
	if _, err := disputes.DisputeShipProof(f.ctx, order.ID, f.buyer.ID, ShipProofDisputeInput{}); err == nil {
		t.Fatal("a second dispute opened")
	}
}

func TestBuyerCancelRacingSellerShipAtTheDeadline(t *testing.T) {
	for i := 0; i < 20; i++ {
		f, _ := sellerCancelFixture(t)
		order := f.lateOrder()
		var wg sync.WaitGroup
		var cancelErr, shipErr error
		wg.Add(2)
		go func() {
			defer wg.Done()
			_, cancelErr = f.escrow.BuyerShipCancel(f.ctx, order.ID, f.buyer.ID, time.Now())
		}()
		go func() {
			defer wg.Done()
			_, shipErr = f.escrow.TransitionToInTransit(f.ctx, order.ID, f.seller.ID, "TRK1", "GIG", testProof(f.seller.ID, ""))
		}()
		wg.Wait()
		if (cancelErr == nil) == (shipErr == nil) {
			t.Fatalf("cancel %v, ship %v: want exactly one", cancelErr, shipErr)
		}
		got := f.storedOrder(order.ID)
		if cancelErr == nil && (got.EscrowState != db.EscrowStateCancelPending || got.ShippedAt != nil) {
			t.Fatalf("cancel won but order = %s shipped %v", got.EscrowState, got.ShippedAt)
		}
		if shipErr == nil && (got.EscrowState != db.EscrowStateInTransit || got.ShipCancel != nil) {
			t.Fatalf("ship won but order = %s %+v", got.EscrowState, got.ShipCancel)
		}
	}
}

func TestObjectionRacingThe24HourSweepHasOneOutcome(t *testing.T) {
	for i := 0; i < 20; i++ {
		f, _ := sellerCancelFixture(t)
		order, cancelledAt := f.cancelPending()
		objectBy := cancelledAt.Add(ShipCancelHold)
		var wg sync.WaitGroup
		var objErr error
		var run ShipDeadlineRun
		wg.Add(2)
		go func() {
			defer wg.Done()
			_, objErr = f.escrow.ObjectToShipCancel(f.ctx, order.ID, f.seller.ID,
				ShipObjectionInput{PhotoKeys: []string{testProofKey(f.seller.ID)}, CourierDate: cancelledAt.Add(-time.Hour)}, objectBy.Add(-time.Millisecond))
		}()
		go func() {
			defer wg.Done()
			run = f.escrow.ProcessShipDeadlines(f.ctx, objectBy)
		}()
		wg.Wait()
		refunded := run.Refunded == 1
		if (objErr == nil) == refunded {
			t.Fatalf("objection %v, refunded %v: want exactly one", objErr, refunded)
		}
		got := f.storedOrder(order.ID)
		strikes := f.mustStrikes(f.seller.ID).ActiveStrikes
		if objErr == nil && (got.EscrowState != db.EscrowStateInTransit || got.BuyerRefundAmount != 0 || strikes != 0) {
			t.Fatalf("objection won but order = %s refund %.2f strikes %d", got.EscrowState, got.BuyerRefundAmount, strikes)
		}
		if refunded && (got.EscrowState != db.EscrowStateRefunded || got.ShippedAt != nil || strikes != 1 || !errors.Is(objErr, ErrShipObjectionState)) {
			t.Fatalf("refund won but order = %s shipped %v strikes %d, objection %v", got.EscrowState, got.ShippedAt, strikes, objErr)
		}
	}
}

func TestShipDeadlineFieldsSurviveARestart(t *testing.T) {
	ctx := context.Background()
	f, _ := sellerCancelFixture(t)
	now := time.Now()

	extended := f.paidOrder(100000)
	if _, err := f.escrow.RequestShipExtension(ctx, extended.ID, f.seller.ID, ShipExtensionInput{Reason: db.ShipExtensionOther, Note: "Courier strike this week"}, now); err != nil {
		t.Fatal(err)
	}
	f.orders.Mu.Lock()
	sent := now
	f.orders.OrdersByID[extended.ID].ShipByReminded24hAt = &sent
	f.orders.OrdersByID[extended.ID].ShipByReminded6hAt = &sent
	f.orders.Mu.Unlock()

	pending, _ := f.cancelPending()
	objected, cancelledAt := f.cancelPending()
	if _, err := f.escrow.ObjectToShipCancel(ctx, objected.ID, f.seller.ID,
		ShipObjectionInput{PhotoKeys: []string{testProofKey(f.seller.ID)}, CourierDate: cancelledAt.Add(-time.Hour), Carrier: "GIG", TrackingNumber: "GIG-1"}, now); err != nil {
		t.Fatal(err)
	}
	// An order paid before the deadline existed.
	old := f.paidOrder(100000)
	f.orders.Mu.Lock()
	f.orders.OrdersByID[old.ID].ShipBy = nil
	f.orders.OrdersByID[old.ID].PaidAt = nil
	f.orders.Mu.Unlock()

	want := map[uuid.UUID]db.Order{}
	for _, id := range []uuid.UUID{extended.ID, pending.ID, objected.ID} {
		want[id] = f.storedOrder(id)
	}

	saved := PersistentServices{
		Auth: f.auth, Listings: f.listings, Orders: f.orders, Escrow: f.escrow, Payments: f.payments,
		Disputes: NewDisputeService(f.orders, f.escrow, f.auth), KYC: NewKYCService(f.auth, NewSmileIDClient("", "")),
		Moderation: NewModerationService(f.auth, nil, f.orders, nil), Notifications: NewNotificationService(),
		Waitlist: NewWaitlistService(), Support: NewSupportService(),
	}
	states, err := saved.Export()
	if err != nil {
		t.Fatal(err)
	}
	auth := NewAuthService()
	listings := NewListingService(auth)
	orders := NewOrderService(listings, auth)
	escrow := NewEscrowService(orders, auth)
	payments := NewPaymentService("sk_test_fake", escrow, orders, auth)
	disputes := NewDisputeService(orders, escrow, auth)
	restored := PersistentServices{
		Auth: auth, Listings: listings, Orders: orders, Escrow: escrow, Payments: payments, Disputes: disputes,
		KYC: NewKYCService(auth, NewSmileIDClient("", "")), Moderation: NewModerationService(auth, disputes, orders, nil),
		Notifications: NewNotificationService(), Waitlist: NewWaitlistService(), Support: NewSupportService(),
	}
	restoredAt := time.Now()
	if err := restored.Restore(states); err != nil {
		t.Fatal(err)
	}

	same := func(a, b *time.Time) bool { return (a == nil) == (b == nil) && (a == nil || a.Equal(*b)) }
	for id, w := range want {
		g := *orders.OrdersByID[id]
		if g.EscrowState != w.EscrowState || !same(g.PaidAt, w.PaidAt) || !same(g.ShipBy, w.ShipBy) ||
			!same(g.ShipByReminded24hAt, w.ShipByReminded24hAt) || !same(g.ShipByReminded6hAt, w.ShipByReminded6hAt) {
			t.Fatalf("order %s restored as %s paid %v shipBy %v reminders %v/%v; want %+v", id, g.EscrowState, g.PaidAt, g.ShipBy, g.ShipByReminded24hAt, g.ShipByReminded6hAt, w)
		}
		if (g.ShipExtension == nil) != (w.ShipExtension == nil) || (g.ShipCancel == nil) != (w.ShipCancel == nil) {
			t.Fatalf("order %s: extension %+v cancel %+v; want %+v %+v", id, g.ShipExtension, g.ShipCancel, w.ShipExtension, w.ShipCancel)
		}
		if e := g.ShipExtension; e != nil {
			we := w.ShipExtension
			if e.Reason != we.Reason || e.Note != we.Note || e.Status != we.Status || !e.AnswerBy.Equal(we.AnswerBy) ||
				!e.RequestedAt.Equal(we.RequestedAt) || !e.OldShipBy.Equal(we.OldShipBy) || !e.NewShipBy.Equal(we.NewShipBy) {
				t.Fatalf("extension %+v, want %+v", e, we)
			}
		}
		if c := g.ShipCancel; c != nil {
			wc := w.ShipCancel
			if !c.StartedAt.Equal(wc.StartedAt) || !c.ObjectBy.Equal(wc.ObjectBy) || c.Automatic != wc.Automatic || c.Outcome != wc.Outcome ||
				!same(c.EndedAt, wc.EndedAt) || (c.Objection == nil) != (wc.Objection == nil) {
				t.Fatalf("cancel %+v, want %+v", c, wc)
			}
			if o := c.Objection; o != nil {
				wo := wc.Objection
				if !o.CourierDate.Equal(wo.CourierDate) || o.Carrier != wo.Carrier || o.TrackingNumber != wo.TrackingNumber ||
					len(o.PhotoKeys) != 1 || o.PhotoKeys[0] != wo.PhotoKeys[0] || !o.SubmittedAt.Equal(wo.SubmittedAt) {
					t.Fatalf("objection %+v, want %+v", o, wo)
				}
			}
		}
	}
	// The old order got a deadline 3 days from the restart, not from payment.
	g := orders.OrdersByID[old.ID]
	if g.ShipBy == nil || g.ShipBy.Before(restoredAt.Add(ShipByWindow)) || g.PaidAt == nil {
		t.Fatalf("backfilled shipBy %v paidAt %v, want >= %v", g.ShipBy, g.PaidAt, restoredAt.Add(ShipByWindow))
	}
	// The pending cancel carries on after the restart.
	if run := escrow.ProcessShipDeadlines(ctx, want[pending.ID].ShipCancel.ObjectBy); run.Refunded != 1 {
		t.Fatalf("restored cancel not refunded: %+v", run)
	}
}

func TestShipDeadlineStrikeHasALabel(t *testing.T) {
	if got := SellerCancelReasonLabel(db.StrikeShipDeadlineMissed, ""); got != "Missed the ship-by deadline" {
		t.Fatalf("label = %q", got)
	}
}
