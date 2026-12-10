package services

import (
	"context"
	"errors"
	"log"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// Founding and referral rewards (W6, context_docs/14_referral_rewards.md).
//
// Discounts are fixed on the order when it is created: a founding member's
// first purchase is fee-free up to ₦3,000 for 90 days; otherwise a referred
// buyer's first purchase is 50% off the fee, up to ₦3,000. Then any fee
// credit is applied. The fee never goes below zero.
//
// Credit lives in a ledger of entries (earn, spend, return, expire, cancel).
// Each earn entry is a lot with its own expiry; every other entry draws on or
// gives back to one lot, so the balance is always the sum of the entries.
//
// A sweep (RunRewardSweeper) does the slow work, idempotently: it pays the
// referrer once a referred friend's first purchase completes, gives back
// credit held by refunded or abandoned checkouts, and expires old credit.
const (
	FoundingWaiverCap  = 3000.0
	FriendDiscountRate = 0.5
	FriendDiscountCap  = 3000.0
	ReferrerCredit     = 2000.0
	// ReferrerRewardCap is how many friends can earn one person credit.
	ReferrerRewardCap = 10
	// UnpaidCheckoutHold is how long an unpaid order keeps its discount and
	// credit. After that the checkout can't be paid and the credit comes back.
	UnpaidCheckoutHold = 24 * time.Hour

	DiscountFounding = "founding"
	DiscountReferral = "referral"
)

// CreditLifetime is how long earned credit lasts: 6 months.
func creditExpiry(earned time.Time) time.Time { return earned.AddDate(0, 6, 0) }

// CreditKind is the type of a ledger entry.
type CreditKind string

const (
	CreditEarn   CreditKind = "earn"   // + referral reward
	CreditSpend  CreditKind = "spend"  // - used on an order's fee
	CreditReturn CreditKind = "return" // + an order that used credit was refunded or abandoned
	CreditExpire CreditKind = "expire" // - unused credit past its expiry
	CreditCancel CreditKind = "cancel" // - removed by an admin (fraud)
)

// CreditEntry is one line of a user's fee-credit ledger. Amount is signed.
type CreditEntry struct {
	ID     uuid.UUID  `json:"id"`
	UserID uuid.UUID  `json:"userId"`
	Kind   CreditKind `json:"kind"`
	Amount float64    `json:"amount"`
	// LotID is the earn entry this draws on (an earn entry's own ID).
	LotID     uuid.UUID  `json:"lotId"`
	ExpiresAt *time.Time `json:"expiresAt,omitempty"` // earn entries
	OrderID   *uuid.UUID `json:"orderId,omitempty"`
	// FriendID is the referred friend whose first purchase earned it.
	FriendID *uuid.UUID `json:"friendId,omitempty"`
	// Reverses is the spend entry a return entry gives back.
	Reverses  *uuid.UUID `json:"reverses,omitempty"`
	Reason    string     `json:"reason"`
	CreatedBy *uuid.UUID `json:"createdBy,omitempty"` // admin cancellations
	CreatedAt time.Time  `json:"createdAt"`
}

// CreditBalance is what the account page shows.
type CreditBalance struct {
	Balance float64 `json:"balance"`
	// NextExpiry is when the soonest-expiring unused credit expires, and
	// NextExpiryAmount how much of it.
	NextExpiry       *time.Time    `json:"nextExpiry,omitempty"`
	NextExpiryAmount float64       `json:"nextExpiryAmount,omitempty"`
	RewardedFriends  int           `json:"rewardedFriends"`
	RewardCap        int           `json:"rewardCap"`
	Entries          []CreditEntry `json:"entries"`
}

// RewardService prices orders with rewards and keeps the credit ledger.
//
// Locking: r.mu is never held while taking the order, auth, KYC or payment
// locks. The order service calls PriceOrder while holding its own lock, so
// PriceOrder only touches r.mu.
type RewardService struct {
	mu       sync.Mutex
	entries  map[uuid.UUID][]*CreditEntry
	auth     *AuthService
	orders   *OrderService
	founding *FoundingService
	kyc      *KYCService
	payments *PaymentService
	events   *Events
}

func NewRewardService(auth *AuthService, orders *OrderService, founding *FoundingService, kyc *KYCService, payments *PaymentService) *RewardService {
	return &RewardService{
		entries:  make(map[uuid.UUID][]*CreditEntry),
		auth:     auth,
		orders:   orders,
		founding: founding,
		kyc:      kyc,
		payments: payments,
	}
}

// SetEvents reports referral rewards (for the ReferralReward email).
func (r *RewardService) SetEvents(events *Events) { r.events = events }

// orderHoldsPurchase reports whether an order counts as a purchase for "first
// purchase" rules: paid and not refunded, or unpaid but still inside the
// checkout hold.
func orderHoldsPurchase(o db.Order, now time.Time) bool {
	if o.DeletedAt != nil {
		return false
	}
	switch o.EscrowState {
	case db.EscrowStateRefunded, db.EscrowStateCancelled:
		return false
	case db.EscrowStateCreated, db.EscrowStatePendingPayment:
		return now.Sub(o.CreatedAt) < UnpaidCheckoutHold
	}
	return true
}

// OrderCheckoutExpired reports whether an unpaid order's discount or credit
// hold has lapsed, so it must not be paid.
func OrderCheckoutExpired(o db.Order, now time.Time) bool {
	unpaid := o.EscrowState == db.EscrowStateCreated || o.EscrowState == db.EscrowStatePendingPayment
	rewarded := o.FeeDiscount > 0 || o.FeeCreditUsed > 0
	return unpaid && rewarded && now.Sub(o.CreatedAt) >= UnpaidCheckoutHold
}

// discountFor picks the one discount a buyer gets on a fee, if this would be
// their first purchase.
func discountFor(buyer db.User, buyerOrders []db.Order, fee float64, now time.Time) (float64, string) {
	for _, o := range buyerOrders {
		if o.BuyerID == buyer.ID && orderHoldsPurchase(o, now) {
			return 0, ""
		}
	}
	if buyer.FoundingMemberSince != nil && now.Before(buyer.FoundingMemberSince.Add(FoundingPerkWindow)) {
		return db.RoundToKobo(minFloat(fee, FoundingWaiverCap)), DiscountFounding
	}
	if buyer.ReferredByCode != "" {
		return db.RoundToKobo(minFloat(fee*FriendDiscountRate, FriendDiscountCap)), DiscountReferral
	}
	return 0, ""
}

func minFloat(a, b float64) float64 {
	if a < b {
		return a
	}
	return b
}

// PreviewQuote shows what the buyer would pay, without holding any credit.
func (r *RewardService) PreviewQuote(buyer db.User, buyerOrders []db.Order, base db.EscrowQuote, now time.Time) db.EscrowQuote {
	return r.price(buyer, buyerOrders, uuid.Nil, base, now, false)
}

// PriceOrder applies the buyer's discount and credit to a new order and
// holds the credit for it. The caller (the order service) holds its own lock.
func (r *RewardService) PriceOrder(buyer db.User, buyerOrders []db.Order, orderID uuid.UUID, base db.EscrowQuote, now time.Time) db.EscrowQuote {
	return r.price(buyer, buyerOrders, orderID, base, now, true)
}

func (r *RewardService) price(buyer db.User, buyerOrders []db.Order, orderID uuid.UUID, base db.EscrowQuote, now time.Time, hold bool) db.EscrowQuote {
	q := base
	fee := base.FeeBeforeDiscount
	if fee == 0 {
		fee = base.PlatformFee
	}
	q.FeeBeforeDiscount = fee
	discount, kind := discountFor(buyer, buyerOrders, fee, now)
	if db.IsStaffRole(buyer.Role) {
		discount, kind = 0, ""
	}
	remaining := db.RoundToKobo(fee - discount)

	r.mu.Lock()
	credit := 0.0
	if remaining > 0 && !db.IsStaffRole(buyer.Role) {
		for _, lot := range r.openLotsLocked(buyer.ID, now) {
			if remaining-credit <= 0 {
				break
			}
			use := db.RoundToKobo(minFloat(lot.remaining, remaining-credit))
			if use <= 0 {
				continue
			}
			credit = db.RoundToKobo(credit + use)
			if hold {
				id := orderID
				r.entries[buyer.ID] = append(r.entries[buyer.ID], &CreditEntry{
					ID: uuid.New(), UserID: buyer.ID, Kind: CreditSpend, Amount: -use,
					LotID: lot.id, OrderID: &id, Reason: "Used on an escrow fee", CreatedAt: now,
				})
			}
		}
	}
	r.mu.Unlock()

	q.Discount, q.DiscountKind, q.CreditUsed = discount, kind, credit
	q.PlatformFee = db.RoundToKobo(fee - discount - credit)
	if q.PlatformFee < 0 {
		q.PlatformFee = 0
	}
	// The processing fee follows the discounted escrow fee.
	return db.WithPaymentFee(q)
}

type openLot struct {
	id        uuid.UUID
	remaining float64
	expiresAt time.Time
}

// openLotsLocked lists a user's unexpired lots with credit left, soonest
// expiry first. The caller holds r.mu.
func (r *RewardService) openLotsLocked(userID uuid.UUID, now time.Time) []openLot {
	left := map[uuid.UUID]float64{}
	expiry := map[uuid.UUID]time.Time{}
	for _, e := range r.entries[userID] {
		left[e.LotID] = db.RoundToKobo(left[e.LotID] + e.Amount)
		if e.Kind == CreditEarn && e.ExpiresAt != nil {
			expiry[e.LotID] = *e.ExpiresAt
		}
	}
	var lots []openLot
	for id, amount := range left {
		exp, ok := expiry[id]
		if !ok || amount <= 0 || !now.Before(exp) {
			continue
		}
		lots = append(lots, openLot{id: id, remaining: amount, expiresAt: exp})
	}
	sort.Slice(lots, func(i, j int) bool {
		if !lots[i].expiresAt.Equal(lots[j].expiresAt) {
			return lots[i].expiresAt.Before(lots[j].expiresAt)
		}
		return lots[i].id.String() < lots[j].id.String()
	})
	return lots
}

// Balance returns a user's credit and ledger, newest entry first.
func (r *RewardService) Balance(userID uuid.UUID, now time.Time) CreditBalance {
	r.mu.Lock()
	defer r.mu.Unlock()
	out := CreditBalance{RewardCap: ReferrerRewardCap, Entries: []CreditEntry{}}
	for _, lot := range r.openLotsLocked(userID, now) {
		out.Balance = db.RoundToKobo(out.Balance + lot.remaining)
		if out.NextExpiry == nil {
			exp := lot.expiresAt
			out.NextExpiry = &exp
		}
		if out.NextExpiry.Equal(lot.expiresAt) {
			out.NextExpiryAmount = db.RoundToKobo(out.NextExpiryAmount + lot.remaining)
		}
	}
	for _, e := range r.entries[userID] {
		if e.Kind == CreditEarn && e.FriendID != nil {
			out.RewardedFriends++
		}
		out.Entries = append(out.Entries, *e)
	}
	sort.SliceStable(out.Entries, func(i, j int) bool { return out.Entries[i].CreatedAt.After(out.Entries[j].CreatedAt) })
	return out
}

// ErrCancelReasonRequired means an admin tried to cancel credit without
// saying why.
var ErrCancelReasonRequired = errors.New("a reason is required to cancel credit")

// CancelCredit removes all of a user's unused credit (fraud found). Each lot
// gets a cancel entry with the reason. It returns the amount cancelled.
func (r *RewardService) CancelCredit(userID, adminID uuid.UUID, reason string, now time.Time) (float64, error) {
	reason = strings.TrimSpace(reason)
	if len(reason) < 5 {
		return 0, ErrCancelReasonRequired
	}
	if userID == adminID {
		return 0, ErrOwnCredit
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	total := 0.0
	for _, lot := range r.openLotsLocked(userID, now) {
		admin := adminID
		r.entries[userID] = append(r.entries[userID], &CreditEntry{
			ID: uuid.New(), UserID: userID, Kind: CreditCancel, Amount: -lot.remaining,
			LotID: lot.id, Reason: reason, CreatedBy: &admin, CreatedAt: now,
		})
		total = db.RoundToKobo(total + lot.remaining)
	}
	if total > 0 {
		log.Printf("[REWARDS] Admin %s cancelled %.2f credit for user %s", adminID, total, userID)
	}
	return total, nil
}

// Sweep does the periodic reward work and reports whether anything changed.
func (r *RewardService) Sweep(ctx context.Context, now time.Time) bool {
	orders := r.orders.snapshotOrders()
	changed := r.returnHeldCredit(orders, now)
	if r.expireCredit(now) {
		changed = true
	}
	if r.rewardReferrers(ctx, orders, now) {
		changed = true
	}
	return changed
}

// RunRewardSweeper runs Sweep every interval until ctx ends, calling onUpdate
// (to save state) when something changed.
func (r *RewardService) RunRewardSweeper(ctx context.Context, interval time.Duration, onUpdate func(context.Context) error) {
	ticker := time.NewTicker(interval)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if r.Sweep(ctx, time.Now()) && onUpdate != nil {
				if err := onUpdate(ctx); err != nil {
					log.Printf("[REWARDS] save after sweep: %v", err)
				}
			}
		}
	}
}

