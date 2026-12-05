package middleware

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/api/handlers"
	"core-backend/internal/db"
)

func TestAuthenticateAcceptsSessionCookieWithCSRFHeader(t *testing.T) {
	auth := NewAuthMiddleware("cookie-test-secret")
	token, err := auth.GenerateToken(&db.User{ID: uuid.New(), Role: db.RoleBuyer}, uuid.New(), time.Minute)
	if err != nil {
		t.Fatal(err)
	}
	protected := auth.Authenticate(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	}))
	serve := func(method string, withCookie, withClientHeader bool, bearer string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, "/", nil)
		if withCookie {
			req.AddCookie(&http.Cookie{Name: handlers.SessionCookieName, Value: token})
		}
		if withClientHeader {
			req.Header.Set(handlers.ClientHeader, "web")
		}
		if bearer != "" {
			req.Header.Set("Authorization", "Bearer "+bearer)
		}
		rec := httptest.NewRecorder()
		protected.ServeHTTP(rec, req)
		return rec
	}

	if got := serve(http.MethodGet, true, false, "").Code; got != http.StatusNoContent {
		t.Fatalf("cookie GET = %d", got)
	}
	// Cross-site forgery: a cookie-only POST without the client header is refused.
	if got := serve(http.MethodPost, true, false, "").Code; got != http.StatusForbidden {
		t.Fatalf("cookie POST without client header = %d, want 403", got)
	}
	if got := serve(http.MethodPost, true, true, "").Code; got != http.StatusNoContent {
		t.Fatalf("cookie POST with client header = %d", got)
	}
	// API clients keep using Bearer tokens without the client header.
	if got := serve(http.MethodPost, false, false, token).Code; got != http.StatusNoContent {
		t.Fatalf("bearer POST = %d", got)
	}
	if got := serve(http.MethodGet, false, false, "").Code; got != http.StatusUnauthorized {
		t.Fatalf("no credentials = %d", got)
	}

	// A bad cookie is rejected and cleared.
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.AddCookie(&http.Cookie{Name: handlers.SessionCookieName, Value: "not-a-jwt"})
	rec := httptest.NewRecorder()
	protected.ServeHTTP(rec, req)
	if rec.Code != http.StatusUnauthorized || !strings.Contains(rec.Header().Get("Set-Cookie"), handlers.SessionCookieName+"=;") {
		t.Fatalf("bad cookie = %d, Set-Cookie %q", rec.Code, rec.Header().Get("Set-Cookie"))
	}
}

func TestSessionCookieIsHttpOnlyAndLax(t *testing.T) {
	rec := httptest.NewRecorder()
	handlers.SetSessionCookie(rec, httptest.NewRequest(http.MethodPost, "/", nil), "tok", time.Now().Add(time.Hour))
	cookie := rec.Header().Get("Set-Cookie")
	for _, want := range []string{handlers.SessionCookieName + "=tok", "HttpOnly", "SameSite=Lax", "Path=/", "Max-Age="} {
		if !strings.Contains(cookie, want) {
			t.Fatalf("Set-Cookie %q missing %q", cookie, want)
		}
	}
}
