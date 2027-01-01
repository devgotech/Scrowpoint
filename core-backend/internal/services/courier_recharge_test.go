package services

import (
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// courierRefundFixture is a paid order whose courier Scrowpoint booked and
// the courier collected (cost 3,200), with a dispute a mediator can rule on.
func courierRefundFixture(t *testing.T) (*moneyFixture, *DisputeService, *db.Order, *db.Dispute) {
	t.Helper()
	f, disputes, order, d := returnCostFixture(t)
	now := time.Now()
	f.orders.Mu.Lock()
	stored := f.orders.OrdersByID[order.ID]
	stored.DeliveryFeeMode = db.DeliveryFeeCourier
	stored.Courier = &db.CourierShipment{BookedAt: &now, BookingStatus: db.CourierBookingBooked,
		PickedUpAt: &now, CourierCost: 3200}
	f.orders.Mu.Unlock()
	disputes.Mu.Lock()
	d.Status, d.ReturnStage, d.IssueType = db.DisputeStatusAdminMediation, "", "not_as_described"
	disputes.Mu.Unlock()
	return f, disputes, order, d
}

// rule has an admin rule on the dispute and lets the appeal window pass, so
// the refund (if any) is paid.
func ruleAndSettle(t *testing.T, f *moneyFixture, disputes *DisputeService, d *db.Dispute, in DisputeVerdictInput) {
	t.Helper()
	if in.Notes == "" {
		in.Notes = "The screen is not original"
	}
	if in.Outcome == db.MediationOutcomeRefundBuyer {
		in.NoReturn, in.NoReturnReason = true, "Counterfeit item"
	}
	if _, err := disputes.IssueMediationVerdict(f.ctx, d.ID, uuid.New(), db.RoleAdmin, in); err != nil {
		t.Fatalf("ruling: %v", err)
	}
	disputes.SweepDisputes(f.ctx, time.Now().Add(AppealWindow+time.Minute))
}

func (f *moneyFixture) recharges() []db.CourierRecharge {
	f.payments.mu.RLock()
	defer f.payments.mu.RUnlock()
	out := []db.CourierRecharge{}
	for _, c := range f.payments.courierRecharges {
		out = append(out, *c)
	}
	return out
}

func TestCourierCostIsChargedToTheSellerOnAtFaultRefund(t *testing.T) {
	f, disputes, order, d := courierRefundFixture(t)

	// The ruling shows the mediator the cost, and nothing is charged until the
	// refund has been paid.
	disputes.Mu.RLock()
	view := courierCostView(*f.orders.OrdersByID[order.ID], d)
	disputes.Mu.RUnlock()
	if view == nil || view.Amount != 3200 {
		t.Fatalf("view = %+v", view)
	}
	if _, err := disputes.IssueMediationVerdict(f.ctx, d.ID, uuid.New(), db.RoleAdmin,
		DisputeVerdictInput{Outcome: db.MediationOutcomeRefundBuyer, Notes: "Not as described", NoReturn: true, NoReturnReason: "Counterfeit item"}); err != nil {
		t.Fatal(err)
	}
	f.payments.SweepMoney(f.ctx, time.Now())
	if n := len(f.recharges()); n != 0 {
		t.Fatalf("charged before the refund was paid: %d", n)
	}
	disputes.SweepDisputes(f.ctx, time.Now().Add(AppealWindow+time.Minute))
	if st := f.storedOrder(order.ID).EscrowState; st != db.EscrowStateRefunded {
		t.Fatalf("order = %s, want refunded", st)
	}

	// The charge is made once; with no payout to take it from it stays owed
	// and the seller is told.
	f.payments.SweepMoney(f.ctx, time.Now())
	f.payments.SweepMoney(f.ctx, time.Now())
	got := f.recharges()
	if len(got) != 1 {
		t.Fatalf("charges = %d, want 1", len(got))
	}
	c := got[0]
	if c.Status != db.CourierRechargeOwed || c.Amount != 3200 || c.Collected != 0 || c.SellerID != f.seller.ID || c.OrderID != order.ID {
		t.Fatalf("charge = %+v", c)
	}
	if f.count(EventCourierCostCharged) != 1 {
		t.Fatalf("events = %v", f.events.kinds())
	}
	summary, err := f.payments.GetSellerEarningsSummary(f.ctx, f.seller.ID)
	if err != nil || len(summary.PendingCourierCharges) != 1 || summary.PendingCourierCharges[0].Owed != 3200 {
		t.Fatalf("pending charges = %+v, %v", summary, err)
	}

	// A small sale covers part of it, the next sale the rest.
	small := f.paidOrder(1000)
	f.release(small)
	f.payments.SweepMoney(f.ctx, time.Now())
	p := f.payout(small.ID)
	if p.Status != db.PayoutStatusCompleted || p.Amount != 0 || p.Gross != 1000 || len(p.Deductions) != 1 ||
		p.Deductions[0].Amount != 1000 || p.Deductions[0].CourierRechargeID == nil || p.Deductions[0].OrderID == nil || *p.Deductions[0].OrderID != order.ID {
		t.Fatalf("small payout = %+v", p)
	}
	if c := f.recharges()[0]; c.Collected != 1000 || c.Status != db.CourierRechargeOwed {
		t.Fatalf("after the small sale: %+v", c)
	}
	summary, _ = f.payments.GetSellerEarningsSummary(f.ctx, f.seller.ID)
	if len(summary.PendingCourierCharges) != 1 || summary.PendingCourierCharges[0].Owed != 2200 {
		t.Fatalf("pending after the small sale = %+v", summary.PendingCourierCharges)
	}

	big := f.paidOrder(200000)
	f.release(big)
	f.payments.SweepMoney(f.ctx, time.Now())
	f.payments.SweepMoney(f.ctx, time.Now())
	p = f.payout(big.ID)
	if p.Amount != 197800 || p.Gross != 200000 || len(p.Deductions) != 1 || p.Deductions[0].Amount != 2200 {
		t.Fatalf("big payout = %+v", p)
	}
	c = f.recharges()[0]
	if c.Status != db.CourierRechargeCollected || c.Collected != 3200 || c.CollectedAt == nil {
		t.Fatalf("after the big sale: %+v", c)
	}
	summary, _ = f.payments.GetSellerEarningsSummary(f.ctx, f.seller.ID)
	if len(summary.PendingCourierCharges) != 0 {
		t.Fatalf("still pending: %+v", summary.PendingCourierCharges)
	}

	// The money goes to Scrowpoint: no transfer to the buyer, and the ledger
	// records what was taken without changing the escrow balance.
	f.payments.mu.RLock()
	for id, list := range f.payments.payouts {
		for _, pp := range list {
			if pp.Kind != db.PayoutKindSale {
				t.Errorf("payout %s of %s has kind %q", pp.ID, id, pp.Kind)
			}
		}
	}
	f.payments.mu.RUnlock()
	var taken float64
	for _, e := range f.escrow.ledger[order.ID] {
		if e.TransactionType == db.EscrowTxCourierCostRecharge {
			taken += e.Amount
			if e.FromUserID == nil || *e.FromUserID != f.seller.ID || e.ToUserID != nil {
				t.Errorf("ledger entry = %+v", e)
			}
		}
	}
	if taken != 3200 {
		t.Errorf("ledger recorded %.2f, want 3200", taken)
	}
	if f.count(EventCourierCostCharged) != 1 {
		t.Errorf("the seller was told %d times", f.count(EventCourierCostCharged))
	}
}

func TestCourierCostCarriesOverARestart(t *testing.T) {
	f, disputes, _, d := courierRefundFixture(t)
	ruleAndSettle(t, f, disputes, d, DisputeVerdictInput{Outcome: db.MediationOutcomeRefundBuyer})
	f.payments.SweepMoney(f.ctx, time.Now())
	before := f.recharges()
	if len(before) != 1 {
		t.Fatalf("charges = %d", len(before))
	}
	// A restart loads the saved charges: a sweep doesn't charge again.
	saved := f.payments.courierRecharges
	f.payments.courierRecharges = map[uuid.UUID]*db.CourierRecharge{}
	for id, c := range saved {
		copied := *c
		f.payments.courierRecharges[id] = &copied
	}
	f.payments.SweepMoney(f.ctx, time.Now())
	if after := f.recharges(); len(after) != 1 || after[0].ID != before[0].ID {
		t.Fatalf("after a restart: %+v", after)
	}
}

func TestCourierCostIsNotChargedWhenItDoesNotApply(t *testing.T) {
	type tweak func(f *moneyFixture, o *db.Order, d *db.Dispute)
	cases := []struct {
		name    string
		tweak   tweak
		verdict DisputeVerdictInput
	}{
		{"never arrived", func(_ *moneyFixture, _ *db.Order, d *db.Dispute) { d.IssueType = IssueNotReceived },
			DisputeVerdictInput{Outcome: db.MediationOutcomeRefundBuyer}},
		{"waived", nil, DisputeVerdictInput{Outcome: db.MediationOutcomeRefundBuyer, WaiveCourierCost: true, CourierWaiveReason: "The courier damaged the box"}},
		{"courier never collected it", func(_ *moneyFixture, o *db.Order, _ *db.Dispute) { o.Courier.PickedUpAt = nil },
			DisputeVerdictInput{Outcome: db.MediationOutcomeRefundBuyer}},
		{"label cancelled", func(_ *moneyFixture, o *db.Order, _ *db.Dispute) {
			o.Courier.BookingStatus = db.CourierBookingCancelled
		},
			DisputeVerdictInput{Outcome: db.MediationOutcomeRefundBuyer}},
		{"no courier cost", func(_ *moneyFixture, o *db.Order, _ *db.Dispute) { o.Courier.CourierCost = 0 },
			DisputeVerdictInput{Outcome: db.MediationOutcomeRefundBuyer}},
		{"the seller's own courier", func(_ *moneyFixture, o *db.Order, _ *db.Dispute) { o.DeliveryFeeMode = db.DeliveryFeeMode("seller") },
			DisputeVerdictInput{Outcome: db.MediationOutcomeRefundBuyer}},
		{"released to the seller", nil, DisputeVerdictInput{Outcome: db.MediationOutcomeReleaseToSeller}},
		{"partial refund", nil, DisputeVerdictInput{Outcome: db.MediationOutcomeSplit, RefundAmount: 20000}},
		{"a return dispute under another", func(_ *moneyFixture, _ *db.Order, d *db.Dispute) { p := uuid.New(); d.ParentDisputeID = &p },
			DisputeVerdictInput{Outcome: db.MediationOutcomeRefundBuyer}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f, disputes, order, d := courierRefundFixture(t)
			if tc.tweak != nil {
				f.orders.Mu.Lock()
				disputes.Mu.Lock()
				tc.tweak(f, f.orders.OrdersByID[order.ID], d)
				disputes.Mu.Unlock()
				f.orders.Mu.Unlock()
			}
			// A child dispute can't be ruled through the normal flow: settle it as a refund.
			if d.ParentDisputeID != nil {
				settleForBuyer(disputes, d)
				f.orders.Mu.Lock()
				f.orders.OrdersByID[order.ID].EscrowState = db.EscrowStateRefunded
				f.orders.Mu.Unlock()
			} else {
				ruleAndSettle(t, f, disputes, d, tc.verdict)
			}
			f.payments.SweepMoney(f.ctx, time.Now())
			if got := f.recharges(); len(got) != 0 {
				t.Fatalf("charged: %+v", got)
			}
			if f.count(EventCourierCostCharged) != 0 {
				t.Errorf("seller told: %v", f.events.kinds())
			}
		})
	}
}

