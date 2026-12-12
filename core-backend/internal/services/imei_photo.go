package services

import (
	"context"
	"errors"
	"strings"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// The IMEI or serial photo: a picture of the device's IMEI screen (or serial
// screen) that a seller adds on the sell page. It shows the full number,
// which public listings mask to its last 4, so it is never public: it goes to
// private storage as imei_photo/<seller id>/<uuid>.jpg and is kept apart
// from the listing (ListingService.imeiPhotos, saved with the listings), so
// no listing, order, search or event response can carry it. Only these see
// it, through 5-minute links:
//   - the listing's seller (ImeiPhotoKeyForSeller);
//   - the buyer of the order, once they have paid (ImeiPhotoKeyForOrder);
//   - an admin, and the mediators who can handle a dispute on that order,
//     the same staff who see its device check and dispute evidence.

// ImeiPhotoFolder is the private-storage folder for IMEI and serial photos.
const ImeiPhotoFolder = "imei_photo"

var (
	// ErrImeiPhotoKey: the key isn't an IMEI photo this seller uploaded.
	ErrImeiPhotoKey = errors.New("upload the IMEI photo through the photo uploader")
	// ErrNoImeiPhoto: the listing has no IMEI photo to show.
	ErrNoImeiPhoto = errors.New("this listing has no IMEI photo")
	// ErrImeiPhotoNotYet: the buyer asked before paying.
	ErrImeiPhotoNotYet = errors.New("you'll see the IMEI photo once you've paid")
)

// ValidImeiPhotoKey reports whether key is an IMEI photo uploaded by owner:
// "imei_photo/<owner>/<uuid>.jpg".
func ValidImeiPhotoKey(key string, owner uuid.UUID) bool {
	parts := strings.Split(key, "/")
	if len(parts) != 3 || parts[0] != ImeiPhotoFolder || owner == uuid.Nil || parts[1] != owner.String() {
		return false
	}
	name, ok := strings.CutSuffix(parts[2], ".jpg")
	if !ok {
		return false
	}
	_, err := uuid.Parse(name)
	return err == nil
}

// IsImeiPhotoKey reports whether key is any IMEI photo, whoever uploaded it.
// Checked again before presigning a download.
func IsImeiPhotoKey(key string) bool {
	parts := strings.Split(key, "/")
	if len(parts) != 3 {
		return false
	}
	owner, err := uuid.Parse(parts[1])
	return err == nil && ValidImeiPhotoKey(key, owner)
}

// imeiPhotoLocked is a listing's IMEI photo key, or "". The caller holds s.Mu.
func (s *ListingService) imeiPhotoLocked(listingID uuid.UUID) string {
	if s.imeiPhotos == nil {
		return ""
	}
	return s.imeiPhotos[listingID]
}

// forgetImeiPhotoLocked stops serving a listing's IMEI photo (the listing
// was deleted). The caller holds s.Mu.
func (s *ListingService) forgetImeiPhotoLocked(listingID uuid.UUID) {
	delete(s.imeiPhotos, listingID)
}

// imeiPhotosCopyLocked is a copy of every listing's IMEI photo key, for
// saving. The caller holds s.Mu.
func (s *ListingService) imeiPhotosCopyLocked() map[uuid.UUID]string {
	out := make(map[uuid.UUID]string, len(s.imeiPhotos))
	for id, key := range s.imeiPhotos {
		out[id] = key
	}
	return out
}

// SetDraftImeiPhoto puts the IMEI photo on the seller's draft, replacing the
// one it had. Only a key from the seller's own imei_photo uploads (checked
// in /api/media like listing photos) is accepted.
func (s *ListingService) SetDraftImeiPhoto(ctx context.Context, sellerID uuid.UUID, key string) (string, error) {
	key = strings.TrimSpace(key)
	if !ValidImeiPhotoKey(key, sellerID) {
		return "", ErrImeiPhotoKey
	}
	draft, err := s.GetOrCreateDraft(ctx, sellerID)
	if err != nil {
		return "", err
	}
	s.Mu.Lock()
	defer s.Mu.Unlock()
	if s.imeiPhotos == nil {
		s.imeiPhotos = map[uuid.UUID]string{}
	}
	s.imeiPhotos[draft.ID] = key
	return key, nil
}

// RemoveDraftImeiPhoto takes the IMEI photo off the seller's draft.
func (s *ListingService) RemoveDraftImeiPhoto(ctx context.Context, sellerID uuid.UUID) error {
	draft, err := s.GetOrCreateDraft(ctx, sellerID)
	if err != nil {
		return err
	}
	s.Mu.Lock()
	defer s.Mu.Unlock()
	if s.imeiPhotoLocked(draft.ID) == "" {
		return ErrNoImeiPhoto
	}
	s.forgetImeiPhotoLocked(draft.ID)
	return nil
}

// DraftImeiPhotoKey is the IMEI photo on the seller's current draft, or "".
func (s *ListingService) DraftImeiPhotoKey(sellerID uuid.UUID) string {
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	draft, ok := s.DraftsBySeller[sellerID]
	if !ok || draft.Status != db.ListingDraft {
		return ""
	}
	return s.imeiPhotoLocked(draft.ID)
}

// ImeiPhotoKeyForSeller is the IMEI photo of one of sellerID's listings
// (draft, live, unpublished, in an order or sold). Anyone else's listing
// looks the same as one that doesn't exist.
func (s *ListingService) ImeiPhotoKeyForSeller(sellerID, listingID uuid.UUID) (string, error) {
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	listing, ok := s.ListingsByID[listingID]
	if !ok || listing.DeletedAt != nil || sellerID == uuid.Nil || listing.SellerID != sellerID {
		return "", errors.New("listing not found")
	}
	key := s.imeiPhotoLocked(listingID)
	if key == "" {
		return "", ErrNoImeiPhoto
	}
	return key, nil
}

// orderWasPaid reports whether the buyer paid for an order: its money
// reached escrow, whatever happened after (shipped, disputed, refunded,
// released, or cancelled by the seller after payment).
func orderWasPaid(o *db.Order) bool {
	if o == nil || o.DeletedAt != nil {
		return false
	}
	if o.PaidAt != nil {
		return true
	}
	switch o.EscrowState {
	case db.EscrowStateFundsHeld, db.EscrowStateInTransit, db.EscrowStateInspectionPeriod,
		db.EscrowStateCompleted, db.EscrowStateDisputed, db.EscrowStateRefunded, db.EscrowStateReleasedManual:
		return true
	}
	return false
}

// ImeiPhotoView is what GET /api/orders/{id}/imei-photo and
// GET /api/listings/{id}/imei-photo return besides the link.
type ImeiPhotoView struct {
	// Viewer is who is asking: buyer, seller or staff.
	Viewer string `json:"viewer"`
}

// ImeiPhotoKeyForOrder is the IMEI photo of the listing an order was made
// on, for userID. The seller always sees it; the buyer only once they have
// paid; staff as for the order's device check (an admin, or a mediator who
// can handle a dispute on the order). Anyone else gets ErrNotDisputeParty,
// which callers answer like a missing order.
func (s *DisputeService) ImeiPhotoKeyForOrder(orderID, userID uuid.UUID, role db.UserRole) (string, *ImeiPhotoView, error) {
	if userID == uuid.Nil || s.orderService == nil {
		return "", nil, ErrNotDisputeParty
	}
	viewer := s.orderParty(orderID, userID)
	if viewer == "" {
		staffOK := role == db.RoleAdmin
		if !staffOK && db.IsMediatorRole(role) {
			s.Mu.RLock()
			for _, d := range s.DisputesByID {
				if d.OrderID == orderID && d.DeletedAt == nil && canHandleLocked(d, userID, role) {
					staffOK = true
					break
				}
			}
			s.Mu.RUnlock()
		}
		if !staffOK {
			return "", nil, ErrNotDisputeParty
		}
		viewer = "staff"
	}

	s.orderService.Mu.RLock()
	order, ok := s.orderService.OrdersByID[orderID]
	var listingID uuid.UUID
	paid := false
	if ok && order.DeletedAt == nil {
		listingID = order.ListingID
		paid = orderWasPaid(order)
	} else {
		ok = false
	}
	s.orderService.Mu.RUnlock()
	if !ok {
		return "", nil, errors.New("order not found")
	}
	if viewer == partyBuyer && !paid {
		return "", nil, ErrImeiPhotoNotYet
	}
	ls := s.orderService.listingService
	ls.Mu.RLock()
	key := ls.imeiPhotoLocked(listingID)
	ls.Mu.RUnlock()
	if key == "" {
		return "", nil, ErrNoImeiPhoto
	}
	return key, &ImeiPhotoView{Viewer: viewer}, nil
}
