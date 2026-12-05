package services

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

const (
	testFacebookAppID     = "1234567890"
	testFacebookAppSecret = "fb-secret"
	testFacebookToken     = "user-access-token"
)

// fakeGraph serves debug_token and /me like the Graph API.
type fakeGraph struct {
	debugAppID string
	valid      bool
	debugUser  string
	meID       string
	email      string
	meStatus   int
}

func (g *fakeGraph) start(t *testing.T) {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		switch r.URL.Path {
		case "/" + FacebookGraphVersion + "/debug_token":
			if q.Get("access_token") != testFacebookAppID+"|"+testFacebookAppSecret {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			valid := g.valid && q.Get("input_token") == testFacebookToken
			_ = json.NewEncoder(w).Encode(map[string]any{"data": map[string]any{
				"app_id": g.debugAppID, "is_valid": valid, "user_id": g.debugUser,
			}})
		case "/" + FacebookGraphVersion + "/me":
			mac := hmac.New(sha256.New, []byte(testFacebookAppSecret))
			mac.Write([]byte(testFacebookToken))
			if q.Get("appsecret_proof") != hex.EncodeToString(mac.Sum(nil)) {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			if g.meStatus != 0 {
				w.WriteHeader(g.meStatus)
				return
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"id": g.meID, "name": "Face Book", "email": g.email})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	previous := FacebookGraphBaseURL
	FacebookGraphBaseURL = server.URL
	t.Cleanup(func() {
		FacebookGraphBaseURL = previous
		server.Close()
	})
}

func validFakeGraph() *fakeGraph {
	return &fakeGraph{debugAppID: testFacebookAppID, valid: true, debugUser: "fb-1", meID: "fb-1", email: "Face@Example.com"}
}

func TestVerifyFacebookIdentity(t *testing.T) {
	ctx := context.Background()

	g := validFakeGraph()
	g.start(t)
	identity, err := VerifyFacebookIdentity(ctx, testFacebookToken, testFacebookAppID, testFacebookAppSecret)
	if err != nil {
		t.Fatalf("valid token rejected: %v", err)
	}
	if identity.Subject != "fb-1" || identity.Email != "face@example.com" || identity.Name != "Face Book" {
		t.Fatalf("unexpected identity: %+v", identity)
	}

	if _, err := VerifyFacebookIdentity(ctx, testFacebookToken, "", ""); err == nil {
		t.Error("accepted while unconfigured")
	}
	if _, err := VerifyFacebookIdentity(ctx, "other-token", testFacebookAppID, testFacebookAppSecret); err == nil {
		t.Error("accepted an invalid token")
	}

	cases := map[string]func(*fakeGraph){
		"token from another app": func(g *fakeGraph) { g.debugAppID = "someone-else" },
		"token not valid":        func(g *fakeGraph) { g.valid = false },
		"user id mismatch":       func(g *fakeGraph) { g.meID = "fb-2" },
		"no email shared":        func(g *fakeGraph) { g.email = "" },
		"graph error":            func(g *fakeGraph) { g.meStatus = http.StatusBadRequest },
	}
	for name, mutate := range cases {
		g := validFakeGraph()
		mutate(g)
		g.start(t)
		if _, err := VerifyFacebookIdentity(ctx, testFacebookToken, testFacebookAppID, testFacebookAppSecret); err == nil {
			t.Errorf("%s: expected rejection", name)
		}
	}
}

func TestFacebookLoginKeepsLinksSeparateFromGoogle(t *testing.T) {
	service := NewAuthService()
	identity := &SocialIdentity{Subject: "shared-id", Email: "fb@example.com", Name: "FB"}

	if _, _, err := service.FacebookLogin(identity, "ua", "ip", false, "v1"); err == nil {
		t.Fatal("created account without accepting terms")
	}
	user, _, err := service.FacebookLogin(identity, "ua", "ip", true, "v1")
	if err != nil {
		t.Fatal(err)
	}
	if service.FacebookAccounts["shared-id"] != user.ID {
		t.Fatal("Facebook link not recorded")
	}
	if _, linked := service.GoogleAccounts["shared-id"]; linked {
		t.Fatal("Facebook ID leaked into Google links")
	}

	// The same email through Google reaches the same account.
	viaGoogle, _, err := service.GoogleLogin(&GoogleIdentity{Subject: "g-1", Email: "fb@example.com"}, "ua", "ip", false, "v1")
	if err != nil || viaGoogle.ID != user.ID {
		t.Fatalf("Google sign-in with same email = %v, %v", viaGoogle, err)
	}
}
