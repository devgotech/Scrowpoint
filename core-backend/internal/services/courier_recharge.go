package services

import (
	"context"
	"fmt"
	"log"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// Courier cost on at-fault refunds (owner's decision, 17 Dec 2026).
//
// When Scrowpoint booked the courier and the courier collected the parcel,
// Scrowpoint has paid for the label. If the order is then refunded because
// the seller was at fault (a dispute ended with the buyer refunded), the
// courier cost is taken from the seller's next payouts instead of Scrowpoint
// absorbing it, the same way an approved return delivery cost is. The money
// stays with Scrowpoint (it already paid the courier); it is not paid to the
// buyer.
//
// It does not apply to a parcel the courier lost (the buyer says it never
// arrived: the courier's fault, staff claim it from the courier), to a label
// cancelled before pickup, to a buyer who changed their mind, or to a
// mediator's partial refund. A mediator can waive it, with a written reason,
// as part of the ruling.
//
// The charge is made only once the refund has really been paid out (the
// order is refunded), which is after any appeal window. So an appeal that
// changes the ruling changes the charge too: nothing exists to cancel, and
// nothing was ever taken. One per order.

const (
	// MinCourierWaiveReason and MaxCourierWaiveReason bound a mediator's
	// reason for not charging the courier cost, like return costs' notes.
	MinCourierWaiveReason = 10
	MaxCourierWaiveReason = 300
)

// IssueTransitDamage: "damaged in delivery", usually the courier's fault like
// a parcel that never arrived, so the seller isn't charged the courier cost.
const IssueTransitDamage = "transit_damage"

// ErrCourierWaiveReason: not charging the courier cost must say why.
var ErrCourierWaiveReason = fmt.Errorf("say why the courier cost isn't charged to the seller, in %d to %d characters", MinCourierWaiveReason, MaxCourierWaiveReason)

// checkCourierWaive normalises the courier cost part of a ruling. Only a full
// refund can charge it, so any other ruling drops the choice.
func checkCourierWaive(in *DisputeVerdictInput) error {
	in.CourierWaiveReason = strings.TrimSpace(in.CourierWaiveReason)
	if in.Outcome != db.MediationOutcomeRefundBuyer || !in.WaiveCourierCost {
		in.WaiveCourierCost, in.CourierWaiveReason = false, ""
		return nil
	}
	if n := len([]rune(in.CourierWaiveReason)); n < MinCourierWaiveReason || n > MaxCourierWaiveReason {
		return ErrCourierWaiveReason
	}
	return nil
}

// waivedReason is the reason a ruling doesn't charge the courier cost, or ""
// when it does.
func waivedReason(in DisputeVerdictInput) string {
	if in.WaiveCourierCost {
		return in.CourierWaiveReason
	}
	return ""
}

// courierCostAtStake is what a refund on this order and dispute would charge
// the seller if the ruling doesn't waive it, or 0 when it doesn't apply: the
// courier was booked by Scrowpoint, paid for and collected, and the claim
// isn't "never arrived" (courier's fault) or a child dispute. It does not
// look at how the dispute ended.
func courierCostAtStake(o db.Order, d *db.Dispute) float64 {
	if d == nil || d.ParentDisputeID != nil || d.IssueType == IssueNotReceived || d.IssueType == IssueTransitDamage {
		return 0
	}
	if !o.CourierLabelPaid() || o.Courier.PickedUpAt == nil {
		return 0
	}
	cost := roundNaira(o.Courier.CourierCost)
	if cost <= 0 {
		return 0
	}
	return cost
}

// CourierCostView is what a ruling would charge the seller, for the
// mediator's form and case.
type CourierCostView struct {
	// Amount is what Scrowpoint paid the courier; it is charged to the
	// seller on a full refund unless the ruling waives it.
	Amount   float64 `json:"amount"`
	Currency string  `json:"currency"`
	// Waived and WaiveReason are from the ruling that stands.
	Waived      bool   `json:"waived,omitempty"`
	WaiveReason string `json:"waiveReason,omitempty"`
}

// courierCostView is nil when no courier cost can be charged on the case.
func courierCostView(o db.Order, d *db.Dispute) *CourierCostView {
	amount := courierCostAtStake(o, d)
	if amount <= 0 {
		return nil
	}
	return &CourierCostView{Amount: amount, Currency: strings.ToUpper(orDefault(o.Currency, "NGN")),
		Waived: d.RulingCourierWaived, WaiveReason: d.RulingCourierWaiveReason}
}

// courierCandidate is a charge to open, with the mediator's notes to tell
// the seller why (not stored on the charge).
type courierCandidate struct {
	charge db.CourierRecharge
	reason string
}

// courierRechargeCandidates are the disputes that ended with the buyer
// refunded (the money has moved: the order is refunded) on an order with a
// courier cost to charge, and no waiver. It reads disputes before orders and
// holds neither lock for long, so call it without s.mu.
func (s *PaymentService) courierRechargeCandidates(orders map[uuid.UUID]db.Order) []courierCandidate {
	if s.disputes == nil {
		return nil
	}
	s.disputes.Mu.RLock()
	found := make([]db.Dispute, 0)
	for _, d := range s.disputes.DisputesByID {
		if d.DeletedAt == nil && d.Status == db.DisputeStatusResolved && d.MediationOutcome != nil &&
			*d.MediationOutcome == db.MediationOutcomeRefundBuyer && d.RulingCourierCharge && !d.RulingCourierWaived {
			found = append(found, *d)
		}
	}
	s.disputes.Mu.RUnlock()

	out := make([]courierCandidate, 0)
	for i := range found {
		d := &found[i]
		o, ok := orders[d.OrderID]
		if !ok || o.EscrowState != db.EscrowStateRefunded {
			continue
		}
		// The courier is read under the order lock: webhooks update it.
		if fresh, ok := s.orderService.orderCopy(o.ID); ok {
			o.Courier = fresh.Courier
		}
		amount := courierCostAtStake(o, d)
		seller := orderSeller(o)
		if amount <= 0 || seller == uuid.Nil {
			continue
		}
		out = append(out, courierCandidate{reason: d.MediatorNotes, charge: db.CourierRecharge{
			DisputeID: d.ID, OrderID: o.ID, SellerID: seller, Amount: amount,
			Currency: strings.ToUpper(orDefault(o.Currency, "NGN")),
		}})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].charge.OrderID.String() < out[j].charge.OrderID.String() })
	return out
}

