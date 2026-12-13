package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/services"
)

// CancelRequest handles /api/orders/{id}/cancel-request[/{action}]:
//
//	GET                the order's latest cancel request and whether you can ask
//	POST               ask the other side to cancel ({"note"}, optional)
//	POST /accept       the other side agrees: instant full refund, no strike
//	POST /decline      the other side says no
//	POST /withdraw     the asker takes it back
//
// Only the order's buyer and seller; staff accounts are refused.
func (h *EscrowHandler) CancelRequest(w http.ResponseWriter, r *http.Request, userID uuid.UUID, rawOrderID, action string) {
	orderID, err := uuid.Parse(rawOrderID)
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid order ID")
		return
	}
	now := time.Now()
	switch {
	case action == "" && r.Method == http.MethodGet:
		state, err := h.escrowService.MutualCancelState(r.Context(), orderID, userID, now)
		if h.cancelRequestFailed(w, err) {
			return
		}
		JSONSuccess(w, http.StatusOK, state)
	case action == "" && r.Method == http.MethodPost:
		var req struct {
			Note string `json:"note"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxSellerCancelBytes)).Decode(&req); err != nil {
			JSONError(w, http.StatusBadRequest, "Invalid request payload")
			return
		}
		state, err := h.escrowService.RequestMutualCancel(r.Context(), orderID, userID, req.Note, now)
		if h.cancelRequestFailed(w, err) {
			return
		}
		JSONSuccess(w, http.StatusCreated, state)
	case action == "accept" && r.Method == http.MethodPost:
		result, err := h.escrowService.RespondMutualCancel(r.Context(), orderID, userID, true, now)
		if h.cancelRequestFailed(w, err) {
			return
		}
		JSONSuccess(w, http.StatusOK, result)
	case action == "decline" && r.Method == http.MethodPost:
		if _, err := h.escrowService.RespondMutualCancel(r.Context(), orderID, userID, false, now); h.cancelRequestFailed(w, err) {
			return
		}
		JSONSuccess(w, http.StatusOK, map[string]string{"status": "declined"})
	case action == "withdraw" && r.Method == http.MethodPost:
		if err := h.escrowService.WithdrawMutualCancel(r.Context(), orderID, userID, now); h.cancelRequestFailed(w, err) {
			return
		}
		JSONSuccess(w, http.StatusOK, map[string]string{"status": "withdrawn"})
	default:
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
	}
}

// cancelRequestFailed writes the error response for err and reports whether
// there was one.
func (h *EscrowHandler) cancelRequestFailed(w http.ResponseWriter, err error) bool {
	if err == nil {
		return false
	}
	if refuseStaff(w, err) {
		return true
	}
	switch {
	case errors.Is(err, services.ErrCancelRequestNote):
		JSONError(w, http.StatusBadRequest, err.Error())
	case errors.Is(err, services.ErrCancelRequestOwn), errors.Is(err, services.ErrCancelRequestNotYours):
		JSONError(w, http.StatusForbidden, err.Error())
	case errors.Is(err, services.ErrCancelRequestState), errors.Is(err, services.ErrCancelRequestOpen),
		errors.Is(err, services.ErrCancelRequestLimit), errors.Is(err, services.ErrCancelRequestNone):
		JSONError(w, http.StatusConflict, err.Error())
	case err.Error() == "order not found":
		JSONError(w, http.StatusNotFound, "Order not found")
	default:
		// The order moved on (sent, disputed, refunded) while this ran.
		JSONError(w, http.StatusConflict, "This order can't be cancelled by agreement any more. Reload it to see where it is now.")
	}
	return true
}
