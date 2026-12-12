package services

import (
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// Returns after a ruling. A mediator's "refund the buyer" ruling needs the
// item back first, so nobody ends up with both the gadget and the money:
//
//  1. The ruling waits AppealWindow as any ruling does.
//  2. Once it is final (no appeal, or an appeal decision that refunds),
//     settleRuling starts the return instead of refunding: the seller has
//     ReturnAddressWindow (48 hours) to give the return address, then the
//     buyer has ReturnWindow (72 hours) to send it back with tracking
//     (dispute_return_address.go). No address in time: the buyer is
//     refunded without sending it back.
//  3. Once it's sent, the seller has until ReturnCheckDueAt to check it.
//     There is no delivery signal for returns, so that is the buyer's
//     tracking time plus ReturnTransitAllowance (72 hours to arrive) plus
//     ReturnCheckWindow (48 hours to check): 5 days in all. A seller who
//     records nothing by then is taken to have found it as sent.
//  4. Arrived as sent (or the seller stayed silent): the refund goes
//     through settleRuling with the ruling's fee choice. "Came back
//     different": the ruling's refund is set aside and a mediator decides
//     again, with the seller's check and photos.
//  5. The buyer sends nothing within 72 hours: the money goes to the seller.
//
// The money stays held throughout. No return is needed when the item never
// arrived ("not received"), or when the mediator ticked "no return needed"
// and said why; those refund as soon as the ruling is final. A split ruling
// (the buyer keeps the device), a return the seller accepted, and offers
// both sides agreed to work as before.

const (
	// ReturnTransitAllowance is how long a return is given to reach the
	// seller after the buyer sends it.
	ReturnTransitAllowance = 72 * time.Hour
	// ReturnCheckWindow is how long the seller then has to check it.
	ReturnCheckWindow = 48 * time.Hour
	// MinNoReturnReason and MaxNoReturnReason bound the mediator's reason
	// for a refund with no return.
	MinNoReturnReason = 5
	MaxNoReturnReason = 300
)

// ErrNoReturnReason: "no return needed" must say why.
var ErrNoReturnReason = fmt.Errorf("say why no return is needed, in %d to %d characters", MinNoReturnReason, MaxNoReturnReason)

// rulingNeedsReturnLocked reports whether the dispute's "refund the buyer"
// ruling must wait for the item to come back: there was something to send
// (not "not received"), the mediator didn't waive it, and it isn't already
// back with the seller (sent, checked or disputed). The caller holds s.Mu.
func rulingNeedsReturnLocked(d *db.Dispute) bool {
	if d.MediationOutcome == nil || *d.MediationOutcome != db.MediationOutcomeRefundBuyer {
		return false
	}
	if d.IssueType == IssueNotReceived || d.RulingNoReturnReason != "" || d.ParentDisputeID != nil {
		return false
	}
	return d.ReturnStage == "" || d.ReturnStage == db.ReturnStageAwaitingReturn
}

// rulingMoneyLine is the end of the timeline line for a new ruling: when
// the money moves, or when the return starts.
func rulingMoneyLine(d *db.Dispute, settles time.Time) string {
	if rulingNeedsReturnLocked(d) {
		return fmt.Sprintf("It becomes final at %s unless either side appeals. Then the seller gives the return address, the buyer has 72 hours to send the item back, and is refunded once it's back.", settles.Format(time.RFC3339))
	}
	return fmt.Sprintf("The money moves at %s unless either side appeals.", settles.Format(time.RFC3339))
}

// startRulingReturnLocked starts the return a final refund ruling needs and
// tells both sides. The money stays held. The caller holds s.Mu.
func (s *DisputeService) startRulingReturnLocked(d *db.Dispute, now time.Time) {
	d.Status = db.DisputeStatusAdminMediation
	d.RulingReturn = true
	d.ReturnStage = db.ReturnStageAwaitingReturn
	// The buyer's 72 hours start once the seller gives the return address
	// (dispute_return_address.go).
	startReturnAddressLocked(d, now)
	d.ReturnCarrier, d.ReturnTrackingNumber, d.ReturnShippedAt, d.ReturnPhotoKeys = "", "", nil, nil
	d.ReturnCheck, d.ReturnCheckDueAt, d.ReturnMissedAt = nil, nil, nil
	d.RulingSettleError = ""
	d.UpdatedAt = now
	s.appendTimelineLocked(d.ID, "system", "RETURN_REQUIRED",
		"The ruling is final. The seller has 48 hours to give the return address. Then the buyer has 72 hours to send the item back with tracking, and is refunded once the seller confirms it came back as sent. If the seller gives no address, the buyer is refunded without sending it back. The money stays held.")
	s.emitDisputeEventLocked(EventDisputeReturnRequired, d, partyBuyer)
	s.emitDisputeEventLocked(EventDisputeReturnRequired, d, partySeller)
}

// rulingReturnAcceptedLocked closes a ruling's return in the buyer's favour
// (the seller found it as sent, or stayed silent): the ruling's refund is now
// due, and settleRuling or the next sweep pays it. The caller holds s.Mu.
func rulingReturnAcceptedLocked(d *db.Dispute, now time.Time) {
	d.ReturnStage = db.ReturnStageAccepted
	d.Status = db.DisputeStatusResolved
	due := now
	d.RulingSettlesAt = &due
	d.RulingSettledAt = nil
	d.RulingSettleError = ""
	d.UpdatedAt = now
}

// rulingReturnRejectedLocked sets a ruling's refund aside when the seller
// says the item came back different: the case goes back to a mediator, who
// rules again with the seller's check. The caller holds s.Mu.
func (s *DisputeService) rulingReturnRejectedLocked(d *db.Dispute) {
	d.MediationOutcome = nil
	d.RulingSettlesAt = nil
	d.RulingSettledAt = nil
	d.RulingSettleError = ""
	s.appendTimelineLocked(d.ID, "system", "RULING_REOPENED",
		"The refund from the ruling is on hold: a mediator looks at the return and rules again. The money stays held.")
}

// AcceptSilentReturnChecks refunds the buyer on each ruling's return the
// seller didn't check by ReturnCheckDueAt: silence counts as "arrived as
// sent". It marks them due; settleDueRulings (run right after it by
// SweepDisputes) moves the money. It reports whether anything changed.
func (s *DisputeService) AcceptSilentReturnChecks(now time.Time) bool {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	changed := false
	for _, d := range s.DisputesByID {
		if d.DeletedAt != nil || !d.RulingReturn || d.Status != db.DisputeStatusAdminMediation ||
			d.ReturnStage != db.ReturnStageShipped || d.MediationOutcome == nil ||
			d.ReturnCheckDueAt == nil || now.Before(*d.ReturnCheckDueAt) {
			continue
		}
		rulingReturnAcceptedLocked(d, now)
		s.appendTimelineLocked(d.ID, "system", "RETURN_CHECK_MISSED",
			"The seller didn't record a check of the returned item within 48 hours of its expected arrival, so it counts as arrived as sent. Refunding the buyer as the mediator ruled.")
		changed = true
	}
	return changed
}

// expireRulingReturnLocked ends a ruling's return the buyer never sent: the
// money goes to the seller. settleRuling moves it (and the sweep retries a
// failure). It reports whether d was one. The caller holds s.Mu.
func (s *DisputeService) expireRulingReturnLocked(d *db.Dispute, now time.Time) bool {
	if !d.RulingReturn || d.Status != db.DisputeStatusAdminMediation || d.MediationOutcome == nil ||
		d.ReturnStage != db.ReturnStageAwaitingReturn || d.ReturnTrackingNumber != "" ||
		d.ReturnDeadline == nil || !now.After(*d.ReturnDeadline) {
		return false
	}
	outcome := db.MediationOutcomeReleaseToSeller
	d.MediationOutcome = &outcome
	d.RulingRefundFee = false
	d.Status = db.DisputeStatusResolved
	due := now
	d.RulingSettlesAt = &due
	d.RulingSettledAt = nil
	d.RulingSettleError = ""
	missed := now
	d.ReturnMissedAt = &missed
	d.UpdatedAt = now
	s.appendTimelineLocked(d.ID, "system", "RETURN_MISSED",
		"The buyer didn't send the item back within 72 hours of getting the return address, so the final ruling's refund lapsed and the money goes to the seller.")
	return true
}

// settleRulingReturnStart is called by settleRuling with s.Mu held: when the
// final ruling needs the item back, it starts the return instead of moving
// money and reports true.
func (s *DisputeService) settleRulingReturnStart(d *db.Dispute, now time.Time) bool {
	if !rulingNeedsReturnLocked(d) {
		return false
	}
	s.startRulingReturnLocked(d, now)
	return true
}

// ReturnCheckReminderLead is how long before a ruling's return check is due
// the seller is reminded.
const ReturnCheckReminderLead = 24 * time.Hour

// RemindReturnChecks reminds the seller of each ruling's return still
// waiting for their check that is due within ReturnCheckReminderLead:
// confirm it, or say it hasn't arrived or isn't as sent, or the buyer is
// refunded. Once per dispute: the marker is set under the lock before the
// event goes out, and saved with the dispute. It returns how many were sent.
func (s *DisputeService) RemindReturnChecks(now time.Time) int {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	sent := 0
	for _, d := range s.DisputesByID {
		if d.DeletedAt != nil || !d.RulingReturn || d.Status != db.DisputeStatusAdminMediation ||
			d.ReturnStage != db.ReturnStageShipped || d.ReturnCheckDueAt == nil || d.ReturnCheckReminderSentAt != nil {
			continue
		}
		if !now.Before(*d.ReturnCheckDueAt) || d.ReturnCheckDueAt.Sub(now) > ReturnCheckReminderLead {
			continue
		}
		reminded := now
		d.ReturnCheckReminderSentAt = &reminded
		s.emitDisputeEventLocked(EventDisputeReturnCheckDue, d, partySeller)
		sent++
	}
	return sent
}

// returnNotArrived is the seller saying a ruling's return never reached
// them. A buyer could add tracking for a parcel they never sent, so the
// silence clock stops and a mediator rules again; the money stays held.
func (s *DisputeService) returnNotArrived(disputeID, sellerID uuid.UUID, in ReturnCheckInput) (*db.Dispute, error) {
	notes := strings.TrimSpace(in.Notes)
	photos, err := checkProofPhotos(in.PhotoKeys, sellerID, 0, "the return")
	if err != nil {
		return nil, err
	}
	if _, err := s.requireParty(disputeID, sellerID, partySeller); err != nil {
		return nil, err
	}

	s.Mu.Lock()
	defer s.Mu.Unlock()
	d, ok := s.DisputesByID[disputeID]
	if !ok {
		return nil, ErrDisputeNotFound
	}
	if isClosed(d) || d.ReturnStage != db.ReturnStageShipped {
		return nil, errors.New("there's no returned item waiting for your check on this dispute")
	}
	if !d.RulingReturn {
		return nil, errors.New("if the return hasn't arrived, say so in your check notes; a mediator will look at it")
	}
	now := time.Now()
	d.ReturnCheck = &db.ReturnCheck{CheckedAt: now, NotArrived: true, Notes: notes, PhotoKeys: photos}
	d.ReturnStage = db.ReturnStageRejected
	d.Status = db.DisputeStatusAdminMediation
	d.ReturnCheckDueAt = nil // the silence clock stops
	d.UpdatedAt = now
	line := "Seller says the return hasn't arrived. Refund held for a mediator."
	if notes != "" {
		line = "Seller says the return hasn't arrived: " + notes + ". Refund held for a mediator."
	}
	s.appendTimelineLocked(d.ID, "seller", "RETURN_NOT_ARRIVED", line)
	s.rulingReturnRejectedLocked(d)
	return copyDisputeLocked(d), nil
}
