package services

import (
	"context"
	"errors"
	"testing"

	"core-backend/internal/db"
)

func TestIsCommonPassword(t *testing.T) {
	for _, p := range []string{
		"password", "Password", "12345678", "87654321", "abcdefgh", "aaaaaaaa", "11111111",
		"password2026!", "Qwerty123", "iloveyou12", "Scrowpoint1", "qwertyuiop", "1q2w3e4r",
	} {
		if !isCommonPassword(p) {
			t.Errorf("%q was allowed", p)
		}
	}
	for _, p := range []string{
		"green-lamp-river-7", "Tunde&Ada2026x", "correct horse battery", "Mypassword is long", "kola nut tea",
	} {
		if isCommonPassword(p) {
			t.Errorf("%q was refused", p)
		}
	}
}

func TestCommonPasswordRefusedOnEveryPath(t *testing.T) {
	ctx := context.Background()
	auth := NewAuthService()

	if _, err := auth.SignUp(ctx, SignUpInput{Email: "common@example.com", Password: "password123", Name: "Ada Obi", Role: db.RoleBuyer}); !errors.Is(err, ErrCommonPassword) {
		t.Fatalf("sign-up: err = %v, want ErrCommonPassword", err)
	}
	// Too short still gets the length message first.
	if _, err := auth.SignUp(ctx, SignUpInput{Email: "short@example.com", Password: "abc", Name: "Ada Obi", Role: db.RoleBuyer}); errors.Is(err, ErrCommonPassword) || err == nil {
		t.Fatalf("short password: err = %v, want the length error", err)
	}

	user := &db.User{Role: db.RoleBuyer}
	if err := checkNewPassword(user, "12345678"); !errors.Is(err, ErrCommonPassword) {
		t.Fatalf("checkNewPassword: err = %v, want ErrCommonPassword", err)
	}
	if err := checkNewPassword(user, "green-lamp-river-7"); err != nil {
		t.Fatalf("checkNewPassword good password: %v", err)
	}
	if err := auth.ResetPassword(ctx, "no-such-token", "password1"); !errors.Is(err, ErrCommonPassword) {
		t.Fatalf("reset: err = %v, want ErrCommonPassword", err)
	}
	if _, err := auth.AcceptMediatorInvitation(ctx, "no-such-token", "Ada Obi", "administrator1"); !errors.Is(err, ErrCommonPassword) {
		t.Fatalf("staff invite: err = %v, want ErrCommonPassword", err)
	}
}