// A refund from a dispute the buyer lost, or a refund nobody ruled on (the
// buyer simply cancelled), isn't a seller fault.
func TestCourierCostIsNotChargedWithoutAtFaultDispute(t *testing.T) {
	f, _, order, _ := courierRefundFixture(t)
	if _, err := f.escrow.RefundBuyer(f.ctx, order.ID, "mutual cancel"); err != nil {
		t.Fatal(err)
	}
	f.payments.SweepMoney(f.ctx, time.Now())
	if n := len(f.recharges()); n != 0 {
		t.Fatalf("charged: %d", n)
	}
}

func TestShortfallStaysOwedAndItIsNeverChargedTwice(t *testing.T) {
	f, disputes, order, d := courierRefundFixture(t)
	ruleAndSettle(t, f, disputes, d, DisputeVerdictInput{Outcome: db.MediationOutcomeRefundBuyer})
	small := f.paidOrder(1000)
	f.release(small)
	for i := 0; i < 3; i++ {
		f.payments.SweepMoney(f.ctx, time.Now())
	}
	c := f.recharges()
	if len(c) != 1 || c[0].Collected != 1000 || c[0].Status != db.CourierRechargeOwed || c[0].OrderID != order.ID {
		t.Fatalf("charge = %+v", c)
	}
	// Money already sent isn't touched: a payout that completed earlier stays.
	if p := f.payout(small.ID); p.Gross != 1000 || len(p.Deductions) != 1 {
		t.Fatalf("payout = %+v", p)
	}
}

