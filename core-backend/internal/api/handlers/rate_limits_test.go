package handlers

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/services"
)

// testClock is a settable clock for the limiters.
type testClock struct {
	mu sync.Mutex
	t  time.Time
}

func newTestClock() *testClock { return &testClock{t: time.Date(2026, 12, 11, 9, 0, 0, 0, time.UTC)} }

func (c *testClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}

func (c *testClock) Add(d time.Duration) {
	c.mu.Lock()
	c.t = c.t.Add(d)
	c.mu.Unlock()
}

func requestFrom(remote string, forwarded ...string) *http.Request {
	r := httptest.NewRequest(http.MethodGet, "/", nil)
	r.RemoteAddr = remote
	for _, f := range forwarded {
		r.Header.Add("X-Forwarded-For", f)
	}
	return r
}

func TestClientIPForLimitsCountsTrustedHopsFromTheRight(t *testing.T) {
	cases := []struct {
		name      string
		hops      string
		remote    string
		forwarded []string
		want      string
		claimed   string
	}{
		{"no header uses the peer", "", "10.1.1.1:443", nil, "10.1.1.1", ""},
		{"one entry from Render", "", "10.1.1.1:443", []string{"41.58.1.2"}, "41.58.1.2", ""},
		{"spoofed left entry is ignored", "", "10.1.1.1:443", []string{"6.6.6.6, 41.58.1.2"}, "41.58.1.2", "6.6.6.6"},
		{"many spoofed entries", "", "10.1.1.1:443", []string{"1.1.1.1, 2.2.2.2, 3.3.3.3, 41.58.1.2"}, "41.58.1.2", "3.3.3.3"},
		{"several header lines", "", "10.1.1.1:443", []string{"6.6.6.6", "41.58.1.2"}, "41.58.1.2", "6.6.6.6"},
		{"two hops", "2", "10.1.1.1:443", []string{"6.6.6.6, 41.58.1.2, 76.76.21.9"}, "41.58.1.2", "6.6.6.6"},
		{"fewer entries than hops uses the peer", "2", "10.1.1.1:443", []string{"41.58.1.2"}, "10.1.1.1", ""},
		{"zero hops ignores the header", "0", "10.1.1.1:443", []string{"41.58.1.2"}, "10.1.1.1", ""},
		{"bad setting falls back to one", "lots", "10.1.1.1:443", []string{"6.6.6.6, 41.58.1.2"}, "41.58.1.2", "6.6.6.6"},
		{"unreadable trusted entry uses the peer", "", "10.1.1.1:443", []string{"6.6.6.6, not-an-ip"}, "10.1.1.1", ""},
		{"ipv6 with brackets and port", "", "10.1.1.1:443", []string{"[2001:db8::1]:5000"}, "2001:db8::1", ""},
		{"unreadable claimed entry is dropped", "", "10.1.1.1:443", []string{"evil, 41.58.1.2"}, "41.58.1.2", ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Setenv("TRUSTED_PROXY_HOPS", tc.hops)
			r := requestFrom(tc.remote, tc.forwarded...)
			if got := clientIPForLimits(r); got != tc.want {
				t.Fatalf("clientIPForLimits = %q, want %q", got, tc.want)
			}
			if _, claimed := clientAddresses(r); claimed != tc.claimed {
				t.Fatalf("claimed = %q, want %q", claimed, tc.claimed)
			}
		})
	}
}

func TestSpoofedForwardedForKeepsTheSharedLimitKey(t *testing.T) {
	t.Setenv("TRUSTED_PROXY_HOPS", "")
	a := addressRules("signin", requestFrom("10.0.0.1:1", "1.1.1.1, 41.58.1.2"), 30, time.Minute)
	b := addressRules("signin", requestFrom("10.0.0.1:1", "9.9.9.9, 41.58.1.2"), 30, time.Minute)
	if a[1].key != b[1].key || a[1].key != "signin-peer:41.58.1.2" || a[1].max != 30*sharedPeerFactor {
		t.Fatalf("shared rules differ: %+v vs %+v", a[1], b[1])
	}
	// requestIP (audit evidence) still reports the first entry.
	if got := requestIP(requestFrom("10.0.0.1:1", "1.1.1.1, 41.58.1.2")); got != "1.1.1.1" {
		t.Fatalf("requestIP = %q, want the first entry", got)
	}
}

