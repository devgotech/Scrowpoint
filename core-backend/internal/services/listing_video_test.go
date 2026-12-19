package services

import (
	"context"
	"errors"
	"fmt"
	"testing"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

func testVideoURL(sellerID uuid.UUID, ext string) string {
	return fmt.Sprintf("%s/%s/%s/%s%s", testMediaBaseURL, ListingVideoFolder, sellerID, uuid.New(), ext)
}

func TestListingVideoIsOptionalOneAndChecked(t *testing.T) {
	ctx := context.Background()
	auth := NewAuthService()
	seller, err := auth.SignUp(ctx, SignUpInput{Email: "video-seller@example.com", Password: "test-pass-123", Name: "Seller"})
	if err != nil {
		t.Fatal(err)
	}
	other, _ := auth.SignUp(ctx, SignUpInput{Email: "video-other@example.com", Password: "test-pass-123", Name: "Other"})
	auth.Mu.Lock()
	seller.KYCStatus = db.KYCApproved
	auth.Mu.Unlock()
	service := NewListingService(auth)
	service.MediaBaseURL = testMediaBaseURL
	if _, err := service.UpdateDraft(ctx, seller.ID, withDetails(DraftListingInput{
		Category: "smartphone", Brand: "Apple", Model: "iPhone 13", Condition: db.ConditionGood, Storage: "128GB", Price: 300000, IMEI: "490154203237518",
		LocationCity: "Ikeja", LocationState: "Lagos", DeliveryFeeMode: db.DeliveryFeeOnCollection,
	})); err != nil {
		t.Fatal(err)
	}

	bad := []MediaUploadInput{
		{MediaURL: testVideoURL(seller.ID, ".mp4"), MediaType: "video", DurationSec: 20},  // too short
		{MediaURL: testVideoURL(seller.ID, ".mp4"), MediaType: "video", DurationSec: 120}, // too long
		{MediaURL: testVideoURL(other.ID, ".mp4"), MediaType: "video", DurationSec: 45},   // someone else's folder
		{MediaURL: testVideoURL(seller.ID, ".mov"), MediaType: "video", DurationSec: 45},  // not recorded here
		{MediaURL: testPhotoURL(seller.ID), MediaType: "video", DurationSec: 45},          // a photo
	}
	for i, in := range bad {
		if _, err := service.AddDraftMedia(ctx, seller.ID, in); err == nil {
			t.Errorf("bad video %d was accepted", i)
		}
	}

	// A video alone can't publish: photos are still required.
	first, err := service.AddDraftMedia(ctx, seller.ID, MediaUploadInput{MediaURL: testVideoURL(seller.ID, ".webm"), MediaType: "video", DurationSec: 45})
	if err != nil {
		t.Fatalf("draft video: %v", err)
	}
	if _, err := service.PublishListing(ctx, seller.ID); err == nil {
		t.Fatal("published with a video and no photo")
	}
	// A second recording replaces the first, and doesn't count as a photo.
	second, err := service.AddDraftMedia(ctx, seller.ID, MediaUploadInput{MediaURL: testVideoURL(seller.ID, ".mp4"), MediaType: "video", DurationSec: 91})
	if err != nil {
		t.Fatalf("replacing video: %v", err)
	}
	if second.DurationSec != MaxListingVideoSeconds {
		t.Errorf("duration = %d, want it capped at %d", second.DurationSec, MaxListingVideoSeconds)
	}
	for i := 0; i < MaxListingPhotos; i++ {
		if _, err := service.AddDraftMedia(ctx, seller.ID, MediaUploadInput{MediaURL: testPhotoURL(seller.ID), MediaType: "photo"}); err != nil {
			t.Fatalf("photo %d: %v", i+1, err)
		}
	}
	addPublishPhotos(t, service, seller.ID)
	listing, err := service.PublishListing(ctx, seller.ID)
	if err != nil {
		t.Fatalf("publish: %v", err)
	}
	videos := 0
	for _, m := range listing.Media {
		if m.MediaType == "video" {
			videos++
			if m.ID != second.ID || m.ID == first.ID {
				t.Error("the listing kept the replaced video")
			}
		}
	}
	if videos != 1 || len(listing.Media) != MaxListingPhotos+1 {
		t.Fatalf("published media = %d (videos %d), want %d photos and 1 video", len(listing.Media), videos, MaxListingPhotos)
	}

	// On a published listing: only its seller, and not while a buyer has an order on it.
	if _, err := service.SetListingVideo(ctx, other.ID, listing.ID, MediaUploadInput{MediaURL: testVideoURL(other.ID, ".mp4"), DurationSec: 40}); err == nil {
		t.Error("another account changed the video")
	}
	if err := service.RemoveListingVideo(ctx, seller.ID, listing.ID); err != nil {
		t.Fatalf("remove: %v", err)
	}
	if err := service.RemoveListingVideo(ctx, seller.ID, listing.ID); err == nil {
		t.Error("removed a video twice")
	}
	if err := service.LockListing(ctx, listing.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := service.SetListingVideo(ctx, seller.ID, listing.ID, MediaUploadInput{MediaURL: testVideoURL(seller.ID, ".mp4"), DurationSec: 40}); !errors.Is(err, ErrListingInEscrow) {
		t.Errorf("video on a listing in escrow = %v, want ErrListingInEscrow", err)
	}
	if err := service.UnlockListing(ctx, listing.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := service.SetListingVideo(ctx, seller.ID, listing.ID, MediaUploadInput{MediaURL: testVideoURL(seller.ID, ".mp4"), DurationSec: 40}); err != nil {
		t.Errorf("adding a video to a live listing: %v", err)
	}
	got, _ := service.GetListingByID(ctx, listing.ID)
	if n := len(got.Media); n != MaxListingPhotos+1 || got.Media[n-1].MediaType != "video" {
		t.Errorf("public listing media = %+v", got.Media)
	}
}
