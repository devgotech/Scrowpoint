package handlers

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/courier"
	"core-backend/internal/db"
	"core-backend/internal/services"
)

// Courier through Scrowpoint (D6): whether it's on, the seller's pickup
// address, live prices at checkout, the courier part of an order, the
// provider's webhook, and the staff list of courier problems. The service
// decides who may see and do what.

const (
	maxCourierBodyBytes  = 8 << 10
	maxCourierWebhookLen = 1 << 20
)

// CourierHandler serves the courier routes.
type CourierHandler struct {
	couriers *services.CourierService
}

// NewCourierHandler returns the courier handler; couriers may be off.
func NewCourierHandler(couriers *services.CourierService) *CourierHandler {
	return &CourierHandler{couriers: couriers}
}

// notSetUp answers 404 when the server has no courier service at all.
func (h *CourierHandler) notSetUp(w http.ResponseWriter) bool {
	if h == nil || h.couriers == nil {
		JSONError(w, http.StatusNotFound, "Courier delivery isn't set up")
		return true
	}
	return false
}

// Status is GET /api/couriers/status: {enabled, provider}. Public, so the
// listing form and checkout know whether to offer it.
func (h *CourierHandler) Status(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	var couriers *services.CourierService
	if h != nil {
		couriers = h.couriers
	}
	JSONSuccess(w, http.StatusOK, map[string]interface{}{
		"enabled":  couriers.AcceptingNew(),
		"provider": couriers.ProviderName(),
	})
}

// Webhook is POST /api/couriers/webhooks/{provider}. The signature is
// checked on the raw body; nothing from the request is logged.
func (h *CourierHandler) Webhook(w http.ResponseWriter, r *http.Request, provider string) {
	if h.notSetUp(w) {
		return
	}
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxCourierWebhookLen))
	if err != nil {
		JSONError(w, http.StatusRequestEntityTooLarge, "Body too large")
		return
	}
	err = h.couriers.HandleWebhook(r.Context(), provider, body, r.Header, time.Now())
	switch {
	case err == nil:
		JSONSuccess(w, http.StatusOK, map[string]bool{"received": true})
	case errors.Is(err, services.ErrCourierOff), errors.Is(err, services.ErrCourierUnknownProvider):
		JSONError(w, http.StatusNotFound, "Not found")
	case errors.Is(err, courier.ErrBadSignature):
		JSONError(w, http.StatusUnauthorized, "Invalid signature")
	case errors.Is(err, courier.ErrStaleWebhook), errors.Is(err, courier.ErrBadWebhook):
		JSONError(w, http.StatusBadRequest, err.Error())
	default:
		// Ask the provider to send it again.
		JSONError(w, http.StatusServiceUnavailable, "Try again later")
	}
}

// PickupAddress is GET or PUT /api/users/me/pickup-address: where the
// courier collects the seller's gadgets. Only the seller sees it.
func (h *CourierHandler) PickupAddress(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	if h.notSetUp(w) {
		return
	}
	switch r.Method {
	case http.MethodGet:
		addr, ok := h.couriers.PickupAddress(userID)
		out := map[string]interface{}{"enabled": h.couriers.AcceptingNew(), "address": nil}
		if ok {
			out["address"] = addr
		}
		JSONSuccess(w, http.StatusOK, out)
	case http.MethodPut:
		var in db.CourierAddress
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxCourierBodyBytes)).Decode(&in); err != nil {
			JSONError(w, http.StatusBadRequest, "Invalid request payload")
			return
		}
		addr, err := h.couriers.SetPickupAddress(r.Context(), userID, in)
		if refuseStaff(w, err) {
			return
		}
		if err != nil {
			JSONError(w, http.StatusBadRequest, err.Error())
			return
		}
		JSONSuccess(w, http.StatusOK, map[string]interface{}{"enabled": h.couriers.AcceptingNew(), "address": addr})
	default:
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
	}
}

// Quote is POST /api/listings/{id}/courier-quotes with the buyer's delivery
// address: live courier prices, kept on the server for their lifetime.
func (h *CourierHandler) Quote(w http.ResponseWriter, r *http.Request, userID uuid.UUID, rawListingID string) {
	if h.notSetUp(w) {
		return
	}
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	listingID, err := uuid.Parse(rawListingID)
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid listing ID")
		return
	}
	var in db.CourierAddress
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxCourierBodyBytes)).Decode(&in); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	view, err := h.couriers.QuoteForListing(r.Context(), userID, listingID, in, time.Now())
	if refuseStaff(w, err) {
		return
	}
	var choiceErr *services.ErrDeliveryChoice
	switch {
	case err == nil:
		JSONSuccess(w, http.StatusOK, view)
	case errors.Is(err, services.ErrCourierOff):
		JSONError(w, http.StatusNotFound, err.Error())
	case errors.As(err, &choiceErr), errors.Is(err, services.ErrCourierNoRoute):
		JSONError(w, http.StatusBadRequest, err.Error())
	case errors.Is(err, services.ErrCourierQuoteLimit):
		JSONError(w, http.StatusTooManyRequests, err.Error())
	case errors.Is(err, services.ErrCourierUnavailable):
		JSONError(w, http.StatusBadGateway, err.Error())
	case err.Error() == "listing not found":
		JSONError(w, http.StatusNotFound, "Listing not found")
	default:
		JSONError(w, http.StatusBadRequest, err.Error())
	}
}

