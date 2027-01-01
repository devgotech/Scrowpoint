package services

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// testShipTo is a valid delivery address for the seller's own courier.
func testShipTo() *db.CourierAddress { return testShipToIn("Lagos") }

// jsonOf is v as JSON, as a response would carry it.
func jsonOf(t *testing.T, v any) string {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}

func testShipToIn(state string) *db.CourierAddress {
	return &db.CourierAddress{Name: "Ada Obi", Phone: "0803 123 4567", Street: "12 Allen Avenue", City: "Ikeja", State: state}
}

type shipToFixture struct {
	ctx      context.Context
	auth     *AuthService
	listings *ListingService
	orders   *OrderService
	escrow   *EscrowService
	disputes *DisputeService
	events   *eventRecorder
	buyer    *db.User
	seller   *db.User
	other    *db.User // another seller
	stranger *db.User
	admin    *db.User
	mediator *db.User
	listing  *db.Listing
}

func newShipToFixture(t *testing.T) *shipToFixture {
	t.Helper()
	ctx := context.Background()
	auth := NewAuthService()
	f := &shipToFixture{ctx: ctx, auth: auth}
	signUp := func(email string, role db.UserRole) *db.User {
		u, err := auth.SignUp(ctx, SignUpInput{Email: email, Password: "test-pass-123", Name: "Ship To"})
		if err != nil {
			t.Fatalf("SignUp %s: %v", email, err)
		}
		auth.Mu.Lock()
		auth.UsersByID[u.ID].Role = role
		auth.Mu.Unlock()
		return u
	}
	f.buyer = signUp("shipto-buyer@example.com", db.RoleBuyer)
	f.seller = signUp("shipto-seller@example.com", db.RoleSeller)
	f.other = signUp("shipto-other@example.com", db.RoleSeller)
	f.stranger = signUp("shipto-stranger@example.com", db.RoleBuyer)
	f.admin = signUp("shipto-admin@example.com", db.RoleAdmin)
	f.mediator = signUp("shipto-mediator@example.com", db.RoleMediator)

	f.listings = NewListingService(auth)
	f.listing = f.newListing(db.FulfillmentShipping, db.DeliveryFeeAtCheckout)
	f.orders = NewOrderService(f.listings, auth)
	f.escrow = NewEscrowService(f.orders, auth)
	events := NewEvents()
	f.events = &eventRecorder{}
	events.Listen(f.events.listen)
	f.escrow.SetEvents(events)
	f.disputes = NewDisputeService(f.orders, f.escrow, auth)
	return f
}

func (f *shipToFixture) newListing(methods db.FulfillmentMethod, mode db.DeliveryFeeMode) *db.Listing {
	l := &db.Listing{
		ID: uuid.New(), SellerID: f.seller.ID, Status: db.ListingLive, Price: 200000, Currency: "NGN",
		Brand: "Apple", Model: "iPhone 13", LocationState: "Lagos",
		DeliveryMethods: []db.FulfillmentMethod{methods}, DeliveryFeeMode: mode,
		DeliveryFeeSameState: 2000, DeliveryFeeOtherState: 5000,
	}
	f.listings.ListingsByID[l.ID] = l
	return l
}

func (f *shipToFixture) order(t *testing.T) *db.Order {
	t.Helper()
	o, err := f.orders.CreateOrder(f.ctx, f.buyer.ID, CreateOrderInput{ListingID: f.listing.ID, FulfillmentMethod: db.FulfillmentShipping, DeliveryAddress: testShipToIn("Oyo")})
	if err != nil {
		t.Fatalf("CreateOrder: %v", err)
	}
	return o
}

func (f *shipToFixture) pay(t *testing.T, o *db.Order) {
	t.Helper()
	if _, err := f.escrow.FundEscrow(f.ctx, o.ID, f.buyer.ID, db.PaymentMethodCard, "ref-"+o.ID.String()[:8]); err != nil {
		t.Fatalf("FundEscrow: %v", err)
	}
}

