package handlers

import (
	"testing"

	"core-backend/internal/services"
)

func TestUploadTargetForProfilePhoto(t *testing.T) {
	handler := &MediaHandler{privateBucket: "private-media", publicBucket: "public-media", photoLimitMB: 3}
	target, err := handler.uploadTarget(purposeProfilePhoto, "image/jpeg")
	if err != nil {
		t.Fatalf("uploadTarget: %v", err)
	}
	// Public like a listing photo, and read back to check it has no location data.
	if target.folder != services.ProfilePhotoFolder || target.bucket != "public-media" || !target.public || !target.checkPhoto || target.maxBytes != 3*1024*1024 {
		t.Fatalf("unexpected target: %+v", target)
	}
	for _, contentType := range []string{"image/png", "image/webp", "video/mp4"} {
		if _, err := handler.uploadTarget(purposeProfilePhoto, contentType); err == nil {
			t.Errorf("profile photo accepted %s", contentType)
		}
	}
}
