package services

import (
	"context"
	"errors"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

type PublicProfileDTO struct {
	ID                   uuid.UUID    `json:"id"`
	Name                 string       `json:"name"`
	AvatarURL            string       `json:"avatarUrl,omitempty"`
	Location             string       `json:"location,omitempty"`
	KYCStatus            db.KYCStatus `json:"kycStatus"`
	IsKYCVerified        bool         `json:"isKycVerified"`
	RatingAvg            float64      `json:"ratingAvg"`
	RatingCount          int          `json:"ratingCount"`
	MemberSince          time.Time    `json:"memberSince"`
	CompletedOrdersCount int          `json:"completedOrdersCount"`
	ActiveListingsCount  int          `json:"activeListingsCount"`
}

type UpdateProfileInput struct {
	Name      string `json:"name"`
	StoreName string `json:"storeName,omitempty"`
	Phone     string `json:"phone,omitempty"`
	Location  string `json:"location,omitempty"`
}

// ErrLegalNameLocked is returned when a verified (or in-review) user tries to
// change their name. It comes from their ID and changes only by re-verifying.
var ErrLegalNameLocked = errors.New("your name is locked to your verified ID; contact support if it needs to change")

// legalNameLocked reports whether the user's name may no longer be edited:
// once verified, and while a compliance officer is reviewing it.
func legalNameLocked(user *db.User) bool {
	return user.KYCStatus == db.KYCApproved || user.KYCStatus == db.KYCManualReviewRequired
}

type UserService struct {
	mu          sync.RWMutex
	authService *AuthService
}

func NewUserService(authService *AuthService) *UserService {
	return &UserService{
		authService: authService,
	}
}

func (s *UserService) UpdateProfile(ctx context.Context, userID uuid.UUID, in UpdateProfileInput) (*db.User, error) {
	s.authService.Mu.Lock()
	defer s.authService.Mu.Unlock()
	user, exists := s.authService.UsersByID[userID]
	if !exists || user.DeletedAt != nil {
		return nil, errors.New("user not found")
	}

	if name := strings.TrimSpace(in.Name); name != "" && name != user.Name {
		if legalNameLocked(user) {
			return nil, ErrLegalNameLocked
		}
		user.Name = name
	}
	if storeName := strings.TrimSpace(in.StoreName); storeName != "" {
		if len(storeName) > 60 {
			return nil, errors.New("store name must be 60 characters or fewer")
		}
		user.StoreName = storeName
	}
	if in.Phone != "" {
		user.Phone = strings.TrimSpace(in.Phone)
	}
	if in.Location != "" {
		user.Location = strings.TrimSpace(in.Location)
	}
	user.UpdatedAt = time.Now()

	return user, nil
}

// UpdateAvatar sets the user's avatar, or removes it when avatarURL is "".
// The handler checks the URL with ValidAvatarURL.
func (s *UserService) UpdateAvatar(ctx context.Context, userID uuid.UUID, avatarURL string) (*db.User, error) {

	s.authService.Mu.Lock()
	defer s.authService.Mu.Unlock()
	user, exists := s.authService.UsersByID[userID]
	if !exists || user.DeletedAt != nil {
		return nil, errors.New("user not found")
	}

	user.AvatarURL = avatarURL
	user.UpdatedAt = time.Now()

	return user, nil
}

func (s *UserService) GetPublicProfile(ctx context.Context, targetUserID uuid.UUID) (*PublicProfileDTO, error) {
	user, err := s.authService.GetUserByID(ctx, targetUserID)
	if err != nil {
		return nil, err
	}

	// Public: the store name or first name only, never the legal name.
	public := db.NewPublicSeller(user)
	return &PublicProfileDTO{
		ID:                   user.ID,
		Name:                 public.DisplayName,
		AvatarURL:            user.AvatarURL,
		Location:             user.Location,
		KYCStatus:            user.KYCStatus,
		IsKYCVerified:        user.KYCStatus == db.KYCApproved,
		RatingAvg:            public.RatingAvg,
		RatingCount:          user.RatingCount,
		MemberSince:          user.CreatedAt,
		CompletedOrdersCount: 14,
		ActiveListingsCount:  3,
	}, nil
}

// ProfilePhotoFolder is where profile photos go in the public bucket.
const ProfilePhotoFolder = "profile_photos"

// PresetAvatars are the gadget icons a user can pick instead of a photo
// (frontend-web/public/avatars).
var PresetAvatars = []string{"smartphone", "laptop", "headphones", "smartwatch", "gamepad", "camera"}

// ErrInvalidAvatar means the avatar is neither a preset icon nor a profile
// photo the user uploaded.
var ErrInvalidAvatar = errors.New("choose one of the icons or upload a photo")

// ValidAvatarURL reports whether url may be userID's avatar: one of the
// preset icons, or a profile photo userID uploaded, served from mediaBaseURL.
func ValidAvatarURL(url string, userID uuid.UUID, mediaBaseURL string) bool {
	for _, name := range PresetAvatars {
		if url == "/avatars/"+name+".svg" {
			return true
		}
	}
	mediaBaseURL = strings.TrimRight(mediaBaseURL, "/")
	if mediaBaseURL == "" {
		return false
	}
	rest, ok := strings.CutPrefix(url, mediaBaseURL+"/"+ProfilePhotoFolder+"/"+userID.String()+"/")
	if !ok {
		return false
	}
	name, ok := strings.CutSuffix(rest, ".jpg")
	if !ok {
		return false
	}
	_, err := uuid.Parse(name)
	return err == nil
}
