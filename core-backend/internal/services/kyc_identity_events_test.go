package services

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// eventRecorder is in events_test.go.

func (r *eventRecorder) reset() {
	r.mu.Lock()
	r.events = nil
	r.mu.Unlock()
}

func sameKinds(got []EventKind, want ...EventKind) bool {
	if len(got) != len(want) {
		return false
	}
	for i := range got {
		if got[i] != want[i] {
			return false
		}
	}
	return true
}

func kycWithEvents(t *testing.T) (*KYCService, *db.User, *eventRecorder) {
	t.Helper()
	service, _, user := kycTestFixture(t)
	recorder := &eventRecorder{}
	events := NewEvents()
	events.Listen(recorder.listen)
	service.SetEvents(events)
	return service, user, recorder
}

// addSmileSession records a Smile ID session whose capture finished, as
// StartSmileIDSession and MarkSmileIDCaptureSubmitted would.
func addSmileSession(service *KYCService, userID uuid.UUID, submittedAt time.Time) string {
	sessionID := uuid.NewString()
	service.Mu.Lock()
	service.Verifications[userID] = append(service.Verifications[userID], &db.UserVerification{
		ID: uuid.New(), UserID: userID, ProviderRef: sessionID, Status: db.KYCPending,
		Metadata:  []byte(`{"provider":"SmileID","captureSubmittedAt":"` + submittedAt.UTC().Format(time.RFC3339) + `","smileJobId":"job_1"}`),
		CreatedAt: submittedAt, UpdatedAt: submittedAt,
	})
	service.activeJobMap[sessionID] = userID
	service.Mu.Unlock()
	return sessionID
}

func TestManualCheckTellsTheUserItIsSubmittedAndInReview(t *testing.T) {
	service, user, recorder := kycWithEvents(t)
	if _, err := service.SubmitKYC(context.Background(), user.ID, manualKYCInput(user.ID)); err != nil {
		t.Fatalf("SubmitKYC: %v", err)
	}
	if got := recorder.kinds(); !sameKinds(got, EventIdentitySubmitted, EventIdentityInReview) {
		t.Fatalf("events = %v, want submitted then in review", got)
	}
	if recorder.events[1].UserID != user.ID || recorder.events[1].IdentityRef == "" {
		t.Errorf("in-review event = %+v, want the user and the check's reference", recorder.events[1])
	}
}

func TestSmileIDResultIsAnnouncedOnce(t *testing.T) {
	service, user, recorder := kycWithEvents(t)
	sessionID := addSmileSession(service, user.ID, time.Now())

	if err := service.settleSmileIDResult(sessionID, user.ID, db.KYCRejected, "Face didn't match", "", nil); err != nil {
		t.Fatalf("settle: %v", err)
	}
	// The reconciler and the webhook can both deliver the same result.
	if err := service.settleSmileIDResult(sessionID, user.ID, db.KYCRejected, "Face didn't match", "", nil); err != nil {
		t.Fatalf("settle again: %v", err)
	}
	if got := recorder.kinds(); !sameKinds(got, EventIdentityRejected) {
		t.Fatalf("events = %v, want one rejection", got)
	}
	if recorder.events[0].Reason != "Face didn't match" {
		t.Errorf("reason = %q", recorder.events[0].Reason)
	}

	recorder.reset()
	retry := addSmileSession(service, user.ID, time.Now())
	if err := service.settleSmileIDResult(retry, user.ID, db.KYCApproved, "", "NIN_V2", &smileIDFields{FullName: "Ada Grace Obi"}); err != nil {
		t.Fatalf("settle approval: %v", err)
	}
	got := recorder.kinds()
	if !sameKinds(got, EventIdentityApproved) || recorder.events[0].LegalName != "Ada Grace Obi" {
		t.Fatalf("events = %+v, want one approval with the verified name", recorder.events)
	}
}

func TestRecoveryRecheckHeldForReviewIsAnnouncedAsInReview(t *testing.T) {
	service, user, recorder := kycWithEvents(t)
	user.LegalName = "Ada Obi"
	user.RecoveryIdentityCheck = true
	sessionID := addSmileSession(service, user.ID, time.Now())
	if err := service.settleSmileIDResult(sessionID, user.ID, db.KYCApproved, "", "NIN_V2", &smileIDFields{FullName: "Someone Else"}); err != nil {
		t.Fatalf("settle: %v", err)
	}
	if got := recorder.kinds(); !sameKinds(got, EventIdentityInReview) {
		t.Fatalf("events = %v, want in review (not approved)", got)
	}
}

