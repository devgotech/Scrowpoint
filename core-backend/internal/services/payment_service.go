package services

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha512"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"net/url"
	"os"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

type PaystackInitResponse struct {
	AuthorizationURL string `json:"authorization_url"`
	AccessCode       string `json:"access_code"`
	Reference        string `json:"reference"`
}

type PaymentServiceConfig struct {
	PaystackAPIBaseURL string
	FrontendBaseURL    string
	HTTPClient         *http.Client
}

type paystackInitRequest struct {
	Email       string                 `json:"email"`
	Amount      int64                  `json:"amount"`
	Currency    string                 `json:"currency"`
	Reference   string                 `json:"reference"`
	CallbackURL string                 `json:"callback_url"`
	Metadata    map[string]interface{} `json:"metadata"`
}

type paystackInitEnvelope struct {
	Status  bool   `json:"status"`
	Message string `json:"message"`
	Data    struct {
		AuthorizationURL string `json:"authorization_url"`
		AccessCode       string `json:"access_code"`
		Reference        string `json:"reference"`
	} `json:"data"`
}

type NUBANResolutionInput struct {
	AccountNumber string `json:"accountNumber"`
	BankCode      string `json:"bankCode"`
	BankName      string `json:"bankName,omitempty"`
	// AccountType "business" also checks the name against the seller's
	// verified business.
	AccountType string `json:"accountType,omitempty"`
}

type NUBANResolutionResponse struct {
	AccountNumber string `json:"accountNumber"`
	BankCode      string `json:"bankCode"`
	BankName      string `json:"bankName"`
	AccountName   string `json:"accountName"`
	KYCNameMatch  bool   `json:"kycNameMatch"`
	// BusinessNameMatch: the name matches the seller's verified business.
	BusinessNameMatch bool      `json:"businessNameMatch"`
	Provider          string    `json:"provider"`
	VerifiedAt        time.Time `json:"verifiedAt"`
}

type PaystackWebhookPayload struct {
	Event string `json:"event"`
	Data  struct {
		Reference string  `json:"reference"`
		Amount    float64 `json:"amount"`
		// RequestedAmount is what we asked Paystack to charge; Amount is more
		// when the buyer was made to pay Paystack's fee on top.
		RequestedAmount float64 `json:"requested_amount"`
		Currency        string  `json:"currency"`
		Channel         string  `json:"channel"`
		Status          string  `json:"status"`
		Customer        struct {
			Email string `json:"email"`
		} `json:"customer"`
		Metadata map[string]interface{} `json:"metadata"`
	} `json:"data"`
}

type AddPaymentMethodInput struct {
	Type               db.PaymentMethodType `json:"type"`
	MaskedDetails      string               `json:"maskedDetails"`
	BankName           string               `json:"bankName,omitempty"`
	AccountNumberLast4 string               `json:"accountNumberLast4,omitempty"`
	IsDefault          bool                 `json:"isDefault"`
}

type EarningsSummaryDTO struct {
	AvailableBalance float64 `json:"availableBalance"`
	// PendingBalance is money on its way to the seller from escrow (see
	// SellerMoney.OnItsWay): not money in an undecided dispute or ruled back
	// to the buyer.
	PendingBalance float64 `json:"pendingBalance"`
	// InDisputeBalance is money held while a dispute is undecided, which may
	// or may not reach the seller.
	InDisputeBalance float64 `json:"inDisputeBalance"`
	TotalPaidOut     float64 `json:"totalPaidOut"`
	Currency         string  `json:"currency"`
	// PendingCourierCharges are courier costs (after at-fault refunds) still
	// to be taken from the seller's next payouts.
	PendingCourierCharges []SellerCourierCharge `json:"pendingCourierCharges"`
}

type PayoutRequestInput struct {
	Amount          float64   `json:"amount"`
	PaymentMethodID uuid.UUID `json:"paymentMethodId"`
	// TwoFactorCode is required when the seller has two-factor sign-in on.
	TwoFactorCode string `json:"twoFactorCode,omitempty"`
}

type PaymentService struct {
	mu              sync.RWMutex
	webhookMu       sync.Mutex
	paystackSecret  string
	paystackAPIURL  string
	frontendBaseURL string
	httpClient      *http.Client
	payments        map[string]*db.Payment
	paymentMethods  map[uuid.UUID][]*db.SavedPaymentMethod
	payouts         map[uuid.UUID][]*db.Payout
	// refunds are Paystack refunds to buyers, by refund ID.
	refunds map[uuid.UUID]*db.Refund
	// recipientCodes are Paystack transfer recipients, by payout account ID.
	// Kept here, not on the account, so they never reach an API response.
	recipientCodes map[uuid.UUID]string
	escrowService  *EscrowService
	orderService   *OrderService
	authService    *AuthService
	events         *Events
	// checkpoint saves application state. Payouts and refunds are saved as
	// "sending" with their reference before Paystack is called, so a restart
	// or a second server can never send them again under a new reference.
	checkpoint func(context.Context) error
	// resolved caches Paystack account-name lookups briefly, so the name
	// preview and saving the account cost one lookup, not two.
	resolved resolveCache
	// businesses are sellers' CAC-verified businesses, by user.
	businesses map[uuid.UUID]*db.BusinessVerification
	// smileID checks businesses with CAC; nil or unconfigured means review.
	smileID *SmileIDClient
	// returnCosts are return delivery costs sellers owe buyers (D4), by ID.
	returnCosts map[uuid.UUID]*db.ReturnCost
	// courierRecharges are courier costs charged to sellers after at-fault
	// refunds (courier_recharge.go), by ID; one per order.
	courierRecharges map[uuid.UUID]*db.CourierRecharge
	// disputes is read to check return cost claims.
	disputes *DisputeService
	// couriers books the courier label once a payment is confirmed (D6).
	couriers *CourierService
	// payoutConfirms are emailed codes that confirm a held payout account,
	// by account ID (payout_account_hold.go; not saved).
	payoutConfirms map[uuid.UUID]*pendingPayoutConfirm
	// now is the clock for payout account holds; nil is time.Now (tests set it).
	now func() time.Time
}

