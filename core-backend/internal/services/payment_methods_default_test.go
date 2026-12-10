package services

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// seedBankAccount saves a bank account straight into the service, added
// `age` ago, so tests control its name check and order.
func seedBankAccount(s *PaymentService, userID uuid.UUID, last4, status string, isDefault bool, age time.Duration) *db.SavedPaymentMethod {
	created := time.Now().Add(-age)
	m := &db.SavedPaymentMethod{
		ID:                 uuid.New(),
		UserID:             userID,
		Type:               db.PaymentMethodTypeBank,
		MaskedDetails:      "GTBank •••• " + last4,
		BankName:           "GTBank",
		BankCode:           "058",
		AccountNumberLast4: last4,
		AccountName:        "ADA OBI",
		NameMatchStatus:    status,
		AccountType:        PayoutAccountPersonal,
		IsDefault:          isDefault,
		CreatedAt:          created,
		UpdatedAt:          created,
	}
	s.mu.Lock()
	s.paymentMethods[userID] = append(s.paymentMethods[userID], m)
	s.mu.Unlock()
	return m
}

func defaultBankAccount(t *testing.T, s *PaymentService, userID uuid.UUID) *db.SavedPaymentMethod {
	t.Helper()
	methods, err := s.ListPaymentMethods(context.Background(), userID)
	if err != nil {
		t.Fatal(err)
	}
	var found *db.SavedPaymentMethod
	for i := range methods {
		if methods[i].IsDefault {
			if found != nil {
				t.Fatalf("two default accounts: %s and %s", found.ID, methods[i].ID)
			}
			found = &methods[i]
		}
	}
	return found
}

func TestPayoutRecoveryHoldBlocksDefaultAndRemove(t *testing.T) {
	t.Setenv("ENV", "development")
	ctx := context.Background()
	payments, _ := paymentTestFixture("test-secret")
	seller := verifiedSeller(t, payments, "hold@example.com", "Ada Obi")
	first := seedBankAccount(payments, seller.ID, "1111", PayoutNameMatched, true, 2*time.Hour)
	second := seedBankAccount(payments, seller.ID, "2222", PayoutNameMatched, false, time.Hour)

	until := time.Now().Add(72 * time.Hour)
	payments.authService.Mu.Lock()
	payments.authService.UsersByID[seller.ID].PayoutHoldUntil = &until
	payments.authService.Mu.Unlock()

	if err := payments.SetDefaultPaymentMethod(ctx, seller.ID, second.ID); !errors.Is(err, ErrPayoutRecoveryHold) {
		t.Fatalf("set default during hold = %v", err)
	}
	if err := payments.DeletePaymentMethod(ctx, seller.ID, first.ID); !errors.Is(err, ErrPayoutRecoveryHold) {
		t.Fatalf("remove during hold = %v", err)
	}
	if d := defaultBankAccount(t, payments, seller.ID); d == nil || d.ID != first.ID {
		t.Fatalf("default changed during hold: %+v", d)
	}
	if got, _ := payments.ListPaymentMethods(ctx, seller.ID); len(got) != 2 {
		t.Fatalf("an account was removed during the hold: %d left", len(got))
	}

	// Once the hold has passed, both work.
	past := time.Now().Add(-time.Minute)
	payments.authService.Mu.Lock()
	payments.authService.UsersByID[seller.ID].PayoutHoldUntil = &past
	payments.authService.Mu.Unlock()
	if err := payments.SetDefaultPaymentMethod(ctx, seller.ID, second.ID); err != nil {
		t.Fatalf("set default after hold = %v", err)
	}
	if err := payments.DeletePaymentMethod(ctx, seller.ID, first.ID); err != nil {
		t.Fatalf("remove after hold = %v", err)
	}
}

func TestRemovedAccountCannotBecomeDefault(t *testing.T) {
	ctx := context.Background()
	payments, _ := paymentTestFixture("test-secret")
	seller := verifiedSeller(t, payments, "removed@example.com", "Ada Obi")
	current := seedBankAccount(payments, seller.ID, "1111", PayoutNameMatched, true, 2*time.Hour)
	removed := seedBankAccount(payments, seller.ID, "2222", PayoutNameMatched, false, time.Hour)

	if err := payments.DeletePaymentMethod(ctx, seller.ID, removed.ID); err != nil {
		t.Fatal(err)
	}
	if err := payments.SetDefaultPaymentMethod(ctx, seller.ID, removed.ID); err == nil || err.Error() != "payment method not found" {
		t.Fatalf("set default on removed account = %v", err)
	}
	if d := defaultBankAccount(t, payments, seller.ID); d == nil || d.ID != current.ID {
		t.Fatalf("default should stay on the current account, got %+v", d)
	}
}

