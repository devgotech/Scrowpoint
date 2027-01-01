package services

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

func TestNamesMatch(t *testing.T) {
	cases := []struct {
		legal, account string
		want           bool
	}{
		{"ADEOLA OLUWASEUN FASHOLA", "ADEOLA FASHOLA", true},
		{"Adeola Oluwaseun Fashola", "FASHOLA, ADEOLA O.", true},
		{"ADEOLA FASHOLA", "MRS ADEOLA FASHOLA", true},
		{"CHIDI OBI", "CHIDI TECH ENTERPRISES", false},
		{"CHIDI OBI", "SOMEONE ELSE", false},
		{"ADEOLA FASHOLA", "ADEOLA", false},
		{"Madonna", "MADONNA", true},
		{"", "ADEOLA FASHOLA", false},
	}
	for _, c := range cases {
		if got := NamesMatch(c.legal, c.account); got != c.want {
			t.Errorf("NamesMatch(%q, %q) = %v, want %v", c.legal, c.account, got, c.want)
		}
	}
}

func verifiedSeller(t *testing.T, service *PaymentService, email, legal string) *db.User {
	t.Helper()
	user, err := service.authService.SignUp(context.Background(), SignUpInput{Email: email, Password: "test-pass-123", Name: legal})
	if err != nil {
		t.Fatal(err)
	}
	user.KYCStatus = db.KYCApproved
	user.LegalName = strings.ToUpper(legal)
	return user
}

func TestPayoutAccountNameCheckAndReview(t *testing.T) {
	t.Setenv("ENV", "development")
	ctx := context.Background()
	service, _ := paymentTestFixture("test-secret")

	// Unverified sellers can't add payout accounts.
	unverified, _ := service.authService.SignUp(ctx, SignUpInput{Email: "unverified@example.com", Password: "test-pass-123", Name: "No Kyc"})
	if _, err := service.AddPayoutAccount(ctx, unverified.ID, AddPayoutAccountInput{AccountNumber: "0123456789", BankCode: "058"}); err != ErrPayoutKYCRequired {
		t.Fatalf("unverified add = %v", err)
	}

	seller := verifiedSeller(t, service, "seller@example.com", "Ada Obi")
	if _, err := service.AddPayoutAccount(ctx, seller.ID, AddPayoutAccountInput{AccountNumber: "12345", BankCode: "058"}); err == nil {
		t.Fatal("accepted a short account number")
	}

	matched, err := service.AddPayoutAccount(ctx, seller.ID, AddPayoutAccountInput{AccountNumber: "0123456789", BankCode: "058"})
	if err != nil || matched.NameMatchStatus != PayoutNameMatched || matched.AccountNumberLast4 != "6789" || matched.ResolvedBy != "test" {
		t.Fatalf("matched account = %+v, %v", matched, err)
	}
	if _, err := service.AddPayoutAccount(ctx, seller.ID, AddPayoutAccountInput{AccountNumber: "0123456789", BankCode: "058"}); err == nil {
		t.Fatal("same account saved twice")
	}

	held, err := service.AddPayoutAccount(ctx, seller.ID, AddPayoutAccountInput{AccountNumber: testMismatchAccount, BankCode: "058"})
	if err != nil || held.NameMatchStatus != PayoutNameReview || held.AccountName != "SOMEONE ELSE ENTERPRISES" {
		t.Fatalf("mismatched account = %+v, %v", held, err)
	}
	if payoutAccountUsable(held) {
		t.Fatal("payouts could go to an account waiting for review")
	}

	queue := service.ListPayoutAccountsForReview(ctx)
	if len(queue) != 1 || queue[0].Account.ID != held.ID || queue[0].UserEmail != "seller@example.com" {
		t.Fatalf("review queue = %+v", queue)
	}
	if _, err := service.ReviewPayoutAccount(ctx, seller.ID, held.ID, true, "Business account; CAC docs checked"); !errors.Is(err, ErrSelfReview) {
		t.Fatalf("reviewing your own payout account = %v, want the self-review refusal", err)
	}
	admin := uuid.New()
	if _, err := service.ReviewPayoutAccount(ctx, admin, held.ID, true, ""); err == nil {
		t.Fatal("review accepted without a reason")
	}
	approved, err := service.ReviewPayoutAccount(ctx, admin, held.ID, true, "Business account; CAC docs checked")
	if err != nil || approved.NameMatchStatus != PayoutNameApproved || !strings.Contains(approved.NameMatchNote, "CAC docs") {
		t.Fatalf("approved = %+v, %v", approved, err)
	}
	if len(service.ListPayoutAccountsForReview(ctx)) != 0 {
		t.Fatal("approved account still in the review queue")
	}
}

