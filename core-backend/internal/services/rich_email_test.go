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

func attachmentTestFiles() []Attachment {
	return []Attachment{
		{Filename: "statement.pdf", ContentType: "application/pdf", Data: append([]byte("%PDF-1.3\n"), bytes.Repeat([]byte{0, 1, 2, 0xff}, 200)...)},
		{Filename: "statement.csv", ContentType: "text/csv", Data: []byte("\xEF\xBB\xBFDate,Amount (NGN)\r\n2026-12-01,248500\r\n")},
	}
}

// readMixed parses a multipart/mixed email and returns its parts' headers
// and decoded bodies (attachments base64-decoded).
func readMixed(t *testing.T, raw string) ([]map[string]string, [][]byte) {
	t.Helper()
	parsed, err := mail.ReadMessage(strings.NewReader(raw))
	if err != nil {
		t.Fatal(err)
	}
	mediaType, params, err := mime.ParseMediaType(parsed.Header.Get("Content-Type"))
	if err != nil || mediaType != "multipart/mixed" {
		t.Fatalf("Content-Type = %q (%v)", parsed.Header.Get("Content-Type"), err)
	}
	reader := multipart.NewReader(parsed.Body, params["boundary"])
	var headers []map[string]string
	var bodies [][]byte
	for {
		part, err := reader.NextPart()
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
		h := map[string]string{
			"type":        part.Header.Get("Content-Type"),
			"disposition": part.Header.Get("Content-Disposition"),
			"encoding":    part.Header.Get("Content-Transfer-Encoding"),
		}
		data, _ := io.ReadAll(part)
		if h["encoding"] == "base64" {
			data, err = base64.StdEncoding.DecodeString(strings.ReplaceAll(string(data), "\r\n", ""))
			if err != nil {
				t.Fatal(err)
			}
		}
		headers = append(headers, h)
		bodies = append(bodies, data)
	}
	return headers, bodies
}

func TestRichEmailWithAttachmentsIsMixed(t *testing.T) {
	from := &mail.Address{Name: "Scrowpoint", Address: "payments@mail.scrowpoint.com"}
	msg := richTestMessage()
	msg.Attachments = attachmentTestFiles()
	raw, err := buildRichEmailMessage(from, "ada@example.com", "", msg)
	if err != nil {
		t.Fatal(err)
	}
	headers, bodies := readMixed(t, raw)
	if len(headers) != 3 {
		t.Fatalf("parts = %d, want text+html then two files", len(headers))
	}
	if !strings.HasPrefix(headers[0]["type"], "multipart/alternative") {
		t.Fatalf("first part = %q", headers[0]["type"])
	}
	for i, file := range msg.Attachments {
		h := headers[i+1]
		if !strings.HasPrefix(h["type"], file.ContentType) || h["disposition"] != `attachment; filename="`+file.Filename+`"` {
			t.Fatalf("attachment %d headers = %v", i, h)
		}
		if !bytes.Equal(bodies[i+1], file.Data) {
			t.Fatalf("attachment %d round trip failed", i)
		}
	}
	for _, line := range strings.Split(raw, "\r\n") {
		if len(line) > 998 {
			t.Fatalf("line of %d characters breaks SMTP", len(line))
		}
	}
}

func TestPlainEmailWithAttachmentsIsMixed(t *testing.T) {
	from := &mail.Address{Address: "payments@mail.scrowpoint.com"}
	msg := EmailMessage{Category: EmailPayments, To: "a@example.com", Subject: "Statement", Body: "Attached.", Attachments: attachmentTestFiles()}
	raw, err := buildRichEmailMessage(from, "a@example.com", "", msg)
	if err != nil {
		t.Fatal(err)
	}
	headers, bodies := readMixed(t, raw)
	if len(headers) != 3 || !strings.HasPrefix(headers[0]["type"], "text/plain") {
		t.Fatalf("parts = %v", headers)
	}
	if text, _ := io.ReadAll(quotedprintable.NewReader(bytes.NewReader(bodies[0]))); string(text) != "Attached." {
		t.Fatalf("text = %q", text)
	}
	msg.Attachments[0].Filename = "x.pdf\"\r\nX-Evil: 1"
	if _, err := buildRichEmailMessage(from, "a@example.com", "", msg); err == nil {
		t.Fatal("attachment name with a line break was accepted")
	}
}

func TestResendSendsAttachmentsWithoutContentID(t *testing.T) {
	var got resendEmailRequest
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(&got)
		_, _ = w.Write([]byte(`{"id":"email_2"}`))
	}))
	defer server.Close()
	previous := resendAPIURL
	resendAPIURL = server.URL
	defer func() { resendAPIURL = previous }()

	sender := &SMTPEmailSender{host: "smtp.resend.com", port: "587", username: "resend", password: "re_test_key",
		from: "hello@mail.scrowpoint.com", identities: loadEmailIdentities("hello@mail.scrowpoint.com")}
	msg := richTestMessage()
	msg.Attachments = attachmentTestFiles()
	if err := sender.SendMessage(context.Background(), msg); err != nil {
		t.Fatal(err)
	}
	if len(got.Attachments) != 3 || got.Attachments[0].ContentID == "" {
		t.Fatalf("attachments = %+v", got.Attachments)
	}
	for i, file := range msg.Attachments {
		a := got.Attachments[i+1]
		data, _ := base64.StdEncoding.DecodeString(a.Content)
		if a.ContentID != "" || a.Filename != file.Filename || a.ContentType != file.ContentType || !bytes.Equal(data, file.Data) {
			t.Fatalf("attachment %d = %+v", i, a)
		}
	}
}