func TestLimiterTakeAllOrNothingWithRetryAfter(t *testing.T) {
	clock := newTestClock()
	l := newSupportLimiter()
	l.now = clock.Now
	rules := []limitRule{{key: "a", max: 2, window: time.Minute}, {key: "b", max: 3, window: time.Minute}}
	for i := 0; i < 2; i++ {
		if ok, _ := l.take(rules...); !ok {
			t.Fatalf("take %d refused", i+1)
		}
		clock.Add(10 * time.Second)
	}
	ok, wait := l.take(rules...)
	if ok || wait != 40*time.Second {
		t.Fatalf("third take = %v wait %v, want refused for 40s", ok, wait)
	}
	// Nothing was recorded against b when a refused.
	if ok, _ := l.take(limitRule{key: "b", max: 3, window: time.Minute}); !ok {
		t.Fatal("b should still have room")
	}
	clock.Add(41 * time.Second)
	if ok, _ := l.take(rules[0]); !ok {
		t.Fatal("a should have room after the oldest hit expired")
	}
}

func TestLimiterAndGuardStayBounded(t *testing.T) {
	clock := newTestClock()
	l := newSupportLimiter()
	l.now = clock.Now
	l.maxKeys = 50
	g := newSignInGuard()
	g.now = clock.Now
	g.maxKeys = 50
	for i := 0; i < 1000; i++ {
		l.allow("k"+strconv.Itoa(i), 5, time.Hour)
		g.fail("user" + strconv.Itoa(i) + "@example.com")
		clock.Add(time.Second)
	}
	if n := l.size(); n > 50 {
		t.Fatalf("limiter holds %d keys, want at most 50", n)
	}
	if n := g.size(); n > 50 {
		t.Fatalf("guard holds %d accounts, want at most 50", n)
	}
	// The newest entries survive eviction.
	if ok := l.allow("k999", 1, time.Hour); ok {
		t.Fatal("the newest key was evicted")
	}
}

func TestSignInGuardGrowingWaitAlertOnceAndReset(t *testing.T) {
	clock := newTestClock()
	g := newSignInGuard()
	g.now = clock.Now
	const acct = "owner@example.com"

	for i := 1; i <= 4; i++ {
		if g.fail(acct) {
			t.Fatalf("alert after %d failures", i)
		}
		if w := g.wait(acct); w != 0 {
			t.Fatalf("wait after %d failures = %v, want none", i, w)
		}
	}
	wantWaits := []time.Duration{time.Minute, 2 * time.Minute, 4 * time.Minute, 8 * time.Minute, 15 * time.Minute, 15 * time.Minute}
	alerts := 0
	for i, want := range wantWaits {
		if g.fail(acct) {
			alerts++
			if count := 5 + i; count != signInAlertAt {
				t.Fatalf("alert at failure %d, want %d", count, signInAlertAt)
			}
		}
		if w := g.wait(acct); w != want {
			t.Fatalf("wait after failure %d = %v, want %v", 5+i, w, want)
		}
		clock.Add(want)
		if w := g.wait(acct); w != 0 {
			t.Fatalf("still waiting after %v", want)
		}
	}
	for i := 0; i < 3; i++ {
		if g.fail(acct) {
			alerts++
		}
		clock.Add(15 * time.Minute)
	}
	if alerts != 1 {
		t.Fatalf("alerts in one run = %d, want 1", alerts)
	}

	// Quiet for 15 minutes after the last wait: the run is forgotten, and a
	// new run can alert again.
	clock.Add(15*time.Minute + time.Second)
	if w := g.wait(acct); w != 0 {
		t.Fatalf("wait after quiet = %v", w)
	}
	g.fail(acct)
	if w := g.wait(acct); w != 0 {
		t.Fatalf("first failure of a new run waits %v", w)
	}

	// A success clears everything.
	for i := 0; i < 6; i++ {
		g.fail(acct)
	}
	if g.wait(acct) == 0 {
		t.Fatal("expected a wait")
	}
	g.clear(acct)
	if w := g.wait(acct); w != 0 {
		t.Fatalf("wait after clear = %v", w)
	}
}

