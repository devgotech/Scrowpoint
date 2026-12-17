package services

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

func foundingFixture(t *testing.T) (*AuthService, *WaitlistService, *FoundingService) {
	t.Helper()
	auth := NewAuthService()
	waitlist := NewWaitlistService()
	return auth, waitlist, NewFoundingService(auth, waitlist)
}

func TestInviteEntriesPicksQueueOrderAndSkipsInvited(t *testing.T) {
	_, waitlist, _ := foundingFixture(t)
	ctx := context.Background()
	first, _ := waitlist.JoinWaitlist(ctx, WaitlistSignupInput{FullName: "Ada Obi", Email: "ada@example.com"})
	second, _ := waitlist.JoinWaitlist(ctx, WaitlistSignupInput{FullName: "Bola Ade", Email: "bola@example.com"})
	// Chidi joins last with Bola's code: Bola ties Ada for place 1, and the
	// earlier sign-up goes first.
	_, _ = waitlist.JoinWaitlist(ctx, WaitlistSignupInput{FullName: "Chidi Eze", Email: "chidi@example.com", ReferredBy: second.Entry.ReferralCode})

	now := time.Now()
	got := waitlist.InviteEntries(ctx, 2, nil, now)
	if len(got) != 2 || got[0].Email != "ada@example.com" || got[1].Email != "bola@example.com" || got[0].InvitedAt == nil {
		t.Fatalf("invited %+v, want Ada then Bola", got)
	}
	if again := waitlist.InviteEntries(ctx, 0, []uuid.UUID{first.Entry.ID}, now); len(again) != 0 {
		t.Fatalf("re-invited an invited person: %+v", again)
	}
	if rest := waitlist.InviteEntries(ctx, 10, nil, now); len(rest) != 1 || rest[0].Email != "chidi@example.com" {
		t.Fatalf("next batch = %+v, want only Chidi", rest)
	}
}

func TestClaimLinksInvitedAccountAndKeepsWaitlistReferrer(t *testing.T) {
	auth, waitlist, founding := foundingFixture(t)
	ctx := context.Background()
	referrer, _ := waitlist.JoinWaitlist(ctx, WaitlistSignupInput{FullName: "Ada Obi", Email: "ada@example.com"})
	friend, _ := waitlist.JoinWaitlist(ctx, WaitlistSignupInput{FullName: "Bola Ade", Email: "bola@example.com", ReferredBy: referrer.Entry.ReferralCode})
	waitlist.InviteEntries(ctx, 0, []uuid.UUID{friend.Entry.ID}, time.Now())

	user, err := auth.SignUp(ctx, SignUpInput{Email: "bola.other@example.com", Password: "test-pass-123", Name: "Bola Ade"})
	if err != nil {
		t.Fatal(err)
	}
	// A ?ref= link is ignored when the waitlist already says who referred them.
	st, err := founding.Claim(ctx, user.ID, ReferralClaimInput{Invite: strings.ToLower(friend.Entry.ReferralCode), Ref: "SP-NOPE123"}, time.Now())
	if err != nil {
		t.Fatalf("claim: %v", err)
	}
	if !st.FoundingMember || st.FoundingPerkExpiresAt == nil || st.ReferralCode != friend.Entry.ReferralCode || !st.Referred {
		t.Fatalf("status = %+v", st)
	}
	stored, _ := auth.GetUserByID(ctx, user.ID)
	if stored.ReferredByCode != referrer.Entry.ReferralCode {
		t.Fatalf("referred by %q, want %q", stored.ReferredByCode, referrer.Entry.ReferralCode)
	}

	// Claiming again is harmless; another account can't reuse the invite.
	if _, err := founding.Claim(ctx, user.ID, ReferralClaimInput{Invite: friend.Entry.ReferralCode}, time.Now()); err != nil {
		t.Fatalf("repeat claim: %v", err)
	}
	other, _ := auth.SignUp(ctx, SignUpInput{Email: "someone@example.com", Password: "test-pass-123", Name: "Some One"})
	if _, err := founding.Claim(ctx, other.ID, ReferralClaimInput{Invite: friend.Entry.ReferralCode}, time.Now()); !errors.Is(err, ErrWaitlistInviteUsed) {
		t.Fatalf("second account claim err = %v, want ErrWaitlistInviteUsed", err)
	}
}

