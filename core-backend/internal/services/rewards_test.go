package services

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

type rewardFixture struct {
	t        *testing.T
	ctx      context.Context
	auth     *AuthService
	listings *ListingService
	orders   *OrderService
	payments *PaymentService
	rewards  *RewardService
	events   *eventRecorder
	seller   *db.User
	n        int
}

func newRewardFixture(t *testing.T) *rewardFixture {
	t.Helper()
	auth := NewAuthService()
	listings := NewListingService(auth)
	orders := NewOrderService(listings, auth)
	escrow := NewEscrowService(orders, auth)
	payments := NewPaymentService("sk_test_x", escrow, orders, auth, PaymentServiceConfig{})
	founding := NewFoundingService(auth, NewWaitlistService())
	kyc := NewKYCService(auth, nil)
	rewards := NewRewardService(auth, orders, founding, kyc, payments)
	orders.SetPricer(rewards)
	events, rec := NewEvents(), &eventRecorder{}
	events.Listen(rec.listen)
	rewards.SetEvents(events)
	f := &rewardFixture{t: t, ctx: context.Background(), auth: auth, listings: listings, orders: orders,
		payments: payments, rewards: rewards, events: rec}
	f.seller = f.user("Seller Sam", nil)
	return f
}

// user signs someone up and lets edit change their account.
func (f *rewardFixture) user(name string, edit func(u *db.User)) *db.User {
	f.t.Helper()
	f.n++
	u, err := f.auth.SignUp(f.ctx, SignUpInput{
		Email: fmt.Sprintf("user%d@example.com", f.n), Password: "test-pass-123", Name: name,
		Phone: fmt.Sprintf("+23480300000%02d", f.n),
	})
	if err != nil {
		f.t.Fatalf("SignUp: %v", err)
	}
	f.auth.Mu.Lock()
	stored := f.auth.UsersByID[u.ID]
	if edit != nil {
		edit(stored)
	}
	f.auth.Mu.Unlock()
	return stored
}

// buy creates an order for a new live listing at price.
func (f *rewardFixture) buy(buyer *db.User, price float64) *db.Order {
	f.t.Helper()
	listing := &db.Listing{ID: uuid.New(), SellerID: f.seller.ID, Brand: "Apple", Model: "iPhone",
		Price: price, Currency: "NGN", Status: db.ListingLive}
	f.listings.ListingsByID[listing.ID] = listing
	order, err := f.orders.CreateOrder(f.ctx, buyer.ID, CreateOrderInput{ListingID: listing.ID, DeliveryAddress: testShipTo()})
	if err != nil {
		f.t.Fatalf("CreateOrder: %v", err)
	}
	return order
}

func (f *rewardFixture) setOrder(id uuid.UUID, edit func(o *db.Order)) {
	f.orders.Mu.Lock()
	edit(f.orders.OrdersByID[id])
	f.orders.Mu.Unlock()
}

func (f *rewardFixture) complete(id uuid.UUID, at time.Time) {
	f.setOrder(id, func(o *db.Order) {
		o.EscrowState = db.EscrowStateCompleted
		o.CompletedAt = &at
	})
}

// grant gives userID an earned credit lot.
func (f *rewardFixture) grant(userID uuid.UUID, amount float64, earned time.Time) {
	f.rewards.mu.Lock()
	defer f.rewards.mu.Unlock()
	id := uuid.New()
	exp := creditExpiry(earned)
	f.rewards.entries[userID] = append(f.rewards.entries[userID], &CreditEntry{
		ID: id, UserID: userID, Kind: CreditEarn, Amount: amount, LotID: id, ExpiresAt: &exp, CreatedAt: earned,
	})
}

func (f *rewardFixture) balance(userID uuid.UUID) float64 {
	return f.rewards.Balance(userID, time.Now()).Balance
}

func checkFees(t *testing.T, o *db.Order, before, discount float64, kind string, credit, fee float64) {
	t.Helper()
	if o.FeeBeforeDiscount != before || o.FeeDiscount != discount || o.FeeDiscountKind != kind ||
		o.FeeCreditUsed != credit || o.PlatformFee != fee || o.TotalAmount != o.ItemPrice+fee+o.GatewayFee {
		t.Fatalf("fees = before %.2f discount %.2f (%q) credit %.2f fee %.2f total %.2f; want before %.2f discount %.2f (%q) credit %.2f fee %.2f",
			o.FeeBeforeDiscount, o.FeeDiscount, o.FeeDiscountKind, o.FeeCreditUsed, o.PlatformFee, o.TotalAmount,
			before, discount, kind, credit, fee)
	}
}

