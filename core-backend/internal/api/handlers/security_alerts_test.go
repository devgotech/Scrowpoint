package handlers

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"core-backend/internal/services"
)

const (
	chromeOnWindows = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
	safariOnIPhone  = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1"
)

func TestDeviceName(t *testing.T) {
	cases := map[string]string{
		chromeOnWindows: "Chrome on Windows",
		safariOnIPhone:  "Safari on iPhone",
		"Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36": "Samsung Internet on Android",
		"Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15":                         "Safari on Mac",
		"Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0":              "Edge on Windows",
		"Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0":                                                                     "Firefox on Linux",
		"curl/8.5.0": "",
		"":           "",
	}
	for ua, want := range cases {
		if got := deviceName(ua); got != want {
			t.Errorf("deviceName(%q) = %q, want %q", ua, got, want)
		}
	}
}

func newSecurityFixture(t *testing.T) (*AuthHandler, *services.AuthService, *shipMailer) {
	t.Helper()
	auth := services.NewAuthService()
	if _, err := auth.SignUp(context.Background(), services.SignUpInput{Email: "alerts@example.com", Password: "test-pass-123", Name: "Ada"}); err != nil {
		t.Fatalf("SignUp: %v", err)
	}
	mailer := &shipMailer{}
	return NewAuthHandler(auth, handlerTokenGenerator{}, mailer), auth, mailer
}

func signIn(handler *AuthHandler, userAgent string) *httptest.ResponseRecorder {
	recorder := httptest.NewRecorder()
	request := httptest.NewRequest(http.MethodPost, "/api/auth/login", strings.NewReader(`{"email":"alerts@example.com","password":"test-pass-123"}`))
	request.Header.Set("User-Agent", userAgent)
	handler.Login(recorder, request)
	return recorder
}

func (m *shipMailer) templates() []string {
	m.mu.Lock()
	defer m.mu.Unlock()
	out := make([]string, 0, len(m.sent))
	for _, msg := range m.sent {
		out = append(out, msg.Template)
	}
	return out
}

func TestSignInFromANewDeviceIsEmailed(t *testing.T) {
	handler, _, mailer := newSecurityFixture(t)

	// The first sign-in, and signing in again on the same browser, are not news.
	assertHandlerStatus(t, signIn(handler, chromeOnWindows), http.StatusOK)
	assertHandlerStatus(t, signIn(handler, chromeOnWindows), http.StatusOK)
	handler.WaitForEmails()
	if got := mailer.templates(); len(got) != 0 {
		t.Fatalf("emails after signing in on a known browser = %v, want none", got)
	}

	assertHandlerStatus(t, signIn(handler, safariOnIPhone), http.StatusOK)
	handler.WaitForEmails()
	if got := mailer.templates(); len(got) != 1 || got[0] != "new_signin_alert" {
		t.Fatalf("emails = %v, want one new_signin_alert", got)
	}
	if body := mailer.sent[0].Body; !strings.Contains(body, "Safari on iPhone") {
		t.Fatalf("alert doesn't name the device:\n%s", body)
	}

	// The iPhone is known now.
	assertHandlerStatus(t, signIn(handler, safariOnIPhone), http.StatusOK)
	handler.WaitForEmails()
	if got := mailer.templates(); len(got) != 1 {
		t.Fatalf("emails = %v, want still one", got)
	}
}

func TestChangingThePasswordSignsOutOtherDevicesAndEmails(t *testing.T) {
	handler, auth, mailer := newSecurityFixture(t)
	ctx := context.Background()
	user, here, err := auth.Login(ctx, "alerts@example.com", "test-pass-123", chromeOnWindows, "")
	if err != nil {
		t.Fatal(err)
	}
	_, elsewhere, err := auth.Login(ctx, "alerts@example.com", "test-pass-123", safariOnIPhone, "")
	if err != nil {
		t.Fatal(err)
	}

	change := func(body string) *httptest.ResponseRecorder {
		recorder := httptest.NewRecorder()
		handler.ChangePassword(recorder, httptest.NewRequest(http.MethodPost, "/api/auth/change-password", strings.NewReader(body)), user.ID, here.ID)
		return recorder
	}
	assertHandlerStatus(t, change(`{"oldPassword":"wrong-password","newPassword":"brand-new-pass-1"}`), http.StatusBadRequest)
	assertHandlerStatus(t, change(`{"oldPassword":"test-pass-123","newPassword":"test-pass-123"}`), http.StatusBadRequest)
	assertHandlerStatus(t, change(`{"oldPassword":"test-pass-123","newPassword":"short"}`), http.StatusBadRequest)
	handler.WaitForEmails()
	if got := mailer.templates(); len(got) != 0 {
		t.Fatalf("emails after failed changes = %v", got)
	}

	assertHandlerStatus(t, change(`{"oldPassword":"test-pass-123","newPassword":"brand-new-pass-1"}`), http.StatusOK)
	handler.WaitForEmails()
	if got := mailer.templates(); len(got) != 1 || got[0] != "password_changed" {
		t.Fatalf("emails = %v, want password_changed", got)
	}

	if _, err := auth.ValidateSession(ctx, user.ID, here.ID); err != nil {
		t.Fatalf("the device that changed the password was signed out: %v", err)
	}
	if _, err := auth.ValidateSession(ctx, user.ID, elsewhere.ID); err == nil {
		t.Fatal("another device is still signed in after the password changed")
	}
	if _, _, err := auth.Login(ctx, "alerts@example.com", "test-pass-123", chromeOnWindows, ""); err == nil {
		t.Fatal("the old password still works")
	}
	if _, _, err := auth.Login(ctx, "alerts@example.com", "brand-new-pass-1", chromeOnWindows, ""); err != nil {
		t.Fatalf("the new password doesn't work: %v", err)
	}
}