func TestUnconfirmedNameCannotBecomeDefault(t *testing.T) {
	ctx := context.Background()
	payments, _ := paymentTestFixture("test-secret")
	seller := verifiedSeller(t, payments, "unconfirmed@example.com", "Ada Obi")
	current := seedBankAccount(payments, seller.ID, "1111", PayoutNameMatched, true, 3*time.Hour)
	review := seedBankAccount(payments, seller.ID, "2222", PayoutNameReview, false, 2*time.Hour)
	rejected := seedBankAccount(payments, seller.ID, "3333", PayoutNameRejected, false, time.Hour)
	approved := seedBankAccount(payments, seller.ID, "4444", PayoutNameApproved, false, time.Minute)

	for _, m := range []*db.SavedPaymentMethod{review, rejected} {
		if err := payments.SetDefaultPaymentMethod(ctx, seller.ID, m.ID); !errors.Is(err, ErrDefaultNeedsConfirmedName) {
			t.Fatalf("set default on %s account = %v", m.NameMatchStatus, err)
		}
	}
	if d := defaultBankAccount(t, payments, seller.ID); d == nil || d.ID != current.ID {
		t.Fatalf("default changed: %+v", d)
	}
	if err := payments.SetDefaultPaymentMethod(ctx, seller.ID, approved.ID); err != nil {
		t.Fatalf("set default on approved account = %v", err)
	}
	if d := defaultBankAccount(t, payments, seller.ID); d == nil || d.ID != approved.ID {
		t.Fatalf("approved account should be the default, got %+v", d)
	}
}

func TestRemovingDefaultPromotesNewestConfirmedAccount(t *testing.T) {
	ctx := context.Background()
	payments, _ := paymentTestFixture("test-secret")
	seller := verifiedSeller(t, payments, "promote@example.com", "Ada Obi")
	older := seedBankAccount(payments, seller.ID, "1111", PayoutNameMatched, false, 4*time.Hour)
	newer := seedBankAccount(payments, seller.ID, "2222", PayoutNameApproved, false, 3*time.Hour)
	def := seedBankAccount(payments, seller.ID, "3333", PayoutNameMatched, true, 2*time.Hour)
	// The newest, but its name isn't confirmed: it must not be promoted.
	seedBankAccount(payments, seller.ID, "4444", PayoutNameReview, false, time.Hour)

	if err := payments.DeletePaymentMethod(ctx, seller.ID, def.ID); err != nil {
		t.Fatal(err)
	}
	d := defaultBankAccount(t, payments, seller.ID)
	if d == nil || d.ID != newer.ID {
		t.Fatalf("default after removal = %+v, want %s (not %s)", d, newer.ID, older.ID)
	}
	payments.mu.RLock()
	stillDefault := def.IsDefault
	payments.mu.RUnlock()
	if stillDefault {
		t.Fatal("the removed account kept its default flag")
	}
}

func TestRemovingOnlyAccountLeavesNoDefault(t *testing.T) {
	ctx := context.Background()
	payments, _ := paymentTestFixture("test-secret")
	seller := verifiedSeller(t, payments, "only@example.com", "Ada Obi")
	only := seedBankAccount(payments, seller.ID, "1111", PayoutNameMatched, true, time.Hour)

	if err := payments.DeletePaymentMethod(ctx, seller.ID, only.ID); err != nil {
		t.Fatal(err)
	}
	if got, _ := payments.ListPaymentMethods(ctx, seller.ID); len(got) != 0 {
		t.Fatalf("accounts left = %d", len(got))
	}
	if d := defaultBankAccount(t, payments, seller.ID); d != nil {
		t.Fatalf("default after removing the only account = %+v", d)
	}
}

func TestDefaultAndRemoveNotFound(t *testing.T) {
	ctx := context.Background()
	payments, _ := paymentTestFixture("test-secret")
	seller := verifiedSeller(t, payments, "missing@example.com", "Ada Obi")
	other := verifiedSeller(t, payments, "other@example.com", "Bola Ade")
	theirs := seedBankAccount(payments, other.ID, "9999", PayoutNameMatched, true, time.Hour)
	mine := seedBankAccount(payments, seller.ID, "1111", PayoutNameMatched, true, time.Hour)

	for name, id := range map[string]uuid.UUID{"unknown id": uuid.New(), "someone else's account": theirs.ID} {
		if err := payments.SetDefaultPaymentMethod(ctx, seller.ID, id); err == nil || err.Error() != "payment method not found" {
			t.Fatalf("set default on %s = %v", name, err)
		}
		if err := payments.DeletePaymentMethod(ctx, seller.ID, id); err == nil || err.Error() != "payment method not found" {
			t.Fatalf("remove %s = %v", name, err)
		}
	}
	if err := payments.DeletePaymentMethod(ctx, seller.ID, mine.ID); err != nil {
		t.Fatal(err)
	}
	if err := payments.DeletePaymentMethod(ctx, seller.ID, mine.ID); err == nil || err.Error() != "payment method not found" {
		t.Fatalf("removing twice = %v", err)
	}
	if d := defaultBankAccount(t, payments, other.ID); d == nil || d.ID != theirs.ID {
		t.Fatalf("someone else's default changed: %+v", d)
	}
}
