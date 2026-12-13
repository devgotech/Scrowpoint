package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

// The private IMEI or serial photo (services/imei_photo.go). It is never on
// a listing response: the seller gets a link with their draft and from
// GET /api/listings/{id}/imei-photo; the buyer (once paid), admins and the
// order's mediators from GET /api/orders/{id}/imei-photo.

// SetMedia gives the listing handler the storage client it needs to link the
// seller's private IMEI photo.
func (h *ListingHandler) SetMedia(media *MediaHandler) { h.media = media }

// imeiPhotoLink is a 5-minute link to an IMEI photo.
type imeiPhotoLink struct {
	URL       string `json:"url"`
	ExpiresIn int    `json:"expiresIn"`
	// Viewer is who is asking: buyer, seller or staff.
	Viewer string `json:"viewer"`
}

// writeImeiPhotoLink answers with a link to key, or 503 when storage can't
// sign one. Never cached: the link is short-lived and private.
func writeImeiPhotoLink(w http.ResponseWriter, r *http.Request, media *MediaHandler, key, viewer string) {
	if media == nil {
		JSONError(w, http.StatusServiceUnavailable, "Photo storage is not configured")
		return
	}
	url, err := media.ImeiPhotoURL(r, key)
	if err != nil {
		JSONError(w, http.StatusServiceUnavailable, "The photo can't be shown right now")
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	JSONSuccess(w, http.StatusOK, imeiPhotoLink{URL: url, ExpiresIn: int(imeiPhotoLinkTTL.Seconds()), Viewer: viewer})
}

// sellerDraftView is the seller's draft with their private IMEI photo.
// Embedding keeps the listing's own fields at the top level.
type sellerDraftView struct {
	*db.Listing
	HasImeiPhoto bool `json:"hasImeiPhoto"`
	// ImeiPhotoURL is a 5-minute link; empty when storage can't sign one.
	ImeiPhotoURL string `json:"imeiPhotoUrl,omitempty"`
}

// draftView adds the seller's IMEI photo to their draft.
func (h *ListingHandler) draftView(r *http.Request, sellerID uuid.UUID, draft *db.Listing) sellerDraftView {
	view := sellerDraftView{Listing: draft}
	if draft == nil {
		return view
	}
	if key := h.listingService.DraftImeiPhotoKey(sellerID); key != "" {
		view.HasImeiPhoto = true
		if h.media != nil {
			if url, err := h.media.ImeiPhotoURL(r, key); err == nil {
				view.ImeiPhotoURL = url
			}
		}
	}
	return view
}

// HandleDraftImeiPhoto is PUT /api/listings/draft/imei-photo (body {"key"}:
// an upload with purpose "imei_photo") and DELETE to remove it.
func (h *ListingHandler) HandleDraftImeiPhoto(w http.ResponseWriter, r *http.Request, sellerID uuid.UUID) {
	switch r.Method {
	case http.MethodPut:
		var in struct {
			Key string `json:"key"`
		}
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			JSONError(w, http.StatusBadRequest, "Invalid request payload")
			return
		}
		_, err := h.listingService.SetDraftImeiPhoto(r.Context(), sellerID, in.Key)
		if refuseStaff(w, err) {
			return
		}
		if err != nil {
			JSONError(w, http.StatusBadRequest, err.Error())
			return
		}
		draft, err := h.listingService.GetOrCreateDraft(r.Context(), sellerID)
		if err != nil {
			JSONError(w, http.StatusInternalServerError, "Could not load the draft")
			return
		}
		view := h.draftView(r, sellerID, draft)
		w.Header().Set("Cache-Control", "no-store")
		JSONSuccess(w, http.StatusOK, map[string]interface{}{"hasImeiPhoto": view.HasImeiPhoto, "imeiPhotoUrl": view.ImeiPhotoURL})
	case http.MethodDelete:
		err := h.listingService.RemoveDraftImeiPhoto(r.Context(), sellerID)
		if refuseStaff(w, err) {
			return
		}
		if errors.Is(err, services.ErrNoImeiPhoto) {
			JSONError(w, http.StatusNotFound, err.Error())
			return
		}
		if err != nil {
			JSONError(w, http.StatusBadRequest, err.Error())
			return
		}
		JSONSuccess(w, http.StatusOK, map[string]string{"message": "IMEI photo removed"})
	default:
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
	}
}

// GetListingImeiPhoto is GET /api/listings/{id}/imei-photo: a link to the
// IMEI photo of one of the caller's own listings. Anyone else's listing
// answers 404, like one that doesn't exist.
func (h *ListingHandler) GetListingImeiPhoto(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) != 4 || parts[1] != "listings" || parts[3] != "imei-photo" {
		JSONError(w, http.StatusBadRequest, "Invalid path. Expected /api/listings/:id/imei-photo")
		return
	}
	listingID, err := uuid.Parse(parts[2])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid listing UUID")
		return
	}
	key, err := h.listingService.ImeiPhotoKeyForSeller(userID, listingID)
	if errors.Is(err, services.ErrNoImeiPhoto) {
		JSONError(w, http.StatusNotFound, err.Error())
		return
	}
	if err != nil {
		JSONError(w, http.StatusNotFound, "listing not found")
		return
	}
	writeImeiPhotoLink(w, r, h.media, key, "seller")
}

// GetOrderImeiPhoto is GET /api/orders/{id}/imei-photo: a link to the IMEI
// photo of the listing the order was made on. For the seller, the buyer once
// they have paid (403 before), an admin, and a mediator who can handle a
// dispute on the order; anyone else gets 404.
func (h *DisputeHandler) GetOrderImeiPhoto(w http.ResponseWriter, r *http.Request, userID uuid.UUID, role db.UserRole) {
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) != 4 || parts[1] != "orders" || parts[3] != "imei-photo" {
		JSONError(w, http.StatusBadRequest, "Invalid path. Expected /api/orders/:id/imei-photo")
		return
	}
	orderID, err := uuid.Parse(parts[2])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid order UUID")
		return
	}
	key, view, err := h.disputeService.ImeiPhotoKeyForOrder(orderID, userID, role)
	switch {
	case err == nil:
	case errors.Is(err, services.ErrImeiPhotoNotYet):
		JSONError(w, http.StatusForbidden, err.Error())
		return
	case errors.Is(err, services.ErrNoImeiPhoto):
		JSONError(w, http.StatusNotFound, err.Error())
		return
	default:
		// Someone else's order looks the same as one that doesn't exist.
		JSONError(w, http.StatusNotFound, "order not found")
		return
	}
	writeImeiPhotoLink(w, r, h.media, key, view.Viewer)
}