// SetCouriers books courier labels for courier orders as their payment is
// confirmed, never before.
func (s *PaymentService) SetCouriers(c *CourierService) { s.couriers = c }

// SetEvents makes the service report payout events (for customer emails).
func (s *PaymentService) SetEvents(events *Events) { s.events = events }

// SetCheckpoint sets how state is saved before money is sent. Without one
// (tests), nothing is saved first.
func (s *PaymentService) SetCheckpoint(save func(context.Context) error) { s.checkpoint = save }

// saveBeforeSending saves the claim on a payout or refund. An error means it
// must not be sent: the database is unreachable, or another server now owns
// the data.
func (s *PaymentService) saveBeforeSending(ctx context.Context) error {
	if s.checkpoint == nil {
		return nil
	}
	return s.checkpoint(ctx)
}

func NewPaymentService(
	paystackSecret string,
	escrowService *EscrowService,
	orderService *OrderService,
	authService *AuthService,
	configs ...PaymentServiceConfig,
) *PaymentService {
	config := PaymentServiceConfig{}
	if len(configs) > 0 {
		config = configs[0]
	}
	if config.PaystackAPIBaseURL == "" {
		config.PaystackAPIBaseURL = "https://api.paystack.co"
	}
	if config.FrontendBaseURL == "" {
		config.FrontendBaseURL = "http://localhost:3000"
	}
	if config.HTTPClient == nil {
		config.HTTPClient = &http.Client{Timeout: 15 * time.Second}
	}
	return &PaymentService{
		paystackSecret:   paystackSecret,
		paystackAPIURL:   strings.TrimRight(config.PaystackAPIBaseURL, "/"),
		frontendBaseURL:  strings.TrimRight(config.FrontendBaseURL, "/"),
		httpClient:       config.HTTPClient,
		payments:         make(map[string]*db.Payment),
		paymentMethods:   make(map[uuid.UUID][]*db.SavedPaymentMethod),
		payouts:          make(map[uuid.UUID][]*db.Payout),
		refunds:          make(map[uuid.UUID]*db.Refund),
		recipientCodes:   make(map[uuid.UUID]string),
		businesses:       make(map[uuid.UUID]*db.BusinessVerification),
		returnCosts:      make(map[uuid.UUID]*db.ReturnCost),
		courierRecharges: make(map[uuid.UUID]*db.CourierRecharge),
		escrowService:    escrowService,
		orderService:     orderService,
		authService:      authService,
	}
}