func TestBankLookupRefusesTestModeInProduction(t *testing.T) {
	t.Setenv("ENV", "production")
	service, _ := paymentTestFixture("sk_test_mock_key")
	seller := verifiedSeller(t, service, "prod@example.com", "Ada Obi")
	if _, err := service.AddPayoutAccount(context.Background(), seller.ID, AddPayoutAccountInput{AccountNumber: "0123456789", BankCode: "058"}); err != ErrBankLookupUnavailable {
		t.Fatalf("production test-mode lookup = %v", err)
	}
}

func TestTOTPKnownVector(t *testing.T) {
	// RFC 6238 test secret "12345678901234567890" (base32), time 59s -> 94287082 (8 digits); 6 digits: 287082.
	secret := "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ"
	code, err := totpCode(secret, 59/totpPeriod)
	if err != nil || code != "287082" {
		t.Fatalf("totp = %q, %v", code, err)
	}
	if step := matchTOTP(secret, "287082", time.Unix(59, 0)); step != 1 {
		t.Fatalf("matchTOTP step = %d", step)
	}
	if step := matchTOTP(secret, "000000", time.Unix(59, 0)); step != -1 {
		t.Fatal("matched a wrong code")
	}
}

func currentCode(t *testing.T, secret string) string {
	t.Helper()
	code, err := totpCode(secret, time.Now().Unix()/totpPeriod)
	if err != nil {
		t.Fatal(err)
	}
	return code
}

func TestTwoFactorLifecycleAndLogin(t *testing.T) {
	ctx := context.Background()
	auth := NewAuthService()
	user, _ := auth.SignUp(ctx, SignUpInput{Email: "mfa@example.com", Password: "test-pass-123", Name: "Mfa User"})

	if _, err := auth.EnableTwoFactor(user.ID, "123456"); err != ErrTwoFactorNotSetUp {
		t.Fatalf("enable before setup = %v", err)
	}
	secret, otpauth, err := auth.BeginTwoFactorSetup(user.ID)
	if err != nil || !strings.HasPrefix(otpauth, "otpauth://totp/Scrowpoint:mfa@example.com?secret="+secret) {
		t.Fatalf("setup = %q, %v", otpauth, err)
	}
	if _, err := auth.EnableTwoFactor(user.ID, "000000"); err != ErrTwoFactorInvalid {
		t.Fatalf("enable with wrong code = %v", err)
	}
	// One code for the whole test: reading a fresh one later could cross a
	// 30-second boundary and give a genuinely new code.
	usedCode := currentCode(t, secret)
	recovery, err := auth.EnableTwoFactor(user.ID, usedCode)
	if err != nil || len(recovery) != recoveryCodeCount || !user.TwoFactorEnabled {
		t.Fatalf("enable = %v, %v", recovery, err)
	}

	// Payouts and other sensitive actions need a code; the setup code can't be reused.
	if err := auth.RequireSecondFactor(user.ID, ""); err != ErrTwoFactorRequired {
		t.Fatalf("no code = %v", err)
	}
	if err := auth.RequireSecondFactor(user.ID, usedCode); err != ErrTwoFactorReused {
		t.Fatalf("reused code = %v, want ErrTwoFactorReused", err)
	}

	// Sign-in: the session is held until the second step.
	_, session, err := auth.Login(ctx, "mfa@example.com", "test-pass-123", "ua", "ip")
	if err != nil {
		t.Fatal(err)
	}
	auth.HoldSessionForMFA(session.ID)
	if auth.SessionScope(session.ID) != SessionScopeMFA || time.Until(session.ExpiresAt) > mfaLoginTTL {
		t.Fatalf("held session = %+v", session)
	}
	if _, _, err := auth.CompleteMFALogin(session.ID, "111111"); err != ErrTwoFactorInvalid {
		t.Fatalf("wrong second step = %v", err)
	}
	// A right but already-used code says so, and isn't counted as a guess.
	attemptsBefore := session.MFAAttempts
	if _, _, err := auth.CompleteMFALogin(session.ID, usedCode); err != ErrTwoFactorReused || session.MFAAttempts != attemptsBefore {
		t.Fatalf("reused second step = %v, attempts %d -> %d", err, attemptsBefore, session.MFAAttempts)
	}
	// A recovery code works once.
	if _, done, err := auth.CompleteMFALogin(session.ID, strings.ToLower(recovery[0])); err != nil || done.Scope != "" {
		t.Fatalf("recovery sign-in = %+v, %v", done, err)
	}
	if err := auth.RequireSecondFactor(user.ID, recovery[0]); err != ErrTwoFactorInvalid {
		t.Fatal("recovery code accepted twice")
	}

	// Too many wrong codes end a held sign-in.
	_, second, _ := auth.Login(ctx, "mfa@example.com", "test-pass-123", "ua", "ip")
	auth.HoldSessionForMFA(second.ID)
	for i := 0; i < mfaMaxAttempts; i++ {
		_, _, err = auth.CompleteMFALogin(second.ID, "999999")
	}
	if err != ErrMFASessionExpired || !second.IsRevoked {
		t.Fatalf("after %d wrong codes: %v revoked=%v", mfaMaxAttempts, err, second.IsRevoked)
	}

	if err := auth.DisableTwoFactor(user.ID, "000000"); err != ErrTwoFactorInvalid {
		t.Fatalf("disable with wrong code = %v", err)
	}
	if err := auth.DisableTwoFactor(user.ID, recovery[1]); err != nil || user.TwoFactorEnabled {
		t.Fatalf("disable = %v", err)
	}
	if err := auth.RequireSecondFactor(user.ID, ""); err != nil {
		t.Fatalf("2FA off should not need a code: %v", err)
	}
}

