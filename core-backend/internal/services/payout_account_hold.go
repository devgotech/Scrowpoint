package services

import (
	"context"
	"crypto/subtle"
	"errors"
	"strings"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// Payout account safety hold. Swapping in their own bank account is the
// first thing someone does after taking over a seller's login, so:
//
//   - Every change to the seller's payout accounts (added, removed, made the
//     default, including the default picked for them when they remove one)
//     emails them and adds a bell notice at once (EventPayoutAccount*).
//   - The first payout to a newly added or newly default account waits 24
//     hours, per account. An account is trusted, and never held, once a
//     payout to it has succeeded, once the seller confirmed it with a code
//     emailed to their account, or when it was their first bank account ever
//     (nothing to swap from, so a new seller's first sale isn't delayed).
//
// The hold is the account's PayoutHoldUntil, not the user-level recovery hold:
// that one also blocks account changes, which would stop a seller removing an
// account someone else added. A held payout waits in payoutTargetFor with
// reasonNewAccountHold and the money sweeper sends it by itself once the hold
// ends. Payouts already processing at Paystack are never touched.

// payoutAccountHoldFor is how long payouts to a new or newly default account wait.
const payoutAccountHoldFor = 24 * time.Hour

// Emailed confirmation codes that lift a hold early.
const (
	payoutConfirmTTL         = 10 * time.Minute
	payoutConfirmMaxAttempts = 5
)

var (
	ErrPayoutConfirmExpired    = errors.New("that code has expired; ask for a new one")
	ErrPayoutConfirmCode       = errors.New("that code is wrong")
	ErrPayoutAccountTrusted    = errors.New("this account is already confirmed")
	ErrPayoutAccountNotBankAcc = errors.New("only bank payout accounts can be confirmed")
)

// pendingPayoutConfirm is an emailed code for one user's one payout account.
// Only the code's hash is kept, and only in memory: a restart means asking
// for a new code.
type pendingPayoutConfirm struct {
	UserID    uuid.UUID
	CodeHash  string
	ExpiresAt time.Time
	Attempts  int
}

// clock is the service's time; tests replace it.
func (s *PaymentService) clock() time.Time {
	if s.now != nil {
		return s.now()
	}
	return time.Now()
}

// payoutAccountHeld reports whether payouts to m must still wait at now.
func payoutAccountHeld(m *db.SavedPaymentMethod, now time.Time) bool {
	return m.TrustedAt == nil && m.PayoutHoldUntil != nil && now.Before(*m.PayoutHoldUntil)
}

// holdUntrustedLocked starts a 24-hour hold on an untrusted account that has
// no active hold (an active hold is never extended). It reports whether it
// started one. The caller holds s.mu.
func holdUntrustedLocked(m *db.SavedPaymentMethod, now time.Time) bool {
	if m.Type != db.PaymentMethodTypeBank || m.TrustedAt != nil || payoutAccountHeld(m, now) {
		return false
	}
	until := now.Add(payoutAccountHoldFor)
	m.PayoutHoldUntil = &until
	return true
}

// trustLocked marks m trusted and ends its hold. The caller holds s.mu.
func trustLocked(m *db.SavedPaymentMethod, now time.Time) {
	if m.TrustedAt == nil {
		at := now
		m.TrustedAt = &at
	}
	m.PayoutHoldUntil = nil
	m.UpdatedAt = now
}

// hadBankAccountLocked reports whether the user ever saved a bank payout
// account, removed ones included. One an admin rejected doesn't count: it
// never received money, so a new seller whose first try was rejected isn't
// held on their real first account. The caller holds s.mu.
func (s *PaymentService) hadBankAccountLocked(userID uuid.UUID) bool {
	for _, m := range s.paymentMethods[userID] {
		if m.Type == db.PaymentMethodTypeBank && m.NameMatchStatus != PayoutNameRejected {
			return true
		}
	}
	return false
}

// reasonNewAccountHold is what a held payout shows. It depends only on the
// hold's end, so it stays the same for one hold (holdPayout compares it).
func reasonNewAccountHold(until time.Time) string {
	return "New bank account: for your safety, payouts to it start at " + LagosTime(until) + " (Lagos time)."
}

// LagosTime formats t in Lagos time as "3:15 PM, 14 Dec".
func LagosTime(t time.Time) string {
	return t.In(lagos).Format("3:04 PM, 2 Jan")
}

// trustExistingPayoutAccounts treats bank accounts saved before the hold
// existed as trusted, so existing sellers aren't held. Every account saved
// since has TrustedAt or PayoutHoldUntil set, so this only touches those.
func trustExistingPayoutAccounts(methods map[uuid.UUID][]*db.SavedPaymentMethod) {
	for _, list := range methods {
		for _, m := range list {
			if m != nil && m.Type == db.PaymentMethodTypeBank && m.TrustedAt == nil && m.PayoutHoldUntil == nil {
				at := m.CreatedAt
				m.TrustedAt = &at
			}
		}
	}
}

// findBankAccountLocked is the user's live bank account with this ID. The
// caller holds s.mu.
func (s *PaymentService) findBankAccountLocked(userID, methodID uuid.UUID) (*db.SavedPaymentMethod, error) {
	for _, m := range s.paymentMethods[userID] {
		if m.ID == methodID && m.DeletedAt == nil {
			if m.Type != db.PaymentMethodTypeBank {
				return nil, ErrPayoutAccountNotBankAcc
			}
			return m, nil
		}
	}
	return nil, ErrPayoutAccountNotFound
}

// StartPayoutAccountConfirm makes a code to email to the account's owner that
// confirms one of their untrusted payout accounts. A new request replaces
// the last code for that account. It returns the account's copy for the email.
func (s *PaymentService) StartPayoutAccountConfirm(userID, methodID uuid.UUID) (string, *db.SavedPaymentMethod, error) {
	if s.authService.PayoutRecoveryHold(userID) != nil {
		return "", nil, ErrPayoutRecoveryHold
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	m, err := s.findBankAccountLocked(userID, methodID)
	if err != nil {
		return "", nil, err
	}
	if m.TrustedAt != nil {
		return "", nil, ErrPayoutAccountTrusted
	}
	if s.payoutConfirms == nil {
		s.payoutConfirms = map[uuid.UUID]*pendingPayoutConfirm{}
	}
	code := sixDigitCode()
	s.payoutConfirms[methodID] = &pendingPayoutConfirm{
		UserID: userID, CodeHash: hashInvitationToken(code), ExpiresAt: s.clock().Add(payoutConfirmTTL),
	}
	copied := *m
	return code, &copied, nil
}

// ConfirmPayoutAccount checks the emailed code and, if it's right, trusts the
// account and ends its hold. Each code works once, for its own user and
// account, for 10 minutes and 5 tries.
func (s *PaymentService) ConfirmPayoutAccount(userID, methodID uuid.UUID, code string) (*db.SavedPaymentMethod, error) {
	if s.authService.PayoutRecoveryHold(userID) != nil {
		return nil, ErrPayoutRecoveryHold
	}
	now := s.clock()
	s.mu.Lock()
	defer s.mu.Unlock()
	m, err := s.findBankAccountLocked(userID, methodID)
	if err != nil {
		return nil, err
	}
	if m.TrustedAt != nil {
		return nil, ErrPayoutAccountTrusted
	}
	p := s.payoutConfirms[methodID]
	if p == nil || p.UserID != userID || !now.Before(p.ExpiresAt) {
		if p != nil && p.UserID == userID {
			delete(s.payoutConfirms, methodID)
		}
		return nil, ErrPayoutConfirmExpired
	}
	if subtle.ConstantTimeCompare([]byte(hashInvitationToken(strings.TrimSpace(code))), []byte(p.CodeHash)) != 1 {
		p.Attempts++
		if p.Attempts >= payoutConfirmMaxAttempts {
			delete(s.payoutConfirms, methodID)
			return nil, ErrPayoutConfirmExpired
		}
		return nil, ErrPayoutConfirmCode
	}
	delete(s.payoutConfirms, methodID)
	trustLocked(m, now)
	copied := *m
	return &copied, nil
}

// AccountOwner is the payout account owner's user record (for the code email).
func (s *PaymentService) AccountOwner(ctx context.Context, userID uuid.UUID) (*db.User, error) {
	return s.authService.GetUserByID(ctx, userID)
}

// PayoutAccountLabel is how emails name an account: the bank and the last 4
// digits only, "GTBank •••• 4821".
func PayoutAccountLabel(m *db.SavedPaymentMethod) string {
	if m == nil {
		return "your bank account"
	}
	if m.BankName != "" && m.AccountNumberLast4 != "" {
		return m.BankName + " •••• " + m.AccountNumberLast4
	}
	return m.MaskedDetails
}