// returnHeldCredit gives back credit spent on orders that were refunded or
// whose checkout lapsed unpaid.
func (r *RewardService) returnHeldCredit(orders map[uuid.UUID]db.Order, now time.Time) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	changed := false
	for userID, list := range r.entries {
		returned := map[uuid.UUID]bool{}
		for _, e := range list {
			if e.Kind == CreditReturn && e.Reverses != nil {
				returned[*e.Reverses] = true
			}
		}
		for _, e := range list {
			if e.Kind != CreditSpend || e.OrderID == nil || returned[e.ID] {
				continue
			}
			o, ok := orders[*e.OrderID]
			reason := ""
			switch {
			case !ok || o.DeletedAt != nil:
				reason = "The order no longer exists"
			case o.EscrowState == db.EscrowStateRefunded:
				reason = "The order was refunded"
			case o.EscrowState == db.EscrowStateCancelled:
				reason = "The order was cancelled before it was paid"
			case OrderCheckoutExpired(o, now):
				reason = "The checkout wasn't paid within 24 hours"
			default:
				continue
			}
			spend := e.ID
			r.entries[userID] = append(r.entries[userID], &CreditEntry{
				ID: uuid.New(), UserID: userID, Kind: CreditReturn, Amount: -e.Amount,
				LotID: e.LotID, OrderID: e.OrderID, Reverses: &spend, Reason: reason, CreatedAt: now,
			})
			changed = true
		}
	}
	return changed
}

