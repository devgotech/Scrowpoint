package services

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// v3Webhook builds a signed v3 Biometric KYC result for sessionID.
func v3Webhook(t *testing.T, sessionID, status, idFields string) (string, string, []byte) {
	t.Helper()
	timestamp := "2026-11-30T10:00:00.000Z"
	mac := hmac.New(sha256.New, []byte("sandbox-api-key"))
	_, _ = mac.Write([]byte(timestamp + "12345" + "sid_request"))
	body := fmt.Sprintf(`{"status":%q,"message":"Verification successful","reason":null,"product":"biometric_kyc",`+
		`"id_type":"NIN_V2","partner_params":{"job_id":%q,"internal_reference":%q},"id_fields":%s}`,
		status, sessionID, sessionID, idFields)
	return timestamp, base64.StdEncoding.EncodeToString(mac.Sum(nil)), []byte(body)
}

func newLegalNameFixture(t *testing.T) (*KYCService, *AuthService, *UserService, *db.User, string) {
	t.Helper()
	auth := NewAuthService()
	user, err := auth.SignUp(context.Background(), SignUpInput{Email: uuid.NewString() + "@example.com", Password: "test-pass-123", Name: "Seun F"})
	if err != nil {
		t.Fatal(err)
	}
	service := NewKYCService(auth, NewSmileIDClient("12345", "sandbox-api-key", SmileIDClientConfig{Environment: "sandbox"}))
	sessionID := uuid.NewString()
	service.Verifications[user.ID] = []*db.UserVerification{{
		ID: uuid.New(), UserID: user.ID, ProviderRef: sessionID, Status: db.KYCPending,
		Metadata: []byte(`{"provider":"SmileID"}`),
	}}
	service.activeJobMap[sessionID] = user.ID
	return service, auth, NewUserService(auth), user, sessionID
}

func TestVerifiedIdentityBecomesLegalName(t *testing.T) {
	service, _, _, user, sessionID := newLegalNameFixture(t)
	ts, sig, body := v3Webhook(t, sessionID, "clear",
		`{"first_name":"ADEOLA","other_names":"OLUWASEUN","last_name":"FASHOLA","full_name":"ADEOLA OLUWASEUN FASHOLA","id_number":"12345678901","date_of_birth":"1992-08-22"}`)
	if err := service.HandleSmileIDWebhook(ts, sig, body); err != nil {
		t.Fatal(err)
	}
	if user.KYCStatus != db.KYCApproved || user.LegalName != "ADEOLA OLUWASEUN FASHOLA" || user.LegalNameVerifiedAt == nil {
		t.Fatalf("legal name not recorded: %+v", user)
	}
	if user.Name != "Adeola Oluwaseun Fashola" {
		t.Fatalf("display name = %q", user.Name)
	}
	var metadata map[string]string
	_ = json.Unmarshal(service.Verifications[user.ID][0].Metadata, &metadata)
	if metadata["idNumberLast4"] != "8901" || metadata["dateOfBirth"] != "1992-08-22" || metadata["idType"] != "NIN_V2" {
		t.Fatalf("verification metadata = %v", metadata)
	}
	if raw := string(service.Verifications[user.ID][0].Metadata); strings.Contains(raw, "12345678901") {
		t.Fatal("full ID number was stored")
	}
}

func TestRejectedResultDoesNotSetLegalName(t *testing.T) {
	service, _, _, user, sessionID := newLegalNameFixture(t)
	ts, sig, body := v3Webhook(t, sessionID, "block", `null`)
	if err := service.HandleSmileIDWebhook(ts, sig, body); err != nil {
		t.Fatal(err)
	}
	if user.LegalName != "" || user.Name != "Seun F" {
		t.Fatalf("rejected result changed the name: %+v", user)
	}
}

func TestLegalNameLockAndReverification(t *testing.T) {
	ctx := context.Background()
	service, _, users, user, _ := newLegalNameFixture(t)

	// Unverified: name can be fixed.
	if _, err := users.UpdateProfile(ctx, user.ID, UpdateProfileInput{Name: "Seun Fashola"}); err != nil {
		t.Fatalf("unverified rename: %v", err)
	}

	// In review or verified: locked, but other fields still save.
	for _, status := range []db.KYCStatus{db.KYCManualReviewRequired, db.KYCApproved} {
		user.KYCStatus = status
		if _, err := users.UpdateProfile(ctx, user.ID, UpdateProfileInput{Name: "Someone Else"}); err != ErrLegalNameLocked {
			t.Fatalf("%s rename = %v, want ErrLegalNameLocked", status, err)
		}
		if _, err := users.UpdateProfile(ctx, user.ID, UpdateProfileInput{Name: user.Name, StoreName: "Seun Gadgets", Location: "Yaba"}); err != nil {
			t.Fatalf("%s store/location update: %v", status, err)
		}
	}
	if user.StoreName != "Seun Gadgets" || user.Location != "Yaba" || user.Name != "Seun Fashola" {
		t.Fatalf("profile = %+v", user)
	}

	// Re-verification needs a reason, then unlocks the name and is recorded.
	admin := uuid.New()
	if _, err := service.RequestReverification(ctx, admin, user.ID, ""); err != ErrReverificationReasonRequired {
		t.Fatalf("no reason = %v", err)
	}
	record, err := service.RequestReverification(ctx, admin, user.ID, "Legal name changed after marriage")
	if err != nil {
		t.Fatal(err)
	}
	if user.KYCStatus != db.KYCPending {
		t.Fatalf("status after re-verification request = %q", user.KYCStatus)
	}
	if !strings.Contains(string(record.Metadata), "Legal name changed after marriage") || !strings.Contains(string(record.Metadata), admin.String()) {
		t.Fatalf("audit record = %s", record.Metadata)
	}
	if _, err := users.UpdateProfile(ctx, user.ID, UpdateProfileInput{Name: "Seun Adeyemi"}); err != nil {
		t.Fatalf("rename after re-verification request: %v", err)
	}
	if status, _ := service.GetStatus(ctx, user.ID); status.Stage != KYCStageNotStarted {
		t.Fatalf("stage after re-verification request = %q, want not_started", status.Stage)
	}
}

func TestDisplayName(t *testing.T) {
	for in, want := range map[string]string{
		"ADEOLA FASHOLA":   "Adeola Fashola",
		"NGOZI OKAFOR-EZE": "Ngozi Okafor-Eze",
		"Amina Clearwater": "Amina Clearwater",
		"  CHIDI   OBI ":   "Chidi Obi",
	} {
		if got := displayName(in); got != want {
			t.Errorf("displayName(%q) = %q, want %q", in, got, want)
		}
	}
}
