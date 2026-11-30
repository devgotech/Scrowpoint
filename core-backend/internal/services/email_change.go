package services

import (
	"crypto/rand"
	"crypto/subtle"
	"errors"
	"fmt"
	"math/big"
	"net/mail"
	"strings"
	"time"

	"github.com/google/uuid"
)

// Changing the sign-in email needs two codes: one sent to the new address
// (proves the user owns it) and one sent to the current address (proves it's
// really them, including Google/Facebook accounts that have no password).
// Codes are hashed, expire after 10 minutes, and allow 5 wrong tries.

const (
	emailChangeTTL         = 10 * time.Minute
	emailChangeMaxAttempts = 5
)

var (
	ErrEmailChangeNotFound = errors.New("start the email change again; that request has expired")
	ErrEmailChangeCodes    = errors.New("one or both codes are wrong")
	ErrEmailUnavailable    = errors.New("that email address can't be used")
)

type pendingEmailChange struct {
	NewEmail        string
	CurrentCodeHash string
	NewCodeHash     string
	ExpiresAt       time.Time
	Attempts        int
}

func sixDigitCode() string {
	n, _ := rand.Int(rand.Reader, big.NewInt(1000000))
	return fmt.Sprintf("%06d", n.Int64())
}

// RequestEmailChange validates the new address and returns the codes to send
// to the current and new addresses, plus the current address.
func (s *AuthService) RequestEmailChange(userID uuid.UUID, newEmail string) (currentEmail, currentCode, newCode string, err error) {
	parsed, err := mail.ParseAddress(strings.TrimSpace(newEmail))
	if err != nil || parsed.Address != strings.TrimSpace(newEmail) {
		return "", "", "", errors.New("enter a valid email address")
	}
	clean := strings.ToLower(parsed.Address)

	s.Mu.Lock()
	defer s.Mu.Unlock()
	user := s.UsersByID[userID]
	if user == nil {
		return "", "", "", errors.New("user not found")
	}
	if clean == user.Email {
		return "", "", "", errors.New("that's already your email address")
	}
	if _, taken := s.UsersByEmail[clean]; taken {
		return "", "", "", ErrEmailUnavailable
	}
	if s.EmailChanges == nil {
		s.EmailChanges = make(map[uuid.UUID]*pendingEmailChange)
	}
	currentCode, newCode = sixDigitCode(), sixDigitCode()
	s.EmailChanges[userID] = &pendingEmailChange{
		NewEmail:        clean,
		CurrentCodeHash: hashInvitationToken(currentCode),
		NewCodeHash:     hashInvitationToken(newCode),
		ExpiresAt:       time.Now().Add(emailChangeTTL),
	}
	return user.Email, currentCode, newCode, nil
}

// ConfirmEmailChange checks both codes (and the 2FA code when 2FA is on), then
// switches the sign-in email. It returns the old and new addresses.
func (s *AuthService) ConfirmEmailChange(userID uuid.UUID, currentCode, newCode, twoFactorCode string) (string, string, error) {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	pending := s.EmailChanges[userID]
	user := s.UsersByID[userID]
	if pending == nil || user == nil || time.Now().After(pending.ExpiresAt) {
		delete(s.EmailChanges, userID)
		return "", "", ErrEmailChangeNotFound
	}
	currentOK := subtle.ConstantTimeCompare([]byte(hashInvitationToken(strings.TrimSpace(currentCode))), []byte(pending.CurrentCodeHash)) == 1
	newOK := subtle.ConstantTimeCompare([]byte(hashInvitationToken(strings.TrimSpace(newCode))), []byte(pending.NewCodeHash)) == 1
	if !currentOK || !newOK {
		pending.Attempts++
		if pending.Attempts >= emailChangeMaxAttempts {
			delete(s.EmailChanges, userID)
			return "", "", ErrEmailChangeNotFound
		}
		return "", "", ErrEmailChangeCodes
	}
	if state := s.TwoFactor[userID]; state != nil && state.Enabled {
		if strings.TrimSpace(twoFactorCode) == "" {
			return "", "", ErrTwoFactorRequired
		}
		if !s.checkSecondFactorLocked(userID, twoFactorCode) {
			return "", "", ErrTwoFactorInvalid
		}
	}
	if _, taken := s.UsersByEmail[pending.NewEmail]; taken {
		delete(s.EmailChanges, userID)
		return "", "", ErrEmailUnavailable
	}
	oldEmail := user.Email
	now := time.Now()
	delete(s.UsersByEmail, oldEmail)
	user.Email = pending.NewEmail
	user.EmailVerifiedAt = &now
	user.UpdatedAt = now
	s.UsersByEmail[user.Email] = user
	delete(s.EmailChanges, userID)
	return oldEmail, user.Email, nil
}
