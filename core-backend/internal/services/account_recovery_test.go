package services

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// enableTwoFactorForTest turns 2FA on for a user and returns a recovery code.
func enableTwoFactorForTest(t *testing.T, auth *AuthService, userID uuid.UUID) string {
	t.Helper()
	secret, _, err := auth.BeginTwoFactorSetup(userID)
	if err != nil {
		t.Fatal(err)
	}
	codes, err := auth.EnableTwoFactor(userID, currentCode(t, secret))
	if err != nil {
		t.Fatal(err)
	}
	return codes[0]
}

// heldSignIn signs in with the password and holds the session for 2FA.
func heldSignIn(t *testing.T, auth *AuthService, email string) *Session {
	t.Helper()
	_, session, err := auth.Login(context.Background(), email, "test-pass-123", "ua", "ip")
	if err != nil {
		t.Fatal(err)
	}
	auth.HoldSessionForMFA(session.ID)
	return session
}

func TestAccountRecoveryApproval(t *testing.T) {
	t.Setenv("ENV", "development")
	ctx := context.Background()
	payments, _ := paymentTestFixture("test-secret")
	auth := payments.authService
	seller := verifiedSeller(t, payments, "lost@example.com", "Ada Obi")
	enableTwoFactorForTest(t, auth, seller.ID)

	// A full session (not a held sign-in) can't start recovery.
	_, full, _ := auth.Login(ctx, "lost@example.com", "test-pass-123", "ua", "ip")
	if _, _, _, err := auth.StartAccountRecovery(full.ID, "lost my phone in a taxi", "1.2.3.4", "ua"); err != ErrRecoveryNeedsSignIn {
		t.Fatalf("start from full session = %v", err)
	}

	held := heldSignIn(t, auth, "lost@example.com")
	if _, _, _, err := auth.StartAccountRecovery(held.ID, "lost", "1.2.3.4", "ua"); err != ErrRecoveryReason {
		t.Fatalf("short reason = %v", err)
	}
	email, code, view, err := auth.StartAccountRecovery(held.ID, "Lost my phone and the printed codes", "1.2.3.4", "Firefox")
	if err != nil || email != "lost@example.com" || len(code) != 6 || view.Status != RecoveryAwaitingEmail {
		t.Fatalf("start = %q %q %+v %v", email, code, view, err)
	}
	if _, err := auth.VerifyAccountRecoveryEmail(held.ID, "000000"); err != ErrRecoveryCode && code != "000000" {
		t.Fatalf("wrong code = %v", err)
	}
	if view, err = auth.VerifyAccountRecoveryEmail(held.ID, code); err != nil || view.Status != RecoveryInReview || view.EmailVerifiedAt == nil {
		t.Fatalf("verify = %+v, %v", view, err)
	}
	// Starting again while in review returns the same request, no new code.
	if _, again, existing, err := auth.StartAccountRecovery(held.ID, "", "", ""); err != nil || again != "" || existing.ID != view.ID {
		t.Fatalf("restart in review = %q %+v %v", again, existing, err)
	}

	queue := auth.ListAccountRecoveries()
	if len(queue) != 1 || queue[0].Request.ID != view.ID || queue[0].User.Email != "lost@example.com" || queue[0].Request.RequestIP != "1.2.3.4" {
		t.Fatalf("queue = %+v", queue)
	}
	if _, err := auth.ReviewAccountRecovery(seller.ID, view.ID, true, "Confirmed by phone call and ID on file"); !errors.Is(err, ErrSelfReview) {
		t.Fatalf("reviewing your own recovery = %v, want the self-review refusal", err)
	}
	admin := uuid.New()
	if _, err := auth.ReviewAccountRecovery(admin, view.ID, true, "ok"); err != ErrRecoveryReviewNote {
		t.Fatalf("short note = %v", err)
	}
	decision, err := auth.ReviewAccountRecovery(admin, view.ID, true, "Confirmed by phone call and ID on file")
	if err != nil || decision.Request.Status != RecoveryApproved || !decision.IdentityRecheck || decision.PayoutHoldUntil == nil {
		t.Fatalf("approve = %+v, %v", decision, err)
	}
	if auth.TwoFactorEnabled(seller.ID) || seller.TwoFactorEnabled || !seller.RecoveryIdentityCheck {
		t.Fatalf("after approval: 2FA=%v flag=%v", auth.TwoFactorEnabled(seller.ID), seller.RecoveryIdentityCheck)
	}
	if !full.IsRevoked || !held.IsRevoked {
		t.Fatal("approval should sign the user out everywhere")
	}
	if time.Until(*decision.PayoutHoldUntil) < 71*time.Hour {
		t.Fatalf("hold until %v", decision.PayoutHoldUntil)
	}
	if _, err := auth.ReviewAccountRecovery(admin, view.ID, false, "second decision"); err != ErrRecoveryNotReviewing {
		t.Fatalf("second review = %v", err)
	}

	// Payouts and payout-account changes are frozen during the hold.
	if _, err := payments.AddPayoutAccount(ctx, seller.ID, AddPayoutAccountInput{AccountNumber: "0123456789", BankCode: "058"}); err != ErrPayoutRecoveryHold {
		t.Fatalf("add during hold = %v", err)
	}
	if got := payments.payoutTargetFor(ctx, seller.ID, time.Now()).reason; got != reasonRecoveryHold {
		t.Fatalf("payout during hold: reason = %q, want the recovery hold", got)
	}
	past := time.Now().Add(-time.Minute)
	seller.PayoutHoldUntil = &past
	if auth.PayoutRecoveryHold(seller.ID) != nil {
		t.Fatal("expired hold still active")
	}
}

