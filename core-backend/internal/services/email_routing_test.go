package services

import (
	"encoding/json"
	"errors"
	"net/mail"
	"strings"
	"testing"
	"time"
)

func TestEmailCategoryIdentitiesFallBackToDefaultFrom(t *testing.T) {
	t.Setenv("SMTP_FROM_SECURITY", "Scrowpoint Security <security@mail.scrowpoint.com>")
	t.Setenv("SMTP_REPLY_TO_SECURITY", "support@scrowpoint.com")
	t.Setenv("SMTP_FROM_ORDERS", "")
	t.Setenv("SMTP_REPLY_TO_ORDERS", "")

	sender := &SMTPEmailSender{from: "hello@mail.scrowpoint.com", identities: loadEmailIdentities("hello@mail.scrowpoint.com")}

	security := sender.identityFor(EmailSecurity)
	if security.from != "Scrowpoint Security <security@mail.scrowpoint.com>" || security.replyTo != "support@scrowpoint.com" {
		t.Fatalf("security identity = %+v", security)
	}
	orders := sender.identityFor(EmailOrders)
	if orders.from != "hello@mail.scrowpoint.com" || orders.replyTo != "" {
		t.Fatalf("orders should fall back to SMTP_FROM_EMAIL with no Reply-To, got %+v", orders)
	}
	if unknown := sender.identityFor(EmailCategory("nope")); unknown.from != "hello@mail.scrowpoint.com" {
		t.Fatalf("unknown category = %+v", unknown)
	}
	if len(sender.identities) != len(EmailCategories) {
		t.Fatalf("identities for %d categories, want %d", len(sender.identities), len(EmailCategories))
	}
}

func TestBuildEmailMessageAddsReplyTo(t *testing.T) {
	from := &mail.Address{Name: "Scrowpoint Security", Address: "security@mail.scrowpoint.com"}
	msg, err := buildEmailMessage(from, "ada@example.com", "support@scrowpoint.com", "Reset your password", "x")
	if err != nil {
		t.Fatal(err)
	}
	head, _, _ := strings.Cut(msg, "\r\n\r\n")
	headers := strings.Split(head, "\r\n")
	if len(headers) != 7 || headers[2] != "Reply-To: <support@scrowpoint.com>" ||
		!strings.HasPrefix(headers[0], `From: "Scrowpoint Security" <security@mail.scrowpoint.com>`) {
		t.Fatalf("headers = %q", headers)
	}
}

func TestSendMessageRejectsUnsafeReplyTo(t *testing.T) {
	t.Setenv("SMTP_REPLY_TO_SUPPORT", "Support <support@scrowpoint.com>")
	sender := &SMTPEmailSender{host: "smtp.example.com", port: "465", username: "u", password: "p",
		from: "hello@mail.scrowpoint.com", identities: loadEmailIdentities("hello@mail.scrowpoint.com")}
	err := sender.SendMessage(t.Context(), EmailMessage{Category: EmailSupport, To: "ada@example.com", Subject: "Hi", Body: "x"})
	if err == nil || !strings.Contains(err.Error(), "Reply-To") {
		t.Fatalf("Reply-To with a display name should be refused before sending, got %v", err)
	}
}

func TestEmailLogCountsAndMasks(t *testing.T) {
	emailLog := NewEmailLog()
	day := time.Date(2026, 12, 3, 10, 0, 0, 0, time.UTC)
	emailLog.now = func() time.Time { return day }

	reset := EmailMessage{Category: EmailSecurity, Template: "password_reset", To: "ada.obi@example.com"}
	emailLog.Record(reset, EmailResultSent, nil)
	emailLog.Record(reset, EmailResultSent, nil)
	emailLog.Record(reset, EmailResultFailed, errors.New("dial tcp: timeout\nmore detail"))
	emailLog.Record(EmailMessage{Category: EmailOrders, Template: "funds_released", To: "b@example.com"}, EmailResultPreview, nil)

	// An old send outside the window.
	emailLog.now = func() time.Time { return day.AddDate(0, 0, -40) }
	emailLog.Record(reset, EmailResultSent, nil)
	emailLog.now = func() time.Time { return day }

	stats := emailLog.Stats(30)
	if stats.Totals[EmailResultSent] != 2 || stats.Totals[EmailResultFailed] != 1 || stats.Totals[EmailResultPreview] != 1 {
		t.Fatalf("totals = %v", stats.Totals)
	}
	if stats.ByCategory[EmailSecurity][EmailResultSent] != 2 || stats.ByTemplate["funds_released"][EmailResultPreview] != 1 {
		t.Fatalf("byCategory = %v byTemplate = %v", stats.ByCategory, stats.ByTemplate)
	}
	if len(stats.Recent) != 5 || stats.Recent[0].To != "a***@example.com" {
		t.Fatalf("recent = %+v", stats.Recent)
	}
	for _, e := range stats.Recent {
		if strings.Contains(e.To, "ada.obi") {
			t.Fatal("full address stored in the log")
		}
		if strings.Contains(e.Error, "\n") {
			t.Fatal("multi-line error stored")
		}
	}

	// Survives a save and restore.
	saved, err := json.Marshal(emailLog.exportState())
	if err != nil {
		t.Fatal(err)
	}
	var state emailLogState
	if err := json.Unmarshal(saved, &state); err != nil {
		t.Fatal(err)
	}
	restored := NewEmailLog()
	restored.now = emailLog.now
	restored.restoreState(state)
	if got := restored.Stats(30).Totals[EmailResultSent]; got != 2 {
		t.Fatalf("restored sent total = %d", got)
	}
}

func TestEmailLogKeepsOnlyRecentSends(t *testing.T) {
	emailLog := NewEmailLog()
	for i := 0; i < emailLogRecentLimit+25; i++ {
		emailLog.Record(EmailMessage{Category: EmailSecurity, Template: "t", To: "a@example.com"}, EmailResultSent, nil)
	}
	if len(emailLog.recent) != emailLogRecentLimit {
		t.Fatalf("kept %d recent sends, want %d", len(emailLog.recent), emailLogRecentLimit)
	}
	if got := emailLog.Stats(1).Totals[EmailResultSent]; got != emailLogRecentLimit+25 {
		t.Fatalf("counts should include every send: %d", got)
	}
}
