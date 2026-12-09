package services

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

func TestClaimWelcomeEmailOncePerNewCustomer(t *testing.T) {
	ctx := context.Background()
	auth := NewAuthService()
	now := time.Now()
	add := func(role db.UserRole, verified bool, age time.Duration) uuid.UUID {
		u := &db.User{ID: uuid.New(), Email: uuid.NewString() + "@example.test", Name: "Ada", Role: role, CreatedAt: now.Add(-age)}
		if verified {
			u.EmailVerifiedAt = &now
		}
		auth.UsersByID[u.ID] = u
		return u.ID
	}

	fresh := add(db.RoleBuyer, true, time.Hour)
	if user, ok := auth.ClaimWelcomeEmail(ctx, fresh, WelcomeEmailWindow); !ok || user.Email == "" {
		t.Fatal("a new verified buyer wasn't welcomed")
	}
	if _, ok := auth.ClaimWelcomeEmail(ctx, fresh, WelcomeEmailWindow); ok {
		t.Error("the welcome email was claimed twice")
	}
	if auth.UsersByID[fresh].WelcomeEmailSentAt == nil {
		t.Error("WelcomeEmailSentAt wasn't recorded")
	}

	for name, id := range map[string]uuid.UUID{
		"unverified":    add(db.RoleSeller, false, time.Hour),
		"old account":   add(db.RoleBuyer, true, WelcomeEmailWindow+time.Hour),
		"staff account": add(db.RoleMediator, true, time.Hour),
		"unknown":       uuid.New(),
	} {
		if _, ok := auth.ClaimWelcomeEmail(ctx, id, WelcomeEmailWindow); ok {
			t.Errorf("%s was welcomed", name)
		}
	}

	// A Google or Facebook sign-in welcomes only the account it just created.
	social := add(db.RoleBuyer, true, time.Hour)
	if _, ok := auth.ClaimWelcomeEmail(ctx, social, WelcomeNewSocialAccount); ok {
		t.Error("an hour-old account was welcomed at a later social sign-in")
	}
	justMade := add(db.RoleBuyer, true, time.Second)
	if _, ok := auth.ClaimWelcomeEmail(ctx, justMade, WelcomeNewSocialAccount); !ok {
		t.Error("a just-created social account wasn't welcomed")
	}

	seller := add(db.RoleSeller, true, 6*24*time.Hour)
	if _, ok := auth.ClaimWelcomeEmail(ctx, seller, WelcomeEmailWindow); !ok {
		t.Error("a seller inside the window wasn't welcomed")
	}
}
