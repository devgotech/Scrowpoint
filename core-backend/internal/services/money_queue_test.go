package services

import (
	"strings"
	"testing"
	"time"

	"core-backend/internal/db"
)

func TestAdminPayoutQueuePutsProblemsFirstAndSaysWhoRetried(t *testing.T) {
	f := newMoneyFixture(t, "sk_test_fake")
	admin := f.signUp("ops@example.com", "Ops Admin", false)
	f.addAccount()

	// One paid payout, then one Paystack refuses.
	paid := f.paidOrder(100000)
	f.release(paid)
	f.payments.SweepMoney(f.ctx, time.Now())
	f.paystack.transfer = "refuse"
	refused := f.paidOrder(250000)
	f.release(refused)
	f.payments.SweepMoney(f.ctx, time.Now())

	view := f.payments.MoneyQueueView(f.ctx)
	if view.Counts.NeedsAttention != 1 || view.Counts.Completed != 1 || len(view.Items) != 2 {
		t.Fatalf("counts = %+v, items = %d", view.Counts, len(view.Items))
	}
	first := view.Items[0]
	if first.Kind != "payout" || first.OrderID != refused.ID || first.Status != string(db.PayoutStatusFailed) {
		t.Fatalf("first row = %+v, want the failed payout", first)
	}
	if first.PersonName != "Ada Obi" || first.PersonEmail != "seller@example.com" || first.Gadget != "Apple iPhone" {
		t.Fatalf("who and what = %q %q %q", first.PersonName, first.PersonEmail, first.Gadget)
	}
	if !strings.Contains(first.FailureReason, "balance is not enough") || first.Account == "" {
		t.Fatalf("reason %q, account %q", first.FailureReason, first.Account)
	}
	if open, attention := f.payments.OpenMoneyItems(); len(open) != 1 || attention != 1 {
		t.Fatalf("open items = %v, attention = %d", open, attention)
	}

	f.paystack.transfer = "success"
	if _, err := f.payments.RetryPayout(admin.ID, first.ID); err != nil {
		t.Fatal(err)
	}
	view = f.payments.MoneyQueueView(f.ctx)
	if view.Items[0].ID != first.ID || view.Items[0].Status != string(db.PayoutStatusPending) ||
		view.Items[0].RetriedByName != "Ops Admin" || view.Items[0].RetriedAt == nil {
		t.Fatalf("after retry: %+v", view.Items[0])
	}
	if view.Counts.NeedsAttention != 0 || view.Counts.InFlight != 1 {
		t.Fatalf("counts after retry = %+v", view.Counts)
	}

	// Send at a time clearly after the first payout finished. The Windows clock
	// ticks coarsely, so two real "now" values can be equal and the order of
	// the two completed rows would then be a coin flip.
	f.payments.SweepMoney(f.ctx, time.Now().Add(time.Minute))
	view = f.payments.MoneyQueueView(f.ctx)
	if view.Counts.Completed != 2 || view.Items[0].ID != first.ID || view.Items[0].DoneAt == nil {
		t.Fatalf("after sending: counts %+v, first %+v", view.Counts, view.Items[0])
	}
	if open, _ := f.payments.OpenMoneyItems(); len(open) != 0 {
		t.Fatalf("open items after paying = %v", open)
	}
}

func TestAdminPayoutQueueShowsRefundsToBuyers(t *testing.T) {
	f := newMoneyFixture(t, "sk_test_fake")
	order := f.paidOrder(100000)
	if _, err := f.escrow.RefundBuyer(f.ctx, order.ID, "test"); err != nil {
		t.Fatal(err)
	}
	f.payments.SweepMoney(f.ctx, time.Now())
	view := f.payments.MoneyQueueView(f.ctx)
	var refund *MoneyQueueItem
	for i := range view.Items {
		if view.Items[i].Kind == "refund" {
			refund = &view.Items[i]
		}
	}
	if refund == nil {
		t.Fatalf("no refund row in %+v", view.Items)
	}
	if refund.PersonName != "Tunde Bakare" || refund.OrderID != order.ID || refund.Amount <= 0 {
		t.Fatalf("refund row = %+v", refund)
	}
}
