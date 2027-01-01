package services

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// freshTimestamp is "now" in Smile ID's format; the webhook check refuses old ones.
func freshTimestamp() string { return time.Now().UTC().Format("2006-01-02T15:04:05.000Z") }

var docVTimestamp = freshTimestamp()

func docVSignature(timestamp string) string {
	mac := hmac.New(sha256.New, []byte("sandbox-api-key"))
	_, _ = mac.Write([]byte(timestamp + "12345" + "sid_request"))
	return base64.StdEncoding.EncodeToString(mac.Sum(nil))
}

// docVWebhook builds a Document Verification result for sessionID, the way
// Smile ID's v3 webhook sends it (partner_params echo, id_fields from the document).
func docVWebhook(product, status, reason, idFields, sessionID string) []byte {
	reasonJSON := "null"
	if reason != "" {
		reasonJSON = fmt.Sprintf("%q", reason)
	}
	return []byte(fmt.Sprintf(
		`{"status":%q,"message":"result","reason":%s,"product":%q,"partner_params":{"job_id":"smile-job","internal_reference":%q,"job_type":6},"id_fields":%s}`,
		status, reasonJSON, product, sessionID, idFields))
}

const docVPassportFields = `{"full_name":"ADEOLA OLUWASEUN FASHOLA","id_number":"A12345678","id_type":"PASSPORT","country":"NG","date_of_birth":"1992-08-22"}`

func TestDocVWebhookPassFailReview(t *testing.T) {
	cases := []struct {
		name, status, reason string
		want                 db.KYCStatus
	}{
		{"clear approves", "clear", "", db.KYCApproved},
		{"block rejects", "block", "face_verification_failed", db.KYCRejected},
		{"attention goes to staff", "attention", "document_expired", db.KYCManualReviewRequired},
		{"error goes to staff", "error", "service_unavailable", db.KYCManualReviewRequired},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			service, _, _, user, sessionID := newLegalNameFixture(t)
			body := docVWebhook("document_verification", tc.status, tc.reason, docVPassportFields, sessionID)
			if err := service.HandleSmileIDWebhook(docVTimestamp, docVSignature(docVTimestamp), body); err != nil {
				t.Fatal(err)
			}
			if user.KYCStatus != tc.want {
				t.Fatalf("status = %q, want %q", user.KYCStatus, tc.want)
			}
			if tc.want != db.KYCApproved && user.LegalName != "" {
				t.Fatalf("legal name set without approval: %q", user.LegalName)
			}
		})
	}
}

func TestDocVUnknownStatusDoesNotChangeAnything(t *testing.T) {
	service, _, _, user, sessionID := newLegalNameFixture(t)
	body := docVWebhook("document_verification", "mystery", "", docVPassportFields, sessionID)
	if err := service.HandleSmileIDWebhook(docVTimestamp, docVSignature(docVTimestamp), body); err == nil {
		t.Fatal("unknown status was accepted")
	}
	if user.KYCStatus == db.KYCApproved {
		t.Fatal("unknown status approved the user")
	}
}

func TestDocVLegalNameComesFromDocument(t *testing.T) {
	service, _, _, user, sessionID := newLegalNameFixture(t)
	body := docVWebhook("document_verification", "clear", "", docVPassportFields, sessionID)
	if err := service.HandleSmileIDWebhook(docVTimestamp, docVSignature(docVTimestamp), body); err != nil {
		t.Fatal(err)
	}
	if user.LegalName != "ADEOLA OLUWASEUN FASHOLA" || user.LegalNameVerifiedAt == nil {
		t.Fatalf("legal name not taken from the document: %+v", user)
	}
	var metadata map[string]string
	_ = json.Unmarshal(service.Verifications[user.ID][0].Metadata, &metadata)
	if metadata["dateOfBirth"] != "1992-08-22" || metadata["idType"] != "PASSPORT" || metadata["idNumberLast4"] != "5678" {
		t.Fatalf("verification metadata = %v", metadata)
	}
	if strings.Contains(string(service.Verifications[user.ID][0].Metadata), "A12345678") {
		t.Fatal("full document number was stored")
	}
}

