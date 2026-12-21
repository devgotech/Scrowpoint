package services

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// ListingFilter narrows the public marketplace. Empty fields don't filter.
type ListingFilter struct {
	Category  string
	Brand     string
	Condition db.DeviceCondition
	// Origin is one of ListingOrigins. Storage is matched whole, ignoring
	// case ("256GB"). MinRAM is in GB and keeps listings whose RAM answer is
	// a number at least that big. Listings without the answer (older ones,
	// or "not sure") are left out only while that filter is set.
	Origin   string
	Storage  string
	MinRAM   int
	MinPrice float64
	MaxPrice float64
	// Search matches listings containing every word, in any of brand, model,
	// storage, colour, SKU or category ("apple 256" finds an Apple 256GB).
	Search string
	// VerifiedOnly keeps listings whose seller is ID-verified and not
	// suspended, the same rule as the seller's "verified" badge.
	VerifiedOnly bool
	// WithVideo keeps listings that have the seller's inspection video.
	WithVideo bool
	// What the seller declared: no faults, never repaired, battery health at
	// least MinBattery percent, a warranty that hasn't ended, and willing to
	// meet in person. Listings without the answer are left out only while
	// that filter is set.
	NoFaults     bool
	NoRepairs    bool
	MinBattery   int
	Warranty     bool
	MeetInPerson bool
	// State keeps listings that ship from this state ("Lagos", "FCT").
	State string
	Page      int
	Limit        int
}

type DraftListingInput struct {
	Category          string               `json:"category"`
	Brand             string               `json:"brand"`
	Model             string               `json:"model"`
	Storage           string               `json:"storage,omitempty"`
	Condition         db.DeviceCondition   `json:"condition"`
	Price             float64              `json:"price"`
	Currency          string               `json:"currency,omitempty"`
	EscrowTerms       string               `json:"escrowTerms"`
	Description       string               `json:"description,omitempty"`
	FulfillmentMethod db.FulfillmentMethod `json:"fulfillmentMethod"`
	Color             string               `json:"color,omitempty"`
	// BatteryHealth is a percentage; nil leaves it unchanged.
	BatteryHealth *int   `json:"batteryHealth,omitempty"`
	IMEI          string `json:"imei,omitempty"`
	LocationCity  string `json:"locationCity,omitempty"`
	LocationState string `json:"locationState,omitempty"`
	// Delivery: the methods the seller accepts, how the buyer pays for
	// delivery, and the fees (naira) when paid at checkout. Nil or empty
	// leaves each unchanged.
	DeliveryMethods       []db.FulfillmentMethod `json:"deliveryMethods,omitempty"`
	DeliveryFeeMode       db.DeliveryFeeMode     `json:"deliveryFeeMode,omitempty"`
	DeliveryFeeSameState  *float64               `json:"deliveryFeeSameState,omitempty"`
	DeliveryFeeOtherState *float64               `json:"deliveryFeeOtherState,omitempty"`
	// Listing details (see listing_specs.go). Empty or nil leaves a value
	// unchanged. A non-nil Faults, Repairs, InTheBox or Specs replaces the
	// whole answer (send [] or {} to clear); WarrantyUntil "" clears it.
	Origin        string            `json:"origin,omitempty"`
	Faults        []string          `json:"faults,omitempty"`
	Repairs       []string          `json:"repairs,omitempty"`
	InTheBox      []string          `json:"inTheBox,omitempty"`
	WarrantyUntil *string           `json:"warrantyUntil,omitempty"`
	Specs         map[string]string `json:"specs,omitempty"`
}

// applyDelivery copies the delivery settings in `in` onto listing, checking
// each. The caller holds s.Mu.
func applyDelivery(listing *db.Listing, in DraftListingInput) error {
	if in.DeliveryMethods != nil {
		seen := map[db.FulfillmentMethod]bool{}
		var methods []db.FulfillmentMethod
		for _, m := range in.DeliveryMethods {
			if !db.ValidFulfillment(m) {
				return errors.New("delivery methods are courier, park delivery and meeting in person")
			}
			if !seen[m] {
				seen[m] = true
				methods = append(methods, m)
			}
		}
		if len(methods) == 0 {
			return errors.New("choose at least one way to deliver the phone")
		}
		listing.DeliveryMethods = methods
		listing.FulfillmentMethod = methods[0]
	}
	if in.DeliveryFeeMode != "" {
		if in.DeliveryFeeMode != db.DeliveryFeeAtCheckout && in.DeliveryFeeMode != db.DeliveryFeeOnCollection && in.DeliveryFeeMode != db.DeliveryFeeCourier {
			return errors.New("choose whether the buyer pays for delivery at checkout or on collection")
		}
		listing.DeliveryFeeMode = in.DeliveryFeeMode
	}
	for _, f := range []struct {
		in  *float64
		out *float64
	}{{in.DeliveryFeeSameState, &listing.DeliveryFeeSameState}, {in.DeliveryFeeOtherState, &listing.DeliveryFeeOtherState}} {
		if f.in == nil {
			continue
		}
		if *f.in < 0 || *f.in > db.MaxDeliveryFee {
			return fmt.Errorf("a delivery fee must be between ₦0 and ₦%s", formatNaira(db.MaxDeliveryFee))
		}
		*f.out = db.RoundToKobo(*f.in)
	}
	return nil
}

// checkDeliveryReady is what a listing needs about delivery before it can go
// live: at least one method, and how delivery is paid unless the only method
// is meeting in person.
func checkDeliveryReady(listing *db.Listing) error {
	methods := listing.Methods()
	if len(methods) == 1 && methods[0] == db.FulfillmentLocalHandoff {
		return nil
	}
	if listing.DeliveryFeeMode == "" {
		return errors.New("choose whether the buyer pays for delivery at checkout or when collecting it")
	}
	if listing.NeedsBuyerState(db.FulfillmentShipping) && listing.LocationState == "" {
		return errors.New("add the state the phone ships from, so buyers get the right delivery fee")
	}
	if listing.DeliveryFeeMode == db.DeliveryFeeCourier && !listing.Accepts(db.FulfillmentShipping) {
		return errors.New("courier delivery through Scrowpoint needs courier as one of the delivery methods")
	}
	return nil
}

// checkCourierChoice: a seller can pick courier delivery through Scrowpoint
// only while it's switched on and they have a pickup address (D6). The
// caller holds s.Mu (the courier check takes no listing lock).
func (s *ListingService) checkCourierChoice(sellerID uuid.UUID, mode db.DeliveryFeeMode) error {
	if mode != db.DeliveryFeeCourier {
		return nil
	}
	if s.courierReady == nil {
		return errors.New("courier delivery through Scrowpoint isn't available right now")
	}
	return s.courierReady(sellerID)
}

// formatNaira writes a whole naira amount with thousands separators.
func formatNaira(v float64) string {
	n := fmt.Sprintf("%.0f", v)
	var out []byte
	for i := range n {
		if i > 0 && (len(n)-i)%3 == 0 {
			out = append(out, ',')
		}
		out = append(out, n[i])
	}
	return string(out)
}

