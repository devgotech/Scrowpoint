package services

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"log"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/google/uuid"

	"core-backend/internal/courier"
	"core-backend/internal/db"
)

// Courier through Scrowpoint (D6, context_docs/16_delivery_methods.md).
//
//   - A seller who picks it ("courier" delivery fee mode) saves a pickup
//     address, which no buyer sees.
//   - At checkout the buyer enters their address and picks one of the
//     provider's live prices. The price is kept here, server side, for its
//     lifetime; the order is priced from it, never from the browser.
//   - The label is booked only once Paystack has confirmed the payment, at
//     most once per order: the booking is claimed under the order lock, the
//     provider is called outside it, and the result is recorded under it.
//     A failed booking leaves the order paid and the seller sends it the
//     usual way; staff see it in the courier issues list.
//   - The provider's webhooks move the order: collected = sent, delivered =
//     the buyer's 48-hour check starts. No webhook ever moves money.
//   - A refund before pickup cancels the label.
//
// Off (nil provider) changes nothing: no option, no quotes, no bookings.

const (
	// courierCallTimeout bounds each call to the provider.
	courierCallTimeout = 20 * time.Second
	// courierBookingStale is when a booking claim with no result (a crash
	// mid-call) is looked at again by the sweep. Bookings themselves are
	// never retried automatically.
	courierBookingStale = 10 * time.Minute
	// courierQuotesPerHour caps how often one buyer can ask for prices.
	courierQuotesPerHour = 30
	// courierRefreshEvery is how often tracking can be read on request.
	courierRefreshEvery = 2 * time.Minute
	// courierTimelineMax caps the tracking lines kept on an order.
	courierTimelineMax = 40
)

// Why a courier update was sent (Event.Reason on EventOrderCourierUpdate).
const (
	CourierUpdatePickedUp             = "picked_up"
	CourierUpdatePickedUpAfterCancel  = "picked_up_after_cancel"
	CourierUpdateDelivered            = "delivered"
	CourierUpdateDeliveredAfterCancel = "delivered_after_cancel"
	CourierUpdateReturned             = "returned"
	CourierUpdatePickupFailed         = "pickup_failed"
	CourierUpdateDropoffNeeded        = "dropoff_needed"
	CourierUpdateCancelled            = "cancelled"
)

var (
	// ErrCourierOff: courier through Scrowpoint isn't switched on.
	ErrCourierOff = errors.New("courier delivery through Scrowpoint isn't available right now")
	// ErrCourierUnavailable: the provider didn't give prices.
	ErrCourierUnavailable = errors.New("we couldn't get courier prices right now. Try again in a minute, or choose another way to get it")
	// ErrCourierNoRoute: no courier serves these addresses.
	ErrCourierNoRoute = errors.New("no courier can deliver to that address from the seller's. Check the city and state, or choose another way to get it")
	// ErrCourierQuoteLimit: too many price requests.
	ErrCourierQuoteLimit = errors.New("you've asked for courier prices many times in the last hour. Try again later")
	// ErrCourierNoPickup: the seller hasn't saved where the courier collects it.
	ErrCourierNoPickup = errors.New("add your pickup address before offering courier delivery through Scrowpoint")
	// ErrCourierNotBookable: the order isn't a paid courier order waiting for its label.
	ErrCourierNotBookable = errors.New("this order isn't waiting for a courier booking")
	// ErrCourierUnknownProvider: the webhook is for a provider we don't use.
	ErrCourierUnknownProvider = errors.New("unknown courier provider")
)

// CourierRateView is one courier's price, as the buyer sees it.
type CourierRateView struct {
	RateID       string    `json:"rateId"`
	Courier      string    `json:"courier"`
	Logo         string    `json:"logo,omitempty"`
	Amount       float64   `json:"amount"`
	Currency     string    `json:"currency"`
	DeliveryTime string    `json:"deliveryTime,omitempty"`
	PickupTime   string    `json:"pickupTime,omitempty"`
	ExpiresAt    time.Time `json:"expiresAt"`
}

// CourierQuoteView answers POST /api/listings/{id}/courier-quotes.
type CourierQuoteView struct {
	QuoteID   string            `json:"quoteId"`
	ExpiresAt time.Time         `json:"expiresAt"`
	Rates     []CourierRateView `json:"rates"`
}

// courierQuote is a quote kept server side until it expires.
type courierQuote struct {
	BuyerID   uuid.UUID
	ListingID uuid.UUID
	Address   db.CourierAddress
	Rates     []courier.Rate
	CreatedAt time.Time
	ExpiresAt time.Time
}

// CourierIssue is one row of the staff courier issues list.
type CourierIssue struct {
	OrderID       uuid.UUID      `json:"orderId"`
	EscrowState   db.EscrowState `json:"escrowState"`
	Courier       string         `json:"courier"`
	ShipmentID    string         `json:"shipmentId,omitempty"`
	BookingStatus string         `json:"bookingStatus"`
	Alert         string         `json:"alert"`
	AlertAt       *time.Time     `json:"alertAt,omitempty"`
	DeliveryFee   float64        `json:"deliveryFee"`
	CourierCost   float64        `json:"courierCost"`
	TrackingNo    string         `json:"trackingNumber,omitempty"`
	TrackingURL   string         `json:"trackingUrl,omitempty"`
}

// CourierOrderView answers GET /api/orders/{id}/courier: the courier, the
// tracking and the timeline, with the buyer's full address for the buyer
// and staff only, and the label for the seller and staff.
type CourierOrderView struct {
	Provider      string              `json:"provider"`
	Courier       string              `json:"courier"`
	CourierLogo   string              `json:"courierLogo,omitempty"`
	DeliveryTime  string              `json:"deliveryTime,omitempty"`
	BookingStatus string              `json:"bookingStatus"`
	Status        string              `json:"status,omitempty"`
	TrackingNo    string              `json:"trackingNumber,omitempty"`
	TrackingURL   string              `json:"trackingUrl,omitempty"`
	LabelURL      string              `json:"labelUrl,omitempty"`
	DeliveryCity  string              `json:"deliveryCity,omitempty"`
	DeliveryState string              `json:"deliveryState,omitempty"`
	Address       *db.CourierAddress  `json:"deliveryAddress,omitempty"`
	BookedAt      *time.Time          `json:"bookedAt,omitempty"`
	PickedUpAt    *time.Time          `json:"pickedUpAt,omitempty"`
	DeliveredAt   *time.Time          `json:"deliveredAt,omitempty"`
	ReturnedAt    *time.Time          `json:"returnedAt,omitempty"`
	Events        []db.CourierEvent   `json:"events"`
	Staff         *CourierStaffDetail `json:"staff,omitempty"`
}

// CourierStaffDetail is what only staff see.
type CourierStaffDetail struct {
	ShipmentID   string     `json:"shipmentId,omitempty"`
	RateID       string     `json:"rateId,omitempty"`
	CourierCost  float64    `json:"courierCost"`
	DeliveryFee  float64    `json:"deliveryFee"`
	BookingError string     `json:"bookingError,omitempty"`
	Alert        string     `json:"alert,omitempty"`
	AlertAt      *time.Time `json:"alertAt,omitempty"`
	// The last problem marked dealt with (the audit log keeps every one).
	ResolvedAlert string     `json:"resolvedAlert,omitempty"`
	ResolvedBy    *uuid.UUID `json:"resolvedBy,omitempty"`
	ResolvedAt    *time.Time `json:"resolvedAt,omitempty"`
	ResolvedNote  string     `json:"resolvedNote,omitempty"`
}