func (s *PaymentService) InitializePaystackTransaction(ctx context.Context, orderID, buyerID uuid.UUID) (*PaystackInitResponse, error) {
	order, err := s.orderService.GetOrderByID(ctx, orderID, buyerID)
	if err != nil {
		return nil, err
	}

	if order.BuyerID != buyerID {
		return nil, errors.New("forbidden: buyer ID mismatch")
	}
	if order.EscrowState == db.EscrowStateCancelled {
		return nil, ErrOrderCancelled
	}
	if !orderUnpaid(*order) {
		return nil, ErrOrderAlreadyPaid
	}
	// Its discount or credit has been released for other orders.
	if OrderCheckoutExpired(*order, time.Now()) {
		return nil, ErrCheckoutExpired
	}
	// The seller's own courier can't send it without the buyer's address.
	if orderNeedsShipTo(order) && !s.orderService.hasShipTo(order.ID) {
		return nil, ErrShipToMissing
	}

	if s.paystackSecret == "" {
		return nil, errors.New("Paystack is not configured")
	}
	if !strings.EqualFold(order.Currency, "NGN") {
		return nil, fmt.Errorf("Paystack checkout does not support currency %s", order.Currency)
	}

	buyer, err := s.authService.GetUserByID(ctx, buyerID)
	if err != nil {
		return nil, fmt.Errorf("load checkout buyer: %w", err)
	}
	if strings.TrimSpace(buyer.Email) == "" {
		return nil, errors.New("buyer email is required for Paystack checkout")
	}

	reference := fmt.Sprintf("SP-%s", strings.ReplaceAll(uuid.NewString(), "-", ""))
	// Paystack sends the buyer back to the escrow room, which checks the
	// payment with Paystack (VerifyOrderPayment) and shows the next step.
	callbackURL := s.frontendBaseURL + "/escrow/" + url.PathEscape(order.ID.String()) + "?payment=complete"
	callback, err := url.Parse(callbackURL)
	if err != nil || (callback.Scheme != "https" && callback.Scheme != "http") || callback.Host == "" {
		return nil, errors.New("FRONTEND_BASE_URL must be an absolute HTTP(S) URL")
	}
	initRequest := paystackInitRequest{
		Email:       buyer.Email,
		Amount:      int64(math.Round(order.TotalAmount * 100)),
		Currency:    strings.ToUpper(order.Currency),
		Reference:   reference,
		CallbackURL: callbackURL,
		Metadata: map[string]interface{}{
			"order_id": order.ID.String(),
			"buyer_id": buyerID.String(),
		},
	}
	body, err := json.Marshal(initRequest)
	if err != nil {
		return nil, fmt.Errorf("encode Paystack initialization request: %w", err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, s.paystackAPIURL+"/transaction/initialize", bytes.NewReader(body))
	if err != nil {
		return nil, fmt.Errorf("create Paystack initialization request: %w", err)
	}
	req.Header.Set("Authorization", "Bearer "+s.paystackSecret)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")

	res, err := s.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("initialize Paystack transaction: %w", err)
	}
	defer res.Body.Close()
	responseBody, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return nil, fmt.Errorf("read Paystack initialization response: %w", err)
	}
	var envelope paystackInitEnvelope
	if err := json.Unmarshal(responseBody, &envelope); err != nil {
		return nil, fmt.Errorf("decode Paystack initialization response (HTTP %d): %w", res.StatusCode, err)
	}
	if res.StatusCode < http.StatusOK || res.StatusCode >= http.StatusMultipleChoices || !envelope.Status {
		if envelope.Message == "" {
			envelope.Message = http.StatusText(res.StatusCode)
		}
		return nil, fmt.Errorf("Paystack transaction initialization failed: %s", envelope.Message)
	}
	if envelope.Data.Reference != reference || envelope.Data.AccessCode == "" {
		return nil, errors.New("Paystack returned an incomplete or mismatched transaction")
	}
	checkoutURL, err := url.Parse(envelope.Data.AuthorizationURL)
	if err != nil || checkoutURL.Scheme != "https" || checkoutURL.Host != "checkout.paystack.com" {
		return nil, errors.New("Paystack returned an invalid checkout URL")
	}

	now := time.Now()
	payment := &db.Payment{
		ID:                 uuid.New(),
		OrderID:            order.ID,
		Amount:             order.TotalAmount,
		Currency:           order.Currency,
		Method:             db.PaymentMethodCard,
		Status:             db.PaymentStatusPending,
		GatewayReference:   envelope.Data.Reference,
		PaystackAccessCode: envelope.Data.AccessCode,
		CreatedAt:          now,
		UpdatedAt:          now,
	}

	s.mu.Lock()
	s.payments[envelope.Data.Reference] = payment
	s.mu.Unlock()

	return &PaystackInitResponse{
		AuthorizationURL: envelope.Data.AuthorizationURL,
		AccessCode:       envelope.Data.AccessCode,
		Reference:        envelope.Data.Reference,
	}, nil
}

func (s *PaymentService) VerifyWebhookSignature(payload []byte, signatureHeader string) bool {
	if s.paystackSecret == "" || signatureHeader == "" {
		return false
	}

	// SEC-02 Hardening: In production mode, strictly require cryptographic HMAC-SHA512.
	// Only allow mock signature if ENV is explicitly non-production AND ALLOW_DEV_MOCK_PAYMENTS is true.
	if os.Getenv("ENV") != "production" && os.Getenv("ALLOW_DEV_MOCK_PAYMENTS") == "true" && signatureHeader == "dev_mock_signature" {
		return true
	}

	mac := hmac.New(sha512.New, []byte(s.paystackSecret))
	mac.Write(payload)
	expectedMAC := hex.EncodeToString(mac.Sum(nil))

	return hmac.Equal([]byte(expectedMAC), []byte(signatureHeader))
}

func (s *PaymentService) HandlePaystackWebhook(ctx context.Context, payload []byte) error {
	var event PaystackWebhookPayload
	if err := json.Unmarshal(payload, &event); err != nil {
		return errors.New("invalid webhook payload JSON")
	}
	if handled, err := s.handleMoneyWebhook(payload); handled {
		return err
	}
	if event.Event != "charge.success" && event.Event != "charge.failed" {
		return nil // other events need nothing from us
	}

	s.webhookMu.Lock()
	defer s.webhookMu.Unlock()

	switch event.Event {
	case "charge.success":
		return s.confirmChargeLocked(ctx, event.Data.Reference, event.Data.Amount, event.Data.RequestedAmount, event.Data.Currency)
	case "charge.failed":
		s.mu.Lock()
		defer s.mu.Unlock()
		storedPayment, ok := s.payments[event.Data.Reference]
		if !ok || storedPayment == nil {
			return fmt.Errorf("transaction reference %s is not recognized", event.Data.Reference)
		}
		if storedPayment.Status != db.PaymentStatusFunded {
			storedPayment.Status = db.PaymentStatusFailed
			storedPayment.UpdatedAt = time.Now()
		}
	default:
		s.mu.RLock()
		_, ok := s.payments[event.Data.Reference]
		s.mu.RUnlock()
		if !ok {
			return fmt.Errorf("transaction reference %s is not recognized", event.Data.Reference)
		}
	}
	return nil
}

