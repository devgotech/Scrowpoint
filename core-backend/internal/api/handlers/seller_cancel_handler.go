package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/services"
)

const maxSellerCancelBytes = 4 << 10

// SellerCancel is POST /api/orders/{id}/seller-cancel with {"reason","note"}:
// the order's seller cancels a paid order they haven't sent. The buyer is
// refunded everything, the seller gets a strike.
func (h *EscrowHandler) SellerCancel(w http.ResponseWriter, r *http.Request, userID uuid.UUID, rawOrderID string) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	orderID, err := uuid.Parse(rawOrderID)
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid order ID")
		return
	}
	var req services.SellerCancelInput
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxSellerCancelBytes)).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	result, err := h.escrowService.SellerCancel(r.Context(), orderID, userID, req)
	if refuseStaff(w, err) {
		return
	}
	if err != nil {
		switch {
		case errors.Is(err, services.ErrSellerCancelReason), errors.Is(err, services.ErrSellerCancelNote):
			JSONError(w, http.StatusBadRequest, err.Error())
		case errors.Is(err, services.ErrNotOrderSeller):
			JSONError(w, http.StatusForbidden, "Only the seller can cancel this order")
		case err.Error() == "order not found":
			JSONError(w, http.StatusNotFound, "Order not found")
		default:
			// Not funds_held any more (sent, disputed, unpaid, already
			// cancelled or settled), or a refund raced this one.
			JSONError(w, http.StatusConflict, "Only a paid order you haven't sent yet can be cancelled. Reload the order to see where it is now.")
		}
		return
	}
	JSONSuccess(w, http.StatusOK, result)
}

// MyStrikes is GET /api/seller/strikes: the seller's own strikes and whether
// their listings are paused.
func (h *EscrowHandler) MyStrikes(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	out, err := h.escrowService.SellerStrikes(r.Context(), userID, time.Now())
	if err != nil {
		JSONError(w, http.StatusNotFound, err.Error())
		return
	}
	// The seller sees that staff removed a strike and why, not which person.
	for i := range out.Strikes {
		out.Strikes[i].RemovedBy = nil
	}
	JSONSuccess(w, http.StatusOK, out)
}

// AdminStrikes is GET /api/admin/users/{id}/strikes (admin, senior mediator).
func (h *EscrowHandler) AdminStrikes(w http.ResponseWriter, r *http.Request, rawUserID string) {
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	sellerID, err := uuid.Parse(rawUserID)
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid user ID")
		return
	}
	out, err := h.escrowService.SellerStrikesForStaff(r.Context(), sellerID, time.Now())
	if err != nil {
		JSONError(w, http.StatusNotFound, err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, out)
}

// AdminRemoveStrike is POST /api/admin/users/{id}/strikes/remove with
// {"strikeId","note"} (admin, senior mediator). Under 3 active strikes, the
// seller's listings are unpaused. Recorded in the staff audit log.
func (h *EscrowHandler) AdminRemoveStrike(w http.ResponseWriter, r *http.Request, staffID uuid.UUID, rawUserID string) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	sellerID, err := uuid.Parse(rawUserID)
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid user ID")
		return
	}
	var req struct {
		StrikeID uuid.UUID `json:"strikeId"`
		Note     string    `json:"note"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxSellerCancelBytes)).Decode(&req); err != nil || req.StrikeID == uuid.Nil {
		JSONError(w, http.StatusBadRequest, "strikeId and note are required")
		return
	}
	if staffID == sellerID {
		JSONError(w, http.StatusForbidden, "You can't remove your own strikes")
		return
	}
	out, err := h.escrowService.RemoveSellerStrike(r.Context(), staffID, sellerID, req.StrikeID, req.Note, time.Now())
	if err != nil {
		switch {
		case errors.Is(err, services.ErrStrikeNote):
			JSONError(w, http.StatusBadRequest, err.Error())
		case errors.Is(err, services.ErrStrikeAlreadyRemoved):
			JSONError(w, http.StatusConflict, err.Error())
		default:
			JSONError(w, http.StatusNotFound, err.Error())
		}
		return
	}
	JSONSuccess(w, http.StatusOK, out)
}
