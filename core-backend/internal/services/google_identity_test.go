package services

import (
	"context"
	"crypto/rand"
	"crypto/rsa"
	"errors"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"
)

const testGoogleClientID = "client-123.apps.googleusercontent.com"

type staticGoogleKeys map[string]*rsa.PublicKey

func (k staticGoogleKeys) Key(_ context.Context, kid string) (*rsa.PublicKey, error) {
	if key, ok := k[kid]; ok {
		return key, nil
	}
	return nil, errors.New("unknown key")
}

func useTestGoogleKey(t *testing.T) *rsa.PrivateKey {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	previous := GoogleKeySource
	GoogleKeySource = staticGoogleKeys{"kid-1": &key.PublicKey}
	t.Cleanup(func() { GoogleKeySource = previous })
	return key
}

func signGoogleToken(t *testing.T, key *rsa.PrivateKey, overrides jwt.MapClaims) string {
	t.Helper()
	claims := jwt.MapClaims{
		"iss":            "https://accounts.google.com",
		"aud":            testGoogleClientID,
		"sub":            "google-sub-1",
		"email":          "Person@Gmail.com",
		"email_verified": true,
		"name":           "Person One",
		"exp":            time.Now().Add(time.Hour).Unix(),
		"iat":            time.Now().Unix(),
	}
	for k, v := range overrides {
		if v == nil {
			delete(claims, k)
		} else {
			claims[k] = v
		}
	}
	token := jwt.NewWithClaims(jwt.SigningMethodRS256, claims)
	token.Header["kid"] = "kid-1"
	signed, err := token.SignedString(key)
	if err != nil {
		t.Fatal(err)
	}
	return signed
}

func TestVerifyGoogleIdentity(t *testing.T) {
	key := useTestGoogleKey(t)
	ctx := context.Background()

	identity, err := VerifyGoogleIdentity(ctx, signGoogleToken(t, key, nil), testGoogleClientID)
	if err != nil {
		t.Fatalf("valid token rejected: %v", err)
	}
	if identity.Subject != "google-sub-1" || identity.Email != "person@gmail.com" || identity.Name != "Person One" {
		t.Fatalf("unexpected identity: %+v", identity)
	}

	otherKey, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	cases := map[string]string{
		"wrong audience":    signGoogleToken(t, key, jwt.MapClaims{"aud": "someone-else"}),
		"wrong issuer":      signGoogleToken(t, key, jwt.MapClaims{"iss": "https://evil.example"}),
		"expired":           signGoogleToken(t, key, jwt.MapClaims{"exp": time.Now().Add(-time.Hour).Unix()}),
		"no expiry":         signGoogleToken(t, key, jwt.MapClaims{"exp": nil}),
		"unverified email":  signGoogleToken(t, key, jwt.MapClaims{"email_verified": false}),
		"missing subject":   signGoogleToken(t, key, jwt.MapClaims{"sub": ""}),
		"foreign signature": signGoogleToken(t, otherKey, nil),
		"not a token":       "not-a-jwt",
	}
	for name, credential := range cases {
		if _, err := VerifyGoogleIdentity(ctx, credential, testGoogleClientID); err == nil {
			t.Errorf("%s: expected rejection", name)
		}
	}
	if _, err := VerifyGoogleIdentity(ctx, signGoogleToken(t, key, nil), ""); err == nil {
		t.Error("expected rejection when client ID is not configured")
	}

	unsigned := jwt.NewWithClaims(jwt.SigningMethodNone, jwt.MapClaims{
		"iss": "accounts.google.com", "aud": testGoogleClientID, "sub": "x",
		"email": "a@b.com", "email_verified": true, "exp": time.Now().Add(time.Hour).Unix(),
	})
	unsigned.Header["kid"] = "kid-1"
	none, _ := unsigned.SignedString(jwt.UnsafeAllowNoneSignatureType)
	if _, err := VerifyGoogleIdentity(ctx, none, testGoogleClientID); err == nil {
		t.Error("alg=none token accepted")
	}
}

func TestGoogleLoginCreatesLinksAndReusesAccounts(t *testing.T) {
	service := NewAuthService()
	identity := &GoogleIdentity{Subject: "sub-1", Email: "new@gmail.com", Name: "New Person"}

	if _, _, err := service.GoogleLogin(identity, "ua", "ip", false, "v1"); err == nil {
		t.Fatal("new account created without accepting terms")
	}
	user, session, err := service.GoogleLogin(identity, "ua", "ip", true, "v1")
	if err != nil {
		t.Fatalf("GoogleLogin: %v", err)
	}
	if user.EmailVerifiedAt == nil || user.TermsVersion != "v1" || session.UserID != user.ID {
		t.Fatalf("unexpected new user/session: %+v %+v", user, session)
	}

	// Same Google account with a changed email is still the same user.
	again, _, err := service.GoogleLogin(&GoogleIdentity{Subject: "sub-1", Email: "renamed@gmail.com"}, "ua", "ip", false, "v1")
	if err != nil || again.ID != user.ID {
		t.Fatalf("returning Google user not matched by subject: %v", err)
	}

	// An existing verified password account is linked by email and keeps its password.
	existing, err := service.SignUp(context.Background(), SignUpInput{Email: "pw@gmail.com", Password: "test-pass-123", Name: "Pw"})
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	existing.EmailVerifiedAt = &now
	hash := existing.PasswordHash
	linked, _, err := service.GoogleLogin(&GoogleIdentity{Subject: "sub-2", Email: "pw@gmail.com"}, "ua", "ip", false, "v1")
	if err != nil || linked.ID != existing.ID || linked.PasswordHash != hash {
		t.Fatalf("verified account not linked cleanly: %v", err)
	}
	if service.GoogleAccounts["sub-2"] != existing.ID {
		t.Fatal("Google account link not recorded")
	}

	existing.IsSuspended = true
	if _, _, err := service.GoogleLogin(&GoogleIdentity{Subject: "sub-2", Email: "pw@gmail.com"}, "ua", "ip", false, "v1"); err == nil {
		t.Fatal("suspended account signed in with Google")
	}
}

