package services

import (
	"context"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// WelcomeEmailWindow is how new an account must be to get the welcome email
// when it confirms its sign-up code, so accounts made before the email existed
// don't get a late "welcome".
const WelcomeEmailWindow = 7 * 24 * time.Hour

// WelcomeNewSocialAccount is how new a Google or Facebook account must be:
// only the sign-in that created it sends the welcome, never a later one.
const WelcomeNewSocialAccount = 10 * time.Minute

// ClaimWelcomeEmail marks the welcome email as sent and returns the user when
// this account should get it now: a buyer or seller whose email is confirmed,
// created within maxAge, and not welcomed before. Only the first caller gets
// true, so the email goes out once however many requests race.
func (s *AuthService) ClaimWelcomeEmail(ctx context.Context, userID uuid.UUID, maxAge time.Duration) (db.User, bool) {
	s.Mu.Lock()
	defer s.Mu.Unlock()

	user, ok := s.UsersByID[userID]
	if !ok || user.EmailVerifiedAt == nil || user.WelcomeEmailSentAt != nil {
		return db.User{}, false
	}
	if user.Role != db.RoleBuyer && user.Role != db.RoleSeller {
		return db.User{}, false // staff accounts are set up by an admin
	}
	if time.Since(user.CreatedAt) > maxAge {
		return db.User{}, false
	}
	now := time.Now()
	user.WelcomeEmailSentAt = &now
	return *user, true
}
