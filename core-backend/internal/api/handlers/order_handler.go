package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

type OrderHandler struct {
	orderService *services.OrderService
	// media turns chat photo keys into short-lived links.
	media *MediaHandler
	// disputes adds each disputed order's case to the order list.
	disputes *services.DisputeService
}

// SetDisputes lets the order list say where each dispute stands and what a
// seller's order means for their money.
func (h *OrderHandler) SetDisputes(d *services.DisputeService) { h.disputes = d }

// orderListItem is an order in the buyer's or seller's order list. Dispute
// is set on disputed orders: the case as the viewer sees it, for the Next
// step (no photos, evidence or notes). SellerMoney is set in the seller's
// list: what the order means for their money.
type orderListItem struct {
	db.Order
	Dispute     *services.DeviceCheckDispute `json:"dispute,omitempty"`
	SellerMoney *services.SellerMoney        `json:"sellerMoney,omitempty"`
}

// SetMedia gives the order handler the storage client it needs to show
// trade-chat photos.
func (h *OrderHandler) SetMedia(media *MediaHandler) { h.media = media }

// withChatPhotoLinks swaps each chat photo's key for a 5-minute link. A
// message saved with a stored URL keeps it only when it points at
// Scrowpoint's own storage; any other link is dropped, so the chat never
// loads an image from another site. A photo that can't be linked right now
// is left without a URL.
func withChatPhotoLinks(media *MediaHandler, r *http.Request, msgs []db.OrderChatMessage) []db.OrderChatMessage {
	for i := range msgs {
		m := &msgs[i]
		switch {
		case m.AttachmentKey != "":
			m.AttachmentURL = ""
			if media != nil {
				if url, err := media.ChatPhotoURL(r, m.AttachmentKey); err == nil {
					m.AttachmentURL = url
				}
			}
		case m.AttachmentURL != "" && !media.ownPublicURL(m.AttachmentURL):
			m.AttachmentURL = ""
			m.AttachmentCaption = ""
		}
	}
	return msgs
}

func NewOrderHandler(orderService *services.OrderService) *OrderHandler {
	return &OrderHandler{
		orderService: orderService,
	}
}

func (h *OrderHandler) GetOrderQuote(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) < 4 || parts[3] != "quote" {
		JSONError(w, http.StatusBadRequest, "Invalid path. Expected /api/orders/:id/quote")
		return
	}

	targetID, err := uuid.Parse(parts[2])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid UUID")
		return
	}

	// An order keeps the fee it was priced at; a listing is priced for this
	// buyer, with any founding or friend discount and their fee credit.
	q := r.URL.Query()
	choice := services.DeliveryChoice{Method: db.FulfillmentMethod(q.Get("delivery")), State: q.Get("state"),
		CourierQuote: q.Get("courierQuote"), CourierRate: q.Get("courierRate")}
	quote, err := h.orderService.QuoteForBuyer(r.Context(), targetID, userID, choice)
	if err != nil {
		if order, oErr := h.orderService.GetOrderByID(r.Context(), targetID, userID); oErr == nil {
			quote, err = services.OrderQuote(*order), nil
		}
	}

	if err != nil {
		JSONError(w, http.StatusNotFound, "Could not compute escrow quote: "+err.Error())
		return
	}

	JSONSuccess(w, http.StatusOK, quote)
}

func (h *OrderHandler) CreateOrder(w http.ResponseWriter, r *http.Request, buyerID uuid.UUID) {
	var req services.CreateOrderInput
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}

	if req.ListingID == uuid.Nil {
		JSONError(w, http.StatusBadRequest, "listingId is required")
		return
	}

	order, err := h.orderService.CreateOrder(r.Context(), buyerID, req)
	if services.IsStaffRefusal(err) {
		JSONError(w, http.StatusForbidden, err.Error())
		return
	}
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	JSONSuccess(w, http.StatusCreated, order)
}

func (h *OrderHandler) ListOrders(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	q := r.URL.Query()
	role := q.Get("role")
	if role == "" {
		role = "buyer"
	}
	status := q.Get("status")
	page, _ := strconv.Atoi(q.Get("page"))
	limit, _ := strconv.Atoi(q.Get("limit"))

	orders, total, err := h.orderService.ListOrders(r.Context(), userID, role, status, page, limit)
	if err != nil {
		JSONError(w, http.StatusInternalServerError, err.Error())
		return
	}

	if page < 1 {
		page = 1
	}
	if limit < 1 {
		limit = 20
	}

	items := make([]orderListItem, len(orders))
	for i, o := range orders {
		items[i].Order = o
		if o.EscrowState == db.EscrowStateDisputed && h.disputes != nil {
			items[i].Dispute = h.disputes.DisputeForParty(r.Context(), o.ID, userID)
		}
		if role == "seller" {
			m := services.SellerMoneyFor(o, items[i].Dispute)
			items[i].SellerMoney = &m
		}
	}

	JSONSuccess(w, http.StatusOK, PaginatedData{
		Items: items,
		Total: total,
		Page:  page,
		Limit: limit,
	})
}

