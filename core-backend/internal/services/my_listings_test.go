package services

import (
	"context"
	"errors"
	"testing"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// myListingFixture is a verified seller with one live listing published
// before delivery settings existed.
func myListingFixture(t *testing.T) (*ListingService, *db.User, *db.Listing) {
	t.Helper()
	ctx := context.Background()
	auth := NewAuthService()
	seller, err := auth.SignUp(ctx, SignUpInput{Email: "my-listings@example.com", Password: "test-pass-123", Name: "Seller"})
	if err != nil {
		t.Fatalf("SignUp: %v", err)
	}
	auth.Mu.Lock()
	seller.KYCStatus = db.KYCApproved
	auth.Mu.Unlock()
	service := NewListingService(auth)
	listing := &db.Listing{
		ID: uuid.New(), SellerID: seller.ID, Status: db.ListingLive,
		Category: "smartphone", Brand: "Apple", Model: "iPhone 13", Condition: db.ConditionGood,
		Price: 400000, LocationCity: "Ikeja", IMEI: "490154203237518",
	}
	service.ListingsByID[listing.ID] = listing
	return service, seller, listing
}

func TestUpdateListingEditsDetailsButNotTheDevice(t *testing.T) {
	ctx := context.Background()
	service, seller, listing := myListingFixture(t)
	battery := 88
	updated, err := service.UpdateListing(ctx, seller.ID, listing.ID, DraftListingInput{
		Price: 380000, Condition: db.ConditionFair, Storage: "128GB", Color: "Blue",
		BatteryHealth: &battery, LocationCity: " Yaba ", LocationState: "Lagos",
		Description: "Small scratch on the back",
		Brand:       "Samsung", Model: "Galaxy", IMEI: "111111111111111",
		DeliveryMethods: []db.FulfillmentMethod{db.FulfillmentShipping, db.FulfillmentPark},
		DeliveryFeeMode: db.DeliveryFeeAtCheckout, DeliveryFeeSameState: ptrFloat(2000), DeliveryFeeOtherState: ptrFloat(5000),
	})
	if err != nil {
		t.Fatalf("UpdateListing: %v", err)
	}
	if updated.Price != 380000 || updated.Condition != db.ConditionFair || updated.Storage != "128GB" ||
		updated.Color != "Blue" || updated.BatteryHealth != 88 || updated.LocationCity != "Yaba" ||
		updated.LocationState != "Lagos" || updated.Description != "Small scratch on the back" {
		t.Errorf("details not saved: %+v", updated)
	}
	if updated.Brand != "Apple" || updated.Model != "iPhone 13" || updated.IMEI != "490154203237518" {
		t.Errorf("the device changed: %s %s %s", updated.Brand, updated.Model, updated.IMEI)
	}
	if len(updated.DeliveryMethods) != 2 || updated.DeliveryFeeFor(db.FulfillmentShipping, "Ogun") != 5000 {
		t.Errorf("delivery not saved: %+v", updated.DeliveryMethods)
	}
}

func TestUpdateListingRejectsBadValuesAndKeepsTheOld(t *testing.T) {
	ctx := context.Background()
	service, seller, listing := myListingFixture(t)
	bad := 120
	cases := map[string]DraftListingInput{
		"negative price": {Price: -1},
		"condition":      {Condition: "new"},
		"battery":        {BatteryHealth: &bad},
		"no fee mode":    {DeliveryMethods: []db.FulfillmentMethod{db.FulfillmentShipping}},
	}
	for name, in := range cases {
		in.Description = "should not be saved"
		if _, err := service.UpdateListing(ctx, seller.ID, listing.ID, in); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	if listing.Description != "" || listing.Price != 400000 {
		t.Errorf("a rejected edit changed the listing: %+v", listing)
	}
	if _, err := service.UpdateListing(ctx, uuid.New(), listing.ID, DraftListingInput{Price: 1}); err == nil {
		t.Error("another user edited the listing")
	}
}

func TestListingWithAnOrderOrSoldCantChange(t *testing.T) {
	ctx := context.Background()
	service, seller, listing := myListingFixture(t)
	listing.Status = db.ListingLocked
	if _, err := service.UpdateListing(ctx, seller.ID, listing.ID, DraftListingInput{Price: 1}); !errors.Is(err, ErrListingInEscrow) {
		t.Errorf("edit locked = %v", err)
	}
	if err := service.DeleteListing(ctx, seller.ID, listing.ID); !errors.Is(err, ErrListingInEscrow) {
		t.Errorf("delete locked = %v", err)
	}
	listing.Status = db.ListingSold
	if err := service.DelistListing(ctx, seller.ID, listing.ID); !errors.Is(err, ErrListingSold) {
		t.Errorf("unpublish sold = %v", err)
	}
	if err := service.DeleteListing(ctx, seller.ID, listing.ID); !errors.Is(err, ErrListingSold) {
		t.Errorf("delete sold = %v", err)
	}
	if _, err := service.RelistListing(ctx, seller.ID, listing.ID); !errors.Is(err, ErrListingSold) {
		t.Errorf("relist sold = %v", err)
	}
}

func TestUnpublishRelistAndDelete(t *testing.T) {
	ctx := context.Background()
	service, seller, listing := myListingFixture(t)

	if err := service.DelistListing(ctx, seller.ID, listing.ID); err != nil {
		t.Fatalf("unpublish: %v", err)
	}
	if results, _, _ := service.SearchListings(ctx, ListingFilter{}); len(results) != 0 {
		t.Error("an unpublished listing is still in search")
	}
	// It was published before delivery settings, so it can't go back up
	// until the seller sets them.
	if _, err := service.RelistListing(ctx, seller.ID, listing.ID); err == nil {
		t.Fatal("relisted without delivery settings")
	}
	if _, err := service.UpdateListing(ctx, seller.ID, listing.ID, DraftListingInput{
		DeliveryMethods: []db.FulfillmentMethod{db.FulfillmentLocalHandoff},
	}); err != nil {
		t.Fatalf("edit unpublished: %v", err)
	}
	relisted, err := service.RelistListing(ctx, seller.ID, listing.ID)
	if err != nil || relisted.Status != db.ListingLive {
		t.Fatalf("relist = %+v, %v", relisted, err)
	}

	if err := service.DeleteListing(ctx, uuid.New(), listing.ID); err == nil {
		t.Fatal("another user deleted the listing")
	}
	if err := service.DeleteListing(ctx, seller.ID, listing.ID); err != nil {
		t.Fatalf("delete: %v", err)
	}
	mine, _ := service.GetSellerListings(ctx, seller.ID)
	if len(mine) != 0 {
		t.Errorf("deleted listing still in the seller's list: %d", len(mine))
	}
	if _, err := service.GetListingByID(ctx, listing.ID); err == nil {
		t.Error("deleted listing is still public")
	}
	if l, err := service.listingForOrder(ctx, listing.ID); err != nil || l.Model != "iPhone 13" {
		t.Errorf("an order can't show its deleted listing: %v", err)
	}
	if _, err := service.UpdateListing(ctx, seller.ID, listing.ID, DraftListingInput{Price: 1}); err == nil {
		t.Error("edited a deleted listing")
	}
}

func TestRelistNeedsAVerifiedSeller(t *testing.T) {
	ctx := context.Background()
	service, seller, listing := myListingFixture(t)
	listing.Status = db.ListingRemoved
	listing.DeliveryMethods = []db.FulfillmentMethod{db.FulfillmentLocalHandoff}
	service.AuthService.Mu.Lock()
	seller.IsSuspended = true
	service.AuthService.Mu.Unlock()
	if _, err := service.RelistListing(ctx, seller.ID, listing.ID); !errors.Is(err, ErrSellerNotVerified) {
		t.Errorf("relist by suspended seller = %v", err)
	}
}

func ptrFloat(v float64) *float64 { return &v }
