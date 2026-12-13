package services

import (
	"context"
	"crypto/subtle"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// Customers can delete their own account (Settings > Delete my account).
//
// What goes: contact details (name, email, phone, location, photo, store
// name), sign-in (password, sessions, Google/Facebook links, 2FA), saved cards
// and payout bank accounts, drafts, saved items, and live listings (taken
// down).
//
// What stays, because the law or the other side of a trade needs it: orders,
// payments, payouts, refunds, disputes and trade chats (shown as "Deleted
// user"), and identity checks (legal name and Smile ID results), which
// anti-fraud and anti-money-laundering rules require us to keep.
//
// Deleting needs a code emailed to the account (it proves it's really them,
// Google/Facebook accounts included) and the 2FA code when 2FA is on. It is
// refused while money is still moving for the account.

const (
	accountDeletionTTL         = 15 * time.Minute
	accountDeletionMaxAttempts = 5
	deletedUserName            = "Deleted user"
)

var (
	ErrDeletionNotFound  = errors.New("start again: that deletion request has expired")
	ErrDeletionCode      = errors.New("that code is wrong")
	ErrDeletionBlocked   = errors.New("this account can't be deleted yet")
	ErrDeletionStaff     = errors.New("staff accounts are closed by an admin in the staff panel")
	ErrDeletionNoAccount = errors.New("account not found")
)

// AccountDeletion deletes customer accounts. It reads across services to see
// whether money is still moving for the account.
type AccountDeletion struct {
	auth     *AuthService
	listings *ListingService
	orders   *OrderService
	payments *PaymentService
	// disputes, when set, forgets the return addresses the user gave as a
	// seller (WithDisputes).
	disputes *DisputeService

	pending map[uuid.UUID]*pendingDeletion // guarded by auth.Mu
}

type pendingDeletion struct {
	CodeHash  string
	ExpiresAt time.Time
	Attempts  int
}

func NewAccountDeletion(auth *AuthService, listings *ListingService, orders *OrderService, payments *PaymentService) *AccountDeletion {
	return &AccountDeletion{auth: auth, listings: listings, orders: orders, payments: payments, pending: map[uuid.UUID]*pendingDeletion{}}
}

// WithDisputes lets account deletion forget the return addresses the user
// gave as a seller.
func (d *AccountDeletion) WithDisputes(disputes *DisputeService) *AccountDeletion {
	d.disputes = disputes
	return d
}

// DeletionCheck says whether an account can be deleted now and, if not, why.
type DeletionCheck struct {
	CanDelete bool     `json:"canDelete"`
	Blockers  []string `json:"blockers"`
	// TwoFactorRequired is true when confirming needs the 2FA code too.
	TwoFactorRequired bool `json:"twoFactorRequired"`
	// LiveListings will be taken down.
	LiveListings int `json:"liveListings"`
}

// unsettledOrderStates are orders where money is still moving or about to.
var unsettledOrderStates = map[db.EscrowState]bool{
	db.EscrowStateCreated:          true,
	db.EscrowStatePendingPayment:   true,
	db.EscrowStateFundsHeld:        true,
	db.EscrowStateInTransit:        true,
	db.EscrowStateInspectionPeriod: true,
	db.EscrowStateDisputed:         true,
	db.EscrowStateCancelPending:    true,
}

// Check reports what stops the account being deleted.
func (d *AccountDeletion) Check(_ context.Context, userID uuid.UUID) (DeletionCheck, error) {
	d.auth.Mu.RLock()
	user, ok := d.auth.UsersByID[userID]
	var role db.UserRole
	if ok {
		role = user.Role
	}
	deleted := ok && user.DeletedAt != nil
	twoFactor := d.auth.TwoFactor[userID] != nil && d.auth.TwoFactor[userID].Enabled
	d.auth.Mu.RUnlock()
	if !ok || deleted {
		return DeletionCheck{}, ErrDeletionNoAccount
	}
	if db.IsStaffRole(role) {
		return DeletionCheck{}, ErrDeletionStaff
	}

	check := DeletionCheck{TwoFactorRequired: twoFactor, Blockers: []string{}}
	if n := d.unsettledOrders(userID); n > 0 {
		check.Blockers = append(check.Blockers, plural(n, "trade is", "trades are")+" still open. Finish or cancel them first.")
	}
	if n := d.unsettledPayouts(userID); n > 0 {
		check.Blockers = append(check.Blockers, plural(n, "payout to you is", "payouts to you are")+" still being sent or held. Wait until it reaches your bank, or contact support.")
	}
	if n := d.unsettledRefunds(userID); n > 0 {
		check.Blockers = append(check.Blockers, plural(n, "refund to you is", "refunds to you are")+" still being sent. Wait until it reaches you, or contact support.")
	}
	check.LiveListings = d.liveListings(userID)
	check.CanDelete = len(check.Blockers) == 0
	return check, nil
}

func plural(n int, one, many string) string {
	if n == 1 {
		return "1 " + one
	}
	return fmt.Sprintf("%d %s", n, many)
}

func (d *AccountDeletion) unsettledOrders(userID uuid.UUID) int {
	if d.orders == nil {
		return 0
	}
	d.orders.Mu.RLock()
	defer d.orders.Mu.RUnlock()
	seen := map[uuid.UUID]bool{}
	n := 0
	for _, list := range [][]uuid.UUID{d.orders.OrdersByBuyer[userID], d.orders.OrdersBySeller[userID]} {
		for _, id := range list {
			if o, ok := d.orders.OrdersByID[id]; ok && !seen[id] && unsettledOrderStates[o.EscrowState] {
				seen[id] = true
				n++
			}
		}
	}
	return n
}

func (d *AccountDeletion) unsettledPayouts(userID uuid.UUID) int {
	if d.payments == nil {
		return 0
	}
	d.payments.mu.RLock()
	defer d.payments.mu.RUnlock()
	n := 0
	for _, list := range d.payments.payouts {
		for _, p := range list {
			if p.SellerID == userID && p.Status != db.PayoutStatusCompleted {
				n++
			}
		}
	}
	return n
}

func (d *AccountDeletion) unsettledRefunds(userID uuid.UUID) int {
	if d.payments == nil {
		return 0
	}
	d.payments.mu.RLock()
	defer d.payments.mu.RUnlock()
	n := 0
	for _, r := range d.payments.refunds {
		if r.BuyerID == userID && r.Status != db.RefundStatusCompleted {
			n++
		}
	}
	return n
}

func (d *AccountDeletion) liveListings(userID uuid.UUID) int {
	if d.listings == nil {
		return 0
	}
	d.listings.Mu.RLock()
	defer d.listings.Mu.RUnlock()
	n := 0
	for _, l := range d.listings.ListingsByID {
		if l.SellerID == userID && l.DeletedAt == nil && l.Status == db.ListingLive {
			n++
		}
	}
	return n
}

// Request starts a deletion: it returns the account email and the code to
// send there. It fails when something blocks deletion.
func (d *AccountDeletion) Request(ctx context.Context, userID uuid.UUID) (email, code string, err error) {
	check, err := d.Check(ctx, userID)
	if err != nil {
		return "", "", err
	}
	if !check.CanDelete {
		return "", "", fmt.Errorf("%w: %s", ErrDeletionBlocked, strings.Join(check.Blockers, " "))
	}
	code = sixDigitCode()
	d.auth.Mu.Lock()
	defer d.auth.Mu.Unlock()
	user := d.auth.UsersByID[userID]
	if user == nil {
		return "", "", ErrDeletionNoAccount
	}
	d.pending[userID] = &pendingDeletion{CodeHash: hashInvitationToken(code), ExpiresAt: time.Now().Add(accountDeletionTTL)}
	return user.Email, code, nil
}

// DeletedAccount is what's left to tell the person after deleting.
type DeletedAccount struct {
	Email string
	Name  string
}

// Confirm checks the emailed code (and 2FA code when on), checks nothing
// blocks deletion any more, and deletes the account.
func (d *AccountDeletion) Confirm(ctx context.Context, userID uuid.UUID, code, twoFactorCode string) (DeletedAccount, error) {
	if err := d.checkCode(userID, code, twoFactorCode); err != nil {
		return DeletedAccount{}, err
	}
	// Money could have started moving since the code was sent.
	check, err := d.Check(ctx, userID)
	if err != nil {
		return DeletedAccount{}, err
	}
	if !check.CanDelete {
		return DeletedAccount{}, fmt.Errorf("%w: %s", ErrDeletionBlocked, strings.Join(check.Blockers, " "))
	}

	gone := d.eraseAccount(userID)
	d.takeDownListings(userID)
	d.forgetPaymentDetails(userID)
	if d.orders != nil {
		// Every order is settled by now; the seller no longer needs them.
		d.orders.ForgetShipToOf(userID)
	}
	if d.disputes != nil {
		d.disputes.ForgetReturnAddressesOf(userID)
	}
	return gone, nil
}

func (d *AccountDeletion) checkCode(userID uuid.UUID, code, twoFactorCode string) error {
	d.auth.Mu.Lock()
	defer d.auth.Mu.Unlock()
	p := d.pending[userID]
	if p == nil || time.Now().After(p.ExpiresAt) {
		delete(d.pending, userID)
		return ErrDeletionNotFound
	}
	if subtle.ConstantTimeCompare([]byte(hashInvitationToken(strings.TrimSpace(code))), []byte(p.CodeHash)) != 1 {
		p.Attempts++
		if p.Attempts >= accountDeletionMaxAttempts {
			delete(d.pending, userID)
			return ErrDeletionNotFound
		}
		return ErrDeletionCode
	}
	if state := d.auth.TwoFactor[userID]; state != nil && state.Enabled {
		if strings.TrimSpace(twoFactorCode) == "" {
			return ErrTwoFactorRequired
		}
		if !d.auth.checkSecondFactorLocked(userID, twoFactorCode) {
			return ErrTwoFactorInvalid
		}
	}
	delete(d.pending, userID)
	return nil
}

// eraseAccount removes contact details and every way to sign in. The user
// record stays (as "Deleted user") so past orders and payments still point at
// something.
func (d *AccountDeletion) eraseAccount(userID uuid.UUID) DeletedAccount {
	s := d.auth
	s.Mu.Lock()
	defer s.Mu.Unlock()
	user := s.UsersByID[userID]
	gone := DeletedAccount{Email: user.Email, Name: user.Name}
	now := time.Now()

	delete(s.UsersByEmail, user.Email)
	user.Email = "deleted-" + userID.String() + "@deleted.invalid"
	user.PasswordHash = randomPasswordHash()
	user.Name = deletedUserName
	user.Phone = ""
	user.Location = ""
	user.AvatarURL = ""
	user.StoreName = ""
	user.ReferralCode = ""
	user.TwoFactorEnabled = false
	user.SessionIdleLock = false
	user.DeletedAt = &now
	user.UpdatedAt = now

	// Sessions hold the device and IP address, so drop them, not just revoke.
	for _, sid := range s.UserSessions[userID] {
		delete(s.Sessions, sid)
	}
	delete(s.UserSessions, userID)
	delete(s.TwoFactor, userID)
	delete(s.EmailChanges, userID)
	delete(s.Recoveries, userID)
	for sub, id := range s.GoogleAccounts {
		if id == userID {
			delete(s.GoogleAccounts, sub)
			delete(s.GoogleEmails, sub)
		}
	}
	for sub, id := range s.FacebookAccounts {
		if id == userID {
			delete(s.FacebookAccounts, sub)
		}
	}
	for value, t := range s.TokensByValue {
		if t.UserID == userID {
			delete(s.TokensByValue, value)
		}
	}
	for value, h := range s.KYCHandoffs {
		if h.UserID == userID {
			delete(s.KYCHandoffs, value)
		}
	}
	return gone
}

// takeDownListings removes live and draft listings and the account's saved
// items. Locked and sold listings stay: their orders point at them. The
// private IMEI photos of all the seller's listings stop being served (every
// order is settled before an account can be deleted).
func (d *AccountDeletion) takeDownListings(userID uuid.UUID) {
	if d.listings == nil {
		return
	}
	s := d.listings
	s.Mu.Lock()
	defer s.Mu.Unlock()
	now := time.Now()
	for _, l := range s.ListingsByID {
		if l.SellerID == userID {
			s.forgetImeiPhotoLocked(l.ID)
		}
		if l.SellerID != userID || l.DeletedAt != nil || l.Status == db.ListingLocked || l.Status == db.ListingSold {
			continue
		}
		l.Status = db.ListingRemoved
		l.DeletedAt = &now
		l.UpdatedAt = now
	}
	delete(s.DraftsBySeller, userID)
	delete(s.SavedListings, userID)
}

// forgetPaymentDetails removes saved cards and payout bank accounts. Past
// payouts keep their masked account ("GTBank •••• 4821").
func (d *AccountDeletion) forgetPaymentDetails(userID uuid.UUID) {
	if d.payments == nil {
		return
	}
	s := d.payments
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, m := range s.paymentMethods[userID] {
		delete(s.recipientCodes, m.ID)
	}
	delete(s.paymentMethods, userID)
}
