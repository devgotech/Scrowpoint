package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/services"
)

// The ship-by deadline (M10 step 3): the seller's one request for 2 more
// days and the buyer's answer, the buyer's cancel once the deadline passed,
// the seller's dated proof within the 24 hours after a cancel, the buyer
// keeping an order that arrived anyway, and the buyer questioning the
// seller's proof. The service checks who may do what, and when.

const maxShipDeadlineBytes = 8 << 10

// shipOrderID checks the method is POST and reads the order ID.
func shipOrderID(w http.ResponseWriter, r *http.Request, rawOrderID string) (uuid.UUID, bool) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return uuid.Nil, false
	}
	orderID, err := uuid.Parse(rawOrderID)
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid order ID")
		return uuid.Nil, false
	}
	return orderID, true
}

// writeShipDeadlineError maps the ship-by errors to statuses. Every message
// is ours and safe to show.
func writeShipDeadlineError(w http.ResponseWriter, err error) {
	if refuseStaff(w, err) {
		return
	}
	var proofErr *services.ShipmentProofError
	switch {
	case errors.As(err, &proofErr):
		JSONError(w, http.StatusBadRequest, proofErr.Error())
	case errors.Is(err, services.ErrShipExtensionReason), errors.Is(err, services.ErrShipExtensionNote),
		errors.Is(err, services.ErrShipObjectionDate):
		JSONError(w, http.StatusBadRequest, err.Error())
	case errors.Is(err, services.ErrNotOrderSeller), errors.Is(err, services.ErrNotOrderBuyer):
		JSONError(w, http.StatusForbidden, err.Error())
	case err.Error() == "order not found":
		JSONError(w, http.StatusNotFound, "Order not found")
	case errors.Is(err, services.ErrShipByNotPassed), errors.Is(err, services.ErrShipCancelState),
		errors.Is(err, services.ErrShipExtensionUsed), errors.Is(err, services.ErrShipExtensionLate),
		errors.Is(err, services.ErrShipExtensionState), errors.Is(err, services.ErrShipExtensionNotPending),
		errors.Is(err, services.ErrShipObjectionState), errors.Is(err, services.ErrShipObjectionLate),
		errors.Is(err, services.ErrShipObjectionDatedAfter), errors.Is(err, services.ErrShipKeepState),
		errors.Is(err, services.ErrShipProofDisputeState):
		JSONError(w, http.StatusConflict, err.Error())
	default:
		JSONError(w, http.StatusConflict, "That can't be done on this order now. Reload the order to see where it is.")
	}
}

// RequestShipExtension is POST /api/orders/{id}/ship-extension with
// {"reason","note"}: the seller asks once, before the deadline, for 2 more
// days.
func (h *EscrowHandler) RequestShipExtension(w http.ResponseWriter, r *http.Request, userID uuid.UUID, rawOrderID string) {
	orderID, ok := shipOrderID(w, r, rawOrderID)
	if !ok {
		return
	}
	var req services.ShipExtensionInput
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxShipDeadlineBytes)).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	order, err := h.escrowService.RequestShipExtension(r.Context(), orderID, userID, req, time.Now())
	if err != nil {
		writeShipDeadlineError(w, err)
		return
	}
	JSONSuccess(w, http.StatusOK, order)
}

