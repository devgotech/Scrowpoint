package services

import (
	"reflect"
	"testing"
)

func TestMissingSettingsNamesEmptyValues(t *testing.T) {
	t.Setenv("SMTP_HOST", "smtp.resend.com")
	t.Setenv("SMTP_PORT", "")
	t.Setenv("SMTP_USER", "resend")
	t.Setenv("SMTP_PASSWORD", "")
	t.Setenv("SMTP_FROM_EMAIL", "")

	got := NewSMTPEmailSenderFromEnv().MissingSettings()
	// SMTP_PORT defaults to 587, so only the password and sender are missing.
	want := []string{"SMTP_PASSWORD", "SMTP_FROM_EMAIL"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("missing = %v, want %v", got, want)
	}

	t.Setenv("SMTP_PASSWORD", "key")
	t.Setenv("SMTP_FROM_EMAIL", "Scrowpoint <hello@mail.scrowpoint.com>")
	sender := NewSMTPEmailSenderFromEnv()
	if missing := sender.MissingSettings(); len(missing) != 0 || !sender.Configured() {
		t.Fatalf("fully configured sender reports missing %v", missing)
	}
}