// expireCredit writes an expire entry for each expired lot with credit left.
func (r *RewardService) expireCredit(now time.Time) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	changed := false
	for userID, list := range r.entries {
		left := map[uuid.UUID]float64{}
		expiry := map[uuid.UUID]time.Time{}
		for _, e := range list {
			left[e.LotID] = db.RoundToKobo(left[e.LotID] + e.Amount)
			if e.Kind == CreditEarn && e.ExpiresAt != nil {
				expiry[e.LotID] = *e.ExpiresAt
			}
		}
		for lotID, amount := range left {
			exp, ok := expiry[lotID]
			if !ok || amount <= 0 || now.Before(exp) {
				continue
			}
			r.entries[userID] = append(r.entries[userID], &CreditEntry{
				ID: uuid.New(), UserID: userID, Kind: CreditExpire, Amount: -amount,
				LotID: lotID, Reason: "Expired 6 months after it was earned", CreatedAt: now,
			})
			changed = true
		}
	}
	return changed
}

// firstCompletedPurchases returns each buyer's earliest completed order.
func firstCompletedPurchases(orders map[uuid.UUID]db.Order) map[uuid.UUID]db.Order {
	first := map[uuid.UUID]db.Order{}
	for _, o := range orders {
		if o.EscrowState != db.EscrowStateCompleted || o.CompletedAt == nil || o.DeletedAt != nil {
			continue
		}
		if prev, ok := first[o.BuyerID]; !ok || o.CompletedAt.Before(*prev.CompletedAt) {
			first[o.BuyerID] = o
		}
	}
	return first
}

