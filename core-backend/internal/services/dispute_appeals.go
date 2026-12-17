package services

import (
	"context"
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// Rulings and appeals. A mediator's ruling doesn't move money straight away:
// it waits AppealWindow. In that time either side may appeal once, with a
// reason and new photos, which keeps the money held while a staff member who
// didn't make the ruling decides (the ruling admin only if no other admin or
// senior mediator exists): uphold it, or replace it with a new ruling. That decision is final and the money moves at once. With no
// appeal, SweepDisputes settles the ruling when the window ends.
//
// Settlements both sides agreed to (D5 offers) and refunds after a checked
// return aren't rulings, so they can't be appealed.

const (
	// AppealWindow is how long a ruling waits for an appeal before money moves.
	AppealWindow = 24 * time.Hour
	// AppealDecisionWindow is how soon staff aim to decide an appeal.
	AppealDecisionWindow = 48 * time.Hour
	// MinAppealReason and MaxAppealReason bound the appellant's reason.
	MinAppealReason = 20
	MaxAppealReason = 2000
)

var (
	ErrAppealClosed   = errors.New("this decision can't be appealed: the 24 hours to appeal have passed, or it wasn't a mediator's ruling")
	ErrAppealExists   = errors.New("this case has already been appealed; each case can be appealed once")
	ErrAppealDecided  = errors.New("this appeal has already been decided")
	ErrAppealNotFound = errors.New("appeal not found")
	// ErrAppealOwnRuling: nobody decides the appeal of a ruling they made or
	// approved, unless they're an admin and no one else could.
	ErrAppealOwnRuling = errors.New("Someone who didn't make the ruling has to decide this appeal.")
)

// AppealInput is a buyer or seller appealing a ruling: why, and up to
// MaxProofPhotos new photos uploaded with the proof upload.
type AppealInput struct {
	Reason    string   `json:"reason"`
	PhotoKeys []string `json:"photoKeys,omitempty"`
}

// AppealDecisionInput is staff deciding an appeal. Uphold keeps the ruling;
// otherwise Ruling replaces it.
type AppealDecisionInput struct {
	Uphold bool                 `json:"uphold"`
	Notes  string               `json:"notes"`
	Ruling *DisputeVerdictInput `json:"ruling,omitempty"`
}

// checkRuling validates and normalizes a ruling before anything changes.
func (s *DisputeService) checkRuling(ctx context.Context, disputeID uuid.UUID, in *DisputeVerdictInput) error {
	in.Notes = strings.TrimSpace(in.Notes)
	in.NoReturnReason = strings.TrimSpace(in.NoReturnReason)
	if in.Outcome != db.MediationOutcomeRefundBuyer || !in.NoReturn {
		in.NoReturn, in.NoReturnReason = false, ""
	}
	if err := checkCourierWaive(in); err != nil {
		return err
	}
	switch in.Outcome {
	case db.MediationOutcomeRefundBuyer:
		in.RefundAmount = 0
		if n := len([]rune(in.NoReturnReason)); in.NoReturn && (n < MinNoReturnReason || n > MaxNoReturnReason) {
			return ErrNoReturnReason
		}
	case db.MediationOutcomeReleaseToSeller:
		in.RefundAmount, in.RefundFee = 0, false
	case db.MediationOutcomeSplit:
		in.RefundFee = false
		in.RefundAmount = db.RoundToKobo(in.RefundAmount)
		if math.IsNaN(in.RefundAmount) || in.RefundAmount <= 0 {
			return ErrPartialRefundAmount
		}
		s.Mu.RLock()
		d, ok := s.DisputesByID[disputeID]
		var orderID uuid.UUID
		if ok {
			orderID = d.OrderID
		}
		s.Mu.RUnlock()
		if price := s.itemPrice(orderID); ok && price > 0 && in.RefundAmount >= price {
			return ErrPartialRefundAmount
		}
	default:
		return errors.New("outcome must be refund_buyer, release_to_seller, or split")
	}
	return nil
}

// recordRulingLocked writes a ruling onto the dispute (not yet settled).
// The caller holds s.Mu.
func (s *DisputeService) recordRulingLocked(d *db.Dispute, actorID uuid.UUID, in DisputeVerdictInput, now time.Time) {
	defer s.stampCourierChargeLocked(d)
	outcome := in.Outcome
	d.Status = db.DisputeStatusResolved
	d.MediationOutcome = &outcome
	d.VerdictIssuedBy = &actorID
	d.MediatorNotes = in.Notes
	d.RulingRefundAmount = in.RefundAmount
	d.RulingRefundFee = in.RefundFee
	d.RulingNoReturnReason = in.NoReturnReason
	d.RulingCourierWaived = in.WaiveCourierCost
	d.RulingCourierWaiveReason = in.CourierWaiveReason
	d.RulingSettledAt = nil
	d.RulingSettleError = ""
	d.UpdatedAt = now
}

// rulingText is the ruling in a sentence for the case history.
func rulingText(in DisputeVerdictInput) string {
	switch in.Outcome {
	case db.MediationOutcomeRefundBuyer:
		text := "full refund to the buyer"
		if in.RefundFee {
			text += ", with our fee"
		}
		if in.NoReturnReason != "" {
			text += ", no return needed (" + in.NoReturnReason + ")"
		}
		return text
	case db.MediationOutcomeReleaseToSeller:
		return "release to the seller"
	case db.MediationOutcomeSplit:
		return fmt.Sprintf("partial refund of %.2f to the buyer, who keeps the device", in.RefundAmount)
	}
	return string(in.Outcome)
}

// appealableLocked reports whether the dispute's ruling can still be
// appealed at now. The caller holds s.Mu.
func appealableLocked(d *db.Dispute, now time.Time) bool {
	return d.Status == db.DisputeStatusResolved && d.MediationOutcome != nil &&
		*d.MediationOutcome != db.MediationOutcomePartialRefund &&
		d.RulingSettlesAt != nil && d.RulingSettledAt == nil && now.Before(*d.RulingSettlesAt)
}

// SubmitAppeal is the buyer or seller appealing a ruling within AppealWindow.
// The money stays held until staff decide.
func (s *DisputeService) SubmitAppeal(ctx context.Context, disputeID, appellantID uuid.UUID, in AppealInput) (*db.Appeal, error) {
	party, err := s.requireParty(disputeID, appellantID, "")
	if err != nil {
		return nil, err
	}
	reason := strings.TrimSpace(in.Reason)
	if n := len([]rune(reason)); n < MinAppealReason || n > MaxAppealReason {
		return nil, fmt.Errorf("explain your appeal in %d to %d characters", MinAppealReason, MaxAppealReason)
	}
	photos, err := checkProofPhotos(in.PhotoKeys, appellantID, 0, "")
	if err != nil {
		return nil, err
	}

	s.Mu.Lock()
	defer s.Mu.Unlock()
	dispute, ok := s.DisputesByID[disputeID]
	if !ok {
		return nil, ErrDisputeNotFound
	}
	if _, exists := s.AppealsByDsp[dispute.ID]; exists {
		return nil, ErrAppealExists
	}
	now := time.Now()
	if !appealableLocked(dispute, now) {
		return nil, ErrAppealClosed
	}
	decideBy := now.Add(AppealDecisionWindow)
	appeal := &db.Appeal{
		ID: uuid.New(), DisputeID: dispute.ID, AppellantID: appellantID, Reason: reason,
		Status: db.AppealStatusPending, Party: party, PhotoKeys: photos, DecideBy: &decideBy,
		CreatedAt: now, UpdatedAt: now,
	}
	s.AppealsByDsp[dispute.ID] = appeal
	dispute.Status = db.DisputeStatusAppealed
	dispute.UpdatedAt = now
	s.appendTimelineLocked(dispute.ID, party, "APPEAL_FILED", fmt.Sprintf("The %s appealed the ruling: %s", party, reason))
	// Someone other than whoever ruled decides the appeal, so the case goes
	// back to the queue.
	if dispute.AssignedAdminID != nil && slices.Contains(rulersLocked(dispute), *dispute.AssignedAdminID) {
		s.unassignLocked(dispute, now, "system", "Returned to the queue so someone who didn't make the ruling decides the appeal")
	}
	s.syncUnassignedClockLocked(dispute, now)
	s.emitRulingEventLocked(EventDisputeAppealed, dispute, partyBuyer, party)
	s.emitRulingEventLocked(EventDisputeAppealed, dispute, partySeller, party)
	out := *appeal
	return &out, nil
}

// AppealFor returns the case's appeal, if any.
func (s *DisputeService) AppealFor(disputeID uuid.UUID) *db.Appeal {
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	if a, ok := s.AppealsByDsp[disputeID]; ok {
		out := *a
		return &out
	}
	return nil
}

// otherAppealDecider reports whether an active admin or senior mediator, other
// than skip and not a party to the order, could decide an appeal.
func (s *DisputeService) otherAppealDecider(ctx context.Context, orderID uuid.UUID, skip ...uuid.UUID) bool {
	if s.authService == nil {
		return false
	}
	staff, _ := s.authService.ListStaff(ctx) // in memory; the second value is pending invitations
next:
	for _, m := range staff {
		if !m.IsActive || !isSeniorRole(m.Role) || s.isOrderParty(ctx, orderID, m.ID) {
			continue
		}
		for _, id := range skip {
			if m.ID == id {
				continue next
			}
		}
		return true
	}
	return false
}

// CanDecideAppeal reports whether staffID may decide the case's appeal as far
// as who ruled goes: not if they made or approved the ruling, unless they're
// an admin and no other active admin or senior mediator exists.
func (s *DisputeService) CanDecideAppeal(ctx context.Context, disputeID, staffID uuid.UUID, role db.UserRole) bool {
	s.Mu.RLock()
	d, ok := s.DisputesByID[disputeID]
	var rulers []uuid.UUID
	var orderID uuid.UUID
	if ok {
		orderID = d.OrderID
		rulers = rulersLocked(d)
	}
	s.Mu.RUnlock()
	if !ok {
		return false
	}
	own := false
	for _, id := range rulers {
		own = own || id == staffID
	}
	if !own {
		return true
	}
	return role == db.RoleAdmin && !s.otherAppealDecider(ctx, orderID, rulers...)
}

// rulersLocked is who made or approved the ruling. The caller holds s.Mu.
func rulersLocked(d *db.Dispute) []uuid.UUID {
	var ids []uuid.UUID
	if d.VerdictIssuedBy != nil {
		ids = append(ids, *d.VerdictIssuedBy)
	}
	if d.Staff != nil && d.Staff.RulingApprovedBy != nil {
		ids = append(ids, *d.Staff.RulingApprovedBy)
	}
	return ids
}

// DecideAppeal is staff deciding an appeal: uphold the ruling, or replace it
// with in.Ruling. Nobody decides the appeal of a ruling they made or approved.
// The one exception is an admin when no other active admin or senior mediator
// exists (so a one-admin team isn't stuck); the appeal then records that
// (SelfDecided). The money then moves.
func (s *DisputeService) DecideAppeal(ctx context.Context, appealID, staffID uuid.UUID, role db.UserRole, in AppealDecisionInput) (*db.Appeal, error) {
	in.Notes = strings.TrimSpace(in.Notes)
	if in.Notes == "" {
		return nil, errors.New("explain the decision; both sides see it")
	}
	s.Mu.RLock()
	var appeal *db.Appeal
	for _, a := range s.AppealsByDsp {
		if a.ID == appealID {
			appeal = a
			break
		}
	}
	var disputeID, orderID uuid.UUID
	var rulers []uuid.UUID
	if appeal != nil {
		disputeID = appeal.DisputeID
		if d, ok := s.DisputesByID[disputeID]; ok {
			orderID = d.OrderID
			rulers = rulersLocked(d)
		}
	}
	s.Mu.RUnlock()
	if appeal == nil {
		return nil, ErrAppealNotFound
	}
	if s.isOrderParty(ctx, orderID, staffID) {
		return nil, ErrDisputeForbidden
	}
	// Whoever made or approved the ruling doesn't decide its appeal. An admin
	// may only when nobody else who can decide appeals exists.
	selfDecided := false
	for _, id := range rulers {
		selfDecided = selfDecided || id == staffID
	}
	if selfDecided && (role != db.RoleAdmin || s.otherAppealDecider(ctx, orderID, rulers...)) {
		return nil, ErrAppealOwnRuling
	}
	if !in.Uphold {
		if in.Ruling == nil {
			return nil, errors.New("to overturn the ruling, give the new ruling")
		}
		in.Ruling.Notes = in.Notes
		if err := s.checkRuling(ctx, disputeID, in.Ruling); err != nil {
			return nil, err
		}
	}
	// An ordinary mediator decides only appeals of a mediator's own small
	// ruling on an unflagged case, within their limit.
	mediatorBlocked := role == db.RoleMediator &&
		(len(s.SeniorFlags(ctx, disputeID, time.Now())) > 0 || s.overLimit(disputeID, s.rulingLimitFor(ctx, staffID, role)))

	s.Mu.Lock()
	dispute, ok := s.DisputesByID[disputeID]
	if !ok {
		s.Mu.Unlock()
		return nil, ErrDisputeNotFound
	}
	if appeal.DecidedAt != nil || dispute.Status != db.DisputeStatusAppealed {
		s.Mu.Unlock()
		return nil, ErrAppealDecided
	}
	if !canHandleLocked(dispute, staffID, role) {
		s.Mu.Unlock()
		return nil, ErrDisputeForbidden
	}
	if mediatorBlocked || (role == db.RoleMediator && appealNeedsSeniorLocked(dispute)) {
		s.Mu.Unlock()
		return nil, ErrNeedsSenior
	}

	now := time.Now()
	appeal.ArbitratorID = &staffID
	appeal.ArbitratorVerdictNotes = in.Notes
	appeal.DecidedAt = &now
	appeal.UpdatedAt = now
	appeal.SelfDecided = selfDecided
	if selfDecided {
		s.appendTimelineLocked(dispute.ID, "admin", "APPEAL_SELF_DECIDED", "Decided by the same person who ruled (no one else could)")
	}
	if in.Uphold {
		appeal.Status = db.AppealStatusUpheld
		dispute.Status = db.DisputeStatusResolved
		dispute.UpdatedAt = now
		s.appendTimelineLocked(dispute.ID, "admin", "APPEAL_UPHELD", "Appeal turned down; the ruling stands. Notes: "+in.Notes)
	} else {
		appeal.Status = db.AppealStatusOverturned
		outcome := in.Ruling.Outcome
		appeal.NewOutcome, appeal.NewRefundAmount = &outcome, in.Ruling.RefundAmount
		s.recordRulingLocked(dispute, staffID, *in.Ruling, now)
		staffStateLocked(dispute).RulingByRole = role
		s.appendTimelineLocked(dispute.ID, "admin", "APPEAL_OVERTURNED",
			fmt.Sprintf("Appeal accepted; new ruling: %s. Notes: %s", rulingText(*in.Ruling), in.Notes))
	}
	dispute.RulingSettlesAt = &now // final: settle now
	s.emitRulingEventLocked(EventDisputeAppealDecided, dispute, partyBuyer, string(appeal.Status))
	s.emitRulingEventLocked(EventDisputeAppealDecided, dispute, partySeller, string(appeal.Status))
	out := *appeal
	s.Mu.Unlock()

	s.settleRuling(ctx, disputeID)
	return &out, nil
}

// settleDueRulings moves the money for rulings whose appeal window has passed
// (or whose appeal was decided). It reports whether anything changed.
func (s *DisputeService) settleDueRulings(ctx context.Context, now time.Time) bool {
	s.Mu.RLock()
	var due []uuid.UUID
	for id, d := range s.DisputesByID {
		if d.DeletedAt == nil && d.Status == db.DisputeStatusResolved && d.MediationOutcome != nil &&
			d.RulingSettlesAt != nil && d.RulingSettledAt == nil && !now.Before(*d.RulingSettlesAt) {
			due = append(due, id)
		}
	}
	s.Mu.RUnlock()
	changed := false
	for _, id := range due {
		if s.settleRuling(ctx, id) {
			changed = true
		}
	}
	return changed
}

// settleRuling moves the money for a ruling that's due. On failure it records
// why and the next sweep tries again. It reports whether anything changed.
func (s *DisputeService) settleRuling(ctx context.Context, disputeID uuid.UUID) bool {
	s.Mu.Lock()
	d, ok := s.DisputesByID[disputeID]
	if !ok || d.Status != db.DisputeStatusResolved || d.MediationOutcome == nil || d.RulingSettlesAt == nil || d.RulingSettledAt != nil {
		s.Mu.Unlock()
		return false
	}
	now := time.Now()
	// A final "refund the buyer" ruling first needs the item back: start
	// the return; the refund comes when it's resolved.
	if s.settleRulingReturnStart(d, now) {
		s.Mu.Unlock()
		return true
	}
	d.RulingSettledAt = &now // claimed, so a second sweep doesn't pay twice
	outcome, orderID, amount, fee := *d.MediationOutcome, d.OrderID, d.RulingRefundAmount, d.RulingRefundFee
	s.Mu.Unlock()

	var err error
	switch outcome {
	case db.MediationOutcomeRefundBuyer:
		_, err = s.escrowService.RefundBuyerWithFee(ctx, orderID, fee, "Mediation ruling: refunded to buyer")
	case db.MediationOutcomeReleaseToSeller:
		_, err = s.escrowService.ReleaseFundsToSeller(ctx, orderID, true, "Mediation ruling: released to seller")
	case db.MediationOutcomeSplit:
		_, err = s.escrowService.RefundPart(ctx, orderID, amount, false, "Mediation ruling: partial refund")
	default:
		err = fmt.Errorf("unknown ruling %q", outcome)
	}

	s.Mu.Lock()
	defer s.Mu.Unlock()
	if err != nil {
		d.RulingSettledAt = nil
		if d.RulingSettleError != err.Error() {
			d.RulingSettleError = err.Error()
			s.appendTimelineLocked(d.ID, "system", "SETTLEMENT_FAILED", "Moving the money failed; it's tried again automatically: "+err.Error())
		}
		return true
	}
	d.RulingSettleError = ""
	d.UpdatedAt = time.Now()
	s.appendTimelineLocked(d.ID, "system", "RULING_SETTLED", "The ruling was carried out and the money moved.")
	return true
}

// emitRulingEventLocked tells one side about a ruling or appeal. Reason is
// the outcome (EventDisputeRuled), the appellant's side (EventDisputeAppealed)
// or "upheld" / "overturned" (EventDisputeAppealDecided). Text is the
// staff notes, Amount the partial refund, ExpiresAt when money moves
// (ruled) or when staff aim to decide (appealed). The caller holds s.Mu.
func (s *DisputeService) emitRulingEventLocked(kind EventKind, d *db.Dispute, party, reason string) {
	if s.orderService == nil || s.orderService.events == nil {
		return
	}
	s.orderService.Mu.RLock()
	stored, ok := s.orderService.OrdersByID[d.OrderID]
	var order db.Order
	if ok {
		order = *stored
		if stored.Courier != nil {
			courier := *stored.Courier
			order.Courier = &courier
		}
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
	ev := Event{Kind: kind, Order: &order, Reason: reason, Text: d.MediatorNotes, Amount: d.RulingRefundAmount,
		ReturnFirst: rulingNeedsReturnLocked(d)}
	if d.MediationOutcome != nil {
		ev.Item = string(*d.MediationOutcome)
	}
	// The seller is told when the ruling charges them the courier cost.
	if kind == EventDisputeRuled && party == partySeller && d.MediationOutcome != nil &&
		*d.MediationOutcome == db.MediationOutcomeRefundBuyer && !d.RulingCourierWaived {
		ev.CourierCost = courierCostAtStake(order, d)
	}
	switch kind {
	case EventDisputeRuled:
		if d.RulingSettlesAt != nil {
			at := *d.RulingSettlesAt
			ev.ExpiresAt = &at
		}
	case EventDisputeAppealed:
		if a, ok := s.AppealsByDsp[d.ID]; ok && a.DecideBy != nil {
			at := *a.DecideBy
			ev.ExpiresAt = &at
		}
	case EventDisputeAppealDecided:
		if a, ok := s.AppealsByDsp[d.ID]; ok {
			ev.Text = a.ArbitratorVerdictNotes
		}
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