// MinListingPhotos is how many listing photos publishing needs: front, back,
// screen on and ports (or strap). The private IMEI or serial photo is needed
// too and isn't counted here.
const MinListingPhotos = 4

// MaxListingPhotos caps the photos on one listing.
const MaxListingPhotos = 10

// ListingPhotoFolder is the storage folder for listing photos in the public
// bucket: listing_photos/<seller id>/<random id>.jpg.
const ListingPhotoFolder = "listing_photos"

// ListingVideoFolder is the storage folder for inspection videos in the
// public bucket: listing_videos/<seller id>/<random id>.mp4 or .webm.
const ListingVideoFolder = "listing_videos"

// An inspection video is recorded on the sell page and lasts 30 to 90
// seconds. A listing has at most one; it is optional.
const (
	MinListingVideoSeconds = 30
	MaxListingVideoSeconds = 90
)

type MediaUploadInput struct {
	MediaURL  string `json:"mediaUrl"`
	MediaType string `json:"mediaType"`
	SortOrder int    `json:"sortOrder"`
	// DurationSec is a video's length in seconds.
	DurationSec int `json:"durationSec,omitempty"`
}

type MediaReorderInput struct {
	MediaOrder []uuid.UUID `json:"mediaOrder"`
}

type ListingService struct {
	Mu             sync.RWMutex
	ListingsByID   map[uuid.UUID]*db.Listing
	DraftsBySeller map[uuid.UUID]*db.Listing
	MediaByListing map[uuid.UUID][]*db.ListingMedia
	SavedListings  map[uuid.UUID]map[uuid.UUID]time.Time
	AuthService    *AuthService
	// MediaJobs, when set, gets a job for each new video (poster, smaller
	// copy, measured length).
	MediaJobs *MediaJobQueue
	// MediaBaseURL is the public address of the media bucket (CDN_BASE_URL).
	// Listing photos must be served from it, from the seller's own folder.
	MediaBaseURL string
	// courierReady says whether a seller can offer courier delivery through
	// Scrowpoint (set by NewCourierService; nil means it's off).
	courierReady func(sellerID uuid.UUID) error
	// imeiPhotos is each listing's private IMEI or serial photo
	// (imei_photo/<seller>/<uuid>.jpg), by listing ID. Kept apart from the
	// listings so no listing response can carry it (imei_photo.go).
	imeiPhotos map[uuid.UUID]string
}

// ErrSellerNotVerified blocks publishing until the seller passes SmileID KYC.
var ErrSellerNotVerified = errors.New("complete identity verification (SmileID KYC) before publishing a listing")

func NewListingService(authService *AuthService) *ListingService {
	return &ListingService{
		ListingsByID:   make(map[uuid.UUID]*db.Listing),
		DraftsBySeller: make(map[uuid.UUID]*db.Listing),
		MediaByListing: make(map[uuid.UUID][]*db.ListingMedia),
		SavedListings:  make(map[uuid.UUID]map[uuid.UUID]time.Time),
		imeiPhotos:     make(map[uuid.UUID]string),
		AuthService:    authService,
		MediaBaseURL:   strings.TrimRight(strings.TrimSpace(os.Getenv("CDN_BASE_URL")), "/"),
	}
}

// listingPhotoPrefix is where a seller's photos must live.
func (s *ListingService) listingPhotoPrefix(sellerID uuid.UUID) string {
	return fmt.Sprintf("%s/%s/%s/", s.MediaBaseURL, ListingPhotoFolder, sellerID)
}

// validDeviceNumber reports whether a cleaned IMEI or serial number has a
// plausible shape: 7 to 17 letters and digits. That covers a 15-digit IMEI
// and serials from 7 characters (a Dell Service Tag) to 17. Whether a
// 15-digit IMEI's check digit is right is tested separately.
func validDeviceNumber(clean string) bool {
	if len(clean) < 7 || len(clean) > 17 {
		return false
	}
	for _, ch := range clean {
		if !(ch >= '0' && ch <= '9' || ch >= 'A' && ch <= 'Z') {
			return false
		}
	}
	return true
}

// normalizeIMEI removes spaces and dashes and upper-cases serial numbers.
func normalizeIMEI(raw string) string {
	clean := strings.ToUpper(strings.TrimSpace(raw))
	clean = strings.ReplaceAll(clean, " ", "")
	return strings.ReplaceAll(clean, "-", "")
}

// publicListing is a listing as buyers see it: no full IMEI, and only the
// seller's public profile.
// matchesAllTerms reports whether every search word appears somewhere in the
// listing's searchable text.
func matchesAllTerms(l *db.Listing, terms []string) bool {
	text := strings.ToLower(strings.Join([]string{l.Brand, l.Model, l.Storage, l.Color, l.SKU, l.Category}, " "))
	for _, term := range terms {
		if !strings.Contains(text, term) {
			return false
		}
	}
	return true
}

// sellerSuspended reports whether a listing's seller is suspended, or has
// their listings paused after 3 cancelled orders in 90 days. Either way
// their listings are off the marketplace and can't be bought.
func (s *ListingService) sellerSuspended(ctx context.Context, sellerID uuid.UUID) bool {
	seller, err := s.AuthService.GetUserByID(ctx, sellerID)
	return err == nil && (seller.IsSuspended || seller.ListingsPausedAt != nil)
}

// ErrListingsPaused: the seller cancelled 3 paid orders in 90 days, so they
// can't put listings on sale until staff review it.
var ErrListingsPaused = errors.New("your listings are paused because you cancelled 3 paid orders in 90 days; our team will review it, so reply to the email we sent if you need to explain")

func (s *ListingService) publicListing(ctx context.Context, l *db.Listing) db.Listing {
	item := l.PublicCopy()
	item.Media = s.getMediaListLocked(l.ID)
	item.Seller = nil
	if seller, err := s.AuthService.GetUserByID(ctx, l.SellerID); err == nil {
		item.Seller = db.NewPublicSeller(seller)
	}
	return item
}

func (s *ListingService) GetOrCreateDraft(ctx context.Context, sellerID uuid.UUID) (*db.Listing, error) {
	if s.AuthService != nil && s.AuthService.userIsStaff(sellerID) {
		return nil, ErrStaffCannotTrade
	}
	s.Mu.Lock()
	defer s.Mu.Unlock()

	draft, exists := s.DraftsBySeller[sellerID]
	if exists && draft.Status == db.ListingDraft {
		draft.Media = s.getMediaListLocked(draft.ID)
		return draft, nil
	}

	now := time.Now()
	newDraft := &db.Listing{
		ID:       uuid.New(),
		SellerID: sellerID,
		Category: "smartphone",
		Brand:    "",
		Model:    "",
		SKU:      "",
		// No condition until the seller chooses one: buyers rely on it, so it
		// is never assumed. Publishing requires a valid choice.
		Condition:         "",
		Price:             0.00,
		Currency:          "NGN",
		EscrowTerms:       "Standard 48-hour inspection period upon delivery confirmation. 100% refund on verified defects.",
		Description:       "",
		Status:            db.ListingDraft,
		FulfillmentMethod: db.FulfillmentShipping,
		CreatedAt:         now,
		UpdatedAt:         now,
	}

	s.DraftsBySeller[sellerID] = newDraft
	s.ListingsByID[newDraft.ID] = newDraft
	newDraft.Media = []db.ListingMedia{}

	return newDraft, nil
}

