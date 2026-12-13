package services

import (
	"context"
	"log"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// The seller's side of a dispute: telling them a dispute needs their answer,
// and sending the case to a mediator when they don't answer in time.

const (
	// MaxSellerResponseLength caps the seller's written response.
	MaxSellerResponseLength = 1000
	// MinContestLength is the shortest reason a seller can give for
	// contesting a claim.
	MinContestLength = 10
	// SellerResponseWindow is how long the seller has to respond once the
	// buyer has finished their evidence.
	SellerResponseWindow = 24 * time.Hour
)

// IssueLabel is how a dispute's issue type reads to a person.
func IssueLabel(issueType string) string {
	switch issueType {
	case "not_as_described":
		return "Not as described"
	case "dead_on_arrival":
		return "Doesn't turn on"
	case "hardware_defect":
		return "Hardware fault"
	case "transit_damage":
		return "Damaged in delivery"
	case "counterfeit":
		return "Counterfeit, locked or blacklisted"
	case IssueNotReceived:
		return "Never arrived"
	case "":
		return "A problem with the order"
	}
	return issueType
}

// emitDisputeEventLocked tells one side of the order about the dispute. The
// caller holds s.Mu; the order service's lock is taken after it, the same
// order OpenDispute uses.
func (s *DisputeService) emitDisputeEventLocked(kind EventKind, dispute *db.Dispute, party string) {
	s.emitDisputeEventExtraLocked(kind, dispute, party, nil)
}

// emitDisputeEventExtraLocked is emitDisputeEventLocked with a last chance to
// change the event before it goes out.
func (s *DisputeService) emitDisputeEventExtraLocked(kind EventKind, dispute *db.Dispute, party string, extra func(*Event)) {
	if s.orderService == nil || s.orderService.events == nil {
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

	ev := Event{Kind: kind, Order: &order, Reason: IssueLabel(dispute.IssueType)}
	switch party {
	case partyBuyer:
		ev.UserID = order.BuyerID
	case partySeller:
		ev.UserID = ev.SellerID()
	}
	if ev.UserID == uuid.Nil {
		return
	}
	switch {
	case kind == EventDisputeReturnAccepted || kind == EventDisputeReturnRequired:
		// The buyer's 72 hours start once the seller gives the return
		// address; until then AddressBy says when the seller must give it.
		if dispute.ReturnDeadline != nil {
			due := *dispute.ReturnDeadline
			ev.ExpiresAt = &due
		} else if dispute.ReturnAddressDueAt != nil {
			due := *dispute.ReturnAddressDueAt
			ev.AddressBy = &due
		}
	case kind == EventDisputeReturnAddressReady:
		if dispute.ReturnDeadline != nil {
			due := *dispute.ReturnDeadline
			ev.ExpiresAt = &due
		}
	case kind == EventDisputeReturnAddressDue || kind == EventDisputeReturnAddressExtended:
		if dispute.ReturnAddressDueAt != nil {
			due := *dispute.ReturnAddressDueAt
			ev.ExpiresAt = &due
		}
	case kind == EventDisputeReturnAddressMissed:
	case kind == EventDisputeReturnShipped:
		ev.Text, ev.Item = dispute.ReturnTrackingNumber, dispute.ReturnCarrier
		if dispute.ReturnCheckDueAt != nil {
			due := *dispute.ReturnCheckDueAt
			ev.ExpiresAt = &due
		}
	case kind == EventDisputeReturnCheckDue:
		if dispute.ReturnCheckDueAt != nil {
			due := *dispute.ReturnCheckDueAt
			ev.ExpiresAt = &due
		}
	case kind == EventDisputeStarted || kind == EventDisputeEvidenceDue:
		if dispute.EvidenceDeadline != nil {
			due := *dispute.EvidenceDeadline
			ev.ExpiresAt = &due
		}
		ev.Text = dispute.IssueType
	case dispute.SellerResponseDeadline != nil:
		due := *dispute.SellerResponseDeadline
		ev.ExpiresAt = &due
	}
	if extra != nil {
		extra(&ev)
	}
	s.orderService.events.emit(ev)
}

// SweepDisputes sends to a mediator every dispute whose seller let the
// 24-hour response window pass, sends unanswered offers to a mediator,
// refunds rulings' returns the seller didn't check in time, refunds returns
// whose seller gave no return address in time, and carries out
// rulings whose appeal window has passed (a refund that needs the item back
// starts its return instead), and alerts staff about cases left unassigned
// (sweepUnassigned). It reports whether anything changed.
func (s *DisputeService) SweepDisputes(ctx context.Context, now time.Time) bool {
	changed := s.sweepDeadlines(now)
	if s.RemindReturnChecks(now) > 0 {
		changed = true
	}
	if s.RemindReturnAddresses(now) > 0 {
		changed = true
	}
	// A seller who gave no return address in time: the buyer is refunded
	// without sending it back (settleDueRulings below moves the money).
	if s.ForfeitMissingReturnAddresses(now) {
		changed = true
	}
	if s.AcceptSilentReturnChecks(now) {
		changed = true
	}
	if s.settleDueRulings(ctx, now) {
		changed = true
	}
	// Last, so it sees where every case ended up in this sweep.
	if s.sweepUnassigned(ctx, now) {
		changed = true
	}
	return changed
}

// sweepDeadlines handles lapsed seller responses and offers.
func (s *DisputeService) sweepDeadlines(now time.Time) bool {
	s.Mu.Lock()
	defer s.Mu.Unlock()

	changed := s.expireOffersLocked(now)
	if s.closeLapsedRequestsLocked(now) {
		changed = true
	}
	for _, dispute := range s.DisputesByID {
		if dispute.DeletedAt != nil || dispute.Status != db.DisputeStatusSellerReview {
			continue
		}
		if dispute.SellerResponseDeadline == nil || now.Before(*dispute.SellerResponseDeadline) {
			continue
		}
		dispute.Status = db.DisputeStatusAdminMediation
		dispute.SellerResponseMissedAt = &now
		dispute.UpdatedAt = now
		s.appendTimelineLocked(dispute.ID, "system", "SELLER_NO_RESPONSE",
			"The seller didn't respond within 24 hours. The case went to a mediator, who decides with the evidence they have.")
		s.emitDisputeEventLocked(EventDisputeResponseMissed, dispute, partySeller)
		s.emitDisputeEventLocked(EventDisputeResponseMissed, dispute, partyBuyer)
		changed = true
	}
	return changed
}

// RunDisputeSweeper runs SweepDisputes every interval until ctx ends.
func (s *DisputeService) RunDisputeSweeper(ctx context.Context, interval time.Duration, onUpdate func(context.Context) error) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if s.SweepDisputes(ctx, time.Now()) && onUpdate != nil {
				if err := onUpdate(ctx); err != nil {
					log.Printf("[DISPUTE] save after sweep: %v", err)
				}
			}
		}
	}
}
