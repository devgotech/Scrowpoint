package services

import (
	"context"
	"fmt"
	"testing"

	"github.com/google/uuid"
)

const testMediaBaseURL = "https://cdn.example.test"

// testPhotoURL is a listing photo URL in the seller's own folder, the only
// kind AddDraftMedia accepts.
func testPhotoURL(sellerID uuid.UUID) string {
	return fmt.Sprintf("%s/%s/%s/%s.jpg", testMediaBaseURL, ListingPhotoFolder, sellerID, uuid.New())
}

// addPublishPhotos fills the draft up to the photos publishing needs: the
// listing photos it is short of, and the private IMEI photo.
func addPublishPhotos(t *testing.T, service *ListingService, sellerID uuid.UUID) {
	t.Helper()
	ctx := context.Background()
	draft, err := service.GetOrCreateDraft(ctx, sellerID)
	if err != nil {
		t.Fatal(err)
	}
	service.Mu.RLock()
	have := 0
	for _, m := range service.MediaByListing[draft.ID] {
		if m.MediaType != "video" {
			have++
		}
	}
	service.Mu.RUnlock()
	for ; have < MinListingPhotos; have++ {
		if _, err := service.AddDraftMedia(ctx, sellerID, MediaUploadInput{MediaURL: testPhotoURL(sellerID), MediaType: "photo"}); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := service.SetDraftImeiPhoto(ctx, sellerID, imeiKeyFor(sellerID)); err != nil {
		t.Fatal(err)
	}
}