// ErrPaymentMismatch means Paystack charged an amount or currency that doesn't
// match the order, so escrow wasn't funded. Support has to look at it.
var ErrPaymentMismatch = errors.New("payment amount/currency verification failed")

// chargeCoversOrder reports whether a Paystack charge paid for an order total
// of expectedKobo: the charged amount matches, or the amount we requested
// matches and the buyer was charged at least that (Paystack adds its fee on
// top when the account passes fees to the customer).
func chargeCoversOrder(expectedKobo, amountKobo, requestedKobo float64) bool {
	if math.Abs(amountKobo-expectedKobo) < 1 {
		return true
	}
	return requestedKobo > 0 && math.Abs(requestedKobo-expectedKobo) < 1 && amountKobo >= requestedKobo
}

// confirmChargeLocked funds escrow for a successful Paystack charge, once it
// has checked the amount and currency against the order. requestedKobo is
// Paystack's requested_amount (0 if the event didn't carry it); without it, a
// charge above the total is checked with Paystack's verify API, which does. It is reached from
// the signed webhook and from VerifyOrderPayment, which asks Paystack itself,
// and does nothing if the payment is already recorded as funded. The caller
// holds webhookMu, so the two paths can't fund an order twice.
func (s *PaymentService) confirmChargeLocked(ctx context.Context, reference string, amountKobo, requestedKobo float64, currency string) error {
	s.mu.RLock()
	record, exists := s.payments[reference]
	var payment db.Payment
	if exists && record != nil {
		payment = *record
	}
	s.mu.RUnlock()
	if !exists || record == nil || payment.OrderID == uuid.Nil {
		return fmt.Errorf("transaction reference %s is not recognized", reference)
	}
	if payment.Status == db.PaymentStatusFunded {
		return nil
	}

	order, err := s.orderService.GetOrderByID(ctx, payment.OrderID, uuid.Nil)
	if err != nil {
		return err
	}
	expectedAmountKobo := math.Round(order.TotalAmount * 100)
	if requestedKobo == 0 && amountKobo > expectedAmountKobo && s.paystackSecret != "" {
		// A webhook without requested_amount: ask Paystack what was requested.
		if result, err := s.fetchPaystackTransaction(ctx, reference); err == nil && result.Data.Reference == reference {
			requestedKobo = result.Data.RequestedAmount
		}
	}
	if !strings.EqualFold(currency, order.Currency) || !chargeCoversOrder(expectedAmountKobo, amountKobo, requestedKobo) {
		return fmt.Errorf("%w: expected %.0f %s kobo, received %.2f %s (requested %.0f)", ErrPaymentMismatch, expectedAmountKobo, strings.ToUpper(order.Currency), amountKobo, strings.ToUpper(currency), requestedKobo)
	}
	if amountKobo-expectedAmountKobo >= 1 {
		// The order total already includes Paystack's fee, so the buyer paid
		// it twice: "Pass fees to customers" is on in the Paystack dashboard.
		// The charged amount comes from the request, so it isn't logged; the
		// order ID finds the charge in Paystack.
		log.Printf("[PAYMENT] Paystack charged more than order %s's total: turn off \"Pass fees to customers\" in Paystack (Settings > Preferences)",
			order.ID)
	}

	if order.EscrowState == db.EscrowStateCancelled {
		s.refundLateChargeLocked(order, reference, time.Now())
		return nil
	}

	gatewayRef := reference
	if payment.GatewayReference != "" {
		gatewayRef = payment.GatewayReference
	}
	if _, err := s.escrowService.FundEscrow(ctx, order.ID, order.BuyerID, payment.Method, gatewayRef); err != nil {
		return fmt.Errorf("failed to transition escrow to funds_held: %w", err)
	}
	// Paystack has confirmed the money: only now is the courier booked.
	s.couriers.OrderFunded(order.ID)

	now := time.Now()
	s.mu.Lock()
	if storedPayment, ok := s.payments[reference]; ok {
		storedPayment.Status = db.PaymentStatusFunded
		storedPayment.PaidAt = &now
		storedPayment.UpdatedAt = now
	}
	s.mu.Unlock()
	return nil
}

// ErrPaymentNotConfirmed means Paystack has no successful charge for the order
// yet: the buyer hasn't paid, or the payment is still processing.
var ErrPaymentNotConfirmed = errors.New("Paystack hasn't confirmed a payment for this order yet")

type paystackVerifyEnvelope struct {
	Status  bool   `json:"status"`
	Message string `json:"message"`
	Data    struct {
		Status    string  `json:"status"`
		Reference string  `json:"reference"`
		Amount    float64 `json:"amount"`
		// RequestedAmount is the amount we initialized; Amount includes
		// Paystack's fee when the buyer was made to pay it.
		RequestedAmount float64 `json:"requested_amount"`
		Currency        string  `json:"currency"`
	} `json:"data"`
}