func (h *OrderHandler) GetOrderDetail(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) < 3 {
		JSONError(w, http.StatusBadRequest, "Order ID is required")
		return
	}

	orderID, err := uuid.Parse(parts[2])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid order UUID")
		return
	}

	order, err := h.orderService.GetOrderByID(r.Context(), orderID, userID)
	if err != nil {
		JSONError(w, http.StatusNotFound, err.Error())
		return
	}
	order.ChatPaused = h.orderService.ChatPaused(order.ID, order.EscrowState)

	JSONSuccess(w, http.StatusOK, order)
}

func (h *OrderHandler) GetOrderTracking(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) < 4 || parts[3] != "tracking" {
		JSONError(w, http.StatusBadRequest, "Invalid path. Expected /api/orders/:id/tracking")
		return
	}

	orderID, err := uuid.Parse(parts[2])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid order UUID")
		return
	}

	tracking, err := h.orderService.GetOrderTracking(r.Context(), orderID, userID)
	if err != nil {
		JSONError(w, http.StatusNotFound, err.Error())
		return
	}

	JSONSuccess(w, http.StatusOK, tracking)
}

// GetDeliveryAddress answers GET /api/orders/{id}/delivery-address: the
// buyer's delivery address when the seller arranges the courier. The buyer,
// the seller once it's paid, and admins only (services.ShipToFor).
func (h *OrderHandler) GetDeliveryAddress(w http.ResponseWriter, r *http.Request, userID uuid.UUID, rawOrderID string) {
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	orderID, err := uuid.Parse(rawOrderID)
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid order UUID")
		return
	}
	view, err := h.orderService.ShipToFor(r.Context(), orderID, userID, time.Now())
	switch {
	case err == nil:
	case errors.Is(err, services.ErrShipToNotYet):
		JSONError(w, http.StatusForbidden, err.Error())
		return
	case errors.Is(err, services.ErrNoShipTo):
		JSONError(w, http.StatusNotFound, err.Error())
		return
	case strings.HasPrefix(err.Error(), "forbidden"):
		JSONError(w, http.StatusForbidden, "You can only see the delivery address of your own orders.")
		return
	default:
		JSONError(w, http.StatusNotFound, "Order not found")
		return
	}
	// Personal data: never cached by the browser or a proxy.
	w.Header().Set("Cache-Control", "no-store")
	JSONSuccess(w, http.StatusOK, view)
}

func (h *OrderHandler) ConfirmReceipt(w http.ResponseWriter, r *http.Request, buyerID uuid.UUID) {
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) < 4 || parts[3] != "confirm-receipt" {
		JSONError(w, http.StatusBadRequest, "Invalid path. Expected /api/orders/:id/confirm-receipt")
		return
	}

	orderID, err := uuid.Parse(parts[2])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid order UUID")
		return
	}

	order, err := h.orderService.ConfirmReceipt(r.Context(), orderID, buyerID)
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	JSONSuccess(w, http.StatusOK, order)
}

func (h *OrderHandler) GetReceipt(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) < 4 || parts[3] != "receipt" {
		JSONError(w, http.StatusBadRequest, "Invalid path. Expected /api/orders/:id/receipt")
		return
	}

	orderID, err := uuid.Parse(parts[2])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid order UUID")
		return
	}

	receipt, err := h.orderService.GetReceipt(r.Context(), orderID, userID)
	if err != nil {
		JSONError(w, http.StatusNotFound, err.Error())
		return
	}

	JSONSuccess(w, http.StatusOK, receipt)
}

func (h *OrderHandler) HandleOrderMessages(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) < 4 || parts[3] != "messages" {
		JSONError(w, http.StatusBadRequest, "Invalid path. Expected /api/orders/:id/messages")
		return
	}

	orderIDKey := parts[2]

	if r.Method == http.MethodGet {
		msgs, err := h.orderService.GetOrderMessages(r.Context(), orderIDKey, userID)
		if errors.Is(err, services.ErrOrderChatForbidden) {
			JSONError(w, http.StatusForbidden, err.Error())
			return
		}
		if err != nil {
			JSONError(w, http.StatusBadRequest, err.Error())
			return
		}
		JSONSuccess(w, http.StatusOK, withChatPhotoLinks(h.media, r, msgs))
		return
	}

	if r.Method == http.MethodPost {
		var req services.SendOrderMessageInput
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			JSONError(w, http.StatusBadRequest, "Invalid request payload")
			return
		}

		msg, err := h.orderService.AddOrderMessage(r.Context(), orderIDKey, userID, req)
		if errors.Is(err, services.ErrOrderChatForbidden) {
			JSONError(w, http.StatusForbidden, err.Error())
			return
		}
		if err != nil {
			JSONError(w, http.StatusBadRequest, err.Error())
			return
		}
		JSONSuccess(w, http.StatusCreated, withChatPhotoLinks(h.media, r, []db.OrderChatMessage{*msg})[0])
		return
	}

	JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
}
