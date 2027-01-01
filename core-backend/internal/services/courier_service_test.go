package services

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/courier"
	"core-backend/internal/db"
)

// fakeCourier is a courier provider for tests. Webhooks are "signed" with
// the X-Test-Signature header "ok".
type fakeCourier struct {
	mu        sync.Mutex
	rates     []courier.Rate
	quoteErr  error
	prepared  int32
	booked    int32
	cancelled int32
	bookErr   error
	cancelErr error
	shipment  courier.Shipment // what GetShipment answers
	bookGate  chan struct{}    // when set, Book waits for it
	next      courier.WebhookEvent
}

func (p *fakeCourier) Name() string { return "terminal" }

func (p *fakeCourier) Quote(ctx context.Context, req courier.QuoteRequest) ([]courier.Rate, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.quoteErr != nil {
		return nil, p.quoteErr
	}
	return append([]courier.Rate(nil), p.rates...), nil
}

func (p *fakeCourier) Prepare(ctx context.Context, req courier.PrepareRequest) (string, error) {
	n := atomic.AddInt32(&p.prepared, 1)
	return "SH-" + string(rune('0'+n)), nil
}

func (p *fakeCourier) Book(ctx context.Context, shipmentID, rateID string) (courier.Shipment, error) {
	p.mu.Lock()
	gate, err := p.bookGate, p.bookErr
	p.mu.Unlock()
	if gate != nil {
		<-gate
	}
	if err != nil {
		return courier.Shipment{}, err
	}
	atomic.AddInt32(&p.booked, 1)
	return courier.Shipment{ID: shipmentID, Status: courier.StatusBooked, TrackingNumber: "GIG-77", TrackingURL: "https://track.example/GIG-77", LabelURL: "https://label.example/l.pdf"}, nil
}

func (p *fakeCourier) GetShipment(ctx context.Context, shipmentID string) (courier.Shipment, error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	s := p.shipment
	s.ID = shipmentID
	return s, nil
}

func (p *fakeCourier) Cancel(ctx context.Context, shipmentID string) (courier.Shipment, error) {
	p.mu.Lock()
	err := p.cancelErr
	p.mu.Unlock()
	if err != nil {
		return courier.Shipment{}, err
	}
	atomic.AddInt32(&p.cancelled, 1)
	return courier.Shipment{ID: shipmentID, Status: courier.StatusCancelled}, nil
}