func (s *ListingService) UpdateDraft(ctx context.Context, sellerID uuid.UUID, in DraftListingInput) (*db.Listing, error) {
	draft, err := s.GetOrCreateDraft(ctx, sellerID)
	if err != nil {
		return nil, err
	}

	s.Mu.Lock()
	defer s.Mu.Unlock()

	// Check the details first, against the category the draft will have, so a
	// bad answer changes nothing. The category only picks the table.
	category := draft.Category
	if in.Category != "" {
		category = strings.ToLower(strings.TrimSpace(in.Category))
	}
	details, err := resolveListingDetails(category, in)
	if err != nil {
		return nil, err
	}

	if in.Category != "" {
		draft.Category = category
	}
	details.apply(draft, category)
	if in.Brand != "" {
		draft.Brand = strings.TrimSpace(in.Brand)
	}
	if in.Model != "" {
		draft.Model = strings.TrimSpace(in.Model)
	}
	if in.Condition != "" {
		draft.Condition = in.Condition
	}
	if in.Price >= 0 {
		draft.Price = in.Price
	}
	if in.Currency != "" {
		draft.Currency = in.Currency
	}
	if in.EscrowTerms != "" {
		draft.EscrowTerms = in.EscrowTerms
	}
	if in.Description != "" {
		draft.Description = in.Description
	}
	if in.FulfillmentMethod != "" {
		draft.FulfillmentMethod = in.FulfillmentMethod
	}
	if in.Storage != "" {
		draft.Storage = strings.TrimSpace(in.Storage)
	}
	if in.Color != "" {
		draft.Color = strings.TrimSpace(in.Color)
	}
	if in.BatteryHealth != nil {
		if *in.BatteryHealth < 0 || *in.BatteryHealth > 100 {
			return nil, errors.New("battery health must be between 0 and 100")
		}
		draft.BatteryHealth = *in.BatteryHealth
	}
	if in.IMEI != "" {
		imei := normalizeIMEI(in.IMEI)
		if !validDeviceNumber(imei) {
			return nil, errors.New("enter the 15-digit IMEI or the device's serial number (7 to 17 letters and digits)")
		}
		draft.IMEI = imei
		draft.IMEILast4 = imei[len(imei)-4:]
		// A 15-digit IMEI carries a check digit; serial numbers have none.
		draft.IMEIVerified = len(imei) == 15 && validateLuhn15(imei)
	}
	if in.LocationCity != "" {
		draft.LocationCity = strings.TrimSpace(in.LocationCity)
	}
	if in.LocationState != "" {
		draft.LocationState = strings.TrimSpace(in.LocationState)
	}
	if in.DeliveryFeeMode != "" && in.DeliveryFeeMode != draft.DeliveryFeeMode {
		if err := s.checkCourierChoice(sellerID, in.DeliveryFeeMode); err != nil {
			return nil, err
		}
	}
	if err := applyDelivery(draft, in); err != nil {
		return nil, err
	}

	storage := draft.Storage
	if storage == "" {
		storage = "STD"
	}
	draft.SKU = db.GenerateSKU(draft.Category, draft.Brand, draft.Model, storage, draft.Condition)
	draft.UpdatedAt = time.Now()
	draft.Media = s.getMediaListLocked(draft.ID)

	return draft, nil
}

func (s *ListingService) AddDraftMedia(ctx context.Context, sellerID uuid.UUID, in MediaUploadInput) (*db.ListingMedia, error) {
	draft, err := s.GetOrCreateDraft(ctx, sellerID)
	if err != nil {
		return nil, err
	}

	if in.MediaURL == "" {
		return nil, errors.New("mediaUrl is required")
	}
	if s.MediaBaseURL == "" {
		return nil, errors.New("photo storage is not configured")
	}
	if in.MediaType == "video" {
		s.Mu.Lock()
		defer s.Mu.Unlock()
		return s.setVideoLocked(draft.ID, sellerID, in)
	}
	// Only photos this seller uploaded through /api/media (checked there for
	// type, size and location data) can be attached.
	prefix := s.listingPhotoPrefix(sellerID)
	name := strings.TrimPrefix(in.MediaURL, prefix)
	if !strings.HasPrefix(in.MediaURL, prefix) || strings.ContainsAny(name, "/\\?#") || !strings.HasSuffix(name, ".jpg") {
		return nil, errors.New("upload photos through the listing photo uploader")
	}
	if _, err := uuid.Parse(strings.TrimSuffix(name, ".jpg")); err != nil {
		return nil, errors.New("upload photos through the listing photo uploader")
	}

	s.Mu.Lock()
	defer s.Mu.Unlock()

	mediaType := in.MediaType
	if mediaType == "" {
		mediaType = "photo"
	}
	if mediaType != "photo" {
		return nil, errors.New("only photos can be added to a listing")
	}

	currentMedia := s.MediaByListing[draft.ID]
	active := 0
	for _, m := range currentMedia {
		if m.DeletedAt == nil && m.MediaType != "video" {
			if m.MediaURL == in.MediaURL {
				return nil, errors.New("this photo is already on the listing")
			}
			active++
		}
	}
	if active >= MaxListingPhotos {
		return nil, fmt.Errorf("a listing can have at most %d photos", MaxListingPhotos)
	}
	sortOrder := in.SortOrder
	if sortOrder == 0 {
		sortOrder = len(currentMedia) + 1
	}

	now := time.Now()
	media := &db.ListingMedia{
		ID:        uuid.New(),
		ListingID: draft.ID,
		MediaURL:  in.MediaURL,
		MediaType: mediaType,
		SortOrder: sortOrder,
		CreatedAt: now,
		UpdatedAt: now,
	}

	s.MediaByListing[draft.ID] = append(s.MediaByListing[draft.ID], media)
	return media, nil
}

func (s *ListingService) DeleteDraftMedia(ctx context.Context, sellerID uuid.UUID, mediaID uuid.UUID) error {
	draft, err := s.GetOrCreateDraft(ctx, sellerID)
	if err != nil {
		return err
	}

	s.Mu.Lock()
	defer s.Mu.Unlock()

	list := s.MediaByListing[draft.ID]
	var updated []*db.ListingMedia
	found := false

	for _, m := range list {
		if m.ID == mediaID {
			found = true
			continue
		}
		updated = append(updated, m)
	}

	if !found {
		return errors.New("media item not found in draft")
	}

	s.MediaByListing[draft.ID] = updated
	return nil
}

func (s *ListingService) ReorderDraftMedia(ctx context.Context, sellerID uuid.UUID, in MediaReorderInput) error {
	draft, err := s.GetOrCreateDraft(ctx, sellerID)
	if err != nil {
		return err
	}

	s.Mu.Lock()
	defer s.Mu.Unlock()

	list := s.MediaByListing[draft.ID]
	mediaMap := make(map[uuid.UUID]*db.ListingMedia)
	for _, m := range list {
		mediaMap[m.ID] = m
	}

	var reordered []*db.ListingMedia
	placed := make(map[uuid.UUID]bool)
	for idx, id := range in.MediaOrder {
		if m, exists := mediaMap[id]; exists && m.MediaType != "video" && !placed[id] {
			m.SortOrder = idx + 1
			m.UpdatedAt = time.Now()
			reordered = append(reordered, m)
			placed[id] = true
		}
	}
	// The video, and anything the new order left out, stay on the draft.
	for _, m := range list {
		if !placed[m.ID] {
			reordered = append(reordered, m)
		}
	}

	s.MediaByListing[draft.ID] = reordered
	return nil
}

