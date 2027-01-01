package services

import (
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// staff signs up a staff member with role (and a ruling limit).
func (f *returnFixture) staff(t *testing.T, email string, role db.UserRole, limit float64) *db.User {
	t.Helper()
	u, err := f.auth.SignUp(f.ctx, SignUpInput{Email: email, Password: "test-pass-123456", Name: "Staff " + email, Role: role})
	if err != nil {
		t.Fatalf("SignUp %s: %v", email, err)
	}
	u.RulingLimit = limit
	return u
}

// inMediation is a disputed order waiting for a decision, assigned to
// assignee.
func (f *returnFixture) inMediation(t *testing.T, assignee uuid.UUID) *db.Dispute {
	t.Helper()
	d := f.disputed(t)
	f.disputes.DisputesByID[d.ID].Status = db.DisputeStatusAdminMediation
	if _, err := f.disputes.AssignDispute(f.ctx, d.ID, assignee); err != nil {
		t.Fatal(err)
	}
	return d
}

var partialRuling = DisputeVerdictInput{Outcome: db.MediationOutcomeSplit, Notes: "Battery below what was listed", RefundAmount: 70000}

func TestRulingAboveTheLimitWaitsForASenior(t *testing.T) {
	f := newReturnFixture(t)
	events := recordEvents(f)
	mediator := f.staff(t, "m1@example.com", db.RoleMediator, 200000) // the phone is 300,000
	senior := f.staff(t, "s1@example.com", db.RoleSeniorMediator, 0)
	senior2 := f.staff(t, "s2@example.com", db.RoleSeniorMediator, 0)
	other := f.staff(t, "m2@example.com", db.RoleMediator, 0)
	d := f.inMediation(t, mediator.ID)

	proposed, err := f.disputes.IssueMediationVerdict(f.ctx, d.ID, mediator.ID, db.RoleMediator, partialRuling)
	if err != nil {
		t.Fatal(err)
	}
	if proposed.Status != db.DisputeStatusAdminMediation || proposed.MediationOutcome != nil ||
		proposed.Staff == nil || proposed.Staff.ProposedRuling == nil || proposed.Staff.ProposedRuling.By != mediator.ID {
		t.Fatalf("proposal = %+v staff %+v", proposed, proposed.Staff)
	}
	if n := len(eventsOfKind(events(), EventDisputeRuled)); n != 0 {
		t.Fatalf("%d ruled events before approval", n)
	}
	if _, err := f.disputes.IssueMediationVerdict(f.ctx, d.ID, mediator.ID, db.RoleMediator, partialRuling); !errors.Is(err, ErrRulingAwaitingApproval) {
		t.Fatalf("second proposal: %v", err)
	}
	if q := f.disputes.QueueSummary(f.ctx, f.disputes.DisputesByID[d.ID]); !q.NeedsSenior || q.Stage != "Ruling waiting for a senior's approval" {
		t.Fatalf("queue = %+v", q)
	}
	if _, err := f.disputes.ReviewRuling(f.ctx, d.ID, other.ID, db.RoleMediator, RulingReviewInput{Approve: true}); !errors.Is(err, ErrDisputeForbidden) {
		t.Fatalf("a mediator approved: %v", err)
	}
	if _, err := f.disputes.ReviewRuling(f.ctx, d.ID, senior.ID, db.RoleSeniorMediator, RulingReviewInput{}); err == nil {
		t.Fatal("sent back without a note")
	}

	back, err := f.disputes.ReviewRuling(f.ctx, d.ID, senior.ID, db.RoleSeniorMediator, RulingReviewInput{Note: "Check the battery photo again"})
	if err != nil {
		t.Fatal(err)
	}
	if back.Staff.ProposedRuling != nil || back.Staff.SentBackNote == "" {
		t.Fatalf("sent back = %+v", back.Staff)
	}
	if _, err := f.disputes.IssueMediationVerdict(f.ctx, d.ID, mediator.ID, db.RoleMediator, partialRuling); err != nil {
		t.Fatal(err)
	}
	approved, err := f.disputes.ReviewRuling(f.ctx, d.ID, senior.ID, db.RoleSeniorMediator, RulingReviewInput{Approve: true})
	if err != nil {
		t.Fatal(err)
	}
	if approved.Status != db.DisputeStatusResolved || *approved.VerdictIssuedBy != mediator.ID ||
		approved.Staff.RulingApprovedBy == nil || *approved.Staff.RulingApprovedBy != senior.ID || approved.RulingSettlesAt == nil {
		t.Fatalf("approved = %+v staff %+v", approved, approved.Staff)
	}
	if n := len(eventsOfKind(events(), EventDisputeRuled)); n != 2 {
		t.Fatalf("%d ruled events after approval", n)
	}

	// The appeal of an approved ruling goes to a different senior.
	appeal, err := f.disputes.SubmitAppeal(f.ctx, d.ID, f.seller.ID, AppealInput{Reason: "The battery was 97% when I packed it"})
	if err != nil {
		t.Fatal(err)
	}
	if got := f.disputes.DisputesByID[d.ID].AssignedAdminID; got != nil {
		t.Fatalf("the case stayed with whoever ruled: %v", got)
	}
	// It can't be given to an ordinary mediator; one who held it anyway
	// (assigned before this rule) still can't decide it.
	if _, err := f.disputes.AssignDispute(f.ctx, d.ID, other.ID); !errors.Is(err, ErrCaseNeedsSenior) {
		t.Fatalf("a senior appeal went to a mediator: %v", err)
	}
	f.disputes.DisputesByID[d.ID].AssignedAdminID = &other.ID
	if _, err := f.disputes.DecideAppeal(f.ctx, appeal.ID, other.ID, db.RoleMediator, AppealDecisionInput{Uphold: true, Notes: "Stands"}); !errors.Is(err, ErrNeedsSenior) {
		t.Fatalf("a mediator decided a senior appeal: %v", err)
	}
	if _, err := f.disputes.DecideAppeal(f.ctx, appeal.ID, senior.ID, db.RoleSeniorMediator, AppealDecisionInput{Uphold: true, Notes: "Stands"}); !errors.Is(err, ErrAppealOwnRuling) {
		t.Fatalf("the approving senior decided the appeal: %v", err)
	}
	if _, err := f.disputes.DecideAppeal(f.ctx, appeal.ID, senior2.ID, db.RoleSeniorMediator, AppealDecisionInput{Uphold: true, Notes: "Stands"}); err != nil {
		t.Fatal(err)
	}
}

func TestSmallRulingIsAppealedToAnotherMediator(t *testing.T) {
	f := newReturnFixture(t)
	m1 := f.staff(t, "m1@example.com", db.RoleMediator, 0)
	m2 := f.staff(t, "m2@example.com", db.RoleMediator, 0)
	d := f.inMediation(t, m1.ID)
	ruled, err := f.disputes.IssueMediationVerdict(f.ctx, d.ID, m1.ID, db.RoleMediator, partialRuling)
	if err != nil || ruled.Status != db.DisputeStatusResolved {
		t.Fatalf("ruling: %v %+v", err, ruled)
	}
	appeal, err := f.disputes.SubmitAppeal(f.ctx, d.ID, f.buyer.ID, AppealInput{Reason: "Seventy thousand doesn't cover the battery"})
	if err != nil {
		t.Fatal(err)
	}
	if f.disputes.AppealNeedsSenior(f.ctx, d.ID) {
		t.Fatal("a mediator's small ruling was sent to a senior")
	}
	// It can't be given back to the mediator who ruled; held anyway (assigned
	// before this rule), they still can't decide it.
	if _, err := f.disputes.AssignDispute(f.ctx, d.ID, m1.ID); !errors.Is(err, ErrAppealOwnRuling) {
		t.Fatalf("the appeal went back to the ruler: %v", err)
	}
	f.disputes.DisputesByID[d.ID].AssignedAdminID = &m1.ID
	if _, err := f.disputes.DecideAppeal(f.ctx, appeal.ID, m1.ID, db.RoleMediator, AppealDecisionInput{Uphold: true, Notes: "Mine"}); !errors.Is(err, ErrAppealOwnRuling) {
		t.Fatalf("own ruling: %v", err)
	}
	if _, err := f.disputes.AssignDispute(f.ctx, d.ID, m2.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.disputes.DecideAppeal(f.ctx, appeal.ID, m2.ID, db.RoleMediator, AppealDecisionInput{Uphold: true, Notes: "A battery costs about that"}); err != nil {
		t.Fatal(err)
	}
}

func TestEscalatedCaseGoesToASenior(t *testing.T) {
	f := newReturnFixture(t)
	mediator := f.staff(t, "m1@example.com", db.RoleMediator, 0)
	senior := f.staff(t, "s1@example.com", db.RoleSeniorMediator, 0)
	d := f.inMediation(t, mediator.ID)
	if _, err := f.disputes.Escalate(f.ctx, d.ID, mediator.ID, db.RoleMediator, EscalateInput{Reason: "other"}); err == nil {
		t.Fatal("escalated as other without a note")
	}
	escalated, err := f.disputes.Escalate(f.ctx, d.ID, mediator.ID, db.RoleMediator, EscalateInput{Reason: "fraud", Note: "The IMEI is on a stolen list"})
	if err != nil {
		t.Fatal(err)
	}
	if escalated.AssignedAdminID != nil || escalated.Staff.EscalationReason != EscalateFraud {
		t.Fatalf("escalated = %+v staff %+v", escalated, escalated.Staff)
	}
	if _, err := f.disputes.Escalate(f.ctx, d.ID, senior.ID, db.RoleSeniorMediator, EscalateInput{Reason: "legal"}); !errors.Is(err, ErrAlreadyEscalated) {
		t.Fatalf("second escalation: %v", err)
	}
	if flags := f.disputes.SeniorFlags(f.ctx, d.ID, time.Now()); len(flags) != 1 || flags[0] != FlagEscalated {
		t.Fatalf("flags = %v", flags)
	}
	// It can't be assigned back to an ordinary mediator; held anyway
	// (assigned before this rule), they can't rule on it.
	if _, err := f.disputes.AssignDispute(f.ctx, d.ID, mediator.ID); !errors.Is(err, ErrCaseNeedsSenior) {
		t.Fatalf("an escalated case went back to a mediator: %v", err)
	}
	f.disputes.DisputesByID[d.ID].AssignedAdminID = &mediator.ID
	if _, err := f.disputes.IssueMediationVerdict(f.ctx, d.ID, mediator.ID, db.RoleMediator, partialRuling); !errors.Is(err, ErrNeedsSenior) {
		t.Fatalf("a mediator ruled on an escalated case: %v", err)
	}
	// A senior sees the whole queue and rules directly, with no limit.
	if list, _, _ := f.disputes.ListDisputesForStaff(f.ctx, senior.ID, db.RoleSeniorMediator, "", 1, 10); len(list) != 1 {
		t.Fatalf("senior sees %d cases", len(list))
	}
	ruled, err := f.disputes.IssueMediationVerdict(f.ctx, d.ID, senior.ID, db.RoleSeniorMediator, partialRuling)
	if err != nil || ruled.Status != db.DisputeStatusResolved || ruled.Staff.RulingByRole != db.RoleSeniorMediator {
		t.Fatalf("senior ruling: %v %+v", err, ruled)
	}
	if !f.disputes.AppealNeedsSenior(f.ctx, d.ID) {
		t.Fatal("the appeal of a senior's ruling doesn't need a senior")
	}
}

func TestRiskyCasesAreFlagged(t *testing.T) {
	f := newReturnFixture(t)
	d := f.disputed(t)
	stored := f.disputes.DisputesByID[d.ID]
	stored.Status = db.DisputeStatusAdminMediation
	now := time.Now()
	if flags := f.disputes.SeniorFlags(f.ctx, d.ID, now); len(flags) != 0 {
		t.Fatalf("a plain case is flagged: %v", flags)
	}
	stored.IssueType = "counterfeit"
	stored.ReturnCheck = &db.ReturnCheck{IMEIMatches: false}
	if flags := f.disputes.SeniorFlags(f.ctx, d.ID, now.Add(CaseDecisionWindow+time.Hour)); len(flags) != 3 {
		t.Fatalf("flags = %v, want counterfeit, IMEI mismatch, overdue", flags)
	}

	// Two more disputes about the same buyer in 90 days make three.
	for i := 0; i < 2; i++ {
		listing := &db.Listing{ID: uuid.New(), SellerID: f.stranger.ID, Status: db.ListingLive, Price: 1000, Currency: "NGN"}
		f.orders.listingService.ListingsByID[listing.ID] = listing
		order, err := f.orders.CreateOrder(f.ctx, f.buyer.ID, CreateOrderInput{ListingID: listing.ID, DeliveryAddress: testShipTo()})
		if err != nil {
			t.Fatal(err)
		}
		id := uuid.New()
		f.disputes.DisputesByID[id] = &db.Dispute{ID: id, OrderID: order.ID, Status: db.DisputeStatusResolved, CreatedAt: now}
	}
	stored.IssueType, stored.ReturnCheck = "not_as_described", nil
	if flags := f.disputes.SeniorFlags(f.ctx, d.ID, now); len(flags) != 1 || flags[0] != FlagRepeatParty {
		t.Fatalf("flags = %v, want repeat party", flags)
	}
}

func TestStaffInvitationCarriesTheRoleAndLimit(t *testing.T) {
	f := newReturnFixture(t)
	admin := uuid.New()
	if _, _, err := f.auth.InviteStaff(f.ctx, admin, "new@example.com", db.RoleMediator, -1); err == nil {
		t.Fatal("a negative limit was accepted")
	}
	token, _, err := f.auth.InviteStaff(f.ctx, admin, "new@example.com", db.RoleMediator, 250000)
	if err != nil {
		t.Fatal(err)
	}
	user, err := f.auth.AcceptMediatorInvitation(f.ctx, token, "New Mediator", "a-long-password-1")
	if err != nil {
		t.Fatal(err)
	}
	if user.Role != db.RoleMediator || RulingLimitOf(user) != 250000 {
		t.Fatalf("user = %s limit %v", user.Role, RulingLimitOf(user))
	}
	token, _, err = f.auth.InviteStaff(f.ctx, admin, "senior@example.com", db.RoleSeniorMediator, 250000)
	if err != nil {
		t.Fatal(err)
	}
	senior, err := f.auth.AcceptMediatorInvitation(f.ctx, token, "New Senior", "a-long-password-2")
	if err != nil || senior.Role != db.RoleSeniorMediator || senior.RulingLimit != 0 {
		t.Fatalf("senior = %+v, %v", senior, err)
	}
	if _, err := f.auth.SetRulingLimit(f.ctx, senior.ID, 100); err == nil {
		t.Fatal("a senior was given a ruling limit")
	}
	if m, err := f.auth.SetRulingLimit(f.ctx, user.ID, 0); err != nil || m.RulingLimit != DefaultRulingLimit {
		t.Fatalf("reset to default: %+v %v", m, err)
	}
}
