package api

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"core-backend/internal/api/middleware"
)

func testRouter() *Router {
	return NewRouter(nil, nil, nil, nil, nil, nil, nil, nil, nil, nil, middleware.NewAuthMiddleware("test-secret"), nil)
}

func TestRouterHealthRoutesReportServiceStatus(t *testing.T) {
	t.Setenv("PAYSTACK_SECRET_KEY", "sk_test_router_test")
	router := testRouter()

	for _, test := range []struct {
		name string
		path string
	}{
		{name: "root", path: "/"},
		{name: "health", path: "/health"},
		{name: "api health", path: "/api/health"},
	} {
		t.Run(test.name, func(t *testing.T) {
			recorder := httptest.NewRecorder()
			request := httptest.NewRequest(http.MethodGet, test.path, nil)
			router.ServeHTTP(recorder, request)
			if recorder.Code != http.StatusOK {
				t.Fatalf("status = %d, want %d", recorder.Code, http.StatusOK)
			}

			var response struct {
				Data struct {
					Status   string `json:"status"`
					Service  string `json:"service"`
					Paystack struct {
						Mode       string `json:"mode"`
						Configured bool   `json:"configured"`
					} `json:"paystack"`
				} `json:"data"`
			}
			if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil {
				t.Fatalf("decode health response: %v", err)
			}
			if response.Data.Status != "healthy" || response.Data.Service != "scrowpoint-core-backend" {
				t.Errorf("unexpected health payload: %+v", response.Data)
			}
			if response.Data.Paystack.Mode != "test" || !response.Data.Paystack.Configured {
				t.Errorf("unexpected Paystack status: %+v", response.Data.Paystack)
			}
		})
	}
}

func TestRouterConfigAndOptions(t *testing.T) {
	t.Setenv("CORS_ALLOWED_ORIGIN", "")
	t.Setenv("ALLOWED_ORIGINS", "")
	router := testRouter()

	configRecorder := httptest.NewRecorder()
	router.ServeHTTP(configRecorder, httptest.NewRequest(http.MethodGet, "/api/config", nil))
	if configRecorder.Code != http.StatusOK {
		t.Fatalf("config status = %d, want %d", configRecorder.Code, http.StatusOK)
	}
	var configResponse struct {
		Data struct {
			PlatformFeePct float64  `json:"platformFeePct"`
			Categories     []string `json:"categories"`
		} `json:"data"`
	}
	if err := json.Unmarshal(configRecorder.Body.Bytes(), &configResponse); err != nil {
		t.Fatalf("decode config response: %v", err)
	}
	if configResponse.Data.PlatformFeePct != 2.5 || len(configResponse.Data.Categories) == 0 {
		t.Errorf("unexpected public config: %+v", configResponse.Data)
	}

	optionsRecorder := httptest.NewRecorder()
	optionsRequest := httptest.NewRequest(http.MethodOptions, "/api/anything", nil)
	optionsRequest.Header.Set("Origin", "https://frontend.example")
	router.ServeHTTP(optionsRecorder, optionsRequest)
	if optionsRecorder.Code != http.StatusNoContent {
		t.Errorf("OPTIONS status = %d, want %d", optionsRecorder.Code, http.StatusNoContent)
	}
	if got := optionsRecorder.Header().Get("Access-Control-Allow-Origin"); got != "https://frontend.example" {
		t.Errorf("allow-origin = %q, want request origin", got)
	}
	if got := optionsRecorder.Header().Get("X-Content-Type-Options"); got != "nosniff" {
		t.Errorf("X-Content-Type-Options = %q, want nosniff", got)
	}
}

func TestRouterHealthIncludesPersistence(t *testing.T) {
	router := testRouter()
	router.SetHealthDetails(func() map[string]interface{} {
		return map[string]interface{}{"persistence": map[string]bool{"failing": true}}
	})
	recorder := httptest.NewRecorder()
	router.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/health", nil))
	var response struct {
		Data struct {
			Status      string `json:"status"`
			Persistence struct {
				Failing bool `json:"failing"`
			} `json:"persistence"`
		} `json:"data"`
	}
	if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil {
		t.Fatal(err)
	}
	if recorder.Code != http.StatusOK || response.Data.Status != "healthy" || !response.Data.Persistence.Failing {
		t.Fatalf("health = %d %s", recorder.Code, recorder.Body.String())
	}
}