// openCourierRechargesLocked records the charge for each candidate that
// doesn't have one yet (one per order, whatever happens), and returns the
// seller's notices to send once s.mu is released. The caller holds s.mu.
func (s *PaymentService) openCourierRechargesLocked(cands []courierCandidate, now time.Time) ([]Event, bool) {
	have := make(map[uuid.UUID]bool, len(s.courierRecharges))
	for _, c := range s.courierRecharges {
		have[c.OrderID] = true
	}
	var events []Event
	changed := false
	for _, cand := range cands {
		if have[cand.charge.OrderID] {
			continue
		}
		have[cand.charge.OrderID] = true
		rc := cand.charge
		rc.ID, rc.Status, rc.CreatedAt, rc.UpdatedAt = uuid.New(), db.CourierRechargeOwed, now, now
		s.courierRecharges[rc.ID] = &rc
		changed = true
		log.Printf("[COURIER RECHARGE] charged %s %.2f to the seller of order %s", rc.Currency, rc.Amount, rc.OrderID)
		copied := rc
		events = append(events, Event{Kind: EventCourierCostCharged, UserID: rc.SellerID, CourierRecharge: &copied,
			Item: s.orderItem(rc.OrderID), Reason: cand.reason})
	}
	return events, changed
}

// takeFromPayoutsLocked takes up to remaining from the seller's sale payouts
// that haven't been sent (pending or held), oldest first, recording each
// part on the payout as the deduction. A payout left at zero is marked paid.
// It returns how much it took. The caller holds s.mu.
func (s *PaymentService) takeFromPayoutsLocked(sellerID uuid.UUID, remaining float64, deduction db.PayoutDeduction, now time.Time) float64 {
	payouts := append([]*db.Payout(nil), s.payouts[sellerID]...)
	sort.Slice(payouts, func(i, j int) bool { return payouts[i].CreatedAt.Before(payouts[j].CreatedAt) })
	total := 0.0
	for _, p := range payouts {
		left := roundNaira(remaining - total)
		if left <= 0 {
			break
		}
		if p.Kind != db.PayoutKindSale || p.OrderID == nil || p.Amount <= 0 ||
			(p.Status != db.PayoutStatusPending && p.Status != db.PayoutStatusHeld) {
			continue
		}
		take := minFloat(left, p.Amount)
		if p.Gross == 0 {
			p.Gross = p.Amount
		}
		p.Amount = roundNaira(p.Amount - take)
		deduction.Amount = take
		p.Deductions = append(p.Deductions, deduction)
		p.UpdatedAt = now
		if p.Amount <= 0 {
			// Nothing left to send: all of it covered what was owed.
			p.Amount = 0
			p.Status = db.PayoutStatusCompleted
			p.FailureReason = ""
			p.PaidAt = &now
		}
		total = roundNaira(total + take)
		log.Printf("[PAYOUT] took %.2f from payout %s as a deduction", take, p.ID)
	}
	return total
}

// collectCourierRechargesLocked takes owed courier costs, oldest first, out
// of the seller's payouts that haven't been sent, and writes what it took to
// the ledger. It reports whether anything changed. The caller holds s.mu.
func (s *PaymentService) collectCourierRechargesLocked(now time.Time) bool {
	owed := make([]*db.CourierRecharge, 0)
	for _, c := range s.courierRecharges {
		if c.Status == db.CourierRechargeOwed && c.Amount-c.Collected > 0.004 {
			owed = append(owed, c)
		}
	}
	sort.Slice(owed, func(i, j int) bool { return owed[i].CreatedAt.Before(owed[j].CreatedAt) })
	changed := false
	for _, c := range owed {
		id, orderID := c.ID, c.OrderID
		took := s.takeFromPayoutsLocked(c.SellerID, roundNaira(c.Amount-c.Collected),
			db.PayoutDeduction{CourierRechargeID: &id, OrderID: &orderID}, now)
		if took <= 0 {
			continue
		}
		c.Collected = roundNaira(c.Collected + took)
		c.UpdatedAt = now
		changed = true
		if c.Amount-c.Collected <= 0.004 {
			c.Collected = c.Amount
			c.Status = db.CourierRechargeCollected
			c.CollectedAt = &now
		}
		s.recordCourierRecharge(c, took)
	}
	return changed
}

