package services

import (
	"context"
	"errors"
	"fmt"
	"log"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

type CreateOrderInput struct {
	ListingID         uuid.UUID            `json:"listingId"`
	FulfillmentMethod db.FulfillmentMethod `json:"fulfillmentMethod"`
	// DeliveryState is the buyer's state, which sets the delivery fee when
	// the seller charges different fees within and outside their state.
	DeliveryState string `json:"deliveryState,omitempty"`
	// CourierQuoteID and CourierRateID are the buyer's pick from the courier
	// prices they asked for (courier through Scrowpoint, D6). The price is
	// read from the stored quote, never from the request.
	CourierQuoteID string `json:"courierQuoteId,omitempty"`
	CourierRateID  string `json:"courierRateId,omitempty"`
	// DeliveryAddress is where the seller sends it, required when the seller
	// arranges the courier themselves (SellerSendsByCourier). Its state is
	// the state the delivery fee is priced for. Kept apart from the order
	// (ship_to.go) and shown to the seller only once the buyer has paid.
	DeliveryAddress *db.CourierAddress `json:"deliveryAddress,omitempty"`
}

// DeliveryChoice is how the buyer wants the order delivered: the method and
// their state. Empty values take the listing's defaults where they can.
type DeliveryChoice struct {
	Method db.FulfillmentMethod
	State  string
	// The buyer's courier pick (D6) and who the buyer is: a courier quote
	// belongs to the buyer who asked for it.
	CourierQuote string
	CourierRate  string
	Buyer        uuid.UUID
}

// ErrDeliveryChoice is a delivery method or state the listing can't take; the
// message is safe to show the buyer.
type ErrDeliveryChoice struct{ msg string }

func (e *ErrDeliveryChoice) Error() string { return e.msg }

// resolveDelivery checks the buyer's choice against the listing and returns
// the method, the state it's priced for and the delivery fee. When the fee
// depends on a state the buyer hasn't given, requireState decides between an
// error (checkout) and pricing without delivery (a preview).
func resolveDelivery(listing *db.Listing, choice DeliveryChoice, requireState bool) (db.FulfillmentMethod, string, float64, error) {
	method := choice.Method
	if method == "" {
		method = listing.Methods()[0]
	}
	if !db.ValidFulfillment(method) {
		return "", "", 0, &ErrDeliveryChoice{"choose courier, park delivery or meeting in person"}
	}
	if !listing.Accepts(method) {
		return "", "", 0, &ErrDeliveryChoice{"the seller doesn't offer that delivery method for this phone"}
	}
	state := strings.TrimSpace(choice.State)
	if len(state) > 40 {
		return "", "", 0, &ErrDeliveryChoice{"choose your state from the list"}
	}
	if state == "" && listing.NeedsBuyerState(method) {
		if requireState {
			return "", "", 0, &ErrDeliveryChoice{"choose your state so we can work out the delivery fee"}
		}
		return method, "", 0, nil
	}
	return method, state, listing.DeliveryFeeFor(method, state), nil
}

// withDelivery adds a delivery fee to a quote and works out the processing
// fee and total again.
func withDelivery(q db.EscrowQuote, listing *db.Listing, method db.FulfillmentMethod, fee float64) db.EscrowQuote {
	q.DeliveryFee = db.RoundToKobo(fee)
	q.FulfillmentMethod = method
	q.DeliveryFeeMode = listing.DeliveryFeeMode
	if method == db.FulfillmentLocalHandoff {
		q.DeliveryFeeMode = ""
	} else if listing.DeliveryFeeMode == db.DeliveryFeeCourier && method != db.FulfillmentShipping {
		// A courier listing's park delivery is paid to the driver on collection.
		q.DeliveryFeeMode = db.DeliveryFeeOnCollection
	}
	return db.WithPaymentFee(q)
}

// resolveDeliveryChoice is resolveDelivery plus courier through Scrowpoint
// (D6): for a courier listing sent by courier, the fee is the price of the
// courier the buyer picked, read from the quote kept on the server. It also
// returns the courier record for the order and the buyer's full address.
func (s *OrderService) resolveDeliveryChoice(listing *db.Listing, choice DeliveryChoice, requireState bool, now time.Time) (db.FulfillmentMethod, string, float64, *db.CourierShipment, *db.CourierAddress, error) {
	method, state, fee, err := resolveDelivery(listing, choice, requireState)
	if err != nil || method != db.FulfillmentShipping || listing.DeliveryFeeMode != db.DeliveryFeeCourier {
		return method, state, fee, nil, nil, err
	}
	if !s.couriers.AcceptingNew() {
		return "", "", 0, nil, nil, &ErrDeliveryChoice{"courier delivery through Scrowpoint isn't available right now; choose another way to get it"}
	}
	if choice.CourierQuote == "" || choice.CourierRate == "" {
		if requireState {
			return "", "", 0, nil, nil, &ErrDeliveryChoice{"enter your delivery address and choose a courier"}
		}
		return method, "", 0, nil, nil, nil
	}
	shipment, addr, err := s.couriers.chosenRate(choice.Buyer, listing.ID, choice.CourierQuote, choice.CourierRate, now)
	if err != nil {
		return "", "", 0, nil, nil, err
	}
	return method, shipment.DeliveryState, shipment.Amount, shipment, addr, nil
}

type SendOrderMessageInput struct {
	SenderRole string `json:"sender"`
	SenderName string `json:"senderName"`
	Text       string `json:"text"`
	// AttachmentKey is a photo uploaded with purpose "chat_photo" by the
	// sender. AttachmentURL is refused: outside links are never stored.
	AttachmentKey     string `json:"attachmentKey,omitempty"`
	AttachmentURL     string `json:"attachmentUrl,omitempty"`
	AttachmentCaption string `json:"attachmentCaption,omitempty"`
}

type OrderReceiptDTO struct {
	OrderID        uuid.UUID `json:"orderId"`
	ReceiptNumber  string    `json:"receiptNumber"`
	ListingTitle   string    `json:"listingTitle"`
	SKU            string    `json:"sku"`
	BuyerID        uuid.UUID `json:"buyerId"`
	SellerID       uuid.UUID `json:"sellerId"`
	ItemPrice      float64   `json:"itemPrice"`
	DeliveryFee    float64   `json:"deliveryFee"`
	PlatformFee    float64   `json:"platformFee"`
	PlatformFeePct float64   `json:"platformFeePct"`
	// The fee before rewards, the founding or friend discount and the fee
	// credit used; PlatformFee is what was charged after them.
	FeeBeforeDiscount float64              `json:"feeBeforeDiscount"`
	FeeDiscount       float64              `json:"feeDiscount"`
	FeeDiscountKind   string               `json:"feeDiscountKind,omitempty"`
	FeeCreditUsed     float64              `json:"feeCreditUsed"`
	GatewayFee        float64              `json:"gatewayFee"`
	TotalPaid         float64              `json:"totalPaid"`
	SellerPayout      float64              `json:"sellerPayout"`
	Currency          string               `json:"currency"`
	EscrowState       db.EscrowState       `json:"escrowState"`
	FulfillmentMethod db.FulfillmentMethod `json:"fulfillmentMethod"`
	PaidAt            *time.Time           `json:"paidAt,omitempty"`
	DeliveredAt       *time.Time           `json:"deliveredAt,omitempty"`
	CompletedAt       *time.Time           `json:"completedAt,omitempty"`
	CreatedAt         time.Time            `json:"createdAt"`
}

type OrderTrackingDTO struct {
	OrderID                uuid.UUID      `json:"orderId"`
	EscrowState            db.EscrowState `json:"escrowState"`
	FulfillmentMethod      string         `json:"fulfillmentMethod"`
	TrackingNumber         string         `json:"trackingNumber,omitempty"`
	TrackingCarrier        string         `json:"trackingCarrier,omitempty"`
	ShippingLabelURL       string         `json:"shippingLabelUrl,omitempty"`
	DeliveredAt            *time.Time     `json:"deliveredAt,omitempty"`
	InspectionExpiresAt    *time.Time     `json:"inspectionExpiresAt,omitempty"`
	InspectionRemainingSec int64          `json:"inspectionRemainingSec"`
	// CanMarkReceived: the buyer can say the item has arrived (starts the 48h).
	CanMarkReceived bool `json:"canMarkReceived"`
	// CanConfirmReceipt: the buyer can release payment to the seller now.
	CanConfirmReceipt bool `json:"canConfirmReceipt"`
	CanDispute        bool `json:"canDispute"`
}

type OrderService struct {
	Mu              sync.RWMutex
	OrdersByID      map[uuid.UUID]*db.Order
	OrdersByBuyer   map[uuid.UUID][]uuid.UUID
	OrdersBySeller  map[uuid.UUID][]uuid.UUID
	MessagesByOrder map[string][]*db.OrderChatMessage
	// Reviews are buyers' reviews of sellers, by order (see reviews.go).
	Reviews map[uuid.UUID]*db.Review
	// Strikes are sellers' cancelled paid orders, by seller (seller_cancel.go).
	Strikes map[uuid.UUID][]*db.SellerStrike
	// CancelRequests are mutual cancel requests, by order (mutual_cancel.go).
	CancelRequests map[uuid.UUID][]*db.CancelRequest
	listingService *ListingService
	authService    *AuthService
	events         *Events
	// escrow moves money; NewEscrowService sets it, so releases always go
	// through the ledger.
	escrow *EscrowService
	// pricer applies founding / friend discounts and fee credit (W6).
	pricer FeePricer
	// caseWithMediator reports whether a disputed order's case is with a
	// mediator (DisputeService.CaseWithMediator). Asked without s.Mu held:
	// the dispute service takes its own lock, then this one.
	caseWithMediator func(orderID uuid.UUID) bool
	// couriers prices and books courier delivery through Scrowpoint (D6);
	// nil when it's off.
	couriers *CourierService
	// shipTo is the buyer's full delivery address for courier delivery the
	// seller arranges, by order (ship_to.go). Kept off the order so no order
	// response carries it; guarded by Mu and saved with the orders.
	shipTo map[uuid.UUID]*db.CourierAddress
}

// FeePricer adjusts an escrow quote for the buyer's rewards
// (RewardService). PriceOrder also holds the credit it applies for orderID.
type FeePricer interface {
	PreviewQuote(buyer db.User, buyerOrders []db.Order, base db.EscrowQuote, now time.Time) db.EscrowQuote
	PriceOrder(buyer db.User, buyerOrders []db.Order, orderID uuid.UUID, base db.EscrowQuote, now time.Time) db.EscrowQuote
}

// SetPricer turns on reward pricing for new orders and quotes.
func (s *OrderService) SetPricer(pricer FeePricer) { s.pricer = pricer }

// buyerOrdersLocked copies a buyer's orders. The caller holds s.Mu.
func (s *OrderService) buyerOrdersLocked(buyerID uuid.UUID) []db.Order {
	var out []db.Order
	for _, id := range s.OrdersByBuyer[buyerID] {
		if o, ok := s.OrdersByID[id]; ok {
			out = append(out, *o)
		}
	}
	return out
}

// snapshotOrders copies every order, with its listing filled in.
func (s *OrderService) snapshotOrders() map[uuid.UUID]db.Order {
	s.Mu.RLock()
	out := make(map[uuid.UUID]db.Order, len(s.OrdersByID))
	for id, o := range s.OrdersByID {
		out[id] = *o
	}
	s.Mu.RUnlock()
	for id, o := range out {
		if o.Listing == nil {
			if listing, ok := s.listingService.lookup(o.ListingID); ok {
				o.Listing = listing
				out[id] = o
			}
		}
	}
	return out
}

// QuoteForBuyer is the quote for a listing as this buyer would pay it, with
// their discount and credit (nothing is held).
func (s *OrderService) QuoteForBuyer(ctx context.Context, listingID, buyerID uuid.UUID, choice DeliveryChoice) (db.EscrowQuote, error) {
	choice.Buyer = buyerID
	quote, err := s.GetQuoteForListing(ctx, listingID, choice)
	if err != nil || s.pricer == nil || buyerID == uuid.Nil {
		return quote, err
	}
	buyer, err := s.authService.GetUserByID(ctx, buyerID)
	if err != nil {
		return quote, nil
	}
	s.authService.Mu.RLock()
	buyerCopy := *buyer
	s.authService.Mu.RUnlock()
	s.Mu.RLock()
	orders := s.buyerOrdersLocked(buyerID)
	s.Mu.RUnlock()
	return s.pricer.PreviewQuote(buyerCopy, orders, quote, time.Now()), nil
}

// OrderQuote is the stored price breakdown of an existing order.
func OrderQuote(o db.Order) db.EscrowQuote {
	fee := o.FeeBeforeDiscount
	if fee == 0 {
		fee = o.PlatformFee
	}
	q := db.EscrowQuote{
		ItemPrice: o.ItemPrice, DeliveryFee: o.DeliveryFee, DeliveryFeeMode: o.DeliveryFeeMode,
		FulfillmentMethod: o.FulfillmentMethod, PlatformFee: o.PlatformFee, GatewayFee: o.GatewayFee,
		TotalDue: o.TotalAmount, Currency: o.Currency, FeeBeforeDiscount: fee,
		Discount: o.FeeDiscount, DiscountKind: o.FeeDiscountKind, CreditUsed: o.FeeCreditUsed,
	}
	if o.ItemPrice > 0 {
		q.FeeTierRate = db.RoundToKobo(fee/o.ItemPrice*1000) / 1000
	}
	return q
}

// SetEvents makes the service report order events (for customer emails).
func (s *OrderService) SetEvents(events *Events) { s.events = events }

func NewOrderService(listingService *ListingService, authService *AuthService) *OrderService {
	return &OrderService{
		OrdersByID:      make(map[uuid.UUID]*db.Order),
		OrdersByBuyer:   make(map[uuid.UUID][]uuid.UUID),
		OrdersBySeller:  make(map[uuid.UUID][]uuid.UUID),
		MessagesByOrder: make(map[string][]*db.OrderChatMessage),
		Reviews:         make(map[uuid.UUID]*db.Review),
		Strikes:         make(map[uuid.UUID][]*db.SellerStrike),
		shipTo:          make(map[uuid.UUID]*db.CourierAddress),
		listingService:  listingService,
		authService:     authService,
	}
}

func (s *OrderService) GetQuote(ctx context.Context, itemPrice float64, currency string) (db.EscrowQuote, error) {
	return db.CalculateEscrowQuote(itemPrice, currency)
}

// GetQuoteForListing prices a listing for a delivery choice. Without the
// buyer's state, a fee that depends on it is left out (DeliveryFee 0).
func (s *OrderService) GetQuoteForListing(ctx context.Context, listingID uuid.UUID, choice DeliveryChoice) (db.EscrowQuote, error) {
	listing, err := s.listingService.GetListingByID(ctx, listingID)
	if err != nil {
		return db.EscrowQuote{}, err
	}
	method, _, fee, _, _, err := s.resolveDeliveryChoice(listing, choice, false, time.Now())
	if err != nil {
		return db.EscrowQuote{}, err
	}
	quote, err := db.CalculateEscrowQuote(listing.Price, listing.Currency)
	if err != nil {
		return quote, err
	}
	return withDelivery(quote, listing, method, fee), nil
}

// unpaidOrderFor returns the buyer's newest order for the listing that is
// still waiting for payment and can still be paid, or nil.
func (s *OrderService) unpaidOrderFor(buyerID, listingID uuid.UUID, now time.Time) *db.Order {
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	var found *db.Order
	for _, id := range s.OrdersByBuyer[buyerID] {
		o := s.OrdersByID[id]
		if o == nil || o.ListingID != listingID {
			continue
		}
		if o.EscrowState != db.EscrowStateCreated && o.EscrowState != db.EscrowStatePendingPayment {
			continue
		}
		if OrderCheckoutExpired(*o, now) {
			continue
		}
		if found == nil || o.CreatedAt.After(found.CreatedAt) {
			found = o
		}
	}
	return found
}

// ErrOrderNotCancellable means the order has been paid (or already ended), so
// it can't be cancelled: a paid order ends through delivery or a dispute.
var ErrOrderNotCancellable = errors.New("only an unpaid order can be cancelled")

// orderUnpaid reports whether an order is still waiting for payment.
func orderUnpaid(o db.Order) bool {
	return o.DeletedAt == nil && (o.EscrowState == db.EscrowStateCreated || o.EscrowState == db.EscrowStatePendingPayment)
}

// listingHeldByOtherOrderLocked reports whether an order other than orderID still
// holds the listing. The caller holds s.Mu.
func (s *OrderService) listingHeldByOtherOrderLocked(listingID, orderID uuid.UUID) bool {
	for id, o := range s.OrdersByID {
		if id == orderID || o.ListingID != listingID || o.DeletedAt != nil {
			continue
		}
		switch o.EscrowState {
		case db.EscrowStateCancelled, db.EscrowStateRefunded, db.EscrowStateCompleted, db.EscrowStateReleasedManual:
			continue
		}
		return true
	}
	return false
}

// takeListingOffSaleAfterRefund moves a refunded order's listing from
// locked to off sale (see ListingService.offSaleAfterRefund), unless another
// open order holds it. Safe on a nil service.
func (s *OrderService) takeListingOffSaleAfterRefund(order *db.Order) {
	if s == nil || order == nil {
		return
	}
	s.Mu.RLock()
	held := s.listingHeldByOtherOrderLocked(order.ListingID, order.ID)
	s.Mu.RUnlock()
	if held {
		return
	}
	s.listingService.offSaleAfterRefund(order.ListingID, time.Now())
}

// RepairRefundedListings takes off sale every listing still locked although
// its orders all ended in a refund or a cancellation (refunds didn't free the
// listing before). Run at start-up; once fixed there is nothing left to do,
// so later runs change nothing. It returns how many listings it moved.
func (s *OrderService) RepairRefundedListings(now time.Time) int {
	s.Mu.RLock()
	ended := map[uuid.UUID]bool{}
	open := map[uuid.UUID]bool{}
	for _, o := range s.OrdersByID {
		if o.DeletedAt != nil {
			continue
		}
		switch o.EscrowState {
		case db.EscrowStateRefunded, db.EscrowStateCancelled:
			ended[o.ListingID] = true
		default:
			open[o.ListingID] = true
		}
	}
	s.Mu.RUnlock()
	moved := 0
	for listingID := range ended {
		if open[listingID] {
			continue
		}
		if s.listingService.offSaleAfterRefund(listingID, now) {
			moved++
		}
	}
	return moved
}

// cancelUnpaid marks an unpaid order cancelled and puts its listing back on
// sale. PaymentService.cancelIfUnpaidLocked calls it once Paystack has
// confirmed the order wasn't paid.
func (s *OrderService) cancelUnpaid(ctx context.Context, orderID uuid.UUID, reason string, now time.Time) (*db.Order, error) {
	s.Mu.Lock()
	o, ok := s.OrdersByID[orderID]
	if !ok || o.DeletedAt != nil {
		s.Mu.Unlock()
		return nil, errors.New("order not found")
	}
	if !orderUnpaid(*o) {
		s.Mu.Unlock()
		return nil, ErrOrderNotCancellable
	}
	o.EscrowState = db.EscrowStateCancelled
	o.CancelledAt = &now
	o.CancelReason = reason
	o.UpdatedAt = now
	cancelled := *o
	stillHeld := s.listingHeldByOtherOrderLocked(o.ListingID, o.ID)
	s.Mu.Unlock()

	if !stillHeld {
		if err := s.listingService.UnlockListing(ctx, cancelled.ListingID); err != nil {
			log.Printf("[ORDER] unlock listing %s after cancelling order %s: %v", cancelled.ListingID, cancelled.ID, err)
		}
	}
	if listing, ok := s.listingService.lookup(cancelled.ListingID); ok {
		cancelled.Listing = listing
	}
	s.events.emit(orderEvent(EventOrderCancelled, &cancelled))
	return &cancelled, nil
}

// recordLateChargeRefund notes on a cancelled order that the buyer is being
// refunded a charge that arrived after it was cancelled, and returns a copy.
func (s *OrderService) recordLateChargeRefund(orderID uuid.UUID, amount float64, now time.Time) *db.Order {
	s.Mu.Lock()
	o, ok := s.OrdersByID[orderID]
	if !ok {
		s.Mu.Unlock()
		return nil
	}
	o.BuyerRefundAmount = amount
	o.RefundIncludesFee = true
	o.UpdatedAt = now
	copied := *o
	s.Mu.Unlock()
	if listing, ok := s.listingService.lookup(copied.ListingID); ok {
		copied.Listing = listing
	}
	return &copied
}

// ErrSellerSuspended: the listing's seller is suspended, so it can't be bought.
var ErrSellerSuspended = errors.New("this seller can't take orders right now")

func (s *OrderService) CreateOrder(ctx context.Context, buyerID uuid.UUID, in CreateOrderInput) (*db.Order, error) {
	buyer, err := s.authService.GetUserByID(ctx, buyerID)
	if err != nil {
		return nil, errors.New("buyer account not found")
	}
	if s.authService.userIsStaff(buyerID) {
		return nil, ErrStaffCannotTrade
	}
	if buyer.IsSuspended {
		return nil, errors.New("buyer account is suspended")
	}

	listing, err := s.listingService.GetListingByID(ctx, in.ListingID)
	if err != nil {
		return nil, err
	}
	if s.listingService.sellerSuspended(ctx, listing.SellerID) {
		return nil, ErrSellerSuspended
	}

	// The seller's own courier needs the buyer's full address; its state
	// prices the delivery, so it replaces any state sent on its own.
	var shipTo *db.CourierAddress
	chosenMethod := in.FulfillmentMethod
	if chosenMethod == "" {
		chosenMethod = listing.Methods()[0]
	}
	if listing.Accepts(chosenMethod) && SellerSendsByCourier(chosenMethod, listing.DeliveryFeeMode) {
		if shipTo, err = cleanShipTo(in.DeliveryAddress); err != nil {
			return nil, err
		}
		in.DeliveryState = shipTo.State
	}

	method, deliveryState, deliveryFee, courierShipment, courierAddress, err := s.resolveDeliveryChoice(listing, DeliveryChoice{
		Method: in.FulfillmentMethod, State: in.DeliveryState, CourierQuote: in.CourierQuoteID, CourierRate: in.CourierRateID, Buyer: buyerID,
	}, true, time.Now())
	if err != nil {
		return nil, err
	}

	// Starting checkout again (back from Paystack, a second tab) carries on
	// with the buyer's unpaid order instead of failing on the lock it holds.
	// Its price is fixed (Paystack may already hold a payment for it), so a
	// different delivery choice means cancelling it first.
	if existing := s.unpaidOrderFor(buyerID, listing.ID, time.Now()); existing != nil {
		sameCourier := (existing.Courier == nil) == (courierShipment == nil) &&
			(courierShipment == nil || existing.Courier.CourierName == courierShipment.CourierName)
		if existing.FulfillmentMethod != method || db.RoundToKobo(existing.DeliveryFee) != db.RoundToKobo(deliveryFee) || !sameCourier {
			return nil, &ErrDeliveryChoice{"you already started paying for this phone with a different delivery choice; cancel that order from your escrow room first, or pay with the same choice"}
		}
		if shipTo != nil {
			// Still unpaid, so the buyer may correct where it goes.
			s.Mu.Lock()
			s.setShipToLocked(existing.ID, shipTo)
			s.Mu.Unlock()
		}
		return existing, nil
	}

	if listing.Status != db.ListingLive {
		return nil, fmt.Errorf("listing is not available for purchase (current status: %s)", listing.Status)
	}

	if listing.SellerID == buyerID {
		return nil, errors.New("cannot purchase your own gadget listing")
	}

	if err := s.listingService.LockListing(ctx, listing.ID); err != nil {
		return nil, err
	}

	quote, err := db.CalculateEscrowQuote(listing.Price, listing.Currency)
	if err != nil {
		_ = s.listingService.UnlockListing(ctx, listing.ID)
		return nil, err
	}
	quote = withDelivery(quote, listing, method, deliveryFee)

	s.authService.Mu.RLock()
	buyerCopy := *buyer
	s.authService.Mu.RUnlock()

	s.Mu.Lock()
	defer s.Mu.Unlock()

	now := time.Now()
	orderID := uuid.New()
	if s.pricer != nil {
		// Priced under the order lock, so two checkouts at once can't both
		// get the first-purchase discount or spend the same credit.
		quote = s.pricer.PriceOrder(buyerCopy, s.buyerOrdersLocked(buyerID), orderID, quote, now)
	}
	order := &db.Order{
		ID:                orderID,
		FeeBeforeDiscount: quote.FeeBeforeDiscount,
		FeeDiscount:       quote.Discount,
		FeeDiscountKind:   quote.DiscountKind,
		FeeCreditUsed:     quote.CreditUsed,
		ListingID:         listing.ID,
		BuyerID:           buyerID,
		FulfillmentMethod: method,
		EscrowState:       db.EscrowStateCreated,
		ItemPrice:         quote.ItemPrice,
		DeliveryFee:       quote.DeliveryFee,
		DeliveryFeeMode:   quote.DeliveryFeeMode,
		DeliveryState:     deliveryState,
		PlatformFee:       quote.PlatformFee,
		GatewayFee:        quote.GatewayFee,
		TotalAmount:       quote.TotalDue,
		Currency:          quote.Currency,
		Listing:           listing,
		ListingSnapshot:   db.NewListingSnapshot(listing, now),
		Courier:           courierShipment,
		CreatedAt:         now,
		UpdatedAt:         now,
	}
	s.couriers.rememberDeliveryAddress(order.ID, courierAddress)
	s.setShipToLocked(order.ID, shipTo)

	s.OrdersByID[order.ID] = order
	s.OrdersByBuyer[buyerID] = append(s.OrdersByBuyer[buyerID], order.ID)
	s.OrdersBySeller[listing.SellerID] = append(s.OrdersBySeller[listing.SellerID], order.ID)
	s.events.emit(orderEvent(EventOrderPlaced, order))

	return order, nil
}

func (s *OrderService) GetOrderByID(ctx context.Context, orderID, requestorID uuid.UUID) (*db.Order, error) {
	s.Mu.RLock()
	defer s.Mu.RUnlock()

	order, exists := s.OrdersByID[orderID]
	if !exists || order.DeletedAt != nil {
		return nil, errors.New("order not found")
	}

	// Read lock only: the listing goes on the copy below, never on the
	// stored order, or two readers at once would race on it.
	listing, _ := s.listingService.listingForOrder(ctx, order.ListingID)

	if requestorID != uuid.Nil {
		reqUser, _ := s.authService.GetUserByID(ctx, requestorID)
		isAdmin := reqUser != nil && reqUser.Role == db.RoleAdmin

		if order.BuyerID != requestorID && (listing == nil || listing.SellerID != requestorID) && !isAdmin {
			return nil, errors.New("forbidden: unauthorized access to order")
		}
		orderCopy := shareableOrder(ctx, s.authService, order)
		orderCopy.Listing = listing
		redactCourierFor(&orderCopy, isAdmin)
		return &orderCopy, nil
	}

	orderCopy := shareableOrder(ctx, s.authService, order)
	orderCopy.Listing = listing
	return &orderCopy, nil
}

func (s *OrderService) ListOrders(ctx context.Context, userID uuid.UUID, role string, status string, page, limit int) ([]db.Order, int, error) {
	s.Mu.RLock()
	defer s.Mu.RUnlock()

	var orderIDs []uuid.UUID
	if role == "seller" {
		orderIDs = s.OrdersBySeller[userID]
	} else {
		orderIDs = s.OrdersByBuyer[userID]
	}

	var results []db.Order
	for _, oid := range orderIDs {
		o, exists := s.OrdersByID[oid]
		if !exists || o.DeletedAt != nil {
			continue
		}

		if status != "" && string(o.EscrowState) != status {
			continue
		}

		orderCopy := shareableOrder(ctx, s.authService, o)
		if listing, err := s.listingService.listingForOrder(ctx, o.ListingID); err == nil {
			orderCopy.Listing = listing
		}
		redactCourierFor(&orderCopy, false)
		results = append(results, orderCopy)
	}

	sort.Slice(results, func(i, j int) bool {
		return results[i].CreatedAt.After(results[j].CreatedAt)
	})

	total := len(results)
	if page < 1 {
		page = 1
	}
	if limit < 1 || limit > 100 {
		limit = 20
	}

	start := (page - 1) * limit
	if start > total {
		return []db.Order{}, total, nil
	}

	end := start + limit
	if end > total {
		end = total
	}

	return results[start:end], total, nil
}

func (s *OrderService) GetOrderTracking(ctx context.Context, orderID, requestorID uuid.UUID) (*OrderTrackingDTO, error) {
	order, err := s.GetOrderByID(ctx, orderID, requestorID)
	if err != nil {
		return nil, err
	}

	var remainingSec int64 = 0
	canConfirm := false
	canDispute := false
	canMarkReceived := false

	if order.EscrowState == db.EscrowStateInspectionPeriod && order.InspectionExpiresAt != nil {
		diff := time.Until(*order.InspectionExpiresAt)
		if diff > 0 {
			remainingSec = int64(diff.Seconds())
			canConfirm = (order.BuyerID == requestorID)
			canDispute = (order.BuyerID == requestorID)
		}
	} else if order.EscrowState == db.EscrowStateInTransit {
		canDispute = order.BuyerID == requestorID
		canMarkReceived = order.BuyerID == requestorID
	}

	return &OrderTrackingDTO{
		OrderID:                order.ID,
		EscrowState:            order.EscrowState,
		FulfillmentMethod:      string(order.FulfillmentMethod),
		TrackingNumber:         order.TrackingNumber,
		TrackingCarrier:        order.TrackingCarrier,
		ShippingLabelURL:       order.ShippingLabelURL,
		DeliveredAt:            order.DeliveredAt,
		InspectionExpiresAt:    order.InspectionExpiresAt,
		InspectionRemainingSec: remainingSec,
		CanMarkReceived:        canMarkReceived,
		CanConfirmReceipt:      canConfirm,
		CanDispute:             canDispute,
	}, nil
}

// MarkReceived is the buyer saying the item has arrived. It moves the order
// from in_transit to inspection_period and starts the 48-hour window in which
// the buyer checks the item and either releases payment or reports a problem.
func (s *OrderService) MarkReceived(ctx context.Context, orderID, buyerID uuid.UUID) (*db.Order, error) {
	s.Mu.Lock()
	defer s.Mu.Unlock()

	order, exists := s.OrdersByID[orderID]
	if !exists || order.DeletedAt != nil {
		return nil, errors.New("order not found")
	}
	if order.BuyerID != buyerID {
		return nil, errors.New("forbidden: only the buyer can confirm the item arrived")
	}
	if order.EscrowState != db.EscrowStateInTransit {
		return nil, fmt.Errorf("cannot mark received: order is in '%s' state (must be 'in_transit')", order.EscrowState)
	}

	now := time.Now()
	expires := now.Add(InspectionWindow)
	order.EscrowState = db.EscrowStateInspectionPeriod
	order.DeliveredAt = &now
	order.InspectionExpiresAt = &expires
	order.UpdatedAt = now
	orderCopy := *order
	s.events.emit(orderEvent(EventOrderDelivered, order))
	return &orderCopy, nil
}

// ConfirmReceipt is the older single-button path (POST .../confirm-receipt):
// it marks the item received while it's in transit, and releases payment once
// the inspection window has started.
func (s *OrderService) ConfirmReceipt(ctx context.Context, orderID, buyerID uuid.UUID) (*db.Order, error) {
	s.Mu.RLock()
	order, exists := s.OrdersByID[orderID]
	var state db.EscrowState
	if exists {
		state = order.EscrowState
	}
	s.Mu.RUnlock()
	if !exists {
		return nil, errors.New("order not found")
	}
	if state == db.EscrowStateInTransit {
		return s.MarkReceived(ctx, orderID, buyerID)
	}
	if s.escrow == nil {
		return nil, errors.New("escrow service not configured")
	}
	return s.escrow.BuyerRelease(ctx, orderID, buyerID)
}

// inspectionReminderLead is how long before the inspection window ends the
// buyer is reminded.
const inspectionReminderLead = 12 * time.Hour

// SendInspectionReminders reports EventOrderInspectionEnding, once, for each
// order whose inspection ends within inspectionReminderLead of now. It returns
// how many it reported.
func (s *OrderService) SendInspectionReminders(now time.Time) int {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	sent := 0
	for _, order := range s.OrdersByID {
		if order.DeletedAt != nil || order.EscrowState != db.EscrowStateInspectionPeriod ||
			order.InspectionExpiresAt == nil || order.InspectionReminderSentAt != nil {
			continue
		}
		left := order.InspectionExpiresAt.Sub(now)
		if left <= 0 || left > inspectionReminderLead {
			continue
		}
		at := now
		order.InspectionReminderSentAt = &at
		s.events.emit(orderEvent(EventOrderInspectionEnding, order))
		sent++
	}
	return sent
}

func (s *OrderService) GetReceipt(ctx context.Context, orderID, requestorID uuid.UUID) (*OrderReceiptDTO, error) {
	order, err := s.GetOrderByID(ctx, orderID, requestorID)
	if err != nil {
		return nil, err
	}

	listingTitle := "Gadget Order"
	sku := "GENERIC"
	sellerID := uuid.Nil

	if order.Listing != nil {
		listingTitle = fmt.Sprintf("%s %s", order.Listing.Brand, order.Listing.Model)
		sku = order.Listing.SKU
		sellerID = order.Listing.SellerID
	}

	sellerPayout := order.SellerAmount()

	feePct := 0.025
	if order.ItemPrice <= 150000 {
		feePct = 0.05
	} else if order.ItemPrice > 750000 {
		feePct = 0.015
	}

	receiptNumber := fmt.Sprintf("BH-REC-%s-%s", order.ID.String()[:8], order.CreatedAt.Format("20060102"))

	return &OrderReceiptDTO{
		OrderID:           order.ID,
		ReceiptNumber:     receiptNumber,
		ListingTitle:      listingTitle,
		SKU:               sku,
		BuyerID:           order.BuyerID,
		SellerID:          sellerID,
		ItemPrice:         order.ItemPrice,
		DeliveryFee:       order.DeliveryFee,
		PlatformFee:       order.PlatformFee,
		PlatformFeePct:    feePct * 100,
		FeeBeforeDiscount: OrderQuote(*order).FeeBeforeDiscount,
		FeeDiscount:       order.FeeDiscount,
		FeeDiscountKind:   order.FeeDiscountKind,
		FeeCreditUsed:     order.FeeCreditUsed,
		GatewayFee:        order.GatewayFee,
		TotalPaid:         order.TotalAmount,
		SellerPayout:      sellerPayout,
		Currency:          order.Currency,
		EscrowState:       order.EscrowState,
		FulfillmentMethod: order.FulfillmentMethod,
		PaidAt:            order.DeliveredAt,
		DeliveredAt:       order.DeliveredAt,
		CompletedAt:       order.CompletedAt,
		CreatedAt:         order.CreatedAt,
	}, nil
}

var (
	// Phone numbers and account numbers on their own, not digits inside a
	// longer code such as a tracking number. RE2 has no lookarounds, so the
	// characters either side are matched too and put back. A phone number may
	// have single spaces, dots or dashes between digits ("0803 123 4567").
	tradeChatPhoneRegex = regexp.MustCompile(`(^|[^0-9A-Za-z+-])((?:\+?234|0)[\s.-]?[789][01](?:[\s.-]?\d){8})($|[^0-9A-Za-z-])`)
	tradeChatEmailRegex = regexp.MustCompile(`[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}`)
	tradeChatLinkRegex  = regexp.MustCompile(`(?i)(?:https?://|www\.|wa\.me/|whatsapp\.com/|t\.me/)[^\s]+`)
	tradeChatNubanRegex = regexp.MustCompile(`(^|[^0-9A-Za-z-])(\d{10})($|[^0-9A-Za-z-])`)
)

// hideStandalone replaces every match of re (edge, value, edge) with label,
// keeping the edges. Two numbers separated by one space share that space, so
// it repeats until none is left.
func hideStandalone(re *regexp.Regexp, text, label string) (string, bool) {
	found := false
	for i := 0; i < 10 && re.MatchString(text); i++ {
		text = re.ReplaceAllString(text, "${1}"+label+"${3}")
		found = true
	}
	return text, found
}

// SanitizeTradeChatMessage hides phone numbers, emails, 10-digit bank
// account numbers and outside links, and says which it hid.
func SanitizeTradeChatMessage(raw string) (string, bool, string) {
	masked := raw
	var hidden []string

	if out, found := hideStandalone(tradeChatPhoneRegex, masked, "[PHONE HIDDEN FOR SAFETY]"); found {
		masked = out
		hidden = append(hidden, "a phone number")
	}
	if tradeChatEmailRegex.MatchString(masked) {
		masked = tradeChatEmailRegex.ReplaceAllString(masked, "[EMAIL HIDDEN FOR SAFETY]")
		hidden = append(hidden, "an email address")
	}
	if tradeChatLinkRegex.MatchString(masked) {
		masked = tradeChatLinkRegex.ReplaceAllString(masked, "[EXTERNAL LINK HIDDEN]")
		hidden = append(hidden, "a link")
	}
	if out, found := hideStandalone(tradeChatNubanRegex, masked, "[BANK ACCOUNT HIDDEN FOR SAFETY]"); found {
		masked = out
		hidden = append(hidden, "a bank account number")
	}

	if len(hidden) == 0 {
		return masked, false, ""
	}
	what := hidden[0]
	if len(hidden) > 1 {
		what = strings.Join(hidden[:len(hidden)-1], ", ") + " and " + hidden[len(hidden)-1]
	}
	reason := "We hid " + what + " in your message. Keeping the conversation and payment inside Scrowpoint keeps your trade protected."
	return masked, true, reason
}

// orderMessagesLocked returns the order's chat. Orders used to start with a
// made-up demo conversation (an iPhone, "Adeola", "Chidi Gadgets", ₦850,000
// "locked"); any of those still stored are dropped here. Real messages always
// carry the sender's user id, so a message without one that matches the demo
// names is never a real one.
func (s *OrderService) orderMessagesLocked(orderIDKey string) []*db.OrderChatMessage {
	msgs := s.MessagesByOrder[orderIDKey]
	kept := msgs[:0:0]
	for _, m := range msgs {
		if isDemoOrderMessage(m) {
			continue
		}
		kept = append(kept, m)
	}
	if len(kept) != len(msgs) {
		if len(kept) == 0 {
			delete(s.MessagesByOrder, orderIDKey)
		} else {
			s.MessagesByOrder[orderIDKey] = kept
		}
	}
	return kept
}

// chatRoleOf is userID's part in the order's chat: "buyer" or "seller" when
// they are one of the two parties, otherwise their staff role.
func (s *OrderService) chatRoleOf(orderIDKey string, userID uuid.UUID, accountRole db.UserRole) string {
	if orderID, err := uuid.Parse(orderIDKey); err == nil {
		s.Mu.RLock()
		order, exists := s.OrdersByID[orderID]
		var isBuyer, isSeller bool
		if exists {
			isBuyer = order.BuyerID == userID
			for _, id := range s.OrdersBySeller[userID] {
				if id == orderID {
					isSeller = true
					break
				}
			}
		}
		s.Mu.RUnlock()
		if isBuyer {
			return "buyer"
		}
		if isSeller {
			return "seller"
		}
	}
	if accountRole == db.RoleAdmin || db.IsMediatorRole(accountRole) {
		return "admin"
	}
	return "buyer"
}

// shareableOrder is what a buyer, seller or admin sees of an order: the buyer's
// first name, never their account (email, phone, legal name).
func shareableOrder(ctx context.Context, auth *AuthService, o *db.Order) db.Order {
	out := *o
	out.Buyer = nil
	if auth != nil {
		if buyer, err := auth.GetUserByID(ctx, o.BuyerID); err == nil && buyer != nil {
			out.BuyerName = firstName(buyer.Name)
		}
	}
	return out
}

func isDemoOrderMessage(m *db.OrderChatMessage) bool {
	if m == nil || m.SenderID != "" {
		return false
	}
	switch m.SenderName {
	case "Scrowpoint Concierge", "Chidi Gadgets (Seller)", "Adeola (Buyer)":
		return true
	}
	return false
}

// ErrOrderChatForbidden: the caller isn't a party to the order whose chat they asked for.
var ErrOrderChatForbidden = errors.New("you can only see the trade chat of your own orders")

// checkOrderChatAccess limits a real order's trade chat to its buyer, its seller,
// and staff (admins and mediators). Keys that aren't a real order ID (the demo
// rooms such as "ORD-90210") hold no user data and stay open.
func (s *OrderService) checkOrderChatAccess(ctx context.Context, orderIDKey string, userID uuid.UUID) error {
	orderID, err := uuid.Parse(orderIDKey)
	if err != nil {
		return nil
	}
	s.Mu.RLock()
	order, exists := s.OrdersByID[orderID]
	isSeller := false
	if exists && userID != uuid.Nil {
		for _, id := range s.OrdersBySeller[userID] {
			if id == orderID {
				isSeller = true
				break
			}
		}
	}
	s.Mu.RUnlock()
	if !exists {
		return nil
	}
	if userID == uuid.Nil {
		return ErrOrderChatForbidden
	}
	if order.BuyerID == userID || isSeller {
		return nil
	}
	if s.authService != nil {
		if u, err := s.authService.GetUserByID(ctx, userID); err == nil && u != nil &&
			(u.Role == db.RoleAdmin || db.IsMediatorRole(u.Role)) {
			return nil
		}
	}
	return ErrOrderChatForbidden
}

func (s *OrderService) GetOrderMessages(ctx context.Context, orderIDKey string, userID uuid.UUID) ([]db.OrderChatMessage, error) {
	cleanID := strings.TrimSpace(orderIDKey)
	if cleanID == "" {
		return nil, errors.New("orderId is required")
	}
	if err := s.checkOrderChatAccess(ctx, cleanID, userID); err != nil {
		return nil, err
	}

	s.Mu.Lock()
	defer s.Mu.Unlock()

	raw := s.orderMessagesLocked(cleanID)
	out := make([]db.OrderChatMessage, len(raw))
	for i, m := range raw {
		msgCopy := *m
		if msgCopy.Timestamp == "" {
			msgCopy.Timestamp = msgCopy.CreatedAt.Format("03:04 PM")
		}
		out[i] = msgCopy
	}
	return out, nil
}

// ErrOrderChatPaused is shown to the buyer or seller as it is.
var ErrOrderChatPaused = errors.New("Messages are paused while a mediator looks at the problem.")

// ChatPaused reports whether the buyer and seller can't message each other: a
// mediator has their case. While the buyer adds evidence, the seller answers,
// or an agreed return is on its way, they still can: that is when they need to
// talk. The caller must not hold s.Mu.
func (s *OrderService) ChatPaused(orderID uuid.UUID, state db.EscrowState) bool {
	if state != db.EscrowStateDisputed {
		return false
	}
	return s.caseWithMediator == nil || s.caseWithMediator(orderID)
}

func (s *OrderService) AddOrderMessage(ctx context.Context, orderIDKey string, userID uuid.UUID, in SendOrderMessageInput) (*db.OrderChatMessage, error) {
	cleanID := strings.TrimSpace(orderIDKey)
	if cleanID == "" {
		return nil, errors.New("orderId is required")
	}
	attachmentKey, attachmentCaption, err := checkChatAttachment(in, userID)
	if err != nil {
		return nil, err
	}
	if strings.TrimSpace(in.Text) == "" && attachmentKey == "" {
		return nil, errors.New("message text or attachmentKey is required")
	}
	if err := s.checkOrderChatAccess(ctx, cleanID, userID); err != nil {
		return nil, err
	}

	// Once a mediator has the case, the two sides write to the mediator, not
	// to each other.
	if parsedUUID, err := uuid.Parse(cleanID); err == nil {
		s.Mu.RLock()
		var state db.EscrowState
		if ord, exists := s.OrdersByID[parsedUUID]; exists {
			state = ord.EscrowState
		}
		s.Mu.RUnlock()
		if s.ChatPaused(parsedUUID, state) {
			return nil, ErrOrderChatPaused
		}
	}

	maskedText, sanitized, reason := SanitizeTradeChatMessage(in.Text)

	// SEC-06 Hardening: Authenticated users have their sender identity and role derived
	// directly from their verified session, completely preventing counterparty or admin impersonation.
	senderRole := "buyer"
	senderName := "Buyer"

	if userID != uuid.Nil {
		if u, err := s.authService.GetUserByID(ctx, userID); err == nil && u != nil {
			senderName = firstName(u.Name)
			// The sender's part in this trade, not their account type: a
			// seller account buying something is the buyer here.
			senderRole = s.chatRoleOf(cleanID, userID, u.Role)
		}
	} else {
		// Unauthenticated fallback (test only): restrict strictly to buyer/seller, never allow admin spoofing
		reqRole := strings.ToLower(strings.TrimSpace(in.SenderRole))
		if reqRole == "seller" {
			senderRole = "seller"
			senderName = "Seller (Preview)"
		} else {
			senderRole = "buyer"
			senderName = "Buyer (Preview)"
		}
		if strings.TrimSpace(in.SenderName) != "" && !strings.Contains(strings.ToLower(in.SenderName), "admin") {
			senderName = strings.TrimSpace(in.SenderName)
		}
	}

	s.Mu.Lock()
	defer s.Mu.Unlock()

	s.orderMessagesLocked(cleanID)

	now := time.Now()
	var senderIDStr string
	if userID != uuid.Nil {
		senderIDStr = userID.String()
	}

	msg := &db.OrderChatMessage{
		ID:                uuid.New(),
		OrderID:           cleanID,
		SenderID:          senderIDStr,
		SenderRole:        senderRole,
		SenderName:        senderName,
		Text:              maskedText,
		AttachmentKey:     attachmentKey,
		AttachmentCaption: attachmentCaption,
		Sanitized:         sanitized,
		SanitizedReason:   reason,
		IsMilestone:       false,
		Timestamp:         now.Format("03:04 PM"),
		CreatedAt:         now,
	}

	s.MessagesByOrder[cleanID] = append(s.MessagesByOrder[cleanID], msg)
	s.notifyCounterpartLocked(cleanID, userID, msg)
	msgCopy := *msg
	return &msgCopy, nil
}

// notifyCounterpartLocked tells the other side of the trade about a new chat
// message. Callers hold s.Mu.
func (s *OrderService) notifyCounterpartLocked(orderIDKey string, senderID uuid.UUID, msg *db.OrderChatMessage) {
	id, err := uuid.Parse(orderIDKey)
	if err != nil || senderID == uuid.Nil {
		return
	}
	order, ok := s.OrdersByID[id]
	if !ok || order.Listing == nil {
		return
	}
	var recipient uuid.UUID
	switch senderID {
	case order.BuyerID:
		recipient = order.Listing.SellerID
	case order.Listing.SellerID:
		recipient = order.BuyerID
	default:
		return
	}
	text := strings.TrimSpace(msg.Text)
	if text == "" && (msg.AttachmentKey != "" || msg.AttachmentURL != "") {
		text = "Sent a photo."
	}
	ev := orderEvent(EventOrderMessage, order)
	ev.UserID, ev.SenderName, ev.Text = recipient, msg.SenderName, text
	s.events.emit(ev)
}
