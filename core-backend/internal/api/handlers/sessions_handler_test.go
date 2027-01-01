package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"core-backend/internal/services"
)

func TestSessionsListMarksThisDeviceAndRefusesEndingIt(t *testing.T) {
	t.Setenv("ENV", "development")
	auth := services.NewAuthService()
	handler := NewAuthHandler(auth, handlerTokenGenerator{})
	ctx := context.Background()
	user, err := auth.SignUp(ctx, services.SignUpInput{Email: "sessions@example.com", Password: "test-pass-123", Name: "Sessions"})
	if err != nil {
		t.Fatalf("SignUp: %v", err)
	}
	chrome := "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
	_, here, _ := auth.Login(ctx, user.Email, "test-pass-123", chrome, "10.0.0.1")
	_, other, _ := auth.Login(ctx, user.Email, "test-pass-123", "", "10.0.0.2")

	rec := httptest.NewRecorder()
	handler.ListSessions(rec, httptest.NewRequest(http.MethodGet, "/api/auth/sessions", nil), user.ID, here.ID)
	assertHandlerStatus(t, rec, http.StatusOK)
	var body struct {
		Data []SessionView `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("decode: %v", err)
	}
	current := 0
	for _, s := range body.Data {
		if s.Current {
			current++
			if s.ID != here.ID || s.Device == "" {
				t.Errorf("current session = %+v", s)
			}
		}
	}
	if current != 1 {
		t.Fatalf("%d sessions marked current, want 1: %+v", current, body.Data)
	}

	rec = httptest.NewRecorder()
	handler.EndSession(rec, httptest.NewRequest(http.MethodDelete, "/api/auth/sessions/"+here.ID.String(), nil), user.ID, here.ID)
	assertHandlerStatus(t, rec, http.StatusBadRequest)
	rec = httptest.NewRecorder()
	handler.EndSession(rec, httptest.NewRequest(http.MethodDelete, "/api/auth/sessions/"+other.ID.String(), nil), user.ID, here.ID)
	assertHandlerStatus(t, rec, http.StatusOK)
	rec = httptest.NewRecorder()
	handler.EndOtherSessions(rec, httptest.NewRequest(http.MethodPost, "/api/auth/sessions/revoke-others", nil), user.ID, here.ID)
	assertHandlerStatus(t, rec, http.StatusOK)
	if left := auth.SignedInSessions(user.ID); len(left) != 1 || left[0].ID != here.ID {
		t.Fatalf("after ending others: %+v", left)
	}
}
