package services

import (
	"context"
	"strings"
	"testing"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

func TestUpdateProfileAndAvatar(t *testing.T) {
	ctx := context.Background()
	auth := NewAuthService()
	user, err := auth.SignUp(ctx, SignUpInput{
		Email: "profile@example.com", Password: "test-pass-123", Name: "Original Name",
	})
	if err != nil {
		t.Fatalf("SignUp returned error: %v", err)
	}
	service := NewUserService(auth)

	updated, err := service.UpdateProfile(ctx, user.ID, UpdateProfileInput{
		Name:     "  Updated Name ",
		Phone:    " +2348000000000 ",
		Location: " Lagos ",
	})
	if err != nil {
		t.Fatalf("UpdateProfile returned error: %v", err)
	}
	if updated.Name != "Updated Name" || updated.Phone != "+2348000000000" || updated.Location != "Lagos" {
		t.Errorf("profile fields were not normalized: %+v", updated)
	}
	if got, err := service.UpdateAvatar(ctx, user.ID, "/avatars/laptop.svg"); err != nil || got.AvatarURL != "/avatars/laptop.svg" {
		t.Fatalf("UpdateAvatar = %+v, %v", got, err)
	}
	if got, err := service.UpdateAvatar(ctx, user.ID, ""); err != nil || got.AvatarURL != "" {
		t.Fatalf("removing the avatar = %+v, %v", got, err)
	}

	user.KYCStatus = db.KYCApproved
	profile, err := service.GetPublicProfile(ctx, user.ID)
	if err != nil {
		t.Fatalf("GetPublicProfile returned error: %v", err)
	}
	// Only the first name is public, never the full (legal) name.
	if profile.Name != strings.Fields(updated.Name)[0] || profile.Name == updated.Name || profile.AvatarURL != user.AvatarURL || !profile.IsKYCVerified {
		t.Errorf("public profile did not reflect user data: %+v", profile)
	}
	if _, err := service.GetPublicProfile(ctx, uuid.New()); err == nil {
		t.Fatal("GetPublicProfile returned an unknown user")
	}
}

func TestOnlyPresetIconsAndOwnPhotosCanBeAvatars(t *testing.T) {
	owner, other := uuid.New(), uuid.New()
	const cdn = "https://media.scrowpoint.test"
	photo := cdn + "/" + ProfilePhotoFolder + "/" + owner.String() + "/" + uuid.NewString() + ".jpg"
	cases := []struct {
		url  string
		base string
		want bool
	}{
		{"/avatars/smartphone.svg", cdn, true},
		{"/avatars/camera.svg", "", true},
		{photo, cdn, true},
		{photo, cdn + "/", true},
		{photo, "", false}, // no media server configured
		{cdn + "/" + ProfilePhotoFolder + "/" + other.String() + "/" + uuid.NewString() + ".jpg", cdn, false},
		{cdn + "/" + ListingPhotoFolder + "/" + owner.String() + "/" + uuid.NewString() + ".jpg", cdn, false},
		{cdn + "/" + ProfilePhotoFolder + "/" + owner.String() + "/../x.jpg", cdn, false},
		{"/avatars/face.svg", cdn, false},
		{"data:image/png;base64,AAAA", cdn, false},
		{"https://evil.test/" + ProfilePhotoFolder + "/" + owner.String() + "/" + uuid.NewString() + ".jpg", cdn, false},
		{"javascript:alert(1)", cdn, false},
	}
	for _, tc := range cases {
		if got := ValidAvatarURL(tc.url, owner, tc.base); got != tc.want {
			t.Errorf("ValidAvatarURL(%q, base %q) = %v, want %v", tc.url, tc.base, got, tc.want)
		}
	}
}