func (s *ListingService) PublishListing(ctx context.Context, sellerID uuid.UUID) (*db.Listing, error) {
	draft, err := s.GetOrCreateDraft(ctx, sellerID)
	if err != nil {
		return nil, err
	}

	s.Mu.Lock()
	defer s.Mu.Unlock()

	media := s.getMediaListLocked(draft.ID)
	photos := 0
	for _, m := range media {
		if m.MediaType != "video" {
			photos++
		}
	}
	if photos < MinListingPhotos {
		return nil, fmt.Errorf("add at least %d photos of the gadget before publishing: front, back, screen and ports", MinListingPhotos)
	}
	if s.imeiPhotoLocked(draft.ID) == "" {
		return nil, errors.New("add the private photo of the gadget's IMEI or serial number before publishing")
	}

	if draft.Brand == "" || draft.Model == "" {
		return nil, errors.New("brand and model are required to publish")
	}

	if !validCondition(draft.Condition) {
		return nil, errors.New("choose the gadget's condition")
	}
	if strings.TrimSpace(draft.Storage) == "" {
		return nil, errors.New("choose the gadget's storage size")
	}

	if draft.Price <= 0 {
		return nil, errors.New("price must be greater than zero")
	}
	if draft.IMEI == "" {
		return nil, errors.New("add the device's IMEI or serial number")
	}
	if draft.LocationCity == "" {
		return nil, errors.New("add the city the device ships from")
	}
	if strings.TrimSpace(draft.LocationState) == "" {
		return nil, errors.New("choose the state the gadget ships from")
	}

	seller, err := s.AuthService.GetUserByID(ctx, sellerID)
	if err != nil {
		return nil, err
	}
	// Only identity-verified accounts can sell: buyers rely on SmileID KYC to
	// trust the counterparty, so the check lives here, not just in the UI.
	if seller.IsSuspended {
		return nil, ErrSellerNotVerified
	}
	if seller.KYCStatus != db.KYCApproved {
		return nil, ErrSellerNotVerified
	}
	if seller.ListingsPausedAt != nil {
		return nil, ErrListingsPaused
	}
	if err := checkDeliveryReady(draft); err != nil {
		return nil, err
	}
	if err := s.checkCourierChoice(sellerID, draft.DeliveryFeeMode); err != nil {
		return nil, err
	}
	if err := checkListingDetailsForPublish(*draft); err != nil {
		return nil, err
	}

	if s.gadgetAlreadyListedLocked(draft) {
		return nil, ErrGadgetAlreadyListed
	}

	if draft.SKU == "" || strings.HasPrefix(draft.SKU, "--") {
		draft.SKU = db.GenerateSKU(draft.Category, draft.Brand, draft.Model, "STD", draft.Condition)
	}

	now := time.Now()
	draft.Status = db.ListingLive
	draft.UpdatedAt = now
	draft.Seller = db.NewPublicSeller(seller)
	draft.Media = media

	delete(s.DraftsBySeller, sellerID)
	return draft, nil
}

func (s *ListingService) GetListingByID(ctx context.Context, id uuid.UUID) (*db.Listing, error) {
	s.Mu.RLock()
	defer s.Mu.RUnlock()

	listing, exists := s.ListingsByID[id]
	if !exists || listing.DeletedAt != nil {
		return nil, errors.New("listing not found")
	}

	listingCopy := s.publicListing(ctx, listing)
	return &listingCopy, nil
}

// matchesDeclared applies the filters on what the seller declared. month is
// the current one in Lagos ("2026-12"): a warranty lasts to the end of its month.
func matchesDeclared(l *db.Listing, f ListingFilter, month string) bool {
	switch {
	case f.NoFaults && !onlyNone(l.Faults),
		f.NoRepairs && !onlyNone(l.Repairs),
		f.MinBattery > 0 && l.BatteryHealth < f.MinBattery,
		f.Warranty && l.WarrantyUntil < month,
		f.MeetInPerson && !l.Accepts(db.FulfillmentLocalHandoff):
		return false
	}
	return true
}

// onlyNone reports whether the seller answered "none" (not merely nothing).
func onlyNone(answers []string) bool {
	return len(answers) == 1 && answers[0] == "none"
}

func hasVideo(media []db.ListingMedia) bool {
	for _, m := range media {
		if m.MediaType == "video" {
			return true
		}
	}
	return false
}

func (s *ListingService) SearchListings(ctx context.Context, filter ListingFilter) ([]db.Listing, int, error) {
	s.Mu.RLock()
	defer s.Mu.RUnlock()

	results := []db.Listing{}
	terms := strings.Fields(strings.ToLower(filter.Search))
	month := time.Now().In(lagos).Format("2006-01")

	for _, l := range s.ListingsByID {
		if l.Status != db.ListingLive || l.DeletedAt != nil {
			continue
		}

		if filter.Category != "" && !strings.EqualFold(l.Category, filter.Category) {
			continue
		}

		if filter.Brand != "" && !strings.EqualFold(strings.TrimSpace(l.Brand), strings.TrimSpace(filter.Brand)) {
			continue
		}

		if filter.Condition != "" && l.Condition != filter.Condition {
			continue
		}

		if !matchesDeclared(l, filter, month) {
			continue
		}

		if filter.State != "" && !db.SameState(l.LocationState, filter.State) {
			continue
		}

		if filter.Origin != "" && l.Origin != filter.Origin {
			continue
		}

		if filter.Storage != "" && !strings.EqualFold(strings.TrimSpace(l.Storage), strings.TrimSpace(filter.Storage)) {
			continue
		}

		if filter.MinRAM > 0 {
			ram, err := strconv.ParseFloat(strings.TrimSpace(l.Specs["ram"]), 64)
			if err != nil || ram < float64(filter.MinRAM) {
				continue
			}
		}

		if filter.MinPrice > 0 && l.Price < filter.MinPrice {
			continue
		}

		if filter.MaxPrice > 0 && l.Price > filter.MaxPrice {
			continue
		}

		if len(terms) > 0 && !matchesAllTerms(l, terms) {
			continue
		}

		// A suspended seller's listings leave the marketplace until an
		// admin reinstates them; they stay live, so they come back then.
		if s.sellerSuspended(ctx, l.SellerID) {
			continue
		}

		item := s.publicListing(ctx, l)
		if filter.VerifiedOnly && (item.Seller == nil || !item.Seller.Verified) {
			continue
		}
		if filter.WithVideo && !hasVideo(item.Media) {
			continue
		}
		results = append(results, item)
	}

	sort.Slice(results, func(i, j int) bool {
		return results[i].CreatedAt.After(results[j].CreatedAt)
	})

	total := len(results)
	page := filter.Page
	if page < 1 {
		page = 1
	}
	limit := filter.Limit
	if limit < 1 || limit > 100 {
		limit = 20
	}

	start := (page - 1) * limit
	if start > total {
		return []db.Listing{}, total, nil
	}

	end := start + limit
	if end > total {
		end = total
	}

	return results[start:end], total, nil
}