func since(d time.Duration) *time.Time {
	t := time.Now().Add(-d)
	return &t
}

func TestFoundingMemberFirstPurchaseIsFeeFreeUpToCap(t *testing.T) {
	f := newRewardFixture(t)
	small := f.user("Ada Founder", func(u *db.User) { u.FoundingMemberSince = since(24 * time.Hour) })
	// ₦40,000 at 5% is a ₦2,000 fee: all of it waived.
	checkFees(t, f.buy(small, 40000), 2000, 2000, DiscountFounding, 0, 0)
	// The second purchase pays the full fee.
	checkFees(t, f.buy(small, 40000), 2000, 0, "", 0, 2000)

	big := f.user("Bola Founder", func(u *db.User) { u.FoundingMemberSince = since(24 * time.Hour) })
	// ₦400,000 at 2.5% is ₦10,000: ₦3,000 waived.
	checkFees(t, f.buy(big, 400000), 10000, 3000, DiscountFounding, 0, 7000)
}

func TestFriendDiscountIsHalfTheFeeCappedAndNotCombined(t *testing.T) {
	f := newRewardFixture(t)
	friend := f.user("Chi Friend", func(u *db.User) { u.ReferredByCode = "ADA-1234" })
	checkFees(t, f.buy(friend, 40000), 2000, 1000, DiscountReferral, 0, 1000)

	bigFriend := f.user("Dayo Friend", func(u *db.User) { u.ReferredByCode = "ADA-1234" })
	checkFees(t, f.buy(bigFriend, 400000), 10000, 3000, DiscountReferral, 0, 7000)

	// A founding member who was also referred gets the founding waiver only.
	both := f.user("Efe Both", func(u *db.User) {
		u.FoundingMemberSince = since(24 * time.Hour)
		u.ReferredByCode = "ADA-1234"
	})
	checkFees(t, f.buy(both, 40000), 2000, 2000, DiscountFounding, 0, 0)

	// After the 90-day founding window, the friend discount applies instead.
	late := f.user("Femi Late", func(u *db.User) {
		u.FoundingMemberSince = since(100 * 24 * time.Hour)
		u.ReferredByCode = "ADA-1234"
	})
	checkFees(t, f.buy(late, 40000), 2000, 1000, DiscountReferral, 0, 1000)

	plain := f.user("Gbenga Plain", nil)
	checkFees(t, f.buy(plain, 40000), 2000, 0, "", 0, 2000)
}

func TestRefundedOrExpiredCheckoutDoesNotUseUpFirstPurchase(t *testing.T) {
	f := newRewardFixture(t)
	friend := f.user("Chi Friend", func(u *db.User) { u.ReferredByCode = "ADA-1234" })
	first := f.buy(friend, 40000)
	f.setOrder(first.ID, func(o *db.Order) { o.EscrowState = db.EscrowStateRefunded })
	checkFees(t, f.buy(friend, 40000), 2000, 1000, DiscountReferral, 0, 1000)

	other := f.user("Dayo Friend", func(u *db.User) { u.ReferredByCode = "ADA-1234" })
	stale := f.buy(other, 40000)
	f.setOrder(stale.ID, func(o *db.Order) { o.CreatedAt = time.Now().Add(-25 * time.Hour) })
	checkFees(t, f.buy(other, 40000), 2000, 1000, DiscountReferral, 0, 1000)
}

func TestCreditComesOffTheFeeAfterTheDiscountAndNeverBelowZero(t *testing.T) {
	f := newRewardFixture(t)
	buyer := f.user("Ada Buyer", nil)
	f.buy(buyer, 40000) // first purchase used up (no discount anyway)
	f.grant(buyer.ID, 1500, time.Now())
	checkFees(t, f.buy(buyer, 40000), 2000, 0, "", 1500, 500)
	if got := f.balance(buyer.ID); got != 0 {
		t.Fatalf("balance after spending = %.2f, want 0", got)
	}

	f.grant(buyer.ID, 5000, time.Now())
	checkFees(t, f.buy(buyer, 40000), 2000, 0, "", 2000, 0)
	if got := f.balance(buyer.ID); got != 3000 {
		t.Fatalf("balance = %.2f, want 3000 left", got)
	}

	// With a friend discount, credit covers what's left of the fee.
	friend := f.user("Chi Friend", func(u *db.User) { u.ReferredByCode = "ADA-1234" })
	f.grant(friend.ID, 2000, time.Now())
	checkFees(t, f.buy(friend, 40000), 2000, 1000, DiscountReferral, 1000, 0)
	if got := f.balance(friend.ID); got != 1000 {
		t.Fatalf("friend balance = %.2f, want 1000", got)
	}
}

