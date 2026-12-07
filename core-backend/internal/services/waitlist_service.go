package services

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"net/mail"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// waitlistFoundingSlots is the size of the founding group.
const waitlistFoundingSlots = 500

// Entries created by earlier versions as made-up examples. They are removed
// when saved data is loaded, so they never count as real sign-ups.
const (
	legacySeedWaitlistEmail = "chidi@scrowpoint.com"
	legacySeedWaitlistCode  = "SP-C1-CHIDI"
)

type WaitlistSignupInput struct {
	FullName        string   `json:"fullName"`
	Email           string   `json:"email"`
	Phone           string   `json:"phone"`
	Role            string   `json:"role"`
	City            string   `json:"city"`
	FavoriteGadgets []string `json:"favoriteGadgets"`
	MonthlyVolume   string   `json:"monthlyVolume"`
	ReferredBy      string   `json:"referredBy,omitempty"`
}

// WaitlistPublicEntry is what a sign-up may see about their own place. It
// leaves out contact details, so it is safe to return to whoever holds the
// referral code (which people share publicly in their invite link).
type WaitlistPublicEntry struct {
	FirstName        string `json:"firstName"`
	ReferralCode     string `json:"referralCode"`
	ReferralCount    int    `json:"referralCount"`
	QueuePosition    int    `json:"queuePosition"`
	PriorityUnlocked bool   `json:"priorityUnlocked"`
}

type WaitlistStatusResponse struct {
	CohortName     string               `json:"cohortName"`
	TotalSlots     int                  `json:"totalSlots"`
	ClaimedSlots   int                  `json:"claimedSlots"`
	RemainingSlots int                  `json:"remainingSlots"`
	Entry          *WaitlistPublicEntry `json:"entry,omitempty"`
}

// WaitlistJoinResult is the outcome of a sign-up. Entry is the stored record
// (for the confirmation email); handlers must only show PublicEntry.
type WaitlistJoinResult struct {
	Entry        db.WaitlistEntry
	Created      bool
	ClaimedSlots int
	TotalSlots   int
}

type WaitlistService struct {
	mu            sync.RWMutex
	entriesByID   map[uuid.UUID]*db.WaitlistEntry
	entriesByMail map[string]*db.WaitlistEntry
	entriesByCode map[string]*db.WaitlistEntry
	totalSlots    int
}

func NewWaitlistService() *WaitlistService {
	return &WaitlistService{
		entriesByID:   make(map[uuid.UUID]*db.WaitlistEntry),
		entriesByMail: make(map[string]*db.WaitlistEntry),
		entriesByCode: make(map[string]*db.WaitlistEntry),
		totalSlots:    waitlistFoundingSlots,
	}
}

func generateReferralCode(fullName string) string {
	clean := strings.ToUpper(strings.TrimSpace(fullName))
	prefix := ""
	for _, ch := range clean {
		if ch >= 'A' && ch <= 'Z' {
			prefix += string(ch)
			if len(prefix) == 3 {
				break
			}
		}
	}
	if len(prefix) < 3 {
		prefix = "VIP"
	}

	b := make([]byte, 2)
	_, _ = rand.Read(b)
	suffix := strings.ToUpper(hex.EncodeToString(b))
	return fmt.Sprintf("SP-C1-%s%s", prefix, suffix[:3])
}

// PublicWaitlistEntry returns the parts of an entry its owner may see.
func PublicWaitlistEntry(e db.WaitlistEntry) WaitlistPublicEntry {
	first := e.FullName
	if parts := strings.Fields(e.FullName); len(parts) > 0 {
		first = parts[0]
	}
	return WaitlistPublicEntry{
		FirstName:        first,
		ReferralCode:     e.ReferralCode,
		ReferralCount:    e.ReferralCount,
		QueuePosition:    e.QueuePosition,
		PriorityUnlocked: e.PriorityUnlocked,
	}
}

func tooLong(value string, max int) bool { return utf8.RuneCountInString(value) > max }

