package services

import (
	"context"
	"fmt"
	"log"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// The buyer's deadlines on a dispute, run by the escrow worker: the 24-hour
// evidence window and the 72-hour window to send a return. Every read and
// change of dispute state happens here, under s.Mu, so the worker never
// touches the service's maps itself.

// evidenceCopyLocked returns a copy of a dispute's evidence, so callers can
// read it after the lock is released while ApplyVideoResult or
// SubmitEvidence change the stored list. Callers hold s.Mu.
func (s *DisputeService) evidenceCopyLocked(disputeID uuid.UUID) []db.DisputeEvidence {
	items := s.EvidenceByDsp[disputeID]
	if items == nil {
		return nil
	}
	return append([]db.DisputeEvidence(nil), items...)
}

// EvidenceCount is how many evidence items a dispute has.
func (s *DisputeService) EvidenceCount(disputeID uuid.UUID) int {
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	return len(s.EvidenceByDsp[disputeID])
}

// EvidenceReminderLead is how long before the evidence deadline a buyer with
// no evidence yet is reminded.
const EvidenceReminderLead = 4 * time.Hour

// RemindEvidenceDue reminds the buyer of each dispute that is still
// collecting evidence, has none, isn't "not received" (which needs none) and
// whose deadline is less than EvidenceReminderLead away. Each dispute is
// reminded at most once: the marker is set under the lock before the event
// goes out, and it is saved with the dispute. It returns how many were sent.
func (s *DisputeService) RemindEvidenceDue(now time.Time) int {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	sent := 0
	for _, d := range s.DisputesByID {
		if d.DeletedAt != nil || !collectingEvidence(d) || d.EvidenceDeadline == nil || d.EvidenceReminderSentAt != nil {
			continue
		}
		if !now.Before(*d.EvidenceDeadline) || d.EvidenceDeadline.Sub(now) > EvidenceReminderLead {
			continue
		}
		if s.canFinalizeLocked(d) {
			continue
		}
		reminded := now
		d.EvidenceReminderSentAt = &reminded
		s.emitDisputeEventLocked(EventDisputeEvidenceDue, d, partyBuyer)
		sent++
	}
	return sent
}

// EvidenceDeadlineResult says what ExpireEvidenceWindows did.
type EvidenceDeadlineResult struct {
	// Finalized disputes had evidence (or need none) and went to the seller.
	Finalized int
	// Dismissed disputes had no evidence; the money went to the seller.
	Dismissed int
}

// dismissal is a dispute closed for a missed deadline, kept so it can be put
// back if releasing the money fails. The timeline line is only written once
// the money has moved.
type dismissal struct {
	dispute       *db.Dispute
	prevStatus    db.DisputeStatus
	prevNotes     string
	prevUpdatedAt time.Time
}

// ExpireEvidenceWindows handles disputes whose 24-hour evidence window has
// passed. When the buyer added evidence but never pressed submit (or the
// issue needs none), the case goes to the seller exactly as a manual submit
// would: the seller's 24-hour window starts and the seller is told. With no
// evidence at all, the dispute is dismissed and the money released to the
// seller; if that release fails, the dismissal is undone so a later run
// tries again.
func (s *DisputeService) ExpireEvidenceWindows(ctx context.Context, now time.Time) EvidenceDeadlineResult {
	var result EvidenceDeadlineResult
	var dismissed []dismissal

	s.Mu.Lock()
	for _, d := range s.DisputesByID {
		if d.DeletedAt != nil || !collectingEvidence(d) || d.EvidenceDeadline == nil || !now.After(*d.EvidenceDeadline) {
			continue
		}
		if s.canFinalizeLocked(d) {
			s.finalizeEvidenceLocked(d, now, "system", "EVIDENCE_WINDOW_ENDED",
				"The 24-hour evidence window ended. The buyer's evidence was sent to the seller, who has 24 hours to respond.")
			result.Finalized++
			continue
		}
		dismissed = append(dismissed, dismissal{dispute: d, prevStatus: d.Status, prevNotes: d.MediatorNotes, prevUpdatedAt: d.UpdatedAt})
		d.Status = db.DisputeStatusResolved
		outcome := db.MediationOutcomeReleaseToSeller
		d.MediationOutcome = &outcome
		d.MediatorNotes = "Dispute dismissed automatically: Buyer failed to upload required proof within the 24-hour window."
		d.UpdatedAt = now
	}
	s.Mu.Unlock()

	for _, item := range dismissed {
		d := item.dispute
		log.Printf("[CRON-DISPUTE] Buyer failed to upload evidence within 24h for Dispute %s. Dismissing dispute.", d.ID)
		if _, err := s.escrowService.ReleaseFundsToSeller(ctx, d.OrderID, true, "Buyer failed to submit dispute evidence within 24h deadline"); err != nil {
			log.Printf("[CRON-ERROR] Release after missed evidence failed for Dispute %s: %v", d.ID, err)
			s.Mu.Lock()
			d.Status = item.prevStatus
			d.MediationOutcome = nil
			d.MediatorNotes = item.prevNotes
			d.UpdatedAt = item.prevUpdatedAt
			s.noteReleaseFailedLocked(d.ID, fmt.Sprintf("Releasing the money failed, so the dispute stays open: %v", err))
			s.Mu.Unlock()
			continue
		}
		s.Mu.Lock()
		s.appendTimelineLocked(d.ID, "system", "EVIDENCE_MISSED",
			"The buyer added no evidence within 24 hours. The dispute was closed and the money released to the seller.")
		s.Mu.Unlock()
		result.Dismissed++
	}
	return result
}

// ExpireReturnWindows closes disputes where the buyer gave no tracking
// number within the 72-hour return window, whether the seller accepted the
// return or a final ruling asked for the item back: the money goes to the
// seller. A "not received" dispute is never closed this way. It returns how
// many were closed.
func (s *DisputeService) ExpireReturnWindows(ctx context.Context, now time.Time) int {
	var closed []dismissal
	var lapsed []uuid.UUID

	s.Mu.Lock()
	for _, d := range s.DisputesByID {
		if d.DeletedAt != nil {
			continue
		}
		// A ruling's return: the ruling's refund lapses and the money goes
		// to the seller through settleRuling (retried by the sweep).
		if s.expireRulingReturnLocked(d, now) {
			lapsed = append(lapsed, d.ID)
			continue
		}
		if d.Status != db.DisputeStatusAdminMediation || d.MediationOutcome != nil {
			continue
		}
		// Nothing arrived, so there was nothing to send back: a missing
		// return tracking number can never pay the seller. A mediator decides.
		if d.IssueType == IssueNotReceived {
			continue
		}
		if d.ReturnDeadline == nil || !now.After(*d.ReturnDeadline) || d.ReturnTrackingNumber != "" {
			continue
		}
		closed = append(closed, dismissal{dispute: d, prevStatus: d.Status, prevNotes: d.MediatorNotes, prevUpdatedAt: d.UpdatedAt})
		d.Status = db.DisputeStatusResolved
		outcome := db.MediationOutcomeReleaseToSeller
		d.MediationOutcome = &outcome
		d.MediatorNotes = "Dispute closed in seller's favor: Buyer did not provide return tracking within the 72-hour shipping deadline."
		d.UpdatedAt = now
	}
	s.Mu.Unlock()

	count := 0
	for _, id := range lapsed {
		log.Printf("[CRON-DISPUTE] Buyer didn't send the return a ruling asked for within 72h on Dispute %s. Releasing funds to seller.", id)
		s.settleRuling(ctx, id)
		count++
	}
	for _, item := range closed {
		d := item.dispute
		log.Printf("[CRON-DISPUTE] Buyer failed to ship return within 72h for Dispute %s. Auto-releasing funds to seller.", d.ID)
		if _, err := s.escrowService.ReleaseFundsToSeller(ctx, d.OrderID, true, "Buyer exceeded 72-hour return shipping window without tracking"); err != nil {
			log.Printf("[CRON-ERROR] Release after missed return failed for Dispute %s: %v", d.ID, err)
			s.Mu.Lock()
			d.Status = item.prevStatus
			d.MediationOutcome = nil
			d.MediatorNotes = item.prevNotes
			d.UpdatedAt = item.prevUpdatedAt
			s.noteReleaseFailedLocked(d.ID, fmt.Sprintf("Releasing the money failed, so the dispute stays with a mediator: %v", err))
			s.Mu.Unlock()
			continue
		}
		s.Mu.Lock()
		s.appendTimelineLocked(d.ID, "system", "RETURN_MISSED",
			"The buyer didn't send the item back within 72 hours. The dispute was closed and the money released to the seller.")
		s.Mu.Unlock()
		count++
	}
	return count
}

// noteReleaseFailedLocked records a failed automatic release on the
// timeline, once: the worker retries every run, and the timeline shouldn't
// fill with the same line. Callers hold s.Mu.
func (s *DisputeService) noteReleaseFailedLocked(disputeID uuid.UUID, desc string) {
	items := s.Timelines[disputeID]
	if n := len(items); n > 0 && items[n-1].Action == "RELEASE_FAILED" {
		return
	}
	s.appendTimelineLocked(disputeID, "system", "RELEASE_FAILED", desc)
}
