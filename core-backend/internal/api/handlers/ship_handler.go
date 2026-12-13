package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"

	"core-backend/internal/services"
)

// Limits for the seller's shipping details. They are shown to the buyer and
// put in the order_shipped email, so keep them short and plain.
const (
	maxCarrierLength        = 60
	maxTrackingNumberLength = 64
	maxShipRequestBytes     = 4 << 10
)

// MarkShippedRequest is the body of POST /api/orders/{id}/ship.
type MarkShippedRequest struct {
	Carrier        string `json:"carrier"`
	TrackingNumber string `json:"trackingNumber"`
	// PackingPhotoKeys are private uploads (purpose "shipping_proof") of the
	// device packed, showing its IMEI label or *#06# screen.
	PackingPhotoKeys []string `json:"packingPhotoKeys"`
	// IMEILast4 is the last 4 digits of the IMEI or serial on the device in
	// the box; it must match the listing.
	IMEILast4 string `json:"imeiLast4"`
	// Park is required for park delivery: the parks and the driver.
	Park *services.ParkDetails `json:"park,omitempty"`
}

// MarkShipped lets the listing's seller add courier and tracking to a paid
// order, moving it from funds_held to in_transit (which emails the buyer).
func (h *EscrowHandler) MarkShipped(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) != 4 || parts[1] != "orders" || parts[3] != "ship" {
		JSONError(w, http.StatusBadRequest, "Invalid path. Expected /api/orders/:id/ship")
		return
	}
	orderID, err := uuid.Parse(parts[2])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid order UUID")
		return
	}

	var req MarkShippedRequest
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxShipRequestBytes)).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	// Courier and tracking are required for courier delivery; the service
	// checks that against the order's method. Here they only need to be clean.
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

	order, err := h.escrowService.TransitionToInTransit(r.Context(), orderID, userID, tracking, carrier,
		services.ShipmentProof{PackingPhotoKeys: req.PackingPhotoKeys, IMEILast4: req.IMEILast4, Park: req.Park})
	if err != nil {
		var proofErr *services.ShipmentProofError
		switch {
		case errors.As(err, &proofErr):
			JSONError(w, http.StatusBadRequest, proofErr.Error())
		case errors.Is(err, services.ErrShipDuringCancel):
			JSONError(w, http.StatusConflict, err.Error())
		case err.Error() == "order not found":
			JSONError(w, http.StatusNotFound, err.Error())
		case strings.HasPrefix(err.Error(), "forbidden"):
			JSONError(w, http.StatusForbidden, "Only the seller can mark this order as shipped")
		default:
			JSONError(w, http.StatusConflict, "Only a paid order waiting for shipment can be marked as shipped")
		}
		return
	}

	JSONSuccess(w, http.StatusOK, order)
}

// cleanShippingField trims a field and checks it is present, short enough and
// free of control characters. It returns the cleaned value or an error message.
func cleanShippingField(value, name string, max int) (string, string) {
	value = strings.Join(strings.Fields(value), " ")
	if value == "" {
		return "", name + " is required"
	}
	if utf8.RuneCountInString(value) > max {
		return "", name + " is too long"
	}
	for _, c := range value {
		if !unicode.IsPrint(c) {
			return "", name + " contains invalid characters"
		}
	}
	return value, ""
}

// cleanOptionalShippingField is cleanShippingField for a field that may be
// left empty.
func cleanOptionalShippingField(value, name string, max int) (string, string) {
	if strings.TrimSpace(value) == "" {
		return "", ""
	}
	return cleanShippingField(value, name, max)
}

func isTrackingRune(c rune) bool {
	return (c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') ||
		c == ' ' || c == '-' || c == '_' || c == '/' || c == '.'
}
