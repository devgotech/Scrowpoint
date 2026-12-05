package services

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

func TestSignUpAgainResumesAnUnverifiedAccount(t *testing.T) {
	ctx := context.Background()
	auth := NewAuthService()
	first, err := auth.SignUp(ctx, SignUpInput{Email: "Ada@Example.com", Password: "first-password", Name: "Ada First", Role: db.RoleBuyer})
	if err != nil {
		t.Fatal(err)
	}
	_, oldSession, err := auth.Login(ctx, "ada@example.com", "first-password", "ua", "ip")
	if err != nil {
		t.Fatal(err)
	}

	// The person never entered the email code, refreshed, and signs up again.
	again, err := auth.SignUp(ctx, SignUpInput{Email: "ada@example.com", Password: "second-password", Name: "Ada Obi", Role: db.RoleSeller})
	if err != nil {
		t.Fatalf("second sign-up = %v, want it to resume the unverified account", err)
	}
	if again.ID != first.ID || again.Name != "Ada Obi" || again.Role != db.RoleSeller || again.EmailVerifiedAt != nil {
		t.Fatalf("resumed account = %+v", again)
	}
	if len(auth.UsersByID) != 1 {
		t.Fatalf("users = %d, want 1", len(auth.UsersByID))
	}
	if !oldSession.IsRevoked {
		t.Fatal("the old sign-up's session should be ended")
	}
	if _, _, err := auth.Login(ctx, "ada@example.com", "first-password", "ua", "ip"); err == nil {
		t.Fatal("the old password should no longer work")
	}
	if _, _, err := auth.Login(ctx, "ada@example.com", "second-password", "ua", "ip"); err != nil {
		t.Fatalf("new password: %v", err)
	}
}

func TestSignUpAgainIsRefusedForProtectedAccounts(t *testing.T) {
	ctx := context.Background()
	now := time.Now()
	cases := map[string]func(auth *AuthService, u *db.User){
		"verified email":   func(_ *AuthService, u *db.User) { u.EmailVerifiedAt = &now },
		"admin":            func(_ *AuthService, u *db.User) { u.Role = db.RoleAdmin },
		"identity checked": func(_ *AuthService, u *db.User) { u.KYCStatus = db.KYCApproved },
		"legal name":       func(_ *AuthService, u *db.User) { u.LegalName = "ADA OBI" },
		"suspended":        func(_ *AuthService, u *db.User) { u.IsSuspended = true },
		"google linked":    func(a *AuthService, u *db.User) { a.GoogleAccounts["google-sub"] = u.ID },
		"facebook linked":  func(a *AuthService, u *db.User) { a.FacebookAccounts["fb-id"] = u.ID },
		"two-step on": func(a *AuthService, u *db.User) {
			a.TwoFactor[u.ID] = &TwoFactorState{Enabled: true}
		},
	}
	for name, protect := range cases {
		t.Run(name, func(t *testing.T) {
			auth := NewAuthService()
			user, err := auth.SignUp(ctx, SignUpInput{Email: "ada@example.com", Password: "first-password", Name: "Ada"})
			if err != nil {
				t.Fatal(err)
			}
			protect(auth, user)
			if _, err := auth.SignUp(ctx, SignUpInput{Email: "ada@example.com", Password: "other-password", Name: "Eve"}); err == nil {
				t.Fatal("a protected account was taken over by a new sign-up")
			}
			if user.Name != "Ada" {
				t.Fatalf("account changed: name %q", user.Name)
			}
		})
	}
}

func TestPasswordResetVerifiesEmailAndSignsOutEverywhere(t *testing.T) {
	ctx := context.Background()
	auth := NewAuthService()
	user, err := auth.SignUp(ctx, SignUpInput{Email: "ada@example.com", Password: "first-password", Name: "Ada"})
	if err != nil {
		t.Fatal(err)
	}
	_, session, err := auth.Login(ctx, "ada@example.com", "first-password", "ua", "ip")
	if err != nil {
		t.Fatal(err)
	}
	token := "reset-" + uuid.NewString()
	auth.TokensByValue[token] = &VerificationToken{Token: token, UserID: user.ID, TokenType: "password_reset", ExpiresAt: time.Now().Add(time.Hour)}

	if err := auth.ResetPassword(ctx, token, "new-password-1"); err != nil {
		t.Fatal(err)
	}
	if user.EmailVerifiedAt == nil {
		t.Fatal("completing a reset from the inbox should verify the email")
	}
	if !session.IsRevoked {
		t.Fatal("existing sessions should be signed out after a reset")
	}
	if _, _, err := auth.Login(ctx, "ada@example.com", "new-password-1", "ua", "ip"); err != nil {
		t.Fatalf("sign in with the new password: %v", err)
	}
}
