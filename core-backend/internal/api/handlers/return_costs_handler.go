package handlers

import (
	"encoding/json"
	"errors"
	"net/http"

	"github.com/google/uuid"

	"core-backend/internal/services"
)

// ReturnCost is GET (buyer or seller) and POST (buyer) on
// /api/disputes/{id}/return-cost: what the buyer paid to send the device
// back when the seller was at fault.
func (h *PaymentHandler) ReturnCost(w http.ResponseWriter, r *http.Request, userID uuid.UUID, rawID string) {
	disputeID, err := uuid.Parse(rawID)
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid dispute ID")
		return
	}
	switch r.Method {
	case http.MethodGet:
		cost, err := h.paymentService.ReturnCostForDispute(disputeID, userID)
		if err != nil {
			writeReturnCostError(w, err)
			return
		}
		var receipts []proofPhoto
		if cost != nil {
			receipts = proofPhotos(h.media, r, cost.ReceiptKeys)
		}
		JSONSuccess(w, http.StatusOK, map[string]any{"returnCost": cost, "receipts": receipts})
	case http.MethodPost:
		var in services.ClaimReturnCostInput
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			JSONError(w, http.StatusBadRequest, "Send the amount and the receipt photo")
			return
		}
		cost, err := h.paymentService.ClaimReturnCost(r.Context(), userID, disputeID, in)
		if err != nil {
			writeReturnCostError(w, err)
			return
		}
		JSONSuccess(w, http.StatusCreated, map[string]any{"returnCost": cost})
	default:
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
	}
}

// AdminReturnCosts is GET /api/admin/return-costs.
func (h *PaymentHandler) AdminReturnCosts(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	items, counts := h.paymentService.ReturnCostsForAdmin(r.Context())
	type row struct {
		services.AdminReturnCost
		Receipts []proofPhoto `json:"receipts"`
	}
	rows := make([]row, len(items))
	for i, it := range items {
		rows[i] = row{it, proofPhotos(h.media, r, it.ReceiptKeys)}
	}
	JSONSuccess(w, http.StatusOK, map[string]any{"items": rows, "counts": counts, "courierCharges": h.paymentService.CourierChargesForAdmin(r.Context())})
}

// DecideReturnCost is POST /api/admin/return-costs/{id}/decide with
// {approve, amount, notes}, and WaiveReturnCost POST .../waive with {notes}.
func (h *PaymentHandler) DecideReturnCost(w http.ResponseWriter, r *http.Request, staffID uuid.UUID, rawID, action string) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	id, err := uuid.Parse(rawID)
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid return cost ID")
		return
	}
	var in services.DecideReturnCostInput
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		JSONError(w, http.StatusBadRequest, "Send a JSON body with your notes")
		return
	}
	var result any
	if action == "waive" {
		result, err = h.paymentService.WaiveReturnCost(staffID, id, in.Notes)
	} else {
		result, err = h.paymentService.DecideReturnCost(r.Context(), staffID, id, in)
	}
	if err != nil {
		writeReturnCostError(w, err)
		return
	}
	JSONSuccess(w, http.StatusOK, result)
}

func writeReturnCostError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, services.ErrReturnCostNotFound), errors.Is(err, services.ErrDisputeNotFound):
		JSONError(w, http.StatusNotFound, err.Error())
	case errors.Is(err, services.ErrNotDisputeParty), errors.Is(err, services.ErrSelfReview):
		JSONError(w, http.StatusForbidden, err.Error())
	case errors.Is(err, services.ErrReturnCostExists), errors.Is(err, services.ErrReturnCostDecided),
		errors.Is(err, services.ErrReturnCostNotAtFault), errors.Is(err, services.ErrReturnCostWaive),
		errors.Is(err, services.ErrReturnCostNoReturn):
		JSONError(w, http.StatusConflict, err.Error())
	default:
		JSONError(w, http.StatusBadRequest, err.Error())
	}
}
