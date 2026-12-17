package handlers

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"core-backend/internal/services"
)

func TestWaitlistAdminInviteSendsFoundingEmailsOnce(t *testing.T) {
	t.Setenv("FRONTEND_BASE_URL", "https://scrowpoint.test")
	auth := services.NewAuthService()
	waitlist := services.NewWaitlistService()
	mailer := &recordingMailer{}
	h := NewWaitlistHandler(waitlist).WithMailer(mailer).WithAccounts(services.NewFoundingService(auth, waitlist))
	h.dispatch = func(send func()) { send() }
	h.inviteGap = 0

	ctx := context.Background()
	for _, email := range []string{"ada@example.com", "bola@example.com", "chidi@example.com"} {
		if _, err := waitlist.JoinWaitlist(ctx, services.WaitlistSignupInput{FullName: "Test Person", Email: email}); err != nil {
			t.Fatal(err)
		}
	}

	assertHandlerStatus(t, performHandlerRequest(h.AdminInvite, http.MethodGet, "/api/admin/waitlist/invite", ""), http.StatusMethodNotAllowed)
	assertHandlerStatus(t, performHandlerRequest(h.AdminInvite, http.MethodPost, "/api/admin/waitlist/invite", `{}`), http.StatusBadRequest)
	assertHandlerStatus(t, performHandlerRequest(h.AdminInvite, http.MethodPost, "/api/admin/waitlist/invite", `{"count":201}`), http.StatusBadRequest)
	assertHandlerStatus(t, performHandlerRequest(h.AdminInvite, http.MethodPost, "/api/admin/waitlist/invite", `{"ids":["nope"]}`), http.StatusBadRequest)

	res := performHandlerRequest(h.AdminInvite, http.MethodPost, "/api/admin/waitlist/invite", `{"count":2}`)
	assertHandlerStatus(t, res, http.StatusOK)
	if !strings.Contains(res.Body.String(), `"invited":2`) || len(mailer.sent) != 2 {
		t.Fatalf("invite response %s, %d emails", res.Body.String(), len(mailer.sent))
	}
	first := mailer.sent[0]
	if first.To != "ada@example.com" || first.Template != "founding_cohort" ||
		!strings.Contains(first.Body, "https://scrowpoint.test/register?invite=SP-C1-") || !strings.Contains(first.Body, "₦3,000") {
		t.Fatalf("invite email = %+v", first)
	}

	// The next batch only reaches the person not yet invited.
	res = performHandlerRequest(h.AdminInvite, http.MethodPost, "/api/admin/waitlist/invite", `{"count":5}`)
	if !strings.Contains(res.Body.String(), `"invited":1`) || len(mailer.sent) != 3 || mailer.sent[2].To != "chidi@example.com" {
		t.Fatalf("second batch %s, emails %d", res.Body.String(), len(mailer.sent))
	}

	csv := performHandlerRequest(h.AdminExportCSV, http.MethodGet, "/api/admin/waitlist/export", "")
	if !strings.Contains(csv.Body.String(), "Invited (UTC)") {
		t.Fatal("CSV is missing the invited column")
	}
}

func TestReferralEndpointsClaimAndStatus(t *testing.T) {
	auth := services.NewAuthService()
	waitlist := services.NewWaitlistService()
	h := NewWaitlistHandler(waitlist).WithAccounts(services.NewFoundingService(auth, waitlist))
	ctx := context.Background()

	joined, _ := waitlist.JoinWaitlist(ctx, services.WaitlistSignupInput{FullName: "Ada Obi", Email: "ada@example.com"})
	waitlist.InviteEntries(ctx, 1, nil, joined.Entry.CreatedAt)
	user, err := auth.SignUp(ctx, services.SignUpInput{Email: "ada@example.com", Password: "test-pass-123", Name: "Ada Obi"})
	if err != nil {
		t.Fatal(err)
	}

	call := func(fn func(http.ResponseWriter, *http.Request), method, body string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		fn(rec, httptest.NewRequest(method, "/api/referrals", strings.NewReader(body)))
		return rec
	}
	claim := func(w http.ResponseWriter, r *http.Request) { h.ClaimReferral(w, r, user.ID) }
	status := func(w http.ResponseWriter, r *http.Request) { h.ReferralStatus(w, r, user.ID) }

	assertHandlerStatus(t, call(claim, http.MethodGet, ""), http.StatusMethodNotAllowed)
	assertHandlerStatus(t, call(claim, http.MethodPost, `{"invite":"SP-NOT-REAL"}`), http.StatusBadRequest)
	assertHandlerStatus(t, call(claim, http.MethodPost, `{"invite":"`+strings.Repeat("X", 41)+`"}`), http.StatusBadRequest)

	// An empty body still links the invited email.
	res := call(claim, http.MethodPost, "")
	assertHandlerStatus(t, res, http.StatusOK)
	if !strings.Contains(res.Body.String(), `"foundingMember":true`) || !strings.Contains(res.Body.String(), joined.Entry.ReferralCode) {
		t.Fatalf("claim = %s", res.Body.String())
	}
	res = call(status, http.MethodGet, "")
	assertHandlerStatus(t, res, http.StatusOK)
	if !strings.Contains(res.Body.String(), `"foundingPerkExpiresAt"`) {
		t.Fatalf("status = %s", res.Body.String())
	}

	other, _ := auth.SignUp(ctx, services.SignUpInput{Email: "other@example.com", Password: "test-pass-123", Name: "Other"})
	rec := httptest.NewRecorder()
	h.ClaimReferral(rec, httptest.NewRequest(http.MethodPost, "/api/referrals/claim", strings.NewReader(`{"invite":"`+joined.Entry.ReferralCode+`"}`)), other.ID)
	assertHandlerStatus(t, rec, http.StatusConflict)

	off := NewWaitlistHandler(waitlist)
	rec = httptest.NewRecorder()
	off.ReferralStatus(rec, httptest.NewRequest(http.MethodGet, "/api/referrals/me", nil), user.ID)
	assertHandlerStatus(t, rec, http.StatusNotFound)
}