// rewardReferrers earns a referrer credit for each referred friend whose
// first purchase completed and passes the abuse rules. A friend who isn't
// verified yet is checked again on later sweeps.
func (r *RewardService) rewardReferrers(ctx context.Context, orders map[uuid.UUID]db.Order, now time.Time) bool {
	changed := false
	for friendID, order := range firstCompletedPurchases(orders) {
		friend, err := r.auth.GetUserByID(ctx, friendID)
		if err != nil || friend.ReferredByCode == "" {
			continue
		}
		friendCopy := r.userSnapshot(friend)
		referrerID, ok := r.founding.ReferrerOf(friendCopy.ReferredByCode)
		if !ok || referrerID == friendID {
			continue
		}
		if r.alreadyRewarded(referrerID, friendID) {
			continue
		}
		referrer, err := r.auth.GetUserByID(ctx, referrerID)
		if err != nil {
			continue
		}
		referrerCopy := r.userSnapshot(referrer)
		if reason := r.rewardBlocked(ctx, referrerCopy, friendCopy, order); reason != "" {
			continue
		}
		if r.earn(referrerCopy, friendCopy, order, now) {
			changed = true
		}
	}
	return changed
}

func (r *RewardService) userSnapshot(u *db.User) db.User {
	r.auth.Mu.RLock()
	defer r.auth.Mu.RUnlock()
	return *u
}

