package handlers

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"
	"time"

	"core-backend/internal/services"
)

func signResend(secret []byte, id string, at time.Time, body string) (string, string) {
	ts := strconv.FormatInt(at.Unix(), 10)
	mac := hmac.New(sha256.New, secret)
	mac.Write([]byte(id + "." + ts + "." + body))
	return ts, "v1," + base64.StdEncoding.EncodeToString(mac.Sum(nil))
}

func TestResendWebhookRecordsBouncesAndComplaints(t *testing.T) {
	secret := []byte("resend-test-signing-secret")
	emailLog := services.NewEmailLog()
	h := NewEmailWebhookHandlerWithSecret(emailLog, "whsec_"+base64.StdEncoding.EncodeToString(secret))
	now := time.Now()

	send := func(id string, at time.Time, body, signature string) int {
		ts, sig := signResend(secret, id, at, body)
		if signature != "" {
			sig = signature
		}
		req := httptest.NewRequest(http.MethodPost, "/api/email/webhooks/resend", strings.NewReader(body))
		req.Header.Set("svix-id", id)
		req.Header.Set("svix-timestamp", ts)
		req.Header.Set("svix-signature", "v1,bm90LWl0 "+sig)
		rec := httptest.NewRecorder()
		h.Handle(rec, req)
		return rec.Code
	}

	bounce := `{"type":"email.bounced","created_at":"2026-12-09T10:00:00.000Z","data":{"to":["Bad@Example.com"],
		"tags":{"category":"orders","template":"order_shipped"},"bounce":{"type":"Permanent","subType":"General","message":"No such user"}}}`
	if code := send("msg_1", now, bounce, ""); code != http.StatusOK {
		t.Fatalf("bounce = %d", code)
	}
	if blocked, _ := emailLog.Blocked(services.EmailMessage{To: "bad@example.com", Category: services.EmailSecurity}); !blocked {
		t.Fatal("a hard bounce didn't block the address")
	}
	stats := emailLog.Stats(30)
	if stats.ByTemplate["order_shipped"][services.EmailResultBounced] != 1 {
		t.Fatalf("bounce not matched to its template: %+v", stats.ByTemplate)
	}

	// Tags as a list, a complaint.
	complaint := `{"type":"email.complained","data":{"to":["spam@example.com"],"tags":[{"name":"category","value":"onboarding"}]}}`
	if code := send("msg_2", now, complaint, ""); code != http.StatusOK {
		t.Fatalf("complaint = %d", code)
	}
	if blocked, _ := emailLog.Blocked(services.EmailMessage{To: "spam@example.com", Category: services.EmailOnboarding}); !blocked {
		t.Fatal("a complaint didn't block onboarding emails")
	}

	// A retry of the same webhook is counted once.
	if code := send("msg_1", now, bounce, ""); code != http.StatusOK {
		t.Fatalf("retry = %d", code)
	}
	if got := emailLog.Stats(30).Totals[services.EmailResultBounced]; got != 1 {
		t.Fatalf("bounces after a retry = %d", got)
	}

	// Forged, stale and unsigned reports are refused.
	if code := send("msg_3", now, bounce, "v1,"+base64.StdEncoding.EncodeToString([]byte("forged"))); code != http.StatusUnauthorized {
		t.Fatalf("forged = %d", code)
	}
	if code := send("msg_4", now.Add(-10*time.Minute), bounce, ""); code != http.StatusUnauthorized {
		t.Fatalf("stale = %d", code)
	}
	req := httptest.NewRequest(http.MethodPost, "/api/email/webhooks/resend", strings.NewReader(bounce))
	rec := httptest.NewRecorder()
	h.Handle(rec, req)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("unsigned = %d", rec.Code)
	}

	// Other events are accepted and ignored.
	if code := send("msg_5", now, `{"type":"email.opened","data":{"to":["a@example.com"]}}`, ""); code != http.StatusOK {
		t.Fatalf("opened = %d", code)
	}

	// Without a secret nothing is accepted.
	off := NewEmailWebhookHandlerWithSecret(emailLog, "")
	rec = httptest.NewRecorder()
	off.Handle(rec, httptest.NewRequest(http.MethodPost, "/api/email/webhooks/resend", strings.NewReader(bounce)))
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("unconfigured = %d", rec.Code)
	}
}
