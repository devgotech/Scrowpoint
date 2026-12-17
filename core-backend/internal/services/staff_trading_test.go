package services

import (
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

var staffRoles = []db.UserRole{db.RoleAdmin, db.RoleMediator, db.RoleSeniorMediator, db.RoleSupport}

func (f *rewardFixture) staff(role db.UserRole) *db.User {
	return f.user("Staff "+string(role), func(u *db.User) {
		u.Role = role
		u.KYCStatus = db.KYCApproved
	})
}

func TestStaffCannotBuy(t *testing.T) {
	for _, role := range staffRoles {
		f := newRewardFixture(t)
		staff := f.staff(role)
		listing := &db.Listing{ID: uuid.New(), SellerID: f.seller.ID, Brand: "Apple", Model: "iPhone",
			Price: 100000, Currency: "NGN", Status: db.ListingLive}
		f.listings.ListingsByID[listing.ID] = listing
		_, err := f.orders.CreateOrder(f.ctx, staff.ID, CreateOrderInput{ListingID: listing.ID, DeliveryAddress: testShipTo()})
		if !errors.Is(err, ErrStaffCannotTrade) {
			t.Fatalf("%s CreateOrder err = %v, want ErrStaffCannotTrade", role, err)
		}
	}
	// A customer still can.
	f := newRewardFixture(t)
	buyer := f.user("Buyer Bo", nil)
	if order := f.buy(buyer, 100000); order == nil {
		t.Fatal("customer could not buy")
	}
}

func TestStaffCannotSell(t *testing.T) {
	for _, role := range staffRoles {
		f := newRewardFixture(t)
		staff := f.staff(role)
		if _, err := f.listings.GetOrCreateDraft(f.ctx, staff.ID); !errors.Is(err, ErrStaffCannotTrade) {
			t.Fatalf("%s GetOrCreateDraft err = %v", role, err)
		}
		if _, err := f.listings.UpdateDraft(f.ctx, staff.ID, DraftListingInput{}); !errors.Is(err, ErrStaffCannotTrade) {
			t.Fatalf("%s UpdateDraft err = %v", role, err)
		}
		if _, err := f.listings.PublishListing(f.ctx, staff.ID); !errors.Is(err, ErrStaffCannotTrade) {
			t.Fatalf("%s PublishListing err = %v", role, err)
		}
		if _, err := f.listings.AddDraftMedia(f.ctx, staff.ID, MediaUploadInput{MediaURL: "x"}); !errors.Is(err, ErrStaffCannotTrade) {
			t.Fatalf("%s AddDraftMedia err = %v", role, err)
		}
	}
	f := newRewardFixture(t)
	if _, err := f.listings.GetOrCreateDraft(f.ctx, f.seller.ID); err != nil {
		t.Fatalf("customer draft refused: %v", err)
	}
}

func TestStaffCannotAddPayoutAccountOrBePaid(t *testing.T) {
	f := newRewardFixture(t)
	staff := f.staff(db.RoleAdmin)
	_, err := f.payments.AddPayoutAccount(f.ctx, staff.ID, AddPayoutAccountInput{AccountNumber: "0123456789", BankCode: "058"})
	if !errors.Is(err, ErrStaffCannotTrade) {
		t.Fatalf("AddPayoutAccount err = %v, want ErrStaffCannotTrade", err)
	}
	if target := f.payments.payoutTargetFor(f.ctx, staff.ID, time.Now()); target.reason != reasonStaffAccount || target.method.ID != uuid.Nil {
		t.Fatalf("payout target for staff = %+v, want held as a staff account", target)
	}
}

func TestStaffCannotStartIdentityCheck(t *testing.T) {
	f := newRewardFixture(t)
	staff := f.user("Staff Sam", func(u *db.User) { u.Role = db.RoleSupport })
	kyc := NewKYCService(f.auth, nil)
	if _, err := kyc.StartSmileIDSession(f.ctx, staff.ID, "", "", ""); !errors.Is(err, ErrStaffNoIdentityCheck) {
		t.Fatalf("StartSmileIDSession err = %v", err)
	}
	if _, err := kyc.SubmitKYC(f.ctx, staff.ID, KYCSubmitInput{IDType: "NIN", IDNumber: "12345678901"}); !errors.Is(err, ErrStaffNoIdentityCheck) {
		t.Fatalf("SubmitKYC err = %v", err)
	}
}

func TestStaffGetNoReferralCodeOrFoundingPlace(t *testing.T) {
	auth, waitlist, founding := foundingFixture(t)
	ctx := t.Context()
	user, err := auth.SignUp(ctx, SignUpInput{Email: "mod@example.com", Password: "test-pass-123", Name: "Mo Dera"})
	if err != nil {
		t.Fatal(err)
	}
	auth.Mu.Lock()
	user.Role = db.RoleMediator
	auth.Mu.Unlock()
	_, _ = waitlist.JoinWaitlist(ctx, WaitlistSignupInput{FullName: "Mo Dera", Email: "mod@example.com"})
	waitlist.InviteEntries(ctx, 0, nil, time.Now())
	if _, err := founding.Status(ctx, user.ID); !errors.Is(err, ErrStaffNoRewards) {
		t.Fatalf("Status err = %v", err)
	}
	if _, err := founding.Claim(ctx, user.ID, ReferralClaimInput{}, time.Now()); !errors.Is(err, ErrStaffNoRewards) {
		t.Fatalf("Claim err = %v", err)
	}
	auth.Mu.RLock()
	defer auth.Mu.RUnlock()
	if user.ReferralCode != "" || user.FoundingMemberSince != nil {
		t.Fatalf("staff account got a code or founding place: %+v", user)
	}
}

func TestStaffGetNoFeeCredit(t *testing.T) {
	f := newRewardFixture(t)
	staff := f.staff(db.RoleAdmin)
	friend := f.user("Friend Fay", nil)
	order := db.Order{ID: uuid.New()}
	if f.rewards.earn(*staff, *friend, order, time.Now()) {
		t.Fatal("credit was earned by a staff account")
	}
	if got := f.balance(staff.ID); got != 0 {
		t.Fatalf("staff balance = %v, want 0", got)
	}
	if reason := f.rewards.rewardBlocked(f.ctx, *staff, *friend, order); reason == "" {
		t.Fatal("reward to a staff referrer was not blocked")
	}
	// A customer referrer still earns.
	ref := f.user("Referrer Rae", nil)
	if !f.rewards.earn(*ref, *friend, order, time.Now()) {
		t.Fatal("customer referrer did not earn")
	}
}

func TestClearStaffPerksCleansStaffOnlyAndIsIdempotent(t *testing.T) {
	f := newRewardFixture(t)
	now := time.Now()
	since := now.Add(-24 * time.Hour)
	staffA := f.user("Staff A", func(u *db.User) { u.Role = db.RoleAdmin; u.FoundingMemberSince = &since; u.ReferralCode = "SP-ADM1234" })
	staffB := f.user("Staff B", func(u *db.User) { u.Role = db.RoleSupport; u.ReferralCode = "SP-SUP1234" })
	staffC := f.user("Staff C", func(u *db.User) { u.Role = db.RoleMediator })
	customer := f.user("Customer Cy", func(u *db.User) { u.FoundingMemberSince = &since; u.ReferralCode = "SP-CUS1234" })
	f.grant(staffA.ID, 2000, now)
	f.grant(staffC.ID, 500, now)
	f.grant(customer.ID, 2000, now)

	got := ClearStaffPerks(f.auth, f.rewards, now)
	if got != (StaffCleanup{Founding: 1, Codes: 2, Credit: 2}) {
		t.Fatalf("cleanup = %+v", got)
	}
	f.auth.Mu.RLock()
	if staffA.FoundingMemberSince != nil || staffA.ReferralCode != "" || staffB.ReferralCode != "" {
		t.Fatal("staff perks not cleared")
	}
	if customer.FoundingMemberSince == nil || customer.ReferralCode != "SP-CUS1234" {
		t.Fatal("customer was touched")
	}
	f.auth.Mu.RUnlock()
	if f.balance(staffA.ID) != 0 || f.balance(staffC.ID) != 0 {
		t.Fatal("staff credit not cancelled")
	}
	if f.balance(customer.ID) != 2000 {
		t.Fatalf("customer credit = %v, want 2000", f.balance(customer.ID))
	}

	entries := len(f.rewards.Balance(staffA.ID, now).Entries)
	if again := ClearStaffPerks(f.auth, f.rewards, now); again != (StaffCleanup{}) {
		t.Fatalf("second run changed things: %+v", again)
	}
	if len(f.rewards.Balance(staffA.ID, now).Entries) != entries {
		t.Fatal("second run added ledger entries")
	}
}

func TestChangeRoleToStaffClearsPerks(t *testing.T) {
	f := newRewardFixture(t)
	now := time.Now()
	since := now.Add(-time.Hour)
	user := f.user("Soon Staff", func(u *db.User) { u.FoundingMemberSince = &since; u.ReferralCode = "SP-SOO1234" })
	f.grant(user.ID, 2000, now)
	f.auth.OnBecameStaff = func(id uuid.UUID) { f.rewards.ClearStaffCredit(id, now) }

	updated, err := f.auth.ChangeRole(user.ID, db.RoleMediator)
	if err != nil {
		t.Fatal(err)
	}
	if updated.Role != db.RoleMediator || updated.FoundingMemberSince != nil || updated.ReferralCode != "" {
		t.Fatalf("after promotion: %+v", updated)
	}
	if f.balance(user.ID) != 0 {
		t.Fatalf("credit left after promotion: %v", f.balance(user.ID))
	}

	// Moving between customer roles keeps perks.
	other := f.user("Seller Sue", func(u *db.User) { u.ReferralCode = "SP-SEL1234" })
	if _, err := f.auth.ChangeRole(other.ID, db.RoleSeller); err != nil {
		t.Fatal(err)
	}
	f.auth.Mu.RLock()
	defer f.auth.Mu.RUnlock()
	if other.ReferralCode != "SP-SEL1234" {
		t.Fatal("customer role change cleared the code")
	}
}

func TestStaffQuoteHasNoDiscountOrCredit(t *testing.T) {
	f := newRewardFixture(t)
	now := time.Now()
	since := now.Add(-time.Hour)
	staff := f.user("Staff Quote", func(u *db.User) { u.Role = db.RoleAdmin; u.FoundingMemberSince = &since })
	f.grant(staff.ID, 2000, now)
	base := db.EscrowQuote{PlatformFee: 5000, ItemPrice: 100000}
	q := f.rewards.PreviewQuote(*staff, nil, base, now)
	if q.PlatformFee != 5000 || q.FeeBeforeDiscount != 5000 {
		t.Fatalf("staff quote = %+v, want the full fee", q)
	}
}