// VerifyOrderPayment asks Paystack whether any of the order's checkouts was
// paid, and funds escrow if one was. The buyer's browser calls it when
// Paystack sends them back, and from the escrow room, so an order doesn't sit
// unpaid when the webhook is late or never arrives. Paystack's answer, not
// the browser, decides: the reference must be one this server created for
// this order, and the amount and currency must match it.
func (s *PaymentService) VerifyOrderPayment(ctx context.Context, orderID, buyerID uuid.UUID) (*db.Order, error) {
	order, err := s.orderService.GetOrderByID(ctx, orderID, buyerID)
	if err != nil {
		return nil, err
	}
	if order.BuyerID != buyerID {
		return nil, errors.New("forbidden: buyer ID mismatch")
	}
	if order.EscrowState != db.EscrowStateCreated && order.EscrowState != db.EscrowStatePendingPayment {
		return order, nil
	}
	if s.paystackSecret == "" {
		return nil, errors.New("Paystack is not configured")
	}

	s.webhookMu.Lock()
	paid, err := s.fundPaidCheckoutLocked(ctx, orderID)
	s.webhookMu.Unlock()
	if err != nil {
		return nil, err
	}
	if !paid {
		return nil, ErrPaymentNotConfirmed
	}
	return s.orderService.GetOrderByID(ctx, orderID, buyerID)
}

// fundPaidCheckoutLocked asks Paystack about each of the order's unfunded
// checkouts and funds escrow from the first one that was paid. It reports
// whether one was. An order with no checkouts needs no call. The caller holds
// webhookMu.
func (s *PaymentService) fundPaidCheckoutLocked(ctx context.Context, orderID uuid.UUID) (bool, error) {
	// Newest checkout first: that's the one the buyer most likely paid.
	s.mu.RLock()
	var references []string
	var created []time.Time
	for ref, payment := range s.payments {
		if payment != nil && payment.OrderID == orderID && payment.Status != db.PaymentStatusFunded {
			references = append(references, ref)
			created = append(created, payment.CreatedAt)
		}
	}
	s.mu.RUnlock()
	if len(references) == 0 {
		return false, nil
	}
	if s.paystackSecret == "" {
		return false, errors.New("Paystack is not configured")
	}
	sort.Sort(byNewest{references, created})

	for _, ref := range references {
		result, err := s.fetchPaystackTransaction(ctx, ref)
		if err != nil {
			return false, err
		}
		if result.Data.Status != "success" || result.Data.Reference != ref {
			continue
		}
		if err := s.confirmChargeLocked(ctx, ref, result.Data.Amount, result.Data.RequestedAmount, result.Data.Currency); err != nil {
			return false, err
		}
		return true, nil
	}
	return false, nil
}

// ErrOrderAlreadyPaid means the order has been paid, so it can't be cancelled
// or paid again.
var ErrOrderAlreadyPaid = errors.New("this order has already been paid")

// ErrOrderCancelled means the order was cancelled, so it can't be paid.
var ErrOrderCancelled = errors.New("this order was cancelled")

// CancelUnpaidOrder lets the buyer cancel an order they haven't paid for. It
// first asks Paystack about the order's checkouts: if one was paid after all,
// the order is funded instead and ErrOrderAlreadyPaid is returned, so a
// payment that is still on its way is never lost. If Paystack can't be
// reached, nothing is cancelled.
func (s *PaymentService) CancelUnpaidOrder(ctx context.Context, orderID, buyerID uuid.UUID) (*db.Order, error) {
	order, err := s.orderService.GetOrderByID(ctx, orderID, buyerID)
	if err != nil {
		return nil, err
	}
	if order.BuyerID != buyerID {
		return nil, errors.New("forbidden: only the buyer can cancel this order")
	}
	s.webhookMu.Lock()
	defer s.webhookMu.Unlock()
	return s.cancelIfUnpaidLocked(ctx, orderID, db.CancelReasonBuyer, time.Now())
}

// cancelIfUnpaidLocked cancels an order once Paystack confirms none of its
// checkouts was paid. The caller holds webhookMu, so a charge can't be
// confirmed between the check and the cancel.
func (s *PaymentService) cancelIfUnpaidLocked(ctx context.Context, orderID uuid.UUID, reason string, now time.Time) (*db.Order, error) {
	order, err := s.orderService.GetOrderByID(ctx, orderID, uuid.Nil)
	if err != nil {
		return nil, err
	}
	if !orderUnpaid(*order) {
		return nil, ErrOrderNotCancellable
	}
	paid, err := s.fundPaidCheckoutLocked(ctx, orderID)
	if err != nil {
		return nil, fmt.Errorf("couldn't check the payment with Paystack: %w", err)
	}
	if paid {
		return nil, ErrOrderAlreadyPaid
	}
	return s.orderService.cancelUnpaid(ctx, orderID, reason, now)
}

// cancelLapsedCheckouts cancels orders left unpaid for UnpaidCheckoutHold, so
// their listings go back on sale. An order Paystack says was paid is funded
// instead, and one Paystack can't be asked about waits for the next sweep.
func (s *PaymentService) cancelLapsedCheckouts(ctx context.Context, now time.Time) bool {
	changed := false
	for _, o := range s.orderService.snapshotOrders() {
		if !orderUnpaid(o) || now.Sub(o.CreatedAt) < UnpaidCheckoutHold {
			continue
		}
		s.webhookMu.Lock()
		_, err := s.cancelIfUnpaidLocked(ctx, o.ID, db.CancelReasonExpired, now)
		s.webhookMu.Unlock()
		switch {
		case err == nil, errors.Is(err, ErrOrderAlreadyPaid):
			changed = true
		case errors.Is(err, ErrOrderNotCancellable):
		default:
			log.Printf("[ORDER] cancel lapsed order %s: %v", o.ID, err)
		}
	}
	return changed
}

