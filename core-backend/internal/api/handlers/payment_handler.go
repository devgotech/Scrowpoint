package handlers

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/services"
)

type PaymentHandler struct {
	paymentService *services.PaymentService
	// media links return-cost receipt photos for staff and the buyer.
	media *MediaHandler
	// mailer sends payout statements; nil means they can only be downloaded.
	mailer EmailDeliverer
	// limiter counts statement emails per seller (see EmailStatement).
	limiter     *supportLimiter
	limiterOnce sync.Once
	// now is the clock for statement dates; nil is time.Now (tests set it).
	now func() time.Time
}

// SetMedia lets the handler link receipt photos.
func (h *PaymentHandler) SetMedia(media *MediaHandler) { h.media = media }

func NewPaymentHandler(paymentService *services.PaymentService) *PaymentHandler {
	return &PaymentHandler{
		paymentService: paymentService,
	}
}

func (h *PaymentHandler) InitializePaystack(w http.ResponseWriter, r *http.Request, buyerID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}

	var req struct {
		OrderID       uuid.UUID `json:"orderId"`
		OrderIDCompat uuid.UUID `json:"order_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	if req.OrderID == uuid.Nil {
		req.OrderID = req.OrderIDCompat
	}
	if req.OrderID == uuid.Nil {
		JSONError(w, http.StatusBadRequest, "orderId is required")
		return
	}

	res, err := h.paymentService.InitializePaystackTransaction(r.Context(), req.OrderID, buyerID)
	if err != nil {
		if errors.Is(err, services.ErrCheckoutExpired) || errors.Is(err, services.ErrOrderCancelled) || errors.Is(err, services.ErrOrderAlreadyPaid) {
			JSONError(w, http.StatusConflict, err.Error())
			return
		}
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	JSONSuccess(w, http.StatusOK, res)
}

// VerifyPaystack asks Paystack whether the buyer has paid for the order and
// funds escrow if they have. The website calls it when Paystack sends the
// buyer back, and from the escrow room's "check my payment" button.
func (h *PaymentHandler) VerifyPaystack(w http.ResponseWriter, r *http.Request, buyerID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	var req struct {
		OrderID       uuid.UUID `json:"orderId"`
		OrderIDCompat uuid.UUID `json:"order_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	if req.OrderID == uuid.Nil {
		req.OrderID = req.OrderIDCompat
	}
	if req.OrderID == uuid.Nil {
		JSONError(w, http.StatusBadRequest, "orderId is required")
		return
	}
	order, err := h.paymentService.VerifyOrderPayment(r.Context(), req.OrderID, buyerID)
	if err != nil {
		switch {
		case errors.Is(err, services.ErrPaymentNotConfirmed):
			JSONError(w, http.StatusConflict, err.Error())
		case errors.Is(err, services.ErrPaymentMismatch):
			JSONError(w, http.StatusUnprocessableEntity, paymentMismatchMessage)
		case strings.Contains(err.Error(), "not found"):
			JSONError(w, http.StatusNotFound, "Order not found")
		case strings.HasPrefix(err.Error(), "forbidden"):
			JSONError(w, http.StatusNotFound, "Order not found")
		default:
			JSONError(w, http.StatusBadGateway, err.Error())
		}
		return
	}
	JSONSuccess(w, http.StatusOK, map[string]interface{}{"orderId": order.ID, "status": order.EscrowState})
}

// paymentMismatchMessage is shown when Paystack took a payment that doesn't
// match the order: it isn't cancelled or charged again, and support sorts it.
const paymentMismatchMessage = "Paystack took a payment for this order, but the amount doesn't match the order total, so we haven't put it in escrow yet. Your money is safe and this order won't be cancelled. Please contact support so we can sort it out; don't pay again."

// CancelOrder is POST /api/orders/{id}/cancel: the buyer cancels an order
// they haven't paid for, and its listing goes back on sale.
func (h *PaymentHandler) CancelOrder(w http.ResponseWriter, r *http.Request, buyerID uuid.UUID, rawOrderID string) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	orderID, err := uuid.Parse(rawOrderID)
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid order ID")
		return
	}
	order, err := h.paymentService.CancelUnpaidOrder(r.Context(), orderID, buyerID)
	if err != nil {
		switch {
		case errors.Is(err, services.ErrOrderAlreadyPaid):
			JSONError(w, http.StatusConflict, "Paystack says this order has been paid, so it can't be cancelled. Your payment is held in escrow.")
		case errors.Is(err, services.ErrPaymentMismatch):
			JSONError(w, http.StatusUnprocessableEntity, paymentMismatchMessage)
		case errors.Is(err, services.ErrOrderNotCancellable):
			JSONError(w, http.StatusConflict, "This order has been paid or has already ended, so it can't be cancelled.")
		case strings.Contains(err.Error(), "not found"), strings.HasPrefix(err.Error(), "forbidden"):
			JSONError(w, http.StatusNotFound, "Order not found")
		default:
			JSONError(w, http.StatusBadGateway, "We couldn't check with Paystack whether this order was paid, so it wasn't cancelled. Try again in a minute.")
		}
		return
	}
	JSONSuccess(w, http.StatusOK, order)
}

