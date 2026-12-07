package handlers

import (
	"context"
	"net/http"
	"strings"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// MarkReceived is POST /api/orders/{id}/received: the buyer says the item has
// arrived, which starts the 48-hour inspection window.
func (h *EscrowHandler) MarkReceived(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	h.buyerStep(w, r, userID, "received", h.escrowService.MarkReceived,
		"Only an order on its way can be marked as received")
}

// ReleasePayment is POST /api/orders/{id}/release: during the inspection
// window, the buyer says the item is fine and the seller is paid now.
func (h *EscrowHandler) ReleasePayment(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	h.buyerStep(w, r, userID, "release", h.escrowService.BuyerRelease,
		"Payment can only be released while you're checking the item")
}

// buyerStep runs one buyer action on an order and maps its errors to statuses.
func (h *EscrowHandler) buyerStep(
	w http.ResponseWriter,
	r *http.Request,
	userID uuid.UUID,
	action string,
	run func(context.Context, uuid.UUID, uuid.UUID) (*db.Order, error),
	conflictMessage string,
) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) != 4 || parts[1] != "orders" || parts[3] != action {
		JSONError(w, http.StatusBadRequest, "Invalid path. Expected /api/orders/:id/"+action)
		return
	}
	orderID, err := uuid.Parse(parts[2])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid order UUID")
		return
	}

	order, err := run(r.Context(), orderID, userID)
	if err != nil {
		switch {
		case err.Error() == "order not found":
			JSONError(w, http.StatusNotFound, err.Error())
		case strings.HasPrefix(err.Error(), "forbidden"):
			JSONError(w, http.StatusForbidden, "Only the buyer can do this")
		default:
			JSONError(w, http.StatusConflict, conflictMessage)
		}
		return
	}
	JSONSuccess(w, http.StatusOK, order)
}
