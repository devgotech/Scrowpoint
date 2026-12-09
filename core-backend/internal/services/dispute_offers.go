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

// Partial refund offers (D5). Instead of taking the device back, the seller
// can answer a dispute by offering part of the item price back. The buyer
// keeps the device if they accept. If they decline, or don't answer within
// OfferWindow, the device goes back for a full refund, as when the seller
// accepts a return (and the seller pays the return delivery, see D4).
//
// This is how damage in delivery is settled by agreement: both sides choose
// it in the app. A mediator still decides when the seller contests.

// OfferWindow is how long the buyer has to answer the seller's offer.
const OfferWindow = 48 * time.Hour

var (
	ErrOfferNotAllowed = errors.New("an offer can only be made in answer to a dispute that's waiting for your response")
	ErrOfferIssue      = errors.New("an offer isn't possible for this problem: the buyer can't keep a device that never arrived or is counterfeit, locked or blacklisted")
	ErrOfferAmount     = errors.New("offer an amount above zero and less than the item price; to refund all of it, accept a return instead")
	ErrNoPendingOffer  = errors.New("there's no offer waiting for your answer on this dispute")
)

// offerAllowedFor reports whether the buyer can keep the device for this
// problem.
func offerAllowedFor(issueType string) bool {
	return issueType != IssueNotReceived && issueType != "counterfeit"
}

// OfferInput is the seller's offer: part of the item price back, in naira,
// and an optional note to the buyer.
type OfferInput struct {
	Amount float64 `json:"amount"`
	Notes  string  `json:"notes,omitempty"`
}

// OfferPartialRefund records the seller offering part of the item price back
// while the dispute waits for their response. The 24-hour response clock
// stops; the buyer has OfferWindow to answer.
func (s *DisputeService) OfferPartialRefund(ctx context.Context, disputeID, sellerID uuid.UUID, in OfferInput) (*db.Dispute, error) {
	notes := strings.TrimSpace(in.Notes)
	if len([]rune(notes)) > MaxSellerResponseLength {
		return nil, fmt.Errorf("keep your note under %d characters", MaxSellerResponseLength)
	}
	amount := db.RoundToKobo(in.Amount)
	if math.IsNaN(amount) || math.IsInf(amount, 0) || amount <= 0 {
		return nil, ErrOfferAmount
	}
	if _, err := s.requireParty(disputeID, sellerID, partySeller); err != nil {
		return nil, err
	}

	s.Mu.Lock()
	defer s.Mu.Unlock()
	dispute, ok := s.DisputesByID[disputeID]
	if !ok {
		return nil, ErrDisputeNotFound
	}
	if dispute.ParentDisputeID != nil || dispute.Status != db.DisputeStatusSellerReview ||
		(dispute.Offer != nil && dispute.Offer.Status == db.OfferPending) {
		return nil, ErrOfferNotAllowed
	}
	if !offerAllowedFor(dispute.IssueType) {
		return nil, ErrOfferIssue
	}
	price := s.itemPrice(dispute.OrderID)
	if price <= 0 || amount >= price {
		return nil, ErrOfferAmount
	}

	now := time.Now()
	dispute.Offer = &db.PartialRefundOffer{Amount: amount, Notes: notes, Status: db.OfferPending, OfferedAt: now, ExpiresAt: now.Add(OfferWindow)}
	dispute.SellerResponseNotes = notes
	dispute.SellerResponseDeadline = nil // answered: the seller's clock stops
	dispute.UpdatedAt = now
	s.appendTimelineLocked(dispute.ID, "seller", "PARTIAL_REFUND_OFFERED",
		fmt.Sprintf("Seller offered %.2f back if the buyer keeps the device. The buyer has 48 hours to accept or send it back for a full refund.", amount))
	s.emitOfferEventLocked(EventDisputeOfferMade, dispute, partyBuyer)
	copied := *dispute
	return &copied, nil
}

// AnswerOfferInput is the buyer's answer.
type AnswerOfferInput struct {
	Accept bool `json:"accept"`
}