// refundLateChargeLocked handles a charge that arrives for an order that was
// already cancelled (the buyer paid in a Paystack tab left open). The money
// never enters escrow: the whole charge is queued as a refund, which the
// money sweeper sends. The caller holds webhookMu.
func (s *PaymentService) refundLateChargeLocked(order *db.Order, reference string, now time.Time) {
	s.mu.Lock()
	queued := false
	if stored, ok := s.payments[reference]; ok {
		stored.Status = db.PaymentStatusFunded
		stored.PaidAt = &now
		stored.UpdatedAt = now
	}
	if s.refundForOrderLocked(order.ID) == nil {
		r := &db.Refund{
			ID: uuid.New(), OrderID: order.ID, BuyerID: order.BuyerID, Amount: order.TotalAmount,
			Currency: strings.ToUpper(order.Currency), IncludesFee: true,
			Status: db.RefundStatusPending, CreatedAt: now, UpdatedAt: now,
		}
		s.refunds[r.ID] = r
		queued = true
	}
	s.mu.Unlock()
	if !queued {
		return
	}
	log.Printf("[REFUND] Order %s was paid after it was cancelled; refunding the whole charge", order.ID)
	refunded := s.orderService.recordLateChargeRefund(order.ID, order.TotalAmount, now)
	if refunded != nil {
		s.events.emit(orderEvent(EventOrderRefunded, refunded))
	}
}

type byNewest struct {
	refs []string
	at   []time.Time
}

func (b byNewest) Len() int           { return len(b.refs) }
func (b byNewest) Less(i, j int) bool { return b.at[i].After(b.at[j]) }
func (b byNewest) Swap(i, j int) {
	b.refs[i], b.refs[j] = b.refs[j], b.refs[i]
	b.at[i], b.at[j] = b.at[j], b.at[i]
}

func (s *PaymentService) fetchPaystackTransaction(ctx context.Context, reference string) (*paystackVerifyEnvelope, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.paystackAPIURL+"/transaction/verify/"+url.PathEscape(reference), nil)
	if err != nil {
		return nil, fmt.Errorf("create Paystack verify request: %w", err)
	}
	req.Header.Set("Authorization", "Bearer "+s.paystackSecret)
	req.Header.Set("Accept", "application/json")
	res, err := s.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("verify Paystack transaction: %w", err)
	}
	defer res.Body.Close()
	body, err := io.ReadAll(io.LimitReader(res.Body, 1<<20))
	if err != nil {
		return nil, fmt.Errorf("read Paystack verify response: %w", err)
	}
	var envelope paystackVerifyEnvelope
	if err := json.Unmarshal(body, &envelope); err != nil {
		return nil, fmt.Errorf("decode Paystack verify response (HTTP %d): %w", res.StatusCode, err)
	}
	// Paystack answers 400 for a checkout that was opened but never paid.
	if res.StatusCode >= http.StatusInternalServerError {
		return nil, fmt.Errorf("Paystack verify failed: HTTP %d", res.StatusCode)
	}
	return &envelope, nil
}

