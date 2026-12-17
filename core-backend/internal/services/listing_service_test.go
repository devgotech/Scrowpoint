package services

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

func TestListingDraftMediaPublishAndSearch(t *testing.T) {
	ctx := context.Background()
	auth := NewAuthService()
	seller, err := auth.SignUp(ctx, SignUpInput{
		Email: "seller-listing@example.com", Password: "test-pass-123", Name: "Seller",
	})
	if err != nil {
		t.Fatalf("SignUp returned error: %v", err)
	}
	service := NewListingService(auth)
	service.MediaBaseURL = testMediaBaseURL
	battery := 91

	draft, err := service.UpdateDraft(ctx, seller.ID, withDetails(DraftListingInput{
		Category:        " Smartphone ",
		Brand:           " Apple ",
		Model:           " iPhone 15 Pro ",
		Condition:       db.ConditionGood,
		Price:           500000,
		Currency:        "NGN",
		Storage:         "256GB",
		Color:           "Natural Titanium",
		BatteryHealth:   &battery,
		IMEI:            "4901 5420 3237 518",
		LocationCity:    "Ikeja",
		DeliveryFeeMode: db.DeliveryFeeOnCollection,
		LocationState:   "Lagos",
	}))
	if err != nil {
		t.Fatalf("UpdateDraft returned error: %v", err)
	}
	if draft.Category != "smartphone" || draft.Brand != "Apple" || draft.Model != "iPhone 15 Pro" {
		t.Errorf("draft fields were not normalized: %+v", draft)
	}
	if draft.IMEI != "490154203237518" || draft.IMEILast4 != "7518" || !draft.IMEIVerified ||
		draft.BatteryHealth != 91 || draft.Storage != "256GB" || draft.LocationCity != "Ikeja" {
		t.Errorf("draft details were not stored: %+v", draft)
	}
	if _, err := service.PublishListing(ctx, seller.ID); err == nil {
		t.Fatal("PublishListing accepted a draft without media")
	}
	media, err := service.AddDraftMedia(ctx, seller.ID, MediaUploadInput{
		MediaURL:  testPhotoURL(seller.ID),
		MediaType: "photo",
	})
	if err != nil {
		t.Fatalf("AddDraftMedia returned error: %v", err)
	}
	if _, err := service.PublishListing(ctx, seller.ID); !errors.Is(err, ErrSellerNotVerified) {
		t.Fatalf("PublishListing before KYC approval = %v, want ErrSellerNotVerified", err)
	}
	auth.Mu.Lock()
	seller.KYCStatus = db.KYCApproved
	auth.Mu.Unlock()
	listing, err := service.PublishListing(ctx, seller.ID)
	if err != nil {
		t.Fatalf("PublishListing returned error: %v", err)
	}
	if listing.Status != db.ListingLive || len(listing.Media) != 1 || listing.Media[0].ID != media.ID {
		t.Errorf("published listing is incomplete: %+v", listing)
	}
	if listing.SKU == "" {
		t.Error("published listing has no generated SKU")
	}

	results, total, err := service.SearchListings(ctx, ListingFilter{
		Category: "smartphone",
		Search:   "iphone 15",
		MinPrice: 400000,
		MaxPrice: 600000,
	})
	if err != nil {
		t.Fatalf("SearchListings returned error: %v", err)
	}
	if total != 1 || len(results) != 1 || results[0].ID != listing.ID {
		t.Errorf("search returned total=%d results=%+v", total, results)
	}
	if results[0].IMEI != "" || results[0].IMEILast4 != "7518" {
		t.Errorf("public listing exposes the IMEI: %q (last4 %q)", results[0].IMEI, results[0].IMEILast4)
	}
	if results[0].Seller == nil || results[0].Seller.DisplayName != "Seller" || !results[0].Seller.Verified {
		t.Errorf("public seller = %+v, want display name and verified", results[0].Seller)
	}
	public, err := service.GetListingByID(ctx, listing.ID)
	if err != nil || public.IMEI != "" || public.Seller == nil {
		t.Errorf("GetListingByID = %+v, %v; want no IMEI and a public seller", public, err)
	}

	if err := service.SaveListing(ctx, uuid.New(), listing.ID); err != nil {
		t.Fatalf("SaveListing returned error: %v", err)
	}
}