// OrderCourier is GET /api/orders/{id}/courier: the courier, tracking and
// timeline for the buyer, the seller or staff. ?refresh=1 reads the latest
// tracking from the provider first (at most every 2 minutes).
func (h *CourierHandler) OrderCourier(w http.ResponseWriter, r *http.Request, userID uuid.UUID, rawOrderID string) {
	if h.notSetUp(w) {
		return
	}
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	orderID, err := uuid.Parse(rawOrderID)
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid order ID")
		return
	}
	// Check access before calling the provider.
	if _, err := h.couriers.OrderView(r.Context(), orderID, userID); err != nil {
		JSONError(w, http.StatusNotFound, err.Error())
		return
	}
	if r.URL.Query().Get("refresh") == "1" {
		h.couriers.RefreshTracking(r.Context(), orderID, time.Now())
	}
	view, err := h.couriers.OrderView(r.Context(), orderID, userID)
	if err != nil {
		JSONError(w, http.StatusNotFound, err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, view)
}

// AdminIssues is GET /api/admin/couriers: courier orders staff must look at
// (failed bookings, labels not cancelled, returns, late pickups).
func (h *CourierHandler) AdminIssues(w http.ResponseWriter, r *http.Request) {
	if h.notSetUp(w) {
		return
	}
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	view := h.couriers.SwitchView()
	JSONSuccess(w, http.StatusOK, map[string]interface{}{
		"enabled": view.Enabled, "configured": view.Configured, "switchOn": view.SwitchOn,
		"changedBy": view.ChangedBy, "changedAt": view.ChangedAt, "items": h.couriers.Issues(),
	})
}

// AdminResolve is POST /api/admin/couriers/{orderId}/resolve: staff dealt
// with the issue. The body may carry {"note": "..."} (at most 500
// characters); the order keeps who resolved it and the note, and the audit
// log records it.
func (h *CourierHandler) AdminResolve(w http.ResponseWriter, r *http.Request, staffID uuid.UUID, rawOrderID string) {
	if h.notSetUp(w) {
		return
	}
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	orderID, err := uuid.Parse(rawOrderID)
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid order ID")
		return
	}
	var in struct {
		Note string `json:"note"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxCourierBodyBytes)).Decode(&in); err != nil && !errors.Is(err, io.EOF) {
		JSONError(w, http.StatusBadRequest, "Invalid request body")
		return
	}
	if err := h.couriers.ClearIssue(orderID, staffID, in.Note); err != nil {
		if errors.Is(err, services.ErrCourierNoteTooLong) {
			JSONError(w, http.StatusBadRequest, err.Error())
			return
		}
		JSONError(w, http.StatusNotFound, err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, map[string]bool{"resolved": true})
}

// AdminSwitch is POST /api/admin/couriers/switch with {"on": true|false}:
// turns courier delivery through Scrowpoint on or off for new orders. Admins
// only (the router checks). Orders already placed keep working. Nothing from
// the request is logged; the audit log records who and when.
func (h *CourierHandler) AdminSwitch(w http.ResponseWriter, r *http.Request, adminID uuid.UUID, adminName string) {
	if h.notSetUp(w) {
		return
	}
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	var in struct {
		On *bool `json:"on"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxCourierBodyBytes)).Decode(&in); err != nil || in.On == nil {
		JSONError(w, http.StatusBadRequest, "Say whether to turn courier delivery on or off")
		return
	}
	view, err := h.couriers.SetSwitch(r.Context(), *in.On, adminID, adminName, time.Now())
	switch {
	case err == nil:
		JSONSuccess(w, http.StatusOK, map[string]interface{}{
			"enabled": view.Enabled, "configured": view.Configured, "switchOn": view.SwitchOn,
			"changedBy": view.ChangedBy, "changedAt": view.ChangedAt,
		})
	case errors.Is(err, services.ErrCourierNotConfigured):
		JSONError(w, http.StatusConflict, err.Error())
	default:
		JSONError(w, http.StatusInternalServerError, err.Error())
	}
}