func TestDocVWebhookSignatureHeaders(t *testing.T) {
	service, _, _, user, sessionID := newLegalNameFixture(t)
	body := docVWebhook("document_verification", "clear", "", docVPassportFields, sessionID)
	if err := service.HandleSmileIDWebhook(docVTimestamp, "forged", body); err == nil {
		t.Fatal("accepted a forged signature")
	}
	if err := service.HandleSmileIDWebhook(docVTimestamp, docVSignature("2026-01-01T00:00:00Z"), body); err == nil {
		t.Fatal("accepted a signature made for another timestamp")
	}
	if err := service.HandleSmileIDWebhook("", "", body); err == nil {
		t.Fatal("accepted an unsigned webhook")
	}
	if user.KYCStatus == db.KYCApproved {
		t.Fatal("a bad signature approved the user")
	}
	if err := service.HandleSmileIDWebhook(docVTimestamp, docVSignature(docVTimestamp), body); err != nil {
		t.Fatalf("valid signature rejected: %v", err)
	}
}

func TestOldProductsStillHandled(t *testing.T) {
	for _, product := range []string{"biometric_kyc", "doc_verification", ""} {
		service, _, _, user, sessionID := newLegalNameFixture(t)
		body := docVWebhook(product, "clear", "", docVPassportFields, sessionID)
		if err := service.HandleSmileIDWebhook(docVTimestamp, docVSignature(docVTimestamp), body); err != nil {
			t.Fatalf("product %q: %v", product, err)
		}
		if user.KYCStatus != db.KYCApproved {
			t.Fatalf("product %q: status = %q", product, user.KYCStatus)
		}
	}
	service, _, _, user, sessionID := newLegalNameFixture(t)
	body := docVWebhook("enhanced_kyc", "clear", "", docVPassportFields, sessionID)
	if err := service.HandleSmileIDWebhook(docVTimestamp, docVSignature(docVTimestamp), body); err == nil || user.KYCStatus == db.KYCApproved {
		t.Fatal("an unrelated product was accepted")
	}
}

func TestDocVLinkRequestBody(t *testing.T) {
	t.Setenv("SMILE_ID_SANDBOX_OUTCOME", "")
	var fields map[string]string
	provider := newTokenServer(t, &fields)
	client := NewSmileIDClient("12345", "sandbox-api-key", SmileIDClientConfig{
		Environment: "production", APIBaseURL: provider.URL, HTTPClient: provider.Client(),
	})
	userID, sessionID := uuid.New(), uuid.New()
	if _, err := client.CreateWebToken(context.Background(), userID, sessionID, "https://api.example/api/kyc/smile/webhook", "clear"); err != nil {
		t.Fatal(err)
	}
	if fields["product"] != "document_verification" || fields["user_id"] != userID.String() {
		t.Fatalf("token fields = %v", fields)
	}
	if !strings.Contains(fields["partner_params"], sessionID.String()) || !strings.Contains(fields["payload"], "callback_url") {
		t.Fatalf("token fields = %v", fields)
	}
	// Production: real people only, whatever the caller asks for.
	for _, never := range []string{"given_names", "last_name", "email", "Clearwater"} {
		if strings.Contains(fields["payload"], never) {
			t.Fatalf("production token binds %q: %v", never, fields)
		}
	}
}

func TestSandboxTokenBindsATestIdentity(t *testing.T) {
	t.Setenv("SMILE_ID_SANDBOX_OUTCOME", "")
	var fields map[string]string
	provider := newTokenServer(t, &fields)
	client := NewSmileIDClient("12345", "sandbox-api-key", SmileIDClientConfig{
		Environment: "sandbox", APIBaseURL: provider.URL, HTTPClient: provider.Client(),
	})
	for chosen, want := range map[string][3]string{
		"":              {"Amina Fatou", "Clearwater", "amina.clearwater@example.com"},
		"face_mismatch": {"Obinna Chukwu", "Twinley", "obinna.twinley@example.com"},
	} {
		if _, err := client.CreateWebToken(context.Background(), uuid.New(), uuid.New(), "https://api.example/api/kyc/smile/webhook", chosen); err != nil {
			t.Fatal(err)
		}
		var payload map[string]string
		if err := json.Unmarshal([]byte(fields["payload"]), &payload); err != nil {
			t.Fatal(err)
		}
		if got := [3]string{payload["given_names"], payload["last_name"], payload["email"]}; got != want {
			t.Errorf("outcome %q sends %v, want %v", chosen, got, want)
		}
		if payload["callback_url"] == "" {
			t.Error("callback_url missing")
		}
	}
}

