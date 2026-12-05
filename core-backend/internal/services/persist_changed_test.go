package services

import (
	"context"
	"errors"
	"sort"
	"testing"
)

type recordingStateStore struct {
	calls [][]string
	fail  bool
}

func (s *recordingStateStore) SaveServiceStates(_ context.Context, states map[string][]byte) error {
	names := make([]string, 0, len(states))
	for name := range states {
		names = append(names, name)
	}
	sort.Strings(names)
	s.calls = append(s.calls, names)
	if s.fail {
		return errors.New("database unavailable")
	}
	return nil
}

func newTestPersistentServices() PersistentServices {
	auth := NewAuthService()
	listings := NewListingService(auth)
	orders := NewOrderService(listings, auth)
	escrow := NewEscrowService(orders, auth)
	payments := NewPaymentService("test-secret", escrow, orders, auth)
	disputes := NewDisputeService(orders, escrow, auth)
	kyc := NewKYCService(auth, NewSmileIDClient("", ""))
	return PersistentServices{
		Auth: auth, Listings: listings, Orders: orders, Escrow: escrow, Payments: payments,
		Disputes: disputes, KYC: kyc,
		Moderation:    NewModerationService(auth, disputes, orders, kyc),
		Notifications: NewNotificationService(), Waitlist: NewWaitlistService(), Support: NewSupportService(),
	}
}

func TestStatePersistWritesOnlyChangedSections(t *testing.T) {
	ctx := context.Background()
	svc := newTestPersistentServices()
	store := &recordingStateStore{}
	persist := NewStatePersistFunc(store, svc)

	if err := persist(ctx); err != nil {
		t.Fatal(err)
	}
	if len(store.calls) != 1 || len(store.calls[0]) < 5 {
		t.Fatalf("first save should write every section, got %v", store.calls)
	}

	// Nothing changed: no database call at all.
	if err := persist(ctx); err != nil {
		t.Fatal(err)
	}
	if len(store.calls) != 1 {
		t.Fatalf("an unchanged state was written again: %v", store.calls)
	}

	// One change: only that section is written.
	if _, err := svc.Support.SendMessage(ctx, SendSupportMessageInput{SessionID: "persist-changed-session-0001", Text: "Hello"}); err != nil {
		t.Fatal(err)
	}
	if err := persist(ctx); err != nil {
		t.Fatal(err)
	}
	if len(store.calls) != 2 || len(store.calls[1]) != 1 || store.calls[1][0] != "support" {
		t.Fatalf("second save = %v, want only [support]", store.calls)
	}
}

func TestStatePersistRetriesSectionsAfterAFailedSave(t *testing.T) {
	ctx := context.Background()
	svc := newTestPersistentServices()
	store := &recordingStateStore{}
	persist := NewStatePersistFunc(store, svc)
	if err := persist(ctx); err != nil {
		t.Fatal(err)
	}

	if _, err := svc.Support.SendMessage(ctx, SendSupportMessageInput{SessionID: "persist-retry-session-00001", Text: "Hello"}); err != nil {
		t.Fatal(err)
	}
	store.fail = true
	if err := persist(ctx); err == nil {
		t.Fatal("a failed save was reported as success")
	}
	store.fail = false
	if err := persist(ctx); err != nil {
		t.Fatal(err)
	}
	last := store.calls[len(store.calls)-1]
	if len(last) != 1 || last[0] != "support" {
		t.Fatalf("after a failure the changed section must be written again, got %v", last)
	}
}