func TestListingMediaOwnershipAndListingState(t *testing.T) {
	ctx := context.Background()
	auth := NewAuthService()
	service := NewListingService(auth)
	service.MediaBaseURL = testMediaBaseURL
	sellerID := uuid.New()
	otherSellerID := uuid.New()
	draft, err := service.GetOrCreateDraft(ctx, sellerID)
	if err != nil {
		t.Fatalf("GetOrCreateDraft returned error: %v", err)
	}
	media, err := service.AddDraftMedia(ctx, sellerID, MediaUploadInput{MediaURL: testPhotoURL(sellerID)})
	if err != nil {
		t.Fatalf("AddDraftMedia returned error: %v", err)
	}
	if err := service.DeleteDraftMedia(ctx, otherSellerID, media.ID); err == nil {
		t.Fatal("another seller deleted draft media")
	}
	if err := service.DeleteDraftMedia(ctx, sellerID, media.ID); err != nil {
		t.Fatalf("DeleteDraftMedia returned error: %v", err)
	}
	if err := service.LockListing(ctx, draft.ID); err == nil {
		t.Fatal("LockListing accepted a draft")
	}

	live := &db.Listing{ID: uuid.New(), SellerID: sellerID, Status: db.ListingLive}
	service.ListingsByID[live.ID] = live
	if err := service.LockListing(ctx, live.ID); err != nil {
		t.Fatalf("LockListing returned error: %v", err)
	}
	if err := service.DelistListing(ctx, sellerID, live.ID); err == nil {
		t.Fatal("DelistListing accepted a listing locked in escrow")
	}
	if err := service.UnlockListing(ctx, live.ID); err != nil {
		t.Fatalf("UnlockListing returned error: %v", err)
	}
	if live.Status != db.ListingLive {
		t.Errorf("unlocked listing status = %q, want live", live.Status)
	}
}

// An empty marketplace must list as [] (not null), so the website shows its
// empty state rather than a load error.
func TestEmptyListingsAreAnEmptyList(t *testing.T) {
	ctx := context.Background()
	service := NewListingService(NewAuthService())

	items, total, err := service.SearchListings(ctx, ListingFilter{})
	if err != nil {
		t.Fatalf("SearchListings returned error: %v", err)
	}
	if items == nil || len(items) != 0 || total != 0 {
		t.Fatalf("SearchListings = %#v, %d; want an empty, non-nil list", items, total)
	}

	saved, err := service.GetSavedListings(ctx, uuid.New())
	if err != nil {
		t.Fatalf("GetSavedListings returned error: %v", err)
	}
	if saved == nil {
		t.Fatal("GetSavedListings returned nil; want an empty list")
	}
}

// The marketplace's search and filters run on the server, across every live
// listing, not just the first page.
func TestSearchListingsFiltersAndPages(t *testing.T) {
	ctx := context.Background()
	auth := NewAuthService()
	newSeller := func(email string, verified bool) *db.User {
		u, err := auth.SignUp(ctx, SignUpInput{Email: email, Password: "test-pass-123", Name: "Seller"})
		if err != nil {
			t.Fatalf("SignUp(%s) returned error: %v", email, err)
		}
		if verified {
			auth.Mu.Lock()
			u.KYCStatus = db.KYCApproved
			auth.Mu.Unlock()
		}
		return u
	}
	verified := newSeller("verified-seller@example.com", true)
	unverified := newSeller("unverified-seller@example.com", false)

	service := NewListingService(auth)
	base := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	add := func(n int, seller *db.User, category, brand, model, storage string, condition db.DeviceCondition, price float64) {
		l := &db.Listing{
			ID: uuid.New(), SellerID: seller.ID, Status: db.ListingLive,
			Category: category, Brand: brand, Model: model, Storage: storage,
			Condition: condition, Price: price, Currency: "NGN",
			CreatedAt: base.Add(time.Duration(n) * time.Hour),
		}
		service.Mu.Lock()
		service.ListingsByID[l.ID] = l
		service.Mu.Unlock()
	}
	add(1, verified, "smartphone", "Apple", "iPhone 15 Pro", "256GB", db.ConditionGood, 1_200_000)
	add(2, verified, "smartphone", "Samsung", "Galaxy S24", "128GB", db.ConditionMint, 900_000)
	add(3, verified, "laptop", "Apple", "MacBook Air M2", "512GB", db.ConditionFair, 1_800_000)
	add(4, unverified, "smartphone", "Apple", "iPhone 13", "128GB", db.ConditionGood, 400_000)
	// 25 cheap phones so the results run past one page.
	for i := 0; i < 25; i++ {
		add(10+i, verified, "smartphone", "Tecno", "Spark 20", "64GB", db.ConditionGood, 80_000)
	}

	search := func(f ListingFilter) ([]db.Listing, int) {
		t.Helper()
		items, total, err := service.SearchListings(ctx, f)
		if err != nil {
			t.Fatalf("SearchListings(%+v) returned error: %v", f, err)
		}
		return items, total
	}
	models := func(items []db.Listing) []string {
		out := []string{}
		for _, l := range items {
			out = append(out, l.Model)
		}
		return out
	}

	if items, total := search(ListingFilter{Brand: "apple"}); total != 3 || len(items) != 3 {
		t.Errorf("brand apple = %v (total %d), want the 3 Apple listings", models(items), total)
	}
	if items, total := search(ListingFilter{Brand: "Apple", VerifiedOnly: true}); total != 2 {
		t.Errorf("verified Apple = %v (total %d), want 2 (not the unverified seller's iPhone 13)", models(items), total)
	}
	if items, total := search(ListingFilter{Search: "apple 256"}); total != 1 || items[0].Model != "iPhone 15 Pro" {
		t.Errorf(`search "apple 256" = %v, want only the iPhone 15 Pro 256GB`, models(items))
	}
	if items, total := search(ListingFilter{Search: "iphone pro"}); total != 1 {
		t.Errorf(`search "iphone pro" = %v, want 1: every word must match`, models(items))
	}
	if items, total := search(ListingFilter{Category: "laptop"}); total != 1 || items[0].Model != "MacBook Air M2" {
		t.Errorf("category laptop = %v, want the MacBook", models(items))
	}
	if items, total := search(ListingFilter{Condition: db.ConditionMint}); total != 1 || items[0].Model != "Galaxy S24" {
		t.Errorf("condition mint = %v, want the Galaxy", models(items))
	}
	if items, total := search(ListingFilter{MaxPrice: 1_000_000, Brand: "Samsung"}); total != 1 || len(items) != 1 {
		t.Errorf("Samsung up to 1,000,000 = %v, want the Galaxy", models(items))
	}

	// Paging: the Tecno phones are found past the first page, newest first.
	first, total := search(ListingFilter{Search: "tecno", Limit: 20})
	second, _ := search(ListingFilter{Search: "tecno", Limit: 20, Page: 2})
	if total != 25 || len(first) != 20 || len(second) != 5 {
		t.Fatalf("tecno pages = %d + %d of %d, want 20 + 5 of 25", len(first), len(second), total)
	}
	if !first[0].CreatedAt.After(second[0].CreatedAt) {
		t.Error("pages aren't newest first")
	}
}

