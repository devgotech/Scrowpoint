package services

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// Partial refund offers (D5). The buyer keeps the device and gets part of the
// item price back; the seller gets the rest and any delivery fee. There's no
// fixed 50/50: the amount is offered, suggested or ruled.
//
//   - The seller can offer an amount, in answer to the dispute or later while
//     a mediator has the case. The buyer accepts or declines; no counter-offers.
//   - A mediator can suggest an amount. Both sides must accept.
//   - A no, or no answer within OfferWindow, leaves the case with a mediator,
//     who can still rule (a full refund with return, a release, or a partial
//     refund of an amount they set).
//
// Our fees aren't refunded on a partial refund, because the trade went
// through.

// OfferWindow is how long the other side has to answer an offer.
const OfferWindow = 48 * time.Hour

var (
	ErrOfferNotAllowed = errors.New("an offer can't be made on this dispute right now")
	ErrOfferIssue      = errors.New("an offer isn't possible for this problem: the buyer can't keep a device that never arrived or is counterfeit, locked or blacklisted")
	ErrOfferAmount     = errors.New("offer an amount above zero and less than the item price; to refund all of it, accept a return instead")
	ErrNoPendingOffer  = errors.New("there's no offer waiting for your answer on this dispute")
)

// offerAllowedFor reports whether the buyer can keep the device for this
// problem.
func offerAllowedFor(issueType string) bool {
	return issueType != IssueNotReceived && issueType != "counterfeit"
}

// OfferInput is an offer: part of the item price back, in naira, and an
// optional note shown to both sides.
type OfferInput struct {
	Amount float64 `json:"amount"`
	Notes  string  `json:"notes,omitempty"`
}

// offerOpenLocked reports whether a new offer can be made on the dispute:
// the seller is answering it, or a mediator has it and hasn't ruled, no
// return is under way and no other offer is waiting. The caller holds s.Mu.
func offerOpenLocked(d *db.Dispute, mediatorOnly bool) bool {
	if d.ParentDisputeID != nil || d.MediationOutcome != nil || d.ReturnStage != "" {
		return false
	}
	if d.Offer != nil && d.Offer.Status == db.OfferPending {
		return false
	}
	if mediatorOnly {
		return d.Status == db.DisputeStatusAdminMediation
	}
	return d.Status == db.DisputeStatusSellerReview || d.Status == db.DisputeStatusAdminMediation
}

// newOfferLocked checks the amount and note and builds a pending offer.
func (s *DisputeService) newOfferLocked(d *db.Dispute, from string, in OfferInput, now time.Time) (*db.PartialRefundOffer, error) {
	notes := strings.TrimSpace(in.Notes)
	if len([]rune(notes)) > MaxSellerResponseLength {
		return nil, fmt.Errorf("keep your note under %d characters", MaxSellerResponseLength)
	}
	amount := db.RoundToKobo(in.Amount)
	if math.IsNaN(amount) || math.IsInf(amount, 0) || amount <= 0 {
		return nil, ErrOfferAmount
	}
	if !offerAllowedFor(d.IssueType) {
		return nil, ErrOfferIssue
	}
	price := s.itemPrice(d.OrderID)
	if price <= 0 || amount >= price {
		return nil, ErrOfferAmount
	}
	return &db.PartialRefundOffer{Amount: amount, Notes: notes, From: from, Status: db.OfferPending,
		OfferedAt: now, ExpiresAt: now.Add(OfferWindow)}, nil
}