func (s *ListingService) GetSellerListings(ctx context.Context, sellerID uuid.UUID) ([]db.Listing, error) {
	s.Mu.RLock()
	defer s.Mu.RUnlock()

	var sellerListings []db.Listing
	for _, l := range s.ListingsByID {
		if l.SellerID == sellerID && l.DeletedAt == nil {
			itemCopy := *l
			itemCopy.Media = s.getMediaListLocked(l.ID)
			sellerListings = append(sellerListings, itemCopy)
		}
	}

	sort.Slice(sellerListings, func(i, j int) bool {
		a, b := sellerListings[i], sellerListings[j]
		if !a.CreatedAt.Equal(b.CreatedAt) {
			return a.CreatedAt.After(b.CreatedAt)
		}
		return a.ID.String() < b.ID.String()
	})

	return sellerListings, nil
}

// sellerListingLocked finds one of the seller's listings for a change.
// The caller holds s.Mu.
func (s *ListingService) sellerListingLocked(sellerID, listingID uuid.UUID) (*db.Listing, error) {
	listing, exists := s.ListingsByID[listingID]
	if !exists || listing.DeletedAt != nil || listing.Status == db.ListingDraft {
		return nil, errors.New("listing not found")
	}
	if listing.SellerID != sellerID {
		return nil, errors.New("forbidden: you do not own this listing")
	}
	return listing, nil
}

// checkListingVideo accepts only a video this seller uploaded through
// /api/media (checked there for type, size and location data) and a length
// from 30 to 90 seconds.
func (s *ListingService) checkListingVideo(sellerID uuid.UUID, in MediaUploadInput) error {
	if s.MediaBaseURL == "" {
		return errors.New("video storage is not configured")
	}
	prefix := fmt.Sprintf("%s/%s/%s/", s.MediaBaseURL, ListingVideoFolder, sellerID)
	name := strings.TrimPrefix(in.MediaURL, prefix)
	ext := strings.ToLower(path.Ext(name))
	if !strings.HasPrefix(in.MediaURL, prefix) || strings.ContainsAny(name, "/\\?#") || (ext != ".mp4" && ext != ".webm") {
		return errors.New("record the video with the listing video recorder")
	}
	if _, err := uuid.Parse(strings.TrimSuffix(name, ext)); err != nil {
		return errors.New("record the video with the listing video recorder")
	}
	// A second of slack either way: recorders stop a few frames late.
	if in.DurationSec < MinListingVideoSeconds-1 || in.DurationSec > MaxListingVideoSeconds+1 {
		return fmt.Errorf("the video must be %d to %d seconds long", MinListingVideoSeconds, MaxListingVideoSeconds)
	}
	return nil
}

// videoSortOrder keeps the video after every photo in a listing's media.
const videoSortOrder = 1000

// setVideoLocked puts the video on a listing, replacing the one it had.
// The caller holds s.Mu.
func (s *ListingService) setVideoLocked(listingID, sellerID uuid.UUID, in MediaUploadInput) (*db.ListingMedia, error) {
	if err := s.checkListingVideo(sellerID, in); err != nil {
		return nil, err
	}
	duration := in.DurationSec
	if duration > MaxListingVideoSeconds {
		duration = MaxListingVideoSeconds
	}
	now := time.Now()
	video := &db.ListingMedia{
		ID:          uuid.New(),
		ListingID:   listingID,
		MediaURL:    in.MediaURL,
		MediaType:   "video",
		SortOrder:   videoSortOrder,
		DurationSec: duration,
		CreatedAt:   now,
		UpdatedAt:   now,
	}
	kept := []*db.ListingMedia{}
	for _, m := range s.MediaByListing[listingID] {
		if m.MediaType != "video" {
			kept = append(kept, m)
		}
	}
	s.MediaByListing[listingID] = append(kept, video)
	if key := strings.TrimPrefix(in.MediaURL, s.MediaBaseURL+"/"); key != in.MediaURL {
		s.MediaJobs.Enqueue(MediaJobListingVideo, "public", key, listingID, video.ID)
	}
	return video, nil
}

// ApplyVideoResult puts the media service's poster, smaller copy and
// measured length on a listing's video, if it is still the same video.
func (s *ListingService) ApplyVideoResult(job MediaJob, result MediaJobResult) error {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	source := s.MediaBaseURL + "/" + job.SourceKey
	for _, m := range s.MediaByListing[job.OwnerID] {
		if m.ID != job.ItemID {
			continue
		}
		if m.MediaURL != source {
			return errors.New("the video was replaced")
		}
		m.PosterURL = s.MediaBaseURL + "/" + result.PosterKey
		m.PlaybackURL = s.MediaBaseURL + "/" + result.PlaybackKey
		if seconds := int(result.DurationSec + 0.5); seconds > 0 {
			m.DurationSec = seconds
		}
		m.UpdatedAt = time.Now()
		return nil
	}
	return errors.New("the video was removed")
}

// editableListingLocked is one of the seller's published listings that can
// still change: not in an open order, not sold, not taken down.
func (s *ListingService) editableListingLocked(sellerID, listingID uuid.UUID) (*db.Listing, error) {
	listing, err := s.sellerListingLocked(sellerID, listingID)
	if err != nil {
		return nil, err
	}
	switch {
	case listing.Status == db.ListingLocked:
		return nil, ErrListingInEscrow
	case listing.Status == db.ListingSold:
		return nil, ErrListingSold
	case listing.TakenDownAt != nil:
		return nil, errors.New("this listing was taken down and can't be changed")
	}
	return listing, nil
}

// SetListingVideo adds an inspection video to a published listing, or
// replaces its video. Photos stay as published; the video can change because
// it shows the same phone as it is now.
func (s *ListingService) SetListingVideo(_ context.Context, sellerID, listingID uuid.UUID, in MediaUploadInput) (*db.ListingMedia, error) {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	listing, err := s.editableListingLocked(sellerID, listingID)
	if err != nil {
		return nil, err
	}
	video, err := s.setVideoLocked(listing.ID, sellerID, in)
	if err != nil {
		return nil, err
	}
	listing.UpdatedAt = time.Now()
	return video, nil
}

// RemoveListingVideo takes the video off a published listing.
func (s *ListingService) RemoveListingVideo(_ context.Context, sellerID, listingID uuid.UUID) error {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	listing, err := s.editableListingLocked(sellerID, listingID)
	if err != nil {
		return err
	}
	kept := []*db.ListingMedia{}
	found := false
	for _, m := range s.MediaByListing[listing.ID] {
		if m.MediaType == "video" {
			found = true
			continue
		}
		kept = append(kept, m)
	}
	if !found {
		return errors.New("this listing has no video")
	}
	s.MediaByListing[listing.ID] = kept
	listing.UpdatedAt = time.Now()
	return nil
}