func TestPublishRequiresConditionStorageAndState(t *testing.T) {
	ctx := context.Background()
	auth := NewAuthService()
	seller, err := auth.SignUp(ctx, SignUpInput{
		Email: "seller-facts@example.com", Password: "test-pass-123", Name: "Seller",
	})
	if err != nil {
		t.Fatalf("SignUp returned error: %v", err)
	}
	auth.Mu.Lock()
	seller.KYCStatus = db.KYCApproved
	auth.Mu.Unlock()
	service := NewListingService(auth)
	service.MediaBaseURL = testMediaBaseURL

	fresh, err := service.GetOrCreateDraft(ctx, seller.ID)
	if err != nil {
		t.Fatalf("GetOrCreateDraft returned error: %v", err)
	}
	if fresh.Condition != "" {
		t.Fatalf("a new draft has condition %q, want none", fresh.Condition)
	}
	if _, err := service.AddDraftMedia(ctx, seller.ID, MediaUploadInput{
		MediaURL: testPhotoURL(seller.ID), MediaType: "photo",
	}); err != nil {
		t.Fatalf("AddDraftMedia returned error: %v", err)
	}

	complete := withDetails(DraftListingInput{
		Category: "smartphone", Brand: "Apple", Model: "iPhone 15 Pro",
		Condition: db.ConditionGood, Storage: "256GB", Price: 500000, Currency: "NGN",
		IMEI: "490154203237518", LocationCity: "Ikeja", LocationState: "Lagos",
		DeliveryFeeMode: db.DeliveryFeeOnCollection,
	})
	cases := []struct {
		name   string
		mutate func(*db.Listing)
		want   string
	}{
		{"condition", func(l *db.Listing) { l.Condition = "" }, "condition"},
		{"storage", func(l *db.Listing) { l.Storage = "" }, "storage"},
		{"state", func(l *db.Listing) { l.LocationState = "" }, "state"},
	}
	for _, tc := range cases {
		draft, err := service.UpdateDraft(ctx, seller.ID, complete)
		if err != nil {
			t.Fatalf("UpdateDraft returned error: %v", err)
		}
		tc.mutate(draft)
		_, err = service.PublishListing(ctx, seller.ID)
		if err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Fatalf("publish without %s = %v, want an error naming it", tc.name, err)
		}
	}

	if _, err := service.UpdateDraft(ctx, seller.ID, complete); err != nil {
		t.Fatalf("UpdateDraft returned error: %v", err)
	}
	listing, err := service.PublishListing(ctx, seller.ID)
	if err != nil {
		t.Fatalf("a complete draft failed to publish: %v", err)
	}
	if listing.Status != db.ListingLive {
		t.Errorf("status = %s, want live", listing.Status)
	}
}