func (p *fakeCourier) ParseWebhook(body []byte, header http.Header, now time.Time) (courier.WebhookEvent, error) {
	if header.Get("X-Test-Signature") != "ok" {
		return courier.WebhookEvent{}, courier.ErrBadSignature
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.next, nil
}

type courierFixture struct {
	*moneyFixture
	provider *fakeCourier
	couriers *CourierService
	pickup   db.CourierAddress
	address  db.CourierAddress
}

func newCourierFixture(t *testing.T) *courierFixture {
	t.Helper()
	f := newMoneyFixture(t, "sk_test_x")
	events := NewEvents()
	events.Listen(f.events.listen)
	f.escrow.SetEvents(events)
	f.orders.SetEvents(events)
	now := time.Now()
	p := &fakeCourier{rates: []courier.Rate{
		{ID: "RT-GIG", CourierName: "GIG Logistics", CourierRef: "CA-GIG", Amount: 6500, Currency: "NGN", DeliveryTime: "2 days",
			ExpiresAt: now.Add(15 * time.Minute), PickupAddressRef: "AD-P", DeliveryAddressRef: "AD-D", ParcelRef: "PC-1"},
		{ID: "RT-DHL", CourierName: "DHL", CourierRef: "CA-DHL", Amount: 4200, Currency: "NGN", DeliveryTime: "1 day",
			ExpiresAt: now.Add(15 * time.Minute), PickupAddressRef: "AD-P", DeliveryAddressRef: "AD-D", ParcelRef: "PC-1"},
	}}
	c := NewCourierService(p, f.orders, f.auth)
	c.SetEvents(events)
	cf := &courierFixture{moneyFixture: f, provider: p, couriers: c,
		pickup:  db.CourierAddress{Name: "Ada Obi", Phone: "08031234567", Street: "12 Allen Avenue", City: "Ikeja", State: "Lagos"},
		address: db.CourierAddress{Name: "Tunde Bakare", Phone: "0805 123 4567", Street: "4 Aminu Kano Crescent", City: "Wuse", State: "FCT"},
	}
	if _, err := c.SetPickupAddress(f.ctx, f.seller.ID, cf.pickup); err != nil {
		t.Fatal(err)
	}
	return cf
}

// courierListing is a live listing sent by a courier Scrowpoint books.
func (f *courierFixture) courierListing(price float64) *db.Listing {
	l := f.deliveryListing(price)
	f.listings.Mu.Lock()
	l.DeliveryFeeMode = db.DeliveryFeeCourier
	l.DeliveryMethods = []db.FulfillmentMethod{db.FulfillmentShipping, db.FulfillmentLocalHandoff}
	f.listings.Mu.Unlock()
	return l
}

func (f *courierFixture) quote(listing *db.Listing) *CourierQuoteView {
	f.t.Helper()
	q, err := f.couriers.QuoteForListing(f.ctx, f.buyer.ID, listing.ID, f.address, time.Now())
	if err != nil {
		f.t.Fatal(err)
	}
	return q
}

// courierOrder is a courier order the buyer has paid for (not booked yet).
func (f *courierFixture) courierOrder(price float64) *db.Order {
	f.t.Helper()
	listing := f.courierListing(price)
	q := f.quote(listing)
	order, err := f.orders.CreateOrder(f.ctx, f.buyer.ID, CreateOrderInput{ListingID: listing.ID, FulfillmentMethod: db.FulfillmentShipping,
		CourierQuoteID: q.QuoteID, CourierRateID: "RT-GIG"})
	if err != nil {
		f.t.Fatal(err)
	}
	if _, err := f.escrow.FundEscrow(f.ctx, order.ID, f.buyer.ID, db.PaymentMethodCard, "SP-CHG-"+order.ID.String()[:8]); err != nil {
		f.t.Fatal(err)
	}
	return order
}

func (f *courierFixture) bookedOrder(price float64) *db.Order {
	f.t.Helper()
	order := f.courierOrder(price)
	if err := f.couriers.BookOrder(f.ctx, order.ID, time.Now()); err != nil {
		f.t.Fatal(err)
	}
	return order
}

func (f *courierFixture) hook(ev courier.WebhookEvent) error {
	f.provider.mu.Lock()
	f.provider.next = ev
	f.provider.mu.Unlock()
	return f.couriers.HandleWebhook(f.ctx, "terminal", []byte("{}"), http.Header{"X-Test-Signature": []string{"ok"}}, time.Now())
}

func (f *courierFixture) shipmentOf(id uuid.UUID) string {
	return f.storedOrder(id).Courier.ShipmentID
}

func TestCourierQuoteIsCheckedAtCheckout(t *testing.T) {
	f := newCourierFixture(t)
	listing := f.courierListing(100000)
	q := f.quote(listing)
	if len(q.Rates) != 2 || q.Rates[0].Courier != "DHL" || q.Rates[0].Amount != 4200 {
		t.Fatalf("quote = %+v, want cheapest first", q)
	}

	var choiceErr *ErrDeliveryChoice
	in := CreateOrderInput{ListingID: listing.ID, FulfillmentMethod: db.FulfillmentShipping, CourierQuoteID: q.QuoteID}
	cases := []struct {
		name  string
		buyer uuid.UUID
		quote string
		rate  string
	}{
		{"no courier chosen", f.buyer.ID, "", ""},
		{"unknown quote", f.buyer.ID, "cq_nope", "RT-GIG"},
		{"rate not in the quote", f.buyer.ID, q.QuoteID, "RT-CHEAP"},
	}
	for _, tc := range cases {
		in.CourierQuoteID, in.CourierRateID = tc.quote, tc.rate
		if _, err := f.orders.CreateOrder(f.ctx, tc.buyer, in); !errors.As(err, &choiceErr) {
			t.Errorf("%s: err = %v, want a delivery choice error", tc.name, err)
		}
	}
	// Another buyer can't use this buyer's quote.
	other := f.signUp("other@example.com", "Chidi Eze", false)
	in.CourierQuoteID, in.CourierRateID = q.QuoteID, "RT-GIG"
	if _, err := f.orders.CreateOrder(f.ctx, other.ID, in); !errors.As(err, &choiceErr) {
		t.Errorf("someone else's quote: err = %v", err)
	}

	// The price comes from the stored quote: ₦6,500, escrow fee on the item only.
	order, err := f.orders.CreateOrder(f.ctx, f.buyer.ID, in)
	if err != nil {
		t.Fatal(err)
	}
	want := db.WithPaymentFee(db.EscrowQuote{ItemPrice: 100000, DeliveryFee: 6500, PlatformFee: 5000, Currency: "NGN"})
	if order.DeliveryFee != 6500 || order.DeliveryFeeMode != db.DeliveryFeeCourier || order.PlatformFee != 5000 ||
		order.TotalAmount != want.TotalDue || order.DeliveryState != "FCT" {
		t.Fatalf("order = fee %v mode %q platform %v total %v state %q", order.DeliveryFee, order.DeliveryFeeMode, order.PlatformFee, order.TotalAmount, order.DeliveryState)
	}
	cs := f.storedOrder(order.ID).Courier
	if cs == nil || cs.RateID != "RT-GIG" || cs.CourierName != "GIG Logistics" || cs.Amount != 6500 || cs.BookingStatus != db.CourierBookingNone {
		t.Fatalf("courier = %+v", cs)
	}
	if addr, ok := f.couriers.DeliveryAddress(order.ID); !ok || addr.Phone != "08051234567" || addr.Street != "4 Aminu Kano Crescent" {
		t.Fatalf("delivery address = %+v, %v", addr, ok)
	}

	// The buyer sees the courier, never the provider's ids or Scrowpoint's cost.
	seen, err := f.orders.GetOrderByID(f.ctx, order.ID, f.buyer.ID)
	if err != nil || seen.Courier == nil || seen.Courier.CourierName != "GIG Logistics" || seen.Courier.RateID != "" || seen.Courier.ParcelRef != "" {
		t.Fatalf("buyer's order courier = %+v, %v", seen.Courier, err)
	}
}

func TestCourierQuoteExpires(t *testing.T) {
	f := newCourierFixture(t)
	listing := f.courierListing(100000)
	q := f.quote(listing)
	_, _, err := f.couriers.chosenRate(f.buyer.ID, listing.ID, q.QuoteID, "RT-GIG", time.Now().Add(16*time.Minute))
	if err != errCourierQuoteExpired {
		t.Fatalf("after 16 minutes: err = %v, want expired", err)
	}
	if _, _, err := f.couriers.chosenRate(f.buyer.ID, listing.ID, q.QuoteID, "RT-GIG", time.Now().Add(time.Minute)); err != nil {
		t.Fatalf("after a minute: %v", err)
	}
	// A rate that lapses sooner limits the quote.
	f.provider.mu.Lock()
	f.provider.rates[0].ExpiresAt = time.Now().Add(2 * time.Minute)
	f.provider.mu.Unlock()
	q = f.quote(listing)
	if q.ExpiresAt.After(time.Now().Add(3 * time.Minute)) {
		t.Fatalf("quote expires %v, want within the shortest rate", q.ExpiresAt)
	}
}

func TestCourierQuoteRefusals(t *testing.T) {
	f := newCourierFixture(t)
	listing := f.courierListing(100000)

	// The seller can't quote their own listing.
	if _, err := f.couriers.QuoteForListing(f.ctx, f.seller.ID, listing.ID, f.address, time.Now()); err == nil {
		t.Error("seller quoted their own listing")
	}
	// A bad phone is refused before the provider is asked.
	bad := f.address
	bad.Phone = "12345"
	var choiceErr *ErrDeliveryChoice
	if _, err := f.couriers.QuoteForListing(f.ctx, f.buyer.ID, listing.ID, bad, time.Now()); !errors.As(err, &choiceErr) {
		t.Errorf("bad phone: %v", err)
	}
	// A listing not in courier mode has no courier prices.
	plain := f.deliveryListing(100000)
	if _, err := f.couriers.QuoteForListing(f.ctx, f.buyer.ID, plain.ID, f.address, time.Now()); !errors.As(err, &choiceErr) {
		t.Errorf("checkout-fee listing: %v", err)
	}
	// No route; provider down.
	f.provider.mu.Lock()
	f.provider.quoteErr = courier.ErrNoRates
	f.provider.mu.Unlock()
	if _, err := f.couriers.QuoteForListing(f.ctx, f.buyer.ID, listing.ID, f.address, time.Now()); !errors.Is(err, ErrCourierNoRoute) {
		t.Errorf("no rates: %v", err)
	}
	f.provider.mu.Lock()
	f.provider.quoteErr = errors.New("boom")
	f.provider.mu.Unlock()
	if _, err := f.couriers.QuoteForListing(f.ctx, f.buyer.ID, listing.ID, f.address, time.Now()); !errors.Is(err, ErrCourierUnavailable) {
		t.Errorf("provider down: %v", err)
	}
	// At most 30 price checks an hour per buyer.
	f.provider.mu.Lock()
	f.provider.quoteErr = nil
	f.provider.mu.Unlock()
	var err error
	for i := 0; i < courierQuotesPerHour+1; i++ {
		_, err = f.couriers.QuoteForListing(f.ctx, f.buyer.ID, listing.ID, f.address, time.Now())
	}
	if !errors.Is(err, ErrCourierQuoteLimit) {
		t.Errorf("after the limit: %v", err)
	}
}

func TestCourierBookedOnlyAfterPaymentAndOnce(t *testing.T) {
	f := newCourierFixture(t)
	listing := f.courierListing(100000)
	q := f.quote(listing)
	order, err := f.orders.CreateOrder(f.ctx, f.buyer.ID, CreateOrderInput{ListingID: listing.ID, FulfillmentMethod: db.FulfillmentShipping,
		CourierQuoteID: q.QuoteID, CourierRateID: "RT-GIG"})
	if err != nil {
		t.Fatal(err)
	}
	// Not paid: nothing is booked, by a call or by the sweep.
	if err := f.couriers.BookOrder(f.ctx, order.ID, time.Now()); !errors.Is(err, ErrCourierNotBookable) {
		t.Fatalf("unpaid: %v", err)
	}
	if run := f.couriers.Sweep(f.ctx, time.Now()); run.Booked != 0 || atomic.LoadInt32(&f.provider.booked) != 0 {
		t.Fatalf("sweep booked an unpaid order: %+v", run)
	}

	if _, err := f.escrow.FundEscrow(f.ctx, order.ID, f.buyer.ID, db.PaymentMethodCard, "SP-CHG-1"); err != nil {
		t.Fatal(err)
	}
	// Many at once (payment confirmation, the sweep, a retry): one label.
	f.provider.mu.Lock()
	f.provider.bookGate = make(chan struct{})
	gate := f.provider.bookGate
	f.provider.mu.Unlock()
	var wg sync.WaitGroup
	var ok int32
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if err := f.couriers.BookOrder(f.ctx, order.ID, time.Now()); err == nil {
				atomic.AddInt32(&ok, 1)
			}
		}()
	}
	wg.Add(1)
	go func() {
		defer wg.Done()
		atomic.AddInt32(&ok, int32(f.couriers.Sweep(f.ctx, time.Now()).Booked))
	}()
	time.Sleep(50 * time.Millisecond)
	close(gate)
	wg.Wait()
	if n := atomic.LoadInt32(&f.provider.booked); n != 1 || ok != 1 || atomic.LoadInt32(&f.provider.prepared) != 1 {
		t.Fatalf("booked %d times, %d calls succeeded, %d shipments made; want 1", n, ok, f.provider.prepared)
	}
	cs := f.storedOrder(order.ID).Courier
	if cs.BookingStatus != db.CourierBookingBooked || cs.TrackingNo != "GIG-77" || cs.CourierCost != 6500 || cs.BookedAt == nil {
		t.Fatalf("courier = %+v", cs)
	}
	if f.count(EventOrderCourierBooked) != 1 {
		t.Fatalf("booked events = %d", f.count(EventOrderCourierBooked))
	}
	// Booked once means booked once, even after it's sent.
	if err := f.couriers.BookOrder(f.ctx, order.ID, time.Now()); !errors.Is(err, ErrCourierNotBookable) {
		t.Fatalf("again: %v", err)
	}
}