func (r *RewardService) alreadyRewarded(referrerID, friendID uuid.UUID) bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, e := range r.entries[referrerID] {
		if e.Kind == CreditEarn && e.FriendID != nil && *e.FriendID == friendID {
			return true
		}
	}
	return false
}

// rewardBlocked applies the abuse rules and returns why a reward can't be
// paid (yet), or "".
func (r *RewardService) rewardBlocked(ctx context.Context, referrer, friend db.User, order db.Order) string {
	if db.IsStaffRole(referrer.Role) {
		return "referrer is a staff account"
	}
	if referrer.DeletedAt != nil || referrer.IsSuspended {
		return "referrer account closed or suspended"
	}
	if friend.KYCStatus != db.KYCApproved {
		return "friend not verified yet"
	}
	if r.kyc != nil {
		if _, shared := r.kyc.IdentityNumberShared(friend.ID); shared {
			return "friend's ID number is on another account"
		}
	}
	if order.Listing != nil && order.Listing.SellerID == referrer.ID {
		return "referrer sold to the friend"
	}
	if samePhone(referrer.Phone, friend.Phone) {
		return "same phone number"
	}
	if strings.EqualFold(strings.TrimSpace(referrer.Email), strings.TrimSpace(friend.Email)) {
		return "same email"
	}
	if r.payments != nil && r.sharePayoutAccount(ctx, referrer.ID, friend.ID) {
		return "same payout bank account"
	}
	return ""
}

func samePhone(a, b string) bool {
	digits := func(s string) string {
		var out strings.Builder
		for _, c := range s {
			if c >= '0' && c <= '9' {
				out.WriteRune(c)
			}
		}
		d := out.String()
		if len(d) > 10 {
			d = d[len(d)-10:] // compare the national number: +234 803... and 0803...
		}
		return d
	}
	pa, pb := digits(a), digits(b)
	return pa != "" && pa == pb
}

func (r *RewardService) sharePayoutAccount(ctx context.Context, a, b uuid.UUID) bool {
	key := func(m db.SavedPaymentMethod) string {
		if m.Type != db.PaymentMethodTypeBank || m.AccountNumberLast4 == "" {
			return ""
		}
		return strings.ToUpper(m.BankCode + "|" + m.BankName + "|" + m.AccountNumberLast4 + "|" + strings.Join(strings.Fields(m.AccountName), " "))
	}
	am, _ := r.payments.ListPaymentMethods(ctx, a)
	bm, _ := r.payments.ListPaymentMethods(ctx, b)
	seen := map[string]bool{}
	for _, m := range am {
		if k := key(m); k != "" {
			seen[k] = true
		}
	}
	for _, m := range bm {
		if k := key(m); k != "" && seen[k] {
			return true
		}
	}
	return false
}

// earn records the referrer's credit for this friend, within the cap.
func (r *RewardService) earn(referrer, friend db.User, order db.Order, now time.Time) bool {
	// Staff accounts never hold fee credit.
	if db.IsStaffRole(referrer.Role) {
		return false
	}
	r.mu.Lock()
	rewarded := 0
	for _, e := range r.entries[referrer.ID] {
		if e.Kind == CreditEarn && e.FriendID != nil {
			if *e.FriendID == friend.ID {
				r.mu.Unlock()
				return false
			}
			rewarded++
		}
	}
	if rewarded >= ReferrerRewardCap {
		r.mu.Unlock()
		return false
	}
	id := uuid.New()
	expires := creditExpiry(now)
	friendID, orderID := friend.ID, order.ID
	r.entries[referrer.ID] = append(r.entries[referrer.ID], &CreditEntry{
		ID: id, UserID: referrer.ID, Kind: CreditEarn, Amount: ReferrerCredit, LotID: id,
		ExpiresAt: &expires, OrderID: &orderID, FriendID: &friendID,
		Reason: "Referral: " + firstName(friend.Name) + "'s first purchase completed", CreatedAt: now,
	})
	r.mu.Unlock()
	log.Printf("[REWARDS] User %s earned %.0f credit for referring %s", referrer.ID, ReferrerCredit, friend.ID)
	r.events.emit(Event{Kind: EventReferralRewarded, UserID: referrer.ID, FriendName: firstName(friend.Name), Amount: ReferrerCredit, ExpiresAt: &expires})
	return true
}

