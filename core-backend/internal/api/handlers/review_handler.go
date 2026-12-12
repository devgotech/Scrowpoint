package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/google/uuid"

	"core-backend/internal/services"
)

// Seller ratings and reviews (services/reviews.go).

// reviewErrorStatus maps a review error to an HTTP status.
func reviewErrorStatus(err error) int {
	switch {
	case errors.Is(err, services.ErrReviewNotYours), errors.Is(err, services.ErrReviewReplyOwner):
		return http.StatusForbidden
	case errors.Is(err, services.ErrReviewNotFound), errors.Is(err, services.ErrSellerNotFound):
		return http.StatusNotFound
	case errors.Is(err, services.ErrReviewExists), errors.Is(err, services.ErrReviewReplied),
		errors.Is(err, services.ErrReviewNotEnded), errors.Is(err, services.ErrReviewWindow),
		errors.Is(err, services.ErrReviewHidden):
		return http.StatusConflict
	case errors.Is(err, services.ErrReviewRating), errors.Is(err, services.ErrReviewReplyText),
		errors.Is(err, services.ErrReviewContact):
		return http.StatusBadRequest
	}
	if strings.HasPrefix(err.Error(), "forbidden") {
		return http.StatusForbidden
	}
	return http.StatusNotFound
}

// HandleOrderReview serves /api/orders/{id}/review: GET for the order's
// review, POST {rating, comment} for the buyer to write it.
func (h *OrderHandler) HandleOrderReview(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	orderID, err := uuid.Parse(parts[2])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid order UUID")
		return
	}
	switch r.Method {
	case http.MethodGet:
		view, err := h.orderService.OrderReview(r.Context(), orderID, userID)
		if err != nil {
			JSONError(w, reviewErrorStatus(err), err.Error())
			return
		}
		JSONSuccess(w, http.StatusOK, view)
	case http.MethodPost:
		var in services.ReviewInput
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&in); err != nil {
			JSONError(w, http.StatusBadRequest, "Invalid request body")
			return
		}
		review, err := h.orderService.ReviewOrder(r.Context(), orderID, userID, in)
		if err != nil {
			JSONError(w, reviewErrorStatus(err), err.Error())
			return
		}
		JSONSuccess(w, http.StatusCreated, review)
	default:
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
	}
}

// ReplyToReview serves POST /api/orders/{id}/review/reply {text}: the
// seller's one public answer.
func (h *OrderHandler) ReplyToReview(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	orderID, err := uuid.Parse(parts[2])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid order UUID")
		return
	}
	var in struct {
		Text string `json:"text"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16<<10)).Decode(&in); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request body")
		return
	}
	review, err := h.orderService.ReplyToReview(r.Context(), orderID, userID, in.Text)
	if err != nil {
		JSONError(w, reviewErrorStatus(err), err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, review)
}

// SellerReviews serves GET /api/sellers/{id}/reviews?page=N to anyone.
func (h *OrderHandler) SellerReviews(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) != 4 {
		JSONError(w, http.StatusNotFound, "Not found")
		return
	}
	sellerID, err := uuid.Parse(parts[2])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid seller UUID")
		return
	}
	page, _ := strconv.Atoi(r.URL.Query().Get("page"))
	view, err := h.orderService.SellerReviews(r.Context(), sellerID, page)
	if err != nil {
		JSONError(w, reviewErrorStatus(err), err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, view)
}