// ErrListingInEscrow is returned for a change to a listing a buyer has an
// open order on.
var ErrListingInEscrow = errors.New("a buyer has an open order on this listing; it can't be changed until that order is cancelled or completed")

// ErrListingSold is returned for a change to a sold listing.
var ErrListingSold = errors.New("this gadget has been sold; sold listings stay in your history")

func validCondition(c db.DeviceCondition) bool {
	switch c {
	case db.ConditionMint, db.ConditionGood, db.ConditionFair, db.ConditionSalvage:
		return true
	}
	return false
}

// UpdateListing edits a published listing, live or unpublished. The device
// itself (category, brand, model, IMEI) and its photos stay as published, so
// a buyer's saved listing still describes the same phone. Changes apply to
// new orders; an order keeps the price and delivery fee it was made at.
func (s *ListingService) UpdateListing(ctx context.Context, sellerID, listingID uuid.UUID, in DraftListingInput) (*db.Listing, error) {
	s.Mu.Lock()
	defer s.Mu.Unlock()

	listing, err := s.sellerListingLocked(sellerID, listingID)
	if err != nil {
		return nil, err
	}
	switch listing.Status {
	case db.ListingLocked:
		return nil, ErrListingInEscrow
	case db.ListingSold:
		return nil, ErrListingSold
	}

	updated := *listing
	// The category can't change here; it only picks the table of details.
	details, err := resolveListingDetails(updated.Category, in)
	if err != nil {
		return nil, err
	}
	details.apply(&updated, updated.Category)
	if in.Price < 0 {
		return nil, errors.New("price must be greater than zero")
	}
	if in.Price > 0 {
		updated.Price = in.Price
	}
	if in.Condition != "" {
		if !validCondition(in.Condition) {
			return nil, errors.New("condition must be mint, good, fair or salvage")
		}
		updated.Condition = in.Condition
	}
	if in.EscrowTerms != "" {
		updated.EscrowTerms = in.EscrowTerms
	}
	if v := strings.TrimSpace(in.Description); v != "" {
		updated.Description = v
	}
	if v := strings.TrimSpace(in.Storage); v != "" {
		updated.Storage = v
	}
	if v := strings.TrimSpace(in.Color); v != "" {
		updated.Color = v
	}
	if in.BatteryHealth != nil {
		if *in.BatteryHealth < 0 || *in.BatteryHealth > 100 {
			return nil, errors.New("battery health must be between 0 and 100")
		}
		updated.BatteryHealth = *in.BatteryHealth
	}
	if v := strings.TrimSpace(in.LocationCity); v != "" {
		updated.LocationCity = v
	}
	if v := strings.TrimSpace(in.LocationState); v != "" {
		updated.LocationState = v
	}
	if err := applyDelivery(&updated, in); err != nil {
		return nil, err
	}
	// Only a change to courier is checked: a seller can still edit a listing that
	// already uses it while courier is paused.
	if in.DeliveryFeeMode != "" && in.DeliveryFeeMode != listing.DeliveryFeeMode {
		if err := s.checkCourierChoice(sellerID, in.DeliveryFeeMode); err != nil {
			return nil, err
		}
	}
	// A live listing must stay buyable. Listings published before delivery
	// settings existed are let through until the seller sets them.
	if updated.Status == db.ListingLive && (in.DeliveryMethods != nil || in.DeliveryFeeMode != "") {
		if err := checkDeliveryReady(&updated); err != nil {
			return nil, err
		}
	}

	storage := updated.Storage
	if storage == "" {
		storage = "STD"
	}
	updated.SKU = db.GenerateSKU(updated.Category, updated.Brand, updated.Model, storage, updated.Condition)
	updated.UpdatedAt = time.Now()
	*listing = updated

	listingCopy := *listing
	listingCopy.Media = s.getMediaListLocked(listing.ID)
	return &listingCopy, nil
}

// DelistListing takes a live listing off the marketplace. The seller can
// put it back with RelistListing.
func (s *ListingService) DelistListing(ctx context.Context, sellerID, listingID uuid.UUID) error {
	s.Mu.Lock()
	defer s.Mu.Unlock()

	listing, err := s.sellerListingLocked(sellerID, listingID)
	if err != nil {
		return err
	}
	switch listing.Status {
	case db.ListingLocked:
		return errors.New("cannot delist an item currently locked in escrow")
	case db.ListingSold:
		return ErrListingSold
	case db.ListingRemoved:
		return nil
	}

	listing.Status = db.ListingRemoved
	listing.UpdatedAt = time.Now()
	return nil
}

// ErrGadgetAlreadyListed is shown to the seller as it is.
var ErrGadgetAlreadyListed = errors.New("You already have a listing for this IMEI or serial number. Edit that one instead.")

// gadgetAlreadyListedLocked reports whether the seller has another listing up
// (or in a sale) for the same gadget: it could be sold to two buyers. The
// caller holds s.Mu.
func (s *ListingService) gadgetAlreadyListedLocked(listing *db.Listing) bool {
	if listing.IMEI == "" {
		return false
	}
	for _, l := range s.ListingsByID {
		if l.ID != listing.ID && l.SellerID == listing.SellerID && l.DeletedAt == nil && l.IMEI == listing.IMEI &&
			(l.Status == db.ListingLive || l.Status == db.ListingLocked) {
			return true
		}
	}
	return false
}

// RelistListing puts an unpublished listing back on the marketplace, with
// the same checks as publishing.
func (s *ListingService) RelistListing(ctx context.Context, sellerID, listingID uuid.UUID) (*db.Listing, error) {
	seller, err := s.AuthService.GetUserByID(ctx, sellerID)
	if err != nil {
		return nil, err
	}
	if seller.IsSuspended || seller.KYCStatus != db.KYCApproved {
		return nil, ErrSellerNotVerified
	}
	if seller.ListingsPausedAt != nil {
		return nil, ErrListingsPaused
	}

	s.Mu.Lock()
	defer s.Mu.Unlock()

	listing, err := s.sellerListingLocked(sellerID, listingID)
	if err != nil {
		return nil, err
	}
	if listing.TakenDownAt != nil {
		return nil, ErrListingTakenDown
	}
	switch listing.Status {
	case db.ListingSold:
		return nil, ErrListingSold
	case db.ListingLive, db.ListingLocked:
		listingCopy := *listing
		listingCopy.Media = s.getMediaListLocked(listing.ID)
		return &listingCopy, nil
	}
	if listing.Price <= 0 {
		return nil, errors.New("price must be greater than zero")
	}
	if err := checkDeliveryReady(listing); err != nil {
		return nil, err
	}
	if s.gadgetAlreadyListedLocked(listing) {
		return nil, ErrGadgetAlreadyListed
	}

	listing.Status = db.ListingLive
	listing.RefundedBackAt = nil
	listing.Seller = db.NewPublicSeller(seller)
	listing.UpdatedAt = time.Now()
	listingCopy := *listing
	listingCopy.Media = s.getMediaListLocked(listing.ID)
	return &listingCopy, nil
}

// ErrListingTakenDown: an admin took the listing down after a report.
var ErrListingTakenDown = errors.New("our team took this listing down after a report, so it can't go back on sale; reply to the email we sent if you think that's wrong")

