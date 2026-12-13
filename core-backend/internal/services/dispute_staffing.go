package services

import (
	"context"
	"errors"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// Who holds a case. Admins and senior mediators see every case; a mediator
// sees the cases assigned to them and the unassigned, undecided ones they
// could take. Anyone who could work an unassigned case may take it
// (ClaimDispute); admins and senior mediators also hand cases to others
// (AssignDispute). Neither puts a case that needs a senior with an ordinary
// mediator, a case with someone on its order, or an appeal with whoever made
// or approved the ruling (except the appeals rule's sole-admin case, see
// CanDecideAppeal). A case left unassigned while waiting on staff alerts the
// staff who could take it after UnassignedAlertAfter.

// UnassignedAlertAfter is how long a case may wait on staff with nobody
// assigned before the staff who could take it are alerted (once per spell).
const UnassignedAlertAfter = 4 * time.Hour

var (
	// ErrCaseTaken: someone else holds the case already.
	ErrCaseTaken = errors.New("Someone else has already taken this case.")
	// ErrCaseNotOpen: the case is decided, so there's nothing to take.
	ErrCaseNotOpen = errors.New("This case has already been decided, so there's nothing to take.")
	// ErrCaseNeedsSenior: an ordinary mediator can't hold this case.
	ErrCaseNeedsSenior = errors.New("This case needs a senior mediator or an admin.")
	// ErrCaseChanged: the case moved on while it was being taken or assigned.
	ErrCaseChanged = errors.New("The case changed in the meantime. Reload it and try again.")
)

// caseNeedsSenior reports whether a case needs a senior mediator (or an
// admin), given its senior flags: it's flagged, a proposed ruling waits for
// approval, or it's under an appeal that goes to a senior. The one definition
// the queue, the list, claiming and assigning all use. d may be a copy; it
// reads only d.
func caseNeedsSenior(d *db.Dispute, flags []string) bool {
	return len(flags) > 0 ||
		(d.Staff != nil && d.Staff.ProposedRuling != nil) ||
		(d.Status == db.DisputeStatusAppealed && appealNeedsSeniorLocked(d))
}

// seniorNeed is the case's senior flags and whether it needs a senior. d is
// a copy; s.Mu must not be held (SeniorFlags takes it and looks up orders).
func (s *DisputeService) seniorNeed(ctx context.Context, d *db.Dispute) ([]string, bool) {
	flags := s.SeniorFlags(ctx, d.ID, time.Now())
	return flags, caseNeedsSenior(d, flags)
}

// needsSenior reports whether a case needs a senior mediator. s.Mu must not
// be held.
func (s *DisputeService) needsSenior(ctx context.Context, d *db.Dispute) bool {
	_, needs := s.seniorNeed(ctx, d)
	return needs
}

// needsSeniorLocked re-checks, under s.Mu, what the case alone decides (all
// flags but repeat_party, which needs order lookups and was checked before
// the lock). The caller holds s.Mu.
func (s *DisputeService) needsSeniorLocked(d *db.Dispute, now time.Time) bool {
	return caseNeedsSenior(d, flagsLocked(d, s.AppealsByDsp[d.ID], now))
}

// staffCanSee reports whether a staff member sees a case in their queue. d
// is a copy; s.Mu must not be held.
func (s *DisputeService) staffCanSee(ctx context.Context, d *db.Dispute, actorID uuid.UUID, role db.UserRole) bool {
	if canHandleLocked(d, actorID, role) {
		return true
	}
	return role == db.RoleMediator && s.claimCheck(ctx, d, actorID, role) == nil
}

// claimCheck says why staff member actorID (with role) can't take the case,
// or nil if they can. d is a copy; s.Mu must not be held.
func (s *DisputeService) claimCheck(ctx context.Context, d *db.Dispute, actorID uuid.UUID, role db.UserRole) error {
	if role != db.RoleMediator && !isSeniorRole(role) {
		return ErrDisputeForbidden
	}
	if d.DeletedAt != nil {
		return ErrDisputeNotFound
	}
	if d.Status == db.DisputeStatusResolved {
		return ErrCaseNotOpen
	}
	if d.AssignedAdminID != nil {
		return ErrCaseTaken
	}
	if s.isOrderParty(ctx, d.OrderID, actorID) {
		return ErrOwnDispute
	}
	if role == db.RoleMediator && s.needsSenior(ctx, d) {
		return ErrCaseNeedsSenior
	}
	if d.Status == db.DisputeStatusAppealed && !s.CanDecideAppeal(ctx, d.ID, actorID, role) {
		return ErrAppealOwnRuling
	}
	return nil
}

// snapshot is a copy of the case, taken under s.Mu.
func (s *DisputeService) snapshot(disputeID uuid.UUID) (*db.Dispute, bool) {
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	d, ok := s.DisputesByID[disputeID]
	if !ok {
		return nil, false
	}
	return copyDisputeLocked(d), true
}

// staffFirstName is how a staff member appears in a case's history, which
// the buyer and seller can read too: their first name, like support replies.
func (s *DisputeService) staffFirstName(ctx context.Context, id uuid.UUID) string {
	if s.authService != nil {
		if u, err := s.authService.GetUserByID(ctx, id); err == nil {
			if parts := strings.Fields(u.Name); len(parts) > 0 {
				return parts[0]
			}
		}
	}
	return "a staff member"
}

// ClaimDispute is a staff member taking an unassigned, undecided case
// themselves. A mediator may take one that doesn't need a senior; a senior
// mediator or admin any. Nobody takes a case about their own trade, or the
// appeal of a ruling they made or approved (unless the appeals rule lets
// them decide it: an admin when no one else can). Taking a case already
// theirs changes nothing.
func (s *DisputeService) ClaimDispute(ctx context.Context, disputeID, actorID uuid.UUID, role db.UserRole) (*db.Dispute, error) {
	snap, ok := s.snapshot(disputeID)
	if !ok {
		return nil, ErrDisputeNotFound
	}
	if snap.AssignedAdminID != nil && *snap.AssignedAdminID == actorID && snap.Status != db.DisputeStatusResolved {
		return snap, nil
	}
	if err := s.claimCheck(ctx, snap, actorID, role); err != nil {
		return nil, err
	}
	name := s.staffFirstName(ctx, actorID)

	s.Mu.Lock()
	defer s.Mu.Unlock()
	d, ok := s.DisputesByID[disputeID]
	if !ok {
		return nil, ErrDisputeNotFound
	}
	now := time.Now()
	switch {
	case d.AssignedAdminID != nil:
		return nil, ErrCaseTaken
	case d.Status == db.DisputeStatusResolved:
		return nil, ErrCaseNotOpen
	case d.Status != snap.Status:
		return nil, ErrCaseChanged
	case role == db.RoleMediator && s.needsSeniorLocked(d, now):
		return nil, ErrCaseNeedsSenior
	}
	d.AssignedAdminID = &actorID
	d.UpdatedAt = now
	s.syncUnassignedClockLocked(d, now)
	s.appendTimelineLocked(d.ID, "admin", "CASE_CLAIMED", "Case taken by "+name)
	return copyDisputeLocked(d), nil
}

// AssignDispute hands a case to a staff member (a mediator, senior mediator
// or admin). Admins and senior mediators call this; see AssignDisputeFrom.
func (s *DisputeService) AssignDispute(ctx context.Context, disputeID, assigneeID uuid.UUID) (*db.Dispute, error) {
	d, _, err := s.AssignDisputeFrom(ctx, disputeID, assigneeID)
	return d, err
}

// AssignDisputeFrom hands a case to a staff member, taking it from whoever
// held it (previous; nil if nobody). The assignee must be active staff who
// works cases, not on the order, able to hold it (an ordinary mediator
// can't hold a case that needs a senior), and not whoever made or approved
// the ruling of a case under appeal (the appeals rule's sole-admin exception
// applies).
func (s *DisputeService) AssignDisputeFrom(ctx context.Context, disputeID, assigneeID uuid.UUID) (*db.Dispute, *uuid.UUID, error) {
	var role db.UserRole
	name := "a staff member"
	if s.authService != nil {
		assignee, err := s.authService.GetUserByID(ctx, assigneeID)
		if err != nil || assignee.DeletedAt != nil {
			return nil, nil, errors.New("assignee not found")
		}
		if !db.IsMediatorRole(assignee.Role) && assignee.Role != db.RoleAdmin {
			return nil, nil, errors.New("cases can only be assigned to mediators or admins")
		}
		if assignee.IsSuspended {
			return nil, nil, errors.New("cannot assign a case to a deactivated staff member")
		}
		role = assignee.Role
		if parts := strings.Fields(assignee.Name); len(parts) > 0 {
			name = parts[0]
		}
	}

	snap, ok := s.snapshot(disputeID)
	if !ok {
		return nil, nil, ErrDisputeNotFound
	}
	if s.isOrderParty(ctx, snap.OrderID, assigneeID) {
		return nil, nil, errors.New("cannot assign a case to the buyer or seller on the order")
	}
	if role == db.RoleMediator && s.needsSenior(ctx, snap) {
		return nil, nil, ErrCaseNeedsSenior
	}
	if role != "" && snap.Status == db.DisputeStatusAppealed && !s.CanDecideAppeal(ctx, disputeID, assigneeID, role) {
		return nil, nil, ErrAppealOwnRuling
	}

	s.Mu.Lock()
	defer s.Mu.Unlock()
	d, ok := s.DisputesByID[disputeID]
	if !ok {
		return nil, nil, ErrDisputeNotFound
	}
	now := time.Now()
	if d.Status != snap.Status {
		return nil, nil, ErrCaseChanged
	}
	if role == db.RoleMediator && s.needsSeniorLocked(d, now) {
		return nil, nil, ErrCaseNeedsSenior
	}
	var previous *uuid.UUID
	if d.AssignedAdminID != nil {
		prev := *d.AssignedAdminID
		previous = &prev
	}
	d.AssignedAdminID = &assigneeID
	d.UpdatedAt = now
	s.syncUnassignedClockLocked(d, now)
	s.appendTimelineLocked(d.ID, "admin", "CASE_ASSIGNED", "Case assigned to "+name)
	return copyDisputeLocked(d), previous, nil
}

// waitingOnStaffLocked reports whether an undecided case is waiting on staff:
// a decision, a ruling to approve, or an appeal. The caller holds s.Mu (or d
// and appeal are copies).
func waitingOnStaffLocked(d *db.Dispute, appeal *db.Appeal) bool {
	if d.DeletedAt != nil || d.Status == db.DisputeStatusResolved {
		return false
	}
	if d.Status == db.DisputeStatusAppealed {
		return true
	}
	_, waitingOn, _ := stageWith(d, appeal)
	return waitingOn == WaitingOnStaff
}

// syncUnassignedClockLocked starts the case's unassigned clock when it's
// unassigned and waiting on staff, and clears it (and the alert) otherwise.
// It reports whether anything changed. The caller holds s.Mu.
func (s *DisputeService) syncUnassignedClockLocked(d *db.Dispute, now time.Time) bool {
	waiting := d.AssignedAdminID == nil && waitingOnStaffLocked(d, s.AppealsByDsp[d.ID])
	if waiting {
		st := staffStateLocked(d)
		if st.UnassignedSince != nil {
			return false
		}
		since := now
		st.UnassignedSince, st.UnassignedAlertedAt = &since, nil
		return true
	}
	if d.Staff == nil || (d.Staff.UnassignedSince == nil && d.Staff.UnassignedAlertedAt == nil) {
		return false
	}
	d.Staff.UnassignedSince, d.Staff.UnassignedAlertedAt = nil, nil
	return true
}

// unassignLocked returns a case to the queue, says why on its history and
// starts its unassigned clock. The caller holds s.Mu.
func (s *DisputeService) unassignLocked(d *db.Dispute, now time.Time, actor, why string) {
	d.AssignedAdminID = nil
	d.UpdatedAt = now
	s.appendTimelineLocked(d.ID, actor, "CASE_UNASSIGNED", why)
	s.syncUnassignedClockLocked(d, now)
}

// UnassignOpenCases returns a deactivated staff member's unresolved cases to
// the unassigned queue so an admin can hand them to someone else.
func (s *DisputeService) UnassignOpenCases(_ context.Context, staffID uuid.UUID) int {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	now := time.Now()
	count := 0
	for _, d := range s.DisputesByID {
		if d.AssignedAdminID == nil || *d.AssignedAdminID != staffID || d.Status == db.DisputeStatusResolved {
			continue
		}
		s.unassignLocked(d, now, "admin", "Assigned staff member was deactivated; case returned to the queue")
		count++
	}
	return count
}

// RoleChangeReturnNote is the case history line when a role change sends a
// case back to the queue.
const RoleChangeReturnNote = "Returned to the queue: the assigned staff member's role changed"

// ReturnCasesAfterRoleChange sends back to the queue every undecided case
// assigned to staffID that their new role can't hold: all of them for a
// support agent (or any role that doesn't work cases); for a mediator, the
// ones that need a senior. Senior mediators and admins keep everything. A
// ruling they proposed stays on the case for a senior to decide. It returns
// how many cases went back.
func (s *DisputeService) ReturnCasesAfterRoleChange(ctx context.Context, staffID uuid.UUID, newRole db.UserRole) int {
	if isSeniorRole(newRole) {
		return 0
	}
	s.Mu.RLock()
	var held []*db.Dispute
	for _, d := range s.DisputesByID {
		if d.AssignedAdminID != nil && *d.AssignedAdminID == staffID && d.Status != db.DisputeStatusResolved {
			held = append(held, copyDisputeLocked(d))
		}
	}
	s.Mu.RUnlock()

	type back struct {
		id     uuid.UUID
		status db.DisputeStatus
	}
	var toReturn []back
	for _, d := range held {
		if newRole != db.RoleMediator || s.needsSenior(ctx, d) {
			toReturn = append(toReturn, back{d.ID, d.Status})
		}
	}

	s.Mu.Lock()
	defer s.Mu.Unlock()
	now := time.Now()
	count := 0
	for _, c := range toReturn {
		d, ok := s.DisputesByID[c.id]
		if !ok || d.AssignedAdminID == nil || *d.AssignedAdminID != staffID || d.Status == db.DisputeStatusResolved {
			continue
		}
		s.unassignLocked(d, now, "admin", RoleChangeReturnNote)
		count++
	}
	// A case that came to need a senior while we looked (escalated, say)
	// goes back too.
	if newRole == db.RoleMediator {
		for _, d := range s.DisputesByID {
			if d.AssignedAdminID != nil && *d.AssignedAdminID == staffID && d.Status != db.DisputeStatusResolved &&
				s.needsSeniorLocked(d, now) {
				s.unassignLocked(d, now, "admin", RoleChangeReturnNote)
				count++
			}
		}
	}
	return count
}

// sweepUnassigned keeps every case's unassigned clock right, then alerts
// staff about each case unassigned and waiting on staff for
// UnassignedAlertAfter: active senior mediators and admins for a case that
// needs a senior, otherwise active mediators, senior mediators and admins;
// never someone on the order, nor (for an appeal) whoever can't decide it.
// Once per spell. It reports whether anything changed.
func (s *DisputeService) sweepUnassigned(ctx context.Context, now time.Time) bool {
	changed := false
	var due []*db.Dispute
	s.Mu.Lock()
	for _, d := range s.DisputesByID {
		if s.syncUnassignedClockLocked(d, now) {
			changed = true
		}
		if st := d.Staff; st != nil && st.UnassignedSince != nil && st.UnassignedAlertedAt == nil &&
			now.Sub(*st.UnassignedSince) >= UnassignedAlertAfter {
			due = append(due, copyDisputeLocked(d))
		}
	}
	s.Mu.Unlock()

	for _, snap := range due {
		recipients := s.unassignedAlertRecipients(ctx, snap)
		s.Mu.Lock()
		d, ok := s.DisputesByID[snap.ID]
		if ok && d.AssignedAdminID == nil && d.Staff != nil && d.Staff.UnassignedAlertedAt == nil &&
			d.Staff.UnassignedSince != nil && d.Staff.UnassignedSince.Equal(*snap.Staff.UnassignedSince) {
			alerted := now
			d.Staff.UnassignedAlertedAt = &alerted
			changed = true
			for _, to := range recipients.ids {
				s.emitStaffAlertLocked(EventDisputeUnassigned, d, to, recipients.reason)
			}
		}
		s.Mu.Unlock()
	}
	return changed
}

// staffAlert is who an unassigned case alert goes to, and Reason for the
// event: "needs_senior" when only senior mediators and admins are told.
type staffAlert struct {
	ids    []uuid.UUID
	reason string
}

func (s *DisputeService) unassignedAlertRecipients(ctx context.Context, d *db.Dispute) staffAlert {
	out := staffAlert{}
	if s.authService == nil {
		return out
	}
	needs := s.needsSenior(ctx, d)
	if needs {
		out.reason = "needs_senior"
	}
	staff, _ := s.authService.ListStaff(ctx)
	for _, m := range staff {
		if !m.IsActive || (m.Role != db.RoleAdmin && !db.IsMediatorRole(m.Role)) {
			continue
		}
		if needs && !isSeniorRole(m.Role) {
			continue
		}
		if s.isOrderParty(ctx, d.OrderID, m.ID) {
			continue
		}
		if d.Status == db.DisputeStatusAppealed && !s.CanDecideAppeal(ctx, d.ID, m.ID, m.Role) {
			continue
		}
		out.ids = append(out.ids, m.ID)
	}
	slices.SortFunc(out.ids, func(a, b uuid.UUID) int { return strings.Compare(a.String(), b.String()) })
	return out
}

// emitStaffAlertLocked tells staff member to about a case (Order: the
// disputed order, DisputeID: the case, Reason: see staffAlert). The caller
// holds s.Mu; the order service's lock is taken after it, as elsewhere.
func (s *DisputeService) emitStaffAlertLocked(kind EventKind, d *db.Dispute, to uuid.UUID, reason string) {
	if s.orderService == nil || s.orderService.events == nil || to == uuid.Nil {
		return
	}
	s.orderService.Mu.RLock()
	stored, ok := s.orderService.OrdersByID[d.OrderID]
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
	ev := Event{Kind: kind, Order: &order, UserID: to, DisputeID: d.ID, Reason: reason}
	if d.Staff != nil && d.Staff.UnassignedSince != nil {
		since := *d.Staff.UnassignedSince
		ev.Since = &since
	}
	s.orderService.events.emit(ev)
}
