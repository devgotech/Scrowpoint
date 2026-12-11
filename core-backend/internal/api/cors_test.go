package api

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

// The notifications stream can be opened straight at the API from the website
// (a cross-origin GET with cookies), so the allowed origin must come back
// exactly, with credentials and Vary: Origin.
func TestCORSAllowsTheWebOriginWithCredentials(t *testing.T) {
	t.Setenv("ENV", "development")
	t.Setenv("ALLOWED_ORIGINS", "")
	t.Setenv("CORS_ALLOWED_ORIGIN", "https://www.scrowpoint.com, https://staging.scrowpoint.com")
	router := testRouter()

	get := func(origin string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, "/api/config", nil)
		if origin != "" {
			req.Header.Set("Origin", origin)
		}
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		return rec
	}

	for _, origin := range []string{"https://www.scrowpoint.com", "https://staging.scrowpoint.com"} {
		rec := get(origin)
		if got := rec.Header().Get("Access-Control-Allow-Origin"); got != origin {
			t.Errorf("%s: allow-origin = %q, want the origin itself", origin, got)
		}
		if got := rec.Header().Get("Access-Control-Allow-Credentials"); got != "true" {
			t.Errorf("%s: allow-credentials = %q, want true", origin, got)
		}
		if got := rec.Header().Values("Vary"); len(got) == 0 || got[0] != "Origin" {
			t.Errorf("%s: Vary = %v, want Origin", origin, got)
		}
	}

	// An origin that isn't listed is never echoed back.
	rec := get("https://evil.example")
	if got := rec.Header().Get("Access-Control-Allow-Origin"); got == "https://evil.example" || got == "*" {
		t.Errorf("unlisted origin got allow-origin %q", got)
	}
}

func TestCORSNeverPairsWildcardWithCredentials(t *testing.T) {
	t.Setenv("ENV", "development")
	t.Setenv("ALLOWED_ORIGINS", "")
	t.Setenv("CORS_ALLOWED_ORIGIN", "")
	router := testRouter()

	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/config", nil)) // no Origin header
	if rec.Header().Get("Access-Control-Allow-Origin") == "*" && rec.Header().Get("Access-Control-Allow-Credentials") != "" {
		t.Errorf("allow-origin * must not come with allow-credentials: %v", rec.Header())
	}
}
