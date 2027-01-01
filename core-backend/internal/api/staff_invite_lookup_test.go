package api

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/api/handlers"
	"core-backend/internal/api/middleware"
	"core-backend/internal/db"
	"core-backend/internal/services"
)

func newInviteLookupRouter(t *testing.T, auth *services.AuthService) *Router {
	t.Helper()
	t.Setenv("ENV", "test")
	tokens := middleware.NewAuthMiddleware("invite-lookup-secret")
	tokens.SetSessionValidator(auth)
	return NewRouter(
		handlers.NewAuthHandler(auth, tokens),
		handlers.NewUserHandler(services.NewUserService(auth)),
		handlers.NewKYCHandler(services.NewKYCService(auth, nil)),
		handlers.NewListingHandler(services.NewListingService(auth)),
		nil, nil, nil, nil, nil, nil,
		tokens,
		handlers.NewMediaHandler(),
	)
}

func lookupInvite(router *Router, token, ip string) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodGet, "/api/auth/staff-invites/"+token, nil)
	req.RemoteAddr = ip + ":1234"
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, req)
	return rec
}

func TestStaffInviteLookupStatusesAndMasking(t *testing.T) {
	auth := services.NewAuthService()
	router := newInviteLookupRouter(t, auth)
	ctx := context.Background()
	admin := uuid.New()

	valid, _, err := auth.InviteStaff(ctx, admin, "jane.doe@scrowpoint.com", db.RoleSupport, 0)
	if err != nil {
		t.Fatal(err)
	}
	rec := lookupInvite(router, valid, "10.0.0.1")
	if rec.Code != http.StatusOK {
		t.Fatalf("valid lookup = %d %s", rec.Code, rec.Body.String())
	}
	var env struct {
		Data map[string]any `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
		t.Fatal(err)
	}
	if len(env.Data) != 4 {
		t.Fatalf("response has fields beyond email, role, expiresAt, status: %v", env.Data)
	}
	if env.Data["email"] != "j***@scrowpoint.com" || env.Data["role"] != "support" || env.Data["status"] != "valid" {
		t.Fatalf("valid lookup data = %v", env.Data)
	}
	if exp, _ := env.Data["expiresAt"].(string); exp == "" {
		t.Fatalf("expiresAt missing: %v", env.Data)
	}
	body := rec.Body.String()
	for _, leak := range []string{"jane", "doe", admin.String(), "invitedBy", "rulingLimit", valid} {
		if strings.Contains(body, leak) {
			t.Fatalf("lookup leaked %q: %s", leak, body)
		}
	}

	// Expired.
	expired, _, _ := auth.InviteStaff(ctx, admin, "old@scrowpoint.com", db.RoleMediator, 250000)
	auth.Mu.Lock()
	for _, inv := range auth.MediatorInvitations {
		if inv.Email == "old@scrowpoint.com" {
			inv.ExpiresAt = time.Now().Add(-time.Minute)
		}
	}
	auth.Mu.Unlock()
	rec = lookupInvite(router, expired, "10.0.0.1")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"status":"expired"`) || !strings.Contains(rec.Body.String(), `"role":"mediator"`) {
		t.Fatalf("expired lookup = %d %s", rec.Code, rec.Body.String())
	}

	// Used: accept it, then look it up.
	used, _, _ := auth.InviteStaff(ctx, admin, "used@scrowpoint.com", db.RoleSeniorMediator, 0)
	if _, err := auth.AcceptMediatorInvitation(ctx, used, "Used Person", "long-test-pass-123"); err != nil {
		t.Fatal(err)
	}
	rec = lookupInvite(router, used, "10.0.0.1")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"status":"used"`) || !strings.Contains(rec.Body.String(), `"role":"senior_mediator"`) {
		t.Fatalf("used lookup = %d %s", rec.Code, rec.Body.String())
	}

	// Unknown: 404 with the accept path's wording; nothing else.
	rec = lookupInvite(router, strings.Repeat("a", 64), "10.0.0.1")
	if rec.Code != http.StatusNotFound || !strings.Contains(rec.Body.String(), "invalid or has already been used") {
		t.Fatalf("unknown lookup = %d %s", rec.Code, rec.Body.String())
	}
	if rec = lookupInvite(router, "", "10.0.0.1"); rec.Code != http.StatusNotFound {
		t.Fatalf("empty token lookup = %d", rec.Code)
	}

	// The lookup changes nothing: the valid invite can still be accepted.
	if _, err := auth.AcceptMediatorInvitation(ctx, valid, "Jane Doe", "long-test-pass-123"); err != nil {
		t.Fatalf("lookup consumed the invite: %v", err)
	}

	// Only GET.
	req := httptest.NewRequest(http.MethodPost, "/api/auth/staff-invites/"+valid, nil)
	post := httptest.NewRecorder()
	router.ServeHTTP(post, req)
	if post.Code != http.StatusMethodNotAllowed {
		t.Fatalf("POST lookup = %d", post.Code)
	}
}

func TestStaffInviteLookupIsRateLimitedPerAddress(t *testing.T) {
	auth := services.NewAuthService()
	router := newInviteLookupRouter(t, auth)
	for i := 0; i < 30; i++ {
		if rec := lookupInvite(router, "nope", "10.0.0.9"); rec.Code != http.StatusNotFound {
			t.Fatalf("lookup %d = %d, want 404", i+1, rec.Code)
		}
	}
	if rec := lookupInvite(router, "nope", "10.0.0.9"); rec.Code != http.StatusTooManyRequests {
		t.Fatalf("31st lookup = %d, want 429", rec.Code)
	}
	// Another address is unaffected.
	if rec := lookupInvite(router, "nope", "10.0.0.10"); rec.Code != http.StatusNotFound {
		t.Fatalf("other address = %d, want 404", rec.Code)
	}
}
