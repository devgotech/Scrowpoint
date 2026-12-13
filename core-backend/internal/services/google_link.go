package services

import (
	"errors"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"
)

var (
	// ErrReconfirmPassword: the account has a password, and none was sent.
	ErrReconfirmPassword = errors.New("enter your password to confirm it's you")
	// ErrReconfirmLocked: too many wrong passwords or codes in a short time.
	ErrReconfirmLocked = errors.New("too many wrong attempts; wait 15 minutes and try again")
	// ErrGoogleEmailMismatch: the Google account's email isn't the account's.
	ErrGoogleEmailMismatch = errors.New("that Google account uses a different email. Only a Google account with the same email as your Scrowpoint account can be linked")
	// ErrGoogleNotLinked: there is nothing to unlink.
	ErrGoogleNotLinked = errors.New("no Google account is linked")
	// ErrGoogleNeedsPassword: Google is the only way into this account.
	ErrGoogleNeedsPassword = errors.New("Google is the only way you can sign in. Set a password first, then unlink Google")
)

const (
	reconfirmMaxFailures = 5
	reconfirmWindow      = 15 * time.Minute
)

// GoogleLinkStatus is what the signed-in user may see about a linked Google
// account. Email is masked.
type GoogleLinkStatus struct {
	Linked bool   `json:"linked"`
	Email  string `json:"email,omitempty"`
	// NeedsPassword and NeedsTwoFactor say which proofs linking or unlinking asks for.
	NeedsPassword  bool `json:"needsPassword"`
	NeedsTwoFactor bool `json:"needsTwoFactor"`
	// CanUnlink is false when Google is the only way to sign in.
	CanUnlink bool `json:"canUnlink"`
}

// MaskGoogleEmail shows enough of an address to recognise it: a...@gmail.com.
func MaskGoogleEmail(email string) string {
	at := strings.LastIndex(email, "@")
	if at <= 0 {
		return ""
	}
	return email[:1] + "..." + email[at:]
}

func (s *AuthService) hasPasswordLocked(userID uuid.UUID) bool {
	user := s.UsersByID[userID]
	return user != nil && !user.PasswordUnset && user.PasswordHash != ""
}

// GoogleLinkStatus reports whether Google is linked, as a masked email.
func (s *AuthService) GoogleLinkStatus(userID uuid.UUID) GoogleLinkStatus {
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	st := GoogleLinkStatus{}
	for sub, owner := range s.GoogleAccounts {
		if owner == userID {
			st.Linked = true
			st.Email = MaskGoogleEmail(s.GoogleEmails[sub])
			break
		}
	}
	st.NeedsPassword = s.hasPasswordLocked(userID)
	if state := s.TwoFactor[userID]; state != nil && state.Enabled {
		st.NeedsTwoFactor = true
	}
	st.CanUnlink = st.NeedsPassword
	return st
}

// reconfirmLocked checks a fresh proof that the person at the keyboard owns
// the account: the password if the account has one, and the two-step code if
// two-step sign-in is on. Wrong tries are counted per account, and too many
// lock it for a while. An account with neither (made with Google, no two-step)
// has nothing to ask; the caller decides what that means.
func (s *AuthService) reconfirmLocked(userID uuid.UUID, password, code string) error {
	user := s.UsersByID[userID]
	if user == nil || user.DeletedAt != nil {
		return errors.New("user not found")
	}
	now := time.Now()
	kept := s.reconfirmFailures[userID][:0]
	for _, t := range s.reconfirmFailures[userID] {
		if now.Sub(t) < reconfirmWindow {
			kept = append(kept, t)
		}
	}
	if s.reconfirmFailures == nil {
		s.reconfirmFailures = make(map[uuid.UUID][]time.Time)
	}
	s.reconfirmFailures[userID] = kept
	if len(kept) >= reconfirmMaxFailures {
		return ErrReconfirmLocked
	}
	fail := func(err error) error {
		s.reconfirmFailures[userID] = append(s.reconfirmFailures[userID], now)
		return err
	}
	if s.hasPasswordLocked(userID) {
		if password == "" {
			return ErrReconfirmPassword
		}
		if bcrypt.CompareHashAndPassword([]byte(user.PasswordHash), []byte(password)) != nil {
			return fail(errors.New("that password is incorrect"))
		}
	}
	if state := s.TwoFactor[userID]; state != nil && state.Enabled {
		if strings.TrimSpace(code) == "" {
			return ErrTwoFactorRequired
		}
		if err := s.secondFactorErrorLocked(userID, code); err != nil {
			if err == ErrTwoFactorReused {
				return err
			}
			return fail(err)
		}
	}
	delete(s.reconfirmFailures, userID)
	return nil
}

