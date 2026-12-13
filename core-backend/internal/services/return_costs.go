package services

import (
	"context"
	"errors"
	"fmt"
	"log"
	"math"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// Return delivery costs (D4).
//
// When the seller was at fault (the dispute ended with the buyer refunded),
// the buyer is owed what they paid the courier or park to send the device
// back. The buyer uploads the receipt and the amount; staff approve it (or
// turn it down). The approved amount is taken from the seller's next payouts
// that haven't been sent yet; once all of it has been, it is sent to the
// buyer's bank account like a payout. A cost the seller can't cover yet stays
// owed and is shown to admins.
//
// When the buyer's claim failed, they pay both ways, so there is nothing to
// claim.

var (
	ErrReturnCostNotFound   = errors.New("return cost not found")
	ErrReturnCostNoReturn   = errors.New("you can claim the return delivery cost once you've sent the device back")
	ErrReturnCostExists     = errors.New("you've already sent the receipt for this return")
	ErrReturnCostAmount     = errors.New("enter what you paid to send it back, in naira")
	ErrReturnCostTooMuch    = errors.New("the return cost can't be more than you paid for the order; contact support if it was")
	ErrReturnCostNotes      = errors.New("write at least 10 characters about your decision; the buyer and seller are told")
	ErrReturnCostDecided    = errors.New("this return cost has already been decided")
	ErrReturnCostNotAtFault = errors.New("approve a return cost only once the dispute has ended with the buyer refunded (the seller at fault)")
	ErrReturnCostApproveMax = errors.New("you can approve up to the amount the buyer claimed")
	ErrReturnCostWaive      = errors.New("only an approved return cost that nothing has been taken for yet can be waived")
)

// SetDisputes lets the payment service read disputes for return costs.
func (s *PaymentService) SetDisputes(d *DisputeService) { s.disputes = d }

func roundNaira(v float64) float64 { return math.Round(v*100) / 100 }

// ClaimReturnCostInput is the buyer's return receipt.
type ClaimReturnCostInput struct {
	Amount      float64  `json:"amount"`
	ReceiptKeys []string `json:"receiptKeys"`
	Note        string   `json:"note,omitempty"`
}

// ClaimReturnCost records what the buyer paid to send the device back, with
// a photo of the receipt. One claim per dispute.
func (s *PaymentService) ClaimReturnCost(ctx context.Context, buyerID, disputeID uuid.UUID, in ClaimReturnCostInput) (*db.ReturnCost, error) {
	if s.disputes == nil {
		return nil, ErrDisputeNotFound
	}
	if _, err := s.disputes.requireParty(disputeID, buyerID, partyBuyer); err != nil {
		return nil, err
	}
	amount := roundNaira(in.Amount)
	if amount <= 0 || math.IsNaN(amount) || math.IsInf(amount, 0) {
		return nil, ErrReturnCostAmount
	}
	receipts, err := checkProofPhotos(in.ReceiptKeys, buyerID, 1, "the receipt")
	if err != nil {
		return nil, err
	}
	note := strings.TrimSpace(in.Note)
	if len([]rune(note)) > 500 {
		note = string([]rune(note)[:500])
	}

	s.disputes.Mu.RLock()
	d, ok := s.disputes.DisputesByID[disputeID]
	var dispute db.Dispute
	if ok {
		dispute = *d
	}
	s.disputes.Mu.RUnlock()
	if !ok {
		return nil, ErrDisputeNotFound
	}
	if dispute.ParentDisputeID != nil {
		return nil, ErrReturnCostNoReturn // returns are on the main dispute
	}
	switch dispute.ReturnStage {
	case db.ReturnStageShipped, db.ReturnStageAccepted, db.ReturnStageRejected:
	default:
		return nil, ErrReturnCostNoReturn
	}
	order, ok := s.orderService.snapshotOrders()[dispute.OrderID]
	if !ok {
		return nil, ErrDisputeNotFound
	}
	if amount > order.TotalAmount {
		return nil, ErrReturnCostTooMuch
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	for _, c := range s.returnCosts {
		if c.DisputeID == disputeID {
			return nil, ErrReturnCostExists
		}
	}
	now := time.Now()
	cost := &db.ReturnCost{
		ID: uuid.New(), DisputeID: disputeID, OrderID: order.ID, BuyerID: buyerID, SellerID: orderSeller(order),
		Currency: strings.ToUpper(orDefault(order.Currency, "NGN")), ClaimedAmount: amount, ReceiptKeys: receipts,
		BuyerNote: note, Status: db.ReturnCostClaimed, CreatedAt: now, UpdatedAt: now,
	}
	s.returnCosts[cost.ID] = cost
	copied := *cost
	return &copied, nil
}

// ReturnCostForDispute is the claim on a dispute, if any, for the buyer or
// seller on it.
func (s *PaymentService) ReturnCostForDispute(disputeID, userID uuid.UUID) (*db.ReturnCost, error) {
	if s.disputes == nil {
		return nil, ErrDisputeNotFound
	}
	if _, err := s.disputes.requireParty(disputeID, userID, ""); err != nil {
		return nil, err
	}
	s.mu.RLock()
	defer s.mu.RUnlock()
	for _, c := range s.returnCosts {
		if c.DisputeID == disputeID {
			copied := *c
			if userID != c.BuyerID {
				copied.ReceiptKeys = nil // the receipt is for staff
				copied.BuyerNote = ""
			}
			return &copied, nil
		}
	}
	return nil, nil
}

// DecideReturnCostInput is staff approving (with an amount) or declining.
type DecideReturnCostInput struct {
	Approve bool    `json:"approve"`
	Amount  float64 `json:"amount,omitempty"`
	Notes   string  `json:"notes"`
}

// DecideReturnCost approves or declines a claim. Approving needs the dispute
// to have ended with the buyer refunded, and an amount up to the claim.
func (s *PaymentService) DecideReturnCost(ctx context.Context, staffID, costID uuid.UUID, in DecideReturnCostInput) (*db.ReturnCost, error) {
	notes := strings.TrimSpace(in.Notes)
	if len([]rune(notes)) < 10 {
		return nil, ErrReturnCostNotes
	}
	s.mu.RLock()
	c, ok := s.returnCosts[costID]
	var cost db.ReturnCost
	if ok {
		cost = *c
	}
	s.mu.RUnlock()
	if !ok {
		return nil, ErrReturnCostNotFound
	}
	if cost.BuyerID == staffID || cost.SellerID == staffID {
		return nil, ErrOwnReturnCost
	}
	if cost.Status != db.ReturnCostClaimed {
		return nil, ErrReturnCostDecided
	}
	amount := 0.0
	if in.Approve {
		if !s.sellerAtFault(cost.DisputeID) {
			return nil, ErrReturnCostNotAtFault
		}
		amount = roundNaira(in.Amount)
		if amount <= 0 || math.IsNaN(amount) {
			return nil, ErrReturnCostAmount
		}
		if amount > cost.ClaimedAmount {
			return nil, ErrReturnCostApproveMax
		}
	}

	s.mu.Lock()
	c = s.returnCosts[costID]
	if c.Status != db.ReturnCostClaimed {
		s.mu.Unlock()
		return nil, ErrReturnCostDecided
	}
	now := time.Now()
	c.DecidedBy, c.DecidedAt, c.DecisionNotes, c.UpdatedAt = &staffID, &now, notes, now
	if in.Approve {
		c.Status, c.Amount = db.ReturnCostOwed, amount
	} else {
		c.Status = db.ReturnCostDeclined
	}
	decided := *c
	s.mu.Unlock()

	item := s.orderItem(decided.OrderID)
	if in.Approve {
		log.Printf("[RETURN COST] %s approved %s %.2f for order %s", staffID, decided.Currency, amount, decided.OrderID)
		s.events.emit(Event{Kind: EventReturnCostApproved, UserID: decided.BuyerID, ReturnCost: &decided, Item: item})
		s.events.emit(Event{Kind: EventReturnCostCharged, UserID: decided.SellerID, ReturnCost: &decided, Item: item, Reason: notes})
	} else {
		s.events.emit(Event{Kind: EventReturnCostDeclined, UserID: decided.BuyerID, ReturnCost: &decided, Item: item, Reason: notes})
	}
	return &decided, nil
}

// WaiveReturnCost closes an approved cost nothing has been taken for yet,
// e.g. after the seller paid the buyer outside Scrowpoint.
func (s *PaymentService) WaiveReturnCost(adminID, costID uuid.UUID, notes string) (*db.ReturnCost, error) {
	notes = strings.TrimSpace(notes)
	if len([]rune(notes)) < 10 {
		return nil, ErrReturnCostNotes
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	c, ok := s.returnCosts[costID]
	if !ok {
		return nil, ErrReturnCostNotFound
	}
	if c.BuyerID == adminID || c.SellerID == adminID {
		return nil, ErrOwnReturnCost
	}
	if c.Status != db.ReturnCostOwed || c.Collected > 0 {
		return nil, ErrReturnCostWaive
	}
	now := time.Now()
	c.Status = db.ReturnCostWaived
	c.DecisionNotes = strings.TrimSpace(c.DecisionNotes + "\nWaived: " + notes)
	c.DecidedBy, c.UpdatedAt = &adminID, now
	log.Printf("[RETURN COST] %s waived %s", adminID, costID)
	copied := *c
	return &copied, nil
}

// sellerAtFault: the dispute is settled with the buyer refunded.
func (s *PaymentService) sellerAtFault(disputeID uuid.UUID) bool {
	s.disputes.Mu.RLock()
	defer s.disputes.Mu.RUnlock()
	d, ok := s.disputes.DisputesByID[disputeID]
	return ok && d.Status == db.DisputeStatusResolved && d.MediationOutcome != nil &&
		*d.MediationOutcome == db.MediationOutcomeRefundBuyer
}

// orderItem is the order's brand and model, for messages.
func (s *PaymentService) orderItem(orderID uuid.UUID) string {
	if o, ok := s.orderService.snapshotOrders()[orderID]; ok && o.Listing != nil {
		return strings.TrimSpace(o.Listing.Brand + " " + o.Listing.Model)
	}
	return ""
}

// collectReturnCostsLocked takes owed return costs, oldest first, out of the
// seller's sale payouts that haven't been sent (pending or held). A payout
// left at zero is marked paid. A fully collected cost queues a transfer to
// the buyer. The caller holds s.mu.
func (s *PaymentService) collectReturnCostsLocked(now time.Time) bool {
	owed := make([]*db.ReturnCost, 0)
	for _, c := range s.returnCosts {
		if c.Status == db.ReturnCostOwed && c.Amount-c.Collected > 0.004 {
			owed = append(owed, c)
		}
	}
	if len(owed) == 0 {
		return false
	}
	sort.Slice(owed, func(i, j int) bool { return owed[i].CreatedAt.Before(owed[j].CreatedAt) })

	changed := false
	for _, c := range owed {
		payouts := append([]*db.Payout(nil), s.payouts[c.SellerID]...)
		sort.Slice(payouts, func(i, j int) bool { return payouts[i].CreatedAt.Before(payouts[j].CreatedAt) })
		for _, p := range payouts {
			remaining := roundNaira(c.Amount - c.Collected)
			if remaining <= 0 {
				break
			}
			if p.Kind != db.PayoutKindSale || p.OrderID == nil || p.Amount <= 0 ||
				(p.Status != db.PayoutStatusPending && p.Status != db.PayoutStatusHeld) {
				continue
			}
			take := math.Min(remaining, p.Amount)
			if p.Gross == 0 {
				p.Gross = p.Amount
			}
			p.Amount = roundNaira(p.Amount - take)
			p.Deductions = append(p.Deductions, db.PayoutDeduction{ReturnCostID: c.ID, Amount: take})
			p.UpdatedAt = now
			if p.Amount <= 0 {
				// Nothing left to send: all of it covered the return cost.
				p.Amount = 0
				p.Status = db.PayoutStatusCompleted
				p.FailureReason = ""
				p.PaidAt = &now
			}
			c.Collected = roundNaira(c.Collected + take)
			c.UpdatedAt = now
			changed = true
			log.Printf("[RETURN COST] took %.2f from payout %s for return cost %s", take, p.ID, c.ID)
		}
		if c.Amount-c.Collected <= 0.004 {
			c.Collected = c.Amount
			c.Status = db.ReturnCostCollected
			c.CollectedAt = &now
			id := c.ID
			repay := &db.Payout{
				ID: uuid.New(), SellerID: c.BuyerID, Kind: db.PayoutKindReturnCost, ReturnCostID: &id,
				Amount: c.Amount, Currency: c.Currency, Status: db.PayoutStatusPending,
				Reference: "SP-RC-" + shortRef(c.ID) + "-0", CreatedAt: now, UpdatedAt: now,
			}
			s.payouts[c.BuyerID] = append(s.payouts[c.BuyerID], repay)
			c.RepayPayoutID = &repay.ID
			changed = true
		}
	}
	return changed
}

// markReturnCostRepaidLocked records the buyer's transfer going through.
func (s *PaymentService) markReturnCostRepaidLocked(p *db.Payout, now time.Time) {
	if p.ReturnCostID == nil {
		return
	}
	if c, ok := s.returnCosts[*p.ReturnCostID]; ok && c.Status == db.ReturnCostCollected {
		c.Status = db.ReturnCostRepaid
		c.RepaidAt = &now
		c.UpdatedAt = now
	}
}

// payoutReference is the Paystack reference for a payout attempt.
func payoutReference(p db.Payout, attempt int) string {
	if p.ReturnCostID != nil {
		return fmt.Sprintf("SP-RC-%s-%d", shortRef(*p.ReturnCostID), attempt)
	}
	return fmt.Sprintf("SP-PO-%s-%d", shortRef(*p.OrderID), attempt)
}

// payoutTransferReason is what the recipient's bank statement says.
func payoutTransferReason(p db.Payout) string {
	if p.ReturnCostID != nil {
		return "Scrowpoint return delivery refund #" + shortRef(*p.ReturnCostID)
	}
	return "Scrowpoint order #" + shortRef(*p.OrderID)
}

// AdminReturnCost is one return cost for the admin page, with names.
type AdminReturnCost struct {
	db.ReturnCost
	BuyerName      string `json:"buyerName"`
	BuyerEmail     string `json:"buyerEmail,omitempty"`
	SellerName     string `json:"sellerName"`
	SellerEmail    string `json:"sellerEmail,omitempty"`
	Gadget         string `json:"gadget,omitempty"`
	DecidedByName  string `json:"decidedByName,omitempty"`
	SellerAtFault  bool   `json:"sellerAtFault"`
	RepayStatus    string `json:"repayStatus,omitempty"`
	RepayReason    string `json:"repayReason,omitempty"`
	DisputeOutcome string `json:"disputeOutcome,omitempty"`
}

// ReturnCostCounts sums return costs up for admins.
type ReturnCostCounts struct {
	ToDecide int `json:"toDecide"`
	// Owed is approved costs still being collected from sellers, and
	// OwedAmount their total still to collect.
	Owed       int     `json:"owed"`
	OwedAmount float64 `json:"owedAmount"`
}

// ReturnCostsForAdmin lists claims to decide first (oldest first), then
// costs still owed, then the rest newest first.
func (s *PaymentService) ReturnCostsForAdmin(ctx context.Context) ([]AdminReturnCost, ReturnCostCounts) {
	s.mu.RLock()
	list := make([]db.ReturnCost, 0, len(s.returnCosts))
	repay := map[uuid.UUID]db.Payout{}
	for _, c := range s.returnCosts {
		list = append(list, *c)
		if c.RepayPayoutID != nil {
			if p := s.payoutByIDLocked(*c.RepayPayoutID); p != nil {
				repay[c.ID] = *p
			}
		}
	}
	s.mu.RUnlock()

	rank := func(st db.ReturnCostStatus) int {
		switch st {
		case db.ReturnCostClaimed:
			return 0
		case db.ReturnCostOwed, db.ReturnCostCollected:
			return 1
		}
		return 2
	}
	sort.Slice(list, func(i, j int) bool {
		ri, rj := rank(list[i].Status), rank(list[j].Status)
		if ri != rj {
			return ri < rj
		}
		if ri == 2 {
			return list[i].UpdatedAt.After(list[j].UpdatedAt)
		}
		return list[i].CreatedAt.Before(list[j].CreatedAt)
	})

	var counts ReturnCostCounts
	out := make([]AdminReturnCost, len(list))
	for i, c := range list {
		v := AdminReturnCost{
			ReturnCost: c, BuyerName: s.personName(ctx, c.BuyerID), BuyerEmail: s.personEmail(ctx, c.BuyerID),
			SellerName: s.personName(ctx, c.SellerID), SellerEmail: s.personEmail(ctx, c.SellerID),
			Gadget: s.orderItem(c.OrderID), DecidedByName: s.staffName(ctx, c.DecidedBy),
		}
		if s.disputes != nil {
			v.SellerAtFault = s.sellerAtFault(c.DisputeID)
			s.disputes.Mu.RLock()
			if d, ok := s.disputes.DisputesByID[c.DisputeID]; ok && d.MediationOutcome != nil {
				v.DisputeOutcome = string(*d.MediationOutcome)
			}
			s.disputes.Mu.RUnlock()
		}
		if p, ok := repay[c.ID]; ok {
			v.RepayStatus, v.RepayReason = string(p.Status), p.FailureReason
		}
		switch c.Status {
		case db.ReturnCostClaimed:
			counts.ToDecide++
		case db.ReturnCostOwed:
			counts.Owed++
			counts.OwedAmount = roundNaira(counts.OwedAmount + c.Amount - c.Collected)
		}
		out[i] = v
	}
	return out, counts
}
