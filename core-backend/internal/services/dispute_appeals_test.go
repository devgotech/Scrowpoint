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
	if _, err := f.disputes.DecideAppeal(f.ctx, appeal.ID, mediator, db.RoleMediator, AppealDecisionInput{Uphold: true, Notes: "Mine"}); !errors.Is(err, ErrDisputeForbidden) {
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
