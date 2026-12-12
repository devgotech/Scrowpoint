package services

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"core-backend/internal/db"

	"github.com/google/uuid"
)

// fakePaystackCheckout answers initialize with the reference it was given, and verify
// with whatever status the test has set for that reference.
type fakePaystackCheckout struct {
	mu       sync.Mutex
	status   map[string]string
	amount   float64
	callback string
	verifies int
	// down makes verify fail with a server error, as when Paystack is out.
	down bool
	// requested is the requested_amount verify reports (0 leaves it out).
	requested float64
}

func (f *fakePaystackCheckout) handler(t *testing.T) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/transaction/initialize":
			var req struct {
				Reference   string `json:"reference"`
				CallbackURL string `json:"callback_url"`
			}
			_ = json.NewDecoder(r.Body).Decode(&req)
			f.mu.Lock()
			f.callback = req.CallbackURL
			f.mu.Unlock()
			_, _ = fmt.Fprintf(w, `{"status":true,"data":{"authorization_url":"https://checkout.paystack.com/x","access_code":"x","reference":%q}}`, req.Reference)
		case r.Method == http.MethodGet && strings.HasPrefix(r.URL.Path, "/transaction/verify/"):
			ref := strings.TrimPrefix(r.URL.Path, "/transaction/verify/")
			f.mu.Lock()
			f.verifies++
			status := f.status[ref]
			amount := f.amount
			requested := f.requested
			down := f.down
			f.mu.Unlock()
			if down {
				w.WriteHeader(http.StatusBadGateway)
				_, _ = fmt.Fprint(w, `{"status":false,"message":"upstream error"}`)
				return
			}
			if status == "" {
				w.WriteHeader(http.StatusBadRequest)
				_, _ = fmt.Fprint(w, `{"status":false,"message":"Transaction reference not found"}`)
				return
			}
			_, _ = fmt.Fprintf(w, `{"status":true,"data":{"status":%q,"reference":%q,"amount":%.0f,"requested_amount":%.0f,"currency":"NGN"}}`, status, ref, amount, requested)
		default:
			t.Errorf("unexpected Paystack request: %s %s", r.Method, r.URL.Path)
			w.WriteHeader(http.StatusNotFound)
		}
	})
}

func TestVerifyOrderPaymentFundsEscrowWithoutTheWebhook(t *testing.T) {
	ctx := context.Background()
	fixture := newCoverageFixture(t)
	fake := &fakePaystackCheckout{status: map[string]string{}, amount: fixture.order.TotalAmount * 100}
	server := httptest.NewServer(fake.handler(t))
	defer server.Close()
	payments := NewPaymentService("sk_test_mock", fixture.escrow, fixture.orders, fixture.auth, PaymentServiceConfig{
		PaystackAPIBaseURL: server.URL,
		FrontendBaseURL:    "https://frontend.example",
	})

	first, err := payments.InitializePaystackTransaction(ctx, fixture.order.ID, fixture.buyer.ID)
	if err != nil {
		t.Fatalf("initialize: %v", err)
	}
	// Paystack sends the buyer back to the escrow room, which needs nothing
	// but the order ID.
	if want := "https://frontend.example/escrow/" + fixture.order.ID.String() + "?payment=complete"; fake.callback != want {
		t.Fatalf("callback = %q, want %q", fake.callback, want)
	}

	// Opened but not paid yet: nothing changes.
	if _, err := payments.VerifyOrderPayment(ctx, fixture.order.ID, fixture.buyer.ID); !errors.Is(err, ErrPaymentNotConfirmed) {
		t.Fatalf("unpaid verify error = %v, want ErrPaymentNotConfirmed", err)
	}
	fake.status[first.Reference] = "abandoned"

	// The buyer tries again and pays the second checkout.
	second, err := payments.InitializePaystackTransaction(ctx, fixture.order.ID, fixture.buyer.ID)
	if err != nil {
		t.Fatalf("second initialize: %v", err)
	}
	fake.status[second.Reference] = "success"

	// Someone else can't check (or learn about) the buyer's order.
	if _, err := payments.VerifyOrderPayment(ctx, fixture.order.ID, fixture.seller.ID); err == nil {
		t.Fatal("seller verified the buyer's payment")
	}

	order, err := payments.VerifyOrderPayment(ctx, fixture.order.ID, fixture.buyer.ID)
	if err != nil {
		t.Fatalf("verify: %v", err)
	}
	if order.EscrowState != db.EscrowStateFundsHeld {
		t.Fatalf("state = %s, want funds_held", order.EscrowState)
	}

	// The webhook arriving late is a no-op, not an error or a second deposit.
	payload := []byte(fmt.Sprintf(`{"event":"charge.success","data":{"reference":%q,"amount":%.0f,"currency":"NGN","status":"success"}}`,
		second.Reference, fixture.order.TotalAmount*100))
	if err := payments.HandlePaystackWebhook(ctx, payload); err != nil {
		t.Fatalf("late webhook: %v", err)
	}
	ledger, err := fixture.escrow.GetLedger(ctx, fixture.order.ID, fixture.buyer.ID)
	if err != nil {
		t.Fatalf("ledger: %v", err)
	}
	deposits := 0
	for _, entry := range ledger {
		if entry.TransactionType == db.EscrowTxDeposit {
			deposits++
		}
	}
	if deposits != 1 {
		t.Fatalf("deposits = %d, want 1", deposits)
	}

	// Once funded, checking again doesn't call Paystack.
	before := fake.verifies
	if _, err := payments.VerifyOrderPayment(ctx, fixture.order.ID, fixture.buyer.ID); err != nil {
		t.Fatalf("verify after funding: %v", err)
	}
	if fake.verifies != before {
		t.Fatal("verify called Paystack for an order that is already funded")
	}
}