func TestCreditIsUsedSoonestExpiryFirst(t *testing.T) {
	f := newRewardFixture(t)
	buyer := f.user("Ada Buyer", nil)
	f.buy(buyer, 40000)
	f.grant(buyer.ID, 2000, time.Now().Add(-24*time.Hour))    // newer: expires later
	f.grant(buyer.ID, 2000, time.Now().Add(-90*24*time.Hour)) // older: expires sooner
	f.buy(buyer, 30000)                                       // ₦1,500 fee
	bal := f.rewards.Balance(buyer.ID, time.Now())
	if bal.Balance != 2500 || bal.NextExpiryAmount != 500 {
		t.Fatalf("balance %.2f, next expiry amount %.2f; want 2500 with 500 expiring first", bal.Balance, bal.NextExpiryAmount)
	}
}

func TestSweepReturnsCreditFromRefundedAndExpiredCheckouts(t *testing.T) {
	f := newRewardFixture(t)
	buyer := f.user("Ada Buyer", nil)
	f.buy(buyer, 40000)
	f.grant(buyer.ID, 4000, time.Now())
	refunded := f.buy(buyer, 40000)
	abandoned := f.buy(buyer, 40000)
	if got := f.balance(buyer.ID); got != 0 {
		t.Fatalf("balance with two orders holding credit = %.2f, want 0", got)
	}

	f.setOrder(refunded.ID, func(o *db.Order) { o.EscrowState = db.EscrowStateRefunded })
	f.setOrder(abandoned.ID, func(o *db.Order) { o.CreatedAt = time.Now().Add(-25 * time.Hour) })
	if !f.rewards.Sweep(f.ctx, time.Now()) {
		t.Fatal("sweep reported no change")
	}
	if got := f.balance(buyer.ID); got != 4000 {
		t.Fatalf("balance after returns = %.2f, want 4000", got)
	}
	if f.rewards.Sweep(f.ctx, time.Now()) {
		t.Fatal("second sweep changed something; returns must happen once")
	}
	if got := f.balance(buyer.ID); got != 4000 {
		t.Fatalf("balance after second sweep = %.2f, want 4000", got)
	}

	// The abandoned checkout can no longer be paid.
	if _, err := f.payments.InitializePaystackTransaction(f.ctx, abandoned.ID, buyer.ID); !errors.Is(err, ErrCheckoutExpired) {
		t.Fatalf("paying an expired checkout: err = %v, want ErrCheckoutExpired", err)
	}
}

func TestUnpaidCheckoutWithoutRewardsNeverExpires(t *testing.T) {
	o := db.Order{EscrowState: db.EscrowStateCreated, CreatedAt: time.Now().Add(-48 * time.Hour), PlatformFee: 2000}
	if OrderCheckoutExpired(o, time.Now()) {
		t.Fatal("an order with no discount or credit expired")
	}
	o.FeeDiscount = 1000
	if !OrderCheckoutExpired(o, time.Now()) {
		t.Fatal("a discounted unpaid order past 24h did not expire")
	}
	o.EscrowState = db.EscrowStateFundsHeld
	if OrderCheckoutExpired(o, time.Now()) {
		t.Fatal("a paid order expired")
	}
}

func TestSweepExpiresCreditAfterSixMonths(t *testing.T) {
	f := newRewardFixture(t)
	buyer := f.user("Ada Buyer", nil)
	f.grant(buyer.ID, 2000, time.Now().AddDate(0, -7, 0))
	f.grant(buyer.ID, 2000, time.Now().AddDate(0, -1, 0))
	if got := f.balance(buyer.ID); got != 2000 {
		t.Fatalf("balance = %.2f, want only the unexpired 2000", got)
	}
	f.rewards.Sweep(f.ctx, time.Now())
	f.rewards.Sweep(f.ctx, time.Now())
	expired := 0
	for _, e := range f.rewards.Balance(buyer.ID, time.Now()).Entries {
		if e.Kind == CreditExpire {
			expired++
			if e.Amount != -2000 {
				t.Errorf("expire entry amount = %.2f, want -2000", e.Amount)
			}
		}
	}
	if expired != 1 {
		t.Fatalf("expire entries = %d, want 1", expired)
	}
}

