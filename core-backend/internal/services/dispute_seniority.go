package services

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// Senior mediators. Ordinary mediators decide the everyday cases. A senior
// mediator (or an admin) takes over when a case is too big or too risky:
//
//   - Above a mediator's ruling limit (the item price; DefaultRulingLimit
//     unless an admin sets another), the mediator's ruling is only a
//     proposal until a senior approves it or sends it back.
//   - A mediator can escalate any case or appeal to a senior, with a reason.
//   - Some cases are flagged for a senior automatically: a possibly fake or
//     stolen device, a returned device whose IMEI doesn't match, a buyer or
//     seller with several disputes lately, and a case left undecided too
//     long. An ordinary mediator can't rule on a flagged case.
//   - Appeals: a mediator's own small ruling is appealed to another
//     mediator. A ruling a senior made or approved, or a flagged case, is
//     appealed to a different senior (or an admin).

const (
	// RepeatPartyDisputes disputes within RepeatPartyWindow make a buyer or
	// seller a repeat party.
	RepeatPartyDisputes = 3
	RepeatPartyWindow   = 90 * 24 * time.Hour
	// CaseDecisionWindow is how long after it opened a case waiting on staff
	// counts as overdue.
	CaseDecisionWindow = 7 * 24 * time.Hour
	// MaxEscalationNote bounds the note with an escalation or a sent-back
	// ruling.
	MaxEscalationNote = 1000
)

// Why a case needs a senior mediator.
const (
	FlagEscalated    = "escalated"
	FlagCounterfeit  = "counterfeit"
	FlagIMEIMismatch = "imei_mismatch"
	FlagRepeatParty  = "repeat_party"
	FlagOverdue      = "overdue"
)

// Escalation reasons.
const (
	EscalateComplex = "complex"
	EscalateFraud   = "fraud"
	EscalateLegal   = "legal"
	EscalateOther   = "other"
)

var (
	ErrNeedsSenior            = errors.New("this needs a senior mediator: the case was escalated or flagged, or it's above your ruling limit")
	ErrRulingAwaitingApproval = errors.New("a ruling on this case is waiting for a senior mediator's approval")
	ErrNoProposedRuling       = errors.New("there's no ruling waiting for approval on this case")
	ErrAlreadyEscalated       = errors.New("this case has already been escalated")
)

// EscalateInput is a mediator handing a case to a senior mediator.
type EscalateInput struct {
	Reason string `json:"reason"`
	Note   string `json:"note"`
}

// RulingReviewInput is a senior mediator approving a proposed ruling, or
// sending it back to the mediator with a note.
type RulingReviewInput struct {
	Approve bool   `json:"approve"`
	Note    string `json:"note"`
}

// isSeniorRole reports whether a role can take senior work.
func isSeniorRole(role db.UserRole) bool {
	return role == db.RoleAdmin || role == db.RoleSeniorMediator
}

func staffStateLocked(d *db.Dispute) *db.DisputeStaffState {
	if d.Staff == nil {
		d.Staff = &db.DisputeStaffState{}
	}
	return d.Staff
}

func copyStaff(st *db.DisputeStaffState) *db.DisputeStaffState {
	if st == nil {
		return nil
	}
	out := *st
	if st.ProposedRuling != nil {
		p := *st.ProposedRuling
		out.ProposedRuling = &p
	}
	return &out
}

// copyDisputeLocked is a copy safe to hand out. The caller holds s.Mu.
func copyDisputeLocked(d *db.Dispute) *db.Dispute {
	out := *d
	out.Offer = copyOffer(d.Offer)
	out.Staff = copyStaff(d.Staff)
	out.EvidenceRequests = append([]db.EvidenceRequest(nil), d.EvidenceRequests...)
	return &out
}