func TestRouterHealthIsUnavailableOnceReplaced(t *testing.T) {
	for _, test := range []struct {
		name       string
		healthy    func() bool
		wantCode   int
		wantStatus string
	}{
		{"no hook", nil, http.StatusOK, "healthy"},
		{"healthy", func() bool { return true }, http.StatusOK, "healthy"},
		{"replaced", func() bool { return false }, http.StatusServiceUnavailable, "replaced"},
	} {
		t.Run(test.name, func(t *testing.T) {
			router := testRouter()
			router.SetHealthDetails(func() map[string]interface{} {
				return map[string]interface{}{"persistence": map[string]bool{"replaced": test.wantStatus == "replaced"}}
			})
			if test.healthy != nil {
				router.SetHealthy(test.healthy)
			}
			for _, path := range []string{"/health", "/api/health", "/"} {
				recorder := httptest.NewRecorder()
				router.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, path, nil))
				var response struct {
					Data struct {
						Status      string `json:"status"`
						Persistence struct {
							Replaced bool `json:"replaced"`
						} `json:"persistence"`
					} `json:"data"`
				}
				if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil {
					t.Fatal(err)
				}
				if recorder.Code != test.wantCode || response.Data.Status != test.wantStatus ||
					response.Data.Persistence.Replaced != (test.wantStatus == "replaced") {
					t.Fatalf("%s = %d %s", path, recorder.Code, recorder.Body.String())
				}
			}
		})
	}
}

func healthData(t *testing.T, router *Router) map[string]interface{} {
	t.Helper()
	recorder := httptest.NewRecorder()
	router.ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/health", nil))
	var response struct {
		Data map[string]interface{} `json:"data"`
	}
	if err := json.Unmarshal(recorder.Body.Bytes(), &response); err != nil {
		t.Fatal(err)
	}
	return response.Data
}

func TestRouterHealthShowsShortCommitAndBranch(t *testing.T) {
	router := testRouter()
	router.SetBuildInfo("0123456789abcdef0123456789abcdef01234567", "staging")
	data := healthData(t, router)
	if data["commit"] != "0123456" || data["branch"] != "staging" || data["version"] != "1.0.0" {
		t.Fatalf("health = %v", data)
	}

	router.SetHealthy(func() bool { return false })
	if data := healthData(t, router); data["commit"] != "0123456" || data["status"] != "replaced" {
		t.Fatalf("replaced health = %v", data)
	}
}

func TestRouterHealthOmitsUnsetOrInvalidBuildInfo(t *testing.T) {
	for _, test := range []struct{ name, commit, branch string }{
		{"unset", "", ""},
		{"non-hex commit", "not-a-sha<script>", "bad branch;rm"},
		{"too long", "0123456789abcdef0123456789abcdef012345678", string(make([]byte, 101))},
	} {
		t.Run(test.name, func(t *testing.T) {
			router := testRouter()
			router.SetBuildInfo(test.commit, test.branch)
			data := healthData(t, router)
			if _, ok := data["commit"]; ok {
				t.Fatalf("commit shown: %v", data)
			}
			if _, ok := data["branch"]; ok {
				t.Fatalf("branch shown: %v", data)
			}
		})
	}
}

func TestBuildInfoFromEnv(t *testing.T) {
	t.Setenv("RENDER_GIT_COMMIT", "ABCDEF1234")
	t.Setenv("RENDER_GIT_BRANCH", "fix/e8-health_1.0")
	if c, b := BuildInfoFromEnv(); c != "ABCDEF1234" || b != "fix/e8-health_1.0" {
		t.Fatalf("got %q %q", c, b)
	}
	t.Setenv("RENDER_GIT_COMMIT", "xyz")
	if c, _ := BuildInfoFromEnv(); c != "" {
		t.Fatalf("non-hex accepted: %q", c)
	}
}