// AnswerShipExtension is POST /api/orders/{id}/ship-extension/answer with
// {"accept": true|false}: the buyer's answer.
func (h *EscrowHandler) AnswerShipExtension(w http.ResponseWriter, r *http.Request, userID uuid.UUID, rawOrderID string) {
	orderID, ok := shipOrderID(w, r, rawOrderID)
	if !ok {
		return
	}
	var req struct {
		Accept *bool `json:"accept"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxShipDeadlineBytes)).Decode(&req); err != nil || req.Accept == nil {
		JSONError(w, http.StatusBadRequest, "accept (true or false) is required")
		return
	}
	order, err := h.escrowService.AnswerShipExtension(r.Context(), orderID, userID, *req.Accept, time.Now())
	if err != nil {
		writeShipDeadlineError(w, err)
		return
	}
	JSONSuccess(w, http.StatusOK, order)
}

// ShipCancel is POST /api/orders/{id}/ship-cancel: the buyer's "Cancel and
// refund" once the deadline passed. The order is cancel_pending and the
// money stays held for 24 hours.
func (h *EscrowHandler) ShipCancel(w http.ResponseWriter, r *http.Request, userID uuid.UUID, rawOrderID string) {
	orderID, ok := shipOrderID(w, r, rawOrderID)
	if !ok {
		return
	}
	order, err := h.escrowService.BuyerShipCancel(r.Context(), orderID, userID, time.Now())
	if err != nil {
		writeShipDeadlineError(w, err)
		return
	}
	JSONSuccess(w, http.StatusOK, order)
}

// shipObjectionRequest is the body of POST .../ship-cancel/object.
type shipObjectionRequest struct {
	PhotoKeys      []string `json:"photoKeys"`
	CourierDate    string   `json:"courierDate"`
	Carrier        string   `json:"carrier"`
	TrackingNumber string   `json:"trackingNumber"`
}

// ObjectToShipCancel is POST /api/orders/{id}/ship-cancel/object with
// {"photoKeys","courierDate" (RFC 3339),"carrier","trackingNumber"}: the
// seller's waybill or receipt dated before the cancel, within 24 hours of it.
func (h *EscrowHandler) ObjectToShipCancel(w http.ResponseWriter, r *http.Request, userID uuid.UUID, rawOrderID string) {
	orderID, ok := shipOrderID(w, r, rawOrderID)
	if !ok {
		return
	}
	var req shipObjectionRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxShipDeadlineBytes)).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	courierDate, err := time.Parse(time.RFC3339, req.CourierDate)
	if err != nil {
		JSONError(w, http.StatusBadRequest, services.ErrShipObjectionDate.Error())
		return
	}
	carrier, msg := cleanOptionalShippingField(req.Carrier, "carrier", maxCarrierLength)
	if msg != "" {
		JSONError(w, http.StatusBadRequest, msg)
		return
	}
	tracking, msg := cleanOptionalShippingField(req.TrackingNumber, "trackingNumber", maxTrackingNumberLength)
	if msg != "" {
		JSONError(w, http.StatusBadRequest, msg)
		return
	}
	for _, c := range tracking {
		if !isTrackingRune(c) {
			JSONError(w, http.StatusBadRequest, "trackingNumber may only contain letters, digits, spaces and - _ / .")
			return
		}
	}
	order, err := h.escrowService.ObjectToShipCancel(r.Context(), orderID, userID, services.ShipObjectionInput{
		PhotoKeys: req.PhotoKeys, CourierDate: courierDate, Carrier: carrier, TrackingNumber: tracking,
	}, time.Now())
	if err != nil {
		writeShipDeadlineError(w, err)
		return
	}
	JSONSuccess(w, http.StatusOK, order)
}

// KeepShipCancelledOrder is POST /api/orders/{id}/ship-cancel/keep: the
// buyer got it after the cancel and keeps the order; the inspection starts.
func (h *EscrowHandler) KeepShipCancelledOrder(w http.ResponseWriter, r *http.Request, userID uuid.UUID, rawOrderID string) {
	orderID, ok := shipOrderID(w, r, rawOrderID)
	if !ok {
		return
	}
	order, err := h.escrowService.KeepShipCancelledOrder(r.Context(), orderID, userID, time.Now())
	if err != nil {
		writeShipDeadlineError(w, err)
		return
	}
	JSONSuccess(w, http.StatusOK, order)
}

// DisputeShipProof is POST /api/orders/{id}/ship-cancel/dispute with an
// optional {"note"}: the buyer's "This isn't right" about the seller's proof.
// It opens a "not received" dispute.
func (h *DisputeHandler) DisputeShipProof(w http.ResponseWriter, r *http.Request, userID uuid.UUID, rawOrderID string) {
	orderID, ok := shipOrderID(w, r, rawOrderID)
	if !ok {
		return
	}
	var req services.ShipProofDisputeInput
	if r.ContentLength != 0 {
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxShipDeadlineBytes)).Decode(&req); err != nil {
			JSONError(w, http.StatusBadRequest, "Invalid request payload")
			return
		}
	}
	dispute, err := h.disputeService.DisputeShipProof(r.Context(), orderID, userID, req)
	if err != nil {
		writeShipDeadlineError(w, err)
		return
	}
	JSONSuccess(w, http.StatusCreated, forParty(dispute))
}
