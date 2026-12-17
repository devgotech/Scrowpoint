package services

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

const docVTimestamp = "2026-12-17T10:00:00.000Z"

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
	var fields map[string]string
	provider := newTokenServer(t, &fields)
	client := NewSmileIDClient("12345", "sandbox-api-key", SmileIDClientConfig{
		Environment: "sandbox", APIBaseURL: provider.URL, HTTPClient: provider.Client(),
	})
	userID, sessionID := uuid.New(), uuid.New()
	if _, err := client.CreateWebToken(context.Background(), userID, sessionID, "https://api.example/api/kyc/smile/webhook"); err != nil {
		t.Fatal(err)
	}
	if fields["product"] != "document_verification" || fields["user_id"] != userID.String() {
		t.Fatalf("token fields = %v", fields)
	}
	if !strings.Contains(fields["partner_params"], sessionID.String()) || !strings.Contains(fields["payload"], "callback_url") {
		t.Fatalf("token fields = %v", fields)
	}
	if strings.Contains(fields["payload"], "given_names") {
		t.Fatalf("token binds a name: %v", fields)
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