func firstName(name string) string {
	if parts := strings.Fields(name); len(parts) > 0 {
		return parts[0]
	}
	return ""
}

// RewardsSummary is the budget check for a month: rewards should stay under
// 30% of the month's escrow fees.
type RewardsSummary struct {
	Month           string  `json:"month"` // YYYY-MM
	CompletedOrders int     `json:"completedOrders"`
	FeesCollected   float64 `json:"feesCollected"`
	FoundingWaivers float64 `json:"foundingWaivers"`
	FriendDiscounts float64 `json:"friendDiscounts"`
	CreditUsed      float64 `json:"creditUsed"`
	TotalRewards    float64 `json:"totalRewards"`
	// RewardsShare is rewards as a share of the fees before rewards.
	RewardsShare float64 `json:"rewardsShare"`
	OverBudget   bool    `json:"overBudget"`
	CreditEarned float64 `json:"creditEarned"`
}

// Summary adds up rewards on orders completed in the month (UTC) of at.
func (r *RewardService) Summary(at time.Time) RewardsSummary {
	start := time.Date(at.UTC().Year(), at.UTC().Month(), 1, 0, 0, 0, 0, time.UTC)
	end := start.AddDate(0, 1, 0)
	out := RewardsSummary{Month: start.Format("2006-01")}
	for _, o := range r.orders.snapshotOrders() {
		if o.CompletedAt == nil || o.CompletedAt.Before(start) || !o.CompletedAt.Before(end) {
			continue
		}
		if o.EscrowState != db.EscrowStateCompleted && o.EscrowState != db.EscrowStateReleasedManual {
			continue
		}
		out.CompletedOrders++
		out.FeesCollected += o.PlatformFee
		switch o.FeeDiscountKind {
		case DiscountFounding:
			out.FoundingWaivers += o.FeeDiscount
		case DiscountReferral:
			out.FriendDiscounts += o.FeeDiscount
		}
		out.CreditUsed += o.FeeCreditUsed
	}
	r.mu.Lock()
	for _, list := range r.entries {
		for _, e := range list {
			if e.Kind == CreditEarn && !e.CreatedAt.Before(start) && e.CreatedAt.Before(end) {
				out.CreditEarned += e.Amount
			}
		}
	}
	r.mu.Unlock()
	out.FeesCollected = db.RoundToKobo(out.FeesCollected)
	out.TotalRewards = db.RoundToKobo(out.FoundingWaivers + out.FriendDiscounts + out.CreditUsed)
	if gross := out.FeesCollected + out.TotalRewards; gross > 0 {
		out.RewardsShare = db.RoundToKobo(out.TotalRewards / gross * 100)
	}
	out.OverBudget = out.RewardsShare > 30
	return out
}

// rewardState is the saved ledger.
type rewardState struct {
	Entries map[uuid.UUID][]*CreditEntry
}

func (r *RewardService) exportState() rewardState {
	r.mu.Lock()
	defer r.mu.Unlock()
	copied := make(map[uuid.UUID][]*CreditEntry, len(r.entries))
	for id, list := range r.entries {
		copied[id] = append([]*CreditEntry(nil), list...)
	}
	return rewardState{Entries: copied}
}

func (r *RewardService) restoreState(state rewardState) {
	r.mu.Lock()
	defer r.mu.Unlock()
	if state.Entries != nil {
		r.entries = state.Entries
	}
}

// ErrCheckoutExpired means an unpaid order with a discount or credit is past
// UnpaidCheckoutHold, so it can't be paid; the buyer starts a new checkout.
var ErrCheckoutExpired = errors.New("this checkout has expired. Go back to the gadget and start a new checkout")
