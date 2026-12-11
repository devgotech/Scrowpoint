package services

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha1"
	"crypto/subtle"
	"encoding/base32"
	"encoding/binary"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// Two-factor sign-in with an authenticator app (TOTP, RFC 6238: SHA-1,
// 30-second steps, 6 digits) plus single-use recovery codes. Secrets live in
// AuthService.TwoFactor, never on the user JSON returned by the API.

const (
	totpPeriod         = 30
	totpDigits         = 6
	recoveryCodeCount  = 10
	mfaLoginTTL        = 10 * time.Minute
	mfaMaxAttempts     = 5
	SessionScopeMFA    = "mfa_pending"
	sessionIdleTimeout = 30 * time.Minute
)

var (
	ErrTwoFactorRequired = errors.New("enter the 6-digit code from your authenticator app")
	ErrTwoFactorInvalid  = errors.New("that code isn't valid; check your authenticator app and try again")
	// ErrTwoFactorReused: the code was right but has already been used. Each
	// code works once, so the user just waits for the next one.
	ErrTwoFactorReused    = errors.New("that code was already used; wait for the next code in your authenticator app (up to 30 seconds) and enter that one")
	ErrTwoFactorNotSetUp  = errors.New("start two-factor setup first")
	ErrTwoFactorAlreadyOn = errors.New("two-factor sign-in is already on")
	ErrTwoFactorOff       = errors.New("two-factor sign-in isn't on")
	ErrMFASessionExpired  = errors.New("your sign-in has expired; sign in again")
)

// TwoFactorState is a user's authenticator setup.
type TwoFactorState struct {
	Secret         string   `json:"secret,omitempty"`
	PendingSecret  string   `json:"pendingSecret,omitempty"`
	Enabled        bool     `json:"enabled"`
	RecoveryHashes []string `json:"recoveryHashes,omitempty"`
	LastStep       int64    `json:"lastStep"` // last accepted time step, to stop code reuse
}

func newTOTPSecret() string {
	b := make([]byte, 20)
	_, _ = rand.Read(b)
	return base32.StdEncoding.WithPadding(base32.NoPadding).EncodeToString(b)
}

func totpCode(secret string, step int64) (string, error) {
	key, err := base32.StdEncoding.WithPadding(base32.NoPadding).DecodeString(strings.ToUpper(secret))
	if err != nil {
		return "", err
	}
	var msg [8]byte
	binary.BigEndian.PutUint64(msg[:], uint64(step))
	mac := hmac.New(sha1.New, key)
	mac.Write(msg[:])
	sum := mac.Sum(nil)
	offset := sum[len(sum)-1] & 0x0f
	value := binary.BigEndian.Uint32(sum[offset:offset+4]) & 0x7fffffff
	return fmt.Sprintf("%0*d", totpDigits, value%1000000), nil
}

// matchTOTP returns the time step a code belongs to, allowing one step of
// clock drift either way, or -1.
func matchTOTP(secret, code string, now time.Time) int64 {
	code = strings.ReplaceAll(strings.TrimSpace(code), " ", "")
	if len(code) != totpDigits {
		return -1
	}
	current := now.Unix() / totpPeriod
	for _, step := range []int64{current, current - 1, current + 1} {
		if expected, err := totpCode(secret, step); err == nil &&
			subtle.ConstantTimeCompare([]byte(expected), []byte(code)) == 1 {
			return step
		}
	}
	return -1
}

func newRecoveryCodes() []string {
	const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
	codes := make([]string, recoveryCodeCount)
	for i := range codes {
		b := make([]byte, 8)
		_, _ = rand.Read(b)
		for j := range b {
			b[j] = alphabet[int(b[j])%len(alphabet)]
		}
		codes[i] = string(b[:4]) + "-" + string(b[4:])
	}
	return codes
}

func normaliseRecoveryCode(code string) string {
	return strings.ToUpper(strings.ReplaceAll(strings.ReplaceAll(strings.TrimSpace(code), " ", ""), "-", ""))
}

