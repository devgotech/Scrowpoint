package handlers

import (
	"errors"
	"net/http"
	"strings"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

// SetMedia gives the dispute handler the storage client it needs to show
// shipping-proof photos.
func (h *DisputeHandler) SetMedia(media *MediaHandler) { h.media = media }

// proofPhoto is a shipping-proof photo with a short-lived link to view it.
type proofPhoto struct {
	Key string `json:"key"`
	// URL is empty when storage isn't reachable; the key is still listed so
	// the page can say a photo exists.
	URL string `json:"url,omitempty"`
}

func proofPhotos(media *MediaHandler, r *http.Request, keys []string) []proofPhoto {
	photos := make([]proofPhoto, 0, len(keys))
	for _, key := range keys {
		photo := proofPhoto{Key: key}
		if media != nil {
			if url, err := media.PrivateEvidenceDownloadURL(r, key); err == nil {
				photo.URL = url
			}
		}
		photos = append(photos, photo)
	}
	return photos
}

// evidenceItem is a piece of dispute evidence with a short-lived link to it.
type evidenceItem struct {
	services.DeviceCheckEvidence
	// URL is empty when storage isn't reachable.
	URL string `json:"url,omitempty"`
}

// deviceCheckView is a DeviceCheck with viewable photo links.
type deviceCheckView struct {
	*services.DeviceCheck
	PackingPhotos     []proofPhoto `json:"packingPhotos"`
	WaybillPhotos     []proofPhoto `json:"waybillPhotos"`
	ReturnPhotos      []proofPhoto `json:"returnPhotos"`
	ReturnCheckPhotos []proofPhoto `json:"returnCheckPhotos"`
	AppealPhotos      []proofPhoto `json:"appealPhotos"`
	// Evidence is what the buyer and seller added to the dispute.
	Evidence []evidenceItem `json:"evidence"`
}

func newDeviceCheckView(media *MediaHandler, r *http.Request, check *services.DeviceCheck) deviceCheckView {
	view := deviceCheckView{
		DeviceCheck:       check,
		PackingPhotos:     proofPhotos(media, r, check.PackingPhotoKeys),
		WaybillPhotos:     proofPhotos(media, r, check.WaybillPhotoKeys),
		ReturnPhotos:      []proofPhoto{},
		ReturnCheckPhotos: []proofPhoto{},
		AppealPhotos:      []proofPhoto{},
		Evidence:          []evidenceItem{},
	}
	if d := check.Dispute; d != nil {
		for _, item := range d.Evidence {
			view.Evidence = append(view.Evidence, evidenceItem{DeviceCheckEvidence: item, URL: proofPhotos(media, r, []string{item.MediaKey})[0].URL})
		}
		view.ReturnPhotos = proofPhotos(media, r, d.ReturnPhotoKeys)
		if d.ReturnCheck != nil {
			view.ReturnCheckPhotos = proofPhotos(media, r, d.ReturnCheck.PhotoKeys)
		}
		if d.Appeal != nil {
			view.AppealPhotos = proofPhotos(media, r, d.Appeal.PhotoKeys)
		}
	}
	return view
}

// GetDeviceCheck is GET /api/orders/{id}/device-check: the IMEI or serial
// recorded at listing and at packing, the packing photos, and the return.
// For the buyer, the seller, admins and the assigned mediator.
func (h *DisputeHandler) GetDeviceCheck(w http.ResponseWriter, r *http.Request, userID uuid.UUID, role db.UserRole) {
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) != 4 || parts[1] != "orders" || parts[3] != "device-check" {
		JSONError(w, http.StatusBadRequest, "Invalid path. Expected /api/orders/:id/device-check")
		return
	}
	orderID, err := uuid.Parse(parts[2])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid order UUID")
		return
	}

	check, err := h.disputeService.DeviceCheck(r.Context(), orderID, userID, role)
	if err != nil {
		// Someone else's order looks the same as one that doesn't exist.
		if errors.Is(err, services.ErrNotDisputeParty) {
			JSONError(w, http.StatusNotFound, "order not found")
			return
		}
		JSONError(w, http.StatusNotFound, err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, newDeviceCheckView(h.media, r, check))
}
