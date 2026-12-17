package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/notify"
	"core-backend/internal/services"
)

type shipFixture struct {
	auth    *services.AuthService
	orders  *services.OrderService
	handler *EscrowHandler
	events  *services.Events
	buyer   *db.User
	seller  *db.User
	order   *db.Order
}

func newShipFixture(t *testing.T) *shipFixture {
	t.Helper()
	ctx := context.Background()
	auth := services.NewAuthService()
	buyer, err := auth.SignUp(ctx, services.SignUpInput{Email: "ship-buyer@example.com", Password: "test-pass-123", Name: "Ship Buyer"})
	if err != nil {
		t.Fatalf("SignUp buyer: %v", err)
	}
	seller, err := auth.SignUp(ctx, services.SignUpInput{Email: "ship-seller@example.com", Password: "test-pass-123", Name: "Ship Seller"})
	if err != nil {
		t.Fatalf("SignUp seller: %v", err)
	}
	listings := services.NewListingService(auth)
	listing := &db.Listing{ID: uuid.New(), SellerID: seller.ID, Status: db.ListingLive, Price: 150000, Currency: "NGN", Brand: "Apple", Model: "iPhone 13"}
	listings.ListingsByID[listing.ID] = listing
	orders := services.NewOrderService(listings, auth)
	order, err := orders.CreateOrder(ctx, buyer.ID, services.CreateOrderInput{ListingID: listing.ID, DeliveryAddress: shipToForTest()})
	if err != nil {
		t.Fatalf("CreateOrder: %v", err)
	}
	escrow := services.NewEscrowService(orders, auth)
	if _, err := escrow.FundEscrow(ctx, order.ID, buyer.ID, db.PaymentMethodCard, "ref-ship"); err != nil {
		t.Fatalf("FundEscrow: %v", err)
	}
	events := services.NewEvents()
	escrow.SetEvents(events)
	return &shipFixture{auth: auth, orders: orders, handler: NewEscrowHandler(escrow), events: events, buyer: buyer, seller: seller, order: order}
}

// testProofKey is a packing photo key as if owner had uploaded it.
func testProofKey(owner uuid.UUID) string {
	return services.ShippingProofFolder + "/" + owner.String() + "/" + uuid.NewString() + ".jpg"
}

// withProof adds a packing photo uploaded by owner to a JSON ship body.
func withProof(body string, owner uuid.UUID) string {
	if !strings.HasPrefix(body, "{\"") {
		return body
	}
	return `{"packingPhotoKeys":["` + testProofKey(owner) + `"],` + body[1:]
}

// ship sends a ship request; bodies get a packing photo from the seller.
func (f *shipFixture) ship(method string, orderID uuid.UUID, userID uuid.UUID, body string) *httptest.ResponseRecorder {
	recorder := httptest.NewRecorder()
	f.handler.MarkShipped(recorder, httptest.NewRequest(method, "/api/orders/"+orderID.String()+"/ship", strings.NewReader(withProof(body, f.seller.ID))), userID)
	return recorder
}

func (f *shipFixture) state(t *testing.T) db.EscrowState {
	t.Helper()
	order, err := f.orders.GetOrderByID(context.Background(), f.order.ID, uuid.Nil)
	if err != nil {
		t.Fatalf("GetOrderByID: %v", err)
	}
	return order.EscrowState
}