// AnswerOffer is the buyer accepting the seller's offer (they keep the
// device and get the amount back; the dispute ends) or declining it (they
// send the device back for a full refund).
func (s *DisputeService) AnswerOffer(ctx context.Context, disputeID, buyerID uuid.UUID, in AnswerOfferInput) (*db.Dispute, error) {
	if _, err := s.requireParty(disputeID, buyerID, partyBuyer); err != nil {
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
	if !in.Accept || !now.Before(offer.ExpiresAt) {
		status := db.OfferDeclined
		if !now.Before(offer.ExpiresAt) {
			status = db.OfferExpired
		}
		s.startReturnAfterOfferLocked(dispute, status, now)
		copied := *dispute
		s.Mu.Unlock()
		return &copied, nil
	}

	prevStatus, prevOutcome := dispute.Status, dispute.MediationOutcome
	offer.Status, offer.AnsweredAt = db.OfferAccepted, &now
	outcome := db.MediationOutcomePartialRefund
	dispute.Status, dispute.MediationOutcome, dispute.UpdatedAt = db.DisputeStatusResolved, &outcome, now
	amount := offer.Amount
	s.appendTimelineLocked(dispute.ID, "buyer", "PARTIAL_REFUND_ACCEPTED",
		fmt.Sprintf("Buyer accepted the seller's offer and keeps the device. Refunding %.2f; the seller gets the rest.", amount))
	s.Mu.Unlock()

	if _, err := s.escrowService.RefundPart(ctx, dispute.OrderID, amount, "Buyer accepted the seller's offer"); err != nil {
		s.Mu.Lock()
		offer.Status, offer.AnsweredAt = db.OfferPending, nil
		dispute.Status, dispute.MediationOutcome, dispute.UpdatedAt = prevStatus, prevOutcome, time.Now()
		s.appendTimelineLocked(dispute.ID, "system", "REFUND_FAILED", fmt.Sprintf("Refund failed; the offer was not applied: %v", err))
		s.Mu.Unlock()
		return nil, err
	}

	s.Mu.Lock()
	s.emitOfferEventLocked(EventDisputeOfferAccepted, dispute, partySeller)
	copied := *dispute
	s.Mu.Unlock()
	return &copied, nil
}

// startReturnAfterOfferLocked turns a declined or expired offer into a
// return for a full refund. The caller holds s.Mu.
func (s *DisputeService) startReturnAfterOfferLocked(dispute *db.Dispute, status db.OfferStatus, now time.Time) {
	dispute.Offer.Status, dispute.Offer.AnsweredAt = status, &now
	returnDeadline := now.Add(ReturnWindow)
	dispute.ReturnDeadline = &returnDeadline
	dispute.ReturnStage = db.ReturnStageAwaitingReturn
	dispute.Status = db.DisputeStatusAdminMediation
	dispute.UpdatedAt = now
	if status == db.OfferExpired {
		s.appendTimelineLocked(dispute.ID, "system", "PARTIAL_REFUND_EXPIRED",
			"The buyer didn't answer the seller's offer within 48 hours. The buyer has 72 hours to send the device back for a full refund.")
	} else {
		s.appendTimelineLocked(dispute.ID, "buyer", "PARTIAL_REFUND_DECLINED",
			"Buyer declined the seller's offer. The buyer has 72 hours to send the device back for a full refund.")
	}
	s.emitOfferEventLocked(EventDisputeOfferDeclined, dispute, partySeller)
}

// expireOffersLocked handles offers the buyer let lapse. The caller holds s.Mu.
func (s *DisputeService) expireOffersLocked(now time.Time) bool {
	changed := false
	for _, d := range s.DisputesByID {
		if d.DeletedAt != nil || d.Offer == nil || d.Offer.Status != db.OfferPending || isClosed(d) {
			continue
		}
		if now.Before(d.Offer.ExpiresAt) {
			continue
		}
		s.startReturnAfterOfferLocked(d, db.OfferExpired, now)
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

// emitOfferEventLocked tells one side about the offer, with its amount and
// (for the buyer) when it expires; Reason is the offer's status.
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
	ev := Event{Kind: kind, Order: &order, Amount: dispute.Offer.Amount, Reason: string(dispute.Offer.Status), Text: dispute.Offer.Notes}
	if party == partyBuyer {
		ev.UserID = order.BuyerID
		expires := dispute.Offer.ExpiresAt
		ev.ExpiresAt = &expires
	} else {
		ev.UserID = ev.SellerID()
		if dispute.ReturnDeadline != nil {
			due := *dispute.ReturnDeadline
			ev.ExpiresAt = &due
		}
	}
	if ev.UserID == uuid.Nil {
		return
	}
	s.orderService.events.emit(ev)
}

func copyOffer(o *db.PartialRefundOffer) *db.PartialRefundOffer {
	if o == nil {
		return nil
	}
	c := *o
	return &c
}