// checkSecondFactorLocked verifies an authenticator or recovery code,
// consuming recovery codes and refusing reused authenticator codes.
func (s *AuthService) checkSecondFactorLocked(userID uuid.UUID, code string) bool {
	return s.secondFactorErrorLocked(userID, code) == nil
}

// secondFactorErrorLocked is checkSecondFactorLocked with the reason: nil,
// ErrTwoFactorReused (right code, already used) or ErrTwoFactorInvalid.
func (s *AuthService) secondFactorErrorLocked(userID uuid.UUID, code string) error {
	state := s.TwoFactor[userID]
	if state == nil || !state.Enabled {
		return ErrTwoFactorInvalid
	}
	if step := matchTOTP(state.Secret, code, time.Now()); step >= 0 {
		if step <= state.LastStep {
			return ErrTwoFactorReused
		}
		state.LastStep = step
		return nil
	}
	hash := hashInvitationToken(normaliseRecoveryCode(code))
	for i, h := range state.RecoveryHashes {
		if subtle.ConstantTimeCompare([]byte(h), []byte(hash)) == 1 {
			state.RecoveryHashes = append(state.RecoveryHashes[:i], state.RecoveryHashes[i+1:]...)
			return nil
		}
	}
	return ErrTwoFactorInvalid
}

// BeginTwoFactorSetup creates a new secret and returns it with the
// otpauth:// URL the authenticator app scans.
func (s *AuthService) BeginTwoFactorSetup(userID uuid.UUID) (string, string, error) {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	user := s.UsersByID[userID]
	if user == nil {
		return "", "", errors.New("user not found")
	}
	if s.TwoFactor == nil {
		s.TwoFactor = make(map[uuid.UUID]*TwoFactorState)
	}
	state := s.TwoFactor[userID]
	if state == nil {
		state = &TwoFactorState{}
		s.TwoFactor[userID] = state
	}
	if state.Enabled {
		return "", "", ErrTwoFactorAlreadyOn
	}
	state.PendingSecret = newTOTPSecret()
	label := url.PathEscape("Scrowpoint:" + user.Email)
	otpauth := fmt.Sprintf("otpauth://totp/%s?secret=%s&issuer=Scrowpoint&algorithm=SHA1&digits=%d&period=%d",
		label, state.PendingSecret, totpDigits, totpPeriod)
	return state.PendingSecret, otpauth, nil
}

// EnableTwoFactor confirms setup with a code from the app and returns the
// recovery codes, shown once.
func (s *AuthService) EnableTwoFactor(userID uuid.UUID, code string) ([]string, error) {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	state := s.TwoFactor[userID]
	user := s.UsersByID[userID]
	if state == nil || user == nil || state.PendingSecret == "" {
		return nil, ErrTwoFactorNotSetUp
	}
	step := matchTOTP(state.PendingSecret, code, time.Now())
	if step < 0 {
		return nil, ErrTwoFactorInvalid
	}
	codes := newRecoveryCodes()
	hashes := make([]string, len(codes))
	for i, c := range codes {
		hashes[i] = hashInvitationToken(normaliseRecoveryCode(c))
	}
	state.Secret, state.PendingSecret = state.PendingSecret, ""
	state.Enabled, state.RecoveryHashes, state.LastStep = true, hashes, step
	user.TwoFactorEnabled = true
	user.UpdatedAt = time.Now()
	return codes, nil
}

// DisableTwoFactor turns 2FA off; it needs a current authenticator or
// recovery code.
func (s *AuthService) DisableTwoFactor(userID uuid.UUID, code string) error {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	state := s.TwoFactor[userID]
	if state == nil || !state.Enabled {
		return ErrTwoFactorOff
	}
	if !s.checkSecondFactorLocked(userID, code) {
		return ErrTwoFactorInvalid
	}
	delete(s.TwoFactor, userID)
	if user := s.UsersByID[userID]; user != nil {
		user.TwoFactorEnabled = false
		user.UpdatedAt = time.Now()
	}
	return nil
}

