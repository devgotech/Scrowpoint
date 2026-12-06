package services

import (
	"fmt"

	"github.com/google/uuid"
)

const testMediaBaseURL = "https://cdn.example.test"

// testPhotoURL is a listing photo URL in the seller's own folder, the only
// kind AddDraftMedia accepts.
func testPhotoURL(sellerID uuid.UUID) string {
	return fmt.Sprintf("%s/%s/%s/%s.jpg", testMediaBaseURL, ListingPhotoFolder, sellerID, uuid.New())
}