func TestCourierWaiveNeedsAReasonAndOnlyOnAFullRefund(t *testing.T) {
	f, disputes, _, d := courierRefundFixture(t)
	check := func(in DisputeVerdictInput) (DisputeVerdictInput, error) {
		err := disputes.checkRuling(f.ctx, d.ID, &in)
		return in, err
	}
	if _, err := check(DisputeVerdictInput{Outcome: db.MediationOutcomeRefundBuyer, WaiveCourierCost: true}); !errors.Is(err, ErrCourierWaiveReason) {
		t.Errorf("no reason: %v", err)
	}
	if _, err := check(DisputeVerdictInput{Outcome: db.MediationOutcomeRefundBuyer, WaiveCourierCost: true, CourierWaiveReason: "too short"}); !errors.Is(err, ErrCourierWaiveReason) {
		t.Errorf("short reason: %v", err)
	}
	if _, err := check(DisputeVerdictInput{Outcome: db.MediationOutcomeRefundBuyer, WaiveCourierCost: true, CourierWaiveReason: strings.Repeat("x", MaxCourierWaiveReason+1)}); !errors.Is(err, ErrCourierWaiveReason) {
		t.Errorf("long reason: %v", err)
	}
	got, err := check(DisputeVerdictInput{Outcome: db.MediationOutcomeRefundBuyer, WaiveCourierCost: true, CourierWaiveReason: "  The courier damaged the box  "})
	if err != nil || !got.WaiveCourierCost || got.CourierWaiveReason != "The courier damaged the box" {
		t.Errorf("valid waiver = %+v, %v", got, err)
	}
	// The default charges; a reason without the waiver is dropped; other rulings drop it.
	if got, err := check(DisputeVerdictInput{Outcome: db.MediationOutcomeRefundBuyer, CourierWaiveReason: "stray reason here"}); err != nil || got.WaiveCourierCost || got.CourierWaiveReason != "" {
		t.Errorf("default = %+v, %v", got, err)
	}
	if got, err := check(DisputeVerdictInput{Outcome: db.MediationOutcomeReleaseToSeller, WaiveCourierCost: true}); err != nil || got.WaiveCourierCost {
		t.Errorf("release = %+v, %v", got, err)
	}
}