func TestCourierBookedInTheBackgroundAfterPaystack(t *testing.T) {
	f := newCourierFixture(t)
	f.couriers.SetAutoBook(true)
	f.payments.SetCouriers(f.couriers)
	order := f.courierOrder(100000) // FundEscrow directly: no booking
	f.couriers.OrderFunded(order.ID)
	f.couriers.Wait()
	if got := f.storedOrder(order.ID).Courier.BookingStatus; got != db.CourierBookingBooked {
		t.Fatalf("booking = %q", got)
	}
}

func TestCourierBookingFailureLeavesTheSellerToShip(t *testing.T) {
	f := newCourierFixture(t)
	f.provider.mu.Lock()
	f.provider.bookErr = errors.New("insufficient wallet balance")
	f.provider.mu.Unlock()
	order := f.courierOrder(100000)
	if err := f.couriers.BookOrder(f.ctx, order.ID, time.Now()); err == nil {
		t.Fatal("booking succeeded")
	}
	got := f.storedOrder(order.ID)
	if got.EscrowState != db.EscrowStateFundsHeld || got.Courier.BookingStatus != db.CourierBookingFailed || got.Courier.StaffAlert == "" {
		t.Fatalf("after failure: state %s courier %+v", got.EscrowState, got.Courier)
	}
	if f.count(EventOrderCourierBookingFailed) != 1 {
		t.Fatal("seller and buyer weren't told")
	}
	// Never retried, not even by the sweep.
	f.provider.mu.Lock()
	f.provider.bookErr = nil
	f.provider.mu.Unlock()
	f.couriers.Sweep(f.ctx, time.Now())
	if atomic.LoadInt32(&f.provider.booked) != 0 {
		t.Fatal("a failed booking was retried")
	}
	if issues := f.couriers.Issues(); len(issues) != 1 || issues[0].OrderID != order.ID {
		t.Fatalf("issues = %+v", issues)
	}

	// The seller sends it the usual way and is paid the delivery fee.
	f.release(order)
	if got := f.storedOrder(order.ID).SellerPayoutAmount; got != 106500 {
		t.Fatalf("payout = %v, want item and delivery fee", got)
	}
}

