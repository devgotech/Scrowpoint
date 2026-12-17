package services

import (
	"context"
	"errors"
	"testing"
)

func TestGoogleSignUpCanSetAPasswordWithTheEmailedCode(t *testing.T) {
	ctx := context.Background()
	auth := NewAuthService()
	auth.Mu.Lock()
	user := auth.newOAuthUserLocked("google-only@example.com", "Google Only", "v1")
	auth.Mu.Unlock()
	if !user.PasswordUnset {
		t.Fatal("a Google sign-up should have no password set")
	}
	_, keep, err := auth.OAuthLoginWithTerms(ctx, "google", user.Email, user.Name, "g-1", "laptop", "", nil, "")
	if err != nil {
		t.Fatalf("sign in: %v", err)
	}
	_, other, _ := auth.OAuthLoginWithTerms(ctx, "google", user.Email, user.Name, "g-1", "phone", "", nil, "")

	if err := auth.SetPasswordWithCode(user.ID, keep.ID, "123456", "a-new-password"); !errors.Is(err, ErrPasswordSetExpired) {
		t.Fatalf("without a code sent: %v, want expired", err)
	}
	_, code, err := auth.StartPasswordSet(user.ID)
	if err != nil {
		t.Fatalf("StartPasswordSet: %v", err)
	}
	wrong := "000000"
	if code == wrong {
		wrong = "111111"
	}
	if err := auth.SetPasswordWithCode(user.ID, keep.ID, wrong, "a-new-password"); !errors.Is(err, ErrPasswordSetCode) {
		t.Fatalf("wrong code: %v", err)
	}
	if err := auth.SetPasswordWithCode(user.ID, keep.ID, code, "short"); err == nil {
		t.Fatal("accepted a 5-character password")
	}
	if err := auth.SetPasswordWithCode(user.ID, keep.ID, code, "a-new-password"); err != nil {
		t.Fatalf("SetPasswordWithCode: %v", err)
	}
	if user.PasswordUnset {
		t.Error("PasswordUnset still true after setting one")
	}
	if _, _, err := auth.Login(ctx, user.Email, "a-new-password", "", ""); err != nil {
		t.Errorf("can't sign in with the new password: %v", err)
	}
	if _, err := auth.ValidateSession(ctx, user.ID, other.ID); err == nil {
		t.Error("the other device is still signed in")
	}
	if _, err := auth.ValidateSession(ctx, user.ID, keep.ID); err != nil {
		t.Errorf("this device was signed out: %v", err)
	}
	if err := auth.SetPasswordWithCode(user.ID, keep.ID, code, "another-password"); !errors.Is(err, ErrPasswordSetExpired) {
		t.Fatalf("code reused: %v", err)
	}
}

func TestPasswordSetCodeLocksAfterFiveWrongTries(t *testing.T) {
	auth := NewAuthService()
	user, err := auth.SignUp(context.Background(), SignUpInput{Email: "tries@example.com", Password: "test-pass-123", Name: "Tries"})
	if err != nil {
		t.Fatalf("SignUp: %v", err)
	}
	if user.PasswordUnset {
		t.Fatal("an email sign-up has a password")
	}
	_, code, _ := auth.StartPasswordSet(user.ID)
	wrong := "000000"
	if code == wrong {
		wrong = "111111"
	}
	for i := 0; i < 4; i++ {
		_ = auth.SetPasswordWithCode(user.ID, [16]byte{}, wrong, "a-new-password")
	}
	if err := auth.SetPasswordWithCode(user.ID, [16]byte{}, wrong, "a-new-password"); !errors.Is(err, ErrPasswordSetExpired) {
		t.Fatalf("5th wrong try: %v, want expired", err)
	}
	if err := auth.SetPasswordWithCode(user.ID, [16]byte{}, code, "a-new-password"); !errors.Is(err, ErrPasswordSetExpired) {
		t.Fatalf("right code after lockout: %v, want expired", err)
	}
}
