package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"core-backend/internal/db"
	"core-backend/internal/services"

	"github.com/google/uuid"
)

type googleLinkFixture struct {
	handler *AuthHandler
	auth    *services.AuthService
	mailer  *shipMailer
	audit   *services.MemoryAuditStore
	userID  uuid.UUID
	google  *services.GoogleIdentity
}

func newGoogleLinkFixture(t *testing.T) *googleLinkFixture {
	t.Helper()
	auth := services.NewAuthService()
	user, err := auth.SignUp(context.Background(), services.SignUpInput{Email: "Ada@Gmail.com", Password: "test-pass-123", Name: "Ada"})
	if err != nil {
		t.Fatalf("SignUp: %v", err)
	}
	f := &googleLinkFixture{auth: auth, mailer: &shipMailer{}, audit: services.NewMemoryAuditStore(), userID: user.ID,
		google: &services.GoogleIdentity{Subject: "g-1", Email: "ada@gmail.com"}}
	f.handler = NewAuthHandler(auth, handlerTokenGenerator{}, f.mailer).WithAuditStore(f.audit)
	f.handler.verifyGoogle = func(context.Context, string) (*services.GoogleIdentity, error) { return f.google, nil }
	return f
}

func (f *googleLinkFixture) call(fn func(http.ResponseWriter, *http.Request, uuid.UUID), method, body string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	fn(rec, httptest.NewRequest(method, "/x", strings.NewReader(body)), f.userID)
	return rec
}

func (f *googleLinkFixture) link(body string) *httptest.ResponseRecorder {
	return f.call(f.handler.GoogleLink, http.MethodPost, body)
}