func TestCourierUncertainBookingIsCheckedNotRepeated(t *testing.T) {
	f := newCourierFixture(t)
	f.provider.mu.Lock()
	f.provider.bookErr = courier.ErrUncertain
	f.provider.shipment = courier.Shipment{Status: courier.StatusBooked, TrackingNumber: "GIG-88"}
	f.provider.mu.Unlock()
	order := f.courierOrder(100000)
	if err := f.couriers.BookOrder(f.ctx, order.ID, time.Now()); err != nil {
		t.Fatalf("uncertain but booked: %v", err)
	}
	if cs := f.storedOrder(order.ID).Courier; cs.BookingStatus != db.CourierBookingBooked || cs.TrackingNo != "GIG-88" {
		t.Fatalf("courier = %+v", cs)
	}

	// Not booked after all: failed, for the seller to send.
	f.provider.mu.Lock()
	f.provider.shipment = courier.Shipment{Status: courier.StatusDraft}
	f.provider.mu.Unlock()
	other := f.courierOrder(100000)
	if err := f.couriers.BookOrder(f.ctx, other.ID, time.Now()); err == nil {
		t.Fatal("uncertain and not booked: succeeded")
	}
	if cs := f.storedOrder(other.ID).Courier; cs.BookingStatus != db.CourierBookingFailed {
		t.Fatalf("courier = %+v", cs)
	}
}

func TestCourierInterruptedBookingIsSettledBySweep(t *testing.T) {
	f := newCourierFixture(t)
	order := f.courierOrder(100000)
	// A restart in the middle of booking: claimed, shipment made, no result.
	started := time.Now().Add(-courierBookingStale - time.Minute)
	f.orders.Mu.Lock()
	updateCourierLocked(f.orders.OrdersByID[order.ID], func(cs *db.CourierShipment) {
		cs.BookingStatus, cs.BookingStartedAt, cs.ShipmentID = db.CourierBookingInProgress, &started, "SH-7"
	})
	f.orders.Mu.Unlock()
	f.provider.mu.Lock()
	f.provider.shipment = courier.Shipment{Status: courier.StatusBooked, TrackingNumber: "GIG-99"}
	f.provider.mu.Unlock()
	if run := f.couriers.Sweep(f.ctx, time.Now()); run.Resolved != 1 {
		t.Fatalf("sweep = %+v", run)
	}
	if cs := f.storedOrder(order.ID).Courier; cs.BookingStatus != db.CourierBookingBooked || cs.TrackingNo != "GIG-99" {
		t.Fatalf("courier = %+v", cs)
	}
	if atomic.LoadInt32(&f.provider.booked) != 0 {
		t.Fatal("booked again")
	}
}

func TestCourierCheckpointBeforeBooking(t *testing.T) {
	f := newCourierFixture(t)
	order := f.courierOrder(100000)
	var sawClaim bool
	f.couriers.SetCheckpoint(func(context.Context) error {
		f.orders.Mu.RLock()
		cs := f.orders.OrdersByID[order.ID].Courier
		sawClaim = cs.BookingStatus == db.CourierBookingInProgress && cs.ShipmentID != ""
		f.orders.Mu.RUnlock()
		return errors.New("disk full")
	})
	if err := f.couriers.BookOrder(f.ctx, order.ID, time.Now()); err == nil {
		t.Fatal("booked without saving first")
	}
	if !sawClaim || atomic.LoadInt32(&f.provider.booked) != 0 {
		t.Fatalf("claim saved %v, booked %d", sawClaim, f.provider.booked)
	}
	// Released for the next sweep.
	if cs := f.storedOrder(order.ID).Courier; cs.BookingStatus != db.CourierBookingNone {
		t.Fatalf("courier = %+v", cs)
	}
}

func TestCourierReleaseKeepsTheDeliveryFee(t *testing.T) {
	f := newCourierFixture(t)
	order := f.bookedOrder(100000)
	f.release(order)
	got := f.storedOrder(order.ID)
	if got.SellerPayoutAmount != 100000 {
		t.Fatalf("payout = %v, want the item price only (Scrowpoint paid the courier)", got.SellerPayoutAmount)
	}
	ledger, err := f.escrow.GetLedger(f.ctx, order.ID, f.buyer.ID)
	if err != nil {
		t.Fatal(err)
	}
	var fee float64
	for _, e := range ledger {
		if e.TransactionType == db.EscrowTxCourierFee {
			fee += e.Amount
		}
	}
	if fee != 6500 {
		t.Fatalf("courier fee in the ledger = %v, want 6500", fee)
	}
	if last := ledger[len(ledger)-1]; last.BalanceAfter != 0 {
		t.Fatalf("escrow left holding %v", last.BalanceAfter)
	}
}

func TestCourierRefundBeforePickupCancelsTheLabel(t *testing.T) {
	f := newCourierFixture(t)
	order := f.bookedOrder(100000)
	got, err := f.escrow.RefundBuyer(f.ctx, order.ID, "test")
	if err != nil {
		t.Fatal(err)
	}
	if got.BuyerRefundAmount != 106500 {
		t.Fatalf("refund = %v, want item and delivery fee", got.BuyerRefundAmount)
	}
	if run := f.couriers.Sweep(f.ctx, time.Now()); run.Cancelled != 1 {
		t.Fatalf("sweep = %+v", run)
	}
	if cs := f.storedOrder(order.ID).Courier; cs.BookingStatus != db.CourierBookingCancelled || atomic.LoadInt32(&f.provider.cancelled) != 1 {
		t.Fatalf("courier = %+v", cs)
	}
	// Once.
	f.couriers.Sweep(f.ctx, time.Now())
	if atomic.LoadInt32(&f.provider.cancelled) != 1 {
		t.Fatal("cancelled twice")
	}

	// A cancel the provider refuses goes to staff.
	f.provider.mu.Lock()
	f.provider.cancelErr = errors.New("already picked up")
	f.provider.mu.Unlock()
	second := f.bookedOrder(100000)
	if _, err := f.escrow.RefundBuyer(f.ctx, second.ID, "test"); err != nil {
		t.Fatal(err)
	}
	f.couriers.Sweep(f.ctx, time.Now())
	if cs := f.storedOrder(second.ID).Courier; cs.BookingStatus != db.CourierBookingCancelFail || cs.StaffAlert == "" {
		t.Fatalf("courier = %+v", cs)
	}
}

