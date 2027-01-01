package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"core-backend/internal/api/handlers"
	"core-backend/internal/api/middleware"
	"core-backend/internal/db"
	"core-backend/internal/services"
)

func TestKYCHandoffToPhone(t *testing.T) {
	t.Setenv("ENV", "test")
	t.Setenv("FRONTEND_BASE_URL", "https://app.example")

	auth := services.NewAuthService()
	user, err := auth.SignUp(context.Background(), services.SignUpInput{
		Email: "handoff@example.com", Password: "test-pass-123", Name: "Handoff User",
	})
	if err != nil {
		t.Fatal(err)
	}
	tokens := middleware.NewAuthMiddleware("handoff-test-secret")
	tokens.SetSessionValidator(auth)
	desktopSession, err := auth.CreateSession(context.Background(), user.ID, "desktop", "127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}
	desktopToken, err := tokens.GenerateToken(user, desktopSession.ID, time.Hour)
	if err != nil {
		t.Fatal(err)
	}

	listings := services.NewListingService(auth)
	router := NewRouter(
		handlers.NewAuthHandler(auth, tokens),
		handlers.NewUserHandler(services.NewUserService(auth)),
		handlers.NewKYCHandler(services.NewKYCService(auth, nil)),
		handlers.NewListingHandler(listings),
		nil, nil, nil, nil, nil, nil,
		tokens,
		handlers.NewMediaHandler(),
	)

	call := func(method, path, token, body string) (int, map[string]any) {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		if token != "" {
			req.Header.Set("Authorization", "Bearer "+token)
		}
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		var envelope struct {
			Data map[string]any `json:"data"`
		}
		_ = json.Unmarshal(rec.Body.Bytes(), &envelope)
		return rec.Code, envelope.Data
	}

	// Desktop asks for a handoff link.
	status, data := call(http.MethodPost, "/api/kyc/handoff", desktopToken, "")
	if status != http.StatusCreated {
		t.Fatalf("create handoff = %d", status)
	}
	link, _ := url.Parse(data["url"].(string))
	if link.Host != "app.example" || link.Path != "/kyc-handoff" {
		t.Fatalf("unexpected handoff URL %q", data["url"])
	}
	code := link.Query().Get("code")

	// The phone redeems it once.
	status, data = call(http.MethodPost, "/api/auth/kyc-handoff/redeem", "", `{"code":"`+code+`"}`)
	if status != http.StatusOK {
		t.Fatalf("redeem = %d", status)
	}
	phoneToken := data["token"].(string)
	if status, _ := call(http.MethodPost, "/api/auth/kyc-handoff/redeem", "", `{"code":"`+code+`"}`); status != http.StatusUnauthorized {
		t.Fatalf("second redeem = %d, want 401", status)
	}
	if status, _ := call(http.MethodPost, "/api/auth/kyc-handoff/redeem", "", `{"code":"not-a-code"}`); status != http.StatusUnauthorized {
		t.Fatalf("bogus code = %d, want 401", status)
	}

	// The phone session can do KYC but nothing else.
	if status, _ := call(http.MethodGet, "/api/kyc/status", phoneToken, ""); status != http.StatusOK {
		t.Fatalf("phone KYC status = %d", status)
	}
	if status, _ := call(http.MethodGet, "/api/users/me", phoneToken, ""); status != http.StatusOK {
		t.Fatalf("phone /users/me = %d", status)
	}
	for _, path := range []string{"/api/users/me/saved-listings", "/api/notifications", "/api/auth/sessions"} {
		if status, _ := call(http.MethodGet, path, phoneToken, ""); status != http.StatusForbidden {
			t.Errorf("phone %s = %d, want 403", path, status)
		}
	}
	// ...and can't mint more handoff links.
	if status, _ := call(http.MethodPost, "/api/kyc/handoff", phoneToken, ""); status != http.StatusForbidden {
		t.Fatalf("phone creating handoff = %d, want 403", status)
	}

	// A newer link replaces the older one.
	_, first := call(http.MethodPost, "/api/kyc/handoff", desktopToken, "")
	_, second := call(http.MethodPost, "/api/kyc/handoff", desktopToken, "")
	firstURL, _ := url.Parse(first["url"].(string))
	secondURL, _ := url.Parse(second["url"].(string))
	if status, _ := call(http.MethodPost, "/api/auth/kyc-handoff/redeem", "", `{"code":"`+firstURL.Query().Get("code")+`"}`); status != http.StatusUnauthorized {
		t.Fatalf("superseded code = %d, want 401", status)
	}
	if status, _ := call(http.MethodPost, "/api/auth/kyc-handoff/redeem", "", `{"code":"`+secondURL.Query().Get("code")+`"}`); status != http.StatusOK {
		t.Fatalf("latest code = %d, want 200", status)
	}

	// Expired codes don't work.
	_, third := call(http.MethodPost, "/api/kyc/handoff", desktopToken, "")
	thirdURL, _ := url.Parse(third["url"].(string))
	auth.Mu.Lock()
	for _, handoff := range auth.KYCHandoffs {
		handoff.ExpiresAt = time.Now().Add(-time.Second)
	}
	auth.Mu.Unlock()
	if status, _ := call(http.MethodPost, "/api/auth/kyc-handoff/redeem", "", `{"code":"`+thirdURL.Query().Get("code")+`"}`); status != http.StatusUnauthorized {
		t.Fatalf("expired code = %d, want 401", status)
	}

	// Verified users don't get handoff links.
	auth.Mu.Lock()
	auth.UsersByID[user.ID].KYCStatus = db.KYCApproved
	auth.Mu.Unlock()
	if status, _ := call(http.MethodPost, "/api/kyc/handoff", desktopToken, ""); status != http.StatusConflict {
		t.Fatalf("approved user handoff = %d, want 409", status)
	}
}
