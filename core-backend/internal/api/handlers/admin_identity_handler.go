package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"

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
