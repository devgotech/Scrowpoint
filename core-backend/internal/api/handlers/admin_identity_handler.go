package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

// AdminIdentityHandler backs the admin identity screen: look a user up, see
// their verification and payout accounts, and review held payout accounts.
type AdminIdentityHandler struct {
	auth     *services.AuthService
	kyc      *services.KYCService
	payments *services.PaymentService
	// deliver sends user emails (recovery decisions); nil skips them.
	deliver func(r *http.Request, msg services.EmailMessage) (bool, error)
	// emailLog backs the email statistics endpoint; nil disables it.
	emailLog *services.EmailLog
}

// WithEmail lets the handler email users about recovery decisions.
func (h *AdminIdentityHandler) WithEmail(deliver func(r *http.Request, msg services.EmailMessage) (bool, error)) *AdminIdentityHandler {
	h.deliver = deliver
	return h
}

func NewAdminIdentityHandler(auth *services.AuthService, kyc *services.KYCService, payments *services.PaymentService) *AdminIdentityHandler {
	return &AdminIdentityHandler{auth: auth, kyc: kyc, payments: payments}
}

// IdentityLookupData is what an admin sees for one user.
type IdentityLookupData struct {
	User           *db.User                `json:"user"`
	KYCHistory     []db.UserVerification   `json:"kycHistory"`
	PayoutAccounts []db.SavedPaymentMethod `json:"payoutAccounts"`
}

// Lookup handles GET /api/admin/identity/lookup?email=...
func (h *AdminIdentityHandler) Lookup(w http.ResponseWriter, r *http.Request) {
	email := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("email")))
	if email == "" {
		JSONError(w, http.StatusBadRequest, "email is required")
		return
	}
	h.auth.Mu.RLock()
	found := h.auth.UsersByEmail[email]
	var user *db.User
	if found != nil {
		snapshot := *found
		user = &snapshot
	}
	h.auth.Mu.RUnlock()
	if user == nil {
		JSONError(w, http.StatusNotFound, "No account uses that email")
		return
	}
	history, _ := h.kyc.GetHistory(r.Context(), user.ID)
	JSONSuccess(w, http.StatusOK, IdentityLookupData{
		User:           user,
		KYCHistory:     history,
		PayoutAccounts: h.payments.PayoutAccountsForUser(user.ID),
	})
}

// PayoutReviews handles GET /api/admin/payout-accounts/review.
func (h *AdminIdentityHandler) PayoutReviews(w http.ResponseWriter, r *http.Request) {
	JSONSuccess(w, http.StatusOK, h.payments.ListPayoutAccountsForReview(r.Context()))
}

// ReviewPayoutAccount handles POST /api/admin/payout-accounts/{id}/review.
func (h *AdminIdentityHandler) ReviewPayoutAccount(w http.ResponseWriter, r *http.Request, adminID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) != 5 {
		JSONError(w, http.StatusNotFound, "Admin endpoint not found")
		return
	}
	methodID, err := uuid.Parse(parts[3])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid payout account ID")
		return
	}
	var req struct {
		Approve bool   `json:"approve"`
		Reason  string `json:"reason"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	method, err := h.payments.ReviewPayoutAccount(r.Context(), adminID, methodID, req.Approve, req.Reason)
	if errors.Is(err, services.ErrPayoutAccountNotFound) {
		JSONError(w, http.StatusNotFound, err.Error())
		return
	}
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, method)
}

// RecoveryRequests handles GET /api/admin/recovery-requests: lost-authenticator
// recovery requests waiting for a decision.
func (h *AdminIdentityHandler) RecoveryRequests(w http.ResponseWriter, r *http.Request) {
	JSONSuccess(w, http.StatusOK, h.auth.ListAccountRecoveries())
}

// ReviewRecoveryRequest handles POST /api/admin/recovery-requests/{id}/review
// {approve, note}.
func (h *AdminIdentityHandler) ReviewRecoveryRequest(w http.ResponseWriter, r *http.Request, adminID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) != 5 {
		JSONError(w, http.StatusNotFound, "Admin endpoint not found")
		return
	}
	requestID, err := uuid.Parse(parts[3])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid recovery request ID")
		return
	}
	var req struct {
		Approve bool   `json:"approve"`
		Note    string `json:"note"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	decision, err := h.auth.ReviewAccountRecovery(adminID, requestID, req.Approve, req.Note)
	if errors.Is(err, services.ErrRecoveryNotReviewing) {
		JSONError(w, http.StatusConflict, err.Error())
		return
	}
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	if decision.IdentityRecheck {
		if _, err := h.kyc.RequestReverification(r.Context(), adminID, decision.UserID,
			"Account recovery: confirm your identity before withdrawals resume"); err != nil {
			JSONError(w, http.StatusInternalServerError, "Recovery approved, but the identity re-check could not be started: "+err.Error())
			return
		}
	}
	if h.deliver != nil {
		template, subject, body := "account_recovery_declined", "Your Scrowpoint account recovery was declined",
			"We couldn't confirm that the recovery request came from you, so two-step sign-in stays on. "+
				"Reason: "+req.Note+"\n\nIf you still have trouble, reply to this email."
		if req.Approve {
			template = "account_recovery_approved"
			subject = "Your Scrowpoint account was recovered"
			body = "Two-step sign-in was removed from your account and all devices were signed out. " +
				"Sign in with your password, then turn two-step sign-in back on under Settings > Security.\n\n" +
				"For your protection, withdrawals and payout account changes are paused until " +
				decision.PayoutHoldUntil.Format(time.RFC1123) + "."
			if decision.IdentityRecheck {
				body += " You'll also need to verify your identity again; it must match the name on your account."
			}
			body += "\n\nIf you didn't ask for this, contact Scrowpoint support immediately."
		}
		_, _ = h.deliver(r, services.EmailMessage{
			Category: services.EmailSecurity, Template: template, To: decision.Email, Subject: subject, Body: body,
		})
	}
	JSONSuccess(w, http.StatusOK, map[string]interface{}{
		"request":         decision.Request,
		"identityRecheck": decision.IdentityRecheck,
		"payoutHoldUntil": decision.PayoutHoldUntil,
	})
}

// WithEmailLog enables GET /api/admin/email-stats.
func (h *AdminIdentityHandler) WithEmailLog(emailLog *services.EmailLog) *AdminIdentityHandler {
	h.emailLog = emailLog
	return h
}

// EmailStats handles GET /api/admin/email-stats?days=30: email sends per
// category, template and result, per day, plus the latest sends (recipients
// masked).
func (h *AdminIdentityHandler) EmailStats(w http.ResponseWriter, r *http.Request) {
	if h.emailLog == nil {
		JSONError(w, http.StatusServiceUnavailable, "Email statistics are not enabled")
		return
	}
	days := 30
	if raw := r.URL.Query().Get("days"); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil || parsed < 1 || parsed > 365 {
			JSONError(w, http.StatusBadRequest, "days must be a number from 1 to 365")
			return
		}
		days = parsed
	}
	JSONSuccess(w, http.StatusOK, h.emailLog.Stats(days))
}