// TakeDownListing is an admin taking a listing off the marketplace after a
// report. The seller can't relist it. A listing with an open order can't be
// taken down: that order is settled through the dispute desk first.
func (s *ListingService) TakeDownListing(_ context.Context, listingID uuid.UUID, reason string) (*db.Listing, error) {
	s.Mu.Lock()
	defer s.Mu.Unlock()

	listing, ok := s.ListingsByID[listingID]
	if !ok || listing.DeletedAt != nil {
		return nil, errors.New("listing not found")
	}
	switch listing.Status {
	case db.ListingLocked:
		return nil, ErrListingInEscrow
	case db.ListingSold:
		return nil, ErrListingSold
	}
	now := time.Now()
	listing.Status = db.ListingRemoved
	listing.TakenDownAt = &now
	listing.TakeDownReason = reason
	listing.UpdatedAt = now
	listingCopy := *listing
	return &listingCopy, nil
}

// DeleteListing removes a listing for good: it leaves the marketplace and
// the seller's list. A listing with an open order, or a sold one, stays,
// because its orders point at it.
func (s *ListingService) DeleteListing(ctx context.Context, sellerID, listingID uuid.UUID) error {
	s.Mu.Lock()
	defer s.Mu.Unlock()

	listing, err := s.sellerListingLocked(sellerID, listingID)
	if err != nil {
		return err
	}
	switch listing.Status {
	case db.ListingLocked:
		return ErrListingInEscrow
	case db.ListingSold:
		return ErrListingSold
	}

	now := time.Now()
	listing.Status = db.ListingRemoved
	listing.DeletedAt = &now
	listing.UpdatedAt = now
	s.forgetImeiPhotoLocked(listing.ID)
	return nil
}

// DiscardDraft throws away the seller's unfinished listing: a seller who
// started one and changed their mind. The next visit to the sell page starts
// an empty draft. With no draft there is nothing to do.
func (s *ListingService) DiscardDraft(ctx context.Context, sellerID uuid.UUID) error {
	s.Mu.Lock()
	defer s.Mu.Unlock()

	draft, exists := s.DraftsBySeller[sellerID]
	if !exists || draft.Status != db.ListingDraft {
		return nil
	}
	now := time.Now()
	draft.Status = db.ListingRemoved
	draft.DeletedAt = &now
	draft.UpdatedAt = now
	delete(s.DraftsBySeller, sellerID)
	s.forgetImeiPhotoLocked(draft.ID)
	return nil
}

func (s *ListingService) LockListing(ctx context.Context, listingID uuid.UUID) error {
	s.Mu.Lock()
	defer s.Mu.Unlock()

	listing, exists := s.ListingsByID[listingID]
	if !exists {
		return errors.New("listing not found")
	}
	if listing.Status != db.ListingLive {
		return fmt.Errorf("listing is not available for purchase (status: %s)", listing.Status)
	}

	listing.Status = db.ListingLocked
	listing.UpdatedAt = time.Now()
	return nil
}

// TakeOffSale ends a listing held by an order the seller cancelled because
// the gadget was sold elsewhere or is damaged: it leaves the marketplace like
// an unpublished listing (not deleted), and the seller can relist it later.
func (s *ListingService) TakeOffSale(_ context.Context, listingID uuid.UUID) error {
	s.Mu.Lock()
	defer s.Mu.Unlock()

	listing, exists := s.ListingsByID[listingID]
	if !exists {
		return errors.New("listing not found")
	}
	if listing.Status == db.ListingLocked || listing.Status == db.ListingLive {
		listing.Status = db.ListingRemoved
		listing.UpdatedAt = time.Now()
	}
	return nil
}

// offSaleAfterRefund takes a listing held by an order off sale once that
// order is refunded: it leaves the marketplace like an unpublished listing,
// marked so the seller knows to check the device before relisting it. Only
// a locked listing changes (not a sold, taken-down or deleted one). It
// reports whether it changed.
func (s *ListingService) offSaleAfterRefund(listingID uuid.UUID, at time.Time) bool {
	if s == nil {
		return false
	}
	s.Mu.Lock()
	defer s.Mu.Unlock()
	listing, ok := s.ListingsByID[listingID]
	if !ok || listing.Status != db.ListingLocked || listing.DeletedAt != nil || listing.TakenDownAt != nil {
		return false
	}
	listing.Status = db.ListingRemoved
	refunded := at
	listing.RefundedBackAt = &refunded
	listing.UpdatedAt = at
	return true
}

func (s *ListingService) UnlockListing(ctx context.Context, listingID uuid.UUID) error {
	s.Mu.Lock()
	defer s.Mu.Unlock()

	listing, exists := s.ListingsByID[listingID]
	if !exists {
		return errors.New("listing not found")
	}

	if listing.Status == db.ListingLocked {
		listing.Status = db.ListingLive
		listing.UpdatedAt = time.Now()
	}
	return nil
}

// savable reports whether a listing can be on someone's saved list: one the
// public can see (live, or in escrow or sold so the buyer sees what happened),
// never a draft or one the seller took down.
func savable(l *db.Listing) bool {
	if l == nil || l.DeletedAt != nil {
		return false
	}
	switch l.Status {
	case db.ListingLive, db.ListingLocked, db.ListingSold:
		return true
	}
	return false
}

// SaveListing adds a listing to the user's saved items. Saving twice keeps the
// first time it was saved.
func (s *ListingService) SaveListing(ctx context.Context, userID, listingID uuid.UUID) error {
	s.Mu.Lock()
	defer s.Mu.Unlock()

	listing, exists := s.ListingsByID[listingID]
	if !exists || !savable(listing) {
		return errors.New("listing not found")
	}
	if listing.SellerID == userID {
		return errors.New("you can't save your own listing")
	}

	if _, ok := s.SavedListings[userID]; !ok {
		s.SavedListings[userID] = make(map[uuid.UUID]time.Time)
	}

	if _, already := s.SavedListings[userID][listingID]; !already {
		s.SavedListings[userID][listingID] = time.Now()
	}
	return nil
}

func (s *ListingService) UnsaveListing(ctx context.Context, userID, listingID uuid.UUID) error {
	s.Mu.Lock()
	defer s.Mu.Unlock()

	if userSaved, ok := s.SavedListings[userID]; ok {
		delete(userSaved, listingID)
	}
	return nil
}

func (s *ListingService) GetSavedListings(ctx context.Context, userID uuid.UUID) ([]db.Listing, error) {
	s.Mu.RLock()
	defer s.Mu.RUnlock()

	savedMap := s.SavedListings[userID]
	ids := make([]uuid.UUID, 0, len(savedMap))
	for lid := range savedMap {
		ids = append(ids, lid)
	}
	// Newest saved first; listings saved at the same moment in a fixed order.
	sort.Slice(ids, func(i, j int) bool {
		if !savedMap[ids[i]].Equal(savedMap[ids[j]]) {
			return savedMap[ids[i]].After(savedMap[ids[j]])
		}
		return ids[i].String() < ids[j].String()
	})

	items := []db.Listing{}
	for _, lid := range ids {
		if l, exists := s.ListingsByID[lid]; exists && savable(l) {
			items = append(items, s.publicListing(ctx, l))
		}
	}
	return items, nil
}

