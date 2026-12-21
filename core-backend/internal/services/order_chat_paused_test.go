package services

import (
	"errors"
	"testing"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// The buyer and seller can message each other until a mediator has the case.
func TestChatStaysOpenUntilAMediatorHasTheCase(t *testing.T) {
	check := func(t *testing.T, f *returnFixture, when string, paused bool) {
		t.Helper()
		for _, who := range []*db.User{f.buyer, f.seller} {
			_, err := f.orders.AddOrderMessage(f.ctx, f.order.ID.String(), who.ID, SendOrderMessageInput{Text: "Can we sort this out?"})
			if paused != errors.Is(err, ErrOrderChatPaused) || (!paused && err != nil) {
				t.Fatalf("%s: message = %v, want paused %v", when, err, paused)
			}
		}
		o, err := f.orders.GetOrderByID(f.ctx, f.order.ID, f.buyer.ID)
		if err != nil {
			t.Fatal(err)
		}
		if got := f.orders.ChatPaused(o.ID, o.EscrowState); got != paused {
			t.Fatalf("%s: ChatPaused = %v, want %v", when, got, paused)
		}
	}

	t.Run("contested", func(t *testing.T) {
		f := newReturnFixture(t)
		check(t, f, "before a problem", false)
		d := openWithEvidence(t, f, "dead_on_arrival", 1)
		check(t, f, "buyer adding evidence", false)
		if _, err := f.disputes.FinalizeEvidenceSubmission(f.ctx, d.ID, f.buyer.ID); err != nil {
			t.Fatal(err)
		}
		check(t, f, "seller answering", false)
		if _, err := f.disputes.RespondToDispute(f.ctx, d.ID, f.seller.ID, SellerResponseInput{Decision: DecisionContest, Notes: "It worked when I sent it."}); err != nil {
			t.Fatal(err)
		}
		check(t, f, "contested", true)
	})
	t.Run("claimed early", func(t *testing.T) {
		f := newReturnFixture(t)
		d := openWithEvidence(t, f, "dead_on_arrival", 1)
		mediator := uuid.New()
		f.disputes.Mu.Lock()
		f.disputes.DisputesByID[d.ID].AssignedAdminID = &mediator
		f.disputes.Mu.Unlock()
		check(t, f, "a mediator took the case", true)
	})
	t.Run("agreed return", func(t *testing.T) {
		f := newReturnFixture(t)
		f.accepted(t)
		check(t, f, "return agreed", false)
	})
	t.Run("return the mediator ruled", func(t *testing.T) {
		f := newReturnFixture(t)
		startedRulingReturn(t, f, false)
		check(t, f, "ruling's return", true)
	})
	t.Run("no case on file", func(t *testing.T) {
		f := newReturnFixture(t)
		f.orders.Mu.Lock()
		f.orders.OrdersByID[f.order.ID].EscrowState = db.EscrowStateDisputed
		f.orders.Mu.Unlock()
		check(t, f, "disputed without a case", true)
	})
}