// An appeal replaces the ruling, and the charge with it: nothing is taken
// for a refund that is overturned, because nothing is charged until the
// refund is paid.
func TestOverturnedRulingNeverChargesTheCourierCost(t *testing.T) {
	f, disputes, order, d := courierRefundFixture(t)
	if _, err := disputes.IssueMediationVerdict(f.ctx, d.ID, uuid.New(), db.RoleAdmin,
		DisputeVerdictInput{Outcome: db.MediationOutcomeRefundBuyer, Notes: "Not as described", NoReturn: true, NoReturnReason: "Counterfeit item"}); err != nil {
		t.Fatal(err)
	}
	appeal, err := disputes.SubmitAppeal(f.ctx, d.ID, f.seller.ID, AppealInput{Reason: "The phone matches the listing"})
	if err != nil {
		t.Fatal(err)
	}
	f.payments.SweepMoney(f.ctx, time.Now())
	if len(f.recharges()) != 0 {
		t.Fatal("charged while the appeal is open")
	}
	decider := uuid.New()
	if _, err := disputes.DecideAppeal(f.ctx, appeal.ID, decider, db.RoleAdmin, AppealDecisionInput{
		Notes:  "The seller's video shows the phone as listed",
		Ruling: &DisputeVerdictInput{Outcome: db.MediationOutcomeReleaseToSeller},
	}); err != nil {
		t.Fatal(err)
	}
	f.payments.SweepMoney(f.ctx, time.Now())
	if st := f.storedOrder(order.ID).EscrowState; st == db.EscrowStateRefunded {
		t.Fatalf("order = %s", st)
	}
	if n := len(f.recharges()); n != 0 {
		t.Fatalf("charged after the ruling was overturned: %d", n)
	}
}

// An appeal that changes a waiver replaces it with the new ruling's.
func TestAppealReplacesTheWaiver(t *testing.T) {
	f, disputes, _, d := courierRefundFixture(t)
	in := DisputeVerdictInput{Outcome: db.MediationOutcomeRefundBuyer, Notes: "Not as described", WaiveCourierCost: true, CourierWaiveReason: "The courier damaged the box"}
	if err := disputes.checkRuling(f.ctx, d.ID, &in); err != nil {
		t.Fatal(err)
	}
	disputes.Mu.Lock()
	disputes.recordRulingLocked(d, uuid.New(), in, time.Now())
	waived, why := d.RulingCourierWaived, d.RulingCourierWaiveReason
	disputes.recordRulingLocked(d, uuid.New(), DisputeVerdictInput{Outcome: db.MediationOutcomeRefundBuyer, Notes: "On appeal"}, time.Now())
	disputes.Mu.Unlock()
	if !waived || why == "" || d.RulingCourierWaived || d.RulingCourierWaiveReason != "" {
		t.Fatalf("waived=%v %q then %v %q", waived, why, d.RulingCourierWaived, d.RulingCourierWaiveReason)
	}
}