func TestMarkShippedMovesPaidOrderToInTransit(t *testing.T) {
	f := newShipFixture(t)
	rec := f.ship(http.MethodPost, f.order.ID, f.seller.ID, `{"carrier":"  GIG   Logistics ","trackingNumber":" GIG-123/45 "}`)
	assertHandlerStatus(t, rec, http.StatusOK)

	var resp struct {
		Data db.Order `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &resp); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if resp.Data.EscrowState != db.EscrowStateInTransit || resp.Data.TrackingCarrier != "GIG Logistics" || resp.Data.TrackingNumber != "GIG-123/45" {
		t.Fatalf("shipped order = state %q carrier %q tracking %q", resp.Data.EscrowState, resp.Data.TrackingCarrier, resp.Data.TrackingNumber)
	}
	if got := f.state(t); got != db.EscrowStateInTransit {
		t.Fatalf("stored state = %q, want in_transit", got)
	}

	// The buyer sees the tracking afterwards, and can now confirm receipt.
	tracking, err := f.orders.GetOrderTracking(context.Background(), f.order.ID, f.buyer.ID)
	if err != nil || tracking.TrackingNumber != "GIG-123/45" || tracking.TrackingCarrier != "GIG Logistics" {
		t.Fatalf("buyer tracking = %+v, %v", tracking, err)
	}
	if _, err := f.orders.ConfirmReceipt(context.Background(), f.order.ID, f.buyer.ID); err != nil {
		t.Fatalf("ConfirmReceipt after shipping: %v", err)
	}

	// Shipping twice is refused.
	assertHandlerStatus(t, f.ship(http.MethodPost, f.order.ID, f.seller.ID, `{"carrier":"GIG","trackingNumber":"X1"}`), http.StatusConflict)
}

func TestMarkShippedOnlyForTheSeller(t *testing.T) {
	f := newShipFixture(t)
	body := `{"carrier":"GIG","trackingNumber":"GIG-1"}`
	assertHandlerStatus(t, f.ship(http.MethodPost, f.order.ID, f.buyer.ID, body), http.StatusForbidden)

	stranger, err := f.auth.SignUp(context.Background(), services.SignUpInput{Email: "ship-stranger@example.com", Password: "test-pass-123", Name: "Stranger"})
	if err != nil {
		t.Fatal(err)
	}
	assertHandlerStatus(t, f.ship(http.MethodPost, f.order.ID, stranger.ID, body), http.StatusForbidden)

	admin, err := f.auth.SignUp(context.Background(), services.SignUpInput{Email: "ship-admin@example.com", Password: "test-pass-123", Name: "Admin"})
	if err != nil {
		t.Fatal(err)
	}
	admin.Role = db.RoleAdmin
	assertHandlerStatus(t, f.ship(http.MethodPost, f.order.ID, admin.ID, body), http.StatusForbidden)

	assertHandlerStatus(t, f.ship(http.MethodPost, uuid.New(), f.seller.ID, body), http.StatusNotFound)
	if got := f.state(t); got != db.EscrowStateFundsHeld {
		t.Fatalf("state = %q after refused attempts, want funds_held", got)
	}
}

func TestMarkShippedRefusesUnpaidOrders(t *testing.T) {
	f := newShipFixture(t)
	listing := &db.Listing{ID: uuid.New(), SellerID: f.seller.ID, Status: db.ListingLive, Price: 1000, Currency: "NGN"}
	// A fresh, unpaid order on another listing.
	ctx := context.Background()
	listings := services.NewListingService(f.auth)
	listings.ListingsByID[listing.ID] = listing
	orders := services.NewOrderService(listings, f.auth)
	unpaid, err := orders.CreateOrder(ctx, f.buyer.ID, services.CreateOrderInput{ListingID: listing.ID, DeliveryAddress: shipToForTest()})
	if err != nil {
		t.Fatal(err)
	}
	handler := NewEscrowHandler(services.NewEscrowService(orders, f.auth))
	rec := httptest.NewRecorder()
	handler.MarkShipped(rec, httptest.NewRequest(http.MethodPost, "/api/orders/"+unpaid.ID.String()+"/ship",
		strings.NewReader(withProof(`{"carrier":"GIG","trackingNumber":"GIG-1"}`, f.seller.ID))), f.seller.ID)
	assertHandlerStatus(t, rec, http.StatusConflict)
}

func TestMarkShippedValidatesInput(t *testing.T) {
	f := newShipFixture(t)
	long := func(n int) string { return strings.Repeat("A", n) }
	cases := []struct {
		name   string
		method string
		path   string
		body   string
		want   int
	}{
		{"wrong method", http.MethodGet, "", `{}`, http.StatusMethodNotAllowed},
		{"bad order id", http.MethodPost, "/api/orders/not-a-uuid/ship", `{"carrier":"GIG","trackingNumber":"1"}`, http.StatusBadRequest},
		{"bad json", http.MethodPost, "", `{`, http.StatusBadRequest},
		{"missing carrier", http.MethodPost, "", `{"trackingNumber":"GIG-1"}`, http.StatusBadRequest},
		{"blank carrier", http.MethodPost, "", `{"carrier":"   ","trackingNumber":"GIG-1"}`, http.StatusBadRequest},
		{"missing tracking", http.MethodPost, "", `{"carrier":"GIG"}`, http.StatusBadRequest},
		{"carrier too long", http.MethodPost, "", `{"carrier":"` + long(maxCarrierLength+1) + `","trackingNumber":"GIG-1"}`, http.StatusBadRequest},
		{"tracking too long", http.MethodPost, "", `{"carrier":"GIG","trackingNumber":"` + long(maxTrackingNumberLength+1) + `"}`, http.StatusBadRequest},
		{"control character", http.MethodPost, "", `{"carrier":"GIG\u0007","trackingNumber":"GIG-1"}`, http.StatusBadRequest},
		{"markup in tracking", http.MethodPost, "", `{"carrier":"GIG","trackingNumber":"<b>1</b>"}`, http.StatusBadRequest},
		{"oversized body", http.MethodPost, "", `{"carrier":"GIG","trackingNumber":"GIG-1","x":"` + long(maxShipRequestBytes) + `"}`, http.StatusBadRequest},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			path := tc.path
			if path == "" {
				path = "/api/orders/" + f.order.ID.String() + "/ship"
			}
			rec := httptest.NewRecorder()
			f.handler.MarkShipped(rec, httptest.NewRequest(tc.method, path, strings.NewReader(tc.body)), f.seller.ID)
			assertHandlerStatus(t, rec, tc.want)
		})
	}
	// The longest allowed values are accepted.
	rec := f.ship(http.MethodPost, f.order.ID, f.seller.ID,
		`{"carrier":"`+long(maxCarrierLength)+`","trackingNumber":"`+long(maxTrackingNumberLength)+`"}`)
	assertHandlerStatus(t, rec, http.StatusOK)
}

type shipMailer struct {
	mu   sync.Mutex
	sent []services.EmailMessage
}

func (m *shipMailer) Configured() bool { return true }

func (m *shipMailer) SendMessage(_ context.Context, msg services.EmailMessage) error {
	m.mu.Lock()
	m.sent = append(m.sent, msg)
	m.mu.Unlock()
	return nil
}

func TestMarkShippedEmitsOrderShippedAndEmailsBuyer(t *testing.T) {
	f := newShipFixture(t)
	var (
		mu  sync.Mutex
		got []services.Event
	)
	mailer := &shipMailer{}
	notifier := notify.New(mailer, nil, f.auth.GetUserByID, "https://scrowpoint.test")
	f.events.Listen(func(ev services.Event) {
		mu.Lock()
		got = append(got, ev)
		mu.Unlock()
		notifier.Handle(ev)
	})

	// Refused attempts report nothing.
	assertHandlerStatus(t, f.ship(http.MethodPost, f.order.ID, f.buyer.ID, `{"carrier":"GIG","trackingNumber":"GIG-9"}`), http.StatusForbidden)
	assertHandlerStatus(t, f.ship(http.MethodPost, f.order.ID, f.seller.ID, `{"carrier":"GIG"}`), http.StatusBadRequest)

	assertHandlerStatus(t, f.ship(http.MethodPost, f.order.ID, f.seller.ID, `{"carrier":"GIG Logistics","trackingNumber":"GIG-777"}`), http.StatusOK)
	notifier.Wait()

	mu.Lock()
	defer mu.Unlock()
	if len(got) != 1 || got[0].Kind != services.EventOrderShipped {
		t.Fatalf("events = %+v, want one %s", got, services.EventOrderShipped)
	}
	ev := got[0]
	if ev.Order.TrackingNumber != "GIG-777" || ev.Order.TrackingCarrier != "GIG Logistics" || ev.SellerID() != f.seller.ID || ev.Order.BuyerID != f.buyer.ID {
		t.Fatalf("shipped event order = %+v", ev.Order)
	}

	mailer.mu.Lock()
	defer mailer.mu.Unlock()
	if len(mailer.sent) != 1 {
		t.Fatalf("sent %d emails, want 1: %+v", len(mailer.sent), mailer.sent)
	}
	msg := mailer.sent[0]
	if msg.Template != "order_shipped" || msg.To != f.buyer.Email {
		t.Fatalf("email = template %q to %q, want order_shipped to the buyer", msg.Template, msg.To)
	}
	if !strings.Contains(msg.Body, "GIG-777") || !strings.Contains(msg.Body, "GIG Logistics") {
		t.Fatalf("order_shipped email does not carry the tracking:\n%s", msg.Body)
	}
}
