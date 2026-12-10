package services

import (
	"errors"
	"log"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// Staff accounts (admin, mediator, senior mediator, support) moderate the
// marketplace, so they never trade on it: no buying, no selling, no payouts.
// Their identity is checked at hiring, off the platform, so they have no
// Smile ID check, and they get no founding perk, invite link or fee credit.
// Staff who want to trade use a separate personal account, which goes through
// the normal checks. The server enforces all of this; the website only hides
// what a staff account can't use.

// ErrStaffCannotTrade means a staff account tried to buy, sell or be paid out.
var ErrStaffCannotTrade = errors.New("Staff accounts can't buy or sell. Use a personal account to trade.")

// ErrStaffNoIdentityCheck means a staff account tried to start an identity check.
var ErrStaffNoIdentityCheck = errors.New("Staff accounts don't need an identity check. Yours is done when you're hired.")

// ErrStaffNoRewards means a staff account asked for a founding place, invite
// link or fee credit.
var ErrStaffNoRewards = errors.New("Staff accounts don't get founding perks, invite links or fee credit.")

// IsStaffRefusal reports whether err is one of the staff-account refusals
// above. Handlers answer these with 403.
func IsStaffRefusal(err error) bool {
	return errors.Is(err, ErrStaffCannotTrade) || errors.Is(err, ErrStaffNoIdentityCheck) || errors.Is(err, ErrStaffNoRewards)
}

// userIsStaff reports whether the account exists and is a staff account.
func (s *AuthService) userIsStaff(id uuid.UUID) bool {
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	u, ok := s.UsersByID[id]
	return ok && db.IsStaffRole(u.Role)
}

// clearStaffPerksLocked removes the founding place and invite codes from a
// staff account. The caller holds s.Mu. It reports whether anything changed.
func clearStaffPerksLocked(u *db.User, now time.Time) bool {
	if u.FoundingMemberSince == nil && u.ReferralCode == "" {
		return false
	}
	u.FoundingMemberSince = nil
	u.ReferralCode = ""
	u.UpdatedAt = now
	return true
}

// ChangeRole sets an account's role. When the account becomes staff, its
// founding place, invite code and unused fee credit are cleared at once (the
// credit through OnBecameStaff, set by the app).
func (s *AuthService) ChangeRole(userID uuid.UUID, role db.UserRole) (*db.User, error) {
	s.Mu.Lock()
	u, ok := s.UsersByID[userID]
	if !ok || u.DeletedAt != nil {
		s.Mu.Unlock()
		return nil, errors.New("user not found")
	}
	now := time.Now()
	u.Role = role
	u.UpdatedAt = now
	becameStaff := db.IsStaffRole(role)
	if becameStaff {
		clearStaffPerksLocked(u, now)
	}
	hook := s.OnBecameStaff
	copied := *u
	s.Mu.Unlock()
	if becameStaff && hook != nil {
		hook(userID)
	}
	return &copied, nil
}

// StaffCleanup says how much ClearStaffPerks removed.
type StaffCleanup struct {
	Founding int // staff accounts that lost a founding place
	Codes    int // staff accounts that lost an invite code
	Credit   int // staff accounts that lost unused fee credit
}

// ClearStaffPerks removes founding places, invite codes and unused fee credit
// from every staff account. It is safe to run on every start: once clean, it
// changes nothing. Customers are never touched.
func ClearStaffPerks(auth *AuthService, rewards *RewardService, now time.Time) StaffCleanup {
	var out StaffCleanup
	var staffIDs []uuid.UUID
	auth.Mu.Lock()
	for _, u := range auth.UsersByID {
		if !db.IsStaffRole(u.Role) {
			continue
		}
		staffIDs = append(staffIDs, u.ID)
		hadFounding, hadCode := u.FoundingMemberSince != nil, u.ReferralCode != ""
		if clearStaffPerksLocked(u, now) {
			if hadFounding {
				out.Founding++
			}
			if hadCode {
				out.Codes++
			}
		}
	}
	auth.Mu.Unlock()
	if rewards != nil {
		for _, id := range staffIDs {
			if rewards.ClearStaffCredit(id, now) > 0 {
				out.Credit++
			}
		}
	}
	if out.Founding+out.Codes+out.Credit > 0 {
		log.Printf("[STAFF] Cleared perks from staff accounts: %d founding, %d invite codes, %d fee credit", out.Founding, out.Codes, out.Credit)
	}
	return out
}

// ClearStaffCredit cancels all of a staff account's unused credit and returns
// the amount.
func (r *RewardService) ClearStaffCredit(userID uuid.UUID, now time.Time) float64 {
	r.mu.Lock()
	defer r.mu.Unlock()
	total := 0.0
	for _, lot := range r.openLotsLocked(userID, now) {
		r.entries[userID] = append(r.entries[userID], &CreditEntry{
			ID: uuid.New(), UserID: userID, Kind: CreditCancel, Amount: -lot.remaining,
			LotID: lot.id, Reason: "Staff accounts don't get fee credit", CreatedAt: now,
		})
		total = db.RoundToKobo(total + lot.remaining)
	}
	return total
}