func TestSandboxChecksOnlyOnStagingOrLocal(t *testing.T) {
	var fields map[string]string
	provider := newTokenServer(t, &fields)
	start := func(environment, site string) error {
		_, auth, _, user, _ := newLegalNameFixture(t)
		svc := NewKYCService(auth, NewSmileIDClient("12345", "sandbox-api-key", SmileIDClientConfig{
			Environment: environment, APIBaseURL: provider.URL, HTTPClient: provider.Client(),
		}))
		_, err := svc.StartSmileIDSession(context.Background(), user.ID, "https://api.example/api/kyc/smile/webhook", site, "clear")
		return err
	}
	for _, site := range []string{"https://www.scrowpoint.com", "https://scrowpoint.com/", "https://WWW.Scrowpoint.com.",
		"", "www.scrowpoint.com", "scrowpoint.com:443", "\"https://www.scrowpoint.com\"", "https://staging.scrowpoint.com.evil.example"} {
		if err := start("sandbox", site); !errors.Is(err, ErrSandboxNotAllowed) {
			t.Errorf("sandbox check on %s: err = %v, want refused", site, err)
		}
	}
	if err := start("production", "https://www.scrowpoint.com"); err != nil {
		t.Errorf("production check on the live site: %v", err)
	}
	for _, site := range []string{"https://staging.scrowpoint.com", "http://localhost:3000"} {
		if err := start("sandbox", site); err != nil {
			t.Errorf("sandbox check on %s: %v", site, err)
		}
	}
}

func newTokenServer(t *testing.T, out *map[string]string) *httptest.Server {
	t.Helper()
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseMultipartForm(1 << 20)
		*out = map[string]string{}
		for _, name := range []string{"product", "user_id", "partner_params", "payload"} {
			(*out)[name] = r.FormValue(name)
		}
		_, _ = w.Write([]byte(`{"token":"t"}`))
	}))
	t.Cleanup(server.Close)
	return server
}

func TestDocVClearWithoutNameGoesToStaff(t *testing.T) {
	for name, fields := range map[string]string{"no id_fields": `null`, "empty id_fields": `{"id_type":"PASSPORT"}`} {
		service, _, _, user, sessionID := newLegalNameFixture(t)
		body := docVWebhook("document_verification", "clear", "", fields, sessionID)
		if err := service.HandleSmileIDWebhook(docVTimestamp, docVSignature(docVTimestamp), body); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if user.KYCStatus != db.KYCManualReviewRequired || user.LegalName != "" {
			t.Fatalf("%s: status %q legal name %q", name, user.KYCStatus, user.LegalName)
		}
	}
}

func TestWebhookTimestampWindow(t *testing.T) {
	service, _, _, user, sessionID := newLegalNameFixture(t)
	body := docVWebhook("document_verification", "clear", "", docVPassportFields, sessionID)
	at := func(d time.Duration) string { return time.Now().Add(d).UTC().Format("2006-01-02T15:04:05.000Z") }

	for name, ts := range map[string]string{
		"old":        at(-6 * time.Minute),
		"future":     at(2 * time.Minute),
		"unparsable": "not-a-time",
	} {
		if err := service.HandleSmileIDWebhook(ts, docVSignature(ts), body); err == nil {
			t.Fatalf("%s timestamp was accepted", name)
		}
	}
	if user.KYCStatus == db.KYCApproved {
		t.Fatal("a stale or future callback approved the user")
	}
	// Inside the window (4 minutes old, 30 seconds ahead) is fine.
	for _, d := range []time.Duration{-4 * time.Minute, 30 * time.Second} {
		fresh, _, _, u, sid := newLegalNameFixture(t)
		ts := at(d)
		if err := fresh.HandleSmileIDWebhook(ts, docVSignature(ts), docVWebhook("document_verification", "clear", "", docVPassportFields, sid)); err != nil || u.KYCStatus != db.KYCApproved {
			t.Fatalf("timestamp %v ago rejected: %v", d, err)
		}
	}
}