// SeniorFlags lists why a case needs a senior mediator, if anything.
func (s *DisputeService) SeniorFlags(ctx context.Context, disputeID uuid.UUID, now time.Time) []string {
	s.Mu.RLock()
	d, ok := s.DisputesByID[disputeID]
	if !ok {
		s.Mu.RUnlock()
		return nil
	}
	flags := flagsLocked(d, s.AppealsByDsp[d.ID], now)
	orderID := d.OrderID
	var recent []uuid.UUID
	for _, other := range s.DisputesByID {
		if other.ID != d.ID && other.DeletedAt == nil && other.ParentDisputeID == nil && now.Sub(other.CreatedAt) <= RepeatPartyWindow {
			recent = append(recent, other.OrderID)
		}
	}
	s.Mu.RUnlock()
	if s.repeatParty(ctx, orderID, recent) {
		flags = append(flags, FlagRepeatParty)
	}
	return flags
}

// flagsLocked is every flag that the case alone decides. The caller holds
// s.Mu.
func flagsLocked(d *db.Dispute, appeal *db.Appeal, now time.Time) []string {
	var flags []string
	if d.Staff != nil && d.Staff.EscalatedAt != nil {
		flags = append(flags, FlagEscalated)
	}
	if d.IssueType == "counterfeit" {
		flags = append(flags, FlagCounterfeit)
	}
	if d.ReturnCheck != nil && !d.ReturnCheck.NotArrived && !d.ReturnCheck.IMEIMatches {
		flags = append(flags, FlagIMEIMismatch)
	}
	if overdueLocked(d, appeal, now) {
		flags = append(flags, FlagOverdue)
	}
	return flags
}

// overdueLocked reports whether a case waiting on staff has waited too long:
// an appeal past its decide-by time, or a case still undecided
// CaseDecisionWindow after it opened.
func overdueLocked(d *db.Dispute, appeal *db.Appeal, now time.Time) bool {
	switch d.Status {
	case db.DisputeStatusAppealed:
		return appeal != nil && appeal.DecideBy != nil && now.After(*appeal.DecideBy)
	case db.DisputeStatusAdminMediation:
		if d.Offer != nil && d.Offer.Status == db.OfferPending {
			return false
		}
		if d.ReturnStage == db.ReturnStageAwaitingReturn || d.ReturnStage == db.ReturnStageShipped {
			return false
		}
		return now.Sub(decisionClockStart(d)) > CaseDecisionWindow
	}
	return false
}

// RulingDueAt is when a case waiting on a mediator's decision becomes
// overdue: CaseDecisionWindow after it opened. Nil when the case isn't
// waiting on that decision (another stage, a pending offer, or a return in
// progress), matching overdueLocked.
func RulingDueAt(d *db.Dispute) *time.Time {
	if d == nil || d.Status != db.DisputeStatusAdminMediation {
		return nil
	}
	if d.Offer != nil && d.Offer.Status == db.OfferPending {
		return nil
	}
	if d.ReturnStage == db.ReturnStageAwaitingReturn || d.ReturnStage == db.ReturnStageShipped {
		return nil
	}
	due := decisionClockStart(d).Add(CaseDecisionWindow)
	return &due
}

// decisionClockStart is when a case's wait for a mediator's decision began:
// when it opened, or, for a ruling's return the seller says came back
// different, when the seller checked it (the case was ruled on and waited
// on the buyer and seller until then).
func decisionClockStart(d *db.Dispute) time.Time {
	if d.RulingReturn && d.ReturnStage == db.ReturnStageRejected && d.ReturnCheck != nil && d.ReturnCheck.CheckedAt.After(d.CreatedAt) {
		return d.ReturnCheck.CheckedAt
	}
	return d.CreatedAt
}

// repeatParty reports whether the order's buyer or seller is in at least
// RepeatPartyDisputes disputes, counting this one; recent is the orders of
// the other recent disputes.
func (s *DisputeService) repeatParty(ctx context.Context, orderID uuid.UUID, recent []uuid.UUID) bool {
	if s.orderService == nil || len(recent) < RepeatPartyDisputes-1 {
		return false
	}
	order, err := s.orderService.GetOrderByID(ctx, orderID, uuid.Nil)
	if err != nil || order == nil {
		return false
	}
	var seller uuid.UUID
	if order.Listing != nil {
		seller = order.Listing.SellerID
	}
	buyerCount, sellerCount := 1, 1
	seen := map[uuid.UUID]bool{orderID: true}
	for _, id := range recent {
		if seen[id] {
			continue
		}
		seen[id] = true
		other, err := s.orderService.GetOrderByID(ctx, id, uuid.Nil)
		if err != nil || other == nil {
			continue
		}
		if other.BuyerID == order.BuyerID {
			buyerCount++
		}
		if seller != uuid.Nil && other.Listing != nil && other.Listing.SellerID == seller {
			sellerCount++
		}
	}
	return buyerCount >= RepeatPartyDisputes || sellerCount >= RepeatPartyDisputes
}

