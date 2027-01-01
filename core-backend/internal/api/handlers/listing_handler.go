package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"slices"
	"strconv"
	"strings"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

type ListingHandler struct {
	listingService *services.ListingService
	// media links the seller's private IMEI photo (imei_photo_handler.go).
	media *MediaHandler
}

func NewListingHandler(listingService *services.ListingService) *ListingHandler {
	return &ListingHandler{
		listingService: listingService,
	}
}

func (h *ListingHandler) HandleListings(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	if r.Method == http.MethodGet {
		roleParam := r.URL.Query().Get("role")
		if roleParam == "seller" || strings.HasSuffix(r.URL.Path, "/my-listings") {
			h.getSellerListings(w, r, userID)
			return
		}
		h.searchListings(w, r)
		return
	}

	if r.Method == http.MethodPost {
		h.publishListing(w, r, userID)
		return
	}

	JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
}

func (h *ListingHandler) searchListings(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	minPrice, _ := strconv.ParseFloat(q.Get("minPrice"), 64)
	maxPrice, _ := strconv.ParseFloat(q.Get("maxPrice"), 64)
	page, _ := strconv.Atoi(q.Get("page"))
	limit, _ := strconv.Atoi(q.Get("limit"))

	origin := strings.TrimSpace(q.Get("origin"))
	if origin != "" && !slices.Contains(services.ListingOrigins, origin) {
		JSONError(w, http.StatusBadRequest, "origin isn't a valid filter")
		return
	}
	storage := strings.TrimSpace(q.Get("storage"))
	if len(storage) > 20 {
		JSONError(w, http.StatusBadRequest, "storage isn't a valid filter")
		return
	}
	state := strings.TrimSpace(q.Get("state"))
	if len(state) > 40 {
		JSONError(w, http.StatusBadRequest, "state isn't a valid filter")
		return
	}
	minBattery := 0
	if v := strings.TrimSpace(q.Get("minBattery")); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 || n > 100 {
			JSONError(w, http.StatusBadRequest, "minBattery isn't a valid filter (1 to 100 percent)")
			return
		}
		minBattery = n
	}
	on := func(name string) bool { return q.Get(name) == "true" || q.Get(name) == "1" }
	minRAM := 0
	if v := strings.TrimSpace(q.Get("minRam")); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 || n > 128 {
			JSONError(w, http.StatusBadRequest, "minRam isn't a valid filter (1 to 128 GB)")
			return
		}
		minRAM = n
	}

	filter := services.ListingFilter{
		Origin:       origin,
		State:        state,
		Storage:      storage,
		MinRAM:       minRAM,
		Category:     q.Get("category"),
		Brand:        q.Get("brand"),
		Condition:    db.DeviceCondition(q.Get("condition")),
		MinPrice:     minPrice,
		MaxPrice:     maxPrice,
		Search:       q.Get("search"),
		VerifiedOnly: on("verified"),
		WithVideo:    on("video"),
		NoFaults:     on("noFaults"),
		NoRepairs:    on("noRepairs"),
		MinBattery:   minBattery,
		Warranty:     on("warranty"),
		MeetInPerson: on("meet"),
		Page:         page,
		Limit:        limit,
	}

	items, total, err := h.listingService.SearchListings(r.Context(), filter)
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

	JSONSuccess(w, http.StatusOK, PaginatedData{
		Items: items,
		Total: total,
		Page:  page,
		Limit: limit,
	})
}

func (h *ListingHandler) getSellerListings(w http.ResponseWriter, r *http.Request, sellerID uuid.UUID) {
	listings, err := h.listingService.GetSellerListings(r.Context(), sellerID)
	if err != nil {
		JSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, listings)
}

func (h *ListingHandler) publishListing(w http.ResponseWriter, r *http.Request, sellerID uuid.UUID) {
	liveListing, err := h.listingService.PublishListing(r.Context(), sellerID)
	if refuseStaff(w, err) {
		return
	}
	if err != nil {
		if errors.Is(err, services.ErrSellerNotVerified) || errors.Is(err, services.ErrListingsPaused) {
			JSONError(w, http.StatusForbidden, err.Error())
			return
		}
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	JSONSuccess(w, http.StatusCreated, liveListing)
}

func (h *ListingHandler) HandleDraft(w http.ResponseWriter, r *http.Request, sellerID uuid.UUID) {
	if r.Method == http.MethodGet {
		draft, err := h.listingService.GetOrCreateDraft(r.Context(), sellerID)
		if refuseStaff(w, err) {
			return
		}
		if err != nil {
			JSONError(w, http.StatusInternalServerError, err.Error())
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		JSONSuccess(w, http.StatusOK, h.draftView(r, sellerID, draft))
		return
	}

	if r.Method == http.MethodPost {
		var in services.DraftListingInput
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			JSONError(w, http.StatusBadRequest, "Invalid request payload")
			return
		}

		updatedDraft, err := h.listingService.UpdateDraft(r.Context(), sellerID, in)
		if refuseStaff(w, err) {
			return
		}
		if err != nil {
			JSONError(w, http.StatusBadRequest, err.Error())
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		JSONSuccess(w, http.StatusOK, h.draftView(r, sellerID, updatedDraft))
		return
	}

	if r.Method == http.MethodDelete {
		err := h.listingService.DiscardDraft(r.Context(), sellerID)
		if refuseStaff(w, err) {
			return
		}
		if err != nil {
			JSONError(w, http.StatusInternalServerError, err.Error())
			return
		}
		JSONSuccess(w, http.StatusOK, map[string]string{"message": "Draft discarded"})
		return
	}

	JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
}

func (h *ListingHandler) UploadDraftMedia(w http.ResponseWriter, r *http.Request, sellerID uuid.UUID) {
	var in services.MediaUploadInput
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}

	media, err := h.listingService.AddDraftMedia(r.Context(), sellerID, in)
	if refuseStaff(w, err) {
		return
	}
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	JSONSuccess(w, http.StatusCreated, media)
}

func (h *ListingHandler) DeleteDraftMedia(w http.ResponseWriter, r *http.Request, sellerID uuid.UUID) {
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) < 5 {
		JSONError(w, http.StatusBadRequest, "Media ID is required")
		return
	}

	mediaID, err := uuid.Parse(parts[4])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid media UUID")
		return
	}

	err = h.listingService.DeleteDraftMedia(r.Context(), sellerID, mediaID)
	if refuseStaff(w, err) {
		return
	}
	if err != nil {
		JSONError(w, http.StatusNotFound, err.Error())
		return
	}

	JSONSuccess(w, http.StatusOK, map[string]string{"message": "Media deleted successfully"})
}