func TestReplayAfterStaffDecisionNeverOverwrites(t *testing.T) {
	service, _, _, user, sessionID := newLegalNameFixture(t)
	// Staff rejected this check; a replayed "clear" must not undo that.
	service.Verifications[user.ID][0].Status = db.KYCRejected
	user.KYCStatus = db.KYCRejected
	body := docVWebhook("document_verification", "clear", "", docVPassportFields, sessionID)
	err := service.HandleSmileIDWebhook(docVTimestamp, docVSignature(docVTimestamp), body)
	if !errors.Is(err, ErrSmileIDResultIgnored) {
		t.Fatalf("err = %v, want ErrSmileIDResultIgnored", err)
	}
	if user.KYCStatus != db.KYCRejected || service.Verifications[user.ID][0].Status != db.KYCRejected || user.LegalName != "" {
		t.Fatalf("staff decision was overwritten: user %q, record %q", user.KYCStatus, service.Verifications[user.ID][0].Status)
	}
	if !strings.Contains(string(service.Verifications[user.ID][0].Metadata), `"ignoredResult":"approved"`) {
		t.Fatalf("late result not noted for staff: %s", service.Verifications[user.ID][0].Metadata)
	}

	// The same holds after a normal approval followed by a replayed "block".
	service2, _, _, user2, sid2 := newLegalNameFixture(t)
	if err := service2.HandleSmileIDWebhook(docVTimestamp, docVSignature(docVTimestamp), docVWebhook("document_verification", "clear", "", docVPassportFields, sid2)); err != nil {
		t.Fatal(err)
	}
	err = service2.HandleSmileIDWebhook(docVTimestamp, docVSignature(docVTimestamp), docVWebhook("document_verification", "block", "spoof_detected", `null`, sid2))
	if !errors.Is(err, ErrSmileIDResultIgnored) || user2.KYCStatus != db.KYCApproved {
		t.Fatalf("final result overwritten: err %v, status %q", err, user2.KYCStatus)
	}
}

func TestSameNameAndDOBOnSecondAccountGoesToStaff(t *testing.T) {
	first, auth, _, firstUser, firstSession := newLegalNameFixture(t)
	if err := first.HandleSmileIDWebhook(docVTimestamp, docVSignature(docVTimestamp), docVWebhook("document_verification", "clear", "", docVPassportFields, firstSession)); err != nil {
		t.Fatal(err)
	}
	if firstUser.KYCStatus != db.KYCApproved {
		t.Fatalf("first account status = %q", firstUser.KYCStatus)
	}
	if strings.Contains(string(first.Verifications[firstUser.ID][0].Metadata), `"nameDobHash":""`) ||
		!strings.Contains(string(first.Verifications[firstUser.ID][0].Metadata), `"nameDobHash"`) {
		t.Fatalf("name+DOB hash not stored: %s", first.Verifications[firstUser.ID][0].Metadata)
	}

	// Second account: a driver's licence, a different number, the name in another
	// order and case, the same date of birth.
	second, err := auth.SignUp(context.Background(), SignUpInput{Email: uuid.NewString() + "@example.com", Password: "test-pass-123", Name: "Other"})
	if err != nil {
		t.Fatal(err)
	}
	sid := uuid.NewString()
	first.Verifications[second.ID] = []*db.UserVerification{{ID: uuid.New(), UserID: second.ID, ProviderRef: sid, Status: db.KYCPending, Metadata: []byte(`{"provider":"SmileID"}`)}}
	first.activeJobMap[sid] = second.ID
	fields := `{"full_name":"Fashola  adeola Oluwaseun","id_number":"DL99887766","id_type":"DRIVERS_LICENSE","date_of_birth":"1992-08-22"}`
	if err := first.HandleSmileIDWebhook(docVTimestamp, docVSignature(docVTimestamp), docVWebhook("document_verification", "clear", "", fields, sid)); err != nil {
		t.Fatal(err)
	}
	if second.KYCStatus != db.KYCManualReviewRequired || second.LegalName != "" {
		t.Fatalf("duplicate identity: status %q, legal name %q (want staff review, no name)", second.KYCStatus, second.LegalName)
	}

	// A different date of birth is a different person.
	third, _ := auth.SignUp(context.Background(), SignUpInput{Email: uuid.NewString() + "@example.com", Password: "test-pass-123", Name: "Third"})
	tid := uuid.NewString()
	first.Verifications[third.ID] = []*db.UserVerification{{ID: uuid.New(), UserID: third.ID, ProviderRef: tid, Status: db.KYCPending, Metadata: []byte(`{"provider":"SmileID"}`)}}
	first.activeJobMap[tid] = third.ID
	other := `{"full_name":"ADEOLA OLUWASEUN FASHOLA","id_number":"X1","id_type":"PASSPORT","date_of_birth":"1990-01-01"}`
	if err := first.HandleSmileIDWebhook(docVTimestamp, docVSignature(docVTimestamp), docVWebhook("document_verification", "clear", "", other, tid)); err != nil {
		t.Fatal(err)
	}
	if third.KYCStatus != db.KYCApproved {
		t.Fatalf("different DOB flagged: %q", third.KYCStatus)
	}
}