func TestSellerCourierOrderNeedsAValidAddress(t *testing.T) {
	f := newShipToFixture(t)
	bad := []struct {
		name string
		addr *db.CourierAddress
	}{
		{"none", nil},
		{"no name", &db.CourierAddress{Phone: "08031234567", Street: "12 Allen Avenue", City: "Ikeja", State: "Lagos"}},
		{"landline", &db.CourierAddress{Name: "Ada", Phone: "012345678", Street: "12 Allen Avenue", City: "Ikeja", State: "Lagos"}},
		{"no street", &db.CourierAddress{Name: "Ada", Phone: "08031234567", City: "Ikeja", State: "Lagos"}},
		{"no city", &db.CourierAddress{Name: "Ada", Phone: "08031234567", Street: "12 Allen Avenue", State: "Lagos"}},
		{"no state", &db.CourierAddress{Name: "Ada", Phone: "08031234567", Street: "12 Allen Avenue", City: "Ikeja"}},
		{"street too long", &db.CourierAddress{Name: "Ada", Phone: "08031234567", Street: strings.Repeat("a", 161), City: "Ikeja", State: "Lagos"}},
	}
	for _, tc := range bad {
		t.Run(tc.name, func(t *testing.T) {
			_, err := f.orders.CreateOrder(f.ctx, f.buyer.ID, CreateOrderInput{ListingID: f.listing.ID, FulfillmentMethod: db.FulfillmentShipping, DeliveryAddress: tc.addr})
			var choiceErr *ErrDeliveryChoice
			if !errors.As(err, &choiceErr) {
				t.Fatalf("CreateOrder = %v, want a delivery choice error", err)
			}
			if len(f.orders.OrdersByID) != 0 {
				t.Fatal("an order was created without a valid address")
			}
		})
	}

	// A valid one: the address's state prices delivery, whatever state is sent.
	o, err := f.orders.CreateOrder(f.ctx, f.buyer.ID, CreateOrderInput{ListingID: f.listing.ID, FulfillmentMethod: db.FulfillmentShipping,
		DeliveryState: "Lagos", DeliveryAddress: testShipToIn("Oyo")})
	if err != nil {
		t.Fatalf("CreateOrder with an address: %v", err)
	}
	if o.DeliveryState != "Oyo" || o.DeliveryFee != 5000 {
		t.Fatalf("order priced for %q at %.0f, want Oyo at 5000", o.DeliveryState, o.DeliveryFee)
	}
	addr := f.orders.shipToCopy(o.ID)
	if addr == nil || addr.Phone != "08031234567" || addr.Street != "12 Allen Avenue" || addr.Postcode != "" {
		t.Fatalf("stored address = %+v", addr)
	}
}

func TestAddressStaysOffTheOrder(t *testing.T) {
	f := newShipToFixture(t)
	o := f.order(t)
	f.pay(t, o)
	for _, viewer := range []uuid.UUID{f.buyer.ID, f.seller.ID, f.admin.ID} {
		got, err := f.orders.GetOrderByID(f.ctx, o.ID, viewer)
		if err != nil {
			t.Fatal(err)
		}
		dump := strings.ToLower(jsonOf(t, got))
		if strings.Contains(dump, "allen avenue") || strings.Contains(dump, "08031234567") {
			t.Fatalf("order JSON carries the address: %s", dump)
		}
	}
	list, _, err := f.orders.ListOrders(f.ctx, f.seller.ID, "seller", "", 1, 20)
	if err != nil || strings.Contains(jsonOf(t, list), "Allen Avenue") {
		t.Fatalf("seller's order list carries the address (err %v)", err)
	}
}

func TestOtherMethodsDontAskForAnAddress(t *testing.T) {
	f := newShipToFixture(t)
	for _, tc := range []struct {
		method db.FulfillmentMethod
		mode   db.DeliveryFeeMode
		state  string
	}{
		{db.FulfillmentPark, db.DeliveryFeeAtCheckout, "Oyo"},
		{db.FulfillmentLocalHandoff, db.DeliveryFeeAtCheckout, ""},
	} {
		l := f.newListing(tc.method, tc.mode)
		o, err := f.orders.CreateOrder(f.ctx, f.buyer.ID, CreateOrderInput{ListingID: l.ID, FulfillmentMethod: tc.method, DeliveryState: tc.state})
		if err != nil {
			t.Fatalf("%s order without an address: %v", tc.method, err)
		}
		// An address sent anyway isn't kept.
		if f.orders.hasShipTo(o.ID) {
			t.Fatalf("%s order kept an address", tc.method)
		}
		if _, err := f.orders.ShipToFor(f.ctx, o.ID, f.buyer.ID, time.Now()); !errors.Is(err, ErrNoShipTo) {
			t.Fatalf("%s ShipToFor = %v, want ErrNoShipTo", tc.method, err)
		}
	}
	if SellerSendsByCourier(db.FulfillmentShipping, db.DeliveryFeeCourier) {
		t.Fatal("courier through Scrowpoint must keep its own address flow")
	}
}