// rulingLimitFor is a staff member's ruling limit: 0 (none) for senior
// mediators and admins.
func (s *DisputeService) rulingLimitFor(ctx context.Context, staffID uuid.UUID, role db.UserRole) float64 {
	if role != db.RoleMediator {
		return 0
	}
	if s.authService != nil {
		if u, err := s.authService.GetUserByID(ctx, staffID); err == nil {
			return RulingLimitOf(u)
		}
	}
	return DefaultRulingLimit
}

// overLimit reports whether a case's item price is above a ruling limit
// (0: no limit).
func (s *DisputeService) overLimit(disputeID uuid.UUID, limit float64) bool {
	if limit <= 0 {
		return false
	}
	s.Mu.RLock()
	d, ok := s.DisputesByID[disputeID]
	var orderID uuid.UUID
	if ok {
		orderID = d.OrderID
	}
	s.Mu.RUnlock()
	return ok && s.itemPrice(orderID) > limit
}

// appealNeedsSeniorLocked reports whether an appeal goes to a senior: the
// ruling was made or approved by a senior (or an admin), or the case was
// escalated. The caller holds s.Mu.
func appealNeedsSeniorLocked(d *db.Dispute) bool {
	st := d.Staff
	return st != nil && (st.RulingApprovedBy != nil || isSeniorRole(st.RulingByRole) || st.EscalatedAt != nil)
}

// AppealNeedsSenior reports whether the case's appeal goes to a senior.
func (s *DisputeService) AppealNeedsSenior(ctx context.Context, disputeID uuid.UUID) bool {
	if len(s.SeniorFlags(ctx, disputeID, time.Now())) > 0 {
		return true
	}
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	d, ok := s.DisputesByID[disputeID]
	return ok && appealNeedsSeniorLocked(d)
}

// Escalate hands a case (or its appeal) to a senior mediator. An ordinary
// mediator gives the case up, so it goes back to the queue for a senior.
func (s *DisputeService) Escalate(ctx context.Context, disputeID, staffID uuid.UUID, role db.UserRole, in EscalateInput) (*db.Dispute, error) {
	reason := strings.ToLower(strings.TrimSpace(in.Reason))
	switch reason {
	case EscalateComplex, EscalateFraud, EscalateLegal, EscalateOther:
	default:
		return nil, errors.New("reason must be complex, fraud, legal or other")
	}
	note := strings.TrimSpace(in.Note)
	if len([]rune(note)) > MaxEscalationNote {
		return nil, fmt.Errorf("keep the note under %d characters", MaxEscalationNote)
	}
	if reason == EscalateOther && note == "" {
		return nil, errors.New("say why the case needs a senior mediator")
	}
	if !db.IsMediatorRole(role) && role != db.RoleAdmin {
		return nil, ErrDisputeForbidden
	}

	s.Mu.RLock()
	first, found := s.DisputesByID[disputeID]
	var orderID uuid.UUID
	if found {
		orderID = first.OrderID
	}
	s.Mu.RUnlock()
	if found && s.isOrderParty(ctx, orderID, staffID) {
		return nil, ErrOwnDispute
	}

	s.Mu.Lock()
	defer s.Mu.Unlock()
	d, ok := s.DisputesByID[disputeID]
	if !ok {
		return nil, ErrDisputeNotFound
	}
	if !canHandleLocked(d, staffID, role) {
		return nil, ErrDisputeForbidden
	}
	if d.Status == db.DisputeStatusResolved {
		return nil, errors.New("this case has already been decided")
	}
	st := staffStateLocked(d)
	if st.EscalatedAt != nil {
		return nil, ErrAlreadyEscalated
	}
	now := time.Now()
	st.EscalatedAt, st.EscalatedBy, st.EscalationReason, st.EscalationNote = &now, &staffID, reason, note
	if role == db.RoleMediator {
		d.AssignedAdminID = nil
	}
	d.UpdatedAt = now
	desc := "Escalated to a senior mediator (" + escalationLabel(reason) + ")"
	if note != "" {
		desc += ": " + note
	}
	s.appendTimelineLocked(d.ID, "admin", "CASE_ESCALATED", desc)
	s.syncUnassignedClockLocked(d, now)
	return copyDisputeLocked(d), nil
}