func TestCourierCostIsOnTheCaseAndTheSellerRulingEvent(t *testing.T) {
	f, disputes, order, d := courierRefundFixture(t)
	events, rec := NewEvents(), &eventRecorder{}
	events.Listen(rec.listen)
	f.orders.events = events
	if _, err := disputes.IssueMediationVerdict(f.ctx, d.ID, uuid.New(), db.RoleAdmin,
		DisputeVerdictInput{Outcome: db.MediationOutcomeRefundBuyer, Notes: "Not as described", NoReturn: true, NoReturnReason: "Counterfeit item"}); err != nil {
		t.Fatal(err)
	}
	var seller, buyer *Event
	for i := range rec.events {
		ev := rec.events[i]
		if ev.Kind != EventDisputeRuled {
			continue
		}
		if ev.UserID == f.seller.ID {
			seller = &ev
		} else {
			buyer = &ev
		}
	}
	if seller == nil || seller.CourierCost != 3200 || buyer == nil || buyer.CourierCost != 0 {
		t.Fatalf("ruled events: seller=%+v buyer=%+v", seller, buyer)
	}
	disputes.Mu.RLock()
	stamped := d.RulingCourierCharge
	disputes.Mu.RUnlock()
	if !stamped {
		t.Error("the ruling wasn't marked as charging the courier cost")
	}
	c, err := disputes.Case(f.ctx, d.ID, uuid.New(), db.RoleAdmin)
	if err != nil || c.CourierCost == nil || c.CourierCost.Amount != 3200 || c.CourierCost.Waived {
		t.Fatalf("case = %+v, %v", c, err)
	}
	_ = order
}

// Only a ruling made with the charge in it ever charges: an older refund, or
// one with no ruling (the seller accepted the return), is left alone, as is
// "damaged in delivery".
func TestCourierCostOnlyForRulingsThatCharge(t *testing.T) {
	f, disputes, order, d := courierRefundFixture(t)
	settleForBuyer(disputes, d) // resolved for the buyer with no ruling
	f.orders.Mu.Lock()
	f.orders.OrdersByID[order.ID].EscrowState = db.EscrowStateRefunded
	f.orders.Mu.Unlock()
	f.payments.SweepMoney(f.ctx, time.Now())
	if n := len(f.recharges()); n != 0 {
		t.Fatalf("charged a refund with no ruling: %d", n)
	}

	f2, disputes2, _, d2 := courierRefundFixture(t)
	disputes2.Mu.Lock()
	d2.IssueType = IssueTransitDamage
	disputes2.Mu.Unlock()
	ruleAndSettle(t, f2, disputes2, d2, DisputeVerdictInput{Outcome: db.MediationOutcomeRefundBuyer})
	f2.payments.SweepMoney(f2.ctx, time.Now())
	if n := len(f2.recharges()); n != 0 {
		t.Fatalf("charged transit damage: %d", n)
	}
}

// The courier cost taken from the seller is not in the buyer's ledger view.
func TestBuyerLedgerHidesTheCourierRecharge(t *testing.T) {
	f, disputes, order, d := courierRefundFixture(t)
	ruleAndSettle(t, f, disputes, d, DisputeVerdictInput{Outcome: db.MediationOutcomeRefundBuyer})
	f.payments.SweepMoney(f.ctx, time.Now())
	big := f.paidOrder(200000)
	f.release(big)
	f.payments.SweepMoney(f.ctx, time.Now())
	has := func(user uuid.UUID) bool {
		entries, err := f.escrow.GetLedger(f.ctx, order.ID, user)
		if err != nil {
			t.Fatal(err)
		}
		for _, e := range entries {
			if e.TransactionType == db.EscrowTxCourierCostRecharge {
				return true
			}
		}
		return false
	}
	if has(f.buyer.ID) {
		t.Error("the buyer sees the courier recharge")
	}
	if !has(f.seller.ID) {
		t.Error("the seller doesn't see it")
	}
}
