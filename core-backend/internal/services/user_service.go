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

func (s *UserService) UpdateAvatar(ctx context.Context, userID uuid.UUID, avatarURL string) (*db.User, error) {
	if avatarURL == "" {
		return nil, errors.New("avatar URL cannot be empty")
	}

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

	return &PublicProfileDTO{
		ID:                   user.ID,
		Name:                 user.Name,
		AvatarURL:            user.AvatarURL,
		Location:             user.Location,
		KYCStatus:            user.KYCStatus,
		IsKYCVerified:        user.KYCStatus == db.KYCApproved,
		RatingAvg:            user.RatingAvg,
		RatingCount:          user.RatingCount,
		MemberSince:          user.CreatedAt,
		CompletedOrdersCount: 14,
		ActiveListingsCount:  3,
	}, nil
}
