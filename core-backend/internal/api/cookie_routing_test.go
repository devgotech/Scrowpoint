package api

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"core-backend/internal/api/handlers"
	"core-backend/internal/api/middleware"
	"core-backend/internal/services"
)

// Routes with an anonymous and a signed-in form must treat the session cookie
// like a Bearer header, so browser users reach the signed-in form.
func TestCookieRequestsTakeTheSignedInRoute(t *testing.T) {
	t.Setenv("ENV", "staging")
	router := testRouter()

	serve := func(method, path string, cookie bool) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, nil)
		if cookie {
			req.AddCookie(&http.Cookie{Name: handlers.SessionCookieName, Value: "not-a-real-token"})
		}
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		return rec
	}

	// Trade chat: with no credentials outside development it's refused outright...
	anon := serve(http.MethodGet, "/api/orders/ORD-90210/messages", false)
	if anon.Code != http.StatusUnauthorized || !strings.Contains(anon.Body.String(), "Authentication required") {
		t.Fatalf("anonymous chat on staging = %d %s", anon.Code, anon.Body.String())
	}
	// ...and with a cookie it goes through the auth middleware (which rejects this fake token).
	withCookie := serve(http.MethodGet, "/api/orders/ORD-90210/messages", true)
	if withCookie.Code != http.StatusUnauthorized || !strings.Contains(withCookie.Body.String(), "Invalid or expired token") {
		t.Fatalf("cookie chat = %d %s", withCookie.Code, withCookie.Body.String())
	}

	// Account-name lookup: a cookie must reach the authenticated route, not the public one.
	lookup := serve(http.MethodGet, "/api/payments/paystack/resolve-account?accountNumber=0000000000&bankCode=057", true)
	if lookup.Code != http.StatusUnauthorized || !strings.Contains(lookup.Body.String(), "Invalid or expired token") {
		t.Fatalf("cookie account lookup = %d %s", lookup.Code, lookup.Body.String())
	}
}

func TestAnonymousTradeChatOnlyInDevelopment(t *testing.T) {
	for env, want := range map[string]int{"development": http.StatusOK, "staging": http.StatusUnauthorized, "production": http.StatusUnauthorized} {
		t.Run(env, func(t *testing.T) {
			t.Setenv("ENV", env)
			router := NewRouter(nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, middleware.NewAuthMiddleware("test-secret"), nil)
			router.orderHandler = handlers.NewOrderHandler(services.NewOrderService(nil, services.NewAuthService()))
			rec := httptest.NewRecorder()
			router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/orders/ORD-90210/messages", nil))
			if rec.Code != want {
				t.Fatalf("ENV=%s anonymous chat = %d, want %d (%s)", env, rec.Code, want, rec.Body.String())
			}
		})
	}
}

func TestHasSessionCredentials(t *testing.T) {
	plain := httptest.NewRequest(http.MethodGet, "/", nil)
	if hasSessionCredentials(plain) {
		t.Fatal("no credentials reported as signed in")
	}
	bearer := httptest.NewRequest(http.MethodGet, "/", nil)
	bearer.Header.Set("Authorization", "Bearer x")
	if !hasSessionCredentials(bearer) {
		t.Fatal("Bearer header not detected")
	}
	cookie := httptest.NewRequest(http.MethodGet, "/", nil)
	cookie.AddCookie(&http.Cookie{Name: handlers.SessionCookieName, Value: "x"})
	if !hasSessionCredentials(cookie) {
		t.Fatal("session cookie not detected")
	}
	empty := httptest.NewRequest(http.MethodGet, "/", nil)
	empty.AddCookie(&http.Cookie{Name: handlers.SessionCookieName, Value: ""})
	if hasSessionCredentials(empty) {
		t.Fatal("empty cookie counted as signed in")
	}
}