// signInFixture is an AuthHandler with a fake clock and one account.
type signInFixture struct {
	handler *AuthHandler
	auth    *services.AuthService
	mailer  *shipMailer
	clock   *testClock
}

func newSignInFixture(t *testing.T) *signInFixture {
	t.Helper()
	t.Setenv("TRUSTED_PROXY_HOPS", "")
	auth := services.NewAuthService()
	if _, err := auth.SignUp(context.Background(), services.SignUpInput{Email: "owner@example.com", Password: "test-pass-123", Name: "Owner"}); err != nil {
		t.Fatal(err)
	}
	mailer := &shipMailer{}
	handler := NewAuthHandler(auth, handlerTokenGenerator{}, mailer).WithEmailLog(services.NewEmailLog())
	clock := newTestClock()
	handler.limits.now = clock.Now
	handler.signIns.now = clock.Now
	return &signInFixture{handler: handler, auth: auth, mailer: mailer, clock: clock}
}

func (f *signInFixture) login(email, password, forwarded string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/auth/login", strings.NewReader(fmt.Sprintf(`{"email":%q,"password":%q}`, email, password)))
	req.RemoteAddr = "10.0.0.1:5000"
	if forwarded != "" {
		req.Header.Set("X-Forwarded-For", forwarded)
	}
	f.handler.Login(rec, req)
	return rec
}

func assertTooMany(t *testing.T, rec *httptest.ResponseRecorder, wantSeconds int) {
	t.Helper()
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("status = %d, want 429; body %s", rec.Code, rec.Body.String())
	}
	got, err := strconv.Atoi(rec.Header().Get("Retry-After"))
	if err != nil || (wantSeconds > 0 && got != wantSeconds) || got <= 0 {
		t.Fatalf("Retry-After = %q, want %d", rec.Header().Get("Retry-After"), wantSeconds)
	}
	if !strings.Contains(rec.Body.String(), "Too many attempts. Try again in") {
		t.Fatalf("body = %s", rec.Body.String())
	}
}

func TestLoginWaitsAfterFiveFailuresAndSuccessClears(t *testing.T) {
	f := newSignInFixture(t)
	for i := 0; i < 4; i++ {
		assertHandlerStatus(t, f.login("owner@example.com", "wrong-pass", "41.58.1.2"), http.StatusUnauthorized)
	}
	// A right password clears the four failures.
	assertHandlerStatus(t, f.login(" Owner@Example.com ", "test-pass-123", "41.58.1.2"), http.StatusOK)
	for i := 0; i < 5; i++ {
		assertHandlerStatus(t, f.login("owner@example.com", "wrong-pass", "41.58.1.2"), http.StatusUnauthorized)
	}
	// Now even the right password waits, from any address, under any casing.
	rec := f.login("OWNER@example.com", "test-pass-123", "102.89.3.4")
	assertTooMany(t, rec, 60)
	if !strings.Contains(rec.Body.String(), "Try again in 1 minute.") {
		t.Fatalf("message = %s", rec.Body.String())
	}
	f.clock.Add(time.Minute)
	assertHandlerStatus(t, f.login("owner@example.com", "wrong-pass", "41.58.1.2"), http.StatusUnauthorized)
	assertTooMany(t, f.login("owner@example.com", "test-pass-123", "41.58.1.2"), 120)
	f.clock.Add(2 * time.Minute)
	assertHandlerStatus(t, f.login("owner@example.com", "test-pass-123", "41.58.1.2"), http.StatusOK)
	// Cleared: the next wrong password is free again.
	assertHandlerStatus(t, f.login("owner@example.com", "wrong-pass", "41.58.1.2"), http.StatusUnauthorized)
}

