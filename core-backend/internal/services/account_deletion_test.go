package services

import (
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

func newDeletionFixture(t *testing.T) (*moneyFixture, *AccountDeletion) {
	f := newMoneyFixture(t, "sk_test_fake")
	return f, NewAccountDeletion(f.auth, f.listings, f.orders, f.payments)
}

func (f *moneyFixture) addListing(status db.ListingStatus) uuid.UUID {
	id := uuid.New()
	now := time.Now()
	f.listings.Mu.Lock()
	f.listings.ListingsByID[id] = &db.Listing{ID: id, SellerID: f.seller.ID, Brand: "Apple", Model: "iPhone 13", Price: 300000, Currency: "NGN", Status: status, CreatedAt: now, UpdatedAt: now}
	f.listings.Mu.Unlock()
	return id
}

func (f *moneyFixture) addOrder(state db.EscrowState) uuid.UUID {
	id := uuid.New()
	f.orders.Mu.Lock()
	f.orders.OrdersByID[id] = &db.Order{ID: id, BuyerID: f.buyer.ID, EscrowState: state}
	f.orders.OrdersByBuyer[f.buyer.ID] = append(f.orders.OrdersByBuyer[f.buyer.ID], id)
	f.orders.OrdersBySeller[f.seller.ID] = append(f.orders.OrdersBySeller[f.seller.ID], id)
	f.orders.Mu.Unlock()
	return id
}

func TestAccountDeletionBlockedWhileMoneyMoves(t *testing.T) {
	f, d := newDeletionFixture(t)
	order := f.addOrder(db.EscrowStateInTransit)

	for _, who := range []uuid.UUID{f.buyer.ID, f.seller.ID} {
		check, err := d.Check(f.ctx, who)
		if err != nil || check.CanDelete || len(check.Blockers) != 1 {
			t.Fatalf("open trade: check = %+v, %v", check, err)
		}
		if _, _, err := d.Request(f.ctx, who); !errors.Is(err, ErrDeletionBlocked) {
			t.Fatalf("Request with an open trade = %v", err)
		}
	}

	// Settled, but the seller's payout hasn't arrived.
	f.orders.Mu.Lock()
	f.orders.OrdersByID[order].EscrowState = db.EscrowStateCompleted
	f.orders.Mu.Unlock()
	f.payments.mu.Lock()
	f.payments.payouts[f.seller.ID] = []*db.Payout{{ID: uuid.New(), SellerID: f.seller.ID, Status: db.PayoutStatusHeld}}
	f.payments.refunds[uuid.New()] = &db.Refund{ID: uuid.New(), BuyerID: f.buyer.ID, Status: db.RefundStatusProcessing}
	f.payments.mu.Unlock()
	if check, _ := d.Check(f.ctx, f.seller.ID); check.CanDelete {
		t.Error("seller could delete with a held payout")
	}
	if check, _ := d.Check(f.ctx, f.buyer.ID); check.CanDelete {
		t.Error("buyer could delete with a refund on its way")
	}

	f.payments.mu.Lock()
	f.payments.payouts[f.seller.ID][0].Status = db.PayoutStatusCompleted
	f.payments.mu.Unlock()
	if check, _ := d.Check(f.ctx, f.seller.ID); !check.CanDelete {
		t.Errorf("seller blocked after everything settled: %+v", check.Blockers)
	}
}

func TestAccountDeletionStaffRefused(t *testing.T) {
	f, d := newDeletionFixture(t)
	f.auth.Mu.Lock()
	f.auth.UsersByID[f.buyer.ID].Role = db.RoleMediator
	f.auth.Mu.Unlock()
	if _, err := d.Check(f.ctx, f.buyer.ID); !errors.Is(err, ErrDeletionStaff) {
		t.Fatalf("staff Check = %v", err)
	}
}

func TestAccountDeletionCodeChecks(t *testing.T) {
	f, d := newDeletionFixture(t)
	email, code, err := d.Request(f.ctx, f.buyer.ID)
	if err != nil || email != "buyer@example.com" || len(code) != 6 {
		t.Fatalf("Request = %q %q %v", email, code, err)
	}
	wrong := "000000"
	if wrong == code {
		wrong = "111111"
	}
	if _, err := d.Confirm(f.ctx, f.buyer.ID, wrong, ""); !errors.Is(err, ErrDeletionCode) {
		t.Fatalf("wrong code = %v", err)
	}
	for i := 0; i < accountDeletionMaxAttempts; i++ {
		_, err = d.Confirm(f.ctx, f.buyer.ID, wrong, "")
	}
	if !errors.Is(err, ErrDeletionNotFound) {
		t.Fatalf("after too many tries = %v", err)
	}
	if _, err := d.Confirm(f.ctx, f.buyer.ID, code, ""); !errors.Is(err, ErrDeletionNotFound) {
		t.Fatal("the right code worked after the request was used up")
	}
	if u, _ := f.auth.GetUserByID(f.ctx, f.buyer.ID); u.DeletedAt != nil {
		t.Fatal("account deleted without a valid code")
	}
}

func TestAccountDeletionErasesAndKeeps(t *testing.T) {
	f, d := newDeletionFixture(t)
	settled := f.addOrder(db.EscrowStateCompleted)
	live := f.addListing(db.ListingLive)
	sold := f.addListing(db.ListingSold)
	account := f.addAccount()
	f.auth.Mu.Lock()
	f.auth.GoogleAccounts["google-sub-1"] = f.seller.ID
	f.auth.UsersByID[f.seller.ID].Phone = "+2348000000001"
	f.auth.Mu.Unlock()
	f.listings.Mu.Lock()
	f.listings.SavedListings[f.seller.ID] = map[uuid.UUID]time.Time{uuid.New(): time.Now()}
	f.listings.Mu.Unlock()
	if _, _, err := f.auth.Login(f.ctx, "seller@example.com", "test-pass-123", "test", "127.0.0.1"); err != nil {
		t.Fatal(err)
	}

	_, code, err := d.Request(f.ctx, f.seller.ID)
	if err != nil {
		t.Fatal(err)
	}
	gone, err := d.Confirm(f.ctx, f.seller.ID, code, "")
	if err != nil {
		t.Fatal(err)
	}
	if gone.Email != "seller@example.com" || gone.Name != "Ada Obi" {
		t.Errorf("DeletedAccount = %+v", gone)
	}

	f.auth.Mu.RLock()
	u := f.auth.UsersByID[f.seller.ID]
	if u.DeletedAt == nil || u.Name != deletedUserName || u.Phone != "" || u.Email == "seller@example.com" {
		t.Errorf("user not erased: %+v", u)
	}
	if u.LegalName == "" {
		t.Error("verified legal name was erased; it's kept for the law")
	}
	if _, ok := f.auth.UsersByEmail["seller@example.com"]; ok {
		t.Error("old email still signs in")
	}
	if _, ok := f.auth.GoogleAccounts["google-sub-1"]; ok {
		t.Error("Google link kept")
	}
	if len(f.auth.UserSessions[f.seller.ID]) != 0 {
		t.Error("sessions kept")
	}
	f.auth.Mu.RUnlock()
	if _, _, err := f.auth.Login(f.ctx, "seller@example.com", "test-pass-123", "test", "127.0.0.1"); err == nil {
		t.Error("deleted account can still sign in")
	}

	f.listings.Mu.RLock()
	if l := f.listings.ListingsByID[live]; l.DeletedAt == nil || l.Status != db.ListingRemoved {
		t.Errorf("live listing not taken down: %s", l.Status)
	}
	if l := f.listings.ListingsByID[sold]; l.DeletedAt != nil {
		t.Error("sold listing removed; its order points at it")
	}
	if len(f.listings.SavedListings[f.seller.ID]) != 0 {
		t.Error("saved items kept")
	}
	f.listings.Mu.RUnlock()

	f.payments.mu.RLock()
	if len(f.payments.paymentMethods[f.seller.ID]) != 0 {
		t.Error("payout bank account kept")
	}
	if _, ok := f.payments.recipientCodes[account.ID]; ok {
		t.Error("Paystack recipient kept")
	}
	f.payments.mu.RUnlock()

	f.orders.Mu.RLock()
	if _, ok := f.orders.OrdersByID[settled]; !ok {
		t.Error("past order removed")
	}
	f.orders.Mu.RUnlock()

	// The same email can sign up again as a new account.
	again, err := f.auth.SignUp(f.ctx, SignUpInput{Email: "seller@example.com", Password: "test-pass-456", Name: "Ada Again"})
	if err != nil || again.ID == f.seller.ID {
		t.Fatalf("sign up again = %+v, %v", again, err)
	}
	if _, err := d.Check(f.ctx, f.seller.ID); !errors.Is(err, ErrDeletionNoAccount) {
		t.Errorf("deleting twice = %v", err)
	}
}
