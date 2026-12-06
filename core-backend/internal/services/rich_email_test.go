package services

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"mime"
	"mime/multipart"
	"mime/quotedprintable"
	"net/http"
	"net/http/httptest"
	"net/mail"
	"strings"
	"testing"
)

func richTestMessage() EmailMessage {
	return EmailMessage{
		Category: EmailSecurity, Template: "email_verification", To: "ada@example.com",
		Subject: "Verify your Scrowpoint email",
		Body:    "Your code is 482913.",
		HTML:    `<p>Your code is <b>482913</b>. Ünïcödé ₦ and a long line ` + strings.Repeat("x", 200) + `</p><img src="cid:art-security@scrowpoint">`,
		Inline:  []InlineFile{{ContentID: "art-security@scrowpoint", ContentType: "image/png", Filename: "security.png", Data: bytes.Repeat([]byte{0x89, 'P', 'N', 'G'}, 100)}},
	}
}

func TestRichEmailIsAlternativeWithRelatedHTMLAndImage(t *testing.T) {
	from := &mail.Address{Name: "Scrowpoint", Address: "security@mail.scrowpoint.com"}
	raw, err := buildRichEmailMessage(from, "ada@example.com", "support@scrowpoint.com", richTestMessage())
	if err != nil {
		t.Fatal(err)
	}
	parsed, err := mail.ReadMessage(strings.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	if addr, err := mail.ParseAddress(parsed.Header.Get("Reply-To")); err != nil || addr.Address != "support@scrowpoint.com" {
		t.Fatalf("Reply-To = %q", parsed.Header.Get("Reply-To"))
	}
	mediaType, params, err := mime.ParseMediaType(parsed.Header.Get("Content-Type"))
	if err != nil || mediaType != "multipart/alternative" {
		t.Fatalf("Content-Type = %q (%v)", parsed.Header.Get("Content-Type"), err)
	}
	parts := multipart.NewReader(parsed.Body, params["boundary"])

	text, err := parts.NextPart()
	if err != nil || !strings.HasPrefix(text.Header.Get("Content-Type"), "text/plain") {
		t.Fatalf("first part: %v %v", err, text.Header)
	}
	plain, _ := io.ReadAll(quotedprintable.NewReader(text))
	if string(plain) != "Your code is 482913." {
		t.Fatalf("text = %q", plain)
	}

	related, err := parts.NextPart()
	if err != nil {
		t.Fatal(err)
	}
	mediaType, params, _ = mime.ParseMediaType(related.Header.Get("Content-Type"))
	if mediaType != "multipart/related" {
		t.Fatalf("second part = %q", mediaType)
	}
	inner := multipart.NewReader(related, params["boundary"])
	html, err := inner.NextPart()
	if err != nil || !strings.HasPrefix(html.Header.Get("Content-Type"), "text/html") {
		t.Fatalf("html part: %v", err)
	}
	decoded, _ := io.ReadAll(quotedprintable.NewReader(html))
	if string(decoded) != richTestMessage().HTML {
		t.Fatalf("html round trip failed: %q", decoded)
	}
	image, err := inner.NextPart()
	if err != nil {
		t.Fatal(err)
	}
	if image.Header.Get("Content-ID") != "<art-security@scrowpoint>" || image.Header.Get("Content-Transfer-Encoding") != "base64" {
		t.Fatalf("image headers = %v", image.Header)
	}
	encoded, _ := io.ReadAll(image)
	for _, line := range strings.Split(strings.TrimSpace(string(encoded)), "\r\n") {
		if len(line) > 76 {
			t.Fatalf("base64 line of %d characters", len(line))
		}
	}
	data, err := base64.StdEncoding.DecodeString(strings.ReplaceAll(string(encoded), "\r\n", ""))
	if err != nil || !bytes.Equal(data, richTestMessage().Inline[0].Data) {
		t.Fatalf("image round trip failed: %v", err)
	}
	if _, err := inner.NextPart(); err != io.EOF {
		t.Fatalf("expected the related part to end, got %v", err)
	}
	for _, line := range strings.Split(raw, "\r\n") {
		if len(line) > 998 {
			t.Fatalf("line of %d characters breaks SMTP", len(line))
		}
	}
}

func TestRichEmailRejectsHeaderInjection(t *testing.T) {
	from := &mail.Address{Address: "security@mail.scrowpoint.com"}
	msg := richTestMessage()
	msg.Subject = "Hi\r\nBcc: victim@example.com"
	if _, err := buildRichEmailMessage(from, "a@example.com", "", msg); err == nil {
		t.Fatal("subject with a line break was accepted")
	}
	msg = richTestMessage()
	msg.Inline[0].ContentID = "x>\r\nX-Evil: 1"
	if _, err := buildRichEmailMessage(from, "a@example.com", "", msg); err == nil {
		t.Fatal("content ID with a line break was accepted")
	}
}

func TestResendSendsHTMLAndInlineImages(t *testing.T) {
	var got resendEmailRequest
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(&got)
		_, _ = w.Write([]byte(`{"id":"email_1"}`))
	}))
	defer server.Close()
	previous := resendAPIURL
	resendAPIURL = server.URL
	defer func() { resendAPIURL = previous }()

	sender := &SMTPEmailSender{host: "smtp.resend.com", port: "587", username: "resend", password: "re_test_key",
		from: "hello@mail.scrowpoint.com", identities: loadEmailIdentities("hello@mail.scrowpoint.com")}
	msg := richTestMessage()
	if err := sender.SendMessage(context.Background(), msg); err != nil {
		t.Fatal(err)
	}
	if got.HTML != msg.HTML || got.Text != msg.Body || len(got.Attachments) != 1 {
		t.Fatalf("request = %+v", got)
	}
	a := got.Attachments[0]
	data, _ := base64.StdEncoding.DecodeString(a.Content)
	if a.ContentID != "art-security@scrowpoint" || a.Filename != "security.png" || a.ContentType != "image/png" || !bytes.Equal(data, msg.Inline[0].Data) {
		t.Fatalf("attachment = %+v", a)
	}
}
