package services

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"strings"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// Founding-group membership and invite codes on accounts (W6; the rules are in
// context_docs/14_referral_rewards.md). The fee waiver, friend discount and
// referrer credit are applied elsewhere, once orders can complete for real.

const (
	// FoundingPerkWindow is how long a founding member has to use their
	// fee-free first purchase.
	FoundingPerkWindow = 90 * 24 * time.Hour
	// ReferralClaimWindow is how long after sign-up an account can still record
	// who invited it. After that the referral is fixed (usually: none).
	ReferralClaimWindow = 7 * 24 * time.Hour
)

// ErrInvalidFoundingInvite means the invite code isn't one an admin sent.
var ErrInvalidFoundingInvite = errors.New("this invite link isn't valid. Check the link in your invite email")

// ErrFoundingInviteNotYours means an account that already existed before the
// invite was sent, with a different email, tried to use someone else's invite
// (for example an admin opening the link to check it).
var ErrFoundingInviteNotYours = errors.New("this invite is for someone else. Open it signed out, or ask them to create their own account")

// ErrInviteRequired is returned when sign-ups are invite-only and the new
// account has no unused founding invite.
var ErrInviteRequired = errors.New("Scrowpoint is invite-only for now. Join the waitlist and we'll email you an invite")

// InviteOnlySignups reports whether new accounts need a founding invite.
// SIGNUP_MODE=open or invite_only decides it; otherwise it's on everywhere
// except development and tests, so staging and production are closed by
// default until launch.
func InviteOnlySignups() bool {
	switch strings.ToLower(strings.TrimSpace(os.Getenv("SIGNUP_MODE"))) {
	case "open":
		return false
	case "invite_only", "invite-only", "invite":
		return true
	}
	switch strings.ToLower(strings.TrimSpace(os.Getenv("ENV"))) {
	case "", "development", "test":
		return false
	}
	return true
}

// InviteGate is the AuthService.SignupGate for invite-only sign-ups: a new
// account needs an unused founding invite, either from its invite link or
// sent to its email address.
func InviteGate(waitlist *WaitlistService) func(email, inviteCode string) error {
	return func(email, inviteCode string) error {
		if waitlist != nil && waitlist.HasUnusedInvite(email, inviteCode) {
			return nil
		}
		return ErrInviteRequired
	}
}

// ReferralStatus is what an account sees about its own founding place and
// invite link.
type ReferralStatus struct {
	FoundingMember        bool       `json:"foundingMember"`
	FoundingMemberSince   *time.Time `json:"foundingMemberSince,omitempty"`
	FoundingPerkExpiresAt *time.Time `json:"foundingPerkExpiresAt,omitempty"`
	ReferralCode          string     `json:"referralCode"`
	Referred              bool       `json:"referred"`
}

// ReferralClaimInput carries the codes the website kept from the link the
// person arrived with: ?invite= (a founding invite) and ?ref= (a friend's link).
type ReferralClaimInput struct {
	Invite string `json:"invite,omitempty"`
	Ref    string `json:"ref,omitempty"`
}

type FoundingService struct {
	auth     *AuthService
	waitlist *WaitlistService
}

func NewFoundingService(auth *AuthService, waitlist *WaitlistService) *FoundingService {
	return &FoundingService{auth: auth, waitlist: waitlist}
}

// Status returns the account's founding place and invite code, giving it a
// code the first time.
func (s *FoundingService) Status(_ context.Context, userID uuid.UUID) (*ReferralStatus, error) {
	s.auth.Mu.Lock()
	defer s.auth.Mu.Unlock()
	user, ok := s.auth.UsersByID[userID]
	if !ok || user.DeletedAt != nil {
		return nil, errors.New("user not found")
	}
	if db.IsStaffRole(user.Role) {
		return nil, ErrStaffNoRewards
	}
	s.ensureReferralCodeLocked(user, time.Now())
	return referralStatusOf(user), nil
}

// Claim links an account to its founding invite and records who referred it.
//
// Founding: an explicit invite code must be one an admin sent and no other
// account has used. Without a code, an invited waitlist entry with the
// account's email is linked automatically (so Google and Facebook sign-ups
// count too).
//
// Referral: set once, within ReferralClaimWindow of sign-up. A founding
// member's waitlist referrer wins over a ?ref= link. Unknown codes and the
// account's own codes are ignored rather than refused.
func (s *FoundingService) Claim(_ context.Context, userID uuid.UUID, in ReferralClaimInput, now time.Time) (*ReferralStatus, error) {
	user, err := s.snapshotUser(userID)
	if err != nil {
		return nil, err
	}
	if db.IsStaffRole(user.Role) {
		return nil, ErrStaffNoRewards
	}

	var entry *db.WaitlistEntry
	explicit := strings.TrimSpace(in.Invite) != ""
	if user.FoundingMemberSince == nil {
		if explicit {
			e, ok := s.waitlist.EntryByCode(in.Invite)
			if !ok || e.InvitedAt == nil {
				return nil, ErrInvalidFoundingInvite
			}
			// The invite is for the person it was sent to. An account made
			// before the invite went out, under another email, is someone
			// else who opened the link (often an admin checking it).
			if !strings.EqualFold(e.Email, user.Email) && user.CreatedAt.Before(*e.InvitedAt) {
				return nil, ErrFoundingInviteNotYours
			}
			entry = &e
		} else if e, ok := s.waitlist.EntryByEmail(user.Email); ok && e.InvitedAt != nil {
			entry = &e
		}
	}
	if entry != nil {
		if err := s.waitlist.markClaimed(entry.ID, user.ID, now); err != nil {
			if explicit {
				return nil, err
			}
			entry = nil
		}
	}

	refCode := ""
	if user.ReferredByCode == "" && now.Sub(user.CreatedAt) <= ReferralClaimWindow {
		candidates := []string{in.Ref}
		if entry != nil && entry.ReferredBy != "" {
			candidates = []string{entry.ReferredBy}
		}
		for _, c := range candidates {
			if code := strings.ToUpper(strings.TrimSpace(c)); code != "" && s.validReferrerFor(code, user) {
				refCode = code
				break
			}
		}
	}

	s.auth.Mu.Lock()
	defer s.auth.Mu.Unlock()
	u, ok := s.auth.UsersByID[userID]
	if !ok || u.DeletedAt != nil {
		if entry != nil {
			s.waitlist.releaseClaim(entry.ID, userID)
		}
		return nil, errors.New("user not found")
	}
	if db.IsStaffRole(u.Role) {
		if entry != nil {
			s.waitlist.releaseClaim(entry.ID, userID)
		}
		return nil, ErrStaffNoRewards
	}
	if entry != nil && u.FoundingMemberSince == nil {
		at := now
		u.FoundingMemberSince = &at
		// A founding member keeps the code from their waitlist invite link,
		// unless the account already gave out another code that someone used.
		if u.ReferralCode == "" || !s.codeUsedLocked(u.ReferralCode) {
			u.ReferralCode = entry.ReferralCode
		}
		u.UpdatedAt = now
	}
	if refCode != "" && u.ReferredByCode == "" {
		u.ReferredByCode = refCode
		u.UpdatedAt = now
	}
	s.ensureReferralCodeLocked(u, now)
	return referralStatusOf(u), nil
}