// OfferPartialRefund records the seller offering part of the item price
// back. In answer to the dispute it counts as the seller's response, so the
// 24-hour clock stops. The buyer has OfferWindow to answer.
func (s *DisputeService) OfferPartialRefund(ctx context.Context, disputeID, sellerID uuid.UUID, in OfferInput) (*db.Dispute, error) {
	if _, err := s.requireParty(disputeID, sellerID, partySeller); err != nil {
		return nil, err
	}
	s.Mu.Lock()
	defer s.Mu.Unlock()
	dispute, ok := s.DisputesByID[disputeID]
	if !ok {
		return nil, ErrDisputeNotFound
	}
	if !offerOpenLocked(dispute, false) {
		return nil, ErrOfferNotAllowed
	}
	now := time.Now()
	offer, err := s.newOfferLocked(dispute, db.OfferFromSeller, in, now)
	if err != nil {
		return nil, err
	}
	offer.SellerAcceptedAt = &now
	dispute.Offer = offer
	if dispute.Status == db.DisputeStatusSellerReview {
		dispute.SellerResponseNotes = offer.Notes
		dispute.SellerResponseDeadline = nil // answered: the seller's clock stops
	}
	dispute.UpdatedAt = now
	s.appendTimelineLocked(dispute.ID, "seller", "PARTIAL_REFUND_OFFERED",
		fmt.Sprintf("Seller offered %.2f back if the buyer keeps the device. The buyer has 48 hours to accept; otherwise a mediator decides.", offer.Amount))
	s.emitOfferEventLocked(EventDisputeOfferMade, dispute, partyBuyer)
	copied := *dispute
	copied.Offer = copyOffer(dispute.Offer)
	return &copied, nil
}

// SuggestPartialRefund is a mediator suggesting an amount both sides can
// accept. It's a suggestion, not a ruling: the mediator can still rule.
func (s *DisputeService) SuggestPartialRefund(ctx context.Context, disputeID, mediatorID uuid.UUID, role db.UserRole, in OfferInput) (*db.Dispute, error) {
	s.Mu.RLock()
	existing, ok := s.DisputesByID[disputeID]
	var orderID uuid.UUID
	if ok {
		orderID = existing.OrderID
	}
	s.Mu.RUnlock()
	if !ok {
		return nil, ErrDisputeNotFound
	}
	if s.isOrderParty(ctx, orderID, mediatorID) {
		return nil, ErrDisputeForbidden
	}
	s.Mu.Lock()
	defer s.Mu.Unlock()
	dispute := s.DisputesByID[disputeID]
	if !canHandleLocked(dispute, mediatorID, role) {
		return nil, ErrDisputeForbidden
	}
	if !offerOpenLocked(dispute, true) {
		return nil, ErrOfferNotAllowed
	}
	now := time.Now()
	offer, err := s.newOfferLocked(dispute, db.OfferFromMediator, in, now)
	if err != nil {
		return nil, err
	}
	dispute.Offer = offer
	if dispute.AssignedAdminID == nil {
		dispute.AssignedAdminID = &mediatorID
	}
	dispute.UpdatedAt = now
	s.appendTimelineLocked(dispute.ID, "admin", "PARTIAL_REFUND_SUGGESTED",
		fmt.Sprintf("Mediator suggested %.2f back to the buyer, who keeps the device. Both sides have 48 hours to accept.", offer.Amount))
	s.emitOfferEventLocked(EventDisputeOfferMade, dispute, partyBuyer)
	s.emitOfferEventLocked(EventDisputeOfferMade, dispute, partySeller)
	copied := *dispute
	copied.Offer = copyOffer(dispute.Offer)
	return &copied, nil
}

// AnswerOfferInput is a side's answer to an offer.
type AnswerOfferInput struct {
	Accept bool `json:"accept"`
}