func TestGoogleLoginInvalidatesSquattedUnverifiedAccount(t *testing.T) {
	service := NewAuthService()
	ctx := context.Background()
	squatter, err := service.SignUp(ctx, SignUpInput{Email: "victim@gmail.com", Password: "attacker-pass", Name: "Squatter"})
	if err != nil {
		t.Fatal(err)
	}
	_, squatterSession, err := service.Login(ctx, "victim@gmail.com", "attacker-pass", "ua", "ip")
	if err != nil {
		t.Fatal(err)
	}

	user, _, err := service.GoogleLogin(&GoogleIdentity{Subject: "victim-sub", Email: "victim@gmail.com"}, "ua", "ip", false, "v1")
	if err != nil || user.ID != squatter.ID {
		t.Fatalf("GoogleLogin: %v", err)
	}
	if user.EmailVerifiedAt == nil {
		t.Fatal("email not marked verified")
	}
	if bcrypt.CompareHashAndPassword([]byte(user.PasswordHash), []byte("attacker-pass")) == nil {
		t.Fatal("pre-existing password still works after Google proved email ownership")
	}
	if _, err := service.ValidateSession(ctx, user.ID, squatterSession.ID); err == nil {
		t.Fatal("pre-existing session still valid")
	}
}

func TestLinkGoogleAccount(t *testing.T) {
	service := NewAuthService()
	ctx := context.Background()
	a, _ := service.SignUp(ctx, SignUpInput{Email: "a@example.com", Password: "test-pass-123", Name: "A"})
	b, _ := service.SignUp(ctx, SignUpInput{Email: "b@example.com", Password: "test-pass-123", Name: "B"})

	if err := service.LinkGoogleAccount(uuid.New(), &GoogleIdentity{Subject: "s"}); err == nil {
		t.Fatal("linked to missing user")
	}
	if err := service.LinkGoogleAccount(a.ID, &GoogleIdentity{Subject: "s1", Email: "other@gmail.com"}); err != nil {
		t.Fatal(err)
	}
	if err := service.LinkGoogleAccount(a.ID, &GoogleIdentity{Subject: "s1"}); err != nil {
		t.Fatalf("relinking same account should be a no-op: %v", err)
	}
	if err := service.LinkGoogleAccount(b.ID, &GoogleIdentity{Subject: "s1"}); err == nil {
		t.Fatal("Google account linked to two users")
	}
	if err := service.LinkGoogleAccount(a.ID, &GoogleIdentity{Subject: "s2"}); err != nil {
		t.Fatal(err)
	}
	if _, still := service.GoogleAccounts["s1"]; still {
		t.Fatal("old Google link not replaced")
	}
	user, _, err := service.GoogleLogin(&GoogleIdentity{Subject: "s2", Email: "different@gmail.com"}, "ua", "ip", false, "v1")
	if err != nil || user.ID != a.ID {
		t.Fatalf("linked Google account did not sign in as its user: %v", err)
	}
}

func TestLinkGoogleConfirmedWithTwoStepAndNoPassword(t *testing.T) {
	service := NewAuthService()
	ctx := context.Background()
	user, _ := service.SignUp(ctx, SignUpInput{Email: "a@example.com", Password: "test-pass-123", Name: "A"})
	service.TwoFactor[user.ID] = &TwoFactorState{Enabled: true, RecoveryHashes: []string{hashInvitationToken(normaliseRecoveryCode("abcd-ef12"))}}
	id := &GoogleIdentity{Subject: "s1", Email: "A@example.com"}

	if _, _, err := service.LinkGoogleConfirmed(user.ID, id, "test-pass-123", ""); err != ErrTwoFactorRequired {
		t.Fatalf("no code: %v", err)
	}
	if _, _, err := service.LinkGoogleConfirmed(user.ID, id, "test-pass-123", "000000"); err == nil {
		t.Fatal("wrong code accepted")
	}
	if _, _, err := service.LinkGoogleConfirmed(user.ID, id, "test-pass-123", "abcd-ef12"); err != nil {
		t.Fatalf("right password and code: %v", err)
	}
	if st := service.GoogleLinkStatus(user.ID); !st.Linked || st.Email != "a...@example.com" || !st.NeedsTwoFactor {
		t.Fatalf("status = %+v", st)
	}

	// An account made with Google has no password and no two-step code: the
	// Google sign-in for its own email is the confirmation.
	g, _, err := service.GoogleLogin(&GoogleIdentity{Subject: "s9", Email: "g@gmail.com"}, "ua", "ip", true, "v1")
	if err != nil {
		t.Fatal(err)
	}
	if _, _, err := service.LinkGoogleConfirmed(g.ID, &GoogleIdentity{Subject: "s10", Email: "x@gmail.com"}, "", ""); err != ErrGoogleEmailMismatch {
		t.Fatalf("mismatch: %v", err)
	}
	if _, err := service.UnlinkGoogle(g.ID, "", ""); err != ErrGoogleNeedsPassword {
		t.Fatalf("unlink without password: %v", err)
	}
}
