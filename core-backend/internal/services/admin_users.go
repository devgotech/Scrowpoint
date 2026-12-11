package services

import (
	"context"
	"errors"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// Admin user management: find customer accounts, see what they're involved
// in, and suspend or reinstate them with a reason. Staff accounts are managed
// in the staff panel (SetStaffActive) instead.

var (
	ErrAccountNotFound     = errors.New("no account with that ID")
	ErrAccountIsStaff      = errors.New("staff accounts are managed in the staff panel")
	ErrAccountSuspendSelf  = errors.New("you can't suspend your own account")
	ErrAccountAlready      = errors.New("the account is already suspended")
	ErrAccountNotSuspended = errors.New("the account isn't suspended")
	ErrActionReasonMissing = errors.New("give a reason of at least 10 characters; the user is emailed it")
)

const minActionReason = 10

// AdminUserFilter narrows the user list. Search matches any word against the
// name, email, phone, store name and legal name, or an exact account ID.
type AdminUserFilter struct {
	Search string
	Status string // "", "active" or "suspended"
	Role   string // "", "buyer" or "seller"
	Page   int
	Limit  int
}

// AdminUserSummary is one row of the admin user list.
type AdminUserSummary struct {
	ID          uuid.UUID    `json:"id"`
	Name        string       `json:"name"`
	Email       string       `json:"email"`
	Phone       string       `json:"phone,omitempty"`
	Role        db.UserRole  `json:"role"`
	StoreName   string       `json:"storeName,omitempty"`
	LegalName   string       `json:"legalName,omitempty"`
	KYCStatus   db.KYCStatus `json:"kycStatus"`
	IsSuspended bool         `json:"isSuspended"`
	// SuspendedAt and SuspensionReason come from the latest suspension.
	SuspendedAt      *time.Time `json:"suspendedAt,omitempty"`
	SuspensionReason string     `json:"suspensionReason,omitempty"`
	EmailVerified    bool       `json:"emailVerified"`
	CreatedAt        time.Time  `json:"createdAt"`
}

// AdminUserActivity counts what an account is involved in.
type AdminUserActivity struct {
	// OrdersAsBuyer and OrdersAsSeller count trades that went through: the
	// seller was paid (completed, or released, split or settled by an
	// accepted offer after a dispute). Cancelled, unpaid, fully refunded and
	// open orders aren't counted.
	OrdersAsBuyer  int `json:"ordersAsBuyer"`
	OrdersAsSeller int `json:"ordersAsSeller"`
	// OpenOrders have been paid for and not yet completed or refunded, with
	// the account on either side. Suspending doesn't stop them: an admin
	// settles them through the dispute desk.
	OpenOrders   int `json:"openOrders"`
	LiveListings int `json:"liveListings"`
	OpenDisputes int `json:"openDisputes"`
	OpenReports  int `json:"openReports"`
}

// AdminUserDetail is one account for the admin user page.
type AdminUserDetail struct {
	AdminUserSummary
	TwoFactorEnabled bool                `json:"twoFactorEnabled"`
	FoundingMember   bool                `json:"foundingMember"`
	Activity         AdminUserActivity   `json:"activity"`
	History          []*db.AccountAction `json:"history"`
}

// SetListings lets the user pages count live listings.
func (s *ModerationService) SetListings(listings *ListingService) { s.listingService = listings }

// SetEvents lets suspensions and reinstatements email the user.
func (s *ModerationService) SetEvents(events *Events) { s.events = events }

func (s *ModerationService) latestSuspension(userID uuid.UUID) *db.AccountAction {
	actions := s.accountActions[userID]
	for i := len(actions) - 1; i >= 0; i-- {
		if actions[i].Kind == db.AccountSuspended {
			return actions[i]
		}
	}
	return nil
}

func (s *ModerationService) summaryOf(u *db.User) AdminUserSummary {
	out := AdminUserSummary{
		ID: u.ID, Name: u.Name, Email: u.Email, Phone: u.Phone, Role: u.Role,
		StoreName: u.StoreName, LegalName: u.LegalName, KYCStatus: u.KYCStatus,
		IsSuspended: u.IsSuspended, EmailVerified: u.EmailVerifiedAt != nil, CreatedAt: u.CreatedAt,
	}
	if u.IsSuspended {
		if last := s.latestSuspension(u.ID); last != nil {
			at := last.CreatedAt
			out.SuspendedAt = &at
			out.SuspensionReason = last.Reason
		}
	}
	return out
}

func matchesUser(u *db.User, terms []string) bool {
	text := strings.ToLower(strings.Join([]string{u.Name, u.Email, u.Phone, u.StoreName, u.LegalName}, " "))
	for _, term := range terms {
		if !strings.Contains(text, term) {
			return false
		}
	}
	return true
}

// ListUsers returns customer accounts matching filter, newest first, and how
// many match in all.
func (s *ModerationService) ListUsers(_ context.Context, filter AdminUserFilter) ([]AdminUserSummary, int) {
	search := strings.ToLower(strings.TrimSpace(filter.Search))
	exactID, idErr := uuid.Parse(search)
	terms := strings.Fields(search)

	s.authService.Mu.RLock()
	users := make([]db.User, 0, len(s.authService.UsersByID))
	for _, u := range s.authService.UsersByID {
		if u.DeletedAt != nil || db.IsStaffRole(u.Role) {
			continue
		}
		switch filter.Status {
		case "active":
			if u.IsSuspended {
				continue
			}
		case "suspended":
			if !u.IsSuspended {
				continue
			}
		}
		if filter.Role != "" && string(u.Role) != filter.Role {
			continue
		}
		if search != "" {
			if idErr == nil {
				if u.ID != exactID {
					continue
				}
			} else if !matchesUser(u, terms) {
				continue
			}
		}
		users = append(users, *u)
	}
	s.authService.Mu.RUnlock()

	sort.Slice(users, func(i, j int) bool { return users[i].CreatedAt.After(users[j].CreatedAt) })

	limit := filter.Limit
	if limit < 1 || limit > 100 {
		limit = 25
	}
	page := filter.Page
	if page < 1 {
		page = 1
	}
	total := len(users)
	start := (page - 1) * limit
	if start > total {
		start = total
	}
	end := start + limit
	if end > total {
		end = total
	}

	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make([]AdminUserSummary, 0, end-start)
	for i := start; i < end; i++ {
		out = append(out, s.summaryOf(&users[i]))
	}
	return out, total
}

// customer returns a copy of a customer account, or an error for unknown or
// staff accounts.
func (s *ModerationService) customer(userID uuid.UUID) (db.User, error) {
	s.authService.Mu.RLock()
	defer s.authService.Mu.RUnlock()
	u, ok := s.authService.UsersByID[userID]
	if !ok || u.DeletedAt != nil {
		return db.User{}, ErrAccountNotFound
	}
	if db.IsStaffRole(u.Role) {
		return db.User{}, ErrAccountIsStaff
	}
	return *u, nil
}

// GetUserForAdmin returns one customer account with its activity and history.
func (s *ModerationService) GetUserForAdmin(_ context.Context, userID uuid.UUID) (*AdminUserDetail, error) {
	user, err := s.customer(userID)
	if err != nil {
		return nil, err
	}
	detail := &AdminUserDetail{
		TwoFactorEnabled: user.TwoFactorEnabled,
		FoundingMember:   user.FoundingMemberSince != nil,
		Activity:         s.activityOf(userID),
	}

	s.mu.RLock()
	detail.AdminUserSummary = s.summaryOf(&user)
	history := make([]*db.AccountAction, 0, len(s.accountActions[userID]))
	for i := len(s.accountActions[userID]) - 1; i >= 0; i-- {
		action := *s.accountActions[userID][i]
		history = append(history, &action)
	}
	openReports := 0
	for _, r := range s.reportsByID {
		if r.Status == db.ReportStatusOpen && r.TargetUserID == userID {
			openReports++
		}
	}
	s.mu.RUnlock()
	detail.History = history
	detail.Activity.OpenReports = openReports
	return detail, nil
}

// openOrderStates are paid orders that aren't settled yet.
var openOrderStates = map[db.EscrowState]bool{
	db.EscrowStateFundsHeld:        true,
	db.EscrowStateInTransit:        true,
	db.EscrowStateInspectionPeriod: true,
	db.EscrowStateDisputed:         true,
	db.EscrowStateCancelPending:    true,
}

func (s *ModerationService) activityOf(userID uuid.UUID) AdminUserActivity {
	var a AdminUserActivity
	if s.orderService == nil {
		return a
	}
	orderIDs := map[uuid.UUID]bool{}

	s.orderService.Mu.RLock()
	for side, list := range [][]uuid.UUID{s.orderService.OrdersByBuyer[userID], s.orderService.OrdersBySeller[userID]} {
		for _, id := range list {
			orderIDs[id] = true
			o, ok := s.orderService.OrdersByID[id]
			if !ok {
				continue
			}
			if openOrderStates[o.EscrowState] {
				a.OpenOrders++
			}
			if wentThrough(o.EscrowState) {
				if side == 0 {
					a.OrdersAsBuyer++
				} else {
					a.OrdersAsSeller++
				}
			}
		}
	}
	s.orderService.Mu.RUnlock()

	if s.disputeService != nil {
		s.disputeService.Mu.RLock()
		for _, d := range s.disputeService.DisputesByID {
			if d.Status != db.DisputeStatusResolved && orderIDs[d.OrderID] {
				a.OpenDisputes++
			}
		}
		s.disputeService.Mu.RUnlock()
	}

	if s.listingService != nil {
		s.listingService.Mu.RLock()
		for _, l := range s.listingService.ListingsByID {
			if l.SellerID == userID && l.Status == db.ListingLive && l.DeletedAt == nil {
				a.LiveListings++
			}
		}
		s.listingService.Mu.RUnlock()
	}
	return a
}

// SuspendUser suspends a customer account: it is signed out everywhere, can't
// sign in, buy or sell, and its listings leave the marketplace. Paid orders
// stay where they are for the dispute desk. The user is emailed the reason.
func (s *ModerationService) SuspendUser(ctx context.Context, targetUserID, adminID uuid.UUID, reason string) error {
	_, err := s.setSuspended(ctx, targetUserID, adminID, reason, true)
	return err
}

// ReinstateUser lifts a suspension. The user is emailed and can sign in again.
func (s *ModerationService) ReinstateUser(ctx context.Context, targetUserID, adminID uuid.UUID, reason string) (*AdminUserDetail, error) {
	return s.setSuspended(ctx, targetUserID, adminID, reason, false)
}

// SuspendUserForAdmin suspends and returns the updated account.
func (s *ModerationService) SuspendUserForAdmin(ctx context.Context, targetUserID, adminID uuid.UUID, reason string) (*AdminUserDetail, error) {
	return s.setSuspended(ctx, targetUserID, adminID, reason, true)
}

func (s *ModerationService) setSuspended(ctx context.Context, targetUserID, adminID uuid.UUID, reason string, suspend bool) (*AdminUserDetail, error) {
	reason = strings.TrimSpace(reason)
	if len([]rune(reason)) < minActionReason {
		return nil, ErrActionReasonMissing
	}
	if suspend && targetUserID == adminID {
		return nil, ErrAccountSuspendSelf
	}

	now := time.Now()
	adminName := ""
	s.authService.Mu.Lock()
	user, ok := s.authService.UsersByID[targetUserID]
	switch {
	case !ok || user.DeletedAt != nil:
		s.authService.Mu.Unlock()
		return nil, ErrAccountNotFound
	case db.IsStaffRole(user.Role):
		s.authService.Mu.Unlock()
		return nil, ErrAccountIsStaff
	case suspend && user.IsSuspended:
		s.authService.Mu.Unlock()
		return nil, ErrAccountAlready
	case !suspend && !user.IsSuspended:
		s.authService.Mu.Unlock()
		return nil, ErrAccountNotSuspended
	}
	user.IsSuspended = suspend
	user.UpdatedAt = now
	if suspend {
		s.authService.revokeAllSessionsLocked(user.ID)
	}
	if admin, ok := s.authService.UsersByID[adminID]; ok {
		adminName = admin.Name
	}
	s.authService.Mu.Unlock()

	kind := db.AccountReinstated
	eventKind := EventAccountReinstated
	if suspend {
		kind = db.AccountSuspended
		eventKind = EventAccountSuspended
	}
	s.mu.Lock()
	s.accountActions[targetUserID] = append(s.accountActions[targetUserID], &db.AccountAction{
		ID: uuid.New(), UserID: targetUserID, Kind: kind, Reason: reason,
		AdminID: adminID, AdminName: adminName, CreatedAt: now,
	})
	s.mu.Unlock()

	s.events.emit(Event{Kind: eventKind, UserID: targetUserID, Reason: reason})
	return s.GetUserForAdmin(ctx, targetUserID)
}

// wentThrough: the trade happened and the seller was paid, in full or in
// part (completed, or released, split or an accepted offer after a dispute).
func wentThrough(state db.EscrowState) bool {
	return state == db.EscrowStateCompleted || state == db.EscrowStateReleasedManual
}