func TestReconcileSendsPassedDocVToStaff(t *testing.T) {
	ctx := context.Background()
	auth := NewAuthService()
	user, _ := auth.SignUp(ctx, SignUpInput{Email: "docvreconcile@example.com", Password: "test-pass-123", Name: "Doc V"})
	provider := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/v3/token":
			_, _ = w.Write([]byte(`{"token":"t"}`))
		case strings.HasPrefix(r.URL.Path, "/v3/status/"):
			_, _ = w.Write([]byte(`{"status":"clear","message":"ok"}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer provider.Close()
	service := NewKYCService(auth, NewSmileIDClient("12345", "key", SmileIDClientConfig{
		Environment: "sandbox", APIBaseURL: provider.URL, HTTPClient: provider.Client(),
	}))
	submitted := time.Now().Add(-5 * time.Minute).UTC().Format(time.RFC3339)
	sessionID := uuid.NewString()
	service.Verifications[user.ID] = []*db.UserVerification{{
		ID: uuid.New(), UserID: user.ID, ProviderRef: sessionID, Status: db.KYCPending,
		Metadata: []byte(fmt.Sprintf(`{"product":"document_verification","captureSubmittedAt":%q,"smileJobId":"job_1"}`, submitted)),
	}}
	service.activeJobMap[sessionID] = user.ID
	if n := service.ReconcilePendingSmileIDJobs(ctx); n != 1 {
		t.Fatalf("updated %d, want 1", n)
	}
	if user.KYCStatus != db.KYCManualReviewRequired || user.LegalName != "" {
		t.Fatalf("status %q legal name %q, want staff review with no legal name", user.KYCStatus, user.LegalName)
	}
}

// Approvals made before the fingerprint existed (or by staff) still count.
func TestDuplicateCheckUsesNameAndDOBOnOlderApprovals(t *testing.T) {
	service, auth, _, user, sessionID := newLegalNameFixture(t)
	old, _ := auth.SignUp(context.Background(), SignUpInput{Email: uuid.NewString() + "@example.com", Password: "test-pass-123", Name: "Old"})
	service.Verifications[old.ID] = []*db.UserVerification{{
		ID: uuid.New(), UserID: old.ID, ProviderRef: uuid.NewString(), Status: db.KYCApproved,
		Metadata: []byte(`{"verifiedName":"Adeola Oluwaseun Fashola","dateOfBirth":"1992-08-22"}`),
	}}
	body := docVWebhook("document_verification", "clear", "", docVPassportFields, sessionID)
	if err := service.HandleSmileIDWebhook(docVTimestamp, docVSignature(docVTimestamp), body); err != nil {
		t.Fatal(err)
	}
	if user.KYCStatus != db.KYCManualReviewRequired {
		t.Fatalf("status = %q, want staff review", user.KYCStatus)
	}
}