// referral sets up a referrer and a verified friend whose first purchase
// completed.
func (f *rewardFixture) referral(edit func(referrer, friend *db.User)) (*db.User, *db.User, *db.Order) {
	referrer := f.user("Ada Referrer", func(u *db.User) { u.ReferralCode = "ADA-" + uuid.NewString()[:6] })
	friend := f.user("Tunde Friend", func(u *db.User) {
		u.ReferredByCode = referrer.ReferralCode
		u.KYCStatus = db.KYCApproved
	})
	if edit != nil {
		f.auth.Mu.Lock()
		edit(referrer, friend)
		f.auth.Mu.Unlock()
	}
	order := f.buy(friend, 40000)
	f.complete(order.ID, time.Now())
	return referrer, friend, order
}

func TestReferrerEarnsCreditOnceWhenFriendsFirstPurchaseCompletes(t *testing.T) {
	f := newRewardFixture(t)
	referrer, friend, _ := f.referral(nil)
	f.rewards.Sweep(f.ctx, time.Now())
	f.rewards.Sweep(f.ctx, time.Now())

	bal := f.rewards.Balance(referrer.ID, time.Now())
	if bal.Balance != ReferrerCredit || bal.RewardedFriends != 1 || bal.NextExpiry == nil {
		t.Fatalf("referrer balance = %+v, want one ₦2,000 reward with an expiry", bal)
	}
	if want := time.Now().AddDate(0, 6, 0); bal.NextExpiry.Sub(want).Abs() > time.Minute {
		t.Errorf("expiry = %v, want about %v", bal.NextExpiry, want)
	}
	if got := f.balance(friend.ID); got != 0 {
		t.Errorf("friend got credit %.2f; only the referrer earns", got)
	}
	f.events.mu.Lock()
	defer f.events.mu.Unlock()
	if len(f.events.events) != 1 {
		t.Fatalf("events = %d, want 1", len(f.events.events))
	}
	ev := f.events.events[0]
	if ev.Kind != EventReferralRewarded || ev.UserID != referrer.ID || ev.FriendName != "Tunde" || ev.Amount != ReferrerCredit || ev.ExpiresAt == nil {
		t.Errorf("event = %+v", ev)
	}
}

func TestNoRewardUntilThePurchaseCompletesAndTheFriendIsVerified(t *testing.T) {
	f := newRewardFixture(t)
	referrer := f.user("Ada Referrer", func(u *db.User) { u.ReferralCode = "ADA-777" })
	friend := f.user("Tunde Friend", func(u *db.User) { u.ReferredByCode = "ADA-777" })
	order := f.buy(friend, 40000)
	f.setOrder(order.ID, func(o *db.Order) { o.EscrowState = db.EscrowStateFundsHeld })
	f.rewards.Sweep(f.ctx, time.Now())
	if got := f.balance(referrer.ID); got != 0 {
		t.Fatalf("rewarded before completion: %.2f", got)
	}
	f.complete(order.ID, time.Now())
	f.rewards.Sweep(f.ctx, time.Now())
	if got := f.balance(referrer.ID); got != 0 {
		t.Fatalf("rewarded before the friend was verified: %.2f", got)
	}
	f.auth.Mu.Lock()
	friend.KYCStatus = db.KYCApproved
	f.auth.Mu.Unlock()
	f.rewards.Sweep(f.ctx, time.Now())
	if got := f.balance(referrer.ID); got != ReferrerCredit {
		t.Fatalf("balance after verification = %.2f, want %.0f", got, ReferrerCredit)
	}
}

