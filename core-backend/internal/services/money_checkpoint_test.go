package services

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"

	"core-backend/internal/db"
)

func (f *fakePaystack) lookups() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	n := 0
	for _, r := range f.requests {
		if r.path == "/refund" && r.method == http.MethodGet {
			n++
		}
	}
	return n
}

func TestRefundCarriesItsOwnReference(t *testing.T) {
	f := newMoneyFixture(t, "sk_test_fake")
	order := f.paidOrder(100000)
	if _, err := f.escrow.RefundBuyer(f.ctx, order.ID, "test"); err != nil {
		t.Fatal(err)
	}
	saves := 0
	f.payments.SetCheckpoint(func(context.Context) error {
		saves++
		// Saved before sending: the refund is already marked as sent.
		if r := f.refund(order.ID); r.Status != db.RefundStatusProcessing || r.Reference == "" {
			t.Errorf("saved refund = %+v, want it claimed with a reference", r)
		}
		if n := len(f.paystack.calls("/refund")); n != 0 {
			t.Errorf("refund sent before it was saved")
		}
		return nil
	})
	f.payments.SweepMoney(f.ctx, time.Now())
	r := f.refund(order.ID)
	calls := f.paystack.calls("/refund")
	if saves != 1 || len(calls) != 1 {
		t.Fatalf("saves = %d, refunds sent = %d", saves, len(calls))
	}
	if !strings.HasPrefix(r.Reference, "SP-RF-") || calls[0].body["reference"] != r.Reference {
		t.Fatalf("reference = %q, sent %v", r.Reference, calls[0].body["reference"])
	}
}

func TestRefundIsNotSentWhenItCannotBeSavedFirst(t *testing.T) {
	f := newMoneyFixture(t, "sk_test_fake")
	f.addAccount()
	order := f.paidOrder(100000)
	if _, err := f.escrow.RefundBuyer(f.ctx, order.ID, "test"); err != nil {
		t.Fatal(err)
	}
	f.payments.SetCheckpoint(func(context.Context) error { return errors.New("database down") })
	f.payments.SweepMoney(f.ctx, time.Now())
	if n := len(f.paystack.calls("/refund")); n != 0 {
		t.Fatalf("refund sent %d times without being saved", n)
	}
	if r := f.refund(order.ID); r.Status != db.RefundStatusPending {
		t.Fatalf("refund = %+v, want it back to pending", r)
	}
	// Once saving works again, it goes out once.
	f.payments.SetCheckpoint(func(context.Context) error { return nil })
	f.payments.SweepMoney(f.ctx, time.Now().Add(time.Minute))
	if n := len(f.paystack.calls("/refund")); n != 1 {
		t.Fatalf("refund sent %d times, want 1", n)
	}
}

func TestPayoutIsNotSentWhenItCannotBeSavedFirst(t *testing.T) {
	f := newMoneyFixture(t, "sk_test_fake")
	f.addAccount()
	order := f.paidOrder(100000)
	f.release(order)
	f.payments.SetCheckpoint(func(context.Context) error { return db.ErrWriterReplaced })
	f.payments.SweepMoney(f.ctx, time.Now())
	if n := len(f.paystack.calls("/transfer")); n != 0 {
		t.Fatalf("payout sent %d times by a replaced server", n)
	}
	if p := f.payout(order.ID); p.Status == db.PayoutStatusCompleted || p.Status == db.PayoutStatusProcessing {
		t.Fatalf("payout = %+v, want it unclaimed", p)
	}
}

func TestDuplicateRefundReferenceIsLookedUp(t *testing.T) {
	f := newMoneyFixture(t, "sk_test_fake")
	order := f.paidOrder(100000)
	if _, err := f.escrow.RefundBuyer(f.ctx, order.ID, "test"); err != nil {
		t.Fatal(err)
	}
	// Paystack already has this refund (sent before a crash): it answers 409.
	f.paystack.mu.Lock()
	f.paystack.refund, f.paystack.lookup = "conflict", "processed"
	f.paystack.mu.Unlock()
	f.payments.SweepMoney(f.ctx, time.Now())
	r := f.refund(order.ID)
	if r.Status != db.RefundStatusCompleted || r.GatewayRefundID != "9002" || f.paystack.lookups() != 1 {
		t.Fatalf("refund = %+v after %d lookups", r, f.paystack.lookups())
	}
	if n := len(f.paystack.calls("/refund")); n != 1 {
		t.Fatalf("refund sent %d times", n)
	}
}

func TestUnansweredRefundIsCheckedByReferenceBeforeResending(t *testing.T) {
	f := newMoneyFixture(t, "sk_test_fake")
	order := f.paidOrder(100000)
	if _, err := f.escrow.RefundBuyer(f.ctx, order.ID, "test"); err != nil {
		t.Fatal(err)
	}
	// Paystack never answered the first send (the server went down).
	f.paystack.server.Config.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusBadGateway)
	})
	f.payments.SweepMoney(f.ctx, time.Now())
	r := f.refund(order.ID)
	if r.Status != db.RefundStatusProcessing || r.GatewayRefundID != "" || r.Reference == "" {
		t.Fatalf("refund = %+v, want it waiting with its reference", r)
	}
	reference := r.Reference

	// Paystack is back and found nothing under that reference: resend with
	// the same reference, so Paystack itself refuses a second copy.
	f.paystack.server.Config.Handler = http.HandlerFunc(f.paystack.serve)
	f.payments.SweepMoney(f.ctx, time.Now().Add(11*time.Minute))
	calls := f.paystack.calls("/refund")
	if f.paystack.lookups() != 1 || len(calls) != 1 || calls[0].body["reference"] != reference {
		t.Fatalf("lookups = %d, sent = %+v, want one resend with %s", f.paystack.lookups(), calls, reference)
	}
	if r := f.refund(order.ID); r.GatewayRefundID != "9001" || r.Reference != reference {
		t.Fatalf("refund = %+v", r)
	}
}
