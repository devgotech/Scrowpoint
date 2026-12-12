package services

import (
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

func TestSellerMoneyFor(t *testing.T) {
	settles := time.Date(2026, 12, 13, 10, 0, 0, 0, time.UTC)
	outcome := func(o db.MediationOutcome) *db.MediationOutcome { return &o }
	booked := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	order := func(state db.EscrowState) db.Order {
		return db.Order{EscrowState: state, ItemPrice: 216000, DeliveryFee: 4000}
	}
	courierOrder := order(db.EscrowStateDisputed)
	courierOrder.DeliveryFeeMode = db.DeliveryFeeCourier
	courierOrder.Courier = &db.CourierShipment{BookedAt: &booked, BookingStatus: "booked"}
	completed := order(db.EscrowStateCompleted)
	completed.SellerPayoutAmount = 220000
	split := order(db.EscrowStateReleasedManual)
	split.SellerPayoutAmount, split.BuyerRefundAmount = 170000, 50000
	refunded := order(db.EscrowStateRefunded)
	refunded.BuyerRefundAmount = 220000

	cases := []struct {
		name    string
		order   db.Order
		dispute *DeviceCheckDispute
		want    SellerMoney
		onWay   bool
	}{
		{"waiting for payment", order(db.EscrowStatePendingPayment), nil, SellerMoney{Stage: SellerMoneyAwaitingPayment, Amount: 220000}, false},
		{"paid, held", order(db.EscrowStateFundsHeld), nil, SellerMoney{Stage: SellerMoneyHeld, Amount: 220000}, true},
		{"buyer checking", order(db.EscrowStateInspectionPeriod), nil, SellerMoney{Stage: SellerMoneyHeld, Amount: 220000}, true},
		{"cancelled for not sending", order(db.EscrowStateCancelPending), nil, SellerMoney{Stage: SellerMoneyCancelPending}, false},
		{"dispute open, no case read", order(db.EscrowStateDisputed), nil, SellerMoney{Stage: SellerMoneyInDispute, AtStake: 220000}, false},
		{"dispute open, seller to answer", order(db.EscrowStateDisputed), &DeviceCheckDispute{Status: db.DisputeStatusSellerReview},
			SellerMoney{Stage: SellerMoneyInDispute, AtStake: 220000}, false},
		{"seller answered, mediator deciding", order(db.EscrowStateDisputed), &DeviceCheckDispute{Status: db.DisputeStatusAdminMediation},
			SellerMoney{Stage: SellerMoneyInDispute, AtStake: 220000}, false},
		{"refund ruled, seller can appeal", order(db.EscrowStateDisputed),
			&DeviceCheckDispute{Status: db.DisputeStatusResolved, MediationOutcome: outcome(db.MediationOutcomeRefundBuyer), RulingSettlesAt: &settles, CanAppeal: true},
			SellerMoney{Stage: SellerMoneyRefundRuled, AppealUntil: &settles}, false},
		{"refund ruled, buyer sending it back", order(db.EscrowStateDisputed),
			&DeviceCheckDispute{Status: db.DisputeStatusAdminMediation, MediationOutcome: outcome(db.MediationOutcomeRefundBuyer), RulingReturn: true, ReturnStage: db.ReturnStageAwaitingReturn},
			SellerMoney{Stage: SellerMoneyRefundRuled}, false},
		{"ruling appealed", order(db.EscrowStateDisputed),
			&DeviceCheckDispute{Status: db.DisputeStatusAppealed, MediationOutcome: outcome(db.MediationOutcomeRefundBuyer), RulingSettlesAt: &settles},
			SellerMoney{Stage: SellerMoneyInDispute, AtStake: 220000}, false},
		{"ruled for the seller", order(db.EscrowStateDisputed),
			&DeviceCheckDispute{Status: db.DisputeStatusResolved, MediationOutcome: outcome(db.MediationOutcomeReleaseToSeller), RulingSettlesAt: &settles, CanAppeal: true},
			SellerMoney{Stage: SellerMoneyReleaseRuled, Amount: 220000}, true},
		{"split ruled", order(db.EscrowStateDisputed),
			&DeviceCheckDispute{Status: db.DisputeStatusResolved, MediationOutcome: outcome(db.MediationOutcomeSplit), RulingRefundAmount: 50000, RulingSettlesAt: &settles, CanAppeal: true},
			SellerMoney{Stage: SellerMoneySplitRuled, Amount: 170000, AppealUntil: &settles}, true},
		{"split ruled, Scrowpoint paid the courier", courierOrder,
			&DeviceCheckDispute{Status: db.DisputeStatusResolved, MediationOutcome: outcome(db.MediationOutcomeSplit), RulingRefundAmount: 50000, RulingSettlesAt: &settles},
			SellerMoney{Stage: SellerMoneySplitRuled, Amount: 166000}, true},
		{"offer both accepted", order(db.EscrowStateDisputed),
			&DeviceCheckDispute{Status: db.DisputeStatusResolved, MediationOutcome: outcome(db.MediationOutcomePartialRefund), Offer: &db.PartialRefundOffer{Amount: 20000, Status: db.OfferAccepted}},
			SellerMoney{Stage: SellerMoneySplitRuled, Amount: 200000}, true},
		{"seller accepted a return", order(db.EscrowStateDisputed), &DeviceCheckDispute{Status: db.DisputeStatusSellerReview, ReturnStage: db.ReturnStageShipped},
			SellerMoney{Stage: SellerMoneyReturning}, false},
		{"return disputed", order(db.EscrowStateDisputed), &DeviceCheckDispute{Status: db.DisputeStatusAdminMediation, ReturnStage: db.ReturnStageRejected},
			SellerMoney{Stage: SellerMoneyInDispute, AtStake: 220000}, false},
		{"completed", completed, nil, SellerMoney{Stage: SellerMoneyPaid, Amount: 220000}, false},
		{"completed before payouts were recorded", order(db.EscrowStateCompleted), nil, SellerMoney{Stage: SellerMoneyPaid, Amount: 220000}, false},
		{"settled with part refunded", split, nil, SellerMoney{Stage: SellerMoneySplit, Amount: 170000}, false},
		{"refunded", refunded, nil, SellerMoney{Stage: SellerMoneyRefunded}, false},
		{"cancelled", order(db.EscrowStateCancelled), nil, SellerMoney{Stage: SellerMoneyCancelled}, false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			got := SellerMoneyFor(c.order, c.dispute)
			if got.Stage != c.want.Stage || got.Amount != c.want.Amount || got.AtStake != c.want.AtStake ||
				(got.AppealUntil == nil) != (c.want.AppealUntil == nil) || (got.AppealUntil != nil && !got.AppealUntil.Equal(*c.want.AppealUntil)) {
				t.Fatalf("SellerMoneyFor = %+v, want %+v", got, c.want)
			}
			if got.OnItsWay() != c.onWay {
				t.Fatalf("OnItsWay = %v, want %v", got.OnItsWay(), c.onWay)
			}
		})
	}
}

