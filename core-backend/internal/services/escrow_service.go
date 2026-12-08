package services

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"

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
		case db.EscrowTxRelease, db.EscrowTxRefund:
			currentBalance -= entry.Amount
		}
	}

	var newBalance float64
	switch txType {
	case db.EscrowTxDeposit:
		newBalance = currentBalance + amount
	case db.EscrowTxPlatformFee, db.EscrowTxGatewayFee, db.EscrowTxRelease, db.EscrowTxRefund:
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
	storedOrder.UpdatedAt = time.Now()
	orderCopy := *storedOrder
	s.orderService.Mu.Unlock()
	s.events.emit(orderEvent(EventOrderFunded, &orderCopy))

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

	s.orderService.Mu.Lock()
	storedOrder, exists := s.orderService.OrdersByID[orderID]
	if !exists || storedOrder.DeletedAt != nil {
		s.orderService.Mu.Unlock()
		return nil, errors.New("order not found")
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
	storedOrder.UpdatedAt = now
	orderCopy := *storedOrder
	s.orderService.Mu.Unlock()
	s.events.emit(orderEvent(EventOrderShipped, &orderCopy))

	return &orderCopy, nil
}

// ShipmentProof is what the seller records when shipping: photos of the
// packed device and the last 4 digits of its IMEI or serial.
type ShipmentProof struct {
	PackingPhotoKeys []string
	IMEILast4        string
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
	order.SellerPayoutAmount = order.ItemPrice
	var sellerID uuid.UUID
	if order.Listing != nil {
		sellerID = order.Listing.SellerID
	} else if listing, ok := s.orderService.listingService.lookup(order.ListingID); ok {
		sellerID = listing.SellerID
	}
	amount, currency := order.ItemPrice, order.Currency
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

	now := time.Now()
	s.orderService.Mu.Lock()
	order.CompletedAt = &now
	order.UpdatedAt = now
	s.orderService.listingService.markSold(order.ListingID, now)
	released := orderEvent(EventOrderReleased, order)
	orderCopy := *order
	s.orderService.Mu.Unlock()
	s.events.emit(released)

	return &orderCopy, nil
}

// RefundBuyer refunds the item price (the escrow fee is kept).
func (s *EscrowService) RefundBuyer(ctx context.Context, orderID uuid.UUID, notes string) (*db.Order, error) {
	return s.RefundBuyerWithFee(ctx, orderID, false, notes)
}

// RefundBuyerWithFee ends escrow in the buyer's favour. The buyer is owed the
// item price, or everything they paid when includeFee is set (for example a
// seller who never shipped). The payment sweep sends it back through Paystack.
// The state is claimed before the ledger is written, so two refunds at once
// can't both go through.
func (s *EscrowService) RefundBuyerWithFee(ctx context.Context, orderID uuid.UUID, includeFee bool, notes string) (*db.Order, error) {
	s.orderService.Mu.Lock()
	order, exists := s.orderService.OrdersByID[orderID]
	if !exists {
		s.orderService.Mu.Unlock()
		return nil, errors.New("order not found")
	}
	if err := db.ValidateStateTransition(order.EscrowState, db.EscrowStateRefunded); err != nil {
		s.orderService.Mu.Unlock()
		return nil, err
	}
	previousState := order.EscrowState
	refund := order.ItemPrice
	if includeFee {
		refund = order.TotalAmount
	}
	order.EscrowState = db.EscrowStateRefunded
	order.BuyerRefundAmount = db.RoundToKobo(refund)
	order.RefundIncludesFee = includeFee
	itemPrice, currency, buyerID := order.ItemPrice, order.Currency, order.BuyerID
	s.orderService.Mu.Unlock()

	feeNote := "platform fee non-refundable"
	if includeFee {
		feeNote = "escrow fee refunded too"
	}
	refRef := fmt.Sprintf("REF-%s-%s", orderID.String()[:8], uuid.New().String()[:8])
	// The ledger tracks escrow: the item price leaves it. A refunded fee comes
	// out of Scrowpoint's fee income, not escrow.
	_, err := s.AppendLedgerEntry(ctx, orderID, db.EscrowTxRefund, itemPrice, currency, nil, &buyerID, refRef,
		fmt.Sprintf("Refund to buyer. Amount: %.2f %s (%s). %s", refund, currency, feeNote, notes))
	if err != nil {
		s.orderService.Mu.Lock()
		order.EscrowState = previousState
		order.BuyerRefundAmount = 0
		order.RefundIncludesFee = false
		s.orderService.Mu.Unlock()
		return nil, err
	}

	now := time.Now()
	s.orderService.Mu.Lock()
	order.UpdatedAt = now
	refunded := orderEvent(EventOrderRefunded, order)
	orderCopy := *order
	s.orderService.Mu.Unlock()
	s.events.emit(refunded)
	return &orderCopy, nil
}

// SplitFunds ends a dispute with half the item price to each side: the buyer
// is refunded half (plus everything else they paid when includeFee is set)
// and the seller is paid the rest. The order ends released_manual.
func (s *EscrowService) SplitFunds(ctx context.Context, orderID uuid.UUID, includeFee bool, notes string) (*db.Order, error) {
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
	buyerHalf := db.RoundToKobo(order.ItemPrice / 2)
	sellerHalf := db.RoundToKobo(order.ItemPrice - buyerHalf)
	refund := buyerHalf
	if includeFee {
		refund = db.RoundToKobo(buyerHalf + order.TotalAmount - order.ItemPrice)
	}
	order.EscrowState = db.EscrowStateReleasedManual
	order.BuyerRefundAmount = refund
	order.RefundIncludesFee = includeFee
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
		order.BuyerRefundAmount, order.SellerPayoutAmount, order.RefundIncludesFee = 0, 0, false
		s.orderService.Mu.Unlock()
		return nil, err
	}
	short := orderID.String()[:8]
	if _, err := s.AppendLedgerEntry(ctx, orderID, db.EscrowTxSplit, buyerHalf, currency, nil, &buyerID,
		fmt.Sprintf("SPLIT-BUYER-%s-%s", short, uuid.New().String()[:8]), "Mediation split: half refunded to buyer. "+notes); err != nil {
		return undo(err)
	}
	if _, err := s.AppendLedgerEntry(ctx, orderID, db.EscrowTxSplit, sellerHalf, currency, nil, &sellerID,
		fmt.Sprintf("SPLIT-SELLER-%s-%s", short, uuid.New().String()[:8]), "Mediation split: half paid to seller. "+notes); err != nil {
		return undo(err)
	}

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
	if _, err := s.orderService.GetOrderByID(ctx, orderID, requestorID); err != nil {
		return nil, err
	}

	s.mu.RLock()
	defer s.mu.RUnlock()

	entries := s.ledger[orderID]
	var copyEntries []db.EscrowTransaction
	for _, e := range entries {
		copyEntries = append(copyEntries, e)
	}
	return copyEntries, nil
}

// MarkReceived is the buyer saying the item has arrived; see OrderService.MarkReceived.
func (s *EscrowService) MarkReceived(ctx context.Context, orderID, buyerID uuid.UUID) (*db.Order, error) {
	return s.orderService.MarkReceived(ctx, orderID, buyerID)
}