// AnswerOffer records the buyer's answer to the seller's offer, or either
// side's answer to a mediator's suggestion. Once both sides have accepted,
// the money moves and the dispute ends. A decline sends the case to a
// mediator.
func (s *DisputeService) AnswerOffer(ctx context.Context, disputeID, userID uuid.UUID, in AnswerOfferInput) (*db.Dispute, error) {
	party, err := s.requireParty(disputeID, userID, "")
	if err != nil {
		return nil, err
	}
	s.Mu.Lock()
	dispute, ok := s.DisputesByID[disputeID]
	if !ok {
		s.Mu.Unlock()
		return nil, ErrDisputeNotFound
	}
	offer := dispute.Offer
	now := time.Now()
	if offer == nil || offer.Status != db.OfferPending || isClosed(dispute) {
		s.Mu.Unlock()
		return nil, ErrNoPendingOffer
	}
	// The seller answers only a mediator's suggestion; their own offer is
	// already their yes.
	if party == partySeller && !offer.FromMediator() {
		s.Mu.Unlock()
		return nil, ErrNoPendingOffer
	}
	if !now.Before(offer.ExpiresAt) {
		s.toMediatorAfterOfferLocked(dispute, db.OfferExpired, "", now)
		copied := *dispute
		copied.Offer = copyOffer(dispute.Offer)
		s.Mu.Unlock()
		return &copied, nil
	}
	if !in.Accept {
		s.toMediatorAfterOfferLocked(dispute, db.OfferDeclined, party, now)
		copied := *dispute
		copied.Offer = copyOffer(dispute.Offer)
		s.Mu.Unlock()
		return &copied, nil
	}

	if party == partyBuyer {
		offer.BuyerAcceptedAt = &now
	} else {
		offer.SellerAcceptedAt = &now
	}
	dispute.UpdatedAt = now
	if offer.BuyerAcceptedAt == nil || offer.SellerAcceptedAt == nil {
		// A mediator's suggestion waits for the other side.
		s.appendTimelineLocked(dispute.ID, party, "PARTIAL_REFUND_ACCEPTED_BY_ONE",
			fmt.Sprintf("The %s accepted the mediator's suggestion of %.2f. Waiting for the other side.", party, offer.Amount))
		copied := *dispute
		copied.Offer = copyOffer(dispute.Offer)
		s.Mu.Unlock()
		return &copied, nil
	}

	prevStatus, prevOutcome := dispute.Status, dispute.MediationOutcome
	offer.Status, offer.AnsweredAt = db.OfferAccepted, &now
	outcome := db.MediationOutcomePartialRefund
	dispute.Status, dispute.MediationOutcome = db.DisputeStatusResolved, &outcome
	amount := offer.Amount
	what := "the seller's offer"
	if offer.FromMediator() {
		what = "the mediator's suggestion"
	}
	s.appendTimelineLocked(dispute.ID, party, "PARTIAL_REFUND_ACCEPTED",
		fmt.Sprintf("Both sides accepted %s. The buyer keeps the device and gets %.2f back; the seller gets the rest.", what, amount))
	s.Mu.Unlock()

	if _, err := s.escrowService.RefundPart(ctx, dispute.OrderID, amount, true, "Buyer and seller agreed a partial refund"); err != nil {
		s.Mu.Lock()
		offer.Status, offer.AnsweredAt = db.OfferPending, nil
		if party == partyBuyer {
			offer.BuyerAcceptedAt = nil
		} else {
			offer.SellerAcceptedAt = nil
		}
		dispute.Status, dispute.MediationOutcome, dispute.UpdatedAt = prevStatus, prevOutcome, time.Now()
		s.appendTimelineLocked(dispute.ID, "system", "REFUND_FAILED", fmt.Sprintf("Refund failed; the offer was not applied: %v", err))
		s.Mu.Unlock()
		return nil, err
	}

	s.Mu.Lock()
	// Tell whoever didn't make the last yes: the seller for their own offer,
	// the other side for a suggestion.
	other := partySeller
	if party == partySeller {
		other = partyBuyer
	}
	s.emitOfferEventLocked(EventDisputeOfferAccepted, dispute, other)
	copied := *dispute
	copied.Offer = copyOffer(dispute.Offer)
	s.Mu.Unlock()
	return &copied, nil
}

// toMediatorAfterOfferLocked closes a declined or expired offer and leaves
// the case with a mediator. declinedBy is the side that said no ("" when it
// expired). The caller holds s.Mu.
func (s *DisputeService) toMediatorAfterOfferLocked(dispute *db.Dispute, status db.OfferStatus, declinedBy string, now time.Time) {
	offer := dispute.Offer
	offer.Status, offer.AnsweredAt, offer.DeclinedBy = status, &now, declinedBy
	dispute.Status = db.DisputeStatusAdminMediation
	dispute.UpdatedAt = now
	what := "the seller's offer"
	if offer.FromMediator() {
		what = "the mediator's suggestion"
	}
	if status == db.OfferExpired {
		s.appendTimelineLocked(dispute.ID, "system", "PARTIAL_REFUND_EXPIRED",
			fmt.Sprintf("Nobody settled %s within 48 hours. A mediator decides.", what))
	} else {
		s.appendTimelineLocked(dispute.ID, declinedBy, "PARTIAL_REFUND_DECLINED",
			fmt.Sprintf("The %s declined %s. A mediator decides.", declinedBy, what))
	}
	// Tell the side(s) who didn't say no.
	if declinedBy != partyBuyer {
		s.emitOfferEventLocked(EventDisputeOfferDeclined, dispute, partyBuyer)
	}
	if declinedBy != partySeller {
		s.emitOfferEventLocked(EventDisputeOfferDeclined, dispute, partySeller)
	}
}