func TestCourierWebhookSignatureAndDuplicates(t *testing.T) {
	f := newCourierFixture(t)
	order := f.bookedOrder(100000)
	ev := courier.WebhookEvent{Kind: courier.EventPickedUp, Key: "EV-1", ShipmentIDs: []string{f.shipmentOf(order.ID)}, OccurredAt: time.Now()}
	f.provider.next = ev
	if err := f.couriers.HandleWebhook(f.ctx, "terminal", []byte("{}"), http.Header{}, time.Now()); !errors.Is(err, courier.ErrBadSignature) {
		t.Fatalf("unsigned: %v", err)
	}
	if f.storedOrder(order.ID).EscrowState != db.EscrowStateFundsHeld {
		t.Fatal("an unsigned webhook changed the order")
	}
	if err := f.couriers.HandleWebhook(f.ctx, "shipbubble", []byte("{}"), http.Header{"X-Test-Signature": []string{"ok"}}, time.Now()); !errors.Is(err, ErrCourierUnknownProvider) {
		t.Fatalf("other provider: %v", err)
	}
	for i := 0; i < 3; i++ {
		if err := f.hook(ev); err != nil {
			t.Fatal(err)
		}
	}
	if n := f.count(EventOrderShipped); n != 1 {
		t.Fatalf("shipped events = %d, want 1 (duplicates ignored)", n)
	}
	// A shipment we don't know is accepted and ignored.
	if err := f.hook(courier.WebhookEvent{Kind: courier.EventDelivered, Key: "EV-2", ShipmentIDs: []string{"SH-unknown"}}); err != nil {
		t.Fatal(err)
	}
}

func TestCourierWebhookSteps(t *testing.T) {
	f := newCourierFixture(t)
	order := f.bookedOrder(100000)
	sh := f.shipmentOf(order.ID)

	// Collected: sent, with the courier's tracking.
	if err := f.hook(courier.WebhookEvent{Kind: courier.EventPickedUp, Key: "a", ShipmentIDs: []string{sh}, OccurredAt: time.Now()}); err != nil {
		t.Fatal(err)
	}
	got := f.storedOrder(order.ID)
	if got.EscrowState != db.EscrowStateInTransit || got.TrackingCarrier != "GIG Logistics" || got.TrackingNumber != "GIG-77" || got.ShippedAt == nil {
		t.Fatalf("after pickup: %s %q %q", got.EscrowState, got.TrackingCarrier, got.TrackingNumber)
	}

	// Delivered: the 48-hour check starts; no money moves.
	if err := f.hook(courier.WebhookEvent{Kind: courier.EventDelivered, Key: "b", ShipmentIDs: []string{sh}, OccurredAt: time.Now()}); err != nil {
		t.Fatal(err)
	}
	got = f.storedOrder(order.ID)
	if got.EscrowState != db.EscrowStateInspectionPeriod || got.InspectionExpiresAt == nil || got.SellerPayoutAmount != 0 || got.CompletedAt != nil {
		t.Fatalf("after delivery: %s payout %v", got.EscrowState, got.SellerPayoutAmount)
	}
	if f.count(EventOrderDelivered) != 1 {
		t.Fatal("buyer not told it was delivered")
	}
	// The buyer can still say it never came: disputes are open in the
	// inspection period (DisputeService.OpenDispute).

	// Returned: everyone told, staff alerted, no money.
	if err := f.hook(courier.WebhookEvent{Kind: courier.EventReturned, Key: "c", ShipmentIDs: []string{sh}, OccurredAt: time.Now()}); err != nil {
		t.Fatal(err)
	}
	got = f.storedOrder(order.ID)
	if got.Courier.ReturnedAt == nil || got.Courier.StaffAlert == "" || got.EscrowState != db.EscrowStateInspectionPeriod {
		t.Fatalf("after return: %+v", got.Courier)
	}
}

// Checking for updates takes the order's step when Terminal says the courier
// has it or has delivered it, as the webhook would; a booked shipment changes
// nothing.
func TestCourierRefreshTakesSteps(t *testing.T) {
	f := newCourierFixture(t)
	order := f.bookedOrder(100000)
	f.bookedAgo(order.ID, 3*time.Hour)
	now := time.Now()

	f.provider.mu.Lock()
	f.provider.shipment = courier.Shipment{Status: courier.StatusBooked, TrackingNumber: "GIG-77"}
	f.provider.mu.Unlock()
	f.couriers.RefreshTracking(f.ctx, order.ID, now)
	if got := f.storedOrder(order.ID); got.EscrowState != db.EscrowStateFundsHeld || got.Courier.PickedUpAt != nil {
		t.Fatalf("booked: %s", got.EscrowState)
	}

	collected := now.Add(-10 * time.Minute)
	f.provider.mu.Lock()
	f.provider.shipment = courier.Shipment{Status: courier.StatusBooked, TrackingNumber: "GIG-77",
		Events: []courier.TrackEvent{{At: collected, Status: courier.StatusInTransit, Description: "Shipment picked up"}}}
	f.provider.mu.Unlock()
	now = now.Add(3 * time.Minute)
	f.couriers.RefreshTracking(f.ctx, order.ID, now)
	got := f.storedOrder(order.ID)
	if got.EscrowState != db.EscrowStateInTransit || got.ShippedAt == nil || !got.ShippedAt.Equal(collected) || got.TrackingCarrier != "GIG Logistics" {
		t.Fatalf("collected: %s shipped %v", got.EscrowState, got.ShippedAt)
	}
	if f.count(EventOrderShipped) != 1 {
		t.Fatal("buyer not told it was sent")
	}

	// Reported again: nothing happens twice.
	now = now.Add(3 * time.Minute)
	f.couriers.RefreshTracking(f.ctx, order.ID, now)
	if f.count(EventOrderShipped) != 1 {
		t.Fatal("sent twice")
	}

	f.provider.mu.Lock()
	f.provider.shipment = courier.Shipment{Status: courier.StatusDelivered, TrackingNumber: "GIG-77"}
	f.provider.mu.Unlock()
	now = now.Add(3 * time.Minute)
	f.couriers.RefreshTracking(f.ctx, order.ID, now)
	got = f.storedOrder(order.ID)
	if got.EscrowState != db.EscrowStateInspectionPeriod || got.InspectionExpiresAt == nil || got.CompletedAt != nil || got.SellerPayoutAmount != 0 {
		t.Fatalf("delivered: %s", got.EscrowState)
	}
}

func TestCourierDeliveredWithoutPickupEvent(t *testing.T) {
	f := newCourierFixture(t)
	order := f.bookedOrder(100000)
	if err := f.hook(courier.WebhookEvent{Kind: courier.EventDelivered, Key: "d", ShipmentIDs: []string{f.shipmentOf(order.ID)}, OccurredAt: time.Now()}); err != nil {
		t.Fatal(err)
	}
	got := f.storedOrder(order.ID)
	if got.EscrowState != db.EscrowStateInspectionPeriod || got.ShippedAt == nil || got.CompletedAt != nil {
		t.Fatalf("state %s", got.EscrowState)
	}
}