func (s *PaymentService) AddPaymentMethod(ctx context.Context, userID uuid.UUID, in AddPaymentMethodInput) (*db.SavedPaymentMethod, error) {
	if in.MaskedDetails == "" {
		return nil, errors.New("maskedDetails is required")
	}
	if in.Type == db.PaymentMethodTypeBank {
		// Bank accounts must be resolved and name-checked by the server.
		return nil, errors.New("add bank accounts through payout account verification")
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	methods := s.paymentMethods[userID]
	if in.IsDefault {
		for _, m := range methods {
			m.IsDefault = false
		}
	} else if len(methods) == 0 {
		in.IsDefault = true
	}

	now := time.Now()
	method := &db.SavedPaymentMethod{
		ID:                 uuid.New(),
		UserID:             userID,
		Type:               in.Type,
		MaskedDetails:      in.MaskedDetails,
		BankName:           in.BankName,
		AccountNumberLast4: in.AccountNumberLast4,
		IsDefault:          in.IsDefault,
		CreatedAt:          now,
		UpdatedAt:          now,
	}

	s.paymentMethods[userID] = append(s.paymentMethods[userID], method)
	return method, nil
}

func (s *PaymentService) ListPaymentMethods(ctx context.Context, userID uuid.UUID) ([]db.SavedPaymentMethod, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	methods := s.paymentMethods[userID]
	var out []db.SavedPaymentMethod
	for _, m := range methods {
		if m.DeletedAt == nil {
			out = append(out, *m)
		}
	}
	return out, nil
}

// ErrDefaultNeedsConfirmedName: only a bank account whose name check passed
// (or an admin approved) can receive payouts, so only it can be the default.
var ErrDefaultNeedsConfirmedName = errors.New("only an account whose name has been confirmed can be your default")

// SetDefaultPaymentMethod makes one of the user's saved methods the default.
// A bank account must have a confirmed name, and bank accounts can't be
// changed during the payout hold after an account recovery. An untrusted
// bank account made the default is held for 24 hours (unless it already is),
// and the owner is told at once.
func (s *PaymentService) SetDefaultPaymentMethod(ctx context.Context, userID, methodID uuid.UUID) error {
	// Before s.mu, as AddPayoutAccount does: it takes the auth service's lock.
	hold := s.authService.PayoutRecoveryHold(userID)
	now := s.clock()

	s.mu.Lock()
	defer s.mu.Unlock()

	methods := s.paymentMethods[userID]
	var target *db.SavedPaymentMethod
	for _, m := range methods {
		if m.ID == methodID && m.DeletedAt == nil {
			target = m
		}
	}
	if target == nil {
		return errors.New("payment method not found")
	}
	if target.Type == db.PaymentMethodTypeBank {
		if hold != nil {
			return ErrPayoutRecoveryHold
		}
		if !payoutAccountUsable(target) {
			return ErrDefaultNeedsConfirmedName
		}
	}
	if target.IsDefault {
		return nil // nothing changes, so nothing to tell
	}
	for _, m := range methods {
		if m.DeletedAt != nil {
			continue
		}
		isTarget := m == target
		if m.IsDefault != isTarget {
			m.IsDefault = isTarget
			m.UpdatedAt = now
		}
	}
	if target.Type == db.PaymentMethodTypeBank {
		holdUntrustedLocked(target, now)
		s.events.emit(accountEvent(EventPayoutAccountDefault, target))
	}
	return nil
}

// DeletePaymentMethod removes one of the user's saved methods. When it was
// the default bank account, the most recently added bank account with a
// confirmed name becomes the default instead (if there is one).
func (s *PaymentService) DeletePaymentMethod(ctx context.Context, userID, methodID uuid.UUID) error {
	_, err := s.RemovePaymentMethod(ctx, userID, methodID)
	return err
}

// RemovePaymentMethod is DeletePaymentMethod, also returning the account that
// became the default in its place (nil if none). The owner is told about
// both at once; an untrusted account made the default is held for 24 hours
// (unless it already is).
func (s *PaymentService) RemovePaymentMethod(ctx context.Context, userID, methodID uuid.UUID) (*db.SavedPaymentMethod, error) {
	// Before s.mu, as AddPayoutAccount does: it takes the auth service's lock.
	hold := s.authService.PayoutRecoveryHold(userID)
	now := s.clock()

	s.mu.Lock()
	defer s.mu.Unlock()

	methods := s.paymentMethods[userID]
	var target *db.SavedPaymentMethod
	for _, m := range methods {
		if m.ID == methodID && m.DeletedAt == nil {
			target = m
		}
	}
	if target == nil {
		return nil, errors.New("payment method not found")
	}
	if target.Type == db.PaymentMethodTypeBank && hold != nil {
		return nil, ErrPayoutRecoveryHold
	}
	wasDefault := target.IsDefault
	target.DeletedAt = &now
	target.IsDefault = false
	target.UpdatedAt = now
	delete(s.payoutConfirms, target.ID)
	if target.Type != db.PaymentMethodTypeBank {
		return nil, nil
	}
	s.events.emit(accountEvent(EventPayoutAccountRemoved, target))
	if !wasDefault {
		return nil, nil
	}
	var next *db.SavedPaymentMethod
	for _, m := range methods {
		if m.DeletedAt != nil || !payoutAccountUsable(m) {
			continue
		}
		if next == nil || !m.CreatedAt.Before(next.CreatedAt) {
			next = m
		}
	}
	if next == nil {
		return nil, nil
	}
	next.IsDefault = true
	next.UpdatedAt = now
	holdUntrustedLocked(next, now)
	ev := accountEvent(EventPayoutAccountDefault, next)
	ev.Automatic = true
	s.events.emit(ev)
	promoted := *next
	return &promoted, nil
}

// calculateEarningsSummaryLocked: PendingBalance is escrow money on its way
// to the seller and InDisputeBalance money held in an undecided dispute (both
// from money, SellerOrderMoney by order), AvailableBalance is money owed from
// settled orders that hasn't reached the seller's bank yet (queued, being
// sent, held or failed), and TotalPaidOut is what has. The caller holds s.mu.
func (s *PaymentService) calculateEarningsSummaryLocked(orders []db.Order, money map[uuid.UUID]SellerMoney, sellerID uuid.UUID) *EarningsSummaryDTO {
	paid := map[uuid.UUID]bool{}
	totalPaidOut := 0.0
	for _, p := range s.payouts[sellerID] {
		if p.Status == db.PayoutStatusCompleted {
			totalPaidOut += p.Amount
			if p.OrderID != nil {
				paid[*p.OrderID] = true
			}
		}
	}
	owed, pending, disputed := 0.0, 0.0, 0.0
	for _, o := range orders {
		m := money[o.ID]
		if m.OnItsWay() {
			pending += m.Amount
		}
		disputed += m.AtStake
		if o.SellerPayoutAmount > 0 && !paid[o.ID] {
			owed += o.SellerPayoutAmount
		}
	}
	return &EarningsSummaryDTO{
		AvailableBalance:      db.RoundToKobo(owed),
		PendingBalance:        db.RoundToKobo(pending),
		InDisputeBalance:      db.RoundToKobo(disputed),
		TotalPaidOut:          db.RoundToKobo(totalPaidOut),
		Currency:              "NGN",
		PendingCourierCharges: s.pendingCourierChargesLocked(sellerID),
	}
}

func (s *PaymentService) GetSellerEarningsSummary(ctx context.Context, sellerID uuid.UUID) (*EarningsSummaryDTO, error) {
	// Every order: the list pages at 100.
	var orders []db.Order
	for page := 1; ; page++ {
		batch, total, err := s.orderService.ListOrders(ctx, sellerID, "seller", "", page, 100)
		if err != nil {
			return nil, err
		}
		orders = append(orders, batch...)
		if len(batch) == 0 || len(orders) >= total {
			break
		}
	}
	// Read before taking s.mu: the dispute service takes its own locks.
	money := SellerOrderMoney(ctx, s.disputes, orders, sellerID)

	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.calculateEarningsSummaryLocked(orders, money, sellerID), nil
}

// RequestPayout was the seller's "withdraw" button. Payouts are now sent per
// order automatically (see payouts.go), so there is nothing to withdraw.
func (s *PaymentService) RequestPayout(_ context.Context, _ uuid.UUID, _ PayoutRequestInput) (*db.Payout, error) {
	return nil, ErrPayoutsAutomatic
}

func (s *PaymentService) GetPayoutHistory(ctx context.Context, sellerID uuid.UUID) ([]db.Payout, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	out := []db.Payout{}
	for _, p := range s.payouts[sellerID] {
		out = append(out, *p)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].CreatedAt.After(out[j].CreatedAt) })
	return out, nil
}

