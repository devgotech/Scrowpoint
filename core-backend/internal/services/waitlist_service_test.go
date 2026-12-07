package services

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

func TestNewWaitlistStartsEmpty(t *testing.T) {
	status, err := NewWaitlistService().GetStatus(context.Background(), "")
	if err != nil {
		t.Fatal(err)
	}
	if status.ClaimedSlots != 0 || status.RemainingSlots != status.TotalSlots || status.TotalSlots != 500 || status.Entry != nil {
		t.Fatalf("new waitlist status = %+v, want an empty list of 500", status)
	}
}

func TestJoinWaitlistNormalizesAndReturnsExistingSignup(t *testing.T) {
	service := NewWaitlistService()
	ctx := context.Background()

	first, err := service.JoinWaitlist(ctx, WaitlistSignupInput{
		FullName: "  Alex   Sample ",
		Email:    "  Alex@Example.com ",
		Role:     "Buyer",
		City:     " Abuja ",
	})
	if err != nil {
		t.Fatalf("JoinWaitlist returned error: %v", err)
	}
	entry := first.Entry
	if !first.Created || entry.FullName != "Alex Sample" || entry.Email != "alex@example.com" || entry.City != "Abuja" || entry.Role != "buyer" {
		t.Errorf("JoinWaitlist did not normalize fields: %+v", entry)
	}
	if entry.Phone != "" || len(entry.FavoriteGadgets) != 0 || entry.MonthlyVolume != "" {
		t.Errorf("JoinWaitlist filled in made-up answers: %+v", entry)
	}
	if !strings.HasPrefix(entry.ReferralCode, "SP-C1-") || entry.QueuePosition != 1 || first.ClaimedSlots != 1 {
		t.Errorf("first sign-up position/code wrong: %+v claimed=%d", entry, first.ClaimedSlots)
	}

	duplicate, err := service.JoinWaitlist(ctx, WaitlistSignupInput{FullName: "Different Name", Email: "ALEX@example.com"})
	if err != nil {
		t.Fatalf("duplicate JoinWaitlist returned error: %v", err)
	}
	if duplicate.Created || duplicate.Entry.ID != entry.ID || duplicate.ClaimedSlots != 1 {
		t.Errorf("duplicate sign-up created a second entry: %+v", duplicate)
	}
}

func TestJoinWaitlistValidatesFields(t *testing.T) {
	service := NewWaitlistService()
	for _, testCase := range []struct {
		name  string
		input WaitlistSignupInput
	}{
		{name: "missing name", input: WaitlistSignupInput{Email: "buyer@example.com"}},
		{name: "invalid email", input: WaitlistSignupInput{FullName: "Buyer", Email: "not-an-email"}},
		{name: "email with display name", input: WaitlistSignupInput{FullName: "Buyer", Email: "Buyer <buyer@example.com>"}},
		{name: "no domain dot", input: WaitlistSignupInput{FullName: "Buyer", Email: "buyer@localhost"}},
		{name: "unknown role", input: WaitlistSignupInput{FullName: "Buyer", Email: "buyer@example.com", Role: "admin"}},
		{name: "long name", input: WaitlistSignupInput{FullName: strings.Repeat("a", 121), Email: "buyer@example.com"}},
	} {
		t.Run(testCase.name, func(t *testing.T) {
			if _, err := service.JoinWaitlist(context.Background(), testCase.input); err == nil {
				t.Fatal("JoinWaitlist accepted invalid fields")
			}
		})
	}
}

func TestJoinWaitlistReferralUnlocksPriorityAndUpdatesReferrer(t *testing.T) {
	service := NewWaitlistService()
	ctx := context.Background()
	referrer, err := service.JoinWaitlist(ctx, WaitlistSignupInput{FullName: "Referrer One", Email: "referrer@example.com"})
	if err != nil {
		t.Fatalf("JoinWaitlist referrer returned error: %v", err)
	}

	invitee, err := service.JoinWaitlist(ctx, WaitlistSignupInput{
		FullName:   "Invitee Two",
		Email:      "invitee@example.com",
		ReferredBy: strings.ToLower(referrer.Entry.ReferralCode),
	})
	if err != nil {
		t.Fatalf("JoinWaitlist invitee returned error: %v", err)
	}
	if !invitee.Entry.PriorityUnlocked || invitee.Entry.ReferredBy != referrer.Entry.ReferralCode {
		t.Errorf("invitee referral priority not recorded: %+v", invitee.Entry)
	}

	status, err := service.GetStatus(ctx, referrer.Entry.ReferralCode)
	if err != nil {
		t.Fatalf("GetStatus returned error: %v", err)
	}
	if status.Entry == nil || status.Entry.ReferralCount != 1 || !status.Entry.PriorityUnlocked || status.Entry.FirstName != "Referrer" {
		t.Errorf("referrer was not credited for referral: %+v", status.Entry)
	}
	if status.ClaimedSlots != 2 || status.RemainingSlots != 498 {
		t.Errorf("counts = %+v", status)
	}

	unknown, err := service.JoinWaitlist(ctx, WaitlistSignupInput{FullName: "Third", Email: "third@example.com", ReferredBy: "SP-C1-NOPE"})
	if err != nil || unknown.Entry.ReferredBy != "" || unknown.Entry.PriorityUnlocked {
		t.Errorf("unknown referral code was credited: %+v, %v", unknown, err)
	}
}

func TestRestoreDropsLegacySeedAndRenumbers(t *testing.T) {
	now := time.Now()
	seed := &db.WaitlistEntry{ID: uuid.New(), FullName: "Chidi Tech Hub", Email: legacySeedWaitlistEmail, ReferralCode: legacySeedWaitlistCode, QueuePosition: 12, CreatedAt: now.Add(-72 * time.Hour)}
	early := &db.WaitlistEntry{ID: uuid.New(), FullName: "Early Bird", Email: "early@example.com", ReferralCode: "SP-C1-EAR111", QueuePosition: 385, CreatedAt: now.Add(-48 * time.Hour)}
	late := &db.WaitlistEntry{ID: uuid.New(), FullName: "Late Comer", Email: "late@example.com", ReferralCode: "SP-C1-LAT222", QueuePosition: 386, CreatedAt: now.Add(-24 * time.Hour)}

	service := NewWaitlistService()
	service.restoreEntries(map[uuid.UUID]*db.WaitlistEntry{seed.ID: seed, early.ID: early, late.ID: late}, 0)

	entries := service.ListEntries(context.Background())
	if len(entries) != 2 || entries[0].Email != "early@example.com" || entries[0].QueuePosition != 1 || entries[1].QueuePosition != 2 {
		t.Fatalf("restored entries = %+v", entries)
	}
	if status, _ := service.GetStatus(context.Background(), legacySeedWaitlistCode); status.Entry != nil || status.ClaimedSlots != 2 || status.TotalSlots != 500 {
		t.Fatalf("status after restore = %+v", status)
	}
}
