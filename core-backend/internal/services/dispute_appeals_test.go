package services

import (
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// ruled opens a dispute, sends it to a mediator and rules a partial refund.
func ruled(t *testing.T, f *returnFixture) (*db.Dispute, uuid.UUID) {
	t.Helper()
	dispute := f.disputed(t)
	f.disputes.DisputesByID[dispute.ID].Status = db.DisputeStatusAdminMediation
	mediator := uuid.New()
	if _, err := f.disputes.IssueMediationVerdict(f.ctx, dispute.ID, mediator, db.RoleAdmin,
		DisputeVerdictInput{Outcome: db.MediationOutcomeSplit, Notes: "Crack from delivery", RefundAmount: 70000}); err != nil {
		t.Fatal(err)
	}
	return dispute, mediator
}

func TestUnappealedRulingSettlesAfterTheWindow(t *testing.T) {
	f := newReturnFixture(t)
	events := recordEvents(f)
	dispute, _ := ruled(t, f)
	if ruledEvents := eventsOfKind(events(), EventDisputeRuled); len(ruledEvents) != 2 || ruledEvents[0].ExpiresAt == nil {
		t.Fatalf("ruled events = %+v", ruledEvents)
	}
	check, _ := f.disputes.DeviceCheck(f.ctx, f.order.ID, f.buyer.ID, db.RoleBuyer)
	if !check.Dispute.CanAppeal || check.Dispute.RulingSettlesAt == nil || check.Dispute.MediatorNotes != "Crack from delivery" {
		t.Fatalf("buyer's view = %+v", check.Dispute)
	}
	f.disputes.SweepDisputes(f.ctx, time.Now().Add(AppealWindow-time.Minute))
	if f.orders.OrdersByID[f.order.ID].EscrowState == db.EscrowStateReleasedManual {
		t.Fatal("money moved inside the appeal window")
	}
	f.disputes.SweepDisputes(f.ctx, time.Now().Add(AppealWindow+time.Minute))
	order := f.orders.OrdersByID[f.order.ID]
	if order.BuyerRefundAmount != 70000 || f.disputes.DisputesByID[dispute.ID].RulingSettledAt == nil {
		t.Fatalf("order refund %v", order.BuyerRefundAmount)
	}
	// Settling twice doesn't pay twice.
	if f.disputes.SweepDisputes(f.ctx, time.Now().Add(2*AppealWindow)) {
		t.Error("a second sweep changed something")
	}
	if _, err := f.disputes.SubmitAppeal(f.ctx, dispute.ID, f.seller.ID, AppealInput{Reason: "Too late to appeal this one now"}); !errors.Is(err, ErrAppealClosed) {
		t.Fatalf("appeal after settling: %v", err)
	}
}

func TestAppealHoldsTheMoneyUntilDecided(t *testing.T) {
	f := newReturnFixture(t)
	events := recordEvents(f)
	dispute, mediator := ruled(t, f)
	if _, err := f.disputes.SubmitAppeal(f.ctx, dispute.ID, f.seller.ID, AppealInput{Reason: "too short"}); err == nil {
		t.Fatal("a one-line appeal was accepted")
	}
	if _, err := f.disputes.SubmitAppeal(f.ctx, dispute.ID, f.seller.ID, AppealInput{Reason: "The crack is in the buyer's own photo after a week of use", PhotoKeys: []string{testProofKey(f.buyer.ID)}}); err == nil {
		t.Fatal("an appeal with someone else's photo was accepted")
	}
	appeal, err := f.disputes.SubmitAppeal(f.ctx, dispute.ID, f.seller.ID, AppealInput{
		Reason: "The packing photo shows the screen intact when it left", PhotoKeys: []string{testProofKey(f.seller.ID)},
	})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.disputes.SubmitAppeal(f.ctx, dispute.ID, f.buyer.ID, AppealInput{Reason: "I want to appeal this ruling as well please"}); !errors.Is(err, ErrAppealExists) {
		t.Fatalf("second appeal: %v", err)
	}
	if appealed := eventsOfKind(events(), EventDisputeAppealed); len(appealed) != 2 || appealed[0].Reason != "seller" {
		t.Fatalf("appealed events = %+v", appealed)
	}
	f.disputes.SweepDisputes(f.ctx, time.Now().Add(AppealWindow+time.Hour))
	if f.orders.OrdersByID[f.order.ID].EscrowState == db.EscrowStateReleasedManual {
		t.Fatal("money moved while an appeal waited")
	}
	if q := f.disputes.QueueSummary(f.ctx, f.disputes.DisputesByID[dispute.ID]); q.WaitingOn != WaitingOnStaff || q.DueAt == nil {
		t.Fatalf("queue = %+v", q)
	}

	// The mediator who ruled can't decide it; an overturn needs a new ruling.
	if _, err := f.disputes.DecideAppeal(f.ctx, appeal.ID, mediator, db.RoleMediator, AppealDecisionInput{Uphold: true, Notes: "Mine"}); !errors.Is(err, ErrAppealOwnRuling) {
		t.Fatalf("own ruling: %v", err)
	}
	admin := uuid.New()
	if _, err := f.disputes.DecideAppeal(f.ctx, appeal.ID, admin, db.RoleAdmin, AppealDecisionInput{Notes: "Changed"}); err == nil {
		t.Fatal("overturned without a new ruling")
	}
	got, err := f.disputes.DecideAppeal(f.ctx, appeal.ID, admin, db.RoleAdmin, AppealDecisionInput{
		Notes: "The packing photo shows it left intact", Ruling: &DisputeVerdictInput{Outcome: db.MediationOutcomeReleaseToSeller},
	})
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != db.AppealStatusOverturned || got.NewOutcome == nil || *got.NewOutcome != db.MediationOutcomeReleaseToSeller {
		t.Fatalf("appeal = %+v", got)
	}
	d := f.disputes.DisputesByID[dispute.ID]
	order := f.orders.OrdersByID[f.order.ID]
	if d.Status != db.DisputeStatusResolved || *d.MediationOutcome != db.MediationOutcomeReleaseToSeller || d.RulingSettledAt == nil ||
		order.BuyerRefundAmount != 0 || order.EscrowState != db.EscrowStateReleasedManual {
		t.Fatalf("dispute %s outcome %s order %s refund %v", d.Status, *d.MediationOutcome, order.EscrowState, order.BuyerRefundAmount)
	}
	if decided := eventsOfKind(events(), EventDisputeAppealDecided); len(decided) != 2 || decided[0].Reason != "overturned" {
		t.Fatalf("decided events = %+v", decided)
	}
	if _, err := f.disputes.DecideAppeal(f.ctx, appeal.ID, admin, db.RoleAdmin, AppealDecisionInput{Uphold: true, Notes: "Again"}); !errors.Is(err, ErrAppealDecided) {
		t.Fatalf("deciding twice: %v", err)
	}
}

func TestUpheldAppealPaysOutAsRuled(t *testing.T) {
	f := newReturnFixture(t)
	dispute, _ := ruled(t, f)
	appeal, err := f.disputes.SubmitAppeal(f.ctx, dispute.ID, f.buyer.ID, AppealInput{Reason: "Seventy thousand doesn't cover a new screen"})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.disputes.DecideAppeal(f.ctx, appeal.ID, uuid.New(), db.RoleAdmin, AppealDecisionInput{Uphold: true, Notes: "A screen costs about that"}); err != nil {
		t.Fatal(err)
	}
	if order := f.orders.OrdersByID[f.order.ID]; order.BuyerRefundAmount != 70000 {
		t.Fatalf("refund %v", order.BuyerRefundAmount)
	}
}

func TestAgreedSettlementCantBeAppealed(t *testing.T) {
	f := newReturnFixture(t)
	dispute := f.disputed(t)
	if _, err := f.disputes.OfferPartialRefund(f.ctx, dispute.ID, f.seller.ID, OfferInput{Amount: 50000}); err != nil {
		t.Fatal(err)
	}
	if _, err := f.disputes.AnswerOffer(f.ctx, dispute.ID, f.buyer.ID, AnswerOfferInput{Accept: true}); err != nil {
		t.Fatal(err)
	}
	if _, err := f.disputes.SubmitAppeal(f.ctx, dispute.ID, f.buyer.ID, AppealInput{Reason: "I changed my mind about the offer"}); !errors.Is(err, ErrAppealClosed) {
		t.Fatalf("appeal of an agreed settlement: %v", err)
	}
}

// adminRuledAndAppealed has admin rule a partial refund and the seller appeal.
func adminRuledAndAppealed(t *testing.T, f *returnFixture, admin *db.User) *db.Appeal {
	t.Helper()
	d := f.inMediation(t, admin.ID)
	if _, err := f.disputes.IssueMediationVerdict(f.ctx, d.ID, admin.ID, db.RoleAdmin, partialRuling); err != nil {
		t.Fatal(err)
	}
	appeal, err := f.disputes.SubmitAppeal(f.ctx, d.ID, f.seller.ID, AppealInput{Reason: "The battery was 97% when I packed it"})
	if err != nil {
		t.Fatal(err)
	}
	return appeal
}

var upholdIt = AppealDecisionInput{Uphold: true, Notes: "The ruling stands"}

func TestAdminCantDecideTheirOwnRulingsAppealWhenSomeoneElseCan(t *testing.T) {
	for _, other := range []db.UserRole{db.RoleAdmin, db.RoleSeniorMediator} {
		f := newReturnFixture(t)
		admin := f.staff(t, "a1@example.com", db.RoleAdmin, 0)
		second := f.staff(t, "a2@example.com", other, 0)
		appeal := adminRuledAndAppealed(t, f, admin)
		if !f.disputes.CanDecideAppeal(f.ctx, appeal.DisputeID, second.ID, other) || f.disputes.CanDecideAppeal(f.ctx, appeal.DisputeID, admin.ID, db.RoleAdmin) {
			t.Fatalf("%s: canDecide wrong for the other person or the ruler", other)
		}
		if _, err := f.disputes.DecideAppeal(f.ctx, appeal.ID, admin.ID, db.RoleAdmin, upholdIt); !errors.Is(err, ErrAppealOwnRuling) {
			t.Fatalf("%s: the ruling admin decided it: %v", other, err)
		}
		if f.disputes.AppealFor(appeal.DisputeID).DecidedAt != nil {
			t.Fatalf("%s: the refused appeal was marked decided", other)
		}
		got, err := f.disputes.DecideAppeal(f.ctx, appeal.ID, second.ID, other, upholdIt)
		if err != nil || got.SelfDecided {
			t.Fatalf("%s: other person: %v %+v", other, err, got)
		}
	}
}

func TestSoleAdminDecidesTheirOwnRulingsAppealAndItIsRecorded(t *testing.T) {
	f := newReturnFixture(t)
	admin := f.staff(t, "a1@example.com", db.RoleAdmin, 0)
	// Nobody else counts: a mediator, a suspended admin and a suspended senior mediator can't decide appeals.
	f.staff(t, "m1@example.com", db.RoleMediator, 0)
	f.staff(t, "a2@example.com", db.RoleAdmin, 0).IsSuspended = true
	f.staff(t, "s1@example.com", db.RoleSeniorMediator, 0).IsSuspended = true
	appeal := adminRuledAndAppealed(t, f, admin)
	if !f.disputes.CanDecideAppeal(f.ctx, appeal.DisputeID, admin.ID, db.RoleAdmin) {
		t.Fatal("the only admin can't decide")
	}
	got, err := f.disputes.DecideAppeal(f.ctx, appeal.ID, admin.ID, db.RoleAdmin, upholdIt)
	if err != nil || !got.SelfDecided || got.Status != db.AppealStatusUpheld {
		t.Fatalf("sole admin: %v %+v", err, got)
	}
	if !f.disputes.AppealFor(appeal.DisputeID).SelfDecided {
		t.Fatal("the stored appeal isn't flagged")
	}
	found := false
	timeline, _ := f.disputes.GetTimeline(f.ctx, appeal.DisputeID)
	for _, item := range timeline {
		found = found || item.Action == "APPEAL_SELF_DECIDED"
	}
	if !found {
		t.Fatal("the case history doesn't say it was decided by the same person")
	}
}

func TestAdminWhoApprovedTheRulingCantDecideItsAppeal(t *testing.T) {
	f := newReturnFixture(t)
	f.staff(t, "a1@example.com", db.RoleAdmin, 0)
	admin2 := f.staff(t, "a2@example.com", db.RoleAdmin, 0)
	appeal := adminRuledAndAppealed(t, f, admin2)
	d := f.disputes.DisputesByID[appeal.DisputeID]
	d.Staff = &db.DisputeStaffState{RulingApprovedBy: &admin2.ID}
	d.VerdictIssuedBy = nil
	if _, err := f.disputes.DecideAppeal(f.ctx, appeal.ID, admin2.ID, db.RoleAdmin, upholdIt); !errors.Is(err, ErrAppealOwnRuling) {
		t.Fatalf("approver: %v", err)
	}
}
