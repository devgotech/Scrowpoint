package services

import (
	"context"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// What an order means for the seller's money, from the escrow state and the
// dispute and its ruling, never from the order total alone. The seller's
// dashboard, order list and earnings summary all read it from here.

// SellerMoneyStage is where an order's money stands for the seller.
type SellerMoneyStage string

const (
	// SellerMoneyAwaitingPayment: not paid yet. Amount is what the seller
	// gets if it is.
	SellerMoneyAwaitingPayment SellerMoneyStage = "awaiting_payment"
	// SellerMoneyHeld: paid and held, no problem reported. Amount is paid to
	// the seller when the buyer's check ends.
	SellerMoneyHeld SellerMoneyStage = "held"
	// SellerMoneyCancelPending: cancelled for not sending it; the buyer is
	// refunded unless the seller shows it was sent. Nothing is promised.
	SellerMoneyCancelPending SellerMoneyStage = "cancel_pending"
	// SellerMoneyInDispute: a problem is open with no decision yet (or an
	// appeal is waiting). Nothing is promised; AtStake is what's held.
	SellerMoneyInDispute SellerMoneyStage = "in_dispute"
	// SellerMoneyReturning: the seller accepted a return; the buyer is
	// refunded once it's back and checked.
	SellerMoneyReturning SellerMoneyStage = "returning"
	// SellerMoneyRefundRuled: a mediator ruled a full refund; the money goes
	// back to the buyer (AppealUntil says if the seller can still appeal).
	SellerMoneyRefundRuled SellerMoneyStage = "refund_ruled"
	// SellerMoneySplitRuled: part of the price goes back to the buyer (a
	// split ruling, or an offer both accepted, not paid out yet). Amount is
	// the seller's part.
	SellerMoneySplitRuled SellerMoneyStage = "split_ruled"
	// SellerMoneyReleaseRuled: the ruling went the seller's way; Amount is
	// paid once it's final.
	SellerMoneyReleaseRuled SellerMoneyStage = "release_ruled"
	// SellerMoneyPaid: escrow ended in the seller's favour; Amount is theirs.
	SellerMoneyPaid SellerMoneyStage = "paid"
	// SellerMoneySplit: escrow ended with part refunded to the buyer; Amount
	// is the seller's part.
	SellerMoneySplit SellerMoneyStage = "split"
	// SellerMoneyRefunded: the buyer was refunded; the seller gets nothing.
	SellerMoneyRefunded SellerMoneyStage = "refunded"
	// SellerMoneyCancelled: never paid; nothing to get.
	SellerMoneyCancelled SellerMoneyStage = "cancelled"
)

// SellerMoney is what an order means for the seller's money.
type SellerMoney struct {
	Stage SellerMoneyStage `json:"stage"`
	// Amount is what the seller gets or got, in naira. Zero when nothing is
	// owed or promised (refunded, in dispute, cancelled).
	Amount float64 `json:"amount"`
	// AtStake is the money held while a dispute is undecided (the seller's
	// amount if it went their way). Zero otherwise.
	AtStake float64 `json:"atStake,omitempty"`
	// AppealUntil is set while the seller can still appeal the ruling.
	AppealUntil *time.Time `json:"appealUntil,omitempty"`
}

// OnItsWay reports whether the money is on its way to the seller: held with
// no open problem, or a ruling in their favour (whole or part) not paid yet.
// This is the dashboard's "Held in escrow".
func (m SellerMoney) OnItsWay() bool {
	switch m.Stage {
	case SellerMoneyHeld, SellerMoneyReleaseRuled, SellerMoneySplitRuled:
		return m.Amount > 0
	}
	return false
}

// SellerMoneyFor is what order o means for its seller. d is the order's main
// dispute as the seller sees it (DisputeForParty), or nil.
func SellerMoneyFor(o db.Order, d *DeviceCheckDispute) SellerMoney {
	switch o.EscrowState {
	case db.EscrowStateCreated, db.EscrowStatePendingPayment:
		return SellerMoney{Stage: SellerMoneyAwaitingPayment, Amount: o.SellerAmount()}
	case db.EscrowStateFundsHeld, db.EscrowStateInTransit, db.EscrowStateInspectionPeriod:
		return SellerMoney{Stage: SellerMoneyHeld, Amount: o.SellerAmount()}
	case db.EscrowStateCancelPending:
		return SellerMoney{Stage: SellerMoneyCancelPending}
	case db.EscrowStateDisputed:
		return disputedSellerMoney(o, d)
	case db.EscrowStateCompleted, db.EscrowStateReleasedManual:
		// Orders settled before payouts were recorded have no payout amount.
		paid := o.SellerPayoutAmount
		if paid <= 0 {
			paid = o.SellerAmount()
		}
		if o.BuyerRefundAmount > 0 && o.SellerPayoutAmount > 0 {
			return SellerMoney{Stage: SellerMoneySplit, Amount: paid}
		}
		return SellerMoney{Stage: SellerMoneyPaid, Amount: paid}
	case db.EscrowStateRefunded:
		return SellerMoney{Stage: SellerMoneyRefunded}
	}
	return SellerMoney{Stage: SellerMoneyCancelled}
}

// disputedSellerMoney is a disputed order's money for the seller: nothing
// promised until a ruling or an agreement says what they get.
func disputedSellerMoney(o db.Order, d *DeviceCheckDispute) SellerMoney {
	undecided := SellerMoney{Stage: SellerMoneyInDispute, AtStake: o.SellerAmount()}
	if d == nil || d.Status == db.DisputeStatusAppealed || d.ReturnStage == db.ReturnStageRejected {
		return undecided
	}
	var appealUntil *time.Time
	if d.CanAppeal && d.RulingSettlesAt != nil {
		at := *d.RulingSettlesAt
		appealUntil = &at
	}
	if d.MediationOutcome != nil {
		switch *d.MediationOutcome {
		case db.MediationOutcomeRefundBuyer:
			return SellerMoney{Stage: SellerMoneyRefundRuled, AppealUntil: appealUntil}
		case db.MediationOutcomeReleaseToSeller:
			return SellerMoney{Stage: SellerMoneyReleaseRuled, Amount: o.SellerAmount()}
		case db.MediationOutcomeSplit:
			return SellerMoney{Stage: SellerMoneySplitRuled, Amount: splitSellerShare(&o, d.RulingRefundAmount), AppealUntil: appealUntil}
		case db.MediationOutcomePartialRefund:
			if d.Offer != nil {
				return SellerMoney{Stage: SellerMoneySplitRuled, Amount: splitSellerShare(&o, d.Offer.Amount)}
			}
		}
		return undecided
	}
	switch d.ReturnStage {
	case db.ReturnStageAwaitingReturn, db.ReturnStageShipped, db.ReturnStageAccepted:
		return SellerMoney{Stage: SellerMoneyReturning}
	}
	return undecided
}

// DisputeForParty is the order's main dispute as the buyer or seller sees it
// in their order list: what the Next step needs, without photos, evidence
// or anyone's notes (the order page shows those). Nil when there is none or
// userID isn't the buyer or seller.
func (s *DisputeService) DisputeForParty(ctx context.Context, orderID, userID uuid.UUID) *DeviceCheckDispute {
	check, err := s.DeviceCheck(ctx, orderID, userID, "")
	if err != nil || check == nil || check.Dispute == nil || (check.ViewerRole != partyBuyer && check.ViewerRole != partySeller) {
		return nil
	}
	d := check.Dispute
	d.ReturnPhotoKeys, d.Evidence = nil, nil
	d.BuyerNotes, d.SellerResponseNotes, d.MediatorNotes = "", "", ""
	if d.ReturnCheck != nil {
		d.ReturnCheck = &db.ReturnCheck{NotArrived: d.ReturnCheck.NotArrived}
	}
	if d.Appeal != nil {
		d.Appeal.Reason, d.Appeal.Notes, d.Appeal.PhotoKeys = "", "", nil
	}
	if d.Offer != nil {
		d.Offer.Notes = ""
	}
	return d
}

// SellerOrderMoney is what each of a seller's orders means for their money,
// by order. Disputed orders read their dispute; disputes may be nil (tests).
func SellerOrderMoney(ctx context.Context, disputes *DisputeService, orders []db.Order, sellerID uuid.UUID) map[uuid.UUID]SellerMoney {
	out := make(map[uuid.UUID]SellerMoney, len(orders))
	for _, o := range orders {
		var d *DeviceCheckDispute
		if o.EscrowState == db.EscrowStateDisputed && disputes != nil {
			d = disputes.DisputeForParty(ctx, o.ID, sellerID)
		}
		out[o.ID] = SellerMoneyFor(o, d)
	}
	return out
}