func TestClaimMatchesInvitedEmailWithoutCode(t *testing.T) {
	auth, waitlist, founding := foundingFixture(t)
	ctx := context.Background()
	entry, _ := waitlist.JoinWaitlist(ctx, WaitlistSignupInput{FullName: "Ada Obi", Email: "ada@example.com"})
	notInvited, _ := waitlist.JoinWaitlist(ctx, WaitlistSignupInput{FullName: "Bola Ade", Email: "bola@example.com"})
	waitlist.InviteEntries(ctx, 0, []uuid.UUID{entry.Entry.ID}, time.Now())

	ada, _ := auth.SignUp(ctx, SignUpInput{Email: "ADA@example.com", Password: "test-pass-123", Name: "Ada Obi"})
	// The website may ask for the account's status (which hands out a code)
	// before the claim lands; the founding member still ends up with the
	// waitlist code from their invite link.
	if early, _ := founding.Status(ctx, ada.ID); early.ReferralCode == entry.Entry.ReferralCode {
		t.Fatal("status gave the waitlist code before the claim")
	}
	if st, err := founding.Claim(ctx, ada.ID, ReferralClaimInput{}, time.Now()); err != nil || !st.FoundingMember || st.ReferralCode != entry.Entry.ReferralCode {
		t.Fatalf("email match: %+v, %v", st, err)
	}

	bola, _ := auth.SignUp(ctx, SignUpInput{Email: "bola@example.com", Password: "test-pass-123", Name: "Bola Ade"})
	if st, _ := founding.Claim(ctx, bola.ID, ReferralClaimInput{}, time.Now()); st.FoundingMember {
		t.Fatal("someone not yet invited became a founding member")
	}
	if _, err := founding.Claim(ctx, bola.ID, ReferralClaimInput{Invite: notInvited.Entry.ReferralCode}, time.Now()); !errors.Is(err, ErrInvalidFoundingInvite) {
		t.Fatalf("uninvited code err = %v, want ErrInvalidFoundingInvite", err)
	}
}

func TestReferralRulesOwnCodeWindowAndOnce(t *testing.T) {
	auth, waitlist, founding := foundingFixture(t)
	ctx := context.Background()
	waitlisted, _ := waitlist.JoinWaitlist(ctx, WaitlistSignupInput{FullName: "Ada Obi", Email: "ada@example.com"})

	sharer, _ := auth.SignUp(ctx, SignUpInput{Email: "sharer@example.com", Password: "test-pass-123", Name: "Sharer"})
	sharerStatus, _ := founding.Status(ctx, sharer.ID)
	if !strings.HasPrefix(sharerStatus.ReferralCode, "SP-") {
		t.Fatalf("account code = %q", sharerStatus.ReferralCode)
	}

	// Your own code doesn't count.
	if st, _ := founding.Claim(ctx, sharer.ID, ReferralClaimInput{Ref: sharerStatus.ReferralCode}, time.Now()); st.Referred {
		t.Fatal("account referred itself")
	}
	// Nor does your own waitlist code.
	ada, _ := auth.SignUp(ctx, SignUpInput{Email: "ada@example.com", Password: "test-pass-123", Name: "Ada Obi"})
	if st, _ := founding.Claim(ctx, ada.ID, ReferralClaimInput{Ref: waitlisted.Entry.ReferralCode}, time.Now()); st.Referred {
		t.Fatal("account used its own waitlist code")
	}

	// A friend's account code counts, once.
	friend, _ := auth.SignUp(ctx, SignUpInput{Email: "friend@example.com", Password: "test-pass-123", Name: "Friend"})
	if st, _ := founding.Claim(ctx, friend.ID, ReferralClaimInput{Ref: strings.ToLower(sharerStatus.ReferralCode)}, time.Now()); !st.Referred {
		t.Fatal("friend's referral wasn't recorded")
	}
	_, _ = founding.Claim(ctx, friend.ID, ReferralClaimInput{Ref: waitlisted.Entry.ReferralCode}, time.Now())
	stored, _ := auth.GetUserByID(ctx, friend.ID)
	if stored.ReferredByCode != sharerStatus.ReferralCode {
		t.Fatalf("referral changed to %q", stored.ReferredByCode)
	}
	if id, ok := founding.ReferrerOf(stored.ReferredByCode); !ok || id != sharer.ID {
		t.Fatalf("ReferrerOf = %v, %v", id, ok)
	}
	// A waitlist code resolves to its owner's account by email.
	if id, ok := founding.ReferrerOf(waitlisted.Entry.ReferralCode); !ok || id != ada.ID {
		t.Fatalf("ReferrerOf(waitlist code) = %v, %v", id, ok)
	}

	// After the window, no referral can be added.
	late, _ := auth.SignUp(ctx, SignUpInput{Email: "late@example.com", Password: "test-pass-123", Name: "Late"})
	if st, _ := founding.Claim(ctx, late.ID, ReferralClaimInput{Ref: sharerStatus.ReferralCode}, late.CreatedAt.Add(ReferralClaimWindow+time.Hour)); st.Referred {
		t.Fatal("referral added after the window")
	}
}
