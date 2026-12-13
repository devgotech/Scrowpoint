package handlers

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"core-backend/internal/services"
)

func TestGoogleLinksHidesFullEmails(t *testing.T) {
	auth := services.NewAuthService()
	if _, _, err := auth.GoogleLogin(&services.GoogleIdentity{Subject: "g1", Email: "secret.person@example.com", Name: "S"}, "ua", "ip", true, "v1"); err != nil {
		t.Fatal(err)
	}
	auth.Mu.Lock()
	delete(auth.GoogleEmails, "g1")
	auth.Mu.Unlock()

	rec := httptest.NewRecorder()
	NewAdminIdentityHandler(auth, nil, nil).GoogleLinks(rec, httptest.NewRequest(http.MethodGet, "/api/admin/google-links", nil))
	body := rec.Body.String()
	if rec.Code != http.StatusOK || !strings.Contains(body, `"count":1`) || !strings.Contains(body, `"unknown"`) {
		t.Fatalf("%d %s", rec.Code, body)
	}
	if strings.Contains(body, "secret.person") || strings.Contains(body, "@example.com\"") && !strings.Contains(body, "...@") {
		t.Fatalf("full email leaked: %s", body)
	}
}