func TestSessionIdleLock(t *testing.T) {
	ctx := context.Background()
	auth := NewAuthService()
	user, _ := auth.SignUp(ctx, SignUpInput{Email: "idle@example.com", Password: "test-pass-123", Name: "Idle"})
	_, session, _ := auth.Login(ctx, "idle@example.com", "test-pass-123", "ua", "ip")

	session.LastSeenAt = time.Now().Add(-2 * time.Hour)
	if _, err := auth.ValidateSession(ctx, user.ID, session.ID); err != nil {
		t.Fatalf("idle lock off should keep the session: %v", err)
	}
	if _, err := auth.SetSessionIdleLock(user.ID, true); err != nil {
		t.Fatal(err)
	}
	if _, err := auth.ValidateSession(ctx, user.ID, session.ID); err != nil {
		t.Fatalf("turning the lock on must not end the current session: %v", err)
	}
	session.LastSeenAt = time.Now().Add(-31 * time.Minute)
	if _, err := auth.ValidateSession(ctx, user.ID, session.ID); err != ErrSessionInvalid || !session.IsRevoked {
		t.Fatalf("idle session = %v", err)
	}
}

func TestEmailChange(t *testing.T) {
	ctx := context.Background()
	auth := NewAuthService()
	user, _ := auth.SignUp(ctx, SignUpInput{Email: "old@example.com", Password: "test-pass-123", Name: "Mover"})
	_, _ = auth.SignUp(ctx, SignUpInput{Email: "taken@example.com", Password: "test-pass-123", Name: "Other"})

	if _, _, _, err := auth.RequestEmailChange(user.ID, "taken@example.com"); err != ErrEmailUnavailable {
		t.Fatalf("taken email = %v", err)
	}
	if _, _, _, err := auth.RequestEmailChange(user.ID, "not-an-email"); err == nil {
		t.Fatal("accepted an invalid email")
	}
	current, currentCode, newCode, err := auth.RequestEmailChange(user.ID, "New@Example.com")
	if err != nil || current != "old@example.com" || currentCode == newCode {
		t.Fatalf("request = %q %q %q %v", current, currentCode, newCode, err)
	}
	if _, _, err := auth.ConfirmEmailChange(user.ID, currentCode, "000000", ""); err != ErrEmailChangeCodes {
		t.Fatalf("wrong new code = %v", err)
	}
	oldEmail, newEmail, err := auth.ConfirmEmailChange(user.ID, currentCode, newCode, "")
	if err != nil || oldEmail != "old@example.com" || newEmail != "new@example.com" || user.Email != "new@example.com" {
		t.Fatalf("confirm = %q %q %v", oldEmail, newEmail, err)
	}
	if _, _, err := auth.Login(ctx, "new@example.com", "test-pass-123", "", ""); err != nil {
		t.Fatalf("sign in with new email: %v", err)
	}
	if _, _, err := auth.Login(ctx, "old@example.com", "test-pass-123", "", ""); err == nil {
		t.Fatal("old email still signs in")
	}
	if _, _, err := auth.ConfirmEmailChange(user.ID, currentCode, newCode, ""); err != ErrEmailChangeNotFound {
		t.Fatalf("codes reused = %v", err)
	}

	// Too many wrong tries cancel the request.
	_, cc, _, _ := auth.RequestEmailChange(user.ID, "third@example.com")
	for i := 0; i < emailChangeMaxAttempts; i++ {
		_, _, err = auth.ConfirmEmailChange(user.ID, cc, "111111", "")
	}
	if err != ErrEmailChangeNotFound {
		t.Fatalf("after %d wrong tries = %v", emailChangeMaxAttempts, err)
	}
}