// normalizeWaitlistEmail returns the lower-cased address, or "" if it isn't a
// single plain email address.
func normalizeWaitlistEmail(raw string) string {
	email := strings.ToLower(strings.TrimSpace(raw))
	if email == "" || tooLong(email, 254) {
		return ""
	}
	addr, err := mail.ParseAddress(email)
	if err != nil || addr.Address != email || addr.Name != "" {
		return ""
	}
	at := strings.LastIndex(email, "@")
	if at < 1 || !strings.Contains(email[at+1:], ".") {
		return ""
	}
	return email
}

func (s *WaitlistService) JoinWaitlist(ctx context.Context, in WaitlistSignupInput) (*WaitlistJoinResult, error) {
	fullName := strings.Join(strings.Fields(in.FullName), " ")
	phone := strings.TrimSpace(in.Phone)
	city := strings.TrimSpace(in.City)
	volume := strings.TrimSpace(in.MonthlyVolume)
	referredBy := strings.ToUpper(strings.TrimSpace(in.ReferredBy))

	if fullName == "" {
		return nil, errors.New("fullName is required")
	}
	email := normalizeWaitlistEmail(in.Email)
	if email == "" {
		return nil, errors.New("a valid email address is required")
	}
	if tooLong(fullName, 120) || tooLong(phone, 32) || tooLong(city, 120) || tooLong(volume, 60) || tooLong(referredBy, 32) {
		return nil, errors.New("one of the fields is too long")
	}
	role := strings.ToLower(strings.TrimSpace(in.Role))
	switch role {
	case "buyer", "seller", "both":
	case "":
		role = "both"
	default:
		return nil, errors.New("role must be buyer, seller or both")
	}
	var gadgets []string
	for _, g := range in.FavoriteGadgets {
		g = strings.TrimSpace(g)
		if g == "" {
			continue
		}
		if tooLong(g, 60) || len(gadgets) >= 12 {
			return nil, errors.New("too many or too long gadget choices")
		}
		gadgets = append(gadgets, g)
	}

	s.mu.Lock()
	defer s.mu.Unlock()

	if existing, exists := s.entriesByMail[email]; exists {
		return &WaitlistJoinResult{Entry: *existing, ClaimedSlots: len(s.entriesByID), TotalSlots: s.totalSlots}, nil
	}

	refCode := generateReferralCode(fullName)
	for {
		if _, collision := s.entriesByCode[refCode]; !collision {
			break
		}
		refCode = generateReferralCode(fullName)
	}

	queuePos := len(s.entriesByID) + 1
	priorityUnlocked := false
	now := time.Now()

	// A valid referral code moves the friend who shared it up the queue, and
	// starts the new member a little ahead.
	if referredBy != "" {
		if referrer, ok := s.entriesByCode[referredBy]; ok {
			referrer.ReferralCount++
			if referrer.QueuePosition > 15 {
				referrer.QueuePosition -= 15
			} else {
				referrer.QueuePosition = 1
			}
			referrer.PriorityUnlocked = true
			referrer.UpdatedAt = now
			if queuePos > 20 {
				queuePos -= 10
			}
			priorityUnlocked = true
		} else {
			referredBy = ""
		}
	}

	entry := &db.WaitlistEntry{
		ID:               uuid.New(),
		FullName:         fullName,
		Email:            email,
		Phone:            phone,
		Role:             role,
		City:             city,
		FavoriteGadgets:  gadgets,
		MonthlyVolume:    volume,
		ReferralCode:     refCode,
		ReferredBy:       referredBy,
		QueuePosition:    queuePos,
		PriorityUnlocked: priorityUnlocked,
		CreatedAt:        now,
		UpdatedAt:        now,
	}

	s.entriesByID[entry.ID] = entry
	s.entriesByMail[email] = entry
	s.entriesByCode[refCode] = entry

	return &WaitlistJoinResult{Entry: *entry, Created: true, ClaimedSlots: len(s.entriesByID), TotalSlots: s.totalSlots}, nil
}