func TestWhoSeesTheAddress(t *testing.T) {
	f := newShipToFixture(t)
	o := f.order(t)
	now := time.Now()

	// Before payment: the buyer and admins, not the seller.
	type want struct {
		user   *db.User
		err    error // nil: sees it
		viewer string
	}
	check := func(stage string, cases []want) {
		t.Helper()
		for _, c := range cases {
			v, err := f.orders.ShipToFor(f.ctx, o.ID, c.user.ID, now)
			switch {
			case c.err == nil && err != nil:
				t.Fatalf("%s: %s refused: %v", stage, c.user.Email, err)
			case c.err == nil && (v.Address.Street != "12 Allen Avenue" || v.Viewer != c.viewer):
				t.Fatalf("%s: %s got %+v", stage, c.user.Email, v)
			case c.err != nil && err == nil:
				t.Fatalf("%s: %s saw the address", stage, c.user.Email)
			case c.err != nil && c.err != errForbidden && !errors.Is(err, c.err):
				t.Fatalf("%s: %s error = %v, want %v", stage, c.user.Email, err, c.err)
			case c.err == errForbidden && !strings.HasPrefix(err.Error(), "forbidden"):
				t.Fatalf("%s: %s error = %v, want forbidden", stage, c.user.Email, err)
			}
		}
	}
	check("unpaid", []want{
		{f.buyer, nil, "buyer"},
		{f.admin, nil, "staff"},
		{f.seller, ErrShipToNotYet, ""},
		{f.other, errForbidden, ""},
		{f.stranger, errForbidden, ""},
		{f.mediator, errForbidden, ""},
	})
	f.pay(t, o)
	check("paid", []want{
		{f.buyer, nil, "buyer"},
		{f.seller, nil, "seller"},
		{f.admin, nil, "staff"},
		{f.other, errForbidden, ""},
		{f.stranger, errForbidden, ""},
		{f.mediator, errForbidden, ""},
	})
	if _, err := f.orders.ShipToFor(f.ctx, o.ID, uuid.Nil, now); err == nil {
		t.Fatal("no viewer saw the address")
	}
	if _, err := f.orders.ShipToFor(f.ctx, uuid.New(), f.buyer.ID, now); err == nil {
		t.Fatal("unknown order answered")
	}
}

// errForbidden marks a case that must get the order's own "forbidden".
var errForbidden = errors.New("forbidden")

func TestSellerGetsTheAddressInTheShipNowEventOnlyOncePaid(t *testing.T) {
	f := newShipToFixture(t)
	o := f.order(t)
	for _, ev := range f.events.events {
		if ev.ShipTo != nil {
			t.Fatalf("%s carried the address before payment", ev.Kind)
		}
	}
	f.pay(t, o)
	var funded *Event
	for i, ev := range f.events.events {
		if ev.Kind == EventOrderFunded {
			funded = &f.events.events[i]
		}
	}
	if funded == nil || funded.ShipTo == nil || funded.ShipTo.Name != "Ada Obi" || funded.ShipTo.Phone != "08031234567" {
		t.Fatalf("order_funded = %+v", funded)
	}
}

func TestPaymentRefusedWithoutAnAddress(t *testing.T) {
	f := newShipToFixture(t)
	o := f.order(t)
	payments := NewPaymentService("sk_test_fake", f.escrow, f.orders, f.auth)
	// An order placed before addresses were asked for.
	f.orders.Mu.Lock()
	delete(f.orders.shipTo, o.ID)
	f.orders.Mu.Unlock()
	if _, err := payments.InitializePaystackTransaction(f.ctx, o.ID, f.buyer.ID); !errors.Is(err, ErrShipToMissing) {
		t.Fatalf("InitializePaystackTransaction = %v, want ErrShipToMissing", err)
	}
	// Checkout again with an address fills it in on the same unpaid order.
	again, err := f.orders.CreateOrder(f.ctx, f.buyer.ID, CreateOrderInput{ListingID: f.listing.ID, FulfillmentMethod: db.FulfillmentShipping, DeliveryAddress: testShipToIn("Oyo")})
	if err != nil || again.ID != o.ID {
		t.Fatalf("CreateOrder again = %v, %v", again, err)
	}
	if !f.orders.hasShipTo(o.ID) {
		t.Fatal("address not kept on the unpaid order")
	}
}

