package services

import (
	"context"
	"errors"
	"strings"
	"testing"

	"core-backend/internal/db"
)

// Publishing needs four listing photos and the private IMEI photo, and the
// "has video" filter keeps only listings with an inspection video.
func TestPublishNeedsFivePhotosAndVideoFilter(t *testing.T) {
	ctx := context.Background()
	auth := NewAuthService()
	seller, err := auth.SignUp(ctx, SignUpInput{Email: "five-photos@example.com", Password: "test-pass-123", Name: "Five Photos"})
	if err != nil {
		t.Fatal(err)
	}
	auth.Mu.Lock()
	seller.KYCStatus = db.KYCApproved
	auth.Mu.Unlock()
	service := NewListingService(auth)
	service.MediaBaseURL = testMediaBaseURL

	fill := func(imei string) {
		t.Helper()
		if _, err := service.UpdateDraft(ctx, seller.ID, withDetails(DraftListingInput{
			Category: "smartphone", Brand: "Apple", Model: "iPhone 15 Pro",
			Condition: db.ConditionGood, Storage: "256GB", Price: 500000, Currency: "NGN",
			IMEI: imei, LocationCity: "Ikeja", LocationState: "Lagos",
			DeliveryFeeMode: db.DeliveryFeeOnCollection,
		})); err != nil {
			t.Fatal(err)
		}
	}
	addPhotos := func(n int) {
		t.Helper()
		for i := 0; i < n; i++ {
			if _, err := service.AddDraftMedia(ctx, seller.ID, MediaUploadInput{MediaURL: testPhotoURL(seller.ID), MediaType: "photo"}); err != nil {
				t.Fatal(err)
			}
		}
	}

	fill("490154203237518")
	addPhotos(MinListingPhotos - 1)
	if _, err := service.SetDraftImeiPhoto(ctx, seller.ID, imeiKeyFor(seller.ID)); err != nil {
		t.Fatal(err)
	}
	// A video doesn't stand in for the missing photo.
	if _, err := service.AddDraftMedia(ctx, seller.ID, MediaUploadInput{MediaURL: testVideoURL(seller.ID, ".mp4"), MediaType: "video", DurationSec: 40}); err != nil {
		t.Fatal(err)
	}
	if _, err := service.PublishListing(ctx, seller.ID); err == nil || !strings.Contains(err.Error(), "at least 4 photos") {
		t.Fatalf("publish one photo short = %v", err)
	}
	addPhotos(1)
	if err := service.RemoveDraftImeiPhoto(ctx, seller.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := service.PublishListing(ctx, seller.ID); err == nil || !strings.Contains(err.Error(), "private photo") {
		t.Fatalf("publish without the IMEI photo = %v", err)
	}
	if _, err := service.SetDraftImeiPhoto(ctx, seller.ID, imeiKeyFor(seller.ID)); err != nil {
		t.Fatal(err)
	}
	withVideo, err := service.PublishListing(ctx, seller.ID)
	if err != nil {
		t.Fatalf("publish with all five: %v", err)
	}

	// The same phone can't be up twice.
	fill("490154203237518")
	addPublishPhotos(t, service, seller.ID)
	if _, err := service.PublishListing(ctx, seller.ID); err == nil || !strings.Contains(err.Error(), "already have a listing") {
		t.Fatalf("publish the same IMEI again = %v", err)
	}

	// Nor by unpublishing one, listing it again, then putting the first back.
	if err := service.DelistListing(ctx, seller.ID, withVideo.ID); err != nil {
		t.Fatal(err)
	}
	second, err := service.PublishListing(ctx, seller.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := service.RelistListing(ctx, seller.ID, withVideo.ID); !errors.Is(err, ErrGadgetAlreadyListed) {
		t.Fatalf("relist the same IMEI = %v", err)
	}
	if err := service.DelistListing(ctx, seller.ID, second.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := service.RelistListing(ctx, seller.ID, withVideo.ID); err != nil {
		t.Fatal(err)
	}

	fill("356938035643809")
	addPublishPhotos(t, service, seller.ID)
	if _, err := service.PublishListing(ctx, seller.ID); err != nil {
		t.Fatalf("publish without a video: %v", err)
	}

	_, all, err := service.SearchListings(ctx, ListingFilter{})
	if err != nil || all != 2 {
		t.Fatalf("all listings = %d, %v; want 2", all, err)
	}
	found, total, err := service.SearchListings(ctx, ListingFilter{WithVideo: true})
	if err != nil || total != 1 || found[0].ID != withVideo.ID {
		t.Fatalf("with a video = %d, %v; want only the one with a video", total, err)
	}
}