// CourierService books couriers through the provider for orders that use
// courier delivery through Scrowpoint.
type CourierService struct {
	provider courier.Provider
	orders   *OrderService
	auth     *AuthService
	events   *Events
	// autoBook books in the background as soon as a payment is confirmed;
	// otherwise (tests) only the sweep and direct calls book.
	autoBook bool
	wg       sync.WaitGroup
	// timeout bounds each provider call.
	timeout time.Duration
	// checkpoint saves application state. The booking claim and the
	// shipment id are saved before the label is paid for, so a restart can
	// never book the same order twice.
	checkpoint func(context.Context) error

	mu sync.Mutex
	// quotes are the buyer's live prices, by quote id. Not saved: they last
	// minutes.
	quotes      map[string]*courierQuote
	quoteCounts map[uuid.UUID][]time.Time
	// pickup is each seller's pickup address, by user. Never sent to a buyer.
	pickup map[uuid.UUID]*db.CourierAddress
	// delivery is each courier order's full delivery address, by order.
	delivery map[uuid.UUID]*db.CourierAddress
	// seen are webhook keys already applied, with when.
	seen map[string]time.Time
	// paused is the admin's switch (courier_switch.go): Off means no new
	// courier orders. The host's provider setting still decides first.
	paused courierSwitch
	// switchMu serialises SetSwitch (swap, save, roll back).
	switchMu sync.Mutex
}

// NewCourierService wires courier delivery into the order and listing
// services. provider nil means off.
func NewCourierService(provider courier.Provider, orders *OrderService, auth *AuthService) *CourierService {
	c := &CourierService{
		provider:    provider,
		orders:      orders,
		auth:        auth,
		timeout:     courierCallTimeout,
		quotes:      map[string]*courierQuote{},
		quoteCounts: map[uuid.UUID][]time.Time{},
		pickup:      map[uuid.UUID]*db.CourierAddress{},
		delivery:    map[uuid.UUID]*db.CourierAddress{},
		seen:        map[string]time.Time{},
	}
	if orders != nil {
		orders.couriers = c
		if orders.listingService != nil {
			orders.listingService.courierReady = c.sellerReady
		}
	}
	return c
}

// Configured reports whether the host has a courier provider and key set.
// While it is true, orders already booked keep tracking, webhooks and label
// cancels, whatever the admin's switch says. Safe on nil.
func (c *CourierService) Configured() bool { return c != nil && c.provider != nil }

