package services

import (
	"context"
	"testing"

	"github.com/google/uuid"
)

func TestSignedInSessionsAndSignOutOthers(t *testing.T) {
	ctx := context.Background()
	auth := NewAuthService()
	user, err := auth.SignUp(ctx, SignUpInput{Email: "devices@example.com", Password: "test-pass-123", Name: "Device User"})
	if err != nil {
		t.Fatalf("SignUp: %v", err)
	}
	var ids []uuid.UUID
	for _, ua := range []string{"phone", "laptop", "tablet"} {
		_, s, err := auth.Login(ctx, user.Email, "test-pass-123", ua, "10.0.0.1")
		if err != nil {
			t.Fatalf("Login: %v", err)
		}
		ids = append(ids, s.ID)
	}
	// An identity-check handoff isn't a device the user would recognise.
	auth.Mu.Lock()
	auth.Sessions[ids[2]].Scope = SessionScopeKYC
	auth.Mu.Unlock()

	for _, s := range auth.SignedInSessions(user.ID) {
		if s.ID == ids[2] {
			t.Fatal("SignedInSessions listed an identity-check session")
		}
	}
	if n := auth.RevokeOtherSessions(user.ID, ids[0]); n < 2 {
		t.Fatalf("RevokeOtherSessions ended %d", n)
	}
	left := auth.SignedInSessions(user.ID)
	if len(left) != 1 || left[0].ID != ids[0] {
		t.Fatalf("after signing out others: %+v, want only %s", left, ids[0])
	}
}

func TestLinkGoogleAccountChanged(t *testing.T) {
	auth := NewAuthService()
	user, err := auth.SignUp(context.Background(), SignUpInput{Email: "link@example.com", Password: "test-pass-123", Name: "Link User"})
	if err != nil {
		t.Fatalf("SignUp: %v", err)
	}
	if auth.GoogleLinked(user.ID) {
		t.Fatal("GoogleLinked before linking")
	}
	steps := []struct {
		sub               string
		changed, replaced bool
	}{{"g-1", true, false}, {"g-1", false, false}, {"g-2", true, true}}
	for _, st := range steps {
		changed, replaced, err := auth.LinkGoogleAccountChanged(user.ID, &GoogleIdentity{Subject: st.sub})
		if err != nil || changed != st.changed || replaced != st.replaced {
			t.Fatalf("link %s: changed=%v replaced=%v err=%v; want %v %v", st.sub, changed, replaced, err, st.changed, st.replaced)
		}
	}
	if !auth.GoogleLinked(user.ID) {
		t.Fatal("GoogleLinked false after linking")
	}
}