func (f *googleLinkFixture) status(t *testing.T) services.GoogleLinkStatus {
	t.Helper()
	rec := f.call(f.handler.GoogleLink, http.MethodGet, "")
	assertHandlerStatus(t, rec, http.StatusOK)
	var out struct {
		Data services.GoogleLinkStatus `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("status body: %v", err)
	}
	return out.Data
}

func (f *googleLinkFixture) auditActions(t *testing.T) []string {
	t.Helper()
	entries, _ := f.audit.ListAuditEntries(context.Background(), dbAuditFilter())
	var out []string
	for _, e := range entries {
		out = append(out, e.Action)
	}
	return out
}

func TestLinkGoogleNeedsThePasswordAndTheSameEmail(t *testing.T) {
	f := newGoogleLinkFixture(t)

	if s := f.status(t); s.Linked || s.Email != "" || !s.NeedsPassword {
		t.Fatalf("status before linking = %+v", s)
	}

	assertHandlerStatus(t, f.link(`{"credential":"c"}`), http.StatusBadRequest)
	assertHandlerStatus(t, f.link(`{"credential":"c","password":"wrong-password"}`), http.StatusBadRequest)
	if f.status(t).Linked {
		t.Fatal("linked without confirming")
	}

	f.google = &services.GoogleIdentity{Subject: "g-2", Email: "someone.else@gmail.com"}
	rec := f.link(`{"credential":"c","password":"test-pass-123"}`)
	assertHandlerStatus(t, rec, http.StatusBadRequest)
	if !strings.Contains(rec.Body.String(), "different email") {
		t.Fatalf("mismatch message = %s", rec.Body.String())
	}
	if f.status(t).Linked {
		t.Fatal("linked a Google account with a different email")
	}

	// Same email, different letters: fine.
	f.google = &services.GoogleIdentity{Subject: "g-1", Email: "ADA@gmail.com"}
	assertHandlerStatus(t, f.link(`{"credential":"c","password":"test-pass-123"}`), http.StatusOK)
	f.handler.WaitForEmails()

	s := f.status(t)
	if !s.Linked || s.Email != "a...@gmail.com" || !s.CanUnlink {
		t.Fatalf("status after linking = %+v", s)
	}
	if got := f.mailer.templates(); len(got) != 1 || got[0] != "google_linked" {
		t.Fatalf("emails = %v, want one google_linked", got)
	}
	if got := f.auditActions(t); len(got) != 1 || got[0] != "account.google_linked" {
		t.Fatalf("audit = %v", got)
	}
}

func TestStatusNeverShowsTheFullGoogleEmail(t *testing.T) {
	f := newGoogleLinkFixture(t)
	assertHandlerStatus(t, f.link(`{"credential":"c","password":"test-pass-123"}`), http.StatusOK)
	rec := f.call(f.handler.GoogleLink, http.MethodGet, "")
	if strings.Contains(strings.ToLower(rec.Body.String()), "ada@gmail.com") {
		t.Fatalf("status leaked the email: %s", rec.Body.String())
	}
}

func TestUnlinkGoogleNeedsThePasswordAndEmailsTheOwner(t *testing.T) {
	f := newGoogleLinkFixture(t)
	assertHandlerStatus(t, f.call(f.handler.UnlinkGoogle, http.MethodPost, `{"password":"test-pass-123"}`), http.StatusConflict)

	assertHandlerStatus(t, f.link(`{"credential":"c","password":"test-pass-123"}`), http.StatusOK)

	assertHandlerStatus(t, f.call(f.handler.UnlinkGoogle, http.MethodPost, `{}`), http.StatusBadRequest)
	assertHandlerStatus(t, f.call(f.handler.UnlinkGoogle, http.MethodPost, `{"password":"nope-nope-1"}`), http.StatusBadRequest)
	if !f.status(t).Linked {
		t.Fatal("unlinked without confirming")
	}

	assertHandlerStatus(t, f.call(f.handler.UnlinkGoogle, http.MethodPost, `{"password":"test-pass-123"}`), http.StatusOK)
	f.handler.WaitForEmails()
	if f.status(t).Linked {
		t.Fatal("still linked")
	}
	if got := f.mailer.templates(); len(got) != 2 || got[1] != "google_unlinked" {
		t.Fatalf("emails = %v, want google_linked then google_unlinked", got)
	}
	if got := f.auditActions(t); len(got) != 2 {
		t.Fatalf("audit = %v, want link and unlink", got)
	} else if !(got[0] == "account.google_unlinked" || got[1] == "account.google_unlinked") {
		t.Fatalf("audit = %v, missing unlink", got)
	}
	assertHandlerStatus(t, f.call(f.handler.UnlinkGoogle, http.MethodPost, `{"password":"test-pass-123"}`), http.StatusConflict)
}

func TestUnlinkGoogleRefusedWhenItIsTheOnlyWayIn(t *testing.T) {
	f := newGoogleLinkFixture(t)
	user, _, err := f.auth.GoogleLogin(&services.GoogleIdentity{Subject: "only-google", Email: "g.only@gmail.com"}, "ua", "ip", true, "v1")
	if err != nil {
		t.Fatal(err)
	}
	f.userID = user.ID
	s := f.status(t)
	if !s.Linked || s.CanUnlink || s.NeedsPassword {
		t.Fatalf("status = %+v", s)
	}
	rec := f.call(f.handler.UnlinkGoogle, http.MethodPost, `{}`)
	assertHandlerStatus(t, rec, http.StatusConflict)
	if !strings.Contains(rec.Body.String(), "Set a password first") {
		t.Fatalf("message = %s", rec.Body.String())
	}
	if !f.status(t).Linked {
		t.Fatal("unlinked the only way in")
	}
}

func TestWrongPasswordsLockLinkingForAWhile(t *testing.T) {
	f := newGoogleLinkFixture(t)
	for i := 0; i < 5; i++ {
		assertHandlerStatus(t, f.link(`{"credential":"c","password":"wrong-password"}`), http.StatusBadRequest)
	}
	// Even the right password is refused now.
	assertHandlerStatus(t, f.link(`{"credential":"c","password":"test-pass-123"}`), http.StatusTooManyRequests)
}

func dbAuditFilter() db.AuditFilter { return db.AuditFilter{} }