func (h *PaymentHandler) PaystackWebhook(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}

	payload, err := io.ReadAll(r.Body)
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Failed to read request body")
		return
	}

	sigHeader := r.Header.Get("x-paystack-signature")
	if !h.paymentService.VerifyWebhookSignature(payload, sigHeader) {
		JSONError(w, http.StatusBadRequest, "Invalid webhook HMAC signature")
		return
	}

	if err := h.paymentService.HandlePaystackWebhook(r.Context(), payload); err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	JSONSuccess(w, http.StatusOK, map[string]string{"status": "processed"})
}

func (h *PaymentHandler) HandlePaymentMethods(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	if r.Method == http.MethodGet {
		methods, err := h.paymentService.ListPaymentMethods(r.Context(), userID)
		if err != nil {
			JSONError(w, http.StatusInternalServerError, err.Error())
			return
		}
		JSONSuccess(w, http.StatusOK, methods)
		return
	}

	if r.Method == http.MethodPost {
		var in services.AddPaymentMethodInput
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			JSONError(w, http.StatusBadRequest, "Invalid request payload")
			return
		}

		method, err := h.paymentService.AddPaymentMethod(r.Context(), userID, in)
		if err != nil {
			JSONError(w, http.StatusBadRequest, err.Error())
			return
		}
		JSONSuccess(w, http.StatusCreated, method)
		return
	}

	JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
}

func (h *PaymentHandler) HandleSinglePaymentMethod(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) < 5 {
		JSONError(w, http.StatusBadRequest, "Payment method ID is required")
		return
	}

	methodID, err := uuid.Parse(parts[4])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid method UUID")
		return
	}

	if r.Method == http.MethodPut && len(parts) == 6 && parts[5] == "default" {
		if err := h.paymentService.SetDefaultPaymentMethod(r.Context(), userID, methodID); err != nil {
			if errors.Is(err, services.ErrPayoutRecoveryHold) {
				JSONError(w, http.StatusForbidden, err.Error())
				return
			}
			JSONError(w, http.StatusBadRequest, err.Error())
			return
		}
		JSONSuccess(w, http.StatusOK, map[string]string{"message": "Default payment method updated"})
		return
	}

	if r.Method == http.MethodPost && len(parts) == 6 && parts[5] == "confirm-code" {
		h.SendPayoutAccountCode(w, r, userID, methodID)
		return
	}
	if r.Method == http.MethodPost && len(parts) == 6 && parts[5] == "confirm" {
		h.ConfirmPayoutAccount(w, r, userID, methodID)
		return
	}

	if r.Method == http.MethodDelete && len(parts) == 5 {
		promoted, err := h.paymentService.RemovePaymentMethod(r.Context(), userID, methodID)
		if err != nil {
			if errors.Is(err, services.ErrPayoutRecoveryHold) {
				JSONError(w, http.StatusForbidden, err.Error())
				return
			}
			JSONError(w, http.StatusBadRequest, err.Error())
			return
		}
		response := map[string]string{"message": "Payment method removed"}
		if promoted != nil {
			// The account that became the default in its place.
			response["promotedDefaultId"] = promoted.ID.String()
		}
		JSONSuccess(w, http.StatusOK, response)
		return
	}

	JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
}

func (h *PaymentHandler) GetEarningsSummary(w http.ResponseWriter, r *http.Request, sellerID uuid.UUID) {
	summary, err := h.paymentService.GetSellerEarningsSummary(r.Context(), sellerID)
	if err != nil {
		JSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, summary)
}

// RequestPayout is the old withdraw call. Payouts are automatic per order now,
// so it answers 410 Gone.
func (h *PaymentHandler) RequestPayout(w http.ResponseWriter, r *http.Request, sellerID uuid.UUID) {
	var req services.PayoutRequestInput
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	_, err := h.paymentService.RequestPayout(r.Context(), sellerID, req)
	JSONError(w, http.StatusGone, err.Error())
}