func TestLoginUnknownEmailIsCountedAndAnsweredTheSame(t *testing.T) {
	f := newSignInFixture(t)
	known := f.login("owner@example.com", "wrong-pass", "41.58.1.2")
	unknown := f.login("nobody@example.com", "wrong-pass", "41.58.1.2")
	if known.Code != unknown.Code || known.Body.String() != unknown.Body.String() {
		t.Fatalf("known %d %s vs unknown %d %s", known.Code, known.Body.String(), unknown.Code, unknown.Body.String())
	}
	for i := 0; i < 4; i++ {
		f.login("owner@example.com", "wrong-pass", "41.58.1.2")
		f.login("nobody@example.com", "wrong-pass", "41.58.1.2")
	}
	known = f.login("owner@example.com", "wrong-pass", "41.58.1.2")
	unknown = f.login("nobody@example.com", "wrong-pass", "41.58.1.2")
	assertTooMany(t, known, 60)
	assertTooMany(t, unknown, 60)
	if known.Body.String() != unknown.Body.String() || known.Header().Get("Retry-After") != unknown.Header().Get("Retry-After") {
		t.Fatalf("429s differ: %s / %s", known.Body.String(), unknown.Body.String())
	}
}

func TestLoginPerAddressCap(t *testing.T) {
	f := newSignInFixture(t)
	for i := 0; i < signInAttemptsPerAddress; i++ {
		rec := f.login(fmt.Sprintf("user%d@example.com", i), "wrong-pass", "41.58.1.2")
		assertHandlerStatus(t, rec, http.StatusUnauthorized)
		f.clock.Add(time.Second)
	}
	rec := f.login("another@example.com", "wrong-pass", "41.58.1.2")
	assertTooMany(t, rec, int((15*time.Minute - 30*time.Second).Seconds()))
	// A spoofed left entry doesn't help from a direct caller beyond the shared cap.
	assertHandlerStatus(t, f.login("another@example.com", "wrong-pass", "1.2.3.4, 41.58.1.2"), http.StatusUnauthorized)
	// Another address is unaffected.
	assertHandlerStatus(t, f.login("another2@example.com", "wrong-pass", "102.89.3.4"), http.StatusUnauthorized)
}

func TestSpoofingIsBoundedBySharedPeerCap(t *testing.T) {
	f := newSignInFixture(t)
	limit := signInAttemptsPerAddress * sharedPeerFactor
	for i := 0; i < limit; i++ {
		spoof := fmt.Sprintf("10.%d.%d.%d", i/65536%256, i/256%256, i%256)
		rec := f.login(fmt.Sprintf("user%d@example.com", i), "wrong-pass", spoof+", 41.58.1.2")
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("attempt %d = %d", i+1, rec.Code)
		}
	}
	assertTooMany(t, f.login("last@example.com", "wrong-pass", "203.0.113.77, 41.58.1.2"), 0)
}

func TestOwnerEmailedOncePerBurstOfFailures(t *testing.T) {
	f := newSignInFixture(t)
	fail := func(email string) {
		t.Helper()
		for {
			rec := f.login(email, "wrong-pass", "41.58.1.2")
			if rec.Code == http.StatusUnauthorized {
				return
			}
			f.clock.Add(15 * time.Minute)
		}
	}
	for i := 0; i < signInAlertAt-1; i++ {
		fail("owner@example.com")
		fail("nobody@example.com")
	}
	f.handler.WaitForEmails()
	if got := f.mailer.templates(); len(got) != 0 {
		t.Fatalf("emails before %d failures: %v", signInAlertAt, got)
	}
	fail("owner@example.com")
	fail("nobody@example.com")
	fail("owner@example.com")
	fail("owner@example.com")
	f.handler.WaitForEmails()
	got := f.mailer.templates()
	if len(got) != 1 || got[0] != "signin_attempts_alert" {
		t.Fatalf("emails = %v, want one signin_attempts_alert", got)
	}
	if f.mailer.sent[0].To != "owner@example.com" || !strings.Contains(f.mailer.sent[0].Body, "/forgot-password") {
		t.Fatalf("alert to %q body %s", f.mailer.sent[0].To, f.mailer.sent[0].Body)
	}
}

