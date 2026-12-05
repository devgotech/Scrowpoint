package services

import (
	"net/mail"
	"strings"
	"testing"
)

func TestCleanRecipientRejectsAnythingButABareAddress(t *testing.T) {
	ok := []string{"ada@example.com", "ada.obi+escrow@sub.example.ng"}
	for _, r := range ok {
		if got, err := cleanRecipient(r); err != nil || got != r {
			t.Errorf("cleanRecipient(%q) = %q, %v", r, got, err)
		}
	}
	bad := []string{
		"",
		"Ada <ada@example.com>",
		"<ada@example.com>",
		"\"Ada\" ada@example.com",
		"ada@example.com\r\nBcc: victim@example.com",
		"ada@example.com\nSubject: hi",
		" ada@example.com",
		"ada@example.com, eve@example.com",
		"ada@example.com;eve@example.com",
		"not-an-address",
		strings.Repeat("a", 250) + "@example.com",
	}
	for _, r := range bad {
		if _, err := cleanRecipient(r); err == nil {
			t.Errorf("cleanRecipient(%q) accepted", r)
		}
	}
}

func TestBuildEmailMessageKeepsHeadersFixed(t *testing.T) {
	from := &mail.Address{Name: "Scrowpoint", Address: "no-reply@scrowpoint.com"}

	if _, err := buildEmailMessage(from, "ada@example.com", "", "Hi\r\nBcc: eve@example.com", "body"); err == nil {
		t.Fatal("subject with CRLF accepted")
	}
	if _, err := buildEmailMessage(from, "ada@example.com", "", "Hi\x00", "body"); err == nil {
		t.Fatal("subject with a control character accepted")
	}

	msg, err := buildEmailMessage(from, "ada@example.com", "", "Your code ✓", "Line one\nLine two\r\nBcc: not-a-header")
	if err != nil {
		t.Fatal(err)
	}
	head, body, found := strings.Cut(msg, "\r\n\r\n")
	if !found {
		t.Fatalf("no header/body separator in %q", msg)
	}
	headers := strings.Split(head, "\r\n")
	if len(headers) != 6 || headers[1] != "To: <ada@example.com>" || !strings.HasPrefix(headers[2], "Subject: =?utf-8?q?") {
		t.Fatalf("headers = %q", headers)
	}
	if body != "Line one\r\nLine two\r\nBcc: not-a-header" {
		t.Fatalf("body = %q", body)
	}

	plain, _ := buildEmailMessage(from, "ada@example.com", "", "Verify your email", "x")
	if !strings.Contains(plain, "\r\nSubject: Verify your email\r\n") {
		t.Fatalf("ASCII subject should stay readable: %q", plain)
	}
}
