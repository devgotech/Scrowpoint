package services

import (
	"context"
	"errors"
	"fmt"
	"net/http/httptest"
	"testing"
	"time"

	"core-backend/internal/db"

	"github.com/google/uuid"
)

func newCancelPayments(t *testing.T, fixture coverageFixture) (*PaymentService, *fakePaystackCheckout) {
	t.Helper()
	fake := &fakePaystackCheckout{status: map[string]string{}, amount: fixture.order.TotalAmount * 100}
	server := httptest.NewServer(fake.handler(t))
	t.Cleanup(server.Close)
	payments := NewPaymentService("sk_test_mock", fixture.escrow, fixture.orders, fixture.auth, PaymentServiceConfig{
		PaystackAPIBaseURL: server.URL,
		FrontendBaseURL:    "https://frontend.example",
	})
	return payments, fake
}

func TestBuyerCancelsAnUnpaidOrder(t *testing.T) {
	ctx := context.Background()
	fixture := newCoverageFixture(t)
	payments, fake := newCancelPayments(t, fixture)
	if fixture.listing.Status != db.ListingLocked {
		t.Fatalf("listing status = %s, want locked by the order", fixture.listing.Status)
	}

	// Only the buyer can cancel.
	if _, err := payments.CancelUnpaidOrder(ctx, fixture.order.ID, fixture.seller.ID); err == nil {
		t.Fatal("the seller cancelled the buyer's order")
	}

	order, err := payments.CancelUnpaidOrder(ctx, fixture.order.ID, fixture.buyer.ID)
	if err != nil {
		t.Fatalf("cancel: %v", err)
	}
	if order.EscrowState != db.EscrowStateCancelled || order.CancelReason != db.CancelReasonBuyer || order.CancelledAt == nil {
		t.Fatalf("cancelled order = %s / %q / %v", order.EscrowState, order.CancelReason, order.CancelledAt)
	}
	// No checkout was opened, so Paystack wasn't asked.
	if fake.verifies != 0 {
		t.Fatalf("Paystack verify calls = %d, want 0", fake.verifies)
	}
	if fixture.listing.Status != db.ListingLive {
		t.Fatalf("listing status = %s, want live again", fixture.listing.Status)
	}

	if _, err := payments.CancelUnpaidOrder(ctx, fixture.order.ID, fixture.buyer.ID); !errors.Is(err, ErrOrderNotCancellable) {
		t.Fatalf("second cancel error = %v, want ErrOrderNotCancellable", err)
	}
	if _, err := payments.InitializePaystackTransaction(ctx, fixture.order.ID, fixture.buyer.ID); !errors.Is(err, ErrOrderCancelled) {
		t.Fatalf("paying a cancelled order: error = %v, want ErrOrderCancelled", err)
	}

	// Someone else can buy it now, and the buyer's new checkout is a new order.
	other := &db.User{ID: uuid.New(), Email: "other@example.com", Name: "Other"}
	fixture.auth.UsersByID[other.ID] = other
	if _, err := fixture.orders.CreateOrder(ctx, other.ID, CreateOrderInput{ListingID: fixture.listing.ID, DeliveryAddress: testShipTo()}); err != nil {
		t.Fatalf("another buyer ordering the released listing: %v", err)
	}
}

func TestCancellingAnOrderPaystackSaysWasPaidFundsItInstead(t *testing.T) {
	ctx := context.Background()
	fixture := newCoverageFixture(t)
	payments, fake := newCancelPayments(t, fixture)
	init, err := payments.InitializePaystackTransaction(ctx, fixture.order.ID, fixture.buyer.ID)
	if err != nil {
		t.Fatalf("initialize: %v", err)
	}
	// Paid, but the webhook hasn't arrived and the buyer never came back.
	fake.status[init.Reference] = "success"

	if _, err := payments.CancelUnpaidOrder(ctx, fixture.order.ID, fixture.buyer.ID); !errors.Is(err, ErrOrderAlreadyPaid) {
		t.Fatalf("cancel error = %v, want ErrOrderAlreadyPaid", err)
	}
	order, _ := fixture.orders.GetOrderByID(ctx, fixture.order.ID, uuid.Nil)
	if order.EscrowState != db.EscrowStateFundsHeld {
		t.Fatalf("state = %s, want funds_held", order.EscrowState)
	}
	if fixture.listing.Status != db.ListingLocked {
		t.Fatalf("listing status = %s, want still locked", fixture.listing.Status)
	}
}

