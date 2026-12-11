package services

import (
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

func TestDisputeQueueRowShowsTheRealCase(t *testing.T) {
	f := newReturnFixture(t)
	dispute := f.disputed(t)

	got := f.disputes.QueueSummary(f.ctx, dispute)
	if got.Gadget == "" || got.Gadget == "Gadget" {
		t.Fatalf("gadget = %q, want the listing's brand and model", got.Gadget)
	}
	if got.AmountHeld != f.order.TotalAmount || got.AmountHeld <= 0 {
		t.Fatalf("amount held = %v, want the order total %v", got.AmountHeld, f.order.TotalAmount)
	}
	if got.Currency != "NGN" || got.Issue != "Not as described" {
		t.Fatalf("currency %q, issue %q", got.Currency, got.Issue)
	}
	if got.BuyerName == "" || got.SellerName == "" || got.SellerName == "Seller" {
		t.Fatalf("parties = %q / %q, want real names", got.BuyerName, got.SellerName)
	}
	if got.WaitingOn != WaitingOnSeller || got.Stage != "Waiting for the seller" || got.DueAt == nil {
		t.Fatalf("stage = %+v, want waiting for the seller with a deadline", got)
	}
	if left := time.Until(*got.DueAt); left < 23*time.Hour || left > SellerResponseWindow {
		t.Fatalf("due in %v, want about 24 hours", left)
	}

	// Past the deadline the case goes to a mediator and says why.
	if !f.disputes.SweepDisputes(f.ctx, time.Now().Add(SellerResponseWindow+time.Minute)) {
		t.Fatal("sweep moved nothing")
	}
	moved, err := f.disputes.GetDisputeByID(f.ctx, dispute.ID)
	if err != nil {
		t.Fatal(err)
	}
	got = f.disputes.QueueSummary(f.ctx, moved)
	if got.WaitingOn != WaitingOnStaff || got.Stage != "Needs a decision (seller didn't answer)" ||
		got.DueAt == nil || !got.DueAt.Equal(moved.CreatedAt.Add(CaseDecisionWindow)) {
		t.Fatalf("after the deadline: %+v", got)
	}
}

func TestActiveFilterLeavesOutResolvedCases(t *testing.T) {
	f := newReturnFixture(t)
	dispute := f.disputed(t)
	admin := uuid.New()

	active, total, err := f.disputes.ListDisputesForStaff(f.ctx, admin, db.RoleAdmin, DisputeFilterActive, 1, 100)
	if err != nil || total != 1 || len(active) != 1 {
		t.Fatalf("active = %d (total %d, err %v), want the open case", len(active), total, err)
	}

	f.disputes.Mu.Lock()
	f.disputes.DisputesByID[dispute.ID].Status = db.DisputeStatusResolved
	f.disputes.Mu.Unlock()
	if _, total, _ := f.disputes.ListDisputesForStaff(f.ctx, admin, db.RoleAdmin, DisputeFilterActive, 1, 100); total != 0 {
		t.Fatalf("a resolved case is still active (%d)", total)
	}
	if _, total, _ := f.disputes.ListDisputesForStaff(f.ctx, admin, db.RoleAdmin, "", 1, 100); total != 1 {
		t.Fatalf("without the filter the resolved case must still be listed (%d)", total)
	}
}