func TestVerifyOrderPaymentRefusesTheWrongAmount(t *testing.T) {
	ctx := context.Background()
	fixture := newCoverageFixture(t)
	fake := &fakePaystackCheckout{status: map[string]string{}, amount: 100} // ₦1, not the order total
	server := httptest.NewServer(fake.handler(t))
	defer server.Close()
	payments := NewPaymentService("sk_test_mock", fixture.escrow, fixture.orders, fixture.auth, PaymentServiceConfig{
		PaystackAPIBaseURL: server.URL,
		FrontendBaseURL:    "https://frontend.example",
	})
	init, err := payments.InitializePaystackTransaction(ctx, fixture.order.ID, fixture.buyer.ID)
	if err != nil {
		t.Fatalf("initialize: %v", err)
	}
	fake.status[init.Reference] = "success"
	if _, err := payments.VerifyOrderPayment(ctx, fixture.order.ID, fixture.buyer.ID); err == nil {
		t.Fatal("funded an order from a payment of the wrong amount")
	}
	order, _ := fixture.orders.GetOrderByID(ctx, fixture.order.ID, uuid.Nil)
	if order.EscrowState == db.EscrowStateFundsHeld {
		t.Fatal("order funded")
	}
}

func TestStartingCheckoutAgainReusesTheUnpaidOrder(t *testing.T) {
	ctx := context.Background()
	fixture := newCoverageFixture(t)
	listing := &db.Listing{
		ID: uuid.New(), SellerID: fixture.seller.ID, Status: db.ListingLive,
		Brand: "Apple", Model: "iPhone", Price: 100000, Currency: "NGN",
	}
	fixture.listings.ListingsByID[listing.ID] = listing

	first, err := fixture.orders.CreateOrder(ctx, fixture.buyer.ID, CreateOrderInput{ListingID: listing.ID, DeliveryAddress: testShipTo()})
	if err != nil {
		t.Fatalf("first checkout: %v", err)
	}
	// The listing is now locked for this buyer's order; pressing Pay again
	// carries on with it rather than failing on that lock.
	again, err := fixture.orders.CreateOrder(ctx, fixture.buyer.ID, CreateOrderInput{ListingID: listing.ID, DeliveryAddress: testShipTo()})
	if err != nil {
		t.Fatalf("second checkout: %v", err)
	}
	if again.ID != first.ID {
		t.Fatalf("second checkout made order %s, want the unpaid %s", again.ID, first.ID)
	}

	// Anyone else still finds the listing taken.
	other := &db.User{ID: uuid.New(), Email: "other@example.com", Name: "Other"}
	fixture.auth.UsersByID[other.ID] = other
	if _, err := fixture.orders.CreateOrder(ctx, other.ID, CreateOrderInput{ListingID: listing.ID, DeliveryAddress: testShipTo()}); err == nil {
		t.Fatal("another buyer ordered a listing locked for someone else's checkout")
	}
}

