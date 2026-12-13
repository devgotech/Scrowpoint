package services

import (
	"errors"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// extraCase adds another case about the fixture's order (the same order
// doesn't count twice towards repeat_party).
func (f *returnFixture) extraCase(t *testing.T, status db.DisputeStatus, issue string) *db.Dispute {
	t.Helper()
	now := time.Now()
	d := &db.Dispute{ID: uuid.New(), OrderID: f.order.ID, IssueType: issue, Status: status, CreatedAt: now, UpdatedAt: now}
	f.disputes.Mu.Lock()
	f.disputes.DisputesByID[d.ID] = d
	f.disputes.Mu.Unlock()
	return d
}

// visibleTo lists the IDs of the cases staffID (with role) sees under status.
func (f *returnFixture) visibleTo(t *testing.T, staffID uuid.UUID, role db.UserRole, status string) map[uuid.UUID]bool {
	t.Helper()
	list, total, err := f.disputes.ListDisputesForStaff(f.ctx, staffID, role, status, 1, 100)
	if err != nil || total != len(list) {
		t.Fatalf("list: %v (total %d, %d listed)", err, total, len(list))
	}
	out := map[uuid.UUID]bool{}
	for _, d := range list {
		out[d.ID] = true
	}
	return out
}

func (f *returnFixture) hasTimeline(id uuid.UUID, action, desc string) bool {
	timeline, _ := f.disputes.GetTimeline(f.ctx, id)
	for _, item := range timeline {
		if item.Action == action && (desc == "" || item.Description == desc) {
			return true
		}
	}
	return false
}

func TestUnassignedCasesAreVisibleToWhoCouldTakeThem(t *testing.T) {
	f := newReturnFixture(t)
	mediator := f.staff(t, "m1@example.com", db.RoleMediator, 0)
	senior := f.staff(t, "s1@example.com", db.RoleSeniorMediator, 0)
	admin := f.staff(t, "a1@example.com", db.RoleAdmin, 0)
	ordinary := f.extraCase(t, db.DisputeStatusAdminMediation, "not_as_described")
	seniorOnly := f.extraCase(t, db.DisputeStatusAdminMediation, "counterfeit")
	decided := f.extraCase(t, db.DisputeStatusResolved, "not_as_described")

	got := f.visibleTo(t, mediator.ID, db.RoleMediator, "")
	if !got[ordinary.ID] || got[seniorOnly.ID] || got[decided.ID] {
		t.Fatalf("mediator sees ordinary %v, senior-only %v, decided %v", got[ordinary.ID], got[seniorOnly.ID], got[decided.ID])
	}
	if q := f.disputes.QueueSummary(f.ctx, seniorOnly); !q.NeedsSenior {
		t.Fatal("the queue doesn't mark the counterfeit case for a senior")
	}
	for _, who := range []struct {
		id   uuid.UUID
		role db.UserRole
	}{{senior.ID, db.RoleSeniorMediator}, {admin.ID, db.RoleAdmin}} {
		if got := f.visibleTo(t, who.id, who.role, ""); !got[ordinary.ID] || !got[seniorOnly.ID] || !got[decided.ID] {
			t.Fatalf("%s doesn't see every case: %v", who.role, got)
		}
	}
	// Listing a case isn't access to it: the case itself needs taking first.
	if f.disputes.CanStaffAccessDispute(ordinary.ID, mediator.ID, db.RoleMediator) {
		t.Fatal("a mediator opened an unassigned case without taking it")
	}
	// Once someone holds it, other mediators no longer see it.
	if _, err := f.disputes.AssignDispute(f.ctx, ordinary.ID, senior.ID); err != nil {
		t.Fatal(err)
	}
	if f.visibleTo(t, mediator.ID, db.RoleMediator, "")[ordinary.ID] {
		t.Fatal("a mediator still sees a case someone else holds")
	}
}

func TestClaimingACase(t *testing.T) {
	f := newReturnFixture(t)
	m1 := f.staff(t, "m1@example.com", db.RoleMediator, 0)
	m2 := f.staff(t, "m2@example.com", db.RoleMediator, 0)
	senior := f.staff(t, "s1@example.com", db.RoleSeniorMediator, 0)
	ordinary := f.extraCase(t, db.DisputeStatusAdminMediation, "not_as_described")
	seniorOnly := f.extraCase(t, db.DisputeStatusAdminMediation, "counterfeit")
	decided := f.extraCase(t, db.DisputeStatusResolved, "not_as_described")

	got, err := f.disputes.ClaimDispute(f.ctx, ordinary.ID, m1.ID, db.RoleMediator)
	if err != nil || got.AssignedAdminID == nil || *got.AssignedAdminID != m1.ID {
		t.Fatalf("claim: %v %+v", err, got)
	}
	if !f.hasTimeline(ordinary.ID, "CASE_CLAIMED", "Case taken by Staff") {
		t.Fatal("the history doesn't say who took the case")
	}
	if !f.disputes.CanStaffAccessDispute(ordinary.ID, m1.ID, db.RoleMediator) {
		t.Fatal("the mediator can't open the case they took")
	}
	if _, err := f.disputes.ClaimDispute(f.ctx, ordinary.ID, m2.ID, db.RoleMediator); !errors.Is(err, ErrCaseTaken) {
		t.Fatalf("second claim: %v", err)
	}
	if _, err := f.disputes.ClaimDispute(f.ctx, ordinary.ID, senior.ID, db.RoleSeniorMediator); !errors.Is(err, ErrCaseTaken) {
		t.Fatalf("a senior took a held case: %v", err)
	}
	if again, err := f.disputes.ClaimDispute(f.ctx, ordinary.ID, m1.ID, db.RoleMediator); err != nil || *again.AssignedAdminID != m1.ID {
		t.Fatalf("claiming your own case again: %v", err)
	}

	if _, err := f.disputes.ClaimDispute(f.ctx, seniorOnly.ID, m2.ID, db.RoleMediator); !errors.Is(err, ErrCaseNeedsSenior) {
		t.Fatalf("a mediator took a senior-only case: %v", err)
	}
	if _, err := f.disputes.ClaimDispute(f.ctx, seniorOnly.ID, senior.ID, db.RoleSeniorMediator); err != nil {
		t.Fatalf("senior claim: %v", err)
	}
	if _, err := f.disputes.ClaimDispute(f.ctx, decided.ID, senior.ID, db.RoleSeniorMediator); !errors.Is(err, ErrCaseNotOpen) {
		t.Fatalf("claimed a decided case: %v", err)
	}
	if _, err := f.disputes.ClaimDispute(f.ctx, uuid.New(), senior.ID, db.RoleSeniorMediator); !errors.Is(err, ErrDisputeNotFound) {
		t.Fatalf("claimed a missing case: %v", err)
	}
	if _, err := f.disputes.ClaimDispute(f.ctx, decided.ID, m1.ID, db.RoleSupport); !errors.Is(err, ErrDisputeForbidden) {
		t.Fatalf("support claimed a case: %v", err)
	}

	// Nobody takes a case about their own trade.
	open := f.extraCase(t, db.DisputeStatusAdminMediation, "not_as_described")
	f.auth.Mu.Lock()
	f.seller.Role = db.RoleSeniorMediator
	f.auth.Mu.Unlock()
	if _, err := f.disputes.ClaimDispute(f.ctx, open.ID, f.seller.ID, db.RoleSeniorMediator); !errors.Is(err, ErrOwnDispute) {
		t.Fatalf("the seller took their own case: %v", err)
	}
	if f.visibleTo(t, f.seller.ID, db.RoleMediator, "")[open.ID] {
		t.Fatal("a mediator is shown a case about their own trade")
	}
}

func TestAssigningRespectsSeniority(t *testing.T) {
	f := newReturnFixture(t)
	mediator := f.staff(t, "m1@example.com", db.RoleMediator, 0)
	senior := f.staff(t, "s1@example.com", db.RoleSeniorMediator, 0)
	admin := f.staff(t, "a1@example.com", db.RoleAdmin, 0)
	support := f.staff(t, "h1@example.com", db.RoleSupport, 0)
	seniorOnly := f.extraCase(t, db.DisputeStatusAdminMediation, "counterfeit")

	if _, err := f.disputes.AssignDispute(f.ctx, seniorOnly.ID, mediator.ID); !errors.Is(err, ErrCaseNeedsSenior) {
		t.Fatalf("a senior-only case went to a mediator: %v", err)
	}
	if _, err := f.disputes.AssignDispute(f.ctx, seniorOnly.ID, support.ID); err == nil {
		t.Fatal("a case went to support")
	}
	got, previous, err := f.disputes.AssignDisputeFrom(f.ctx, seniorOnly.ID, senior.ID)
	if err != nil || previous != nil || *got.AssignedAdminID != senior.ID {
		t.Fatalf("assign to a senior: %v %v", err, previous)
	}
	if !f.hasTimeline(seniorOnly.ID, "CASE_ASSIGNED", "Case assigned to Staff") {
		t.Fatal("the history doesn't name the assignee")
	}
	_, previous, err = f.disputes.AssignDisputeFrom(f.ctx, seniorOnly.ID, admin.ID)
	if err != nil || previous == nil || *previous != senior.ID {
		t.Fatalf("reassign: %v, previous %v", err, previous)
	}
	f.auth.Mu.Lock()
	senior.IsSuspended = true
	f.auth.Mu.Unlock()
	if _, err := f.disputes.AssignDispute(f.ctx, seniorOnly.ID, senior.ID); err == nil {
		t.Fatal("a case went to a deactivated senior")
	}
}

func TestAnAppealIsntHeldByWhoeverRuled(t *testing.T) {
	f := newReturnFixture(t)
	m1 := f.staff(t, "m1@example.com", db.RoleMediator, 0)
	m2 := f.staff(t, "m2@example.com", db.RoleMediator, 0)
	d := f.inMediation(t, m1.ID)
	if _, err := f.disputes.IssueMediationVerdict(f.ctx, d.ID, m1.ID, db.RoleMediator, partialRuling); err != nil {
		t.Fatal(err)
	}
	// While open for appeal it's listed for the mediator who ruled, and
	// nobody needs to take it.
	if !f.visibleTo(t, m1.ID, db.RoleMediator, DisputeFilterAppealWindow)[d.ID] {
		t.Fatal("the ruling mediator lost the case in its appeal window")
	}
	if _, err := f.disputes.ClaimDispute(f.ctx, d.ID, m2.ID, db.RoleMediator); !errors.Is(err, ErrCaseNotOpen) && !errors.Is(err, ErrCaseTaken) {
		t.Fatalf("claimed a ruled case: %v", err)
	}
	if _, err := f.disputes.SubmitAppeal(f.ctx, d.ID, f.buyer.ID, AppealInput{Reason: "Seventy thousand doesn't cover the battery"}); err != nil {
		t.Fatal(err)
	}
	if f.visibleTo(t, m1.ID, db.RoleMediator, "")[d.ID] || !f.visibleTo(t, m2.ID, db.RoleMediator, "")[d.ID] {
		t.Fatal("the appeal is listed for the wrong mediator")
	}
	if _, err := f.disputes.ClaimDispute(f.ctx, d.ID, m1.ID, db.RoleMediator); !errors.Is(err, ErrAppealOwnRuling) {
		t.Fatalf("the ruler claimed the appeal: %v", err)
	}
	if _, err := f.disputes.AssignDispute(f.ctx, d.ID, m1.ID); !errors.Is(err, ErrAppealOwnRuling) {
		t.Fatalf("the appeal was assigned to the ruler: %v", err)
	}
	if _, err := f.disputes.ClaimDispute(f.ctx, d.ID, m2.ID, db.RoleMediator); err != nil {
		t.Fatalf("another mediator: %v", err)
	}
}

func TestOnlyTheSoleAdminMayHoldTheAppealOfTheirOwnRuling(t *testing.T) {
	// The sole admin may take it, as the appeals rule lets them decide it.
	f := newReturnFixture(t)
	admin := f.staff(t, "a1@example.com", db.RoleAdmin, 0)
	appeal := adminRuledAndAppealed(t, f, admin)
	if _, err := f.disputes.ClaimDispute(f.ctx, appeal.DisputeID, admin.ID, db.RoleAdmin); err != nil {
		t.Fatalf("sole admin: %v", err)
	}

	// With a senior mediator around, the admin who ruled can't take it or be
	// given it; the senior can.
	f = newReturnFixture(t)
	admin = f.staff(t, "a1@example.com", db.RoleAdmin, 0)
	senior := f.staff(t, "s1@example.com", db.RoleSeniorMediator, 0)
	appeal = adminRuledAndAppealed(t, f, admin)
	if _, err := f.disputes.ClaimDispute(f.ctx, appeal.DisputeID, admin.ID, db.RoleAdmin); !errors.Is(err, ErrAppealOwnRuling) {
		t.Fatalf("ruling admin claimed: %v", err)
	}
	if _, err := f.disputes.AssignDispute(f.ctx, appeal.DisputeID, admin.ID); !errors.Is(err, ErrAppealOwnRuling) {
		t.Fatalf("assigned to the ruling admin: %v", err)
	}
	if _, err := f.disputes.AssignDispute(f.ctx, appeal.DisputeID, senior.ID); err != nil {
		t.Fatalf("assigned to the senior: %v", err)
	}
}

func TestAppealWindowCasesStayInTheActiveQueue(t *testing.T) {
	f := newReturnFixture(t)
	admin := f.staff(t, "a1@example.com", db.RoleAdmin, 0)
	d, _ := ruled(t, f)
	open := f.extraCase(t, db.DisputeStatusAdminMediation, "not_as_described")
	settled := f.extraCase(t, db.DisputeStatusResolved, "not_as_described")
	at := time.Now()
	settled.RulingSettlesAt, settled.RulingSettledAt = &at, &at

	active := f.visibleTo(t, admin.ID, db.RoleAdmin, DisputeFilterActive)
	window := f.visibleTo(t, admin.ID, db.RoleAdmin, DisputeFilterAppealWindow)
	if !active[d.ID] || !active[open.ID] || active[settled.ID] {
		t.Fatalf("active: ruled %v, open %v, settled %v", active[d.ID], active[open.ID], active[settled.ID])
	}
	if !window[d.ID] || window[open.ID] || window[settled.ID] {
		t.Fatalf("appeal window: ruled %v, open %v, settled %v", window[d.ID], window[open.ID], window[settled.ID])
	}

	// A ruling whose payout failed stays too.
	f.disputes.Mu.Lock()
	settled.RulingSettleError = "bank rejected the transfer"
	f.disputes.Mu.Unlock()
	if !f.visibleTo(t, admin.ID, db.RoleAdmin, DisputeFilterActive)[settled.ID] || !f.visibleTo(t, admin.ID, db.RoleAdmin, DisputeFilterAppealWindow)[settled.ID] {
		t.Fatal("a failed payout left the active queue")
	}
}

func alertsTo(events []Event) []uuid.UUID {
	var ids []uuid.UUID
	for _, ev := range eventsOfKind(events, EventDisputeUnassigned) {
		ids = append(ids, ev.UserID)
	}
	sort.Slice(ids, func(i, j int) bool { return ids[i].String() < ids[j].String() })
	return ids
}

func sameIDs(got []uuid.UUID, want ...uuid.UUID) bool {
	sort.Slice(want, func(i, j int) bool { return want[i].String() < want[j].String() })
	if len(got) != len(want) {
		return false
	}
	for i := range got {
		if got[i] != want[i] {
			return false
		}
	}
	return true
}

func TestUnassignedCaseAlertsStaffOnceAfterFourHours(t *testing.T) {
	f := newReturnFixture(t)
	events := recordEvents(f)
	mediator := f.staff(t, "m1@example.com", db.RoleMediator, 0)
	senior := f.staff(t, "s1@example.com", db.RoleSeniorMediator, 0)
	admin := f.staff(t, "a1@example.com", db.RoleAdmin, 0)
	f.staff(t, "h1@example.com", db.RoleSupport, 0)
	f.staff(t, "m9@example.com", db.RoleMediator, 0).IsSuspended = true
	d := f.extraCase(t, db.DisputeStatusAdminMediation, "not_as_described")

	start := time.Now()
	f.disputes.SweepDisputes(f.ctx, start)
	since := f.disputes.DisputesByID[d.ID].Staff.UnassignedSince
	if since == nil || !since.Equal(start) {
		t.Fatalf("clock = %v, want the sweep time", since)
	}
	if q := f.disputes.QueueSummary(f.ctx, f.disputes.DisputesByID[d.ID]); q.UnassignedSince == nil {
		t.Fatal("the queue doesn't say how long it's been unassigned")
	}
	f.disputes.SweepDisputes(f.ctx, start.Add(UnassignedAlertAfter-time.Minute))
	if n := len(alertsTo(events())); n != 0 {
		t.Fatalf("%d alerts before 4 hours", n)
	}
	if !f.disputes.SweepDisputes(f.ctx, start.Add(UnassignedAlertAfter+time.Minute)) {
		t.Fatal("the alert sweep reported no change")
	}
	if got := alertsTo(events()); !sameIDs(got, mediator.ID, senior.ID, admin.ID) {
		t.Fatalf("alerted %v, want the active mediator, senior and admin", got)
	}
	f.disputes.SweepDisputes(f.ctx, start.Add(UnassignedAlertAfter+time.Hour))
	if n := len(alertsTo(events())); n != 3 {
		t.Fatalf("%d alerts after a second sweep, want the 3 from before", n)
	}

	// Taking the case stops the clock; giving it up as an escalation starts
	// a new spell that only seniors and admins hear about.
	if _, err := f.disputes.ClaimDispute(f.ctx, d.ID, mediator.ID, db.RoleMediator); err != nil {
		t.Fatal(err)
	}
	if st := f.disputes.DisputesByID[d.ID].Staff; st.UnassignedSince != nil || st.UnassignedAlertedAt != nil {
		t.Fatalf("clock kept after the case was taken: %+v", st)
	}
	if _, err := f.disputes.Escalate(f.ctx, d.ID, mediator.ID, db.RoleMediator, EscalateInput{Reason: EscalateFraud}); err != nil {
		t.Fatal(err)
	}
	again := f.disputes.DisputesByID[d.ID].Staff.UnassignedSince
	if again == nil {
		t.Fatal("escalating didn't start the clock")
	}
	f.disputes.SweepDisputes(f.ctx, again.Add(UnassignedAlertAfter+time.Minute))
	if got := alertsTo(events()); len(got) != 5 {
		t.Fatalf("alerts = %d, want 3 + the senior and the admin", len(got))
	}
	for _, ev := range eventsOfKind(events(), EventDisputeUnassigned)[3:] {
		if ev.UserID == mediator.ID || ev.Reason != "needs_senior" || ev.DisputeID != d.ID || ev.Order == nil {
			t.Fatalf("senior alert = %+v", ev)
		}
	}
}

func TestUnassignedClockWaitsForStaff(t *testing.T) {
	f := newReturnFixture(t)
	// Waiting on the seller isn't waiting on staff.
	d := f.extraCase(t, db.DisputeStatusSellerReview, "not_as_described")
	f.disputes.SweepDisputes(f.ctx, time.Now())
	if st := f.disputes.DisputesByID[d.ID].Staff; st != nil && st.UnassignedSince != nil {
		t.Fatal("a case waiting on the seller started the unassigned clock")
	}
}

func TestChangingAStaffRole(t *testing.T) {
	f := newReturnFixture(t)
	roleEvents := NewEvents()
	var changes []Event
	roleEvents.Listen(func(ev Event) { changes = append(changes, ev) })
	f.auth.SetEvents(roleEvents)
	admin := f.staff(t, "a1@example.com", db.RoleAdmin, 0)
	admin2 := f.staff(t, "a2@example.com", db.RoleAdmin, 0)
	m := f.staff(t, "m1@example.com", db.RoleMediator, 250000)
	s := f.staff(t, "s1@example.com", db.RoleSeniorMediator, 0)

	if _, _, err := f.auth.SetStaffRole(f.ctx, admin.ID, admin.ID, db.RoleSupport); !errors.Is(err, ErrOwnRole) {
		t.Fatalf("own role: %v", err)
	}
	if _, _, err := f.auth.SetStaffRole(f.ctx, admin.ID, admin2.ID, db.RoleMediator); !errors.Is(err, ErrAdminRoleFixed) {
		t.Fatalf("another admin: %v", err)
	}
	if _, _, err := f.auth.SetStaffRole(f.ctx, admin.ID, m.ID, db.RoleMediator); !errors.Is(err, ErrSameRole) {
		t.Fatalf("same role: %v", err)
	}
	if _, _, err := f.auth.SetStaffRole(f.ctx, admin.ID, f.buyer.ID, db.RoleMediator); !errors.Is(err, ErrStaffNotFound) {
		t.Fatalf("a customer: %v", err)
	}
	if _, _, err := f.auth.SetStaffRole(f.ctx, admin.ID, m.ID, db.RoleAdmin); !errors.Is(err, ErrInvalidStaffRole) {
		t.Fatalf("made admin: %v", err)
	}
	if _, err := ChangeableStaffRole("Senior_Mediator "); err != nil {
		t.Fatal(err)
	}

	// Promotion: nothing goes back; the new senior sees senior-only cases.
	seniorOnly := f.extraCase(t, db.DisputeStatusAdminMediation, "counterfeit")
	member, old, err := f.auth.SetStaffRole(f.ctx, admin.ID, m.ID, db.RoleSeniorMediator)
	if err != nil || old != db.RoleMediator || member.Role != db.RoleSeniorMediator || member.RulingLimit != 0 || m.RulingLimit != 0 {
		t.Fatalf("promotion: %v %s %+v", err, old, member)
	}
	if n := f.disputes.ReturnCasesAfterRoleChange(f.ctx, m.ID, db.RoleSeniorMediator); n != 0 {
		t.Fatalf("promotion returned %d cases", n)
	}
	if !f.visibleTo(t, m.ID, member.Role, "")[seniorOnly.ID] {
		t.Fatal("the new senior doesn't see senior-only cases")
	}
	if len(changes) != 1 || changes[0].Kind != EventStaffRoleChanged || changes[0].UserID != m.ID ||
		changes[0].Item != string(db.RoleMediator) || changes[0].Reason != string(db.RoleSeniorMediator) {
		t.Fatalf("role events = %+v", changes)
	}

	// Demotion: the senior-only case goes back, the ordinary one stays.
	ordinary := f.extraCase(t, db.DisputeStatusAdminMediation, "not_as_described")
	decided := f.extraCase(t, db.DisputeStatusResolved, "counterfeit")
	for _, id := range []uuid.UUID{seniorOnly.ID, ordinary.ID} {
		if _, err := f.disputes.AssignDispute(f.ctx, id, s.ID); err != nil {
			t.Fatal(err)
		}
	}
	f.disputes.DisputesByID[decided.ID].AssignedAdminID = &s.ID
	member, _, err = f.auth.SetStaffRole(f.ctx, admin.ID, s.ID, db.RoleMediator)
	if err != nil || member.RulingLimit != DefaultRulingLimit || s.RulingLimit != DefaultRulingLimit {
		t.Fatalf("demotion: %v %+v", err, member)
	}
	if n := f.disputes.ReturnCasesAfterRoleChange(f.ctx, s.ID, db.RoleMediator); n != 1 {
		t.Fatalf("demotion returned %d cases, want the senior-only one", n)
	}
	back := f.disputes.DisputesByID[seniorOnly.ID]
	if back.AssignedAdminID != nil || back.Staff == nil || back.Staff.UnassignedSince == nil ||
		!f.hasTimeline(seniorOnly.ID, "CASE_UNASSIGNED", RoleChangeReturnNote) {
		t.Fatalf("senior-only case after demotion: %+v", back)
	}
	if got := f.disputes.DisputesByID[ordinary.ID].AssignedAdminID; got == nil || *got != s.ID {
		t.Fatal("the ordinary case was taken from the demoted mediator")
	}
	if got := f.disputes.DisputesByID[decided.ID].AssignedAdminID; got == nil || *got != s.ID {
		t.Fatal("a decided case was returned")
	}

	// To support: every open case goes back; the ruling limit is cleared.
	member, _, err = f.auth.SetStaffRole(f.ctx, admin.ID, s.ID, db.RoleSupport)
	if err != nil || member.RulingLimit != 0 || s.RulingLimit != 0 {
		t.Fatalf("to support: %v %+v", err, member)
	}
	if n := f.disputes.ReturnCasesAfterRoleChange(f.ctx, s.ID, db.RoleSupport); n != 1 {
		t.Fatalf("to support returned %d cases, want 1", n)
	}
	// A limit already stored is kept when someone becomes a mediator again.
	s.RulingLimit = 300000
	if member, _, err = f.auth.SetStaffRole(f.ctx, admin.ID, s.ID, db.RoleMediator); err != nil || member.RulingLimit != 300000 {
		t.Fatalf("back to mediator: %v %+v", err, member)
	}
}

func TestProposedRulingStaysWhenItsMediatorLeavesTheCase(t *testing.T) {
	f := newReturnFixture(t)
	admin := f.staff(t, "a1@example.com", db.RoleAdmin, 0)
	m := f.staff(t, "m1@example.com", db.RoleMediator, 200000) // the phone is 300,000
	d := f.inMediation(t, m.ID)
	if _, err := f.disputes.IssueMediationVerdict(f.ctx, d.ID, m.ID, db.RoleMediator, partialRuling); err != nil {
		t.Fatal(err)
	}
	if _, _, err := f.auth.SetStaffRole(f.ctx, admin.ID, m.ID, db.RoleSupport); err != nil {
		t.Fatal(err)
	}
	if n := f.disputes.ReturnCasesAfterRoleChange(f.ctx, m.ID, db.RoleSupport); n != 1 {
		t.Fatalf("returned %d", n)
	}
	stored := f.disputes.DisputesByID[d.ID]
	if stored.Staff.ProposedRuling == nil || stored.AssignedAdminID != nil {
		t.Fatalf("after the change: %+v", stored.Staff)
	}
	if q := f.disputes.QueueSummary(f.ctx, stored); !q.NeedsSenior || !strings.Contains(q.Stage, "senior") || q.UnassignedSince == nil {
		t.Fatalf("queue = %+v", q)
	}
}