func TestCancelWaitsWhenPaystackCantBeAsked(t *testing.T) {
	ctx := context.Background()
	fixture := newCoverageFixture(t)
	payments, fake := newCancelPayments(t, fixture)
	if _, err := payments.InitializePaystackTransaction(ctx, fixture.order.ID, fixture.buyer.ID); err != nil {
		t.Fatalf("initialize: %v", err)
	}
	fake.down = true

	_, err := payments.CancelUnpaidOrder(ctx, fixture.order.ID, fixture.buyer.ID)
	if err == nil || errors.Is(err, ErrOrderAlreadyPaid) || errors.Is(err, ErrOrderNotCancellable) {
		t.Fatalf("cancel error = %v, want a Paystack error", err)
	}
	// The sweep doesn't cancel it either while Paystack is out.
	payments.SweepMoney(ctx, time.Now().Add(UnpaidCheckoutHold+time.Hour))
	order, _ := fixture.orders.GetOrderByID(ctx, fixture.order.ID, uuid.Nil)
	if !orderUnpaid(*order) {
		t.Fatalf("state = %s, want still unpaid", order.EscrowState)
	}
}

func TestSweepCancelsCheckoutsLeftUnpaidFor24Hours(t *testing.T) {
	ctx := context.Background()
	fixture := newCoverageFixture(t)
	payments, fake := newCancelPayments(t, fixture)
	init, err := payments.InitializePaystackTransaction(ctx, fixture.order.ID, fixture.buyer.ID)
	if err != nil {
		t.Fatalf("initialize: %v", err)
	}
	fake.status[init.Reference] = "abandoned"

	// Not yet: a buyer has 24 hours.
	payments.SweepMoney(ctx, time.Now().Add(time.Hour))
	order, _ := fixture.orders.GetOrderByID(ctx, fixture.order.ID, uuid.Nil)
	if !orderUnpaid(*order) {
		t.Fatalf("state after 1 hour = %s, want unpaid", order.EscrowState)
	}

	if !payments.SweepMoney(ctx, time.Now().Add(UnpaidCheckoutHold+time.Minute)) {
		t.Fatal("sweep reported no change")
	}
	order, _ = fixture.orders.GetOrderByID(ctx, fixture.order.ID, uuid.Nil)
	if order.EscrowState != db.EscrowStateCancelled || order.CancelReason != db.CancelReasonExpired {
		t.Fatalf("state = %s / %q, want cancelled for lapsing", order.EscrowState, order.CancelReason)
	}
	if fixture.listing.Status != db.ListingLive {
		t.Fatalf("listing status = %s, want live again", fixture.listing.Status)
	}
}

func TestAChargeAfterCancellingIsRefundedInFull(t *testing.T) {
	ctx := context.Background()
	fixture := newCoverageFixture(t)
	payments, _ := newCancelPayments(t, fixture)
	init, err := payments.InitializePaystackTransaction(ctx, fixture.order.ID, fixture.buyer.ID)
	if err != nil {
		t.Fatalf("initialize: %v", err)
	}
	if _, err := payments.CancelUnpaidOrder(ctx, fixture.order.ID, fixture.buyer.ID); err != nil {
		t.Fatalf("cancel: %v", err)
	}

	// The buyer then pays in the Paystack tab they left open.
	payload := []byte(fmt.Sprintf(`{"event":"charge.success","data":{"reference":%q,"amount":%.0f,"currency":"NGN","status":"success"}}`,
		init.Reference, fixture.order.TotalAmount*100))
	if err := payments.HandlePaystackWebhook(ctx, payload); err != nil {
		t.Fatalf("webhook: %v", err)
	}
	// The same webhook again doesn't queue a second refund.
	if err := payments.HandlePaystackWebhook(ctx, payload); err != nil {
		t.Fatalf("repeated webhook: %v", err)
	}

	order, _ := fixture.orders.GetOrderByID(ctx, fixture.order.ID, uuid.Nil)
	if order.EscrowState != db.EscrowStateCancelled {
		t.Fatalf("state = %s, want still cancelled", order.EscrowState)
	}
	refund := payments.RefundForOrder(fixture.order.ID)
	if refund == nil || refund.Amount != fixture.order.TotalAmount || !refund.IncludesFee || refund.BuyerID != fixture.buyer.ID {
		t.Fatalf("refund = %+v, want the whole charge back to the buyer", refund)
	}
	count := 0
	payments.mu.RLock()
	for _, r := range payments.refunds {
		if r.OrderID == fixture.order.ID {
			count++
		}
	}
	payments.mu.RUnlock()
	if count != 1 {
		t.Fatalf("refunds = %d, want 1", count)
	}
	ledger, _ := fixture.escrow.GetLedger(ctx, fixture.order.ID, fixture.buyer.ID)
	for _, entry := range ledger {
		if entry.TransactionType == db.EscrowTxDeposit {
			t.Fatal("a charge on a cancelled order went into escrow")
		}
	}
	if fixture.listing.Status != db.ListingLive {
		t.Fatalf("listing status = %s, want still on sale", fixture.listing.Status)
	}
}