// The QA card: a refunded order and a refund ruled in the appeal window are
// not in "Held in escrow"; an undecided dispute is shown on its own.
func TestEarningsSummaryHeldOnlyCountsMoneyOnItsWay(t *testing.T) {
	seller := uuid.New()
	refundRule := db.MediationOutcomeRefundBuyer
	settles := time.Now().Add(time.Hour)
	mk := func(state db.EscrowState, price float64) db.Order {
		return db.Order{ID: uuid.New(), EscrowState: state, ItemPrice: price}
	}
	held, inTransit := mk(db.EscrowStateFundsHeld, 100000), mk(db.EscrowStateInTransit, 40000)
	refunded := mk(db.EscrowStateRefunded, 239000)
	refunded.BuyerRefundAmount = 239000
	ruledRefund, open := mk(db.EscrowStateDisputed, 216000), mk(db.EscrowStateDisputed, 50000)
	cancelled := mk(db.EscrowStateCancelled, 10000)
	orders := []db.Order{held, inTransit, refunded, ruledRefund, open, cancelled}
	money := map[uuid.UUID]SellerMoney{}
	for _, o := range orders {
		var d *DeviceCheckDispute
		if o.ID == ruledRefund.ID {
			d = &DeviceCheckDispute{Status: db.DisputeStatusResolved, MediationOutcome: &refundRule, RulingSettlesAt: &settles, CanAppeal: true}
		}
		money[o.ID] = SellerMoneyFor(o, d)
	}
	s := &PaymentService{payouts: map[uuid.UUID][]*db.Payout{}}
	got := s.calculateEarningsSummaryLocked(orders, money, seller)
	if got.PendingBalance != 140000 || got.InDisputeBalance != 50000 || got.AvailableBalance != 0 {
		t.Fatalf("summary = %+v, want held 140000, in dispute 50000", got)
	}
}