func TestWrongTwoFactorCodesCountAgainstTheAccount(t *testing.T) {
	f := newSignInFixture(t)
	ctx := context.Background()
	user, _, err := f.auth.Login(ctx, "owner@example.com", "test-pass-123", "", "")
	if err != nil {
		t.Fatal(err)
	}
	secret, _, err := f.auth.BeginTwoFactorSetup(user.ID)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.auth.EnableTwoFactor(user.ID, services.TOTPCodeForTest(secret, time.Now().Add(-30*time.Second))); err != nil {
		t.Fatal(err)
	}
	held := func() uuid.UUID {
		_, sess, err := f.auth.Login(ctx, "owner@example.com", "test-pass-123", "", "")
		if err != nil {
			t.Fatal(err)
		}
		f.auth.HoldSessionForMFA(sess.ID)
		return sess.ID
	}
	code := func(session uuid.UUID, c string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/api/auth/login/2fa", strings.NewReader(`{"code":"`+c+`"}`))
		f.handler.CompleteMFALogin(rec, req, session)
		return rec
	}
	// Three wrong codes on one sign-in, two on the next: five on the account.
	first := held()
	for i := 0; i < 3; i++ {
		assertHandlerStatus(t, code(first, "000000"), http.StatusUnauthorized)
	}
	second := held()
	for i := 0; i < 2; i++ {
		assertHandlerStatus(t, code(second, "000000"), http.StatusUnauthorized)
	}
	// Even the right code waits now, and so does the password.
	assertTooMany(t, code(second, services.TOTPCodeForTest(secret, time.Now())), 60)
	assertTooMany(t, f.login("owner@example.com", "test-pass-123", "41.58.1.2"), 60)

	// The password step doesn't clear the failures; the right code does.
	f.clock.Add(time.Minute)
	third := held()
	assertHandlerStatus(t, code(third, services.TOTPCodeForTest(secret, time.Now())), http.StatusOK)
	if w := f.handler.signIns.wait("owner@example.com"); w != 0 {
		t.Fatalf("wait after a complete sign-in = %v", w)
	}
}

func TestPasswordResetRequestsAreLimited(t *testing.T) {
	t.Setenv("ENV", "development")
	f := newSignInFixture(t)
	reset := func(email, forwarded string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/api/auth/request-password-reset", strings.NewReader(`{"email":"`+email+`"}`))
		req.RemoteAddr = "10.0.0.1:5000"
		req.Header.Set("X-Forwarded-For", forwarded)
		f.handler.RequestPasswordReset(rec, req)
		return rec
	}
	for i := 0; i < passwordResetsPerAccount; i++ {
		assertHandlerStatus(t, reset("owner@example.com", "41.58.1.2"), http.StatusOK)
		assertHandlerStatus(t, reset("nobody@example.com", "41.58.1.2"), http.StatusOK)
	}
	known := reset("OWNER@example.com", "102.89.3.4")
	unknown := reset("nobody@example.com", "102.89.3.4")
	assertTooMany(t, known, 3600)
	assertTooMany(t, unknown, 3600)
	if known.Body.String() != unknown.Body.String() {
		t.Fatalf("429 bodies differ: %s / %s", known.Body.String(), unknown.Body.String())
	}

	// Per address: 20 per hour whatever the emails.
	for i := 0; i < emailCodesPerAddress; i++ {
		assertHandlerStatus(t, reset(fmt.Sprintf("p%d@example.com", i), "197.210.5.5"), http.StatusOK)
	}
	assertTooMany(t, reset("fresh@example.com", "197.210.5.5"), 3600)

	// A completed reset clears sign-in failures.
	for i := 0; i < 6; i++ {
		f.login("owner@example.com", "wrong-pass", "41.58.1.2")
	}
	f.clock.Add(time.Hour)
	token, err := f.auth.RequestPasswordReset(context.Background(), "owner@example.com")
	if err != nil {
		t.Fatal(err)
	}
	f.handler.signIns.fail("owner@example.com")
	rec := httptest.NewRecorder()
	f.handler.ResetPassword(rec, httptest.NewRequest(http.MethodPost, "/api/auth/reset-password", strings.NewReader(`{"token":"`+token+`","newPassword":"brand-new-pass-1"}`)))
	assertHandlerStatus(t, rec, http.StatusOK)
	assertHandlerStatus(t, f.login("owner@example.com", "brand-new-pass-1", "41.58.1.2"), http.StatusOK)
}