func TestReviewIdentityCheckRules(t *testing.T) {
	service, user, recorder := kycWithEvents(t)
	first, err := service.SubmitKYC(context.Background(), user.ID, manualKYCInput(user.ID))
	if err != nil {
		t.Fatalf("SubmitKYC: %v", err)
	}
	recorder.reset()

	if _, err := service.ReviewIdentityCheck(context.Background(), first.ID, KYCReviewInput{ReviewerID: uuid.New(), Approve: false, Reason: " "}); err != ErrKYCRejectReasonRequired {
		t.Fatalf("reject without reason: err = %v", err)
	}
	if user.KYCStatus != db.KYCManualReviewRequired {
		t.Fatalf("status changed by a refused decision: %q", user.KYCStatus)
	}

	second, err := service.SubmitKYC(context.Background(), user.ID, manualKYCInput(user.ID))
	if err != nil {
		t.Fatalf("second SubmitKYC: %v", err)
	}
	recorder.reset()
	if _, err := service.ReviewIdentityCheck(context.Background(), first.ID, KYCReviewInput{ReviewerID: uuid.New(), Approve: true}); err != ErrKYCReviewSuperseded {
		t.Fatalf("deciding an older check: err = %v, want ErrKYCReviewSuperseded", err)
	}

	approved, err := service.ReviewIdentityCheck(context.Background(), second.ID, KYCReviewInput{ReviewerID: uuid.New(), Approve: true, LegalName: "  Ada   Grace OBI "})
	if err != nil {
		t.Fatalf("approve: %v", err)
	}
	if approved.Status != db.KYCApproved || user.KYCStatus != db.KYCApproved {
		t.Fatalf("approval not recorded: %+v / %q", approved, user.KYCStatus)
	}
	if user.LegalName != "Ada Grace OBI" || user.LegalNameVerifiedAt == nil {
		t.Errorf("legal name = %q (verified at %v), want the name from the ID", user.LegalName, user.LegalNameVerifiedAt)
	}
	if got := recorder.kinds(); !sameKinds(got, EventIdentityApproved) || recorder.events[0].LegalName != "Ada Grace OBI" {
		t.Fatalf("events = %+v, want one approval", recorder.events)
	}
}

func TestListPendingReviewsShowsTheLatestCheckWithDetails(t *testing.T) {
	service, user, _ := kycWithEvents(t)
	user.Phone = "+2348012345678"
	user.Location = "Lagos"

	// An unfinished Smile ID session isn't something to review.
	service.Mu.Lock()
	service.Verifications[user.ID] = append(service.Verifications[user.ID], &db.UserVerification{
		ID: uuid.New(), UserID: user.ID, ProviderRef: uuid.NewString(), Status: db.KYCPending,
		Metadata: []byte(`{"provider":"SmileID"}`), CreatedAt: time.Now(),
	})
	service.Mu.Unlock()
	if got := service.ListPendingReviews(context.Background()); len(got) != 0 {
		t.Fatalf("unfinished session listed: %+v", got)
	}

	rejected := addSmileSession(service, user.ID, time.Now().Add(-time.Hour))
	if err := service.settleSmileIDResult(rejected, user.ID, db.KYCRejected, "Blurry selfie", "", nil); err != nil {
		t.Fatalf("settle: %v", err)
	}
	manual, err := service.SubmitKYC(context.Background(), user.ID, manualKYCInput(user.ID))
	if err != nil {
		t.Fatalf("SubmitKYC: %v", err)
	}

	got := service.ListPendingReviews(context.Background())
	if len(got) != 1 {
		t.Fatalf("listed %d checks, want only the latest: %+v", len(got), got)
	}
	review := got[0]
	if review.ID != manual.ID || review.Source != "manual_upload" || review.IDType != "International passport" {
		t.Errorf("review = %+v, want the manual passport check", review)
	}
	if review.Phone != user.Phone || review.Location != "Lagos" || review.Email != user.Email || review.AccountCreatedAt.IsZero() {
		t.Errorf("person's details missing: %+v", review)
	}
	if review.IDNumberLast4 != "5678" || review.DocumentKey == "" || review.SelfieKey == "" || review.Reason == "" {
		t.Errorf("check details missing: %+v", review)
	}
	if review.PreviousAttempts != 1 || review.PreviousRejections != 1 {
		t.Errorf("history = %d attempts / %d rejections, want 1/1", review.PreviousAttempts, review.PreviousRejections)
	}
}

