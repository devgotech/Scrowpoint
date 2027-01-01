package services

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
)

// An account that existed before the invite was sent, under another email,
// can't take someone else's founding place by opening their link.
func TestClaimRefusesInviteOpenedByAnOlderAccount(t *testing.T) {
	auth, waitlist, founding := foundingFixture(t)
	ctx := context.Background()
	admin, err := auth.SignUp(ctx, SignUpInput{Email: "admin@example.com", Password: "test-pass-123", Name: "Admin"})
	if err != nil {
		t.Fatal(err)
	}
	divine, _ := waitlist.JoinWaitlist(ctx, WaitlistSignupInput{FullName: "Divine N", Email: "divine@example.com"})
	waitlist.InviteEntries(ctx, 0, []uuid.UUID{divine.Entry.ID}, time.Now().Add(time.Second))

	if _, err := founding.Claim(ctx, admin.ID, ReferralClaimInput{Invite: divine.Entry.ReferralCode}, time.Now()); !errors.Is(err, ErrFoundingInviteNotYours) {
		t.Fatalf("older account claim err = %v, want ErrFoundingInviteNotYours", err)
	}
	if e, _ := waitlist.EntryByCode(divine.Entry.ReferralCode); e.ClaimedAt != nil || e.AccountID != nil {
		t.Fatalf("invite was claimed by the wrong account: %+v", e)
	}
	if st, _ := founding.Status(ctx, admin.ID); st.FoundingMember {
		t.Fatal("older account became a founding member")
	}

	// Divine can still use it.
	own, err := auth.SignUp(ctx, SignUpInput{Email: "divine@example.com", Password: "test-pass-123", Name: "Divine N"})
	if err != nil {
		t.Fatal(err)
	}
	if st, err := founding.Claim(ctx, own.ID, ReferralClaimInput{Invite: divine.Entry.ReferralCode}, time.Now()); err != nil || !st.FoundingMember {
		t.Fatalf("invited person's claim: %+v, %v", st, err)
	}
}

func TestInviteGateLetsOnlyInvitedPeopleSignUp(t *testing.T) {
	auth, waitlist, _ := foundingFixture(t)
	auth.SignupGate = InviteGate(waitlist)
	ctx := context.Background()

	invited, _ := waitlist.JoinWaitlist(ctx, WaitlistSignupInput{FullName: "Ada Obi", Email: "ada@example.com"})
	_, _ = waitlist.JoinWaitlist(ctx, WaitlistSignupInput{FullName: "Bola Ade", Email: "bola@example.com"})
	waitlist.InviteEntries(ctx, 0, []uuid.UUID{invited.Entry.ID}, time.Now())

	if _, err := auth.SignUp(ctx, SignUpInput{Email: "stranger@example.com", Password: "test-pass-123", Name: "Stranger"}); !errors.Is(err, ErrInviteRequired) {
		t.Fatalf("stranger sign-up err = %v, want ErrInviteRequired", err)
	}
	if _, err := auth.SignUp(ctx, SignUpInput{Email: "bola@example.com", Password: "test-pass-123", Name: "Bola"}); !errors.Is(err, ErrInviteRequired) {
		t.Fatalf("waiting (not invited) sign-up err = %v, want ErrInviteRequired", err)
	}
	if _, _, err := auth.GoogleLogin(&GoogleIdentity{Subject: "g-stranger", Email: "g@example.com"}, "ua", "ip", true, "v1"); !errors.Is(err, ErrInviteRequired) {
		t.Fatalf("Google stranger err = %v, want ErrInviteRequired", err)
	}

	// The invited email works without the link; the link works with any email.
	if _, err := auth.SignUp(ctx, SignUpInput{Email: "ada@example.com", Password: "test-pass-123", Name: "Ada"}); err != nil {
		t.Fatalf("invited email: %v", err)
	}
	if _, _, err := auth.GoogleLogin(&GoogleIdentity{Subject: "g-ada", Email: "ada.personal@gmail.com", InviteCode: invited.Entry.ReferralCode}, "ua", "ip", true, "v1"); err != nil {
		t.Fatalf("invite link with another email: %v", err)
	}

	// Existing accounts always sign in.
	if _, _, err := auth.GoogleLogin(&GoogleIdentity{Subject: "g-ada", Email: "ada.personal@gmail.com"}, "ua", "ip", false, "v1"); err != nil {
		t.Fatalf("existing account sign-in: %v", err)
	}
}

func TestInviteGateRefusesUsedInvite(t *testing.T) {
	auth, waitlist, founding := foundingFixture(t)
	ctx := context.Background()
	entry, _ := waitlist.JoinWaitlist(ctx, WaitlistSignupInput{FullName: "Ada Obi", Email: "ada@example.com"})
	waitlist.InviteEntries(ctx, 0, []uuid.UUID{entry.Entry.ID}, time.Now())
	auth.SignupGate = InviteGate(waitlist)

	first, err := auth.SignUp(ctx, SignUpInput{Email: "ada@example.com", Password: "test-pass-123", Name: "Ada", InviteCode: entry.Entry.ReferralCode})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := founding.Claim(ctx, first.ID, ReferralClaimInput{Invite: entry.Entry.ReferralCode}, time.Now()); err != nil {
		t.Fatal(err)
	}
	if _, err := auth.SignUp(ctx, SignUpInput{Email: "copy@example.com", Password: "test-pass-123", Name: "Copy", InviteCode: entry.Entry.ReferralCode}); !errors.Is(err, ErrInviteRequired) {
		t.Fatalf("reused invite err = %v, want ErrInviteRequired", err)
	}
}

func TestInviteOnlySignupsDefaults(t *testing.T) {
	cases := []struct {
		env, mode string
		want      bool
	}{
		{"development", "", false},
		{"test", "", false},
		{"staging", "", true},
		{"production", "", true},
		{"production", "open", false},
		{"development", "invite_only", true},
	}
	for _, c := range cases {
		t.Setenv("ENV", c.env)
		t.Setenv("SIGNUP_MODE", c.mode)
		if got := InviteOnlySignups(); got != c.want {
			t.Errorf("ENV=%s SIGNUP_MODE=%q: invite-only = %v, want %v", c.env, c.mode, got, c.want)
		}
	}
}