// ReferrerOf returns the account that owns a referral code: an account's own
// code, or a waitlist code once its owner has an account.
func (s *FoundingService) ReferrerOf(code string) (uuid.UUID, bool) {
	code = strings.ToUpper(strings.TrimSpace(code))
	if code == "" {
		return uuid.Nil, false
	}
	s.auth.Mu.RLock()
	for _, u := range s.auth.UsersByID {
		if u.DeletedAt == nil && strings.EqualFold(u.ReferralCode, code) {
			s.auth.Mu.RUnlock()
			return u.ID, true
		}
	}
	s.auth.Mu.RUnlock()
	e, ok := s.waitlist.EntryByCode(code)
	if !ok {
		return uuid.Nil, false
	}
	if e.AccountID != nil {
		return *e.AccountID, true
	}
	s.auth.Mu.RLock()
	defer s.auth.Mu.RUnlock()
	if u, ok := s.auth.UsersByEmail[strings.ToLower(e.Email)]; ok && u.DeletedAt == nil {
		return u.ID, true
	}
	return uuid.Nil, false
}

func (s *FoundingService) snapshotUser(userID uuid.UUID) (db.User, error) {
	s.auth.Mu.RLock()
	defer s.auth.Mu.RUnlock()
	u, ok := s.auth.UsersByID[userID]
	if !ok || u.DeletedAt != nil {
		return db.User{}, errors.New("user not found")
	}
	return *u, nil
}

// validReferrerFor reports whether code belongs to someone other than user:
// a waitlist sign-up or an account.
func (s *FoundingService) validReferrerFor(code string, user db.User) bool {
	if strings.EqualFold(code, user.ReferralCode) {
		return false
	}
	if e, ok := s.waitlist.EntryByCode(code); ok {
		if strings.EqualFold(e.Email, user.Email) || (e.AccountID != nil && *e.AccountID == user.ID) {
			return false
		}
		return true
	}
	id, ok := s.ReferrerOf(code)
	return ok && id != user.ID
}

// codeUsedLocked reports whether any account signed up with this code. The
// caller holds s.auth.Mu.
func (s *FoundingService) codeUsedLocked(code string) bool {
	for _, other := range s.auth.UsersByID {
		if strings.EqualFold(other.ReferredByCode, code) {
			return true
		}
	}
	return false
}

// ensureReferralCodeLocked gives the account an invite code if it has none.
// The caller holds s.auth.Mu.
func (s *FoundingService) ensureReferralCodeLocked(u *db.User, now time.Time) {
	if u.ReferralCode != "" {
		return
	}
	for {
		code := generateAccountReferralCode(u.Name)
		if s.waitlist.HasCode(code) {
			continue
		}
		taken := false
		for _, other := range s.auth.UsersByID {
			if strings.EqualFold(other.ReferralCode, code) {
				taken = true
				break
			}
		}
		if !taken {
			u.ReferralCode = code
			u.UpdatedAt = now
			return
		}
	}
}

// generateAccountReferralCode makes codes like SP-ADA4F2C: three letters of
// the name and four random hex digits. Waitlist codes look like SP-C1-ADA4F2.
func generateAccountReferralCode(name string) string {
	prefix := ""
	for _, ch := range strings.ToUpper(name) {
		if ch >= 'A' && ch <= 'Z' {
			prefix += string(ch)
			if len(prefix) == 3 {
				break
			}
		}
	}
	if len(prefix) < 3 {
		prefix = "SPX"
	}
	b := make([]byte, 2)
	_, _ = rand.Read(b)
	return fmt.Sprintf("SP-%s%s", prefix, strings.ToUpper(hex.EncodeToString(b)))
}

func referralStatusOf(u *db.User) *ReferralStatus {
	st := &ReferralStatus{
		FoundingMember: u.FoundingMemberSince != nil,
		ReferralCode:   u.ReferralCode,
		Referred:       u.ReferredByCode != "",
	}
	if u.FoundingMemberSince != nil {
		since := *u.FoundingMemberSince
		until := since.Add(FoundingPerkWindow)
		st.FoundingMemberSince = &since
		st.FoundingPerkExpiresAt = &until
	}
	return st
}