func escalationLabel(reason string) string {
	switch reason {
	case EscalateComplex:
		return "too complex"
	case EscalateFraud:
		return "suspected fraud"
	case EscalateLegal:
		return "police or lawyer involved"
	}
	return "other"
}

// ReviewRuling is a senior mediator (or admin) approving a mediator's
// proposed ruling, which then works like any ruling (24 hours to appeal),
// or sending it back with a note so the mediator rules again.
func (s *DisputeService) ReviewRuling(ctx context.Context, disputeID, staffID uuid.UUID, role db.UserRole, in RulingReviewInput) (*db.Dispute, error) {
	if !isSeniorRole(role) {
		return nil, ErrDisputeForbidden
	}
	note := strings.TrimSpace(in.Note)
	if len([]rune(note)) > MaxEscalationNote {
		return nil, fmt.Errorf("keep the note under %d characters", MaxEscalationNote)
	}
	if !in.Approve && note == "" {
		return nil, errors.New("say what should change; the mediator sees your note")
	}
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
	if s.isOrderParty(ctx, orderID, staffID) {
		return nil, ErrDisputeForbidden
	}

	s.Mu.Lock()
	defer s.Mu.Unlock()
	d, ok := s.DisputesByID[disputeID]
	if !ok {
		return nil, ErrDisputeNotFound
	}
	if !canHandleLocked(d, staffID, role) {
		return nil, ErrDisputeForbidden
	}
	st := d.Staff
	if st == nil || st.ProposedRuling == nil || d.MediationOutcome != nil {
		return nil, ErrNoProposedRuling
	}
	p := *st.ProposedRuling
	if p.By == staffID {
		return nil, ErrDisputeForbidden
	}
	now := time.Now()
	st.ProposedRuling = nil
	if !in.Approve {
		st.SentBackNote, st.SentBackAt, st.SentBackBy = note, &now, &staffID
		d.UpdatedAt = now
		s.appendTimelineLocked(d.ID, "admin", "RULING_SENT_BACK", "A senior mediator sent the proposed ruling back: "+note)
		return copyDisputeLocked(d), nil
	}

	ruling := DisputeVerdictInput{Outcome: p.Outcome, RefundAmount: p.RefundAmount, RefundFee: p.RefundFee, Notes: p.Notes,
		NoReturn: p.NoReturnReason != "", NoReturnReason: p.NoReturnReason,
		WaiveCourierCost: p.CourierWaiveReason != "", CourierWaiveReason: p.CourierWaiveReason}
	s.withdrawOfferLocked(d, now)
	s.recordRulingLocked(d, p.By, ruling, now)
	st.RulingApprovedBy, st.RulingApprovedAt, st.RulingByRole = &staffID, &now, db.RoleMediator
	st.SentBackNote, st.SentBackAt, st.SentBackBy = "", nil, nil
	settles := now.Add(AppealWindow)
	d.RulingSettlesAt = &settles
	approval := "A senior mediator approved the ruling"
	if note != "" {
		approval += ": " + note
	}
	s.appendTimelineLocked(d.ID, "admin", "RULING_APPROVED", approval)
	s.appendTimelineLocked(d.ID, "admin", "VERDICT_ISSUED",
		fmt.Sprintf("Ruling: %s. Notes: %s. %s", rulingText(ruling), ruling.Notes, rulingMoneyLine(d, settles)))
	s.emitRulingEventLocked(EventDisputeRuled, d, partyBuyer, "")
	s.emitRulingEventLocked(EventDisputeRuled, d, partySeller, "")
	return copyDisputeLocked(d), nil
}