func TestReferralAbuseRulesBlockTheReward(t *testing.T) {
	cases := map[string]func(f *rewardFixture, referrer, friend *db.User){
		"same phone": func(_ *rewardFixture, referrer, friend *db.User) {
			referrer.Phone, friend.Phone = "+2348031234567", "0803 123 4567"
		},
		"same email":         func(_ *rewardFixture, referrer, friend *db.User) { friend.Email = " " + referrer.Email },
		"suspended referrer": func(_ *rewardFixture, referrer, _ *db.User) { referrer.IsSuspended = true },
		"referrer sold it":   func(f *rewardFixture, referrer, _ *db.User) { f.seller = referrer },
		"same payout account": func(f *rewardFixture, referrer, friend *db.User) {
			for _, id := range []uuid.UUID{referrer.ID, friend.ID} {
				f.payments.paymentMethods[id] = append(f.payments.paymentMethods[id], &db.SavedPaymentMethod{
					ID: uuid.New(), UserID: id, Type: db.PaymentMethodTypeBank, BankCode: "058",
					BankName: "GTBank", AccountNumberLast4: "4321", AccountName: "ADA  OBI",
				})
			}
		},
	}
	for name, edit := range cases {
		t.Run(name, func(t *testing.T) {
			f := newRewardFixture(t)
			referrer, _, _ := f.referral(func(referrer, friend *db.User) { edit(f, referrer, friend) })
			f.rewards.Sweep(f.ctx, time.Now())
			if got := f.balance(referrer.ID); got != 0 {
				t.Fatalf("rewarded %.2f despite %s", got, name)
			}
		})
	}
}

func TestReferrerRewardsStopAtTheCap(t *testing.T) {
	f := newRewardFixture(t)
	referrer := f.user("Ada Referrer", func(u *db.User) { u.ReferralCode = "ADA-CAP" })
	for i := 0; i < ReferrerRewardCap+2; i++ {
		friend := f.user(fmt.Sprintf("Friend%d Person", i), func(u *db.User) {
			u.ReferredByCode = "ADA-CAP"
			u.KYCStatus = db.KYCApproved
		})
		f.complete(f.buy(friend, 40000).ID, time.Now())
	}
	f.rewards.Sweep(f.ctx, time.Now())
	f.rewards.Sweep(f.ctx, time.Now())
	bal := f.rewards.Balance(referrer.ID, time.Now())
	if bal.RewardedFriends != ReferrerRewardCap || bal.Balance != ReferrerCredit*ReferrerRewardCap {
		t.Fatalf("rewarded %d friends, balance %.2f; want the cap of %d", bal.RewardedFriends, bal.Balance, ReferrerRewardCap)
	}
}

func TestTwoCheckoutsAtOnceGetOneFirstPurchaseDiscountAndNoDoubleSpend(t *testing.T) {
	f := newRewardFixture(t)
	friend := f.user("Chi Friend", func(u *db.User) { u.ReferredByCode = "ADA-1234" })
	f.grant(friend.ID, 1500, time.Now())
	listings := make([]*db.Listing, 8)
	for i := range listings {
		listings[i] = &db.Listing{ID: uuid.New(), SellerID: f.seller.ID, Price: 40000, Currency: "NGN", Status: db.ListingLive}
		f.listings.ListingsByID[listings[i].ID] = listings[i]
	}
	var wg sync.WaitGroup
	results := make([]*db.Order, len(listings))
	for i, l := range listings {
		wg.Add(1)
		go func(i int, id uuid.UUID) {
			defer wg.Done()
			o, err := f.orders.CreateOrder(f.ctx, friend.ID, CreateOrderInput{ListingID: id, DeliveryAddress: testShipTo()})
			if err != nil {
				t.Errorf("CreateOrder: %v", err)
				return
			}
			results[i] = o
		}(i, l.ID)
	}
	wg.Wait()
	discounted, credit := 0, 0.0
	for _, o := range results {
		if o == nil {
			continue
		}
		if o.FeeDiscount > 0 {
			discounted++
		}
		credit += o.FeeCreditUsed
	}
	if discounted != 1 || credit != 1500 {
		t.Fatalf("discounted orders = %d, credit used = %.2f; want 1 and 1500", discounted, credit)
	}
	if got := f.balance(friend.ID); got != 0 {
		t.Fatalf("balance = %.2f, want 0", got)
	}
}