// RequireSecondFactor is used before sensitive actions (payouts, email
// change). It passes when 2FA is off, and otherwise needs a valid code.
func (s *AuthService) RequireSecondFactor(userID uuid.UUID, code string) error {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	state := s.TwoFactor[userID]
	if state == nil || !state.Enabled {
		return nil
	}
	if strings.TrimSpace(code) == "" {
		return ErrTwoFactorRequired
	}
	return s.secondFactorErrorLocked(userID, code)
}

// TwoFactorEnabled reports whether a user has 2FA on.
func (s *AuthService) TwoFactorEnabled(userID uuid.UUID) bool {
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	state := s.TwoFactor[userID]
	return state != nil && state.Enabled
}

// MFASessionEmail is the email of the account a held (waiting for its 2FA
// code) sign-in belongs to, or "".
func (s *AuthService) MFASessionEmail(sessionID uuid.UUID) string {
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	session := s.Sessions[sessionID]
	if session == nil || session.Scope != SessionScopeMFA {
		return ""
	}
	if user := s.UsersByID[session.UserID]; user != nil {
		return user.Email
	}
	return ""
}

// HoldSessionForMFA turns a just-created sign-in session into a short-lived
// one that can only complete the second step.
func (s *AuthService) HoldSessionForMFA(sessionID uuid.UUID) {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	if session := s.Sessions[sessionID]; session != nil {
		session.Scope = SessionScopeMFA
		session.ExpiresAt = time.Now().Add(mfaLoginTTL)
	}
}

// CompleteMFALogin checks the second-factor code for a held session and, if
// it's right, turns it into a normal session. Too many wrong codes end it.
func (s *AuthService) CompleteMFALogin(sessionID uuid.UUID, code string) (*db.User, *Session, error) {
	user, session, _, err := s.CompleteMFALoginCounted(sessionID, code)
	return user, session, err
}

// CompleteMFALoginCounted is CompleteMFALogin that also says whether the code
// was a wrong guess (so the caller can count it against the account).
func (s *AuthService) CompleteMFALoginCounted(sessionID uuid.UUID, code string) (*db.User, *Session, bool, error) {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	session := s.Sessions[sessionID]
	if session == nil || session.Scope != SessionScopeMFA || session.IsRevoked || !time.Now().Before(session.ExpiresAt) {
		return nil, nil, false, ErrMFASessionExpired
	}
	if err := s.secondFactorErrorLocked(session.UserID, code); err != nil {
		if err == ErrTwoFactorReused {
			// A correct but already-used code isn't a guess; don't count it.
			return nil, nil, false, err
		}
		session.MFAAttempts++
		if session.MFAAttempts >= mfaMaxAttempts {
			session.IsRevoked = true
			return nil, nil, true, ErrMFASessionExpired
		}
		return nil, nil, true, ErrTwoFactorInvalid
	}
	user := s.UsersByID[session.UserID]
	if user == nil || user.IsSuspended {
		return nil, nil, false, ErrSessionInvalid
	}
	// The owner still has their authenticator, so any open recovery request
	// (possibly from someone who only knows the password) is void.
	s.cancelOpenRecoveriesLocked(session.UserID)
	now := time.Now()
	session.Scope = ""
	session.ExpiresAt = now.Add(SessionTTL)
	session.LastSeenAt = now
	return user, session, false, nil
}

// SetSessionIdleLock turns the 30-minute inactivity sign-out on or off.
func (s *AuthService) SetSessionIdleLock(userID uuid.UUID, enabled bool) (*db.User, error) {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	user := s.UsersByID[userID]
	if user == nil {
		return nil, errors.New("user not found")
	}
	user.SessionIdleLock = enabled
	user.UpdatedAt = time.Now()
	if enabled {
		// Start the clock now so existing sessions aren't instantly timed out.
		for _, id := range s.UserSessions[userID] {
			if session := s.Sessions[id]; session != nil {
				session.LastSeenAt = time.Now()
			}
		}
	}
	return user, nil
}
