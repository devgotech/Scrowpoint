package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/services"
)

// RewardsHandler serves fee credit: a person's own balance, and for admins a
// user's ledger, cancelling credit and the monthly rewards budget check.
type RewardsHandler struct {
	rewards *services.RewardService
}

func NewRewardsHandler(rewards *services.RewardService) *RewardsHandler {
	return &RewardsHandler{rewards: rewards}
}

// MyCredit is GET /api/credits/me: balance, next expiry and the ledger.
func (h *RewardsHandler) MyCredit(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	JSONSuccess(w, http.StatusOK, h.rewards.Balance(userID, time.Now()))
}

// UserCredit is GET /api/admin/users/{id}/credits.
func (h *RewardsHandler) UserCredit(w http.ResponseWriter, r *http.Request, rawID string) {
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	id, err := uuid.Parse(rawID)
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid user ID")
		return
	}
	JSONSuccess(w, http.StatusOK, h.rewards.Balance(id, time.Now()))
}

// CancelCredit is POST /api/admin/users/{id}/credits/cancel with {"reason"}:
// it removes the user's unused credit and records who did it and why.
func (h *RewardsHandler) CancelCredit(w http.ResponseWriter, r *http.Request, rawID string, adminID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	id, err := uuid.Parse(rawID)
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid user ID")
		return
	}
	var req struct {
		Reason string `json:"reason"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	cancelled, err := h.rewards.CancelCredit(id, adminID, req.Reason, time.Now())
	if errors.Is(err, services.ErrSelfReview) {
		JSONError(w, http.StatusForbidden, err.Error())
		return
	}
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, map[string]any{
		"cancelled": cancelled,
		"balance":   h.rewards.Balance(id, time.Now()),
	})
}

// Summary is GET /api/admin/rewards/summary?month=2026-12 (default: this
// month): what rewards cost against fees, to keep them inside the budget.
func (h *RewardsHandler) Summary(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	at := time.Now()
	if month := r.URL.Query().Get("month"); month != "" {
		parsed, err := time.Parse("2006-01", month)
		if err != nil {
			JSONError(w, http.StatusBadRequest, "month must look like 2026-12")
			return
		}
		at = parsed
	}
	JSONSuccess(w, http.StatusOK, h.rewards.Summary(at))
}