var nigerianBankDirectory = map[string]string{
	"058":    "Guaranty Trust Bank (GTBank)",
	"057":    "Zenith Bank Plc",
	"044":    "Access Bank Plc",
	"033":    "United Bank for Africa (UBA)",
	"011":    "First Bank of Nigeria",
	"214":    "First City Monument Bank (FCMB)",
	"050":    "Ecobank Nigeria",
	"070":    "Fidelity Bank Plc",
	"232":    "Sterling Bank Plc",
	"035":    "Wema Bank Plc",
	"090267": "Kuda Microfinance Bank",
	"999992": "OPay Digital Services",
	"50515":  "Moniepoint MFB",
}

func (s *PaymentService) ResolveBankAccount(ctx context.Context, userID uuid.UUID, in NUBANResolutionInput) (*NUBANResolutionResponse, error) {
	accNum := strings.TrimSpace(in.AccountNumber)
	if len(accNum) != 10 {
		return nil, errors.New("accountNumber must be a valid 10-digit Nigerian NUBAN")
	}
	for _, ch := range accNum {
		if ch < '0' || ch > '9' {
			return nil, errors.New("accountNumber must contain only digits")
		}
	}

	bankCode := strings.TrimSpace(in.BankCode)
	if bankCode == "" {
		bankCode = "058"
	}

	bankName := strings.TrimSpace(in.BankName)
	if bankName == "" {
		if mapped, ok := nigerianBankDirectory[bankCode]; ok {
			bankName = mapped
		} else {
			bankName = "Nigerian Commercial Bank"
		}
	}

	// The same lookup that saving an account uses, so the preview and the
	// saved result always agree. An account Paystack can't find is an error,
	// never a made-up name.
	user := &db.User{}
	if userID != uuid.Nil {
		if u, err := s.authService.GetUserByID(ctx, userID); err == nil && u != nil {
			user = u
		}
	}
	resolvedName, source, err := s.lookupAccountName(ctx, accNum, bankCode, user)
	if err != nil {
		return nil, err
	}
	if resolvedName == "" {
		resolvedName = "TEST ACCOUNT HOLDER"
	}
	business := s.BusinessForUser(userID)
	if business != nil && business.Status != db.BusinessVerified {
		business = nil
	}
	// Test mode names a business account after the business, as saving does.
	if source == "test" && business != nil && strings.EqualFold(in.AccountType, PayoutAccountBusiness) && accNum != testMismatchAccount {
		resolvedName = business.BusinessName
	}
	provider := "paystack_nip"
	if source == "paystack" {
		provider = "paystack_nip_live"
	}

	return &NUBANResolutionResponse{
		AccountNumber:     accNum,
		BankCode:          bankCode,
		BankName:          bankName,
		AccountName:       resolvedName,
		KYCNameMatch:      s.kycNameMatches(ctx, userID, resolvedName),
		BusinessNameMatch: business != nil && BusinessNamesMatch(business.BusinessName, resolvedName),
		Provider:          provider,
		VerifiedAt:        time.Now(),
	}, nil
}

// kycNameMatches reports whether a bank account name matches the user's
// verified legal name. Unverified or anonymous users never match.
func (s *PaymentService) kycNameMatches(ctx context.Context, userID uuid.UUID, accountName string) bool {
	if userID == uuid.Nil {
		return false
	}
	u, err := s.authService.GetUserByID(ctx, userID)
	if err != nil || u.KYCStatus != db.KYCApproved {
		return false
	}
	return NamesMatch(payoutLegalName(u), accountName)
}
