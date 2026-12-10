package services

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// A staff member can't decide on their own money: the buyer or seller on a
// return cost, the owner of a refund.
func TestStaffCantDecideOnTheirOwnReturnCostOrRefund(t *testing.T) {
	f, _, _, d := returnCostFixture(t)
	d.ReturnStage = db.ReturnStageShipped
	cost, err := f.payments.ClaimReturnCost(f.ctx, f.buyer.ID, d.ID, ClaimReturnCostInput{Amount: 6500, ReceiptKeys: []string{receiptKey(f.buyer.ID)}})
	if err != nil {
		t.Fatal(err)
	}
	for name, self := range map[string]uuid.UUID{"buyer": f.buyer.ID, "seller": f.seller.ID} {
		if _, err := f.payments.DecideReturnCost(f.ctx, self, cost.ID, DecideReturnCostInput{Notes: "Receipt is from a different route"}); !errors.Is(err, ErrSelfReview) {
			t.Errorf("%s deciding their own return cost = %v, want the self-review refusal", name, err)
		}
		if _, err := f.payments.WaiveReturnCost(self, cost.ID, "Paid outside Scrowpoint already"); !errors.Is(err, ErrSelfReview) {
			t.Errorf("%s waiving their own return cost = %v, want the self-review refusal", name, err)
		}
	}
	if got := f.payments.returnCosts[cost.ID]; got.Status != db.ReturnCostClaimed || got.DecidedBy != nil {
		t.Fatalf("a refused decision changed the cost: %+v", got)
	}
	if _, err := f.payments.DecideReturnCost(f.ctx, uuid.New(), cost.ID, DecideReturnCostInput{Notes: "Receipt is from a different route"}); err != nil {
		t.Fatalf("another admin deciding: %v", err)
	}

	refund := &db.Refund{ID: uuid.New(), BuyerID: f.buyer.ID, Status: db.RefundStatusFailed}
	f.payments.refunds[refund.ID] = refund
	if _, err := f.payments.RetryRefund(f.buyer.ID, refund.ID); !errors.Is(err, ErrSelfReview) || refund.Status != db.RefundStatusFailed {
		t.Fatalf("retrying your own refund = %v (status %s), want the self-review refusal", err, refund.Status)
	}
	if _, err := f.payments.RetryRefund(uuid.New(), refund.ID); err != nil {
		t.Fatalf("another admin retrying: %v", err)
	}
}

// A report you made, or that is about you, is decided by someone else.
func TestStaffCantResolveAReportAboutThemselvesOrByThemselves(t *testing.T) {
	f := newAdminUsersFixture(t)
	byBuyer := f.report(t, f.buyer.ID, db.ReportTargetListing, f.listing.ID)
	aboutSeller := f.report(t, f.buyer.ID, db.ReportTargetUser, f.seller.ID)
	in := ResolveReportInput{Action: ReportActionDismiss, Notes: "Nothing wrong here"}
	if _, err := f.moderation.ResolveReport(context.Background(), f.buyer.ID, byBuyer.ID, in); !errors.Is(err, ErrSelfReview) {
		t.Errorf("deciding your own report = %v, want the self-review refusal", err)
	}
	if _, err := f.moderation.ResolveReport(context.Background(), f.seller.ID, aboutSeller.ID, in); !errors.Is(err, ErrSelfReview) {
		t.Errorf("deciding a report about you = %v, want the self-review refusal", err)
	}
	if _, err := f.moderation.ResolveReport(context.Background(), f.admin.ID, aboutSeller.ID, in); err != nil {
		t.Errorf("another admin deciding: %v", err)
	}
}

// A staff member who is the buyer or seller on an order can't escalate,
// read, rule on or take the dispute, and is never assigned it.
func TestStaffCantHandleADisputeOnTheirOwnOrder(t *testing.T) {
	f := newReturnFixture(t)
	mediator := f.staff(t, "own-m@example.com", db.RoleMediator, 0)
	d := f.inMediation(t, mediator.ID)

	// The buyer on the order is staff too (admin) and tries every door.
	f.buyer.Role = db.RoleAdmin
	if _, err := f.disputes.Escalate(f.ctx, d.ID, f.buyer.ID, db.RoleAdmin, EscalateInput{Reason: "fraud"}); !errors.Is(err, ErrSelfReview) {
		t.Errorf("escalating your own dispute = %v, want the self-review refusal", err)
	}
	if f.disputes.CanStaffAccessDispute(d.ID, f.buyer.ID, db.RoleAdmin) {
		t.Error("the buyer, as an admin, can open staff evidence on their own dispute")
	}
	if !f.disputes.CanStaffAccessDispute(d.ID, uuid.New(), db.RoleAdmin) {
		t.Error("another admin lost access")
	}
	if _, err := f.disputes.IssueMediationVerdict(f.ctx, d.ID, f.buyer.ID, db.RoleAdmin, partialRuling); !errors.Is(err, ErrDisputeForbidden) {
		t.Errorf("ruling on your own dispute = %v, want forbidden", err)
	}
	for _, party := range []uuid.UUID{f.buyer.ID, f.seller.ID} {
		if _, err := f.disputes.AssignDispute(f.ctx, d.ID, party); err == nil {
			t.Errorf("a case was assigned to its own party %s", party)
		}
	}
	if got := f.disputes.DisputesByID[d.ID].AssignedAdminID; got == nil || *got != mediator.ID {
		t.Errorf("assignee = %v, want the mediator unchanged", got)
	}
}
