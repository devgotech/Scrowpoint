package handlers

import (
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"strings"

	"github.com/google/uuid"

	"core-backend/internal/emails"
	"core-backend/internal/services"
)

// payoutAccountError answers a refused payout account confirmation.
func payoutAccountError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, services.ErrPayoutRecoveryHold):
		JSONError(w, http.StatusForbidden, err.Error())
	case errors.Is(err, services.ErrPayoutAccountNotFound):
		JSONError(w, http.StatusNotFound, err.Error())
	default:
		JSONError(w, http.StatusBadRequest, err.Error())
	}
}

// SendPayoutAccountCode handles POST /api/users/me/payment-methods/{id}/confirm-code:
// emails the account's owner a 6-digit code that confirms one of their new
// payout accounts, so payouts to it don't wait 24 hours. Limited like the
// other emailed codes (per account and per address, per hour).
func (h *PaymentHandler) SendPayoutAccountCode(w http.ResponseWriter, r *http.Request, userID, methodID uuid.UUID) {
	if h.mailer == nil {
		JSONError(w, http.StatusServiceUnavailable, "We can't send emails right now. Payouts to this account start when the hold ends.")
		return
	}
	rules := append(addressRules("code-payout-confirm", r, emailCodesPerAddress, emailCodeWindow),
		limitRule{key: "code-payout-confirm-account:" + userID.String(), max: emailCodesPerAccount, window: emailCodeWindow})
	if ok, wait := h.statementLimiter().take(rules...); !ok {
		writeTooManyAttempts(w, wait)
		return
	}
	code, account, err := h.paymentService.StartPayoutAccountConfirm(userID, methodID)
	if err != nil {
		payoutAccountError(w, err)
		return
	}
	user, err := h.paymentService.AccountOwner(r.Context(), userID)
	if err != nil {
		JSONError(w, http.StatusNotFound, "user not found")
		return
	}
	msg, err := renderEmail("", user.Email, emails.PayoutAccountConfirmCode{Code: code, Account: services.PayoutAccountLabel(account)})
	if err != nil {
		log.Printf("[PAYOUT] render payout account code: %v", err)
		JSONError(w, http.StatusInternalServerError, "We couldn't send the code. Please try again.")
		return
	}
	preview, err := h.mailer.DeliverEmail(r, msg)
	if err != nil {
		JSONError(w, http.StatusBadGateway, "We couldn't send the code. Please try again.")
		return
	}
	response := map[string]string{"message": "We emailed you a code."}
	if preview {
		// Development without email: the code comes back so the flow can be tried.
		response["codePreview"] = code
	}
	JSONSuccess(w, http.StatusOK, response)
}

// ConfirmPayoutAccount handles POST /api/users/me/payment-methods/{id}/confirm {code}:
// with the emailed code, the account is trusted and its hold ends.
func (h *PaymentHandler) ConfirmPayoutAccount(w http.ResponseWriter, r *http.Request, userID, methodID uuid.UUID) {
	var req struct {
		Code string `json:"code"`
	}
	if err := json.NewDecoder(io.LimitReader(r.Body, 1024)).Decode(&req); err != nil || strings.TrimSpace(req.Code) == "" {
		JSONError(w, http.StatusBadRequest, "Enter the code we emailed you")
		return
	}
	account, err := h.paymentService.ConfirmPayoutAccount(userID, methodID, req.Code)
	if err != nil {
		payoutAccountError(w, err)
		return
	}
	JSONSuccess(w, http.StatusOK, account)
}