// GetStatus returns the public counts and, for a known referral code, that
// sign-up's own place. Looking up by email is deliberately not offered.
func (s *WaitlistService) GetStatus(ctx context.Context, codeQuery string) (*WaitlistStatusResponse, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()

	var matched *WaitlistPublicEntry
	if code := strings.ToUpper(strings.TrimSpace(codeQuery)); code != "" {
		if e, ok := s.entriesByCode[code]; ok {
			public := PublicWaitlistEntry(*e)
			matched = &public
		}
	}

	claimed := len(s.entriesByID)
	remaining := s.totalSlots - claimed
	if remaining < 0 {
		remaining = 0
	}

	return &WaitlistStatusResponse{
		CohortName:     "Founding Cohort 01",
		TotalSlots:     s.totalSlots,
		ClaimedSlots:   claimed,
		RemainingSlots: remaining,
		Entry:          matched,
	}, nil
}

// ListEntries returns every sign-up, oldest first, for the admin view.
func (s *WaitlistService) ListEntries(ctx context.Context) []db.WaitlistEntry {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]db.WaitlistEntry, 0, len(s.entriesByID))
	for _, e := range s.entriesByID {
		copied := *e
		copied.FavoriteGadgets = append([]string(nil), e.FavoriteGadgets...)
		out = append(out, copied)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].CreatedAt.Equal(out[j].CreatedAt) {
			return out[i].Email < out[j].Email
		}
		return out[i].CreatedAt.Before(out[j].CreatedAt)
	})
	return out
}

// restoreEntries loads saved entries, dropping the made-up example entry that
// earlier versions created.
func (s *WaitlistService) restoreEntries(entries map[uuid.UUID]*db.WaitlistEntry, totalSlots int) {
	s.entriesByID = make(map[uuid.UUID]*db.WaitlistEntry, len(entries))
	s.entriesByMail = make(map[string]*db.WaitlistEntry, len(entries))
	s.entriesByCode = make(map[string]*db.WaitlistEntry, len(entries))
	legacy := false
	for id, entry := range entries {
		if entry == nil {
			continue
		}
		if strings.EqualFold(entry.Email, legacySeedWaitlistEmail) && strings.EqualFold(entry.ReferralCode, legacySeedWaitlistCode) {
			legacy = true
			continue
		}
		s.entriesByID[id] = entry
		s.entriesByMail[strings.ToLower(entry.Email)] = entry
		s.entriesByCode[strings.ToUpper(entry.ReferralCode)] = entry
	}
	s.totalSlots = totalSlots
	if s.totalSlots <= 0 {
		s.totalSlots = waitlistFoundingSlots
	}
	if legacy {
		s.renumberFromJoinOrder()
	}
}

// renumberFromJoinOrder resets queue positions to the real join order (each
// referral still moves its sharer up 15 places). Earlier versions started
// counting at 384, so saved positions from then are inflated.
func (s *WaitlistService) renumberFromJoinOrder() {
	ordered := make([]*db.WaitlistEntry, 0, len(s.entriesByID))
	for _, e := range s.entriesByID {
		ordered = append(ordered, e)
	}
	sort.Slice(ordered, func(i, j int) bool {
		if ordered[i].CreatedAt.Equal(ordered[j].CreatedAt) {
			return ordered[i].Email < ordered[j].Email
		}
		return ordered[i].CreatedAt.Before(ordered[j].CreatedAt)
	})
	for i, e := range ordered {
		pos := i + 1 - 15*e.ReferralCount
		if pos < 1 {
			pos = 1
		}
		e.QueuePosition = pos
	}
}

// ErrWaitlistInviteUsed means another account already used this invite.
var ErrWaitlistInviteUsed = errors.New("this founding invite has already been used by another account")