// What the seller is shown for a split ruling is what the split then pays,
// and the case in the order list carries no notes.
func TestSellerMoneyMatchesTheSplitPaid(t *testing.T) {
	f := newReturnFixture(t)
	dispute, _ := ruled(t, f)

	d := f.disputes.DisputeForParty(f.ctx, f.order.ID, f.seller.ID)
	if d == nil || !d.CanAppeal || d.MediatorNotes != "" || d.BuyerNotes != "" {
		t.Fatalf("seller's list view = %+v", d)
	}
	if f.disputes.DisputeForParty(f.ctx, f.order.ID, f.stranger.ID) != nil {
		t.Fatal("a stranger saw the case")
	}
	order, _ := f.orders.GetOrderByID(f.ctx, f.order.ID, uuid.Nil)
	before := SellerOrderMoney(f.ctx, f.disputes, []db.Order{*order}, f.seller.ID)[order.ID]
	if before.Stage != SellerMoneySplitRuled || before.AppealUntil == nil || before.Amount != db.RoundToKobo(order.EscrowHeld()-70000) {
		t.Fatalf("before settling = %+v", before)
	}

	f.disputes.SweepDisputes(f.ctx, time.Now().Add(AppealWindow+time.Minute))
	if f.disputes.DisputesByID[dispute.ID].RulingSettledAt == nil {
		t.Fatal("ruling didn't settle")
	}
	order, _ = f.orders.GetOrderByID(f.ctx, f.order.ID, uuid.Nil)
	after := SellerMoneyFor(*order, nil)
	if after.Stage != SellerMoneySplit || after.Amount != before.Amount || order.SellerPayoutAmount != before.Amount {
		t.Fatalf("after settling = %+v (payout %v), shown before %v", after, order.SellerPayoutAmount, before.Amount)
	}
}

// A full refund ruled in the appeal window: nothing for the seller, who can
// appeal until the window ends.
func TestSellerMoneyRefundRuledInAppealWindow(t *testing.T) {
	f := newReturnFixture(t)
	dispute := f.disputed(t)
	f.disputes.DisputesByID[dispute.ID].Status = db.DisputeStatusAdminMediation
	if _, err := f.disputes.IssueMediationVerdict(f.ctx, dispute.ID, uuid.New(), db.RoleAdmin,
		DisputeVerdictInput{Outcome: db.MediationOutcomeRefundBuyer, Notes: "Not as described"}); err != nil {
		t.Fatal(err)
	}
	order, _ := f.orders.GetOrderByID(f.ctx, f.order.ID, uuid.Nil)
	m := SellerOrderMoney(f.ctx, f.disputes, []db.Order{*order}, f.seller.ID)[order.ID]
	if m.Stage != SellerMoneyRefundRuled || m.Amount != 0 || m.AppealUntil == nil || m.OnItsWay() {
		t.Fatalf("refund ruled = %+v", m)
	}
}
