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
}

type NUBANResolutionResponse struct {
	AccountNumber string    `json:"accountNumber"`
	BankCode      string    `json:"bankCode"`
	BankName      string    `json:"bankName"`
	AccountName   string    `json:"accountName"`
	KYCNameMatch  bool      `json:"kycNameMatch"`
	Provider      string    `json:"provider"`
	VerifiedAt    time.Time `json:"verifiedAt"`
}

type PaystackWebhookPayload struct {
	Event string `json:"event"`
	Data  struct {
		Reference string  `json:"reference"`
		Amount    float64 `json:"amount"`
		Currency  string  `json:"currency"`
		Channel   string  `json:"channel"`
		Status    string  `json:"status"`
		Customer  struct {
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
	PendingBalance   float64 `json:"pendingBalance"`
	TotalPaidOut     float64 `json:"totalPaidOut"`
	Currency         string  `json:"currency"`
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
	escrowService   *EscrowService
	orderService    *OrderService
	authService     *AuthService
	events          *Events
}

// SetEvents makes the service report payout events (for customer emails).
func (s *PaymentService) SetEvents(events *Events) { s.events = events }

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
		paystackSecret:  paystackSecret,
		paystackAPIURL:  strings.TrimRight(config.PaystackAPIBaseURL, "/"),
		frontendBaseURL: strings.TrimRight(config.FrontendBaseURL, "/"),
		httpClient:      config.HTTPClient,
		payments:        make(map[string]*db.Payment),
		paymentMethods:  make(map[uuid.UUID][]*db.SavedPaymentMethod),
		payouts:         make(map[uuid.UUID][]*db.Payout),
		escrowService:   escrowService,
		orderService:    orderService,
		authService:     authService,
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
	// Its discount or credit has been released for other orders.
	if OrderCheckoutExpired(*order, time.Now()) {
		return nil, ErrCheckoutExpired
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

	s.webhookMu.Lock()
	defer s.webhookMu.Unlock()

	switch event.Event {
	case "charge.success":
		return s.confirmChargeLocked(ctx, event.Data.Reference, event.Data.Amount, event.Data.Currency)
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

// confirmChargeLocked funds escrow for a successful Paystack charge, once it
// has checked the amount and currency against the order. It is reached from
// the signed webhook and from VerifyOrderPayment, which asks Paystack itself,
// and does nothing if the payment is already recorded as funded. The caller
// holds webhookMu, so the two paths can't fund an order twice.
func (s *PaymentService) confirmChargeLocked(ctx context.Context, reference string, amountKobo float64, currency string) error {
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
	if !strings.EqualFold(currency, order.Currency) || math.Abs(amountKobo-expectedAmountKobo) >= 1 {
		return fmt.Errorf("payment amount/currency verification failed: expected %.0f %s kobo, received %.2f %s", expectedAmountKobo, strings.ToUpper(order.Currency), amountKobo, strings.ToUpper(currency))
	}

	gatewayRef := reference
	if payment.GatewayReference != "" {
		gatewayRef = payment.GatewayReference
	}
	if _, err := s.escrowService.FundEscrow(ctx, order.ID, order.BuyerID, payment.Method, gatewayRef); err != nil {
		return fmt.Errorf("failed to transition escrow to funds_held: %w", err)
	}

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
		Currency  string  `json:"currency"`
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
	sort.Sort(byNewest{references, created})

	for _, ref := range references {
		result, err := s.fetchPaystackTransaction(ctx, ref)
		if err != nil {
			return nil, err
		}
		if result.Data.Status != "success" || result.Data.Reference != ref {
			continue
		}
		s.webhookMu.Lock()
		err = s.confirmChargeLocked(ctx, ref, result.Data.Amount, result.Data.Currency)
		s.webhookMu.Unlock()
		if err != nil {
			return nil, err
		}
		return s.orderService.GetOrderByID(ctx, orderID, buyerID)
	}
	return nil, ErrPaymentNotConfirmed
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

func (s *PaymentService) SetDefaultPaymentMethod(ctx context.Context, userID, methodID uuid.UUID) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	methods := s.paymentMethods[userID]
	found := false
	for _, m := range methods {
		if m.ID == methodID {
			m.IsDefault = true
			found = true
		} else {
			m.IsDefault = false
		}
	}

	if !found {
		return errors.New("payment method not found")
	}
	return nil
}

func (s *PaymentService) DeletePaymentMethod(ctx context.Context, userID, methodID uuid.UUID) error {
	s.mu.Lock()
	defer s.mu.Unlock()

	methods := s.paymentMethods[userID]
	now := time.Now()
	for _, m := range methods {
		if m.ID == methodID {
			m.DeletedAt = &now
			return nil
		}
	}
	return errors.New("payment method not found")
}

func (s *PaymentService) calculateEarningsSummaryLocked(orders []db.Order, sellerID uuid.UUID) *EarningsSummaryDTO {
	var available float64 = 0.0
	var pending float64 = 0.0

	for _, o := range orders {
		switch o.EscrowState {
		case db.EscrowStateCompleted, db.EscrowStateReleasedManual:
			available += o.ItemPrice
		case db.EscrowStateFundsHeld, db.EscrowStateInTransit, db.EscrowStateInspectionPeriod:
			pending += o.ItemPrice
		}
	}

	payoutList := s.payouts[sellerID]
	var totalPaidOut float64 = 0.0
	for _, p := range payoutList {
		if p.Status == db.PayoutStatusCompleted {
			totalPaidOut += p.Amount
		}
	}

	netAvailable := available - totalPaidOut
	if netAvailable < 0 {
		netAvailable = 0
	}

	return &EarningsSummaryDTO{
		AvailableBalance: netAvailable,
		PendingBalance:   pending,
		TotalPaidOut:     totalPaidOut,
		Currency:         "NGN",
	}
}

func (s *PaymentService) GetSellerEarningsSummary(ctx context.Context, sellerID uuid.UUID) (*EarningsSummaryDTO, error) {
	orders, _, err := s.orderService.ListOrders(ctx, sellerID, "seller", "", 1, 100)
	if err != nil {
		return nil, err
	}

	s.mu.RLock()
	defer s.mu.RUnlock()
	return s.calculateEarningsSummaryLocked(orders, sellerID), nil
}

func (s *PaymentService) RequestPayout(ctx context.Context, sellerID uuid.UUID, in PayoutRequestInput) (*db.Payout, error) {
	if in.Amount <= 0 {
		return nil, errors.New("payout amount must be greater than zero")
	}

	seller, err := s.authService.GetUserByID(ctx, sellerID)
	if err != nil {
		return nil, err
	}
	if seller.KYCStatus != db.KYCApproved {
		return nil, ErrPayoutKYCRequired
	}
	if s.authService.PayoutRecoveryHold(sellerID) != nil {
		return nil, ErrPayoutRecoveryHold
	}
	if err := s.authService.RequireSecondFactor(sellerID, in.TwoFactorCode); err != nil {
		return nil, err
	}

	orders, _, err := s.orderService.ListOrders(ctx, sellerID, "seller", "", 1, 100)
	if err != nil {
		return nil, err
	}

	// SEC-04 Hardening: Atomically check available balance and write payout under exclusive lock.
	s.mu.Lock()
	defer s.mu.Unlock()

	var method *db.SavedPaymentMethod
	for _, m := range s.paymentMethods[sellerID] {
		if m.ID == in.PaymentMethodID && m.DeletedAt == nil {
			method = m
			break
		}
	}
	if method == nil || method.Type != db.PaymentMethodTypeBank {
		return nil, ErrPayoutAccountNotFound
	}
	if !payoutAccountUsable(method) {
		return nil, ErrPayoutAccountNotReady
	}

	summary := s.calculateEarningsSummaryLocked(orders, sellerID)
	if in.Amount > summary.AvailableBalance {
		return nil, fmt.Errorf("insufficient available balance: requested %.2f NGN, available %.2f NGN", in.Amount, summary.AvailableBalance)
	}

	now := time.Now()
	reference := fmt.Sprintf("BH-PAYOUT-%s-%d", sellerID.String()[:8], time.Now().Unix())
	transferCode := fmt.Sprintf("TRF_%s", uuid.New().String()[:12])

	payout := &db.Payout{
		ID:                  uuid.New(),
		SellerID:            sellerID,
		Amount:              in.Amount,
		Currency:            "NGN",
		PaymentMethodID:     &in.PaymentMethodID,
		Status:              db.PayoutStatusCompleted,
		Reference:           reference,
		GatewayTransferCode: transferCode,
		CreatedAt:           now,
		UpdatedAt:           now,
	}

	s.payouts[sellerID] = append(s.payouts[sellerID], payout)
	paid, account := *payout, *method
	s.events.emit(Event{Kind: EventPayoutSent, Payout: &paid, Account: &account})
	return payout, nil
}

func (s *PaymentService) GetPayoutHistory(ctx context.Context, sellerID uuid.UUID) ([]db.Payout, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	pList := s.payouts[sellerID]
	var out []db.Payout
	for _, p := range pList {
		out = append(out, *p)
	}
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

	// Attempt live Paystack Bank Resolution if configured with a real key
	if strings.HasPrefix(s.paystackSecret, "sk_live_") || (strings.HasPrefix(s.paystackSecret, "sk_test_") && !strings.Contains(s.paystackSecret, "mock")) {
		endpoint := fmt.Sprintf(
			"https://api.paystack.co/bank/resolve?account_number=%s&bank_code=%s",
			url.QueryEscape(accNum),
			url.QueryEscape(bankCode),
		)
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
		if err == nil {
			req.Header.Set("Authorization", "Bearer "+s.paystackSecret)
			client := &http.Client{Timeout: 5 * time.Second}
			if resp, rErr := client.Do(req); rErr == nil {
				defer resp.Body.Close()
				if resp.StatusCode == http.StatusOK {
					var pRes struct {
						Status bool `json:"status"`
						Data   struct {
							AccountNumber string `json:"account_number"`
							AccountName   string `json:"account_name"`
						} `json:"data"`
					}
					if json.NewDecoder(resp.Body).Decode(&pRes) == nil && pRes.Status && pRes.Data.AccountName != "" {
						return &NUBANResolutionResponse{
							AccountNumber: pRes.Data.AccountNumber,
							BankCode:      bankCode,
							BankName:      bankName,
							AccountName:   strings.ToUpper(pRes.Data.AccountName),
							KYCNameMatch:  s.kycNameMatches(ctx, userID, pRes.Data.AccountName),
							Provider:      "paystack_nip_live",
							VerifiedAt:    time.Now(),
						}, nil
					}
				}
			}
		}
	}

	// Test mode (no live Paystack key): same rules as payout accounts, so the
	// preview and the saved result agree. Refused in production.
	if strings.EqualFold(os.Getenv("ENV"), "production") {
		return nil, ErrBankLookupUnavailable
	}
	resolvedName := "CHIDI TECH ENTERPRISES"
	if userID != uuid.Nil {
		if u, err := s.authService.GetUserByID(ctx, userID); err == nil && u != nil {
			if name, _, err := s.lookupAccountName(ctx, accNum, bankCode, u); err == nil {
				resolvedName = name
			}
		}
	} else {
		switch accNum {
		case "0238491029", "2194810291":
			resolvedName = "CHIDI TECH ENTERPRISES"
		case "0123456789":
			resolvedName = "ADEOLA GADGET VAULT LTD"
		}
	}

	return &NUBANResolutionResponse{
		AccountNumber: accNum,
		BankCode:      bankCode,
		BankName:      bankName,
		AccountName:   resolvedName,
		KYCNameMatch:  s.kycNameMatches(ctx, userID, resolvedName),
		Provider:      "paystack_nip",
		VerifiedAt:    time.Now(),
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