// AcceptingNew reports whether new things may use courier through Scrowpoint:
// quotes, checkout and seller listing options. It needs the host's
// configuration and the admin's switch on. Safe on nil.
func (c *CourierService) AcceptingNew() bool {
	if !c.Configured() {
		return false
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	return !c.paused.Off
}

// ProviderName is the provider's key, or "" when it isn't configured.
func (c *CourierService) ProviderName() string {
	if !c.Configured() {
		return ""
	}
	return c.provider.Name()
}

// SetEvents makes the service report courier events (for emails and notices).
func (c *CourierService) SetEvents(events *Events) { c.events = events }

// SetCheckpoint sets how state is saved before a label is paid for. Without
// one (tests), nothing is saved first.
func (c *CourierService) SetCheckpoint(save func(context.Context) error) { c.checkpoint = save }

// SetAutoBook books labels in the background as soon as payment is confirmed.
func (c *CourierService) SetAutoBook(on bool) { c.autoBook = on }

// Wait waits for background bookings (shutdown and tests).
func (c *CourierService) Wait() {
	if c != nil {
		c.wg.Wait()
	}
}

func (c *CourierService) callCtx(ctx context.Context) (context.Context, context.CancelFunc) {
	return context.WithTimeout(ctx, c.timeout)
}

// ---- Addresses ----

// cleanCourierText tidies one address field and checks its length.
func cleanCourierText(v, what string, max int, required bool) (string, error) {
	v = strings.Join(strings.Fields(v), " ")
	if v == "" {
		if required {
			return "", fmt.Errorf("add the %s", what)
		}
		return "", nil
	}
	if len([]rune(v)) > max {
		return "", fmt.Errorf("the %s is too long", what)
	}
	for _, r := range v {
		if !unicode.IsPrint(r) {
			return "", fmt.Errorf("the %s contains characters we can't use", what)
		}
	}
	return v, nil
}

// CleanCourierAddress checks an address for the courier and returns it
// tidied, with the phone written as 0XXXXXXXXXX.
func CleanCourierAddress(in db.CourierAddress) (db.CourierAddress, error) {
	var out db.CourierAddress
	var err error
	if out.Name, err = cleanCourierText(in.Name, "name", 80, true); err != nil {
		return out, err
	}
	phone, ok := NigerianMobile(in.Phone)
	if !ok {
		return out, errors.New("enter a phone number the courier can call, like 08031234567")
	}
	out.Phone = phone
	if out.Street, err = cleanCourierText(in.Street, "street address", 160, true); err != nil {
		return out, err
	}
	if out.City, err = cleanCourierText(in.City, "city or town", 60, true); err != nil {
		return out, err
	}
	if out.State, err = cleanCourierText(in.State, "state", 40, true); err != nil {
		return out, err
	}
	if out.Postcode, err = cleanCourierText(in.Postcode, "postcode", 12, false); err != nil {
		return out, err
	}
	return out, nil
}

// SetPickupAddress saves where the courier collects the seller's gadgets.
func (c *CourierService) SetPickupAddress(ctx context.Context, userID uuid.UUID, in db.CourierAddress) (*db.CourierAddress, error) {
	if c.auth != nil && c.auth.userIsStaff(userID) {
		return nil, ErrStaffCannotTrade
	}
	addr, err := CleanCourierAddress(in)
	if err != nil {
		return nil, err
	}
	c.mu.Lock()
	c.pickup[userID] = &addr
	c.mu.Unlock()
	out := addr
	return &out, nil
}

// PickupAddress is the seller's saved pickup address.
func (c *CourierService) PickupAddress(userID uuid.UUID) (*db.CourierAddress, bool) {
	if c == nil {
		return nil, false
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	a, ok := c.pickup[userID]
	if !ok {
		return nil, false
	}
	out := *a
	return &out, true
}

// sellerReady says whether a seller can offer courier delivery through
// Scrowpoint: it must be on and they must have a pickup address.
func (c *CourierService) sellerReady(sellerID uuid.UUID) error {
	if !c.AcceptingNew() {
		return ErrCourierOff
	}
	if _, ok := c.PickupAddress(sellerID); !ok {
		return ErrCourierNoPickup
	}
	return nil
}

// toCourierAddress splits the name for the provider.
func toCourierAddress(a db.CourierAddress) courier.Address {
	first, last := a.Name, ""
	if i := strings.LastIndex(a.Name, " "); i > 0 {
		first, last = a.Name[:i], a.Name[i+1:]
	}
	return courier.Address{FirstName: first, LastName: last, Phone: a.Phone, Line1: a.Street, City: a.City, State: a.State, Postcode: a.Postcode}
}

// parcelFor describes the gadget for the courier: its category, declared at
// the item price, with a weight estimate by category (boxed).
func parcelFor(l *db.Listing) courier.Parcel {
	weight, what := 0.5, "Mobile phone"
	switch strings.ToLower(l.Category) {
	case "laptop":
		weight, what = 2.5, "Laptop"
	case "tablet":
		weight, what = 1.0, "Tablet"
	case "smartphone", "phone", "":
	default:
		weight, what = 1.0, "Electronic gadget"
	}
	name := strings.TrimSpace(l.Brand + " " + l.Model)
	if name == "" {
		name = what
	}
	return courier.Parcel{Description: what, Name: name, Value: l.Price, WeightKg: weight}
}

// ---- Quotes ----

func newQuoteID() string {
	b := make([]byte, 16)
	_, _ = rand.Read(b)
	return "cq_" + hex.EncodeToString(b)
}

// QuoteForListing gets live courier prices for sending the listing to the
// buyer's address and keeps them for their lifetime. The seller's pickup
// address goes to the provider, never to the buyer.
func (c *CourierService) QuoteForListing(ctx context.Context, buyerID, listingID uuid.UUID, in db.CourierAddress, now time.Time) (*CourierQuoteView, error) {
	if !c.AcceptingNew() {
		return nil, ErrCourierOff
	}
	if c.auth != nil && c.auth.userIsStaff(buyerID) {
		return nil, ErrStaffCannotTrade
	}
	listing, err := c.orders.listingService.GetListingByID(ctx, listingID)
	if err != nil {
		return nil, err
	}
	if listing.Status != db.ListingLive {
		return nil, &ErrDeliveryChoice{"this gadget can't be bought right now"}
	}
	if listing.SellerID == buyerID {
		return nil, errors.New("cannot purchase your own gadget listing")
	}
	if listing.DeliveryFeeMode != db.DeliveryFeeCourier || !listing.Accepts(db.FulfillmentShipping) {
		return nil, &ErrDeliveryChoice{"the seller doesn't offer courier delivery through Scrowpoint for this gadget"}
	}
	pickup, ok := c.PickupAddress(listing.SellerID)
	if !ok {
		return nil, &ErrDeliveryChoice{"the seller hasn't set up courier pickup yet; choose another way to get it"}
	}
	addr, err := CleanCourierAddress(in)
	if err != nil {
		return nil, &ErrDeliveryChoice{err.Error()}
	}

	c.mu.Lock()
	recent := c.quoteCounts[buyerID][:0:0]
	for _, at := range c.quoteCounts[buyerID] {
		if now.Sub(at) < time.Hour {
			recent = append(recent, at)
		}
	}
	if len(recent) >= courierQuotesPerHour {
		c.quoteCounts[buyerID] = recent
		c.mu.Unlock()
		return nil, ErrCourierQuoteLimit
	}
	c.quoteCounts[buyerID] = append(recent, now)
	c.mu.Unlock()

	callCtx, cancel := c.callCtx(ctx)
	rates, err := c.provider.Quote(callCtx, courier.QuoteRequest{Pickup: toCourierAddress(*pickup), Delivery: toCourierAddress(addr), Parcel: parcelFor(listing)})
	cancel()
	if errors.Is(err, courier.ErrNoRates) {
		return nil, ErrCourierNoRoute
	}
	if err != nil {
		log.Printf("[COURIER] Courier prices couldn't be fetched from the provider: %s", courier.Describe(err))
		return nil, ErrCourierUnavailable
	}
	sort.SliceStable(rates, func(i, j int) bool { return rates[i].Amount < rates[j].Amount })
	if len(rates) > 8 {
		rates = rates[:8]
	}
	expires := now.Add(courier.RateLifetime)
	for _, r := range rates {
		if r.ExpiresAt.Before(expires) {
			expires = r.ExpiresAt
		}
	}
	q := &courierQuote{BuyerID: buyerID, ListingID: listing.ID, Address: addr, Rates: rates, CreatedAt: now, ExpiresAt: expires}
	id := newQuoteID()
	c.mu.Lock()
	for k, old := range c.quotes {
		if now.After(old.ExpiresAt.Add(time.Hour)) {
			delete(c.quotes, k)
		}
	}
	c.quotes[id] = q
	c.mu.Unlock()

	view := &CourierQuoteView{QuoteID: id, ExpiresAt: expires}
	for _, r := range rates {
		view.Rates = append(view.Rates, CourierRateView{RateID: r.ID, Courier: r.CourierName, Logo: r.CourierLogo,
			Amount: db.RoundToKobo(r.Amount), Currency: r.Currency, DeliveryTime: r.DeliveryTime, PickupTime: r.PickupTime, ExpiresAt: r.ExpiresAt})
	}
	return view, nil
}

// errCourierQuoteExpired: the prices are past their lifetime.
var errCourierQuoteExpired = &ErrDeliveryChoice{"the courier prices have expired. Get new prices and choose again"}

// chosenRate is the buyer's pick from a quote they asked for, checked on the
// server: the quote must be theirs, for this listing, and still good. The
// price comes from the stored quote, never from the request.
func (c *CourierService) chosenRate(buyerID, listingID uuid.UUID, quoteID, rateID string, now time.Time) (*db.CourierShipment, *db.CourierAddress, error) {
	c.mu.Lock()
	q, ok := c.quotes[quoteID]
	var quote courierQuote
	if ok {
		quote = *q
	}
	c.mu.Unlock()
	if !ok || quote.BuyerID != buyerID || quote.ListingID != listingID {
		return nil, nil, &ErrDeliveryChoice{"those courier prices aren't for this checkout. Get new prices and choose again"}
	}
	for _, r := range quote.Rates {
		if r.ID != rateID {
			continue
		}
		if !now.Before(r.ExpiresAt) || !now.Before(quote.ExpiresAt) {
			return nil, nil, errCourierQuoteExpired
		}
		addr := quote.Address
		return &db.CourierShipment{
			Provider: c.provider.Name(), RateID: r.ID, CourierName: r.CourierName, CourierRef: r.CourierRef, CourierLogo: r.CourierLogo,
			Amount: db.RoundToKobo(r.Amount), Currency: r.Currency, DeliveryTime: r.DeliveryTime, QuotedAt: quote.CreatedAt,
			RateExpiresAt: r.ExpiresAt, DeliveryCity: addr.City, DeliveryState: addr.State,
			PickupAddressRef: r.PickupAddressRef, DeliveryAddressRef: r.DeliveryAddressRef, ParcelRef: r.ParcelRef,
		}, &addr, nil
	}
	return nil, nil, &ErrDeliveryChoice{"choose one of the couriers offered"}
}

// rememberDeliveryAddress keeps an order's full delivery address apart from
// the order.
func (c *CourierService) rememberDeliveryAddress(orderID uuid.UUID, addr *db.CourierAddress) {
	if c == nil || addr == nil {
		return
	}
	a := *addr
	c.mu.Lock()
	c.delivery[orderID] = &a
	c.mu.Unlock()
}

// DeliveryAddress is an order's full delivery address.
func (c *CourierService) DeliveryAddress(orderID uuid.UUID) (*db.CourierAddress, bool) {
	if c == nil {
		return nil, false
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	a, ok := c.delivery[orderID]
	if !ok {
		return nil, false
	}
	out := *a
	return &out, true
}

// deliveryAddressOrders lists the orders a delivery address is kept for. Safe
// on nil.
func (c *CourierService) deliveryAddressOrders() []uuid.UUID {
	if c == nil {
		return nil
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	ids := make([]uuid.UUID, 0, len(c.delivery))
	for id := range c.delivery {
		ids = append(ids, id)
	}
	return ids
}

// forgetDeliveryAddresses deletes orders' delivery addresses and returns how
// many there were. Safe on nil.
func (c *CourierService) forgetDeliveryAddresses(orderIDs ...uuid.UUID) int {
	if c == nil {
		return 0
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	n := 0
	for _, id := range orderIDs {
		if _, ok := c.delivery[id]; ok {
			delete(c.delivery, id)
			n++
		}
	}
	return n
}

// forgetPickupAddress deletes a seller's pickup address. Safe on nil.
func (c *CourierService) forgetPickupAddress(userID uuid.UUID) {
	if c == nil {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	delete(c.pickup, userID)
}

// ---- Booking ----

// updateCourierLocked replaces the order's courier record with an edited
// copy, so copies of the order handed out earlier never see it change. The
// caller holds the order lock.
func updateCourierLocked(o *db.Order, edit func(cs *db.CourierShipment)) {
	if o.Courier == nil {
		return
	}
	cs := *o.Courier
	cs.Events = append([]db.CourierEvent(nil), o.Courier.Events...)
	edit(&cs)
	o.Courier = &cs
}

func timePtr(t time.Time) *time.Time { return &t }

// OrderFunded starts booking the label for a courier order whose payment
// Paystack just confirmed. The booking runs in the background; the sweep
// catches any it misses.
func (c *CourierService) OrderFunded(orderID uuid.UUID) {
	// Configured, not AcceptingNew: an order paid after the switch went off was
	// placed before it, so it is still booked.
	if !c.Configured() || !c.autoBook {
		return
	}
	c.wg.Add(1)
	go func() {
		defer c.wg.Done()
		ctx, cancel := context.WithTimeout(context.Background(), 3*time.Minute)
		defer cancel()
		if err := c.BookOrder(ctx, orderID, time.Now()); err != nil && !errors.Is(err, ErrCourierNotBookable) {
			log.Print("[COURIER] A booking did not complete; staff see it on the courier list")
		}
	}()
}

// courierEventLocked is an order event with the listing attached, so the
// notifier knows the seller. The caller holds the order lock.
func (c *CourierService) courierEventLocked(kind EventKind, o *db.Order) Event {
	ev := orderEvent(kind, o)
	if ev.Order.Listing == nil {
		if listing, ok := c.orders.listingService.lookup(o.ListingID); ok {
			ev.Order.Listing = listing
		}
	}
	return ev
}

func (c *CourierService) sellerOfLocked(o *db.Order) uuid.UUID {
	if o.Listing != nil {
		return o.Listing.SellerID
	}
	if listing, ok := c.orders.listingService.lookup(o.ListingID); ok {
		return listing.SellerID
	}
	return uuid.Nil
}

// BookOrder books the label for a paid courier order, once. The claim is
// made under the order lock (funds_held, never booked before), the provider
// is called outside it, and the outcome is recorded under it again. It is
// never retried: a failure leaves the seller to send it the usual way and
// raises it with staff.
func (c *CourierService) BookOrder(ctx context.Context, orderID uuid.UUID, now time.Time) error {
	if !c.Configured() {
		return ErrCourierOff
	}
	c.orders.Mu.Lock()
	o, ok := c.orders.OrdersByID[orderID]
	if !ok || o.DeletedAt != nil || o.DeliveryFeeMode != db.DeliveryFeeCourier || o.Courier == nil ||
		o.EscrowState != db.EscrowStateFundsHeld || o.Courier.BookingStatus != db.CourierBookingNone || o.PaidAt == nil {
		c.orders.Mu.Unlock()
		return ErrCourierNotBookable
	}
	updateCourierLocked(o, func(cs *db.CourierShipment) {
		cs.BookingStatus = db.CourierBookingInProgress
		cs.BookingStartedAt = timePtr(now)
	})
	claimed := *o.Courier
	sellerID := c.sellerOfLocked(o)
	listingID := o.ListingID
	c.orders.Mu.Unlock()

	// cause is courier.Describe(err) for a failed provider call, or "".
	failWith := func(reason, cause string) error {
		c.recordBookingFailure(orderID, reason, cause, now)
		return errors.New("courier booking failed")
	}
	fail := func(reason string) error { return failWith(reason, "") }

	pickup, ok := c.PickupAddress(sellerID)
	delivery, okDelivery := c.DeliveryAddress(orderID)
	if !ok || !okDelivery {
		return fail("The seller's pickup address or the buyer's delivery address is missing.")
	}

	rateID, cost := claimed.RateID, claimed.Amount
	refs := courier.PrepareRequest{OrderRef: orderID.String(), PickupAddressRef: claimed.PickupAddressRef,
		DeliveryAddressRef: claimed.DeliveryAddressRef, ParcelRef: claimed.ParcelRef}
	if !now.Before(claimed.RateExpiresAt) {
		// The buyer's price has lapsed (payment can come hours after the
		// quote): ask again and book the same courier at its price now.
		// What Scrowpoint pays is recorded as CourierCost; the buyer paid
		// DeliveryFee.
		listing, found := c.orders.listingService.lookup(listingID)
		if !found {
			return fail("The listing for this order can't be found, so the courier couldn't be priced again.")
		}
		callCtx, cancel := c.callCtx(ctx)
		rates, err := c.provider.Quote(callCtx, courier.QuoteRequest{Pickup: toCourierAddress(*pickup), Delivery: toCourierAddress(*delivery), Parcel: parcelFor(listing)})
		cancel()
		if err != nil {
			return fail("The courier's price had expired and new prices couldn't be fetched.")
		}
		var match *courier.Rate
		for i := range rates {
			r := rates[i]
			if (claimed.CourierRef != "" && r.CourierRef == claimed.CourierRef) || (claimed.CourierRef == "" && strings.EqualFold(r.CourierName, claimed.CourierName)) {
				if match == nil || r.Amount < match.Amount {
					match = &r
				}
			}
		}
		if match == nil {
			return fail("The courier's price had expired and the same courier no longer offers this route.")
		}
		rateID, cost = match.ID, match.Amount
		refs.PickupAddressRef, refs.DeliveryAddressRef, refs.ParcelRef = match.PickupAddressRef, match.DeliveryAddressRef, match.ParcelRef
	}

	callCtx, cancel := c.callCtx(ctx)
	shipmentID, err := c.provider.Prepare(callCtx, refs)
	cancel()
	if err != nil {
		// Nothing is paid for at this step.
		return failWith("The shipment couldn't be created with the courier provider.", courier.Describe(err))
	}
	c.orders.Mu.Lock()
	if o, ok := c.orders.OrdersByID[orderID]; ok {
		updateCourierLocked(o, func(cs *db.CourierShipment) { cs.ShipmentID = shipmentID; cs.RateID = rateID })
	}
	c.orders.Mu.Unlock()
	// Saved before paying for the label: after a restart the claim and the
	// shipment id are there, so the sweep reads the shipment instead of
	// booking again.
	if c.checkpoint != nil {
		if err := c.checkpoint(ctx); err != nil {
			c.orders.Mu.Lock()
			if o, ok := c.orders.OrdersByID[orderID]; ok {
				updateCourierLocked(o, func(cs *db.CourierShipment) {
					cs.BookingStatus = db.CourierBookingNone
					cs.BookingStartedAt = nil
					cs.ShipmentID = ""
				})
			}
			c.orders.Mu.Unlock()
			return errors.New("courier booking postponed: state couldn't be saved")
		}
	}

	callCtx, cancel = c.callCtx(ctx)
	booked, err := c.provider.Book(callCtx, shipmentID, rateID)
	cancel()
	if errors.Is(err, courier.ErrUncertain) {
		// It may have gone through: look before deciding.
		lookCtx, cancelLook := c.callCtx(ctx)
		sh, lookErr := c.provider.GetShipment(lookCtx, shipmentID)
		cancelLook()
		if lookErr == nil && (sh.Status == courier.StatusBooked || sh.Status == courier.StatusInTransit || sh.Status == courier.StatusDelivered) {
			booked, err = sh, nil
		} else {
			return fail("The courier provider didn't answer when booking. Check the shipment in the provider's dashboard: it may have been booked.")
		}
	}
	if err != nil {
		return failWith("The courier provider refused the booking (for example the wallet balance or the rate). The seller was told to send it the usual way.", courier.Describe(err))
	}
	c.recordBooking(orderID, booked, cost, now)
	return nil
}

// recordBooking stores a successful booking. If the order was refunded
// meanwhile, the sweep cancels the label.
func (c *CourierService) recordBooking(orderID uuid.UUID, sh courier.Shipment, cost float64, now time.Time) {
	c.orders.Mu.Lock()
	defer c.orders.Mu.Unlock()
	o, ok := c.orders.OrdersByID[orderID]
	if !ok || o.Courier == nil {
		return
	}
	updateCourierLocked(o, func(cs *db.CourierShipment) {
		cs.BookingStatus = db.CourierBookingBooked
		cs.BookedAt = timePtr(now)
		cs.BookingError = ""
		cs.CourierCost = db.RoundToKobo(cost)
		if sh.ID != "" {
			cs.ShipmentID = sh.ID
		}
		cs.TrackingNo, cs.TrackingURL, cs.LabelURL = sh.TrackingNumber, sh.TrackingURL, sh.LabelURL
		cs.Status = courier.StatusBooked
		cs.Events = mergeCourierEvents(cs.Events, []db.CourierEvent{{At: now, Status: courier.StatusBooked, Description: "Courier booked"}})
	})
	if o.EscrowState == db.EscrowStateFundsHeld {
		c.events.emit(c.courierEventLocked(EventOrderCourierBooked, o))
	}
}

// recordBookingFailure marks the booking failed: the seller sends it the
// usual way and staff see why.
func (c *CourierService) recordBookingFailure(orderID uuid.UUID, reason, cause string, now time.Time) {
	c.orders.Mu.Lock()
	defer c.orders.Mu.Unlock()
	o, ok := c.orders.OrdersByID[orderID]
	if !ok || o.Courier == nil {
		return
	}
	updateCourierLocked(o, func(cs *db.CourierShipment) {
		cs.BookingStatus = db.CourierBookingFailed
		cs.BookingError = reason
		cs.StaffAlert = "Courier booking failed: " + reason
		cs.StaffAlertAt = timePtr(now)
	})
	if cause != "" {
		log.Printf("[COURIER] A booking failed; the seller was told to send it themselves: %s", cause)
	} else {
		log.Print("[COURIER] A booking failed; the seller was told to send it themselves")
	}
	if o.EscrowState == db.EscrowStateFundsHeld {
		c.events.emit(c.courierEventLocked(EventOrderCourierBookingFailed, o))
	}
}

// staffAlertLocked raises something for staff. The caller holds the order lock.
func staffAlertLocked(o *db.Order, alert string, now time.Time) {
	updateCourierLocked(o, func(cs *db.CourierShipment) {
		cs.StaffAlert = alert
		cs.StaffAlertAt = timePtr(now)
	})
}

// CourierSweep is what one sweep did.
type CourierSweep struct {
	Booked, Failed, Cancelled, Resolved int
}

// Sweep books paid courier orders that weren't booked (a restart lost the
// background booking), settles booking claims left with no result, and
// cancels labels of orders refunded before pickup. The escrow worker calls
// it every minute.
func (c *CourierService) Sweep(ctx context.Context, now time.Time) CourierSweep {
	var run CourierSweep
	if !c.Configured() {
		return run
	}
	var toBook, stale, toCancel []uuid.UUID
	c.orders.Mu.RLock()
	for id, o := range c.orders.OrdersByID {
		if o.DeletedAt != nil || o.Courier == nil || o.DeliveryFeeMode != db.DeliveryFeeCourier {
			continue
		}
		cs := o.Courier
		switch {
		case o.EscrowState == db.EscrowStateFundsHeld && cs.BookingStatus == db.CourierBookingNone && o.PaidAt != nil:
			toBook = append(toBook, id)
		case cs.BookingStatus == db.CourierBookingInProgress && cs.BookingStartedAt != nil && now.Sub(*cs.BookingStartedAt) > courierBookingStale:
			stale = append(stale, id)
		// "cancelling" here is a cancel a restart interrupted: only the sweep
		// cancels, one at a time.
		case (o.EscrowState == db.EscrowStateRefunded || o.EscrowState == db.EscrowStateCancelled) &&
			(cs.BookingStatus == db.CourierBookingBooked || cs.BookingStatus == db.CourierBookingCancelling) && cs.PickedUpAt == nil:
			toCancel = append(toCancel, id)
		}
	}
	c.orders.Mu.RUnlock()

	for _, id := range toBook {
		if err := c.BookOrder(ctx, id, now); err == nil {
			run.Booked++
		} else if !errors.Is(err, ErrCourierNotBookable) {
			run.Failed++
		}
	}
	for _, id := range stale {
		if c.resolveStaleBooking(ctx, id, now) {
			run.Resolved++
		}
	}
	for _, id := range toCancel {
		if c.cancelLabel(ctx, id, now) {
			run.Cancelled++
		}
	}
	return run
}

// resolveStaleBooking settles a booking claim that never got a result: the
// provider's shipment says whether it was booked. It is never booked again.
func (c *CourierService) resolveStaleBooking(ctx context.Context, orderID uuid.UUID, now time.Time) bool {
	c.orders.Mu.Lock()
	o, ok := c.orders.OrdersByID[orderID]
	if !ok || o.Courier == nil || o.Courier.BookingStatus != db.CourierBookingInProgress {
		c.orders.Mu.Unlock()
		return false
	}
	shipmentID, cost := o.Courier.ShipmentID, o.Courier.Amount
	c.orders.Mu.Unlock()

	if shipmentID != "" {
		callCtx, cancel := c.callCtx(ctx)
		sh, err := c.provider.GetShipment(callCtx, shipmentID)
		cancel()
		if err == nil && (sh.Status == courier.StatusBooked || sh.Status == courier.StatusInTransit || sh.Status == courier.StatusDelivered) {
			c.recordBooking(orderID, sh, cost, now)
			return true
		}
		if err != nil {
			c.recordBookingFailure(orderID, "The booking was interrupted and the shipment couldn't be read. Check it in the provider's dashboard before sending anything again.", courier.Describe(err), now)
			return true
		}
	}
	c.recordBookingFailure(orderID, "The booking was interrupted before it was confirmed.", "", now)
	return true
}

// cancelLabel cancels the label of an order refunded before the courier
// collected it, so the provider refunds Scrowpoint's wallet. Tried once;
// a failure goes to staff.
func (c *CourierService) cancelLabel(ctx context.Context, orderID uuid.UUID, now time.Time) bool {
	c.orders.Mu.Lock()
	o, ok := c.orders.OrdersByID[orderID]
	if !ok || o.Courier == nil || (o.Courier.BookingStatus != db.CourierBookingBooked && o.Courier.BookingStatus != db.CourierBookingCancelling) ||
		o.Courier.PickedUpAt != nil {
		c.orders.Mu.Unlock()
		return false
	}
	updateCourierLocked(o, func(cs *db.CourierShipment) { cs.BookingStatus = db.CourierBookingCancelling })
	shipmentID := o.Courier.ShipmentID
	c.orders.Mu.Unlock()

	callCtx, cancel := c.callCtx(ctx)
	sh, err := c.provider.Cancel(callCtx, shipmentID)
	cancel()
	if errors.Is(err, courier.ErrUncertain) {
		lookCtx, cancelLook := c.callCtx(ctx)
		sh, err = c.provider.GetShipment(lookCtx, shipmentID)
		cancelLook()
		if err == nil && sh.Status != courier.StatusCancelled {
			err = errors.New("not cancelled")
		}
	}

	c.orders.Mu.Lock()
	defer c.orders.Mu.Unlock()
	o, ok = c.orders.OrdersByID[orderID]
	if !ok || o.Courier == nil {
		return false
	}
	if err != nil {
		updateCourierLocked(o, func(cs *db.CourierShipment) {
			cs.BookingStatus = db.CourierBookingCancelFail
			cs.StaffAlert = "The order was refunded but the courier label couldn't be cancelled. Cancel it in the provider's dashboard so the wallet is refunded."
			cs.StaffAlertAt = timePtr(now)
		})
		log.Printf("[COURIER] A refunded order's label couldn't be cancelled; raised with staff: %s", courier.Describe(err))
		return false
	}
	updateCourierLocked(o, func(cs *db.CourierShipment) {
		cs.BookingStatus = db.CourierBookingCancelled
		cs.CancelledAt = timePtr(now)
		cs.Status = courier.StatusCancelled
		cs.Events = mergeCourierEvents(cs.Events, []db.CourierEvent{{At: now, Status: courier.StatusCancelled, Description: "Courier cancelled: the order was refunded"}})
	})
	return true
}

// ---- Webhooks ----

// mergeCourierEvents adds new tracking lines, skipping ones already there,
// oldest first, keeping the newest courierTimelineMax.
func mergeCourierEvents(have []db.CourierEvent, add []db.CourierEvent) []db.CourierEvent {
	key := func(e db.CourierEvent) string {
		return e.At.UTC().Format(time.RFC3339Nano) + "|" + e.Status + "|" + e.Description
	}
	seen := map[string]bool{}
	out := append([]db.CourierEvent(nil), have...)
	for _, e := range out {
		seen[key(e)] = true
	}
	for _, e := range add {
		if e.At.IsZero() || seen[key(e)] {
			continue
		}
		seen[key(e)] = true
		out = append(out, e)
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].At.Before(out[j].At) })
	if len(out) > courierTimelineMax {
		out = out[len(out)-courierTimelineMax:]
	}
	return out
}

func toCourierEvents(in []courier.TrackEvent) []db.CourierEvent {
	out := make([]db.CourierEvent, 0, len(in))
	for _, e := range in {
		out = append(out, db.CourierEvent{At: e.At, Status: e.Status, Description: e.Description, Location: e.Location})
	}
	return out
}

// HandleWebhook verifies and applies a provider webhook. Retries and
// replays of an event already applied do nothing. An event for a shipment
// we don't know is accepted and ignored.
func (c *CourierService) HandleWebhook(ctx context.Context, providerName string, body []byte, header http.Header, now time.Time) error {
	if !c.Configured() {
		return ErrCourierOff
	}
	if providerName != c.provider.Name() {
		return ErrCourierUnknownProvider
	}
	ev, err := c.provider.ParseWebhook(body, header, now)
	if err != nil {
		return err
	}
	if ev.Kind == courier.EventIgnored || ev.Key == "" {
		return nil
	}

	c.mu.Lock()
	if _, dup := c.seen[ev.Key]; dup {
		c.mu.Unlock()
		return nil
	}
	c.seen[ev.Key] = now
	if len(c.seen) > 2000 {
		for k, at := range c.seen {
			if now.Sub(at) > courier.MaxWebhookAge+24*time.Hour {
				delete(c.seen, k)
			}
		}
	}
	c.mu.Unlock()

	for _, shipmentID := range ev.ShipmentIDs {
		c.applyWebhook(shipmentID, ev, now)
	}
	return nil
}

// applyWebhook applies one event to the order of shipmentID. No step here
// moves money: collected marks it sent, delivered starts the buyer's 48-hour
// check (the buyer can still report it never came), and the rest tell
// people.
func (c *CourierService) applyWebhook(shipmentID string, ev courier.WebhookEvent, now time.Time) {
	c.orders.Mu.Lock()
	defer c.orders.Mu.Unlock()
	var o *db.Order
	for _, cand := range c.orders.OrdersByID {
		if cand.DeletedAt == nil && cand.Courier != nil && cand.Courier.ShipmentID == shipmentID {
			o = cand
			break
		}
	}
	if o == nil {
		return
	}
	at := ev.OccurredAt
	if at.IsZero() {
		at = now
	}

	line := db.CourierEvent{At: at, Status: string(ev.Kind), Description: courierEventWords(ev.Kind)}
	updateCourierLocked(o, func(cs *db.CourierShipment) {
		add := toCourierEvents(ev.Events)
		if len(add) == 0 && ev.Kind != courier.EventUpdated {
			add = []db.CourierEvent{line}
		}
		cs.Events = mergeCourierEvents(cs.Events, add)
		if ev.TrackingNumber != "" {
			cs.TrackingNo = ev.TrackingNumber
		}
		if ev.TrackingURL != "" {
			cs.TrackingURL = ev.TrackingURL
		}
	})

	switch ev.Kind {
	case courier.EventPickedUp:
		c.pickedUpLocked(o, at, now)
	case courier.EventDelivered:
		c.pickedUpLocked(o, at, now)
		c.deliveredLocked(o, at, now)
	case courier.EventReturned:
		updateCourierLocked(o, func(cs *db.CourierShipment) { cs.ReturnedAt = timePtr(at); cs.Status = courier.StatusReturned })
		staffAlertLocked(o, "The courier says the parcel was returned to the seller. No money has moved; check with both sides.", now)
		c.emitUpdateLocked(o, CourierUpdateReturned, "")
	case courier.EventPickupFailed:
		updateCourierLocked(o, func(cs *db.CourierShipment) { cs.PickupFailedAt = timePtr(at) })
		if o.EscrowState == db.EscrowStateFundsHeld {
			staffAlertLocked(o, "The courier's pickup failed (next step: "+orNone(ev.NextAction)+"). No money has moved.", now)
			c.emitUpdateLocked(o, CourierUpdatePickupFailed, ev.NextAction)
		}
	case courier.EventPickupCancelled:
		if ev.NextAction == "dropoff" && o.EscrowState == db.EscrowStateFundsHeld {
			staffAlertLocked(o, "No rider is coming: the seller must drop the parcel at the courier's hub.", now)
			c.emitUpdateLocked(o, CourierUpdateDropoffNeeded, ev.NextAction)
		}
	case courier.EventCancelled:
		if o.Courier.BookingStatus == db.CourierBookingBooked {
			// Cancelled by the courier, not by us: nobody is collecting it.
			updateCourierLocked(o, func(cs *db.CourierShipment) {
				cs.BookingStatus = db.CourierBookingCancelled
				cs.CancelledAt = timePtr(at)
				cs.Status = courier.StatusCancelled
			})
			if o.EscrowState == db.EscrowStateFundsHeld {
				staffAlertLocked(o, "The courier cancelled the shipment. The seller was told to send it the usual way.", now)
				c.emitUpdateLocked(o, CourierUpdateCancelled, "")
			}
		}
	case courier.EventUpdated:
		if s := lastStatus(ev.Events); s != "" && s != courier.StatusUnknown {
			updateCourierLocked(o, func(cs *db.CourierShipment) { cs.Status = s })
		}
		// A plain update can still say the courier has it or delivered it
		// (Terminal doesn't always send the step's own event).
		c.progressLocked(o, ev.Progress, ev.ProgressAt, now)
	}
}

// progressLocked takes the step the provider's shipment has reached, as its
// own webhook would; each step happens once (pickedUpLocked and
// deliveredLocked check). at is when the tracking line says it happened, or
// now if none says or it's in the future. The caller holds the order lock.
func (c *CourierService) progressLocked(o *db.Order, step courier.EventKind, at, now time.Time) {
	if o.Courier == nil || o.Courier.BookedAt == nil {
		return
	}
	if at.IsZero() || at.After(now) {
		at = now
	}
	switch step {
	case courier.EventPickedUp:
		c.pickedUpLocked(o, at, now)
	case courier.EventDelivered:
		c.pickedUpLocked(o, at, now)
		c.deliveredLocked(o, at, now)
	}
}

func orNone(s string) string {
	if s == "" {
		return "none given"
	}
	return s
}

func lastStatus(events []courier.TrackEvent) string {
	if len(events) == 0 {
		return ""
	}
	return events[len(events)-1].Status
}

func courierEventWords(k courier.EventKind) string {
	switch k {
	case courier.EventPickedUp:
		return "The courier collected it"
	case courier.EventDelivered:
		return "Delivered"
	case courier.EventReturned:
		return "Returned to the seller"
	case courier.EventPickupFailed:
		return "Pickup attempt failed"
	case courier.EventPickupCancelled:
		return "Pickup cancelled"
	case courier.EventCancelled:
		return "Shipment cancelled"
	}
	return "Tracking update"
}

func (c *CourierService) emitUpdateLocked(o *db.Order, reason, text string) {
	ev := c.courierEventLocked(EventOrderCourierUpdate, o)
	ev.Reason, ev.Text = reason, text
	c.events.emit(ev)
}

// trustedCourierTime is the time a courier's pickup or delivery is recorded
// at. A time the courier gives that is impossible, before we booked the
// shipment or in the future, is not believed: it counts as now. (A tracking
// line dated before the booking must not make a pickup look like it was
// before a ship-by cancel.)
func trustedCourierTime(o *db.Order, at, now time.Time) time.Time {
	if at.IsZero() || at.After(now) {
		return now
	}
	if o.Courier != nil && o.Courier.BookedAt != nil && at.Before(*o.Courier.BookedAt) {
		return now
	}
	return at
}

// pickedUpLocked is the courier collecting the parcel: the order is sent,
// with the courier's tracking. During a ship-by cancel it counts as the
// seller's proof when the courier collected it before the cancel. The
// caller holds the order lock.
func (c *CourierService) pickedUpLocked(o *db.Order, at, now time.Time) {
	if o.Courier.PickedUpAt != nil {
		return
	}
	at = trustedCourierTime(o, at, now)
	updateCourierLocked(o, func(cs *db.CourierShipment) {
		cs.PickedUpAt = timePtr(at)
		cs.Status = courier.StatusInTransit
	})
	cs := o.Courier
	switch o.EscrowState {
	case db.EscrowStateFundsHeld:
		if db.ValidateStateTransition(o.EscrowState, db.EscrowStateInTransit) != nil {
			return
		}
		o.EscrowState = db.EscrowStateInTransit
		o.TrackingCarrier = cs.CourierName
		o.TrackingNumber = cs.TrackingNo
		o.ShippedAt = timePtr(at)
		o.UpdatedAt = now
		c.events.emit(c.courierEventLocked(EventOrderShipped, o))
		c.emitUpdateLocked(o, CourierUpdatePickedUp, "")
	case db.EscrowStateCancelPending:
		sc := o.ShipCancel
		if sc == nil || sc.Outcome != "" {
			return
		}
		if at.Before(sc.StartedAt) && db.ValidateStateTransition(o.EscrowState, db.EscrowStateInTransit) == nil {
			// Collected before the cancel: as if the seller showed a dated
			// waybill. Back on its way, no strike.
			cancel := *sc
			cancel.Outcome = db.ShipCancelObjected
			cancel.EndedAt = timePtr(now)
			cancel.Objection = &db.ShipObjection{CourierDate: at, Carrier: cs.CourierName, TrackingNumber: cs.TrackingNo, SubmittedAt: now}
			o.ShipCancel = &cancel
			o.EscrowState = db.EscrowStateInTransit
			o.TrackingCarrier = cs.CourierName
			o.TrackingNumber = cs.TrackingNo
			o.ShippedAt = timePtr(at)
			o.UpdatedAt = now
			c.events.emit(c.courierEventLocked(EventOrderShipCancelObjected, o))
			return
		}
		// Collected after the cancel: the cancel stands (the seller was told
		// not to send it). The buyer can still keep the order if it arrives.
		staffAlertLocked(o, "The courier collected the parcel after the order was cancelled for late shipping. The cancel stands unless the buyer keeps the order.", now)
		c.emitUpdateLocked(o, CourierUpdatePickedUpAfterCancel, "")
	case db.EscrowStateRefunded, db.EscrowStateCancelled:
		staffAlertLocked(o, "The courier collected the parcel of an order that was already refunded. Arrange its return with the seller.", now)
	}
}

// deliveredLocked is the courier delivering it: the buyer's 48-hour check
// starts from now, as if they had tapped "I've received it". It never
// releases money; the buyer can still report a problem or say it never
// came. The caller holds the order lock.
func (c *CourierService) deliveredLocked(o *db.Order, at, now time.Time) {
	at = trustedCourierTime(o, at, now)
	first := o.Courier.DeliveredAt == nil
	if first {
		updateCourierLocked(o, func(cs *db.CourierShipment) {
			cs.DeliveredAt = timePtr(at)
			cs.Status = courier.StatusDelivered
		})
	}
	switch o.EscrowState {
	case db.EscrowStateInTransit:
		if db.ValidateStateTransition(o.EscrowState, db.EscrowStateInspectionPeriod) != nil {
			return
		}
		expires := now.Add(InspectionWindow)
		o.EscrowState = db.EscrowStateInspectionPeriod
		o.DeliveredAt = timePtr(now)
		o.InspectionExpiresAt = &expires
		o.UpdatedAt = now
		c.events.emit(c.courierEventLocked(EventOrderDelivered, o))
		c.emitUpdateLocked(o, CourierUpdateDelivered, "")
	case db.EscrowStateCancelPending:
		// Told once: delivery can be reported again by later updates.
		if first && o.ShipCancel != nil && o.ShipCancel.Outcome == "" {
			staffAlertLocked(o, "The courier delivered the parcel of an order cancelled for late shipping. The buyer can keep the order; otherwise the refund goes ahead.", now)
			c.emitUpdateLocked(o, CourierUpdateDeliveredAfterCancel, "")
		}
	}
}

// ---- Reading ----

// RefreshTracking reads the shipment from the provider (at most every
// courierRefreshEvery) and adds new tracking lines. If the provider says the
// courier has collected or delivered it, the order takes that step as it
// would from the webhook (which Terminal doesn't always send): marked sent,
// or the buyer's 48-hour check started. No money moves.
func (c *CourierService) RefreshTracking(ctx context.Context, orderID uuid.UUID, now time.Time) {
	if !c.Configured() {
		return
	}
	c.orders.Mu.Lock()
	o, ok := c.orders.OrdersByID[orderID]
	if !ok || o.Courier == nil || o.Courier.ShipmentID == "" || o.Courier.BookedAt == nil ||
		(o.Courier.RefreshedAt != nil && now.Sub(*o.Courier.RefreshedAt) < courierRefreshEvery) {
		c.orders.Mu.Unlock()
		return
	}
	updateCourierLocked(o, func(cs *db.CourierShipment) { cs.RefreshedAt = timePtr(now) })
	shipmentID := o.Courier.ShipmentID
	c.orders.Mu.Unlock()

	callCtx, cancel := c.callCtx(ctx)
	sh, err := c.provider.GetShipment(callCtx, shipmentID)
	cancel()
	if err != nil {
		return
	}
	c.orders.Mu.Lock()
	defer c.orders.Mu.Unlock()
	if o, ok := c.orders.OrdersByID[orderID]; ok && o.Courier != nil && o.Courier.ShipmentID == shipmentID {
		updateCourierLocked(o, func(cs *db.CourierShipment) {
			cs.Events = mergeCourierEvents(cs.Events, toCourierEvents(sh.Events))
			if sh.TrackingNumber != "" {
				cs.TrackingNo = sh.TrackingNumber
			}
			if sh.TrackingURL != "" {
				cs.TrackingURL = sh.TrackingURL
			}
			if sh.LabelURL != "" {
				cs.LabelURL = sh.LabelURL
			}
		})
		step, at := sh.Progress()
		c.progressLocked(o, step, at, now)
	}
}

// OrderView is the courier part of an order for its buyer, its seller or
// staff; anyone else gets "order not found".
func (c *CourierService) OrderView(ctx context.Context, orderID, viewerID uuid.UUID) (*CourierOrderView, error) {
	staff := c.auth != nil && c.auth.userIsStaff(viewerID)
	c.orders.Mu.RLock()
	o, ok := c.orders.OrdersByID[orderID]
	if !ok || o.DeletedAt != nil {
		c.orders.Mu.RUnlock()
		return nil, errors.New("order not found")
	}
	buyer := o.BuyerID == viewerID
	seller := c.sellerOfLocked(o) == viewerID
	var cs db.CourierShipment
	hasCourier := o.Courier != nil
	if hasCourier {
		cs = *o.Courier
		cs.Events = append([]db.CourierEvent(nil), o.Courier.Events...)
	}
	deliveryFee := o.DeliveryFee
	c.orders.Mu.RUnlock()
	if !buyer && !seller && !staff {
		return nil, errors.New("order not found")
	}
	if !hasCourier {
		return nil, errors.New("this order doesn't use a courier booked through Scrowpoint")
	}
	view := &CourierOrderView{Provider: cs.Provider, Courier: cs.CourierName, CourierLogo: cs.CourierLogo, DeliveryTime: cs.DeliveryTime,
		BookingStatus: cs.BookingStatus, Status: cs.Status, TrackingNo: cs.TrackingNo, TrackingURL: cs.TrackingURL,
		DeliveryCity: cs.DeliveryCity, DeliveryState: cs.DeliveryState, BookedAt: cs.BookedAt, PickedUpAt: cs.PickedUpAt,
		DeliveredAt: cs.DeliveredAt, ReturnedAt: cs.ReturnedAt, Events: cs.Events}
	if view.Events == nil {
		view.Events = []db.CourierEvent{}
	}
	if buyer || staff {
		if addr, ok := c.DeliveryAddress(orderID); ok {
			view.Address = addr
		}
	}
	// The label carries the seller's pickup address: the seller prints it.
	if seller || staff {
		view.LabelURL = cs.LabelURL
	}
	if staff {
		view.Staff = &CourierStaffDetail{ShipmentID: cs.ShipmentID, RateID: cs.RateID, CourierCost: cs.CourierCost, DeliveryFee: deliveryFee,
			BookingError: cs.BookingError, Alert: cs.StaffAlert, AlertAt: cs.StaffAlertAt,
			ResolvedAlert: cs.ResolvedAlert, ResolvedBy: cs.ResolvedBy, ResolvedAt: cs.ResolvedAt, ResolvedNote: cs.ResolvedNote}
	}
	return view, nil
}

// Issues lists courier orders staff need to look at, newest first.
func (c *CourierService) Issues() []CourierIssue {
	c.orders.Mu.RLock()
	defer c.orders.Mu.RUnlock()
	out := []CourierIssue{}
	for id, o := range c.orders.OrdersByID {
		if o.DeletedAt != nil || o.Courier == nil || o.Courier.StaffAlert == "" {
			continue
		}
		cs := o.Courier
		out = append(out, CourierIssue{OrderID: id, EscrowState: o.EscrowState, Courier: cs.CourierName, ShipmentID: cs.ShipmentID,
			BookingStatus: cs.BookingStatus, Alert: cs.StaffAlert, AlertAt: cs.StaffAlertAt, DeliveryFee: o.DeliveryFee, CourierCost: cs.CourierCost,
			TrackingNo: cs.TrackingNo, TrackingURL: cs.TrackingURL})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].AlertAt == nil || out[j].AlertAt == nil {
			return out[i].AlertAt != nil
		}
		return out[i].AlertAt.After(*out[j].AlertAt)
	})
	return out
}

// MaxCourierResolveNote is the longest note staff can leave when marking a
// courier problem dealt with.
const MaxCourierResolveNote = 500

// ClearIssue marks a courier issue dealt with by a staff member, keeping what
// the problem said, who dealt with it, when, and their note on the order.
func (c *CourierService) ClearIssue(orderID, staffID uuid.UUID, note string) error {
	note = strings.TrimSpace(note)
	if len([]rune(note)) > MaxCourierResolveNote {
		return ErrCourierNoteTooLong
	}
	c.orders.Mu.Lock()
	defer c.orders.Mu.Unlock()
	o, ok := c.orders.OrdersByID[orderID]
	if !ok || o.Courier == nil || o.Courier.StaffAlert == "" {
		return ErrNoCourierIssue
	}
	now := time.Now().UTC()
	updateCourierLocked(o, func(cs *db.CourierShipment) {
		cs.ResolvedAlert = cs.StaffAlert
		cs.ResolvedBy = &staffID
		cs.ResolvedAt = &now
		cs.ResolvedNote = note
		cs.StaffAlert = ""
		cs.StaffAlertAt = nil
	})
	return nil
}

var (
	// ErrNoCourierIssue: the order has no open courier problem.
	ErrNoCourierIssue = errors.New("no courier issue on that order")
	// ErrCourierNoteTooLong: the resolve note is over MaxCourierResolveNote.
	ErrCourierNoteTooLong = errors.New("the note can be at most 500 characters")
)

// ---- Saving ----

// courierState is what is saved: pickup and delivery addresses and the
// webhooks already applied.
type courierState struct {
	Pickup   map[uuid.UUID]*db.CourierAddress `json:"pickup,omitempty"`
	Delivery map[uuid.UUID]*db.CourierAddress `json:"delivery,omitempty"`
	Seen     map[string]time.Time             `json:"seen,omitempty"`
	// Switch is the admin's on/off switch; absent means never touched (on).
	Switch *courierSwitch `json:"switch,omitempty"`
}

func (c *CourierService) exportState() courierState {
	c.mu.Lock()
	defer c.mu.Unlock()
	out := courierState{Pickup: map[uuid.UUID]*db.CourierAddress{}, Delivery: map[uuid.UUID]*db.CourierAddress{}, Seen: map[string]time.Time{}}
	for k, v := range c.pickup {
		a := *v
		out.Pickup[k] = &a
	}
	for k, v := range c.delivery {
		a := *v
		out.Delivery[k] = &a
	}
	for k, v := range c.seen {
		out.Seen[k] = v
	}
	if c.paused.At != nil {
		sw := c.paused
		out.Switch = &sw
	}
	return out
}

func (c *CourierService) restoreState(st courierState) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if st.Pickup != nil {
		c.pickup = st.Pickup
	}
	if st.Delivery != nil {
		c.delivery = st.Delivery
	}
	if st.Seen != nil {
		c.seen = st.Seen
	}
	if st.Switch != nil {
		c.paused = *st.Switch
	}
}

// redactCourierFor hides what only staff see, on a copy of the order for a
// buyer or seller.
func redactCourierFor(o *db.Order, staff bool) {
	if o.Courier == nil || staff {
		return
	}
	cs := *o.Courier
	cs.CourierCost, cs.BookingError, cs.StaffAlert, cs.StaffAlertAt = 0, "", "", nil
	cs.PickupAddressRef, cs.DeliveryAddressRef, cs.ParcelRef, cs.ShipmentID, cs.RateID = "", "", "", "", ""
	cs.LabelURL = ""
	cs.Events = append([]db.CourierEvent(nil), o.Courier.Events...)
	o.Courier = &cs
}