func TestCourierPickupFailedAndCancelled(t *testing.T) {
	f := newCourierFixture(t)
	order := f.bookedOrder(100000)
	sh := f.shipmentOf(order.ID)
	if err := f.hook(courier.WebhookEvent{Kind: courier.EventPickupFailed, Key: "f", ShipmentIDs: []string{sh}, NextAction: "wait"}); err != nil {
		t.Fatal(err)
	}
	got := f.storedOrder(order.ID)
	if got.EscrowState != db.EscrowStateFundsHeld || got.Courier.PickupFailedAt == nil || got.Courier.StaffAlert == "" {
		t.Fatalf("after failed pickup: %s %+v", got.EscrowState, got.Courier)
	}
	if f.count(EventOrderCourierUpdate) != 1 {
		t.Fatal("not told")
	}
	// The courier cancels: the seller sends it, and is paid the fee.
	if err := f.hook(courier.WebhookEvent{Kind: courier.EventCancelled, Key: "g", ShipmentIDs: []string{sh}}); err != nil {
		t.Fatal(err)
	}
	got = f.storedOrder(order.ID)
	if got.Courier.BookingStatus != db.CourierBookingCancelled || got.CourierLabelPaid() || got.SellerAmount() != 106500 {
		t.Fatalf("after courier cancel: %+v, seller amount %v", got.Courier, got.SellerAmount())
	}
}

func TestCourierIssueListAndResolve(t *testing.T) {
	f := newCourierFixture(t)
	order := f.bookedOrder(100000)
	sh := f.shipmentOf(order.ID)
	if err := f.hook(courier.WebhookEvent{Kind: courier.EventPickupFailed, Key: "r1", ShipmentIDs: []string{sh}, NextAction: "wait"}); err != nil {
		t.Fatal(err)
	}
	issues := f.couriers.Issues()
	if len(issues) != 1 || issues[0].OrderID != order.ID || issues[0].TrackingNo != "GIG-77" || issues[0].TrackingURL != "https://track.example/GIG-77" {
		t.Fatalf("issues = %+v", issues)
	}
	alert := issues[0].Alert
	staff := uuid.New()

	if err := f.couriers.ClearIssue(order.ID, staff, strings.Repeat("x", MaxCourierResolveNote+1)); !errors.Is(err, ErrCourierNoteTooLong) {
		t.Fatalf("long note: %v", err)
	}
	if len(f.couriers.Issues()) != 1 {
		t.Fatal("a refused resolve cleared the problem")
	}
	if err := f.couriers.ClearIssue(order.ID, staff, "  Rider booked for Monday  "); err != nil {
		t.Fatal(err)
	}
	cs := f.storedOrder(order.ID).Courier
	if cs.StaffAlert != "" || cs.StaffAlertAt != nil || cs.ResolvedAlert != alert || cs.ResolvedBy == nil || *cs.ResolvedBy != staff ||
		cs.ResolvedAt == nil || cs.ResolvedNote != "Rider booked for Monday" {
		t.Fatalf("after resolve: %+v", cs)
	}
	if len(f.couriers.Issues()) != 0 {
		t.Fatal("still listed")
	}
	if err := f.couriers.ClearIssue(order.ID, staff, ""); !errors.Is(err, ErrNoCourierIssue) {
		t.Fatalf("second resolve: %v", err)
	}
	if err := f.couriers.ClearIssue(uuid.New(), staff, ""); !errors.Is(err, ErrNoCourierIssue) {
		t.Fatalf("unknown order: %v", err)
	}
}

// cancelPendingCourier is a booked courier order the buyer cancelled for
// late shipping at cancelledAt.
// bookedAgo moves the booking back in time, so tracking lines dated after it
// are believed.
func (f *courierFixture) bookedAgo(orderID uuid.UUID, d time.Duration) {
	f.t.Helper()
	booked := time.Now().Add(-d)
	f.orders.Mu.Lock()
	f.orders.OrdersByID[orderID].Courier.BookedAt = &booked
	f.orders.Mu.Unlock()
}

func (f *courierFixture) cancelPendingCourier() (*db.Order, time.Time) {
	f.t.Helper()
	order := f.bookedOrder(100000)
	paid := time.Now().Add(-ShipByWindow - time.Hour)
	f.orders.Mu.Lock()
	f.orders.OrdersByID[order.ID].PaidAt = &paid
	// Booked soon after payment, long before the ship-by time passed.
	booked := paid.Add(time.Minute)
	f.orders.OrdersByID[order.ID].Courier.BookedAt = &booked
	f.orders.Mu.Unlock()
	f.setShipBy(order.ID, paid.Add(ShipByWindow))
	now := time.Now()
	if _, err := f.escrow.BuyerShipCancel(f.ctx, order.ID, f.buyer.ID, now); err != nil {
		f.t.Fatalf("buyer cancel: %v", err)
	}
	return order, now
}

