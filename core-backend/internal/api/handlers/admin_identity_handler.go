package handlers

import (
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strconv"
	"strings"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/emails"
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

// Lookup handles GET /api/admin/identity/lookup?email=... The value may be
// the account's email or its ID.
func (h *AdminIdentityHandler) Lookup(w http.ResponseWriter, r *http.Request) {
	email := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("email")))
	if email == "" {
		JSONError(w, http.StatusBadRequest, "email is required")
		return
	}
	accountID, idErr := uuid.Parse(email)
	h.auth.Mu.RLock()
	found := h.auth.UsersByEmail[email]
	if found == nil && idErr == nil {
		found = h.auth.UsersByID[accountID]
	}
	var user *db.User
	if found != nil {
		snapshot := *found
		user = &snapshot
	}
	h.auth.Mu.RUnlock()
	if user == nil {
		if idErr == nil {
			JSONError(w, http.StatusNotFound, "No account has that ID")
			return
		}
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
	if errors.Is(err, services.ErrSelfReview) {
		JSONError(w, http.StatusForbidden, err.Error())
		return
	}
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

// BusinessReviews handles GET /api/admin/business-verifications/review:
// businesses that couldn't be checked with CAC automatically.
func (h *AdminIdentityHandler) BusinessReviews(w http.ResponseWriter, r *http.Request) {
	JSONSuccess(w, http.StatusOK, h.payments.ListBusinessesForReview(r.Context()))
}

// ReviewBusiness handles POST /api/admin/business-verifications/{id}/review
// {approve, businessName, reason}, after the admin checked CAC's public search.
func (h *AdminIdentityHandler) ReviewBusiness(w http.ResponseWriter, r *http.Request, adminID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) != 5 {
		JSONError(w, http.StatusNotFound, "Admin endpoint not found")
		return
	}
	businessID, err := uuid.Parse(parts[3])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid business verification ID")
		return
	}
	var req struct {
		Approve      bool   `json:"approve"`
		BusinessName string `json:"businessName"`
		Reason       string `json:"reason"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	business, err := h.payments.ReviewBusiness(r.Context(), adminID, businessID, req.Approve, req.BusinessName, req.Reason)
	if errors.Is(err, services.ErrSelfReview) {
		JSONError(w, http.StatusForbidden, err.Error())
		return
	}
	if errors.Is(err, services.ErrBusinessReviewMissed) {
		JSONError(w, http.StatusNotFound, err.Error())
		return
	}
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, business)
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
	if errors.Is(err, services.ErrSelfReview) {
		JSONError(w, http.StatusForbidden, err.Error())
		return
	}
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
		var email emails.Email = emails.AccountRecoveryDeclined{Reason: req.Note}
		if req.Approve {
			approved := emails.AccountRecoveryApproved{IdentityRecheck: decision.IdentityRecheck}
			if decision.PayoutHoldUntil != nil {
				approved.PayoutsPausedUntil = *decision.PayoutHoldUntil
			}
			email = approved
		}
		if msg, err := renderEmail("", decision.Email, email); err == nil {
			_, _ = h.deliver(r, msg)
		} else {
			log.Printf("[ADMIN] render %s: %v", email.Name(), err)
		}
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

// UnblockEmail handles POST /api/admin/email-suppressions/remove {"email"}:
// lets an address that bounced or complained get our emails again.
func (h *AdminIdentityHandler) UnblockEmail(w http.ResponseWriter, r *http.Request) {
	if h.emailLog == nil {
		JSONError(w, http.StatusServiceUnavailable, "Email statistics are not enabled")
		return
	}
	var req struct {
		Email string `json:"email"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || strings.TrimSpace(req.Email) == "" {
		JSONError(w, http.StatusBadRequest, "email is required")
		return
	}
	if !h.emailLog.Unsuppress(req.Email) {
		JSONError(w, http.StatusNotFound, "That address isn't blocked")
		return
	}
	JSONSuccess(w, http.StatusOK, map[string]bool{"unblocked": true})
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

// GoogleLinks handles GET /api/admin/google-links: Google links made before
// the same-email rule whose Google email is unknown or differs from the
// account's. Emails are masked.
func (h *AdminIdentityHandler) GoogleLinks(w http.ResponseWriter, r *http.Request) {
	JSONSuccess(w, http.StatusOK, h.auth.GoogleLinkReview())
}
