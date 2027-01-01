package services

import (
	"context"
	"errors"
	"fmt"
	"log"
	"strings"
	"sync"
	"time"
	"unicode"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

type EscrowStatusDTO struct {
	OrderID             uuid.UUID      `json:"orderId"`
	EscrowState         db.EscrowState `json:"escrowState"`
	TotalHeld           float64        `json:"totalHeld"`
	ItemPrice           float64        `json:"itemPrice"`
	PlatformFee         float64        `json:"platformFee"`
	Currency            string         `json:"currency"`
	BuyerID             uuid.UUID      `json:"buyerId"`
	SellerID            uuid.UUID      `json:"sellerId"`
	InspectionExpiresAt *time.Time     `json:"inspectionExpiresAt,omitempty"`
	LedgerEntriesCount  int            `json:"ledgerEntriesCount"`
	LastStateChange     time.Time      `json:"lastStateChange"`
}

type EscrowService struct {
	mu           sync.RWMutex
	ledger       map[uuid.UUID][]db.EscrowTransaction
	orderService *OrderService
	authService  *AuthService
	events       *Events
}

// SetEvents makes the service report escrow events (for customer emails).
func (s *EscrowService) SetEvents(events *Events) { s.events = events }

// InspectionWindow is how long the buyer has to check the item once it has
// arrived. When it ends with no problem reported, the seller is paid.
const InspectionWindow = 48 * time.Hour

func NewEscrowService(orderService *OrderService, authService *AuthService) *EscrowService {
	s := &EscrowService{
		ledger:       make(map[uuid.UUID][]db.EscrowTransaction),
		orderService: orderService,
		authService:  authService,
	}
	if orderService != nil {
		orderService.escrow = s
	}
	return s
}

func (s *EscrowService) AppendLedgerEntry(
	ctx context.Context,
	orderID uuid.UUID,
	txType db.EscrowTxType,
	amount float64,
	currency string,
	fromUser *uuid.UUID,
	toUser *uuid.UUID,
	reference string,
	notes string,
) (*db.EscrowTransaction, error) {
	s.mu.Lock()
	defer s.mu.Unlock()

	if amount < 0 {
		return nil, errors.New("ledger amount cannot be negative")
	}

	currentEntries := s.ledger[orderID]
	var currentBalance float64 = 0.0

	for _, entry := range currentEntries {
		switch entry.TransactionType {
		case db.EscrowTxDeposit:
			currentBalance += entry.Amount
		case db.EscrowTxPlatformFee, db.EscrowTxGatewayFee:
			currentBalance -= entry.Amount
		case db.EscrowTxRelease, db.EscrowTxRefund, db.EscrowTxCourierFee:
			currentBalance -= entry.Amount
		}
	}

	var newBalance float64
	switch txType {
	case db.EscrowTxDeposit:
		newBalance = currentBalance + amount
	case db.EscrowTxPlatformFee, db.EscrowTxGatewayFee, db.EscrowTxRelease, db.EscrowTxRefund, db.EscrowTxCourierFee:
		if amount > currentBalance {
			return nil, fmt.Errorf("insufficient escrow balance for debit: current %.2f, attempted %.2f", currentBalance, amount)
		}
		newBalance = currentBalance - amount
	default:
		newBalance = currentBalance
	}

	entry := db.EscrowTransaction{
		ID:              uuid.New(),
		OrderID:         orderID,
		Amount:          amount,
		Currency:        currency,
		TransactionType: txType,
		FromUserID:      fromUser,
		ToUserID:        toUser,
		BalanceAfter:    newBalance,
		Reference:       reference,
		Notes:           notes,
		CreatedAt:       time.Now(),
	}

	s.ledger[orderID] = append(s.ledger[orderID], entry)
	return &entry, nil
}

func (s *EscrowService) FundEscrow(
	ctx context.Context,
	orderID uuid.UUID,
	buyerID uuid.UUID,
	paymentMethod db.PaymentMethod,
	gatewayRef string,
) (*db.Order, error) {
	order, err := s.orderService.GetOrderByID(ctx, orderID, buyerID)
	if err != nil {
		return nil, err
	}

	if order.BuyerID != buyerID {
		return nil, errors.New("forbidden: only the buyer may fund this order")
	}

	if order.EscrowState != db.EscrowStateCreated && order.EscrowState != db.EscrowStatePendingPayment {
		return nil, fmt.Errorf("order cannot be funded from current state: %s", order.EscrowState)
	}

	if err := db.ValidateStateTransition(order.EscrowState, db.EscrowStateFundsHeld); err != nil {
		return nil, err
	}

	depositRef := fmt.Sprintf("DEP-%s-%s", orderID.String()[:8], uuid.New().String()[:8])
	if gatewayRef != "" {
		depositRef = gatewayRef
	}

	_, err = s.AppendLedgerEntry(
		ctx,
		order.ID,
		db.EscrowTxDeposit,
		order.TotalAmount,
		order.Currency,
		&buyerID,
		nil,
		depositRef,
		fmt.Sprintf("Escrow funded by buyer via %s. Total: %.2f %s", paymentMethod, order.TotalAmount, order.Currency),
	)
	if err != nil {
		return nil, err
	}

	if order.PlatformFee > 0 {
		feeRef := fmt.Sprintf("FEE-%s-%s", orderID.String()[:8], uuid.New().String()[:8])
		_, err = s.AppendLedgerEntry(
			ctx,
			order.ID,
			db.EscrowTxPlatformFee,
			order.PlatformFee,
			order.Currency,
			nil,
			nil,
			feeRef,
			fmt.Sprintf("Platform escrow fee collected: %.2f %s", order.PlatformFee, order.Currency),
		)
		if err != nil {
			return nil, err
		}
	}

	if order.GatewayFee > 0 {
		processingRef := fmt.Sprintf("PSF-%s-%s", orderID.String()[:8], uuid.New().String()[:8])
		_, err = s.AppendLedgerEntry(
			ctx,
			order.ID,
			db.EscrowTxGatewayFee,
			order.GatewayFee,
			order.Currency,
			nil,
			nil,
			processingRef,
			fmt.Sprintf("Payment processing fee (Paystack): %.2f %s", order.GatewayFee, order.Currency),
		)
		if err != nil {
			return nil, err
		}
	}

	s.orderService.Mu.Lock()
	storedOrder, exists := s.orderService.OrdersByID[orderID]
	if !exists || storedOrder.DeletedAt != nil {
		s.orderService.Mu.Unlock()
		return nil, errors.New("order not found")
	}
	if storedOrder.EscrowState != db.EscrowStateCreated && storedOrder.EscrowState != db.EscrowStatePendingPayment {
		s.orderService.Mu.Unlock()
		return nil, fmt.Errorf("order cannot be funded from current state: %s", storedOrder.EscrowState)
	}
	storedOrder.EscrowState = db.EscrowStateFundsHeld
	paidAt := time.Now()
	shipBy := paidAt.Add(ShipByWindow)
	storedOrder.PaidAt = &paidAt
	storedOrder.ShipBy = &shipBy
	storedOrder.UpdatedAt = paidAt
	orderCopy := *storedOrder
	s.orderService.Mu.Unlock()
	funded := orderEvent(EventOrderFunded, &orderCopy)
	if orderNeedsShipTo(&orderCopy) {
		// Paid now, so the seller may see where to send it.
		funded.ShipTo = s.orderService.shipToCopy(orderID)
	}
	s.events.emit(funded)

	return &orderCopy, nil
}

func (s *EscrowService) TransitionToInTransit(
	ctx context.Context,
	orderID uuid.UUID,
	sellerID uuid.UUID,
	trackingNumber string,
	carrier string,
	proof ShipmentProof,
) (*db.Order, error) {
	order, err := s.orderService.GetOrderByID(ctx, orderID, sellerID)
	if err != nil {
		return nil, err
	}

	// Only the listing's seller may ship: an order whose listing can't be found
	// has no seller to check against, so it can't be shipped either.
	if order.Listing == nil || order.Listing.SellerID != sellerID {
		return nil, errors.New("forbidden: only seller can initiate shipment")
	}
	if order.EscrowState == db.EscrowStateCancelPending {
		return nil, ErrShipDuringCancel
	}

	// Proof of what went in the box: a photo of the packed device, and the
	// last 4 digits of its IMEI or serial, which must match the listing.
	photos, err := checkProofPhotos(proof.PackingPhotoKeys, sellerID, MinProofPhotos, "the device packed, showing its IMEI label or *#06# screen")
	if err != nil {
		return nil, &ShipmentProofError{err.Error()}
	}
	last4 := strings.ToUpper(strings.TrimSpace(proof.IMEILast4))
	if want := order.Listing.IMEILast4; want != "" && last4 != strings.ToUpper(want) {
		if len(last4) != 4 {
			return nil, &ShipmentProofError{"enter the last 4 digits of the IMEI or serial of the device you're sending"}
		}
		return nil, &ShipmentProofError{fmt.Sprintf("the last 4 digits (%s) don't match the IMEI or serial on your listing, which ends %s; check you're packing the right device", last4, want)}
	}

	// What else is needed depends on how it's being delivered.
	var park *db.ParkDelivery
	switch order.FulfillmentMethod {
	case db.FulfillmentPark:
		park, err = proof.Park.clean()
		if err != nil {
			return nil, &ShipmentProofError{err.Error()}
		}
		if carrier == "" {
			carrier = "Park delivery"
		}
	case db.FulfillmentLocalHandoff:
		if carrier == "" {
			carrier = "Handed over in person"
		}
	default:
		// A courier Scrowpoint booked: its name and tracking number are
		// already known.
		if c := order.Courier; c != nil && c.BookingStatus == db.CourierBookingBooked {
			if carrier == "" {
				carrier = c.CourierName
			}
			if trackingNumber == "" {
				trackingNumber = c.TrackingNo
			}
		}
		if carrier == "" {
			return nil, &ShipmentProofError{"carrier is required"}
		}
		if trackingNumber == "" {
			return nil, &ShipmentProofError{"trackingNumber is required"}
		}
	}

	s.orderService.Mu.Lock()
	storedOrder, exists := s.orderService.OrdersByID[orderID]
	if !exists || storedOrder.DeletedAt != nil {
		s.orderService.Mu.Unlock()
		return nil, errors.New("order not found")
	}
	// A ship-deadline cancel is under way: nothing is sent now. A seller
	// who sent it before the cancel objects with dated proof instead.
	if storedOrder.EscrowState == db.EscrowStateCancelPending {
		s.orderService.Mu.Unlock()
		return nil, ErrShipDuringCancel
	}
	if err := db.ValidateStateTransition(storedOrder.EscrowState, db.EscrowStateInTransit); err != nil {
		s.orderService.Mu.Unlock()
		return nil, err
	}
	storedOrder.EscrowState = db.EscrowStateInTransit
	storedOrder.TrackingNumber = trackingNumber
	storedOrder.TrackingCarrier = carrier
	now := time.Now()
	storedOrder.ShippedAt = &now
	storedOrder.PackingPhotoKeys = photos
	storedOrder.ShippedIMEILast4 = last4
	storedOrder.Park = park
	storedOrder.UpdatedAt = now
	orderCopy := *storedOrder
	s.orderService.Mu.Unlock()
	s.events.emit(orderEvent(EventOrderShipped, &orderCopy))

	return &orderCopy, nil
}

// ShipmentProof is what the seller records when shipping: photos of the
// packed device and the last 4 digits of its IMEI or serial, and for park
// delivery the parks and the driver.
type ShipmentProof struct {
	PackingPhotoKeys []string
	IMEILast4        string
	Park             *ParkDetails
}

// ParkDetails is the seller's park delivery details as sent.
type ParkDetails struct {
	DepartPark  string `json:"departPark"`
	ArrivalPark string `json:"arrivalPark"`
	DriverName  string `json:"driverName"`
	DriverPhone string `json:"driverPhone"`
}

// clean checks park details and returns them tidied, with the driver's phone
// written as 0XXXXXXXXXX.
func (p *ParkDetails) clean() (*db.ParkDelivery, error) {
	if p == nil {
		return nil, errors.New("add the departure park, arrival park, and the driver's name and phone number")
	}
	field := func(v, what string) (string, error) {
		v = strings.Join(strings.Fields(v), " ")
		if v == "" {
			return "", fmt.Errorf("add the %s", what)
		}
		if len([]rune(v)) > 80 {
			return "", fmt.Errorf("the %s is too long", what)
		}
		for _, c := range v {
			if !unicode.IsPrint(c) {
				return "", fmt.Errorf("the %s contains characters we can't use", what)
			}
		}
		return v, nil
	}
	out := &db.ParkDelivery{}
	var err error
	if out.DepartPark, err = field(p.DepartPark, "departure park"); err != nil {
		return nil, err
	}
	if out.ArrivalPark, err = field(p.ArrivalPark, "arrival park"); err != nil {
		return nil, err
	}
	if out.DriverName, err = field(p.DriverName, "driver's name"); err != nil {
		return nil, err
	}
	phone, ok := NigerianMobile(p.DriverPhone)
	if !ok {
		return nil, errors.New("enter the driver's phone number, like 08031234567")
	}
	out.DriverPhone = phone
	return out, nil
}

// NigerianMobile writes a Nigerian mobile number as 0XXXXXXXXXX, accepting
// +234 and 234 forms, spaces and dashes. ok is false for anything else.
func NigerianMobile(v string) (string, bool) {
	var digits []rune
	for i, c := range strings.TrimSpace(v) {
		switch {
		case c >= '0' && c <= '9':
			digits = append(digits, c)
		case c == '+' && i == 0, c == ' ', c == '-', c == '(', c == ')':
		default:
			return "", false
		}
	}
	n := string(digits)
	if strings.HasPrefix(n, "234") && len(n) == 13 {
		n = "0" + n[3:]
	}
	if len(n) != 11 || n[0] != '0' || !strings.ContainsRune("789", rune(n[1])) {
		return "", false
	}
	return n, true
}

// ShipmentProofError is a problem with the seller's shipping proof; the
// message is safe to show them.
type ShipmentProofError struct{ msg string }

func (e *ShipmentProofError) Error() string { return e.msg }

func (s *EscrowService) StartInspectionPeriod(ctx context.Context, orderID uuid.UUID) (*db.Order, error) {
	s.orderService.Mu.Lock()
	defer s.orderService.Mu.Unlock()

	order, exists := s.orderService.OrdersByID[orderID]
	if !exists {
		return nil, errors.New("order not found")
	}

	if err := db.ValidateStateTransition(order.EscrowState, db.EscrowStateInspectionPeriod); err != nil {
		return nil, err
	}

	now := time.Now()
	expiresAt := now.Add(InspectionWindow)

	order.EscrowState = db.EscrowStateInspectionPeriod
	order.DeliveredAt = &now
	order.InspectionExpiresAt = &expiresAt
	order.UpdatedAt = now
	s.events.emit(orderEvent(EventOrderDelivered, order))

	return order, nil
}

// BuyerRelease is the buyer saying the item is fine during the inspection
// window: the seller is paid now instead of when the window ends.
func (s *EscrowService) BuyerRelease(ctx context.Context, orderID, buyerID uuid.UUID) (*db.Order, error) {
	s.orderService.Mu.RLock()
	order, exists := s.orderService.OrdersByID[orderID]
	var owner uuid.UUID
	var state db.EscrowState
	if exists && order.DeletedAt == nil {
		owner, state = order.BuyerID, order.EscrowState
	}
	s.orderService.Mu.RUnlock()
	if !exists || owner == uuid.Nil {
		return nil, errors.New("order not found")
	}
	if owner != buyerID {
		return nil, errors.New("forbidden: only the buyer can release payment")
	}
	if state != db.EscrowStateInspectionPeriod {
		return nil, fmt.Errorf("cannot release payment: order is in '%s' state (must be 'inspection_period')", state)
	}
	return s.ReleaseFundsToSeller(ctx, orderID, false, "Buyer confirmed the item and released payment.")
}

// ReleaseFundsToSeller pays the seller: it writes the REL ledger entry, marks
// the order completed (or released_manual for an admin) and the listing sold.
// The state is claimed before the ledger is written, so a buyer tapping
// release while the auto-release worker runs can't pay the seller twice.
func (s *EscrowService) ReleaseFundsToSeller(
	ctx context.Context,
	orderID uuid.UUID,
	adminTriggered bool,
	notes string,
) (*db.Order, error) {
	return s.releaseFunds(ctx, orderID, adminTriggered, false, notes)
}

// AutoReleaseFundsToSeller is the release the worker makes when the buyer's
// inspection time ran out. It is the same release, and its event says it was
// automatic so the notices can say why.
func (s *EscrowService) AutoReleaseFundsToSeller(ctx context.Context, orderID uuid.UUID, notes string) (*db.Order, error) {
	return s.releaseFunds(ctx, orderID, false, true, notes)
}

func (s *EscrowService) releaseFunds(
	ctx context.Context,
	orderID uuid.UUID,
	adminTriggered bool,
	automatic bool,
	notes string,
) (*db.Order, error) {
	targetState := db.EscrowStateCompleted
	if adminTriggered {
		targetState = db.EscrowStateReleasedManual
	}

	s.orderService.Mu.Lock()
	order, exists := s.orderService.OrdersByID[orderID]
	if !exists {
		s.orderService.Mu.Unlock()
		return nil, errors.New("order not found")
	}
	if err := db.ValidateStateTransition(order.EscrowState, targetState); err != nil {
		s.orderService.Mu.Unlock()
		return nil, err
	}
	previousState := order.EscrowState
	order.EscrowState = targetState
	// Claimed with the state, so the payout sweep pays it exactly once.
	order.SellerPayoutAmount = order.SellerAmount()
	var sellerID uuid.UUID
	if order.Listing != nil {
		sellerID = order.Listing.SellerID
	} else if listing, ok := s.orderService.listingService.lookup(order.ListingID); ok {
		sellerID = listing.SellerID
	}
	amount, currency := order.SellerAmount(), order.Currency
	courierFee := courierFeeKept(order)
	s.orderService.Mu.Unlock()

	relRef := fmt.Sprintf("REL-%s-%s", orderID.String()[:8], uuid.New().String()[:8])
	_, err := s.AppendLedgerEntry(
		ctx,
		orderID,
		db.EscrowTxRelease,
		amount,
		currency,
		nil,
		&sellerID,
		relRef,
		fmt.Sprintf("Escrow released to seller payout wallet. Amount: %.2f %s. %s", amount, currency, notes),
	)
	if err != nil {
		s.orderService.Mu.Lock()
		order.EscrowState = previousState
		order.SellerPayoutAmount = 0
		s.orderService.Mu.Unlock()
		return nil, err
	}
	s.recordCourierFee(ctx, orderID, courierFee, currency)

	now := time.Now()
	s.orderService.Mu.Lock()
	order.CompletedAt = &now
	order.UpdatedAt = now
	s.orderService.listingService.markSold(order.ListingID, now)
	released := orderEvent(EventOrderReleased, order)
	released.Automatic = automatic
	orderCopy := *order
	s.orderService.Mu.Unlock()
	s.events.emit(released)

	return &orderCopy, nil
}

// RefundBuyer refunds the item price and any delivery fee paid at checkout
// (the escrow fee is kept).
func (s *EscrowService) RefundBuyer(ctx context.Context, orderID uuid.UUID, notes string) (*db.Order, error) {
	return s.RefundBuyerWithFee(ctx, orderID, false, notes)
}

// RefundBuyerWithFee ends escrow in the buyer's favour. The buyer is owed the
// item price and delivery fee, or everything they paid when includeFee is set (for example a
// seller who never shipped). The payment sweep sends it back through Paystack.
// The state is claimed before the ledger is written, so two refunds at once
// can't both go through. The listing comes off sale for the seller to check
// and relist (a seller's own cancel settles its listing itself).
func (s *EscrowService) RefundBuyerWithFee(ctx context.Context, orderID uuid.UUID, includeFee bool, notes string) (*db.Order, error) {
	order, err := s.refundBuyer(ctx, orderID, includeFee, notes, nil)
	if err != nil {
		return nil, err
	}
	s.orderService.takeListingOffSaleAfterRefund(order)
	s.events.emit(orderEvent(EventOrderRefunded, order))
	return order, nil
}

// refundBuyer is RefundBuyerWithFee without the event. claim, when set, runs
// under the order lock before the state is claimed: it can refuse the refund
// (its error is returned and nothing changes) or record why on the order (a
// failed ledger write puts the order back as it was).
func (s *EscrowService) refundBuyer(ctx context.Context, orderID uuid.UUID, includeFee bool, notes string, claim func(*db.Order) error) (*db.Order, error) {
	s.orderService.Mu.Lock()
	order, exists := s.orderService.OrdersByID[orderID]
	if !exists {
		s.orderService.Mu.Unlock()
		return nil, errors.New("order not found")
	}
	before := *order
	if claim != nil {
		if err := claim(order); err != nil {
			undoRefundClaim(order, before)
			s.orderService.Mu.Unlock()
			return nil, err
		}
	}
	if err := db.ValidateStateTransition(order.EscrowState, db.EscrowStateRefunded); err != nil {
		undoRefundClaim(order, before)
		s.orderService.Mu.Unlock()
		return nil, err
	}
	refund := order.EscrowHeld()
	if includeFee {
		refund = order.TotalAmount
	}
	order.EscrowState = db.EscrowStateRefunded
	order.BuyerRefundAmount = db.RoundToKobo(refund)
	order.RefundIncludesFee = includeFee
	itemPrice, currency, buyerID := order.EscrowHeld(), order.Currency, order.BuyerID
	s.orderService.Mu.Unlock()

	feeNote := "platform fee non-refundable"
	if includeFee {
		feeNote = "escrow fee refunded too"
	}
	refRef := fmt.Sprintf("REF-%s-%s", orderID.String()[:8], uuid.New().String()[:8])
	// The ledger tracks escrow: the item price and delivery fee leave it. A refunded fee comes
	// out of Scrowpoint's fee income, not escrow.
	_, err := s.AppendLedgerEntry(ctx, orderID, db.EscrowTxRefund, itemPrice, currency, nil, &buyerID, refRef,
		fmt.Sprintf("Refund to buyer. Amount: %.2f %s (%s). %s", refund, currency, feeNote, notes))
	if err != nil {
		s.orderService.Mu.Lock()
		undoRefundClaim(order, before)
		s.orderService.Mu.Unlock()
		return nil, err
	}

	now := time.Now()
	s.orderService.Mu.Lock()
	order.UpdatedAt = now
	orderCopy := *order
	s.orderService.Mu.Unlock()
	return &orderCopy, nil
}

// undoRefundClaim puts back what refundBuyer and its claim set on an order.
// The caller holds the order lock.
func undoRefundClaim(order *db.Order, before db.Order) {
	order.EscrowState = before.EscrowState
	order.BuyerRefundAmount = before.BuyerRefundAmount
	order.RefundIncludesFee = before.RefundIncludesFee
	order.CancelledAt = before.CancelledAt
	order.CancelReason = before.CancelReason
	order.SellerCancelReason = before.SellerCancelReason
	order.SellerCancelNote = before.SellerCancelNote
}

// ErrPartialRefundAmount: a partial refund must be above zero and below the
// item price.
var ErrPartialRefundAmount = errors.New("the amount to refund must be above zero and less than the item price")

// RefundPart settles a dispute with part of the item price back (D5): the
// buyer keeps the device and gets buyerShare back; the seller gets the rest
// of the item price and any delivery fee. Our fees aren't refunded, because
// the trade went through. agreed is true when both sides accepted an offer,
// false for a mediator's ruling. The order ends released_manual.
func (s *EscrowService) RefundPart(ctx context.Context, orderID uuid.UUID, buyerShare float64, agreed bool, notes string) (*db.Order, error) {
	if buyerShare <= 0 {
		return nil, ErrPartialRefundAmount
	}
	return s.splitFunds(ctx, orderID, buyerShare, false, agreed, notes)
}

// splitFunds pays buyerShare of the item price back to the buyer and the
// rest, with any delivery fee, to the seller.
func (s *EscrowService) splitFunds(ctx context.Context, orderID uuid.UUID, buyerShare float64, includeFee, agreed bool, notes string) (*db.Order, error) {
	s.orderService.Mu.Lock()
	order, exists := s.orderService.OrdersByID[orderID]
	if !exists {
		s.orderService.Mu.Unlock()
		return nil, errors.New("order not found")
	}
	if err := db.ValidateStateTransition(order.EscrowState, db.EscrowStateReleasedManual); err != nil {
		s.orderService.Mu.Unlock()
		return nil, err
	}
	previousState := order.EscrowState
	if buyerShare <= 0 || buyerShare >= order.ItemPrice {
		s.orderService.Mu.Unlock()
		return nil, ErrPartialRefundAmount
	}
	buyerHalf := db.RoundToKobo(buyerShare)
	// The seller gets the rest of the item price and the delivery fee,
	// unless Scrowpoint paid the courier for the label (then the fee is
	// Scrowpoint's).
	courierFee := courierFeeKept(order)
	sellerHalf := splitSellerShare(order, buyerHalf)
	refund := buyerHalf
	if includeFee {
		refund = db.RoundToKobo(buyerHalf + order.TotalAmount - order.EscrowHeld())
	}
	order.EscrowState = db.EscrowStateReleasedManual
	order.BuyerRefundAmount = refund
	order.RefundIncludesFee = includeFee
	order.RefundAgreed = agreed
	order.SellerPayoutAmount = sellerHalf
	currency, buyerID := order.Currency, order.BuyerID
	var sellerID uuid.UUID
	if order.Listing != nil {
		sellerID = order.Listing.SellerID
	} else if listing, ok := s.orderService.listingService.lookup(order.ListingID); ok {
		sellerID = listing.SellerID
	}
	s.orderService.Mu.Unlock()

	undo := func(err error) (*db.Order, error) {
		s.orderService.Mu.Lock()
		order.EscrowState = previousState
		order.BuyerRefundAmount, order.SellerPayoutAmount, order.RefundIncludesFee, order.RefundAgreed = 0, 0, false, false
		s.orderService.Mu.Unlock()
		return nil, err
	}
	short := orderID.String()[:8]
	buyerNote, sellerNote := "Mediation ruling: partial refund to buyer, who keeps the device. ", "Mediation ruling: rest of the price paid to seller (with any delivery fee). "
	if agreed {
		buyerNote, sellerNote = "Agreed partial refund: buyer keeps the device. ", "Agreed partial refund: rest of the price paid to seller (with any delivery fee). "
	}
	if _, err := s.AppendLedgerEntry(ctx, orderID, db.EscrowTxSplit, buyerHalf, currency, nil, &buyerID,
		fmt.Sprintf("SPLIT-BUYER-%s-%s", short, uuid.New().String()[:8]), buyerNote+notes); err != nil {
		return undo(err)
	}
	if _, err := s.AppendLedgerEntry(ctx, orderID, db.EscrowTxSplit, sellerHalf, currency, nil, &sellerID,
		fmt.Sprintf("SPLIT-SELLER-%s-%s", short, uuid.New().String()[:8]), sellerNote+notes); err != nil {
		return undo(err)
	}
	s.recordCourierFee(ctx, orderID, courierFee, currency)

	now := time.Now()
	s.orderService.Mu.Lock()
	order.CompletedAt = &now
	order.UpdatedAt = now
	s.orderService.listingService.markSold(order.ListingID, now)
	refunded := orderEvent(EventOrderRefunded, order)
	orderCopy := *order
	s.orderService.Mu.Unlock()
	s.events.emit(refunded)
	return &orderCopy, nil
}

func (s *EscrowService) GetEscrowStatus(ctx context.Context, orderID, requestorID uuid.UUID) (*EscrowStatusDTO, error) {
	order, err := s.orderService.GetOrderByID(ctx, orderID, requestorID)
	if err != nil {
		return nil, err
	}

	s.mu.RLock()
	entries := s.ledger[orderID]
	s.mu.RUnlock()

	var sellerID uuid.UUID
	if order.Listing != nil {
		sellerID = order.Listing.SellerID
	}

	return &EscrowStatusDTO{
		OrderID:             order.ID,
		EscrowState:         order.EscrowState,
		TotalHeld:           order.TotalAmount,
		ItemPrice:           order.ItemPrice,
		PlatformFee:         order.PlatformFee,
		Currency:            order.Currency,
		BuyerID:             order.BuyerID,
		SellerID:            sellerID,
		InspectionExpiresAt: order.InspectionExpiresAt,
		LedgerEntriesCount:  len(entries),
		LastStateChange:     order.UpdatedAt,
	}, nil
}

func (s *EscrowService) GetLedger(ctx context.Context, orderID, requestorID uuid.UUID) ([]db.EscrowTransaction, error) {
	order, err := s.orderService.GetOrderByID(ctx, orderID, requestorID)
	if err != nil {
		return nil, err
	}
	isBuyer := order.BuyerID == requestorID

	s.mu.RLock()
	defer s.mu.RUnlock()

	entries := s.ledger[orderID]
	var copyEntries []db.EscrowTransaction
	for _, e := range entries {
		// What the seller owes for the courier is between the seller and us.
		if isBuyer && e.TransactionType == db.EscrowTxCourierCostRecharge {
			continue
		}
		copyEntries = append(copyEntries, e)
	}
	return copyEntries, nil
}

// courierFeeKept is the delivery fee Scrowpoint keeps when the escrow ends
// in the seller's favour: all of it when Scrowpoint paid the courier for the
// label (D6), otherwise nothing. The caller holds the order lock.
func courierFeeKept(o *db.Order) float64 {
	if o.CourierLabelPaid() {
		return db.RoundToKobo(o.DeliveryFee)
	}
	return 0
}

// splitSellerShare is the seller's part when buyerShare of the item price
// goes back to the buyer (a split ruling or an agreed partial refund): the
// rest of what escrow holds, less a delivery fee Scrowpoint paid the courier
// with. The split pays this, and the seller's dashboard shows it.
func splitSellerShare(o *db.Order, buyerShare float64) float64 {
	return db.RoundToKobo(o.EscrowHeld() - db.RoundToKobo(buyerShare) - courierFeeKept(o))
}

// recordCourierFee writes the delivery fee leaving escrow to Scrowpoint, which
// paid the courier. The release is already recorded, so a failure here is
// logged for staff and doesn't undo it.
func (s *EscrowService) recordCourierFee(ctx context.Context, orderID uuid.UUID, amount float64, currency string) {
	if amount <= 0 {
		return
	}
	ref := fmt.Sprintf("CRF-%s-%s", orderID.String()[:8], uuid.New().String()[:8])
	if _, err := s.AppendLedgerEntry(ctx, orderID, db.EscrowTxCourierFee, amount, currency, nil, nil, ref,
		fmt.Sprintf("Delivery fee kept by Scrowpoint, which paid the courier for the label: %.2f %s", amount, currency)); err != nil {
		log.Print("[COURIER] Could not record the courier fee leaving escrow; the release itself is recorded")
	}
}

// MarkReceived is the buyer saying the item has arrived; see OrderService.MarkReceived.
func (s *EscrowService) MarkReceived(ctx context.Context, orderID, buyerID uuid.UUID) (*db.Order, error) {
	return s.orderService.MarkReceived(ctx, orderID, buyerID)
}