func TestCourierPickupDuringCancelPending(t *testing.T) {
	t.Run("collected before the cancel", func(t *testing.T) {
		f := newCourierFixture(t)
		order, cancelledAt := f.cancelPendingCourier()
		if err := f.hook(courier.WebhookEvent{Kind: courier.EventPickedUp, Key: "p1", ShipmentIDs: []string{f.shipmentOf(order.ID)}, OccurredAt: cancelledAt.Add(-time.Hour)}); err != nil {
			t.Fatal(err)
		}
		got := f.storedOrder(order.ID)
		if got.EscrowState != db.EscrowStateInTransit || got.ShipCancel.Outcome != db.ShipCancelObjected || got.ShipCancel.Objection == nil {
			t.Fatalf("state %s, cancel %+v", got.EscrowState, got.ShipCancel)
		}
	})
	t.Run("a pickup time before the booking is not believed", func(t *testing.T) {
		f := newCourierFixture(t)
		order, _ := f.cancelPendingCourier()
		f.orders.Mu.Lock()
		before := f.orders.OrdersByID[order.ID].Courier.BookedAt.Add(-time.Hour)
		f.orders.Mu.Unlock()
		if err := f.hook(courier.WebhookEvent{Kind: courier.EventUpdated, Key: "pb", ShipmentIDs: []string{f.shipmentOf(order.ID)},
			Progress: courier.EventPickedUp, ProgressAt: before}); err != nil {
			t.Fatal(err)
		}
		got := f.storedOrder(order.ID)
		if got.EscrowState != db.EscrowStateCancelPending || got.ShipCancel.Outcome != "" || got.Courier.StaffAlert == "" {
			t.Fatalf("state %s, cancel %+v", got.EscrowState, got.ShipCancel)
		}
		// The same for an explicit pickup webhook.
		f2 := newCourierFixture(t)
		order2, _ := f2.cancelPendingCourier()
		f2.orders.Mu.Lock()
		before2 := f2.orders.OrdersByID[order2.ID].Courier.BookedAt.Add(-time.Hour)
		f2.orders.Mu.Unlock()
		if err := f2.hook(courier.WebhookEvent{Kind: courier.EventPickedUp, Key: "pb2", ShipmentIDs: []string{f2.shipmentOf(order2.ID)}, OccurredAt: before2}); err != nil {
			t.Fatal(err)
		}
		if got := f2.storedOrder(order2.ID); got.EscrowState != db.EscrowStateCancelPending || got.ShipCancel.Outcome != "" {
			t.Fatalf("webhook: state %s, cancel %+v", got.EscrowState, got.ShipCancel)
		}
	})
	t.Run("collected after the cancel", func(t *testing.T) {
		f := newCourierFixture(t)
		order, cancelledAt := f.cancelPendingCourier()
		if err := f.hook(courier.WebhookEvent{Kind: courier.EventPickedUp, Key: "p2", ShipmentIDs: []string{f.shipmentOf(order.ID)}, OccurredAt: cancelledAt.Add(time.Minute)}); err != nil {
			t.Fatal(err)
		}
		got := f.storedOrder(order.ID)
		if got.EscrowState != db.EscrowStateCancelPending || got.ShipCancel.Outcome != "" || got.Courier.StaffAlert == "" {
			t.Fatalf("state %s, cancel %+v", got.EscrowState, got.ShipCancel)
		}
		// Delivered while the cancel stands: no money, buyer told.
		if err := f.hook(courier.WebhookEvent{Kind: courier.EventDelivered, Key: "p3", ShipmentIDs: []string{f.shipmentOf(order.ID)}, OccurredAt: time.Now()}); err != nil {
			t.Fatal(err)
		}
		if got := f.storedOrder(order.ID); got.EscrowState != db.EscrowStateCancelPending {
			t.Fatalf("state %s", got.EscrowState)
		}
		// Reported again by later updates: staff and the buyer are told once,
		// and a cleared alert stays cleared.
		told := f.count(EventOrderCourierUpdate)
		if err := f.couriers.ClearIssue(order.ID, uuid.New(), ""); err != nil {
			t.Fatal(err)
		}
		if err := f.hook(courier.WebhookEvent{Kind: courier.EventUpdated, Key: "p4", ShipmentIDs: []string{f.shipmentOf(order.ID)},
			Progress: courier.EventDelivered, OccurredAt: time.Now()}); err != nil {
			t.Fatal(err)
		}
		if got := f.storedOrder(order.ID); got.EscrowState != db.EscrowStateCancelPending || got.Courier.StaffAlert != "" || f.count(EventOrderCourierUpdate) != told {
			t.Fatalf("delivered twice: state %s alert %q", got.EscrowState, got.Courier.StaffAlert)
		}
	})
}

// An update whose shipment was collected takes the pickup step once; one
// that only says "returned" or has no step changes nothing.
func TestCourierUpdateWithProgress(t *testing.T) {
	f := newCourierFixture(t)
	order := f.bookedOrder(100000)
	f.bookedAgo(order.ID, 3*time.Hour)
	sh := f.shipmentOf(order.ID)
	if err := f.hook(courier.WebhookEvent{Kind: courier.EventUpdated, Key: "u0", ShipmentIDs: []string{sh}, OccurredAt: time.Now()}); err != nil {
		t.Fatal(err)
	}
	if got := f.storedOrder(order.ID); got.EscrowState != db.EscrowStateFundsHeld {
		t.Fatalf("plain update moved it: %s", got.EscrowState)
	}
	collected := time.Now().Add(-time.Hour)
	for i, key := range []string{"u1", "u2"} {
		if err := f.hook(courier.WebhookEvent{Kind: courier.EventUpdated, Key: key, ShipmentIDs: []string{sh}, OccurredAt: time.Now(),
			Progress: courier.EventPickedUp, ProgressAt: collected}); err != nil {
			t.Fatal(err)
		}
		got := f.storedOrder(order.ID)
		if got.EscrowState != db.EscrowStateInTransit || got.ShippedAt == nil || !got.ShippedAt.Equal(collected) || f.count(EventOrderShipped) != 1 {
			t.Fatalf("update %d: %s shipped %v told %d", i, got.EscrowState, got.ShippedAt, f.count(EventOrderShipped))
		}
	}
}

func TestCourierWebhookRacesBuyerActions(t *testing.T) {
	f := newCourierFixture(t)
	order := f.bookedOrder(100000)
	sh := f.shipmentOf(order.ID)
	var wg sync.WaitGroup
	wg.Add(3)
	go func() {
		defer wg.Done()
		_ = f.couriers.HandleWebhook(f.ctx, "terminal", nil, http.Header{"X-Test-Signature": []string{"ok"}}, time.Now())
	}()
	go func() {
		defer wg.Done()
		_, _ = f.orders.GetOrderByID(f.ctx, order.ID, f.buyer.ID)
		_, _ = f.couriers.OrderView(f.ctx, order.ID, f.seller.ID)
	}()
	go func() {
		defer wg.Done()
		f.couriers.RefreshTracking(f.ctx, order.ID, time.Now())
		f.couriers.Sweep(f.ctx, time.Now())
	}()
	f.provider.mu.Lock()
	f.provider.next = courier.WebhookEvent{Kind: courier.EventPickedUp, Key: "race", ShipmentIDs: []string{sh}, OccurredAt: time.Now()}
	f.provider.mu.Unlock()
	wg.Wait()
}

func TestCourierOrderViewByRole(t *testing.T) {
	f := newCourierFixture(t)
	order := f.bookedOrder(100000)
	buyerView, err := f.couriers.OrderView(f.ctx, order.ID, f.buyer.ID)
	if err != nil || buyerView.Address == nil || buyerView.LabelURL != "" || buyerView.Staff != nil {
		t.Fatalf("buyer view = %+v, %v", buyerView, err)
	}
	sellerView, err := f.couriers.OrderView(f.ctx, order.ID, f.seller.ID)
	if err != nil || sellerView.Address != nil || sellerView.LabelURL == "" || sellerView.Staff != nil {
		t.Fatalf("seller view = %+v, %v", sellerView, err)
	}
	stranger := f.signUp("stranger@example.com", "Ngozi Ade", false)
	if _, err := f.couriers.OrderView(f.ctx, order.ID, stranger.ID); err == nil {
		t.Fatal("a stranger saw the courier")
	}
}