func TestReviewIdentityCheckRefusesTheOwnersOwnDecision(t *testing.T) {
	service, user, recorder := kycWithEvents(t)
	check, err := service.SubmitKYC(context.Background(), user.ID, manualKYCInput(user.ID))
	if err != nil {
		t.Fatalf("SubmitKYC: %v", err)
	}
	recorder.reset()

	for _, approve := range []bool{true, false} {
		_, err = service.ReviewIdentityCheck(context.Background(), check.ID, KYCReviewInput{ReviewerID: user.ID, Approve: approve, Reason: "not allowed"})
		if !errors.Is(err, ErrSelfReview) || err.Error() != "You can't review your own identity check. Ask another admin." {
			t.Fatalf("approve=%v: err = %v, want the self-review refusal", approve, err)
		}
	}
	if user.KYCStatus != db.KYCManualReviewRequired || check.ReviewedBy != nil || len(recorder.kinds()) != 0 {
		t.Fatalf("a refused review changed something: status %q, reviewer %v, events %v", user.KYCStatus, check.ReviewedBy, recorder.kinds())
	}
	if _, err := service.ReviewIdentityCheck(context.Background(), check.ID, KYCReviewInput{Approve: true}); err == nil {
		t.Fatal("a decision with no reviewer was accepted")
	}
}

func TestReviewIdentityCheckRecordsWhoDecided(t *testing.T) {
	service, user, _ := kycWithEvents(t)
	check, err := service.SubmitKYC(context.Background(), user.ID, manualKYCInput(user.ID))
	if err != nil {
		t.Fatalf("SubmitKYC: %v", err)
	}
	reviewer := uuid.New()
	before := time.Now()
	reviewed, err := service.ReviewIdentityCheck(context.Background(), check.ID, KYCReviewInput{ReviewerID: reviewer, Approve: true, LegalName: "Ada Obi"})
	if err != nil {
		t.Fatalf("review by another admin: %v", err)
	}
	if reviewed.ReviewedBy == nil || *reviewed.ReviewedBy != reviewer || reviewed.ReviewedAt == nil || reviewed.ReviewedAt.Before(before) {
		t.Fatalf("reviewer not recorded: %+v", reviewed)
	}
	if stored := service.Verifications[user.ID][0]; stored.ReviewedBy == nil || *stored.ReviewedBy != reviewer {
		t.Fatalf("reviewer not kept on the stored check: %+v", stored)
	}
}

func TestReviewIdentityCheckRequiresLegalNameToApprove(t *testing.T) {
	service, user, recorder := kycWithEvents(t)
	check, err := service.SubmitKYC(context.Background(), user.ID, manualKYCInput(user.ID))
	if err != nil {
		t.Fatalf("SubmitKYC: %v", err)
	}
	recorder.reset()
	before := user.LegalName

	for _, name := range []string{"", "   ", "\t\n"} {
		_, err := service.ReviewIdentityCheck(context.Background(), check.ID, KYCReviewInput{ReviewerID: uuid.New(), Approve: true, LegalName: name})
		if !errors.Is(err, ErrKYCLegalNameRequired) {
			t.Fatalf("legal name %q: err = %v, want ErrKYCLegalNameRequired", name, err)
		}
	}
	if user.KYCStatus == db.KYCApproved || user.LegalName != before || user.LegalNameVerifiedAt != nil || check.ReviewedBy != nil || len(recorder.kinds()) != 0 {
		t.Fatalf("a refused approval changed something: status %q, name %q, reviewer %v, events %v", user.KYCStatus, user.LegalName, check.ReviewedBy, recorder.kinds())
	}

	// Rejecting doesn't need a name.
	if _, err := service.ReviewIdentityCheck(context.Background(), check.ID, KYCReviewInput{ReviewerID: uuid.New(), Approve: false, Reason: "The photo is blurred"}); err != nil {
		t.Fatalf("reject without a legal name: %v", err)
	}
}