// InviteEntries marks people as invited to the founding group and returns
// them, so the caller can send each one the invite email. With ids it invites
// those people; otherwise the next `count` people by queue place. People who
// were already invited are skipped.
func (s *WaitlistService) InviteEntries(ctx context.Context, count int, ids []uuid.UUID, now time.Time) []db.WaitlistEntry {
	s.mu.Lock()
	defer s.mu.Unlock()

	var picked []*db.WaitlistEntry
	if len(ids) > 0 {
		seen := make(map[uuid.UUID]bool, len(ids))
		for _, id := range ids {
			if e, ok := s.entriesByID[id]; ok && e.InvitedAt == nil && !seen[id] {
				seen[id] = true
				picked = append(picked, e)
			}
		}
	} else if count > 0 {
		waiting := make([]*db.WaitlistEntry, 0, len(s.entriesByID))
		for _, e := range s.entriesByID {
			if e.InvitedAt == nil {
				waiting = append(waiting, e)
			}
		}
		sort.Slice(waiting, func(i, j int) bool {
			a, b := waiting[i], waiting[j]
			if a.QueuePosition != b.QueuePosition {
				return a.QueuePosition < b.QueuePosition
			}
			if !a.CreatedAt.Equal(b.CreatedAt) {
				return a.CreatedAt.Before(b.CreatedAt)
			}
			return a.Email < b.Email
		})
		if count < len(waiting) {
			waiting = waiting[:count]
		}
		picked = waiting
	}

	out := make([]db.WaitlistEntry, 0, len(picked))
	for _, e := range picked {
		at := now
		e.InvitedAt = &at
		e.UpdatedAt = now
		out = append(out, *e)
	}
	return out
}

// EntryByCode returns the sign-up with this referral code.
func (s *WaitlistService) EntryByCode(code string) (db.WaitlistEntry, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	e, ok := s.entriesByCode[strings.ToUpper(strings.TrimSpace(code))]
	if !ok {
		return db.WaitlistEntry{}, false
	}
	return *e, true
}

// EntryByEmail returns the sign-up with this email address.
func (s *WaitlistService) EntryByEmail(email string) (db.WaitlistEntry, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	e, ok := s.entriesByMail[strings.ToLower(strings.TrimSpace(email))]
	if !ok {
		return db.WaitlistEntry{}, false
	}
	return *e, true
}

// HasUnusedInvite reports whether someone signing up with this email (and
// invite code, which may be empty) holds a founding invite no account has
// used yet: the code's, or the one sent to their email.
func (s *WaitlistService) HasUnusedInvite(email, code string) bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	unused := func(e *db.WaitlistEntry) bool { return e != nil && e.InvitedAt != nil && e.AccountID == nil }
	if code = strings.ToUpper(strings.TrimSpace(code)); code != "" && unused(s.entriesByCode[code]) {
		return true
	}
	return unused(s.entriesByMail[strings.ToLower(strings.TrimSpace(email))])
}

// HasCode reports whether a referral code belongs to a waitlist sign-up.
func (s *WaitlistService) HasCode(code string) bool {
	_, ok := s.EntryByCode(code)
	return ok
}

// markClaimed records that an account used this person's invite. Claiming
// again with the same account is fine; another account gets
// ErrWaitlistInviteUsed.
func (s *WaitlistService) markClaimed(entryID, accountID uuid.UUID, now time.Time) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	e, ok := s.entriesByID[entryID]
	if !ok || e.InvitedAt == nil {
		return errors.New("this invite isn't valid")
	}
	if e.AccountID != nil {
		if *e.AccountID == accountID {
			return nil
		}
		return ErrWaitlistInviteUsed
	}
	at, id := now, accountID
	e.ClaimedAt = &at
	e.AccountID = &id
	e.UpdatedAt = now
	return nil
}

// releaseClaim undoes markClaimed when the account side of a claim fails.
func (s *WaitlistService) releaseClaim(entryID, accountID uuid.UUID) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if e, ok := s.entriesByID[entryID]; ok && e.AccountID != nil && *e.AccountID == accountID {
		e.AccountID = nil
		e.ClaimedAt = nil
	}
}
