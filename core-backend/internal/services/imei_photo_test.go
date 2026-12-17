package services

import (
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

func imeiKeyFor(owner uuid.UUID) string {
	return ImeiPhotoFolder + "/" + owner.String() + "/" + uuid.NewString() + ".jpg"
}

func TestValidImeiPhotoKey(t *testing.T) {
	owner := uuid.New()
	cases := []struct {
		name string
		key  string
		want bool
	}{
		{"own upload", imeiKeyFor(owner), true},
		{"someone else's", imeiKeyFor(uuid.New()), false},
		{"listing photo folder", ListingPhotoFolder + "/" + owner.String() + "/" + uuid.NewString() + ".jpg", false},
		{"chat photo folder", ChatPhotoFolder + "/" + owner.String() + "/" + uuid.NewString() + ".jpg", false},
		{"png", ImeiPhotoFolder + "/" + owner.String() + "/" + uuid.NewString() + ".png", false},
		{"not a uuid name", ImeiPhotoFolder + "/" + owner.String() + "/photo.jpg", false},
		{"nested", ImeiPhotoFolder + "/" + owner.String() + "/x/" + uuid.NewString() + ".jpg", false},
		{"path climb", ImeiPhotoFolder + "/" + owner.String() + "/../" + uuid.NewString() + ".jpg", false},
		{"a link", "https://media.example.com/" + imeiKeyFor(owner), false},
		{"empty", "", false},
	}
	for _, c := range cases {
		if got := ValidImeiPhotoKey(c.key, owner); got != c.want {
			t.Errorf("%s: ValidImeiPhotoKey = %v, want %v", c.name, got, c.want)
		}
	}
	if !IsImeiPhotoKey(imeiKeyFor(uuid.New())) || IsImeiPhotoKey("imei_photo/not-a-uuid/"+uuid.NewString()+".jpg") {
		t.Error("IsImeiPhotoKey")
	}
	if ValidImeiPhotoKey(imeiKeyFor(uuid.Nil), uuid.Nil) {
		t.Error("a key for no account was accepted")
	}
}

// The seller adds the IMEI photo to their draft; only their own upload is
// accepted, they can see and remove it, and it is never on a listing.
func TestDraftImeiPhotoIsTheSellersOnly(t *testing.T) {
	f := newShipToFixture(t)
	draft, err := f.listings.GetOrCreateDraft(f.ctx, f.seller.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.listings.SetDraftImeiPhoto(f.ctx, f.seller.ID, imeiKeyFor(f.other.ID)); !errors.Is(err, ErrImeiPhotoKey) {
		t.Fatalf("someone else's upload: err = %v", err)
	}
	if _, err := f.listings.SetDraftImeiPhoto(f.ctx, f.seller.ID, ListingPhotoFolder+"/"+f.seller.ID.String()+"/"+uuid.NewString()+".jpg"); !errors.Is(err, ErrImeiPhotoKey) {
		t.Fatalf("a public listing photo: err = %v", err)
	}
	first := imeiKeyFor(f.seller.ID)
	if _, err := f.listings.SetDraftImeiPhoto(f.ctx, f.seller.ID, first); err != nil {
		t.Fatal(err)
	}
	key := imeiKeyFor(f.seller.ID)
	if _, err := f.listings.SetDraftImeiPhoto(f.ctx, f.seller.ID, key); err != nil {
		t.Fatal(err)
	}
	if got := f.listings.DraftImeiPhotoKey(f.seller.ID); got != key {
		t.Fatalf("draft IMEI photo = %q, want the replacement %q", got, key)
	}
	if got, err := f.listings.ImeiPhotoKeyForSeller(f.seller.ID, draft.ID); err != nil || got != key {
		t.Fatalf("seller sees own draft's photo: %q, %v", got, err)
	}
	for _, who := range []*db.User{f.other, f.buyer, f.admin} {
		if _, err := f.listings.ImeiPhotoKeyForSeller(who.ID, draft.ID); err == nil {
			t.Errorf("%s saw the seller's IMEI photo through the listing route", who.Email)
		}
	}
	if body := jsonOf(t, draft); strings.Contains(body, ImeiPhotoFolder) || strings.Contains(body, key) {
		t.Fatalf("the draft carries the IMEI photo: %s", body)
	}

	if err := f.listings.RemoveDraftImeiPhoto(f.ctx, f.seller.ID); err != nil {
		t.Fatal(err)
	}
	if err := f.listings.RemoveDraftImeiPhoto(f.ctx, f.seller.ID); !errors.Is(err, ErrNoImeiPhoto) {
		t.Fatalf("second remove: %v", err)
	}
	if _, err := f.listings.ImeiPhotoKeyForSeller(f.seller.ID, draft.ID); !errors.Is(err, ErrNoImeiPhoto) {
		t.Fatalf("after remove: %v", err)
	}

	// Discarding the draft stops serving it.
	if _, err := f.listings.SetDraftImeiPhoto(f.ctx, f.seller.ID, key); err != nil {
		t.Fatal(err)
	}
	if err := f.listings.DiscardDraft(f.ctx, f.seller.ID); err != nil {
		t.Fatal(err)
	}
	if got := f.listings.imeiPhotoLocked(draft.ID); got != "" {
		t.Fatalf("discarded draft still has its IMEI photo %q", got)
	}
}

// Nothing public about a listing (the gadget page, search, saved items, an
// order's listing) carries the IMEI photo or its key.
func TestPublicListingHasNoImeiPhoto(t *testing.T) {
	f := newShipToFixture(t)
	key := imeiKeyFor(f.seller.ID)
	f.listings.imeiPhotos[f.listing.ID] = key
	f.listing.IMEI, f.listing.IMEILast4 = "356938035643809", "3809"

	got, err := f.listings.GetListingByID(f.ctx, f.listing.ID)
	if err != nil {
		t.Fatal(err)
	}
	results, _, err := f.listings.SearchListings(f.ctx, ListingFilter{})
	if err != nil || len(results) != 1 {
		t.Fatalf("search: %d results, %v", len(results), err)
	}
	if err := f.listings.SaveListing(f.ctx, f.buyer.ID, f.listing.ID); err != nil {
		t.Fatal(err)
	}
	saved, err := f.listings.GetSavedListings(f.ctx, f.buyer.ID)
	if err != nil {
		t.Fatal(err)
	}
	mine, err := f.listings.GetSellerListings(f.ctx, f.seller.ID)
	if err != nil {
		t.Fatal(err)
	}
	o := f.order(t)
	f.pay(t, o)
	order, err := f.orders.GetOrderByID(f.ctx, o.ID, f.buyer.ID)
	if err != nil {
		t.Fatal(err)
	}
	for name, v := range map[string]any{"listing": got, "search": results, "saved": saved, "seller's list": mine, "order": order} {
		body := jsonOf(t, v)
		if strings.Contains(body, ImeiPhotoFolder) || strings.Contains(body, key) || strings.Contains(strings.ToLower(body), "imeiphoto") {
			t.Errorf("%s carries the IMEI photo: %s", name, body)
		}
	}
}

// Who can get the IMEI photo through an order: the seller, the buyer once
// paid, an admin, and a mediator who can handle a dispute on the order.
func TestOrderImeiPhotoAccess(t *testing.T) {
	f := newShipToFixture(t)
	key := imeiKeyFor(f.seller.ID)
	f.listings.imeiPhotos[f.listing.ID] = key
	o := f.order(t)

	support := func() *db.User {
		u, err := f.auth.SignUp(f.ctx, SignUpInput{Email: "imei-support@example.com", Password: "test-pass-123", Name: "Support"})
		if err != nil {
			t.Fatal(err)
		}
		return u
	}()
	otherMediator, err := f.auth.SignUp(f.ctx, SignUpInput{Email: "imei-mediator2@example.com", Password: "test-pass-123", Name: "Other"})
	if err != nil {
		t.Fatal(err)
	}
	senior, err := f.auth.SignUp(f.ctx, SignUpInput{Email: "imei-senior@example.com", Password: "test-pass-123", Name: "Senior"})
	if err != nil {
		t.Fatal(err)
	}

	type ask struct {
		name   string
		user   uuid.UUID
		role   db.UserRole
		viewer string // "" means refused
		err    error
	}
	check := func(stage string, asks []ask) {
		t.Helper()
		for _, a := range asks {
			got, view, err := f.disputes.ImeiPhotoKeyForOrder(o.ID, a.user, a.role)
			if a.viewer == "" {
				if err == nil || got != "" {
					t.Errorf("%s: %s got the photo", stage, a.name)
				} else if a.err != nil && !errors.Is(err, a.err) {
					t.Errorf("%s: %s err = %v, want %v", stage, a.name, err, a.err)
				}
				continue
			}
			if err != nil || got != key || view == nil || view.Viewer != a.viewer {
				t.Errorf("%s: %s = %q, %+v, %v; want the photo as %s", stage, a.name, got, view, err, a.viewer)
			}
		}
	}

	check("before payment", []ask{
		{"buyer", f.buyer.ID, db.RoleBuyer, "", ErrImeiPhotoNotYet},
		{"seller", f.seller.ID, db.RoleSeller, "seller", nil},
		{"another user", f.stranger.ID, db.RoleBuyer, "", ErrNotDisputeParty},
		{"another seller", f.other.ID, db.RoleSeller, "", ErrNotDisputeParty},
		{"admin", f.admin.ID, db.RoleAdmin, "staff", nil},
		{"mediator with no case", f.mediator.ID, db.RoleMediator, "", ErrNotDisputeParty},
		{"senior mediator with no case", senior.ID, db.RoleSeniorMediator, "", ErrNotDisputeParty},
		{"support", support.ID, db.RoleSupport, "", ErrNotDisputeParty},
		{"nobody", uuid.Nil, db.RoleBuyer, "", ErrNotDisputeParty},
	})

	f.pay(t, o)
	check("after payment", []ask{
		{"buyer", f.buyer.ID, db.RoleBuyer, "buyer", nil},
		{"another user", f.stranger.ID, db.RoleBuyer, "", ErrNotDisputeParty},
		{"mediator with no case", f.mediator.ID, db.RoleMediator, "", ErrNotDisputeParty},
	})

	// A dispute assigned to one mediator: that mediator and senior
	// mediators handle it; another mediator and support still can't.
	assigned := f.mediator.ID
	dispute := &db.Dispute{ID: uuid.New(), OrderID: o.ID, Status: db.DisputeStatusEvidenceCollection, AssignedAdminID: &assigned, CreatedAt: time.Now()}
	f.disputes.Mu.Lock()
	f.disputes.DisputesByID[dispute.ID] = dispute
	f.disputes.Mu.Unlock()
	check("with a dispute", []ask{
		{"assigned mediator", f.mediator.ID, db.RoleMediator, "staff", nil},
		{"senior mediator", senior.ID, db.RoleSeniorMediator, "staff", nil},
		{"other mediator", otherMediator.ID, db.RoleMediator, "", ErrNotDisputeParty},
		{"support", support.ID, db.RoleSupport, "", ErrNotDisputeParty},
		{"admin", f.admin.ID, db.RoleAdmin, "staff", nil},
	})

	// A listing without the photo: 404 for everyone allowed.
	delete(f.listings.imeiPhotos, f.listing.ID)
	if _, _, err := f.disputes.ImeiPhotoKeyForOrder(o.ID, f.buyer.ID, db.RoleBuyer); !errors.Is(err, ErrNoImeiPhoto) {
		t.Fatalf("no photo: err = %v", err)
	}
}

// A buyer whose unpaid order was cancelled never paid, so never sees it.
func TestCancelledUnpaidOrderGetsNoImeiPhoto(t *testing.T) {
	f := newShipToFixture(t)
	f.listings.imeiPhotos[f.listing.ID] = imeiKeyFor(f.seller.ID)
	o := f.order(t)
	f.orders.Mu.Lock()
	f.orders.OrdersByID[o.ID].EscrowState = db.EscrowStateCancelled
	f.orders.Mu.Unlock()
	if _, _, err := f.disputes.ImeiPhotoKeyForOrder(o.ID, f.buyer.ID, db.RoleBuyer); !errors.Is(err, ErrImeiPhotoNotYet) {
		t.Fatalf("err = %v, want ErrImeiPhotoNotYet", err)
	}
	// Cancelled by the seller after payment: the buyer did pay.
	paidAt := time.Now()
	f.orders.Mu.Lock()
	f.orders.OrdersByID[o.ID].PaidAt = &paidAt
	f.orders.Mu.Unlock()
	if _, _, err := f.disputes.ImeiPhotoKeyForOrder(o.ID, f.buyer.ID, db.RoleBuyer); err != nil {
		t.Fatalf("paid then cancelled: %v", err)
	}
}

// Deleting a listing, or the seller's account, stops serving its photo.
func TestDeletedListingStopsServingImeiPhoto(t *testing.T) {
	f := newShipToFixture(t)
	f.listings.imeiPhotos[f.listing.ID] = imeiKeyFor(f.seller.ID)
	if err := f.listings.DeleteListing(f.ctx, f.seller.ID, f.listing.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.listings.ImeiPhotoKeyForSeller(f.seller.ID, f.listing.ID); err == nil {
		t.Fatal("deleted listing still serves its IMEI photo")
	}
	if got := f.listings.imeiPhotoLocked(f.listing.ID); got != "" {
		t.Fatalf("deleted listing keeps key %q", got)
	}

	// Account deletion: every listing of the seller, sold ones too.
	sold := f.newListing(db.FulfillmentShipping, db.DeliveryFeeAtCheckout)
	sold.Status = db.ListingSold
	f.listings.imeiPhotos[sold.ID] = imeiKeyFor(f.seller.ID)
	otherListing := &db.Listing{ID: uuid.New(), SellerID: f.other.ID, Status: db.ListingLive}
	f.listings.ListingsByID[otherListing.ID] = otherListing
	otherKey := imeiKeyFor(f.other.ID)
	f.listings.imeiPhotos[otherListing.ID] = otherKey
	(&AccountDeletion{listings: f.listings}).takeDownListings(f.seller.ID)
	if got := f.listings.imeiPhotoLocked(sold.ID); got != "" {
		t.Fatalf("sold listing of a deleted account keeps key %q", got)
	}
	if got := f.listings.imeiPhotoLocked(otherListing.ID); got != otherKey {
		t.Fatal("another seller's IMEI photo was removed")
	}
}

// The photo keys are saved with the listings and come back after a restart;
// anything that isn't an IMEI photo key is dropped on the way in.
func TestImeiPhotosSurviveARestart(t *testing.T) {
	first := newPersistentServicesForTest()
	seller := uuid.New()
	listingID, junkID := uuid.New(), uuid.New()
	key := imeiKeyFor(seller)
	first.Listings.Mu.Lock()
	first.Listings.ListingsByID[listingID] = &db.Listing{ID: listingID, SellerID: seller, Status: db.ListingLive}
	first.Listings.imeiPhotos[listingID] = key
	first.Listings.imeiPhotos[junkID] = "https://evil.example.com/x.jpg"
	first.Listings.Mu.Unlock()

	states, err := first.Export()
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(states["listings"]), key) {
		t.Fatal("the IMEI photo key isn't in the saved listings")
	}
	second := newPersistentServicesForTest()
	if err := second.Restore(states); err != nil {
		t.Fatal(err)
	}
	if got, err := second.Listings.ImeiPhotoKeyForSeller(seller, listingID); err != nil || got != key {
		t.Fatalf("after restart: %q, %v", got, err)
	}
	if got := second.Listings.imeiPhotoLocked(junkID); got != "" {
		t.Fatalf("a non-IMEI key was restored: %q", got)
	}

	// A snapshot from before IMEI photos existed restores with none.
	delete(states, "listings")
	third := newPersistentServicesForTest()
	if err := third.Restore(states); err != nil {
		t.Fatal(err)
	}
	if third.Listings.imeiPhotos == nil {
		t.Fatal("no IMEI photo map after restoring an old snapshot")
	}
}