// LinkGoogleConfirmed links a verified Google account after the user proves
// it's them. The Google account's email must be the account's own email.
// Accounts with no password and no two-step code (created with Google) are
// confirmed by that Google sign-in itself: it has to be for their own email.
func (s *AuthService) LinkGoogleConfirmed(userID uuid.UUID, identity *GoogleIdentity, password, code string) (changed, replaced bool, err error) {
	if identity == nil || identity.Subject == "" {
		return false, false, errors.New("invalid Google identity")
	}
	s.Mu.Lock()
	err = s.reconfirmLocked(userID, password, code)
	var accountEmail string
	if err == nil {
		accountEmail = s.UsersByID[userID].Email
	}
	s.Mu.Unlock()
	if err != nil {
		return false, false, err
	}
	if !strings.EqualFold(strings.TrimSpace(identity.Email), strings.TrimSpace(accountEmail)) {
		return false, false, ErrGoogleEmailMismatch
	}
	return s.LinkGoogleAccountChanged(userID, identity)
}

// UnlinkGoogle removes the linked Google account after the user proves it's
// them. It returns the Google email that was linked (for the notice). It
// refuses when Google is the only way to sign in.
func (s *AuthService) UnlinkGoogle(userID uuid.UUID, password, code string) (googleEmail string, err error) {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	if s.UsersByID[userID] == nil {
		return "", errors.New("user not found")
	}
	var subject string
	for sub, owner := range s.GoogleAccounts {
		if owner == userID {
			subject = sub
			break
		}
	}
	if subject == "" {
		return "", ErrGoogleNotLinked
	}
	if !s.hasPasswordLocked(userID) {
		return "", ErrGoogleNeedsPassword
	}
	if err := s.reconfirmLocked(userID, password, code); err != nil {
		return "", err
	}
	googleEmail = s.GoogleEmails[subject]
	delete(s.GoogleAccounts, subject)
	delete(s.GoogleEmails, subject)
	return googleEmail, nil
}

// GoogleLinkReviewItem is one Google link that predates the same-email rule.
// Emails are masked; Reason is "unknown" (no Google email stored yet) or
// "different" (the Google email isn't the account's).
type GoogleLinkReviewItem struct {
	UserID       uuid.UUID `json:"userId"`
	GoogleEmail  string    `json:"googleEmail,omitempty"`
	AccountEmail string    `json:"accountEmail"`
	Reason       string    `json:"reason"`
}

// GoogleLinkReport is the staff view of Google links whose stored Google
// email is unknown or differs from the account email. When a link was made
// isn't recorded, so it isn't shown.
type GoogleLinkReport struct {
	Count     int                    `json:"count"`
	Unknown   int                    `json:"unknown"`
	Different int                    `json:"different"`
	Links     []GoogleLinkReviewItem `json:"links"`
}

// GoogleLinkReview lists the links the owner may want to look at, masked.
func (s *AuthService) GoogleLinkReview() GoogleLinkReport {
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	out := GoogleLinkReport{Links: []GoogleLinkReviewItem{}}
	for sub, owner := range s.GoogleAccounts {
		user := s.UsersByID[owner]
		if user == nil || user.DeletedAt != nil {
			continue
		}
		stored := s.GoogleEmails[sub]
		reason := ""
		switch {
		case stored == "":
			reason = "unknown"
			out.Unknown++
		case !strings.EqualFold(stored, strings.TrimSpace(user.Email)):
			reason = "different"
			out.Different++
		default:
			continue
		}
		out.Links = append(out.Links, GoogleLinkReviewItem{
			UserID:       owner,
			GoogleEmail:  MaskGoogleEmail(stored),
			AccountEmail: MaskGoogleEmail(user.Email),
			Reason:       reason,
		})
	}
	sort.Slice(out.Links, func(i, j int) bool { return out.Links[i].UserID.String() < out.Links[j].UserID.String() })
	out.Count = len(out.Links)
	return out
}
