package handlers

import (
	"net/http"
	"strings"

	"github.com/google/uuid"

	"core-backend/internal/services"
)

type EscrowHandler struct {
	escrowService *services.EscrowService
}

func NewEscrowHandler(escrowService *services.EscrowService) *EscrowHandler {
	return &EscrowHandler{
		escrowService: escrowService,
	}
}

func (h *EscrowHandler) GetStatus(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) < 4 || parts[3] != "status" {
		JSONError(w, http.StatusBadRequest, "Invalid path. Expected /api/escrow/:orderId/status")
		return
	}

	orderID, err := uuid.Parse(parts[2])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid order UUID")
		return
	}

	status, err := h.escrowService.GetEscrowStatus(r.Context(), orderID, userID)
	if err != nil {
		JSONError(w, http.StatusNotFound, err.Error())
		return
	}

	JSONSuccess(w, http.StatusOK, status)
}

func (h *EscrowHandler) GetLedger(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) < 4 || parts[3] != "ledger" {
		JSONError(w, http.StatusBadRequest, "Invalid path. Expected /api/escrow/:orderId/ledger")
		return
	}

	orderID, err := uuid.Parse(parts[2])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid order UUID")
		return
	}

	ledgerEntries, err := h.escrowService.GetLedger(r.Context(), orderID, userID)
	if err != nil {
		JSONError(w, http.StatusNotFound, err.Error())
		return
	}

	JSONSuccess(w, http.StatusOK, ledgerEntries)
}
