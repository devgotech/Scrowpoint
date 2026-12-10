package services

import (
	"crypto/subtle"
	"errors"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// Account recovery is for someone who has lost both their authenticator app
// and their recovery codes. It is deliberately slow and layered:
//
//  1. It starts from the sign-in code screen, so the password is already proven.
//  2. A code goes to the account email, which proves the inbox.
//  3. An admin reviews the request with the account's history in front of them.
//  4. On approval 2FA is removed, every session is signed out, withdrawals and
//     payout-account changes are frozen for 72 hours, and a verified seller
//     must pass a fresh ID check whose name matches the one on the account.
//
// Signing in normally with 2FA cancels any open request, so an attacker who
// only has the password can't quietly wait for an approval.

const (
	recoveryCodeTTL        = 15 * time.Minute
	recoveryMaxAttempts    = 5
	recoveryPayoutHold     = 72 * time.Hour
	recoveryMinReasonChars = 10
)

type RecoveryStatus string

const (
	RecoveryAwaitingEmail RecoveryStatus = "awaiting_email"
	RecoveryInReview      RecoveryStatus = "in_review"
	RecoveryApproved      RecoveryStatus = "approved"
	RecoveryRejected      RecoveryStatus = "rejected"
	RecoveryCancelled     RecoveryStatus = "cancelled"
)

var (
	ErrRecoveryNeedsSignIn  = errors.New("sign in with your email and password first, then choose \"Can't use your authenticator?\"")
	ErrRecoveryNotNeeded    = errors.New("two-step sign-in isn't on for this account; use \"Forgot password\" instead")
	ErrRecoveryReason       = errors.New("tell us briefly what happened (at least 10 characters)")
	ErrRecoveryNotFound     = errors.New("no recovery request is waiting for an email code; start again")
	ErrRecoveryCode         = errors.New("that code is wrong")
	ErrRecoveryCodeExpired  = errors.New("that code has expired or had too many wrong tries; start again")
	ErrRecoveryNotReviewing = errors.New("this recovery request is not waiting for review")
	ErrRecoveryReviewNote   = errors.New("a review note of at least 5 characters is required")
	ErrPayoutRecoveryHold   = errors.New("withdrawals and payout account changes are paused for 72 hours after an account recovery")
)

// AccountRecovery is one lost-authenticator recovery request.
type AccountRecovery struct {
	ID              uuid.UUID      `json:"id"`
	UserID          uuid.UUID      `json:"userId"`
	Status          RecoveryStatus `json:"status"`
	Reason          string         `json:"reason"`
	CodeHash        string         `json:"codeHash"`
	CodeExpiresAt   time.Time      `json:"codeExpiresAt"`
	CodeAttempts    int            `json:"codeAttempts"`
	EmailVerifiedAt *time.Time     `json:"emailVerifiedAt,omitempty"`
	RequestIP       string         `json:"requestIp"`
	UserAgent       string         `json:"userAgent"`
	CreatedAt       time.Time      `json:"createdAt"`
	ReviewedBy      *uuid.UUID     `json:"reviewedBy,omitempty"`
	ReviewNote      string         `json:"reviewNote,omitempty"`
	ReviewedAt      *time.Time     `json:"reviewedAt,omitempty"`
}

// RecoveryView is what the user and admins see; it never carries the code hash.
type RecoveryView struct {
	ID              uuid.UUID      `json:"id"`
	Status          RecoveryStatus `json:"status"`
	Reason          string         `json:"reason"`
	EmailVerifiedAt *time.Time     `json:"emailVerifiedAt,omitempty"`
	RequestIP       string         `json:"requestIp,omitempty"`
	UserAgent       string         `json:"userAgent,omitempty"`
	CreatedAt       time.Time      `json:"createdAt"`
	ReviewNote      string         `json:"reviewNote,omitempty"`
	ReviewedAt      *time.Time     `json:"reviewedAt,omitempty"`
}

func (r *AccountRecovery) view() RecoveryView {
	return RecoveryView{
		ID: r.ID, Status: r.Status, Reason: r.Reason, EmailVerifiedAt: r.EmailVerifiedAt,
		RequestIP: r.RequestIP, UserAgent: r.UserAgent, CreatedAt: r.CreatedAt,
		ReviewNote: r.ReviewNote, ReviewedAt: r.ReviewedAt,
	}
}

// RecoveryReviewItem is one request in the admin queue, with the account
// details an admin needs to judge it.
type RecoveryReviewItem struct {
	Request RecoveryView `json:"request"`
	User    *db.User     `json:"user"`
	// OpenRecoveries counts this user's other recovery attempts, a warning sign.
	PreviousAttempts int `json:"previousAttempts"`
}

// recoverySessionUserLocked returns the user behind a sign-in that is waiting
// for its 2FA code; recovery can only start from there.
func (s *AuthService) recoverySessionUserLocked(sessionID uuid.UUID) (*db.User, error) {
	session := s.Sessions[sessionID]
	if session == nil || session.Scope != SessionScopeMFA || session.IsRevoked || !time.Now().Before(session.ExpiresAt) {
		return nil, ErrRecoveryNeedsSignIn
	}
	user := s.UsersByID[session.UserID]
	if user == nil || user.IsSuspended {
		return nil, ErrRecoveryNeedsSignIn
	}
	return user, nil
}

func (s *AuthService) latestRecoveryLocked(userID uuid.UUID, statuses ...RecoveryStatus) *AccountRecovery {
	var latest *AccountRecovery
	for _, r := range s.Recoveries {
		if r.UserID != userID {
			continue
		}
		match := len(statuses) == 0
		for _, st := range statuses {
			if r.Status == st {
				match = true
			}
		}
		if match && (latest == nil || r.CreatedAt.After(latest.CreatedAt)) {
			latest = r
		}
	}
	return latest
}

// StartAccountRecovery opens (or restarts) a recovery request from a held
// sign-in session. It returns the account email and the code to send to it.
// If a request is already in review it is returned unchanged with no code.
func (s *AuthService) StartAccountRecovery(sessionID uuid.UUID, reason, ip, userAgent string) (email, code string, view RecoveryView, err error) {
	reason = strings.TrimSpace(reason)
	s.Mu.Lock()
	defer s.Mu.Unlock()
	user, err := s.recoverySessionUserLocked(sessionID)
	if err != nil {
		return "", "", RecoveryView{}, err
	}
	if state := s.TwoFactor[user.ID]; state == nil || !state.Enabled {
		return "", "", RecoveryView{}, ErrRecoveryNotNeeded
	}
	if existing := s.latestRecoveryLocked(user.ID, RecoveryInReview); existing != nil {
		return user.Email, "", existing.view(), nil
	}
	if len([]rune(reason)) < recoveryMinReasonChars {
		return "", "", RecoveryView{}, ErrRecoveryReason
	}
	if len(reason) > 1000 {
		reason = reason[:1000]
	}
	if s.Recoveries == nil {
		s.Recoveries = make(map[uuid.UUID]*AccountRecovery)
	}
	now := time.Now()
	code = sixDigitCode()
	request := s.latestRecoveryLocked(user.ID, RecoveryAwaitingEmail)
	if request == nil {
		request = &AccountRecovery{ID: uuid.New(), UserID: user.ID, Status: RecoveryAwaitingEmail, CreatedAt: now}
		s.Recoveries[request.ID] = request
	}
	request.Reason = reason
	request.CodeHash = hashInvitationToken(code)
	request.CodeExpiresAt = now.Add(recoveryCodeTTL)
	request.CodeAttempts = 0
	request.RequestIP = ip
	if len(userAgent) > 300 {
		userAgent = userAgent[:300]
	}
	request.UserAgent = userAgent
	return user.Email, code, request.view(), nil
}

// VerifyAccountRecoveryEmail checks the emailed code and moves the request to
// admin review.
func (s *AuthService) VerifyAccountRecoveryEmail(sessionID uuid.UUID, code string) (RecoveryView, error) {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	user, err := s.recoverySessionUserLocked(sessionID)
	if err != nil {
		return RecoveryView{}, err
	}
	request := s.latestRecoveryLocked(user.ID, RecoveryAwaitingEmail)
	if request == nil {
		return RecoveryView{}, ErrRecoveryNotFound
	}
	if time.Now().After(request.CodeExpiresAt) || request.CodeAttempts >= recoveryMaxAttempts {
		request.Status = RecoveryCancelled
		return RecoveryView{}, ErrRecoveryCodeExpired
	}
	if subtle.ConstantTimeCompare([]byte(hashInvitationToken(strings.TrimSpace(code))), []byte(request.CodeHash)) != 1 {
		request.CodeAttempts++
		if request.CodeAttempts >= recoveryMaxAttempts {
			request.Status = RecoveryCancelled
			return RecoveryView{}, ErrRecoveryCodeExpired
		}
		return RecoveryView{}, ErrRecoveryCode
	}
	now := time.Now()
	request.Status = RecoveryInReview
	request.EmailVerifiedAt = &now
	request.CodeHash = ""
	return request.view(), nil
}

// AccountRecoveryStatus returns the user's latest request, if any, for a held
// sign-in session.
func (s *AuthService) AccountRecoveryStatus(sessionID uuid.UUID) (*RecoveryView, error) {
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	user, err := s.recoverySessionUserLocked(sessionID)
	if err != nil {
		return nil, err
	}
	request := s.latestRecoveryLocked(user.ID)
	if request == nil {
		return nil, nil
	}
	v := request.view()
	return &v, nil
}

// cancelOpenRecoveriesLocked closes open requests once the owner proves they
// still have their authenticator.
func (s *AuthService) cancelOpenRecoveriesLocked(userID uuid.UUID) {
	now := time.Now()
	for _, r := range s.Recoveries {
		if r.UserID == userID && (r.Status == RecoveryAwaitingEmail || r.Status == RecoveryInReview) {
			r.Status = RecoveryCancelled
			r.ReviewNote = "cancelled: the account owner signed in with their authenticator"
			r.ReviewedAt = &now
		}
	}
}

// ListAccountRecoveries returns requests waiting for admin review, oldest first.
func (s *AuthService) ListAccountRecoveries() []RecoveryReviewItem {
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	items := []RecoveryReviewItem{}
	for _, r := range s.Recoveries {
		if r.Status != RecoveryInReview {
			continue
		}
		previous := 0
		for _, other := range s.Recoveries {
			if other.UserID == r.UserID && other.ID != r.ID {
				previous++
			}
		}
		var user *db.User
		if u := s.UsersByID[r.UserID]; u != nil {
			copied := *u
			user = &copied
		}
		items = append(items, RecoveryReviewItem{Request: r.view(), User: user, PreviousAttempts: previous})
	}
	sort.Slice(items, func(i, j int) bool { return items[i].Request.CreatedAt.Before(items[j].Request.CreatedAt) })
	return items
}

// RecoveryDecision is the outcome of an admin review.
type RecoveryDecision struct {
	Request RecoveryView
	Email   string
	UserID  uuid.UUID
	// IdentityRecheck is true when the user must pass a fresh ID check.
	IdentityRecheck bool
	PayoutHoldUntil *time.Time
}

// ReviewAccountRecovery approves or rejects a request. Approval removes 2FA,
// signs the user out everywhere, freezes payouts for 72 hours, and flags a
// verified user for an identity re-check that must match their legal name.
func (s *AuthService) ReviewAccountRecovery(adminID, requestID uuid.UUID, approve bool, note string) (*RecoveryDecision, error) {
	note = strings.TrimSpace(note)
	if len(note) < 5 {
		return nil, ErrRecoveryReviewNote
	}
	s.Mu.Lock()
	defer s.Mu.Unlock()
	request := s.Recoveries[requestID]
	if request == nil || request.Status != RecoveryInReview {
		return nil, ErrRecoveryNotReviewing
	}
	if request.UserID == adminID {
		return nil, ErrOwnRecovery
	}
	user := s.UsersByID[request.UserID]
	if user == nil {
		return nil, errors.New("user not found")
	}
	now := time.Now()
	request.ReviewedBy = &adminID
	request.ReviewNote = note
	request.ReviewedAt = &now
	decision := &RecoveryDecision{Email: user.Email, UserID: user.ID}
	if !approve {
		request.Status = RecoveryRejected
		decision.Request = request.view()
		return decision, nil
	}

	request.Status = RecoveryApproved
	delete(s.TwoFactor, user.ID)
	user.TwoFactorEnabled = false
	hold := now.Add(recoveryPayoutHold)
	user.PayoutHoldUntil = &hold
	if user.KYCStatus == db.KYCApproved && strings.TrimSpace(user.LegalName) != "" {
		user.RecoveryIdentityCheck = true
		decision.IdentityRecheck = true
	}
	user.UpdatedAt = now
	s.revokeAllSessionsLocked(user.ID)
	decision.Request = request.view()
	decision.PayoutHoldUntil = &hold
	return decision, nil
}

// PayoutRecoveryHold returns the end of a post-recovery payout freeze, or nil.
func (s *AuthService) PayoutRecoveryHold(userID uuid.UUID) *time.Time {
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	user := s.UsersByID[userID]
	if user == nil || user.PayoutHoldUntil == nil || !time.Now().Before(*user.PayoutHoldUntil) {
		return nil
	}
	until := *user.PayoutHoldUntil
	return &until
}
