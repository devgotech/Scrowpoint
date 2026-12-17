package services

import (
	"crypto/subtle"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"

	"core-backend/internal/db"
)

// Setting a password while signed in (Settings > Security). Accounts made
// with Google or Facebook have only a random password nobody knows, and
// anyone who forgot theirs can't use "Change password" either. Both get a
// 6-digit code emailed to the account; entering it with a new password sets
// it and signs every other device out. The code proves the inbox, so a
// stolen session alone can't add a password to someone's account.

const (
	passwordSetTTL         = 15 * time.Minute
	passwordSetMaxAttempts = 5
)

var (
	ErrPasswordSetExpired = errors.New("that code has expired; ask for a new one")
	ErrPasswordSetCode    = errors.New("that code is wrong")
)

type pendingPasswordSet struct {
	CodeHash  string
	ExpiresAt time.Time
	Attempts  int
}

// checkNewPassword applies the password rules: 8+ characters (12+ for
// staff), at most MaxPasswordLength.
func checkNewPassword(user *db.User, password string) error {
	min := MinPasswordLength
	if db.IsStaffRole(user.Role) {
		min = MinStaffPasswordLength
	}
	if len(password) < min {
		return fmt.Errorf("your new password needs at least %d characters", min)
	}
	if len(password) > MaxPasswordLength {
		return fmt.Errorf("your new password can be at most %d characters", MaxPasswordLength)
	}
	return checkPasswordStrength(password)
}

// StartPasswordSet makes a code to email to the account. A new request
// replaces the last code.
func (s *AuthService) StartPasswordSet(userID uuid.UUID) (email, code string, err error) {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	user := s.UsersByID[userID]
	if user == nil || user.DeletedAt != nil {
		return "", "", errors.New("user not found")
	}
	if s.passwordSets == nil {
		s.passwordSets = map[uuid.UUID]*pendingPasswordSet{}
	}
	code = sixDigitCode()
	s.passwordSets[userID] = &pendingPasswordSet{CodeHash: hashInvitationToken(code), ExpiresAt: time.Now().Add(passwordSetTTL)}
	return user.Email, code, nil
}

// SetPasswordWithCode checks the emailed code and sets the new password. Every
// other device is signed out; keepSessionID stays signed in.
func (s *AuthService) SetPasswordWithCode(userID, keepSessionID uuid.UUID, code, newPassword string) error {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	user := s.UsersByID[userID]
	if user == nil || user.DeletedAt != nil {
		return errors.New("user not found")
	}
	p := s.passwordSets[userID]
	if p == nil || time.Now().After(p.ExpiresAt) {
		delete(s.passwordSets, userID)
		return ErrPasswordSetExpired
	}
	if subtle.ConstantTimeCompare([]byte(hashInvitationToken(strings.TrimSpace(code))), []byte(p.CodeHash)) != 1 {
		p.Attempts++
		if p.Attempts >= passwordSetMaxAttempts {
			delete(s.passwordSets, userID)
			return ErrPasswordSetExpired
		}
		return ErrPasswordSetCode
	}
	if err := checkNewPassword(user, newPassword); err != nil {
		return err
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(newPassword), bcrypt.DefaultCost)
	if err != nil {
		return errors.New("failed to hash password")
	}
	delete(s.passwordSets, userID)
	user.PasswordHash = string(hash)
	user.PasswordUnset = false
	user.UpdatedAt = time.Now()
	for _, sid := range s.UserSessions[userID] {
		if sess, ok := s.Sessions[sid]; ok && sid != keepSessionID {
			sess.IsRevoked = true
		}
	}
	return nil
}

// FacebookLinked reports whether a Facebook account can sign in to this account.
func (s *AuthService) FacebookLinked(userID uuid.UUID) bool {
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	for _, owner := range s.FacebookAccounts {
		if owner == userID {
			return true
		}
	}
	return false
}
