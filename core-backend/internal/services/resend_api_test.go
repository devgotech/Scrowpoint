package services

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestResendHostSendsThroughTheHTTPSAPI(t *testing.T) {
	var got resendEmailRequest
	var auth string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		auth = r.Header.Get("Authorization")
		_ = json.NewDecoder(r.Body).Decode(&got)
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"id":"email_123"}`))
	}))
	defer server.Close()
	previous := resendAPIURL
	resendAPIURL = server.URL
	defer func() { resendAPIURL = previous }()

	t.Setenv("SMTP_FROM_SUPPORT", "Scrowpoint Support <support@mail.scrowpoint.com>")
	t.Setenv("SMTP_REPLY_TO_SUPPORT", "support@scrowpoint.com")
	sender := &SMTPEmailSender{host: "smtp.resend.com", port: "587", username: "resend", password: "re_test_key",
		from: "hello@mail.scrowpoint.com", identities: loadEmailIdentities("hello@mail.scrowpoint.com")}

	err := sender.SendMessage(context.Background(), EmailMessage{
		Category: EmailSupport, To: "Buyer@Example.com", Subject: "Reply from Scrowpoint Support", Body: "Hi Bola,\r\n\r\nSorted.",
	})
	if err != nil {
		t.Fatalf("SendMessage: %v", err)
	}
	if auth != "Bearer re_test_key" {
		t.Fatalf("Authorization = %q", auth)
	}
	if !strings.Contains(got.From, "support@mail.scrowpoint.com") || got.ReplyTo != "support@scrowpoint.com" ||
		len(got.To) != 1 || got.To[0] != "Buyer@Example.com" || got.Text != "Hi Bola,\n\nSorted." {
		t.Fatalf("request = %+v", got)
	}
}

func TestResendAPIRejectionIsReported(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusForbidden)
		_, _ = w.Write([]byte(`{"name":"validation_error","message":"The example.com domain is not verified."}`))
	}))
	defer server.Close()
	previous := resendAPIURL
	resendAPIURL = server.URL
	defer func() { resendAPIURL = previous }()

	sender := &SMTPEmailSender{host: "SMTP.RESEND.COM", port: "465", username: "resend", password: "k",
		from: "hello@example.com", identities: loadEmailIdentities("hello@example.com")}
	err := sender.SendMessage(context.Background(), EmailMessage{Category: EmailSecurity, To: "a@b.co", Subject: "Code", Body: "1"})
	if err == nil || !strings.Contains(err.Error(), "403") || !strings.Contains(err.Error(), "not verified") {
		t.Fatalf("err = %v", err)
	}
}