// OrderRefund is GET /api/orders/{id}/refund: the refund to the buyer, if any.
// Only the buyer may see it.
func (h *PaymentHandler) OrderRefund(w http.ResponseWriter, r *http.Request, userID uuid.UUID, rawOrderID string) {
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	orderID, err := uuid.Parse(rawOrderID)
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid order ID")
		return
	}
	refund := h.paymentService.RefundForOrder(orderID)
	if refund == nil || refund.BuyerID != userID {
		JSONError(w, http.StatusNotFound, "No refund for this order")
		return
	}
	JSONSuccess(w, http.StatusOK, refund)
}

// MoneyQueue is GET /api/admin/payouts: order payouts and refunds for admins,
// those needing attention first, with who each is for and which order.
func (h *PaymentHandler) MoneyQueue(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	JSONSuccess(w, http.StatusOK, h.paymentService.MoneyQueueView(r.Context()))
}

// RetryMoney is POST /api/admin/payouts/{id}/retry or /api/admin/refunds/{id}/retry.
func (h *PaymentHandler) RetryMoney(w http.ResponseWriter, r *http.Request, adminID uuid.UUID, kind, rawID string) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	id, err := uuid.Parse(rawID)
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid ID")
		return
	}
	var result any
	if kind == "refunds" {
		result, err = h.paymentService.RetryRefund(adminID, id)
	} else {
		result, err = h.paymentService.RetryPayout(adminID, id)
	}
	switch {
	case errors.Is(err, services.ErrSelfReview):
		JSONError(w, http.StatusForbidden, err.Error())
	case errors.Is(err, services.ErrNothingToRetry):
		JSONError(w, http.StatusConflict, err.Error())
	case err != nil:
		JSONError(w, http.StatusNotFound, err.Error())
	default:
		JSONSuccess(w, http.StatusOK, result)
	}
}

// GetPayouts handles GET /api/payouts. With no query parameters it answers
// the plain list, newest first; with any (limit, cursor, status, q) it
// answers one page (see GetPayoutsPage).
func (h *PaymentHandler) GetPayouts(w http.ResponseWriter, r *http.Request, sellerID uuid.UUID) {
	if payoutPageRequested(r) {
		h.GetPayoutsPage(w, r, sellerID)
		return
	}
	payouts, err := h.paymentService.GetPayoutHistory(r.Context(), sellerID)
	if err != nil {
		JSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, payouts)
}

func (h *PaymentHandler) ResolveBankAccount(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	var in services.NUBANResolutionInput

	if r.Method == http.MethodGet {
		q := r.URL.Query()
		in.AccountNumber = q.Get("account_number")
		if in.AccountNumber == "" {
			in.AccountNumber = q.Get("accountNumber")
		}
		in.BankCode = q.Get("bank_code")
		if in.BankCode == "" {
			in.BankCode = q.Get("bankCode")
		}
		in.BankName = q.Get("bank_name")
	} else if r.Method == http.MethodPost {
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			JSONError(w, http.StatusBadRequest, "Invalid request payload")
			return
		}
	} else {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}

	res, err := h.paymentService.ResolveBankAccount(r.Context(), userID, in)
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	JSONSuccess(w, http.StatusOK, res)
}

// AddPayoutAccount handles POST /api/users/me/payout-accounts. The server
// resolves the account name and checks it against the verified legal name.
// Business handles GET and POST /api/users/me/business: the seller's
// CAC-verified business, and checking one.
func (h *PaymentHandler) Business(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	switch r.Method {
	case http.MethodGet:
		JSONSuccess(w, http.StatusOK, map[string]any{"business": h.paymentService.BusinessForUser(userID)})
	case http.MethodPost:
		var in services.VerifyBusinessInput
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			JSONError(w, http.StatusBadRequest, "Invalid request payload")
			return
		}
		business, err := h.paymentService.VerifyBusiness(r.Context(), userID, in)
		switch {
		case errors.Is(err, services.ErrPayoutKYCRequired):
			JSONError(w, http.StatusForbidden, err.Error())
		case errors.Is(err, services.ErrBusinessAlreadyDone), errors.Is(err, services.ErrBusinessInReview):
			JSONError(w, http.StatusConflict, err.Error())
		case err != nil:
			JSONError(w, http.StatusBadRequest, err.Error())
		default:
			JSONSuccess(w, http.StatusCreated, map[string]any{"business": business})
		}
	default:
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
	}
}

func (h *PaymentHandler) AddPayoutAccount(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	var in services.AddPayoutAccountInput
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	method, err := h.paymentService.AddPayoutAccount(r.Context(), userID, in)
	if errors.Is(err, services.ErrPayoutKYCRequired) || errors.Is(err, services.ErrPayoutRecoveryHold) || services.IsStaffRefusal(err) {
		JSONError(w, http.StatusForbidden, err.Error())
		return
	}
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	JSONSuccess(w, http.StatusCreated, method)
}