func TestAccountRecoveryCancelledByOwnerSignIn(t *testing.T) {
	auth := NewAuthService()
	user, _ := auth.SignUp(context.Background(), SignUpInput{Email: "owner@example.com", Password: "test-pass-123", Name: "Owner"})
	recoveryCode := enableTwoFactorForTest(t, auth, user.ID)

	// No 2FA, no recovery: password reset is the right path.
	plain, _ := auth.SignUp(context.Background(), SignUpInput{Email: "plain@example.com", Password: "test-pass-123", Name: "Plain"})
	_, plainSession, _ := auth.Login(context.Background(), "plain@example.com", "test-pass-123", "ua", "ip")
	auth.HoldSessionForMFA(plainSession.ID)
	if _, _, _, err := auth.StartAccountRecovery(plainSession.ID, "lost everything here", "", ""); err != ErrRecoveryNotNeeded {
		t.Fatalf("recovery without 2FA = %v (user %s)", err, plain.ID)
	}

	attacker := heldSignIn(t, auth, "owner@example.com")
	_, code, _, err := auth.StartAccountRecovery(attacker.ID, "I lost my authenticator", "6.6.6.6", "curl")
	if err != nil {
		t.Fatal(err)
	}
	// (Pretend the inbox was also compromised.)
	view, err := auth.VerifyAccountRecoveryEmail(attacker.ID, code)
	if err != nil {
		t.Fatal(err)
	}

	// The real owner signs in with their authenticator: the request is void.
	owner := heldSignIn(t, auth, "owner@example.com")
	if _, _, err := auth.CompleteMFALogin(owner.ID, recoveryCode); err != nil {
		t.Fatal(err)
	}
	if got := auth.Recoveries[view.ID].Status; got != RecoveryCancelled {
		t.Fatalf("status after owner sign-in = %s", got)
	}
	if len(auth.ListAccountRecoveries()) != 0 {
		t.Fatal("cancelled request still in the admin queue")
	}
	if _, err := auth.ReviewAccountRecovery(uuid.New(), view.ID, true, "approve anyway"); err != ErrRecoveryNotReviewing {
		t.Fatalf("approving a cancelled request = %v", err)
	}
}

func TestAccountRecoveryCodeAttemptsLimit(t *testing.T) {
	auth := NewAuthService()
	user, _ := auth.SignUp(context.Background(), SignUpInput{Email: "tries@example.com", Password: "test-pass-123", Name: "Tries"})
	enableTwoFactorForTest(t, auth, user.ID)
	held := heldSignIn(t, auth, "tries@example.com")
	_, code, _, _ := auth.StartAccountRecovery(held.ID, "phone was stolen yesterday", "", "")
	wrong := "000000"
	if code == wrong {
		wrong = "111111"
	}
	var err error
	for i := 0; i < recoveryMaxAttempts; i++ {
		_, err = auth.VerifyAccountRecoveryEmail(held.ID, wrong)
	}
	if err != ErrRecoveryCodeExpired {
		t.Fatalf("after %d wrong codes = %v", recoveryMaxAttempts, err)
	}
	if _, err := auth.VerifyAccountRecoveryEmail(held.ID, code); err != ErrRecoveryNotFound {
		t.Fatalf("right code after lockout = %v", err)
	}
}

func TestRecoveryIdentityRecheck(t *testing.T) {
	auth := NewAuthService()
	kyc := NewKYCService(auth, nil)
	user, _ := auth.SignUp(context.Background(), SignUpInput{Email: "recheck@example.com", Password: "test-pass-123", Name: "Ada Obi"})

	setup := func(session string) {
		user.LegalName = "ADA CHIOMA OBI"
		user.RecoveryIdentityCheck = true
		user.KYCStatus = db.KYCPending
		kyc.activeJobMap[session] = user.ID
		kyc.Verifications[user.ID] = append(kyc.Verifications[user.ID], &db.UserVerification{ID: uuid.New(), UserID: user.ID, ProviderRef: session, Status: db.KYCPending})
	}

	// Someone else's ID: the name is kept and the check goes to manual review.
	setup("job-other")
	_ = kyc.applySmileIDResult("job-other", user.ID, db.KYCApproved, "")
	kyc.recordVerifiedIdentity("job-other", "NIN", smileIDFields{FullName: "BOLA ADE"})
	if user.LegalName != "ADA CHIOMA OBI" || user.KYCStatus != db.KYCManualReviewRequired || !user.RecoveryIdentityCheck {
		t.Fatalf("mismatch: name=%q status=%s flag=%v", user.LegalName, user.KYCStatus, user.RecoveryIdentityCheck)
	}

	// The same person verifying again: approved, name unchanged, check cleared.
	setup("job-same")
	_ = kyc.applySmileIDResult("job-same", user.ID, db.KYCApproved, "")
	kyc.recordVerifiedIdentity("job-same", "NIN", smileIDFields{FirstName: "ADA", LastName: "OBI"})
	if user.LegalName != "ADA CHIOMA OBI" || user.KYCStatus != db.KYCApproved || user.RecoveryIdentityCheck {
		t.Fatalf("match: name=%q status=%s flag=%v", user.LegalName, user.KYCStatus, user.RecoveryIdentityCheck)
	}

	// Without the recovery flag, a normal verification still records the name.
	kyc.activeJobMap["job-normal"] = user.ID
	kyc.Verifications[user.ID] = append(kyc.Verifications[user.ID], &db.UserVerification{ID: uuid.New(), UserID: user.ID, ProviderRef: "job-normal"})
	kyc.recordVerifiedIdentity("job-normal", "NIN", smileIDFields{FullName: "ADA CHIOMA OBI-NWOSU"})
	if user.LegalName != "ADA CHIOMA OBI-NWOSU" {
		t.Fatalf("normal verification name = %q", user.LegalName)
	}
}
