package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"core-backend/internal/api/handlers"
	"core-backend/internal/api/middleware"
	"core-backend/internal/services"
)

func TestPasswordSignInWithTwoFactor(t *testing.T) {
	t.Setenv("ENV", "test")
	auth := services.NewAuthService()
	user, err := auth.SignUp(context.Background(), services.SignUpInput{
		Email: "mfa-router@example.com", Password: "test-pass-123", Name: "Mfa Router",
	})
	if err != nil {
		t.Fatal(err)
	}
	secret, _, err := auth.BeginTwoFactorSetup(user.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := auth.EnableTwoFactor(user.ID, services.TOTPCodeForTest(secret, time.Now().Add(-30*time.Second))); err != nil {
		t.Fatal(err)
	}

	tokens := middleware.NewAuthMiddleware("mfa-router-secret")
	tokens.SetSessionValidator(auth)
	router := NewRouter(
		handlers.NewAuthHandler(auth, tokens),
		handlers.NewUserHandler(services.NewUserService(auth)),
		handlers.NewKYCHandler(services.NewKYCService(auth, nil)),
		handlers.NewListingHandler(services.NewListingService(auth)),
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

	status, data := call(http.MethodPost, "/api/auth/login", "", `{"email":"mfa-router@example.com","password":"test-pass-123"}`)
	if status != http.StatusOK || data["mfaRequired"] != true || data["token"] != nil || data["user"] != nil {
		t.Fatalf("login = %d %v, want an MFA challenge without a session", status, data)
	}
	challenge := data["mfaToken"].(string)

	if status, _ := call(http.MethodGet, "/api/users/me", challenge, ""); status != http.StatusUnauthorized {
		t.Fatalf("challenge token reached /api/users/me: %d", status)
	}
	if status, _ := call(http.MethodPost, "/api/auth/login/2fa", challenge, `{"code":"000000"}`); status != http.StatusUnauthorized {
		t.Fatalf("wrong code = %d", status)
	}
	status, data = call(http.MethodPost, "/api/auth/login/2fa", challenge, `{"code":"`+services.TOTPCodeForTest(secret, time.Now())+`"}`)
	if status != http.StatusOK || data["token"] == nil {
		t.Fatalf("second step = %d %v", status, data)
	}
	if status, _ := call(http.MethodGet, "/api/users/me", data["token"].(string), ""); status != http.StatusOK {
		t.Fatalf("full session = %d", status)
	}
}
