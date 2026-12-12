package services

import (
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// RulingDueAt must agree with overdueLocked: a case is overdue exactly when
// now is past its ruling deadline, and has no deadline when it can't be.
func TestRulingDueAtMatchesOverdue(t *testing.T) {
	opened := time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)
	cases := []struct {
		name    string
		dispute db.Dispute
		wantDue bool
	}{
		{"waiting on a decision", db.Dispute{Status: db.DisputeStatusAdminMediation, CreatedAt: opened}, true},
		{"offer pending", db.Dispute{Status: db.DisputeStatusAdminMediation, CreatedAt: opened,
			Offer: &db.PartialRefundOffer{Status: db.OfferPending, ExpiresAt: opened.Add(48 * time.Hour)}}, false},
		{"awaiting return", db.Dispute{Status: db.DisputeStatusAdminMediation, CreatedAt: opened, ReturnStage: db.ReturnStageAwaitingReturn}, false},
		{"return shipped", db.Dispute{Status: db.DisputeStatusAdminMediation, CreatedAt: opened, ReturnStage: db.ReturnStageShipped}, false},
		{"seller review", db.Dispute{Status: db.DisputeStatusSellerReview, CreatedAt: opened}, false},
		{"resolved", db.Dispute{Status: db.DisputeStatusResolved, CreatedAt: opened}, false},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			due := RulingDueAt(&tc.dispute)
			if (due != nil) != tc.wantDue {
				t.Fatalf("RulingDueAt = %v, want a deadline: %v", due, tc.wantDue)
			}
			if due == nil {
				if overdueLocked(&tc.dispute, nil, opened.Add(30*24*time.Hour)) {
					t.Fatal("overdue with no ruling deadline")
				}
				return
			}
			if want := opened.Add(CaseDecisionWindow); !due.Equal(want) {
				t.Fatalf("RulingDueAt = %v, want %v", due, want)
			}
			if overdueLocked(&tc.dispute, nil, due.Add(-time.Minute)) {
				t.Fatal("overdue before the deadline")
			}
			if !overdueLocked(&tc.dispute, nil, due.Add(time.Minute)) {
				t.Fatal("not overdue after the deadline")
			}
		})
	}
	if RulingDueAt(nil) != nil {
		t.Fatal("nil dispute should have no deadline")
	}
}

// The buyer and the seller are told the same decision date staff see, only
// while the case is waiting on a mediator's decision.
func TestDeviceCheckGivesPartiesTheRulingDueDate(t *testing.T) {
	f := newReturnFixture(t)
	dispute := f.disputed(t)

	for _, p := range []struct {
		name string
		id   uuid.UUID
		role db.UserRole
	}{{"buyer", f.buyer.ID, db.RoleBuyer}, {"seller", f.seller.ID, db.RoleSeller}} {
		check, err := f.disputes.DeviceCheck(f.ctx, f.order.ID, p.id, p.role)
		if err != nil {
			t.Fatal(err)
		}
		if check.Dispute.RulingDueAt != nil {
			t.Fatalf("%s sees a ruling date while the seller hasn't answered: %v", p.name, check.Dispute.RulingDueAt)
		}
	}

	if _, err := f.disputes.RespondToDispute(f.ctx, dispute.ID, f.seller.ID, SellerResponseInput{Decision: DecisionContest, Notes: "It worked when I packed it."}); err != nil {
		t.Fatal(err)
	}
	d, err := f.disputes.GetDisputeByID(f.ctx, dispute.ID)
	if err != nil {
		t.Fatal(err)
	}
	want := RulingDueAt(d)
	if want == nil {
		t.Fatal("staff have no ruling date for a case waiting on a decision")
	}
	for _, p := range []struct {
		name string
		id   uuid.UUID
		role db.UserRole
	}{{"buyer", f.buyer.ID, db.RoleBuyer}, {"seller", f.seller.ID, db.RoleSeller}} {
		check, err := f.disputes.DeviceCheck(f.ctx, f.order.ID, p.id, p.role)
		if err != nil {
			t.Fatal(err)
		}
		if got := check.Dispute.RulingDueAt; got == nil || !got.Equal(*want) {
			t.Fatalf("%s's ruling date = %v, want %v", p.name, got, want)
		}
	}

	// A pending offer means the wait is on the buyer, not a mediator.
	if _, err := f.disputes.OfferPartialRefund(f.ctx, dispute.ID, f.seller.ID, OfferInput{Amount: 5000}); err != nil {
		t.Fatal(err)
	}
	check, err := f.disputes.DeviceCheck(f.ctx, f.order.ID, f.buyer.ID, db.RoleBuyer)
	if err != nil {
		t.Fatal(err)
	}
	if check.Dispute.RulingDueAt != nil {
		t.Fatalf("buyer sees a ruling date during a pending offer: %v", check.Dispute.RulingDueAt)
	}
}