// When the Paystack account passes its fee to the customer, the buyer is
// charged the order total plus Paystack's fee: amount is more than the total
// and requested_amount is the total. That pays for the order.
func TestAChargeWithPaystacksFeeOnTopFundsTheOrder(t *testing.T) {
	ctx := context.Background()
	for _, path := range []string{"verify", "webhook"} {
		t.Run(path, func(t *testing.T) {
			fixture := newCoverageFixture(t)
			total := fixture.order.TotalAmount * 100
			fake := &fakePaystackCheckout{status: map[string]string{}, amount: total + 200000, requested: total}
			server := httptest.NewServer(fake.handler(t))
			defer server.Close()
			payments := NewPaymentService("sk_test_mock", fixture.escrow, fixture.orders, fixture.auth, PaymentServiceConfig{
				PaystackAPIBaseURL: server.URL,
				FrontendBaseURL:    "https://frontend.example",
			})
			init, err := payments.InitializePaystackTransaction(ctx, fixture.order.ID, fixture.buyer.ID)
			if err != nil {
				t.Fatalf("initialize: %v", err)
			}
			fake.status[init.Reference] = "success"
			if path == "verify" {
				if _, err := payments.VerifyOrderPayment(ctx, fixture.order.ID, fixture.buyer.ID); err != nil {
					t.Fatalf("verify: %v", err)
				}
			} else {
				// The webhook doesn't carry requested_amount: it's looked up.
				payload := []byte(fmt.Sprintf(`{"event":"charge.success","data":{"reference":%q,"amount":%.0f,"currency":"NGN","status":"success"}}`,
					init.Reference, total+200000))
				if err := payments.HandlePaystackWebhook(ctx, payload); err != nil {
					t.Fatalf("webhook: %v", err)
				}
			}
			order, _ := fixture.orders.GetOrderByID(ctx, fixture.order.ID, uuid.Nil)
			if order.EscrowState != db.EscrowStateFundsHeld {
				t.Fatalf("state = %s, want funds_held", order.EscrowState)
			}
		})
	}
}

// A charge whose requested amount isn't the order total still funds nothing.
func TestAChargeForADifferentRequestedAmountIsRefused(t *testing.T) {
	ctx := context.Background()
	fixture := newCoverageFixture(t)
	total := fixture.order.TotalAmount * 100
	fake := &fakePaystackCheckout{status: map[string]string{}, amount: total + 200000, requested: total - 100000}
	server := httptest.NewServer(fake.handler(t))
	defer server.Close()
	payments := NewPaymentService("sk_test_mock", fixture.escrow, fixture.orders, fixture.auth, PaymentServiceConfig{
		PaystackAPIBaseURL: server.URL,
		FrontendBaseURL:    "https://frontend.example",
	})
	init, err := payments.InitializePaystackTransaction(ctx, fixture.order.ID, fixture.buyer.ID)
	if err != nil {
		t.Fatalf("initialize: %v", err)
	}
	fake.status[init.Reference] = "success"
	if _, err := payments.VerifyOrderPayment(ctx, fixture.order.ID, fixture.buyer.ID); !errors.Is(err, ErrPaymentMismatch) {
		t.Fatalf("verify error = %v, want ErrPaymentMismatch", err)
	}
	// Nor can it be cancelled out from under the buyer's payment.
	if _, err := payments.CancelUnpaidOrder(ctx, fixture.order.ID, fixture.buyer.ID); !errors.Is(err, ErrPaymentMismatch) {
		t.Fatalf("cancel error = %v, want ErrPaymentMismatch", err)
	}
}
