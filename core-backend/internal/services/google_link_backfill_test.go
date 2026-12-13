package services

import (
	"strings"
	"testing"

	"github.com/google/uuid"
)

// An account linked before the same-email rule has no stored Google email.
func oldLinkedUser(t *testing.T, s *AuthService, email, sub string) uuid.UUID {
	t.Helper()
	user, _, err := s.GoogleLogin(&GoogleIdentity{Subject: sub, Email: email, Name: "Old"}, "ua", "ip", true, "v1")
	if err != nil {
		t.Fatal(err)
	}
	s.Mu.Lock()
	delete(s.GoogleEmails, sub)
	s.Mu.Unlock()
	return user.ID
}

func TestGoogleSignInFillsEmptyGoogleEmail(t *testing.T) {
	s := NewAuthService()
	oldLinkedUser(t, s, "old@example.com", "sub-1")
	if _, _, err := s.GoogleLogin(&GoogleIdentity{Subject: "sub-1", Email: "Old@Example.com"}, "ua", "ip", false, "v1"); err != nil {
		t.Fatal(err)
	}
	if got := s.GoogleEmails["sub-1"]; got != "old@example.com" {
		t.Fatalf("stored email = %q", got)
	}
}

func TestGoogleSignInKeepsStoredGoogleEmail(t *testing.T) {
	s := NewAuthService()
	oldLinkedUser(t, s, "keep@example.com", "sub-2")
	s.GoogleEmails["sub-2"] = "first@gmail.com"
	if _, _, err := s.GoogleLogin(&GoogleIdentity{Subject: "sub-2", Email: "other@gmail.com"}, "ua", "ip", false, "v1"); err != nil {
		t.Fatal(err)
	}
	if got := s.GoogleEmails["sub-2"]; got != "first@gmail.com" {
		t.Fatalf("stored email overwritten: %q", got)
	}
}

func TestGoogleLinkReviewCountsAndMasks(t *testing.T) {
	s := NewAuthService()
	oldLinkedUser(t, s, "unknown@example.com", "sub-u")
	diff := oldLinkedUser(t, s, "diff@example.com", "sub-d")
	s.GoogleEmails["sub-d"] = "someone.else@gmail.com"
	oldLinkedUser(t, s, "same@example.com", "sub-s")
	s.GoogleEmails["sub-s"] = "same@example.com"

	r := s.GoogleLinkReview()
	if r.Count != 2 || r.Unknown != 1 || r.Different != 1 || len(r.Links) != 2 {
		t.Fatalf("report = %+v", r)
	}
	for _, l := range r.Links {
		for _, e := range []string{l.GoogleEmail, l.AccountEmail} {
			if strings.Contains(e, "unknown@example") || strings.Contains(e, "diff@example") ||
				strings.Contains(e, "someone.else") || (e != "" && !strings.Contains(e, "...@")) {
				t.Fatalf("email not masked: %q", e)
			}
		}
		if l.UserID == diff && (l.Reason != "different" || l.GoogleEmail != "s...@gmail.com") {
			t.Fatalf("different link = %+v", l)
		}
	}
}