func TestCourierOffChangesNothing(t *testing.T) {
	f := newMoneyFixture(t, "sk_test_x")
	off := NewCourierService(nil, f.orders, f.auth)
	if off.Configured() || off.AcceptingNew() || off.ProviderName() != "" {
		t.Fatal("on without a provider")
	}
	// Sellers can't choose it.
	if _, err := f.listings.UpdateDraft(f.ctx, f.seller.ID, DraftListingInput{DeliveryFeeMode: db.DeliveryFeeCourier}); err == nil {
		t.Fatal("courier mode chosen while off")
	}
	// Checkout-fee listings price as before.
	listing := f.deliveryListing(100000)
	order, err := f.orders.CreateOrder(f.ctx, f.buyer.ID, CreateOrderInput{ListingID: listing.ID, FulfillmentMethod: db.FulfillmentPark, DeliveryState: "Oyo"})
	if err != nil || order.DeliveryFee != 6000 || order.Courier != nil {
		t.Fatalf("order = %+v, %v", order, err)
	}
	// Nothing to sweep, webhooks refused, quotes refused.
	if run := off.Sweep(f.ctx, time.Now()); run != (CourierSweep{}) {
		t.Fatalf("sweep = %+v", run)
	}
	if err := off.HandleWebhook(f.ctx, "terminal", nil, nil, time.Now()); !errors.Is(err, ErrCourierOff) {
		t.Fatalf("webhook while off: %v", err)
	}
	if _, err := off.QuoteForListing(f.ctx, f.buyer.ID, listing.ID, db.CourierAddress{}, time.Now()); !errors.Is(err, ErrCourierOff) {
		t.Fatalf("quote while off: %v", err)
	}
	// A courier listing left over from when it was on can't be checked out by courier.
	f.listings.Mu.Lock()
	listing.DeliveryFeeMode = db.DeliveryFeeCourier
	f.listings.Mu.Unlock()
	var choiceErr *ErrDeliveryChoice
	if _, err := f.orders.CreateOrder(f.ctx, f.buyer.ID, CreateOrderInput{ListingID: listing.ID, FulfillmentMethod: db.FulfillmentShipping}); !errors.As(err, &choiceErr) {
		t.Fatalf("courier checkout while off: %v", err)
	}
}

func TestCourierSellerNeedsPickupAddress(t *testing.T) {
	f := newCourierFixture(t)
	other := f.signUp("seller2@example.com", "Bola Ade", true)
	if _, err := f.listings.UpdateDraft(f.ctx, other.ID, DraftListingInput{DeliveryFeeMode: db.DeliveryFeeCourier}); !errors.Is(err, ErrCourierNoPickup) {
		t.Fatalf("no pickup address: %v", err)
	}
	if _, err := f.couriers.SetPickupAddress(f.ctx, other.ID, db.CourierAddress{Name: "Bola", Phone: "nope", Street: "x", City: "y", State: "z"}); err == nil {
		t.Fatal("bad phone accepted")
	}
	if _, err := f.couriers.SetPickupAddress(f.ctx, other.ID, f.pickup); err != nil {
		t.Fatal(err)
	}
	draft, err := f.listings.UpdateDraft(f.ctx, other.ID, DraftListingInput{DeliveryFeeMode: db.DeliveryFeeCourier,
		DeliveryMethods: []db.FulfillmentMethod{db.FulfillmentShipping}})
	if err != nil || draft.DeliveryFeeMode != db.DeliveryFeeCourier {
		t.Fatalf("with pickup address: %+v, %v", draft, err)
	}
}

func TestCourierStateSurvivesARestart(t *testing.T) {
	f := newCourierFixture(t)
	order := f.bookedOrder(100000)
	if err := f.hook(courier.WebhookEvent{Kind: courier.EventPickedUp, Key: "persist-1", ShipmentIDs: []string{f.shipmentOf(order.ID)}, OccurredAt: time.Now()}); err != nil {
		t.Fatal(err)
	}
	saved := PersistentServices{
		Auth: f.auth, Listings: f.listings, Orders: f.orders, Escrow: f.escrow, Payments: f.payments,
		Disputes: NewDisputeService(f.orders, f.escrow, f.auth), KYC: NewKYCService(f.auth, NewSmileIDClient("", "")),
		Moderation: NewModerationService(f.auth, nil, f.orders, nil), Notifications: NewNotificationService(),
		Waitlist: NewWaitlistService(), Support: NewSupportService(), Couriers: f.couriers,
	}
	states, err := saved.Export()
	if err != nil {
		t.Fatal(err)
	}

	auth := NewAuthService()
	listings := NewListingService(auth)
	orders := NewOrderService(listings, auth)
	escrow := NewEscrowService(orders, auth)
	payments := NewPaymentService("sk_test_fake", escrow, orders, auth)
	disputes := NewDisputeService(orders, escrow, auth)
	couriers := NewCourierService(f.provider, orders, auth)
	restored := PersistentServices{
		Auth: auth, Listings: listings, Orders: orders, Escrow: escrow, Payments: payments, Disputes: disputes,
		KYC: NewKYCService(auth, NewSmileIDClient("", "")), Moderation: NewModerationService(auth, disputes, orders, nil),
		Notifications: NewNotificationService(), Waitlist: NewWaitlistService(), Support: NewSupportService(), Couriers: couriers,
	}
	if err := restored.Restore(states); err != nil {
		t.Fatal(err)
	}
	cs := orders.OrdersByID[order.ID].Courier
	if cs == nil || cs.BookingStatus != db.CourierBookingBooked || cs.ShipmentID == "" || cs.CourierCost != 6500 || cs.PickedUpAt == nil || cs.TrackingNo != "GIG-77" {
		t.Fatalf("restored courier = %+v", cs)
	}
	if addr, ok := couriers.PickupAddress(f.seller.ID); !ok || addr.Street != f.pickup.Street {
		t.Fatalf("pickup address = %+v", addr)
	}
	if addr, ok := couriers.DeliveryAddress(order.ID); !ok || !strings.Contains(addr.Street, "Aminu Kano") {
		t.Fatalf("delivery address = %+v", addr)
	}
	// The webhook already applied stays applied.
	couriers.mu.Lock()
	_, seen := couriers.seen["persist-1"]
	couriers.mu.Unlock()
	if !seen {
		t.Fatal("webhook keys not restored")
	}
}