// recordCourierRecharge writes what was taken to the order's ledger. The
// payout is already reduced, so a failure here is logged for staff and
// doesn't undo it.
func (s *PaymentService) recordCourierRecharge(c *db.CourierRecharge, amount float64) {
	if s.escrowService == nil || amount <= 0 {
		return
	}
	seller := c.SellerID
	ref := fmt.Sprintf("CCR-%s-%s", c.OrderID.String()[:8], uuid.New().String()[:8])
	if _, err := s.escrowService.AppendLedgerEntry(context.Background(), c.OrderID, db.EscrowTxCourierCostRecharge, amount, c.Currency, &seller, nil, ref,
		fmt.Sprintf("Courier cost taken from the seller's payout, after an at-fault refund: %.2f %s", amount, c.Currency)); err != nil {
		log.Printf("[COURIER RECHARGE] could not write the ledger entry for %s", c.ID)
	}
}

// SellerCourierCharge is a courier cost still to be taken from a seller's
// next payouts.
type SellerCourierCharge struct {
	OrderID  uuid.UUID `json:"orderId"`
	Currency string    `json:"currency"`
	// Owed is what is still to be taken; Amount is the whole cost.
	Owed      float64   `json:"owed"`
	Amount    float64   `json:"amount"`
	CreatedAt time.Time `json:"createdAt"`
}

// pendingCourierChargesLocked is the seller's courier costs not yet fully
// taken, oldest first. The caller holds s.mu.
func (s *PaymentService) pendingCourierChargesLocked(sellerID uuid.UUID) []SellerCourierCharge {
	out := make([]SellerCourierCharge, 0)
	for _, c := range s.courierRecharges {
		if c.SellerID != sellerID || c.Status != db.CourierRechargeOwed || c.Amount-c.Collected <= 0.004 {
			continue
		}
		out = append(out, SellerCourierCharge{OrderID: c.OrderID, Currency: c.Currency,
			Owed: roundNaira(c.Amount - c.Collected), Amount: c.Amount, CreatedAt: c.CreatedAt})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt.Before(out[j].CreatedAt) })
	return out
}

// AdminCourierCharge is one courier cost charged to a seller, for admins.
type AdminCourierCharge struct {
	db.CourierRecharge
	SellerName  string `json:"sellerName"`
	SellerEmail string `json:"sellerEmail,omitempty"`
	Gadget      string `json:"gadget,omitempty"`
}

// CourierChargesForAdmin lists courier costs still being taken first (oldest
// first), then the rest newest first.
func (s *PaymentService) CourierChargesForAdmin(ctx context.Context) []AdminCourierCharge {
	s.mu.RLock()
	list := make([]db.CourierRecharge, 0, len(s.courierRecharges))
	for _, c := range s.courierRecharges {
		list = append(list, *c)
	}
	s.mu.RUnlock()
	sort.Slice(list, func(i, j int) bool {
		oi, oj := list[i].Status == db.CourierRechargeOwed, list[j].Status == db.CourierRechargeOwed
		if oi != oj {
			return oi
		}
		if oi {
			return list[i].CreatedAt.Before(list[j].CreatedAt)
		}
		return list[i].UpdatedAt.After(list[j].UpdatedAt)
	})
	out := make([]AdminCourierCharge, len(list))
	for i, c := range list {
		out[i] = AdminCourierCharge{CourierRecharge: c, SellerName: s.personName(ctx, c.SellerID),
			SellerEmail: s.personEmail(ctx, c.SellerID), Gadget: s.orderItem(c.OrderID)}
	}
	return out
}

// stampCourierChargeLocked records whether the ruling just made charges the
// seller the courier cost: only a full refund on an order with a courier cost
// to charge, not waived. Only such rulings are ever charged, and the seller
// is told of them with the ruling. The caller holds s.Mu.
func (s *DisputeService) stampCourierChargeLocked(d *db.Dispute) {
	d.RulingCourierCharge = false
	if s.orderService == nil || d.MediationOutcome == nil || *d.MediationOutcome != db.MediationOutcomeRefundBuyer || d.RulingCourierWaived {
		return
	}
	if order, ok := s.orderService.orderCopy(d.OrderID); ok {
		d.RulingCourierCharge = courierCostAtStake(order, d) > 0
	}
}

// orderCopy is a copy of the order with its own copy of the courier
// shipment, safe to read after the lock is released.
func (s *OrderService) orderCopy(orderID uuid.UUID) (db.Order, bool) {
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	o, ok := s.OrdersByID[orderID]
	if !ok {
		return db.Order{}, false
	}
	out := *o
	if o.Courier != nil {
		c := *o.Courier
		out.Courier = &c
	}
	return out, true
}