func TestPasswordResetDeliveryFailureLooksLikeUnknownEmail(t *testing.T) {
	t.Setenv("ENV", "production")
	auth := services.NewAuthService()
	if _, err := auth.SignUp(context.Background(), services.SignUpInput{Email: "owner@example.com", Password: "test-pass-123", Name: "Owner"}); err != nil {
		t.Fatal(err)
	}
	// No email sender configured: delivery fails for the known address.
	handler := NewAuthHandler(auth, handlerTokenGenerator{}).WithEmailLog(services.NewEmailLog())
	known := performHandlerRequest(handler.RequestPasswordReset, http.MethodPost, "/", `{"email":"owner@example.com"}`)
	unknown := performHandlerRequest(handler.RequestPasswordReset, http.MethodPost, "/", `{"email":"nobody@example.com"}`)
	if known.Code != http.StatusOK || known.Body.String() != unknown.Body.String() {
		t.Fatalf("known %d %s vs unknown %d %s", known.Code, known.Body.String(), unknown.Code, unknown.Body.String())
	}
}

func TestResendVerificationIsLimitedPerAccount(t *testing.T) {
	t.Setenv("ENV", "development")
	f := newSignInFixture(t)
	user, _, err := f.auth.Login(context.Background(), "owner@example.com", "test-pass-123", "", "")
	if err != nil {
		t.Fatal(err)
	}
	resend := func(forwarded string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/api/auth/resend-verification", nil)
		req.Header.Set("X-Forwarded-For", forwarded)
		f.handler.ResendVerification(rec, req, user.ID)
		return rec
	}
	for i := 0; i < emailCodesPerAccount; i++ {
		assertHandlerStatus(t, resend("41.58.1.2"), http.StatusOK)
		f.clock.Add(time.Minute)
	}
	// Changing address doesn't help: the limit is on the account.
	assertTooMany(t, resend("102.89.3.4"), int((time.Hour - 5*time.Minute).Seconds()))
	f.clock.Add(time.Hour)
	assertHandlerStatus(t, resend("41.58.1.2"), http.StatusOK)

	// Set-password codes have their own budget.
	rec := httptest.NewRecorder()
	f.handler.SetPasswordCode(rec, httptest.NewRequest(http.MethodPost, "/api/auth/set-password/code", nil), user.ID)
	assertHandlerStatus(t, rec, http.StatusOK)
}

func TestConcurrentSignInAttemptsRespectTheLimits(t *testing.T) {
	f := newSignInFixture(t)
	const workers = 64
	var wg sync.WaitGroup
	var mu sync.Mutex
	codes := map[int]int{}
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			// Half guess the owner's password, half spray other emails, all
			// from one address.
			email := "owner@example.com"
			if i%2 == 1 {
				email = fmt.Sprintf("spray%d@example.com", i)
			}
			rec := f.login(email, "wrong-pass", "41.58.1.2")
			mu.Lock()
			codes[rec.Code]++
			mu.Unlock()
		}(i)
	}
	wg.Wait()
	evaluated := codes[http.StatusUnauthorized]
	if evaluated > signInAttemptsPerAddress || evaluated+codes[http.StatusTooManyRequests] != workers {
		t.Fatalf("codes = %v: at most %d may reach the password check", codes, signInAttemptsPerAddress)
	}

	// The limiter alone: exactly max of many concurrent takes succeed.
	l := newSupportLimiter()
	var allowed int
	var lmu sync.Mutex
	for i := 0; i < 200; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if l.allow("same", 25, time.Hour) {
				lmu.Lock()
				allowed++
				lmu.Unlock()
			}
		}()
	}
	wg.Wait()
	if allowed != 25 {
		t.Fatalf("allowed = %d, want 25", allowed)
	}

	// The guard: concurrent failures are all counted.
	g := newSignInGuard()
	for i := 0; i < 100; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			g.fail("race@example.com")
			g.wait("race@example.com")
		}()
	}
	wg.Wait()
	g.mu.Lock()
	count := g.accounts["race@example.com"].count
	g.mu.Unlock()
	if count != 100 {
		t.Fatalf("counted %d failures, want 100", count)
	}
}

