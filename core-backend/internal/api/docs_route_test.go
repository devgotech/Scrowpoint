package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestRouterServesAPIDocsWithoutSignIn(t *testing.T) {
	for _, env := range []string{"development", "production"} {
		t.Run(env, func(t *testing.T) {
			t.Setenv("ENV", env)
			router := testRouter()

			serve := func(method, path string) *httptest.ResponseRecorder {
				rec := httptest.NewRecorder()
				router.ServeHTTP(rec, httptest.NewRequest(method, path, nil))
				return rec
			}

			page := serve(http.MethodGet, "/docs")
			if page.Code != http.StatusOK || !strings.Contains(page.Body.String(), "swagger-ui") {
				t.Fatalf("GET /docs = %d", page.Code)
			}

			spec := serve(http.MethodGet, "/openapi.json")
			if spec.Code != http.StatusOK {
				t.Fatalf("GET /openapi.json = %d", spec.Code)
			}
			var doc struct {
				OpenAPI string                     `json:"openapi"`
				Paths   map[string]json.RawMessage `json:"paths"`
			}
			if err := json.Unmarshal(spec.Body.Bytes(), &doc); err != nil {
				t.Fatalf("openapi.json is not JSON: %v", err)
			}
			for _, path := range []string{"/api/auth/login/2fa", "/api/kyc/smile/session", "/api/admin/recovery-requests"} {
				if _, ok := doc.Paths[path]; !ok {
					t.Errorf("spec is missing %s", path)
				}
			}
			if got := spec.Header().Get("Access-Control-Allow-Credentials"); got != "" {
				t.Errorf("spec should not allow credentials, got %q", got)
			}

			if yamlSpec := serve(http.MethodGet, "/openapi.yaml"); yamlSpec.Code != http.StatusOK ||
				!strings.HasPrefix(yamlSpec.Body.String(), "openapi:") {
				t.Fatalf("GET /openapi.yaml = %d", yamlSpec.Code)
			}

			// Docs are read-only: other methods fall through to normal routing.
			if post := serve(http.MethodPost, "/docs"); post.Code == http.StatusOK {
				t.Fatalf("POST /docs should not serve the docs page")
			}
		})
	}
}