func (h *ListingHandler) ReorderDraftMedia(w http.ResponseWriter, r *http.Request, sellerID uuid.UUID) {
	var in services.MediaReorderInput
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}

	err := h.listingService.ReorderDraftMedia(r.Context(), sellerID, in)
	if refuseStaff(w, err) {
		return
	}
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	JSONSuccess(w, http.StatusOK, map[string]string{"message": "Media reordered successfully"})
}

func (h *ListingHandler) HandleSingleListing(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) < 3 {
		JSONError(w, http.StatusBadRequest, "Listing ID is required")
		return
	}

	listingID, err := uuid.Parse(parts[2])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid listing UUID")
		return
	}

	switch r.Method {
	case http.MethodGet:
		listing, err := h.listingService.GetListingByID(r.Context(), listingID)
		if err != nil {
			JSONError(w, http.StatusNotFound, err.Error())
			return
		}
		JSONSuccess(w, http.StatusOK, listing)

	case http.MethodPut:
		var in services.DraftListingInput
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			JSONError(w, http.StatusBadRequest, "Invalid request payload")
			return
		}

		updated, err := h.listingService.UpdateListing(r.Context(), userID, listingID, in)
		if err != nil {
			JSONError(w, http.StatusBadRequest, err.Error())
			return
		}
		JSONSuccess(w, http.StatusOK, updated)

	case http.MethodDelete:
		if err := h.listingService.DeleteListing(r.Context(), userID, listingID); err != nil {
			JSONError(w, http.StatusBadRequest, err.Error())
			return
		}
		JSONSuccess(w, http.StatusOK, map[string]string{"message": "Listing deleted"})

	default:
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
	}
}

// HandleListingVisibility takes one of the seller's listings off the
// marketplace (POST /api/listings/{id}/unpublish) or puts it back
// (POST /api/listings/{id}/relist).
func (h *ListingHandler) HandleListingVisibility(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) != 4 {
		JSONError(w, http.StatusNotFound, "Not found")
		return
	}
	listingID, err := uuid.Parse(parts[2])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid listing UUID")
		return
	}

	switch parts[3] {
	case "unpublish":
		if err := h.listingService.DelistListing(r.Context(), userID, listingID); err != nil {
			JSONError(w, http.StatusBadRequest, err.Error())
			return
		}
		JSONSuccess(w, http.StatusOK, map[string]string{"message": "Listing unpublished"})
	case "relist":
		listing, err := h.listingService.RelistListing(r.Context(), userID, listingID)
		if err != nil {
			status := http.StatusBadRequest
			if errors.Is(err, services.ErrSellerNotVerified) || errors.Is(err, services.ErrListingsPaused) {
				status = http.StatusForbidden
			}
			JSONError(w, status, err.Error())
			return
		}
		JSONSuccess(w, http.StatusOK, listing)
	default:
		JSONError(w, http.StatusNotFound, "Not found")
	}
}

func (h *ListingHandler) HandleSaveListing(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	listingID, err := uuid.Parse(parts[2])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid listing UUID")
		return
	}

	if r.Method == http.MethodPost {
		if err := h.listingService.SaveListing(r.Context(), userID, listingID); err != nil {
			JSONError(w, http.StatusBadRequest, err.Error())
			return
		}
		JSONSuccess(w, http.StatusOK, map[string]string{"message": "Listing saved to favorites"})
		return
	}

	if r.Method == http.MethodDelete {
		if err := h.listingService.UnsaveListing(r.Context(), userID, listingID); err != nil {
			JSONError(w, http.StatusBadRequest, err.Error())
			return
		}
		JSONSuccess(w, http.StatusOK, map[string]string{"message": "Listing removed from favorites"})
		return
	}

	JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
}

func (h *ListingHandler) GetSavedListings(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	saved, err := h.listingService.GetSavedListings(r.Context(), userID)
	if err != nil {
		JSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, saved)
}

func (h *ListingHandler) VerifyIMEI(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}

	var req services.IMEIVerificationInput
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}

	res, err := h.listingService.VerifyIMEI(r.Context(), req)
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	JSONSuccess(w, http.StatusOK, res)
}