func TestExistingLimitersUseTheTrustedAddress(t *testing.T) {
	t.Setenv("TRUSTED_PROXY_HOPS", "")
	// Waitlist: 20 joins per address per hour. Before this change the key was
	// the first X-Forwarded-For entry, which the caller chooses.
	h := NewWaitlistHandler(services.NewWaitlistService())
	join := func(forwarded string) int {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPost, "/api/waitlist", strings.NewReader(`{`))
		req.Header.Set("X-Forwarded-For", forwarded)
		h.HandleWaitlist(rec, req)
		return rec.Code
	}
	for i := 0; i < waitlistJoinsPerIPPerHour; i++ {
		if code := join("41.58.1.2"); code == http.StatusTooManyRequests {
			t.Fatalf("join %d limited", i+1)
		}
	}
	if code := join("41.58.1.2"); code != http.StatusTooManyRequests {
		t.Fatalf("join over the limit = %d", code)
	}
	// Behind a proxy that appends (Render), a header naming another address
	// doesn't reset the visitor's count: the trusted entry is still the same
	// one, so only the bounded shared budget is left.
	rules := addressRules("waitlist", requestFrom("10.0.0.1:1", "7.7.7.7, 41.58.1.2"), waitlistJoinsPerIPPerHour, time.Hour)
	if rules[1].key != "waitlist-peer:41.58.1.2" {
		t.Fatalf("shared key = %q", rules[1].key)
	}

	// Support tickets and invite lookups use the same rules.
	s := addressRules("ticket", requestFrom("10.0.0.1:1", "41.58.1.2"), supportTicketsPerAddressPerHour, time.Hour)
	if s[0].key != "ticket-ip:41.58.1.2" || s[0].max != 10 {
		t.Fatalf("ticket rule = %+v", s[0])
	}
}

func TestChangePasswordSlowsGuessesAndEmailsOwnerOnce(t *testing.T) {
	f := newSignInFixture(t)
	f.handler.passwordChanges.now = f.clock.Now
	user, session, err := f.auth.Login(context.Background(), "owner@example.com", "test-pass-123", "", "")
	if err != nil {
		t.Fatal(err)
	}
	change := func(oldPassword, newPassword string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		body := fmt.Sprintf(`{"oldPassword":%q,"newPassword":%q}`, oldPassword, newPassword)
		f.handler.ChangePassword(rec, httptest.NewRequest(http.MethodPost, "/api/auth/change-password", strings.NewReader(body)), user.ID, session.ID)
		return rec
	}

	// A rejected new password isn't a guess: it never counts.
	for i := 0; i < signInFreeFailures+2; i++ {
		assertHandlerStatus(t, change("test-pass-123", "short"), http.StatusBadRequest)
	}

	for i := 0; i < passwordChangeAlertAt-1; i++ {
		assertHandlerStatus(t, change("wrong-pass", "brand-new-pass-1"), http.StatusBadRequest)
	}
	f.handler.WaitForEmails()
	if got := f.mailer.templates(); len(got) != 0 {
		t.Fatalf("emails before %d wrong tries: %v", passwordChangeAlertAt, got)
	}
	assertHandlerStatus(t, change("wrong-pass", "brand-new-pass-1"), http.StatusBadRequest)
	f.handler.WaitForEmails()
	got := f.mailer.templates()
	if len(got) != 1 || got[0] != "password_change_attempts_alert" || f.mailer.sent[0].To != "owner@example.com" {
		t.Fatalf("emails = %v, want one password_change_attempts_alert to the owner", got)
	}

	// After the free tries, every try waits, even the right password.
	for i := passwordChangeAlertAt; i < signInFreeFailures; i++ {
		assertHandlerStatus(t, change("wrong-pass", "brand-new-pass-1"), http.StatusBadRequest)
	}
	assertTooMany(t, change("test-pass-123", "brand-new-pass-1"), int(signInFirstWait/time.Second))
	f.handler.WaitForEmails()
	if got := f.mailer.templates(); len(got) != 1 {
		t.Fatalf("emails = %v, want still one alert", got)
	}

	f.clock.Add(signInFirstWait)
	assertHandlerStatus(t, change("test-pass-123", "brand-new-pass-1"), http.StatusOK)
	// Success forgets the run: a wrong try is answered, not delayed.
	assertHandlerStatus(t, change("wrong-pass", "another-pass-22"), http.StatusBadRequest)
}