// withdrawOfferLocked closes a waiting offer when a mediator rules or a
// return starts. The caller holds s.Mu.
func (s *DisputeService) withdrawOfferLocked(dispute *db.Dispute, now time.Time) {
	if dispute.Offer == nil || dispute.Offer.Status != db.OfferPending {
		return
	}
	offer := copyOffer(dispute.Offer)
	offer.Status, offer.AnsweredAt = db.OfferWithdrawn, &now
	dispute.Offer = offer
}

// expireOffersLocked handles offers nobody settled in time. The caller holds
// s.Mu.
func (s *DisputeService) expireOffersLocked(now time.Time) bool {
	changed := false
	for _, d := range s.DisputesByID {
		if d.DeletedAt != nil || d.Offer == nil || d.Offer.Status != db.OfferPending || isClosed(d) {
			continue
		}
		if now.Before(d.Offer.ExpiresAt) {
			continue
		}
		s.toMediatorAfterOfferLocked(d, db.OfferExpired, "", now)
		changed = true
	}
	return changed
}

// itemPrice is the order's item price (no fees or delivery).
func (s *DisputeService) itemPrice(orderID uuid.UUID) float64 {
	if s.orderService == nil {
		return 0
	}
	s.orderService.Mu.RLock()
	defer s.orderService.Mu.RUnlock()
	if o, ok := s.orderService.OrdersByID[orderID]; ok {
		return o.ItemPrice
	}
	return 0
}

// emitOfferEventLocked tells one side about the offer. Amount is the offer,
// Text its note, ExpiresAt when to answer by (OfferMade). Reason is "seller"
// or "mediator" for who made it, then ":" and the offer's status, e.g.
// "mediator:declined".
func (s *DisputeService) emitOfferEventLocked(kind EventKind, dispute *db.Dispute, party string) {
	if s.orderService == nil || s.orderService.events == nil || dispute.Offer == nil {
		return
	}
	s.orderService.Mu.RLock()
	stored, ok := s.orderService.OrdersByID[dispute.OrderID]
	var order db.Order
	if ok {
		order = *stored
	}
	s.orderService.Mu.RUnlock()
	if !ok {
		return
	}
	if order.Listing == nil {
		if listing, found := s.orderService.listingService.lookup(order.ListingID); found {
			order.Listing = listing
		}
	}
	from := db.OfferFromSeller
	if dispute.Offer.FromMediator() {
		from = db.OfferFromMediator
	}
	ev := Event{Kind: kind, Order: &order, Amount: dispute.Offer.Amount,
		Reason: from + ":" + string(dispute.Offer.Status), Text: dispute.Offer.Notes}
	if kind == EventDisputeOfferMade {
		expires := dispute.Offer.ExpiresAt
		ev.ExpiresAt = &expires
	}
	if party == partyBuyer {
		ev.UserID = order.BuyerID
	} else {
		ev.UserID = ev.SellerID()
	}
	if ev.UserID == uuid.Nil {
		return
	}
	s.orderService.events.emit(ev)
}

// OfferEventFrom splits an offer event's Reason into who made the offer
// ("seller" or "mediator") and its status.
func OfferEventFrom(reason string) (from string, status db.OfferStatus) {
	from, st, _ := strings.Cut(reason, ":")
	return from, db.OfferStatus(st)
}

func copyOffer(o *db.PartialRefundOffer) *db.PartialRefundOffer {
	if o == nil {
		return nil
	}
	c := *o
	return &c
}
