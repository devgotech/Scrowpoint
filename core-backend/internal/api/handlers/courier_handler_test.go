package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/courier"
	"core-backend/internal/services"
)

func TestCourierWebhookAnswers(t *testing.T) {
	auth := services.NewAuthService()
	listings := services.NewListingService(auth)
	orders := services.NewOrderService(listings, auth)
	provider := courier.NewTerminal("sk_test_key", "", "", nil)
	h := NewCourierHandler(services.NewCourierService(provider, orders, auth))

	at := time.Now().UTC().Add(-time.Minute).Format(time.RFC3339)
	body := `{"event_id":"EV-1","event":"pickup.completed","occurred_at":"` + at + `","data":{"pickup_id":"PK-1","version":1,"shipment_ids":["SH-1"]}}`
	old := `{"event_id":"EV-2","event":"pickup.completed","occurred_at":"2020-01-01T00:00:00Z","data":{"pickup_id":"PK-1","version":1,"shipment_ids":["SH-1"]}}`
	cases := []struct {
		name, provider, body, sig string
		want                      int
	}{
		{"signed", "terminal", body, courier.SignTerminal("sk_test_key", []byte(body)), http.StatusOK},
		{"duplicate", "terminal", body, courier.SignTerminal("sk_test_key", []byte(body)), http.StatusOK},
		{"wrong signature", "terminal", body, courier.SignTerminal("sk_wrong", []byte(body)), http.StatusUnauthorized},
		{"no signature", "terminal", body, "", http.StatusUnauthorized},
		{"too old", "terminal", old, courier.SignTerminal("sk_test_key", []byte(old)), http.StatusBadRequest},
		{"other provider", "shipbubble", body, courier.SignTerminal("sk_test_key", []byte(body)), http.StatusNotFound},
	}
	for _, tc := range cases {
		req := httptest.NewRequest(http.MethodPost, "/api/couriers/webhooks/"+tc.provider, strings.NewReader(tc.body))
		if tc.sig != "" {
			req.Header.Set("X-Terminal-Signature", tc.sig)
		}
		rec := httptest.NewRecorder()
		h.Webhook(rec, req, tc.provider)
		if rec.Code != tc.want {
			t.Errorf("%s: status %d, want %d (%s)", tc.name, rec.Code, tc.want, rec.Body.String())
		}
	}

	rec := httptest.NewRecorder()
	h.Status(rec, httptest.NewRequest(http.MethodGet, "/api/couriers/status", nil))
	var out struct {
		Data struct {
			Enabled  bool   `json:"enabled"`
			Provider string `json:"provider"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(rec.Body.String(), `"enabled":true`) || !strings.Contains(rec.Body.String(), `"provider":"terminal"`) {
		t.Errorf("status = %s", rec.Body.String())
	}
}

func TestPickupAddressRoute(t *testing.T) {
	auth := services.NewAuthService()
	seller, err := auth.SignUp(context.Background(), services.SignUpInput{Email: "pickup@example.com", Password: "test-pass-123", Name: "Ada Obi"})
	if err != nil {
		t.Fatal(err)
	}
	orders := services.NewOrderService(services.NewListingService(auth), auth)
	h := NewCourierHandler(services.NewCourierService(courier.NewTerminal("k", "", "", nil), orders, auth))
	call := func(method, body string, user uuid.UUID) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		h.PickupAddress(rec, httptest.NewRequest(method, "/api/users/me/pickup-address", strings.NewReader(body)), user)
		return rec
	}
	if rec := call(http.MethodPut, `{"name":"Ada Obi","phone":"123","street":"1 A Road","city":"Ikeja","state":"Lagos"}`, seller.ID); rec.Code != http.StatusBadRequest {
		t.Fatalf("bad phone: %d", rec.Code)
	}
	if rec := call(http.MethodPut, `{"name":"Ada Obi","phone":"08031234567","street":"1 A Road","city":"Ikeja","state":"Lagos"}`, seller.ID); rec.Code != http.StatusOK {
		t.Fatalf("save: %d %s", rec.Code, rec.Body.String())
	}
	if rec := call(http.MethodGet, "", seller.ID); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "1 A Road") {
		t.Fatalf("read: %d %s", rec.Code, rec.Body.String())
	}
	// Someone else sees only their own (none).
	if rec := call(http.MethodGet, "", uuid.New()); rec.Code != http.StatusOK || strings.Contains(rec.Body.String(), "1 A Road") {
		t.Fatalf("other user: %d %s", rec.Code, rec.Body.String())
	}
}

func TestCourierAdminResolveRefusals(t *testing.T) {
	auth := services.NewAuthService()
	orders := services.NewOrderService(services.NewListingService(auth), auth)
	h := NewCourierHandler(services.NewCourierService(courier.NewTerminal("k", "", "", nil), orders, auth))
	call := func(orderID, body string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		h.AdminResolve(rec, httptest.NewRequest(http.MethodPost, "/api/admin/couriers/"+orderID+"/resolve", strings.NewReader(body)), uuid.New(), orderID)
		return rec
	}
	id := uuid.New().String()
	cases := []struct {
		name, order, body string
		want              int
	}{
		{"bad order id", "nope", "", http.StatusBadRequest},
		{"bad body", id, "{", http.StatusBadRequest},
		{"note too long", id, `{"note":"` + strings.Repeat("x", services.MaxCourierResolveNote+1) + `"}`, http.StatusBadRequest},
		{"no body, no problem on that order", id, "", http.StatusNotFound},
		{"note, no problem on that order", id, `{"note":"done"}`, http.StatusNotFound},
	}
	for _, c := range cases {
		if rec := call(c.order, c.body); rec.Code != c.want {
			t.Errorf("%s: %d %s, want %d", c.name, rec.Code, rec.Body.String(), c.want)
		}
	}
}

func TestCourierAdminSwitch(t *testing.T) {
	auth := services.NewAuthService()
	orders := services.NewOrderService(services.NewListingService(auth), auth)
	h := NewCourierHandler(services.NewCourierService(courier.NewTerminal("k", "", "", nil), orders, auth))
	admin := uuid.New()
	call := func(body string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		h.AdminSwitch(rec, httptest.NewRequest(http.MethodPost, "/api/admin/couriers/switch", strings.NewReader(body)), admin, "Ada Admin")
		return rec
	}
	status := func() string {
		rec := httptest.NewRecorder()
		h.Status(rec, httptest.NewRequest(http.MethodGet, "/api/couriers/status", nil))
		return rec.Body.String()
	}
	issues := func() string {
		rec := httptest.NewRecorder()
		h.AdminIssues(rec, httptest.NewRequest(http.MethodGet, "/api/admin/couriers", nil))
		return rec.Body.String()
	}

	for _, bad := range []string{``, `{}`, `{"on":"yes"}`, `nope`} {
		if rec := call(bad); rec.Code != http.StatusBadRequest {
			t.Errorf("body %q: status %d, want 400", bad, rec.Code)
		}
	}
	rec := httptest.NewRecorder()
	h.AdminSwitch(rec, httptest.NewRequest(http.MethodGet, "/api/admin/couriers/switch", nil), admin, "Ada Admin")
	if rec.Code != http.StatusMethodNotAllowed {
		t.Errorf("GET: status %d", rec.Code)
	}

	if rec := call(`{"on":false}`); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"switchOn":false`) {
		t.Fatalf("off: %d %s", rec.Code, rec.Body.String())
	}
	if s := status(); !strings.Contains(s, `"enabled":false`) {
		t.Errorf("public status after off = %s", s)
	}
	// Staff see who and when; the public status doesn't carry the name.
	if s := issues(); !strings.Contains(s, `"switchOn":false`) || !strings.Contains(s, `"configured":true`) || !strings.Contains(s, `"changedBy":"Ada Admin"`) || !strings.Contains(s, `"changedAt"`) {
		t.Errorf("staff view after off = %s", s)
	}
	if s := status(); strings.Contains(s, "Ada Admin") {
		t.Errorf("public status carries the admin's name: %s", s)
	}
	if rec := call(`{"on":true}`); rec.Code != http.StatusOK || !strings.Contains(status(), `"enabled":true`) {
		t.Fatalf("on: %d %s", rec.Code, rec.Body.String())
	}

	// No provider: the switch can't turn it on, and the panel says it is not set up.
	bare := NewCourierHandler(services.NewCourierService(nil, orders, auth))
	rec = httptest.NewRecorder()
	bare.AdminSwitch(rec, httptest.NewRequest(http.MethodPost, "/api/admin/couriers/switch", strings.NewReader(`{"on":true}`)), admin, "Ada Admin")
	if rec.Code != http.StatusConflict {
		t.Errorf("not configured: status %d, want 409", rec.Code)
	}
	rec = httptest.NewRecorder()
	bare.AdminIssues(rec, httptest.NewRequest(http.MethodGet, "/api/admin/couriers", nil))
	if !strings.Contains(rec.Body.String(), `"configured":false`) || !strings.Contains(rec.Body.String(), `"enabled":false`) {
		t.Errorf("not configured view = %s", rec.Body.String())
	}
}