func (s *ListingService) getMediaListLocked(listingID uuid.UUID) []db.ListingMedia {
	raw := s.MediaByListing[listingID]
	var out []db.ListingMedia
	for _, m := range raw {
		if m.DeletedAt == nil {
			out = append(out, *m)
		}
	}
	sort.Slice(out, func(i, j int) bool {
		return out[i].SortOrder < out[j].SortOrder
	})
	return out
}

type IMEIVerificationInput struct {
	IMEI     string `json:"imei"`
	Category string `json:"category,omitempty"`
	Brand    string `json:"brand,omitempty"`
	Model    string `json:"model,omitempty"`
}

// DeviceCheckNotChecked is the blacklist and iCloud status until a device-check
// provider is connected: Scrowpoint can't see either today, and says so.
const DeviceCheckNotChecked = "NOT_CHECKED"

// IMEIVerificationResponse is what the listing form's IMEI check found. It
// checks only that a 15-digit IMEI's check digit is right and that no other live
// listing uses the number. BlacklistStatus and ICloudLockStatus stay
// NOT_CHECKED until a provider (T7) is connected.
type IMEIVerificationResponse struct {
	IMEI             string    `json:"imei"`
	Valid            bool      `json:"valid"`
	FormatType       string    `json:"formatType"`
	LuhnPassed       bool      `json:"luhnPassed"`
	BlacklistStatus  string    `json:"blacklistStatus"`
	ICloudLockStatus string    `json:"icloudLockStatus"`
	DuplicateListing bool      `json:"duplicateListing"`
	DuplicateSKU     string    `json:"duplicateSku,omitempty"`
	TacPrefix        string    `json:"tacPrefix,omitempty"`
	Message          string    `json:"message"`
	VerificationRef  string    `json:"verificationRef"`
	VerifiedAt       time.Time `json:"verifiedAt"`
}

func validateLuhn15(imei string) bool {
	if len(imei) != 15 {
		return false
	}
	sum := 0
	for i := 0; i < 15; i++ {
		ch := imei[i]
		if ch < '0' || ch > '9' {
			return false
		}
		digit := int(ch - '0')
		if i%2 == 1 {
			digit *= 2
			if digit > 9 {
				digit -= 9
			}
		}
		sum += digit
	}
	return sum%10 == 0
}

func (s *ListingService) VerifyIMEI(ctx context.Context, in IMEIVerificationInput) (*IMEIVerificationResponse, error) {
	clean := strings.ToUpper(strings.ReplaceAll(strings.ReplaceAll(strings.TrimSpace(in.IMEI), " ", ""), "-", ""))
	if clean == "" {
		return nil, errors.New("imei or serial number is required")
	}

	isAllDigits := true
	for _, ch := range clean {
		if ch < '0' || ch > '9' {
			isAllDigits = false
			break
		}
	}

	formatType := "SERIAL_ALPHANUMERIC"
	luhnPassed := false
	validFormat := false
	var tacPrefix string

	if isAllDigits && len(clean) == 15 {
		formatType = "IMEI_15"
		validFormat = true
		luhnPassed = validateLuhn15(clean)
		tacPrefix = clean[:8]
	} else if validDeviceNumber(clean) {
		// Serial numbers carry no check digit, so there's nothing to test.
		validFormat = true
		luhnPassed = true
	}

	if !validFormat {
		return &IMEIVerificationResponse{
			IMEI:             clean,
			Valid:            false,
			FormatType:       "INVALID_LENGTH",
			LuhnPassed:       false,
			BlacklistStatus:  DeviceCheckNotChecked,
			ICloudLockStatus: DeviceCheckNotChecked,
			DuplicateListing: false,
			Message:          "Enter the 15-digit IMEI or the serial number: 7 to 17 letters and digits.",
			VerificationRef:  fmt.Sprintf("SP-IMEI-%d", time.Now().Unix()),
			VerifiedAt:       time.Now(),
		}, nil
	}

	// Check active listings for duplicate IMEI/serial references
	duplicateFound := false
	duplicateSKU := ""
	s.Mu.RLock()
	for _, l := range s.ListingsByID {
		if l.DeletedAt == nil && (l.Status == db.ListingLive || l.Status == db.ListingLocked) {
			if l.IMEI == clean || strings.Contains(strings.ToUpper(l.Description), clean) || strings.Contains(strings.ToUpper(l.SKU), clean) {
				duplicateFound = true
				duplicateSKU = l.SKU
				break
			}
		}
	}
	s.Mu.RUnlock()

	isValid := validFormat && luhnPassed && !duplicateFound
	// Say only what was checked: stolen and iCloud-locked status aren't.
	msg := "The IMEI is correctly formed and isn't on another live listing. We can't check yet whether it's reported stolen or iCloud-locked; the buyer checks the device on delivery."
	if formatType == "SERIAL_ALPHANUMERIC" {
		msg = "This serial number isn't on another live listing. We can't check yet whether the device is reported stolen or locked; the buyer checks it on delivery."
	}
	if duplicateFound {
		msg = fmt.Sprintf("This IMEI or serial number is already on live listing %s.", duplicateSKU)
	} else if !luhnPassed {
		msg = "That IMEI has a wrong digit (its check digit doesn't match). Dial *#06# on the device and copy it again."
	}

	return &IMEIVerificationResponse{
		IMEI:             clean,
		Valid:            isValid,
		FormatType:       formatType,
		LuhnPassed:       luhnPassed,
		BlacklistStatus:  DeviceCheckNotChecked,
		ICloudLockStatus: DeviceCheckNotChecked,
		DuplicateListing: duplicateFound,
		DuplicateSKU:     duplicateSKU,
		TacPrefix:        tacPrefix,
		Message:          msg,
		VerificationRef:  fmt.Sprintf("SP-IMEI-%s", uuid.New().String()[:8]),
		VerifiedAt:       time.Now(),
	}, nil
}

// lookup returns a listing by ID without the read checks GetListingByID does.
// Safe on a nil service.
func (s *ListingService) lookup(id uuid.UUID) (*db.Listing, bool) {
	if s == nil {
		return nil, false
	}
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	listing, ok := s.ListingsByID[id]
	return listing, ok
}

// listingForOrder is the listing an order was made on, for showing with the
// order. Unlike GetListingByID it includes a listing the seller has since
// deleted, so the order still says what was bought.
func (s *ListingService) listingForOrder(ctx context.Context, id uuid.UUID) (*db.Listing, error) {
	if s == nil {
		return nil, errors.New("listing not found")
	}
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	listing, exists := s.ListingsByID[id]
	if !exists {
		return nil, errors.New("listing not found")
	}
	listingCopy := s.publicListing(ctx, listing)
	return &listingCopy, nil
}

// markSold marks a listing sold once its order completes. Safe on a nil service.
func (s *ListingService) markSold(id uuid.UUID, at time.Time) {
	if s == nil {
		return
	}
	s.Mu.Lock()
	defer s.Mu.Unlock()
	if listing, ok := s.ListingsByID[id]; ok {
		listing.Status = db.ListingSold
		listing.UpdatedAt = at
	}
}