func TestCancelCreditNeedsAReason(t *testing.T) {
	f := newRewardFixture(t)
	buyer := f.user("Ada Buyer", nil)
	admin := uuid.New()
	f.grant(buyer.ID, 2000, time.Now())
	f.grant(buyer.ID, 2000, time.Now())
	if _, err := f.rewards.CancelCredit(buyer.ID, admin, "  ", time.Now()); !errors.Is(err, ErrCancelReasonRequired) {
		t.Fatalf("err = %v, want ErrCancelReasonRequired", err)
	}
	if _, err := f.rewards.CancelCredit(buyer.ID, buyer.ID, "Fake accounts", time.Now()); !errors.Is(err, ErrSelfReview) {
		t.Fatalf("cancelling your own credit = %v, want the self-review refusal", err)
	}
	if got := f.balance(buyer.ID); got != 4000 {
		t.Fatalf("balance = %.2f after a refused cancel, want 4000", got)
	}
	got, err := f.rewards.CancelCredit(buyer.ID, admin, "Fake accounts", time.Now())
	if err != nil || got != 4000 {
		t.Fatalf("cancelled %.2f, err %v; want 4000", got, err)
	}
	if bal := f.balance(buyer.ID); bal != 0 {
		t.Fatalf("balance after cancel = %.2f", bal)
	}
	for _, e := range f.rewards.Balance(buyer.ID, time.Now()).Entries {
		if e.Kind == CreditCancel && (e.CreatedBy == nil || *e.CreatedBy != admin || e.Reason != "Fake accounts") {
			t.Errorf("cancel entry missing who or why: %+v", e)
		}
	}
}

func TestRewardsSummaryAddsUpTheMonth(t *testing.T) {
	f := newRewardFixture(t)
	founder := f.user("Ada Founder", func(u *db.User) { u.FoundingMemberSince = since(time.Hour) })
	friend := f.user("Chi Friend", func(u *db.User) { u.ReferredByCode = "ADA-1234" })
	plain := f.user("Gbenga Plain", nil)
	f.buy(plain, 40000)
	f.grant(plain.ID, 500, time.Now())
	now := time.Now()
	for _, o := range []*db.Order{f.buy(founder, 40000), f.buy(friend, 40000), f.buy(plain, 40000)} {
		f.complete(o.ID, now)
	}
	s := f.rewards.Summary(now)
	// Fees: 0 + 1000 + 1500. Rewards: 2000 + 1000 + 500 = 3500 of 6000.
	if s.CompletedOrders != 3 || s.FeesCollected != 2500 || s.FoundingWaivers != 2000 ||
		s.FriendDiscounts != 1000 || s.CreditUsed != 500 || s.TotalRewards != 3500 || !s.OverBudget {
		t.Fatalf("summary = %+v", s)
	}
	if s.RewardsShare < 58.3 || s.RewardsShare > 58.4 {
		t.Errorf("share = %.2f%%, want about 58.33%%", s.RewardsShare)
	}
	if other := f.rewards.Summary(now.AddDate(0, -2, 0)); other.CompletedOrders != 0 {
		t.Errorf("another month counted %d orders", other.CompletedOrders)
	}
}

func TestRewardLedgerSurvivesSaveAndRestore(t *testing.T) {
	f := newRewardFixture(t)
	buyer := f.user("Ada Buyer", nil)
	f.grant(buyer.ID, 2000, time.Now())
	payload, err := json.Marshal(f.rewards.exportState())
	if err != nil {
		t.Fatal(err)
	}
	var state rewardState
	if err := json.Unmarshal(payload, &state); err != nil {
		t.Fatal(err)
	}
	restored := NewRewardService(f.auth, f.orders, nil, nil, nil)
	restored.restoreState(state)
	if got := restored.Balance(buyer.ID, time.Now()).Balance; got != 2000 {
		t.Fatalf("restored balance = %.2f, want 2000", got)
	}
}

func TestQuoteForBuyerPreviewsWithoutHoldingCredit(t *testing.T) {
	f := newRewardFixture(t)
	friend := f.user("Chi Friend", func(u *db.User) { u.ReferredByCode = "ADA-1234" })
	f.grant(friend.ID, 400, time.Now())
	listing := &db.Listing{ID: uuid.New(), SellerID: f.seller.ID, Price: 40000, Currency: "NGN", Status: db.ListingLive}
	f.listings.ListingsByID[listing.ID] = listing
	q, err := f.orders.QuoteForBuyer(f.ctx, listing.ID, friend.ID, DeliveryChoice{})
	if err != nil {
		t.Fatal(err)
	}
	if q.FeeBeforeDiscount != 2000 || q.Discount != 1000 || q.CreditUsed != 400 || q.PlatformFee != 600 || q.TotalDue != 40600+q.GatewayFee {
		t.Fatalf("quote = %+v", q)
	}
	if got := f.balance(friend.ID); got != 400 {
		t.Fatalf("preview held credit: balance %.2f", got)
	}
}