func TestAddressIsDeletedAfterTheOrderEnds(t *testing.T) {
	f := newShipToFixture(t)
	o := f.order(t)
	f.pay(t, o)
	ended := time.Now()
	f.orders.Mu.Lock()
	stored := f.orders.OrdersByID[o.ID]
	stored.EscrowState = db.EscrowStateCompleted
	stored.CompletedAt = &ended
	f.orders.Mu.Unlock()

	// Within the grace period the seller still sees it and nothing is deleted.
	soon := ended.Add(ShipToKeepAfterEnd - time.Hour)
	if _, err := f.orders.ShipToFor(f.ctx, o.ID, f.seller.ID, soon); err != nil {
		t.Fatalf("seller within the grace period: %v", err)
	}
	if n := f.orders.SweepShipTo(soon, f.disputes.OrderCaseOpen); n != 0 {
		t.Fatalf("swept %d within the grace period", n)
	}

	// After it, nobody sees it, even before the sweep runs.
	later := ended.Add(ShipToKeepAfterEnd + time.Hour)
	for _, u := range []*db.User{f.seller, f.buyer, f.admin} {
		if _, err := f.orders.ShipToFor(f.ctx, o.ID, u.ID, later); !errors.Is(err, ErrNoShipTo) {
			t.Fatalf("%s after the grace period: %v", u.Email, err)
		}
	}

	// An open dispute keeps it until the dispute ends.
	f.disputes.Mu.Lock()
	d := &db.Dispute{ID: uuid.New(), OrderID: o.ID, Status: db.DisputeStatusAdminMediation}
	f.disputes.DisputesByID[d.ID] = d
	f.disputes.Mu.Unlock()
	if n := f.orders.SweepShipTo(later, f.disputes.OrderCaseOpen); n != 0 || !f.orders.hasShipTo(o.ID) {
		t.Fatalf("swept %d with a dispute open", n)
	}
	f.disputes.Mu.Lock()
	d.Status = db.DisputeStatusResolved
	f.disputes.Mu.Unlock()
	if n := f.orders.SweepShipTo(later, f.disputes.OrderCaseOpen); n != 1 || f.orders.hasShipTo(o.ID) {
		t.Fatalf("swept %d after the dispute ended; still stored = %v", n, f.orders.hasShipTo(o.ID))
	}
}

func TestEndedOrdersOfEveryKindAreSwept(t *testing.T) {
	f := newShipToFixture(t)
	now := time.Now()
	long := now.Add(-ShipToKeepAfterEnd - time.Hour)
	for _, state := range []db.EscrowState{db.EscrowStateCompleted, db.EscrowStateReleasedManual, db.EscrowStateRefunded, db.EscrowStateCancelled,
		db.EscrowStateFundsHeld, db.EscrowStateDisputed} {
		id := uuid.New()
		f.orders.Mu.Lock()
		f.orders.OrdersByID[id] = &db.Order{ID: id, EscrowState: state, FulfillmentMethod: db.FulfillmentShipping, UpdatedAt: long}
		f.orders.setShipToLocked(id, testShipTo())
		f.orders.Mu.Unlock()
	}
	// An address whose order is gone goes too.
	f.orders.Mu.Lock()
	f.orders.setShipToLocked(uuid.New(), testShipTo())
	f.orders.Mu.Unlock()
	if n := f.orders.SweepShipTo(now, nil); n != 5 {
		t.Fatalf("swept %d, want the 4 ended orders and the orphan", n)
	}
	if len(f.orders.shipTo) != 2 {
		t.Fatalf("%d left, want the 2 orders still going", len(f.orders.shipTo))
	}
}

func TestAccountDeletionForgetsTheAddress(t *testing.T) {
	f := newShipToFixture(t)
	o := f.order(t)
	f.orders.ForgetShipToOf(f.buyer.ID)
	if f.orders.hasShipTo(o.ID) {
		t.Fatal("address kept after the buyer's account was deleted")
	}
}

func TestAddressSurvivesARestart(t *testing.T) {
	f := newShipToFixture(t)
	o := f.order(t)
	f.pay(t, o)
	saved := PersistentServices{
		Auth: f.auth, Listings: f.listings, Orders: f.orders, Escrow: f.escrow, Payments: NewPaymentService("sk_test_fake", f.escrow, f.orders, f.auth),
		Disputes: f.disputes, KYC: NewKYCService(f.auth, NewSmileIDClient("", "")),
		Moderation: NewModerationService(f.auth, nil, f.orders, nil), Notifications: NewNotificationService(),
		Waitlist: NewWaitlistService(), Support: NewSupportService(),
	}
	states, err := saved.Export()
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(states["listings"]), "Allen Avenue") {
		t.Fatal("address saved with the listings")
	}

	auth := NewAuthService()
	listings := NewListingService(auth)
	orders := NewOrderService(listings, auth)
	escrow := NewEscrowService(orders, auth)
	disputes := NewDisputeService(orders, escrow, auth)
	restored := PersistentServices{
		Auth: auth, Listings: listings, Orders: orders, Escrow: escrow, Payments: NewPaymentService("sk_test_fake", escrow, orders, auth),
		Disputes: disputes, KYC: NewKYCService(auth, NewSmileIDClient("", "")), Moderation: NewModerationService(auth, disputes, orders, nil),
		Notifications: NewNotificationService(), Waitlist: NewWaitlistService(), Support: NewSupportService(),
	}
	if err := restored.Restore(states); err != nil {
		t.Fatal(err)
	}
	v, err := orders.ShipToFor(f.ctx, o.ID, f.seller.ID, time.Now())
	if err != nil || v.Address.Name != "Ada Obi" || v.Address.City != "Ikeja" {
		t.Fatalf("restored address for the seller = %+v, %v", v, err)
	}
}
