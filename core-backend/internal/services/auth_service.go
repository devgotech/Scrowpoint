package services

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"math/big"
	"net/mail"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"golang.org/x/crypto/bcrypt"

	"core-backend/internal/db"
)

type Session struct {
	ID        uuid.UUID `json:"id"`
	UserID    uuid.UUID `json:"userId"`
	UserAgent string    `json:"userAgent"`
	IPAddress string    `json:"ipAddress"`
	CreatedAt time.Time `json:"createdAt"`
	ExpiresAt time.Time `json:"expiresAt"`
	IsRevoked bool      `json:"isRevoked"`
	// Scope limits what the session may do; empty means full access.
	Scope string `json:"scope,omitempty"`
	// LastSeenAt drives the optional 30-minute inactivity sign-out.
	LastSeenAt  time.Time `json:"lastSeenAt,omitempty"`
	MFAAttempts int       `json:"mfaAttempts,omitempty"`
}

type VerificationToken struct {
	Token     string
	UserID    uuid.UUID
	TokenType string
	ExpiresAt time.Time
}

// MediatorInvitation is a pending invitation to join as staff. The name is
// historical: Role says which staff role it grants (empty means mediator, as
// every invitation saved before support roles existed was for a mediator).
type MediatorInvitation struct {
	Email string      `json:"email"`
	Role  db.UserRole `json:"role,omitempty"`
	// RulingLimit is the new mediator's ruling limit (0: the default).
	RulingLimit float64    `json:"rulingLimit,omitempty"`
	InvitedBy   uuid.UUID  `json:"invitedBy"`
	ExpiresAt   time.Time  `json:"expiresAt"`
	AcceptedAt  *time.Time `json:"acceptedAt,omitempty"`
}

type AuthService struct {
	Mu                  sync.RWMutex
	UsersByID           map[uuid.UUID]*db.User
	UsersByEmail        map[string]*db.User
	Sessions            map[uuid.UUID]*Session
	UserSessions        map[uuid.UUID][]uuid.UUID
	TokensByValue       map[string]*VerificationToken
	MediatorInvitations map[string]*MediatorInvitation
	// GoogleAccounts maps a Google account's stable subject ID to the user it
	// signs in as.
	GoogleAccounts map[string]uuid.UUID
	// GoogleEmails is the email each linked Google account had when it was
	// linked, by subject ID. Links made before this was kept have none.
	GoogleEmails map[string]string
	// reconfirmFailures are recent wrong passwords or codes when confirming a
	// Google link or unlink (not saved).
	reconfirmFailures map[uuid.UUID][]time.Time
	// FacebookAccounts maps a Facebook user ID (app-scoped) to its user.
	FacebookAccounts map[string]uuid.UUID
	// passwordSets are codes emailed for Settings > Set a password (not saved).
	passwordSets map[uuid.UUID]*pendingPasswordSet
	// KYCHandoffs holds pending desktop-to-phone handoff codes, keyed by the
	// code's SHA-256 hash. They're short-lived and not persisted.
	KYCHandoffs map[string]*KYCHandoff
	// TwoFactor holds authenticator secrets and recovery-code hashes.
	TwoFactor map[uuid.UUID]*TwoFactorState
	// EmailChanges holds pending email-change requests.
	EmailChanges map[uuid.UUID]*pendingEmailChange
	// Recoveries holds lost-authenticator account recovery requests.
	Recoveries map[uuid.UUID]*AccountRecovery
	// SignupGate, when set, decides whether a new account may be created for
	// this email and invite code (sign-ups are invite-only before launch).
	// Signing in to an existing account never goes through it. It's called
	// with Mu held, so it must not call back into AuthService.
	SignupGate func(email, inviteCode string) error
	// OnBecameStaff, when set, runs (without Mu held) after an account's role
	// changes to a staff role, so its fee credit can be cleared.
	OnBecameStaff func(userID uuid.UUID)
	// events, when set, gets staff role changes (to email the person).
	events *Events
}

// SetEvents reports staff role changes (EventStaffRoleChanged), so the
// person is emailed.
func (s *AuthService) SetEvents(events *Events) { s.events = events }

func NewAuthService() *AuthService {
	return &AuthService{
		UsersByID:           make(map[uuid.UUID]*db.User),
		UsersByEmail:        make(map[string]*db.User),
		Sessions:            make(map[uuid.UUID]*Session),
		UserSessions:        make(map[uuid.UUID][]uuid.UUID),
		TokensByValue:       make(map[string]*VerificationToken),
		MediatorInvitations: make(map[string]*MediatorInvitation),
		GoogleAccounts:      make(map[string]uuid.UUID),
		GoogleEmails:        make(map[string]string),
		FacebookAccounts:    make(map[string]uuid.UUID),
		KYCHandoffs:         make(map[string]*KYCHandoff),
		TwoFactor:           make(map[uuid.UUID]*TwoFactorState),
		EmailChanges:        make(map[uuid.UUID]*pendingEmailChange),
		Recoveries:          make(map[uuid.UUID]*AccountRecovery),
	}
}

type SignUpInput struct {
	Email           string      `json:"email"`
	Password        string      `json:"password"`
	Name            string      `json:"name"`
	Phone           string      `json:"phone,omitempty"`
	Location        string      `json:"location,omitempty"`
	Role            db.UserRole `json:"role,omitempty"`
	TermsAcceptedAt *time.Time  `json:"termsAcceptedAt,omitempty"`
	TermsVersion    string      `json:"termsVersion,omitempty"`
	// InviteCode is the founding invite from the sign-up link, if any.
	InviteCode string `json:"inviteCode,omitempty"`
}

// allowNewAccountLocked applies SignupGate, if any.
func (s *AuthService) allowNewAccountLocked(email, inviteCode string) error {
	if s.SignupGate == nil {
		return nil
	}
	return s.SignupGate(strings.ToLower(strings.TrimSpace(email)), strings.TrimSpace(inviteCode))
}

func (s *AuthService) SignUp(ctx context.Context, in SignUpInput) (*db.User, error) {
	s.Mu.Lock()
	defer s.Mu.Unlock()

	email := strings.ToLower(strings.TrimSpace(in.Email))
	if existing, exists := s.UsersByEmail[email]; exists && s.canResumeSignUpLocked(existing) {
		return s.resumeSignUpLocked(existing, in)
	}
	if _, exists := s.UsersByEmail[email]; !exists {
		if err := s.allowNewAccountLocked(email, in.InviteCode); err != nil {
			return nil, err
		}
	}
	return s.createUserLocked(in, in.Role, false)
}

// canResumeSignUpLocked reports whether signing up again with this account's
// email may take the account over. That is only allowed while the account has
// never proven it owns the inbox and has nothing worth protecting: someone
// who stopped at the email-code step (or typed an email that isn't theirs)
// can start again instead of being told the account already exists.
func (s *AuthService) canResumeSignUpLocked(user *db.User) bool {
	if user.EmailVerifiedAt != nil || user.IsSuspended {
		return false
	}
	if user.Role != db.RoleBuyer && user.Role != db.RoleSeller {
		return false
	}
	if user.KYCStatus == db.KYCApproved || user.LegalName != "" {
		return false
	}
	if state := s.TwoFactor[user.ID]; state != nil && state.Enabled {
		return false
	}
	for _, linked := range s.GoogleAccounts {
		if linked == user.ID {
			return false
		}
	}
	for _, linked := range s.FacebookAccounts {
		if linked == user.ID {
			return false
		}
	}
	return true
}

// resumeSignUpLocked gives an unverified account the details from a new
// sign-up and ends its old sessions. The caller then sends a fresh email code;
// the account stays unverified until that code is entered.
func (s *AuthService) resumeSignUpLocked(user *db.User, in SignUpInput) (*db.User, error) {
	if in.Password == "" || strings.TrimSpace(in.Name) == "" {
		return nil, errors.New("email, password, and name are required")
	}
	if len(in.Password) < 8 {
		return nil, errors.New("password must be at least 8 characters long")
	}
	if err := checkPasswordStrength(in.Password); err != nil {
		return nil, err
	}
	hashedPassword, err := bcrypt.GenerateFromPassword([]byte(in.Password), bcrypt.DefaultCost)
	if err != nil {
		return nil, errors.New("failed to hash password")
	}
	role := in.Role
	if role != db.RoleSeller {
		role = db.RoleBuyer
	}
	now := time.Now()
	user.PasswordHash = string(hashedPassword)
	user.Name = strings.TrimSpace(in.Name)
	user.Phone = strings.TrimSpace(in.Phone)
	user.Location = strings.TrimSpace(in.Location)
	user.Role = role
	user.TermsAcceptedAt = in.TermsAcceptedAt
	user.TermsVersion = in.TermsVersion
	user.UpdatedAt = now
	s.revokeAllSessionsLocked(user.ID)
	return user, nil
}

func (s *AuthService) createUserLocked(in SignUpInput, role db.UserRole, emailVerified bool) (*db.User, error) {
	email := strings.ToLower(strings.TrimSpace(in.Email))
	if email == "" || in.Password == "" || in.Name == "" {
		return nil, errors.New("email, password, and name are required")
	}

	if _, exists := s.UsersByEmail[email]; exists {
		return nil, errors.New("an account with this email already exists")
	}

	if len(in.Password) < 8 {
		return nil, errors.New("password must be at least 8 characters long")
	}
	if err := checkPasswordStrength(in.Password); err != nil {
		return nil, err
	}

	hashedPassword, err := bcrypt.GenerateFromPassword([]byte(in.Password), bcrypt.DefaultCost)
	if err != nil {
		return nil, errors.New("failed to hash password")
	}

	if role == "" {
		role = db.RoleBuyer
	}

	now := time.Now()
	var emailVerifiedAt *time.Time
	if emailVerified {
		emailVerifiedAt = &now
	}
	user := &db.User{
		ID:              uuid.New(),
		Role:            role,
		Email:           email,
		PasswordHash:    string(hashedPassword),
		Name:            strings.TrimSpace(in.Name),
		Phone:           strings.TrimSpace(in.Phone),
		Location:        strings.TrimSpace(in.Location),
		KYCStatus:       db.KYCPending,
		RatingAvg:       0,
		RatingCount:     0,
		IsSuspended:     false,
		EmailVerifiedAt: emailVerifiedAt,
		TermsAcceptedAt: in.TermsAcceptedAt,
		TermsVersion:    in.TermsVersion,
		CreatedAt:       now,
		UpdatedAt:       now,
	}

	s.UsersByID[user.ID] = user
	s.UsersByEmail[email] = user

	return user, nil
}

// InvitableStaffRole checks a requested staff role for an invitation. Admins
// can't be invited (the first admin is bootstrapped); empty means mediator.
func InvitableStaffRole(role string) (db.UserRole, error) {
	switch db.UserRole(strings.ToLower(strings.TrimSpace(role))) {
	case "", db.RoleMediator:
		return db.RoleMediator, nil
	case db.RoleSupport:
		return db.RoleSupport, nil
	case db.RoleSeniorMediator:
		return db.RoleSeniorMediator, nil
	default:
		return "", errors.New("role must be mediator, senior_mediator or support")
	}
}

// invitationRole is the role an invitation grants.
func invitationRole(inv *MediatorInvitation) db.UserRole {
	if inv.Role == "" {
		return db.RoleMediator
	}
	return inv.Role
}

// CreateMediatorInvitation invites a mediator. Kept for existing callers.
func (s *AuthService) CreateMediatorInvitation(ctx context.Context, invitedBy uuid.UUID, email string) (string, time.Time, error) {
	return s.CreateStaffInvitation(ctx, invitedBy, email, db.RoleMediator)
}

// CreateStaffInvitation invites someone to join as a mediator or support agent.
func (s *AuthService) CreateStaffInvitation(ctx context.Context, invitedBy uuid.UUID, email string, role db.UserRole) (string, time.Time, error) {
	return s.InviteStaff(ctx, invitedBy, email, role, 0)
}

// InviteStaff invites someone to join as staff. rulingLimit applies to
// mediators (0: the default).
func (s *AuthService) InviteStaff(ctx context.Context, invitedBy uuid.UUID, email string, role db.UserRole, rulingLimit float64) (string, time.Time, error) {
	if role != db.RoleMediator && role != db.RoleSupport && role != db.RoleSeniorMediator {
		return "", time.Time{}, errors.New("role must be mediator, senior_mediator or support")
	}
	if rulingLimit < 0 || rulingLimit > MaxRulingLimit {
		return "", time.Time{}, errors.New("the ruling limit must be between 0 and 100,000,000")
	}
	if role != db.RoleMediator {
		rulingLimit = 0
	}
	cleanEmail := strings.ToLower(strings.TrimSpace(email))
	parsedEmail, err := mail.ParseAddress(cleanEmail)
	if err != nil || parsedEmail.Address != cleanEmail {
		return "", time.Time{}, errors.New("a valid email address is required")
	}

	tokenBytes := make([]byte, 32)
	if _, err := rand.Read(tokenBytes); err != nil {
		return "", time.Time{}, fmt.Errorf("generate staff invitation token: %w", err)
	}
	token := hex.EncodeToString(tokenBytes)
	tokenHash := hashInvitationToken(token)
	expiresAt := time.Now().Add(24 * time.Hour)

	s.Mu.Lock()
	defer s.Mu.Unlock()
	if _, exists := s.UsersByEmail[cleanEmail]; exists {
		return "", time.Time{}, errors.New("an account with this email already exists")
	}
	now := time.Now()
	for hash, invitation := range s.MediatorInvitations {
		if invitation.AcceptedAt != nil || !invitation.ExpiresAt.After(now) ||
			(invitation.Email == cleanEmail && invitation.AcceptedAt == nil) {
			delete(s.MediatorInvitations, hash)
		}
	}
	s.MediatorInvitations[tokenHash] = &MediatorInvitation{
		Email:       cleanEmail,
		Role:        role,
		RulingLimit: rulingLimit,
		InvitedBy:   invitedBy,
		ExpiresAt:   expiresAt,
	}
	return token, expiresAt, nil
}

func (s *AuthService) AcceptMediatorInvitation(ctx context.Context, token, name, password string) (*db.User, error) {
	if strings.TrimSpace(name) == "" {
		return nil, errors.New("name is required")
	}
	if len(password) < 12 {
		return nil, errors.New("password must be at least 12 characters long")
	}
	if err := checkPasswordStrength(password); err != nil {
		return nil, err
	}

	s.Mu.Lock()
	defer s.Mu.Unlock()

	tokenHash := hashInvitationToken(strings.TrimSpace(token))
	invitation, exists := s.MediatorInvitations[tokenHash]
	if !exists || invitation.AcceptedAt != nil {
		return nil, errors.New("this invitation link is invalid or has already been used")
	}
	if time.Now().After(invitation.ExpiresAt) {
		delete(s.MediatorInvitations, tokenHash)
		return nil, errors.New("this invitation has expired; ask an admin for a new one")
	}

	user, err := s.createUserLocked(SignUpInput{
		Email:    invitation.Email,
		Password: password,
		Name:     name,
	}, invitationRole(invitation), true)
	if err != nil {
		return nil, err
	}
	user.RulingLimit = invitation.RulingLimit
	now := time.Now()
	invitation.AcceptedAt = &now
	return user, nil
}

// ErrStaffInviteUnknown means no staff invitation matches the token. It reads
// the same as the accept path's message for an invalid link.
var ErrStaffInviteUnknown = errors.New("this invitation link is invalid or has already been used")

// Staff invitation lookup statuses.
const (
	StaffInviteValid   = "valid"
	StaffInviteUsed    = "used"
	StaffInviteExpired = "expired"
)

// StaffInviteInfo is all a staff invite link reveals before it is accepted:
// a masked email, the role, when it lapses and whether it can still be used.
type StaffInviteInfo struct {
	Email     string      `json:"email"`
	Role      db.UserRole `json:"role"`
	ExpiresAt time.Time   `json:"expiresAt"`
	Status    string      `json:"status"`
}

// MaskInviteEmail keeps the first letter and the domain: j***@scrowpoint.com.
func MaskInviteEmail(email string) string {
	at := strings.LastIndex(email, "@")
	if at <= 0 {
		return "***"
	}
	return email[:1] + "***" + email[at:]
}

// LookupStaffInvitation describes the invitation a token belongs to, found the
// same way AcceptMediatorInvitation finds it (the token's hash). It changes
// nothing. An unknown token returns ErrStaffInviteUnknown.
func (s *AuthService) LookupStaffInvitation(_ context.Context, token string) (*StaffInviteInfo, error) {
	tokenHash := hashInvitationToken(strings.TrimSpace(token))
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	invitation, exists := s.MediatorInvitations[tokenHash]
	if !exists {
		return nil, ErrStaffInviteUnknown
	}
	status := StaffInviteValid
	switch {
	case invitation.AcceptedAt != nil:
		status = StaffInviteUsed
	case time.Now().After(invitation.ExpiresAt):
		status = StaffInviteExpired
	}
	return &StaffInviteInfo{
		Email:     MaskInviteEmail(invitation.Email),
		Role:      invitationRole(invitation),
		ExpiresAt: invitation.ExpiresAt,
		Status:    status,
	}, nil
}

// DefaultRulingLimit is the highest item price a mediator can rule on
// without a senior mediator's approval, unless an admin sets another.
const DefaultRulingLimit = 500000

// MaxRulingLimit bounds a ruling limit an admin can set.
const MaxRulingLimit = 100000000

// RulingLimitOf is a mediator's ruling limit: theirs, or the default.
func RulingLimitOf(u *db.User) float64 {
	if u != nil && u.RulingLimit > 0 {
		return u.RulingLimit
	}
	return DefaultRulingLimit
}

// SetRulingLimit sets a mediator's ruling limit (0: the default).
func (s *AuthService) SetRulingLimit(_ context.Context, targetID uuid.UUID, limit float64) (*StaffMember, error) {
	if limit < 0 || limit > MaxRulingLimit {
		return nil, errors.New("the ruling limit must be between 0 and 100,000,000")
	}
	s.Mu.Lock()
	defer s.Mu.Unlock()
	target, ok := s.UsersByID[targetID]
	if !ok || target.Role != db.RoleMediator {
		return nil, errors.New("only a mediator has a ruling limit")
	}
	target.RulingLimit = db.RoundToKobo(limit)
	target.UpdatedAt = time.Now()
	member := staffMember(target)
	return &member, nil
}

// AssignableStaff is everyone a case can be assigned to: active mediators,
// senior mediators and admins.
func (s *AuthService) AssignableStaff(_ context.Context) []StaffMember {
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	out := make([]StaffMember, 0)
	for _, u := range s.UsersByID {
		if u.DeletedAt == nil && !u.IsSuspended && (db.IsMediatorRole(u.Role) || u.Role == db.RoleAdmin) {
			out = append(out, staffMember(u))
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out
}

func staffMember(u *db.User) StaffMember {
	m := StaffMember{ID: u.ID, Name: u.Name, Email: u.Email, Role: u.Role, IsActive: !u.IsSuspended, CreatedAt: u.CreatedAt}
	if u.Role == db.RoleMediator {
		m.RulingLimit = RulingLimitOf(u)
	}
	return m
}

// StaffMember is the admin-facing view of a staff account (admin, mediator or support).
type StaffMember struct {
	ID        uuid.UUID   `json:"id"`
	Name      string      `json:"name"`
	Email     string      `json:"email"`
	Role      db.UserRole `json:"role"`
	IsActive  bool        `json:"isActive"`
	CreatedAt time.Time   `json:"createdAt"`
	// RulingLimit is a mediator's ruling limit (mediators only).
	RulingLimit float64 `json:"rulingLimit,omitempty"`
}

// PendingStaffInvitation is an unaccepted, unexpired staff invitation.
type PendingStaffInvitation struct {
	Email     string      `json:"email"`
	Role      db.UserRole `json:"role"`
	InvitedBy uuid.UUID   `json:"invitedBy"`
	ExpiresAt time.Time   `json:"expiresAt"`
	// RulingLimit for an invited mediator.
	RulingLimit float64 `json:"rulingLimit,omitempty"`
}

// ListStaff returns every staff account plus pending invitations.
func (s *AuthService) ListStaff(_ context.Context) ([]StaffMember, []PendingStaffInvitation) {
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	staff := make([]StaffMember, 0)
	for _, u := range s.UsersByID {
		if !db.IsStaffRole(u.Role) {
			continue
		}
		staff = append(staff, staffMember(u))
	}
	sort.Slice(staff, func(i, j int) bool {
		if staff[i].Role != staff[j].Role {
			return staff[i].Role == db.RoleAdmin
		}
		return staff[i].CreatedAt.Before(staff[j].CreatedAt)
	})
	now := time.Now()
	pending := make([]PendingStaffInvitation, 0)
	for _, inv := range s.MediatorInvitations {
		if inv.AcceptedAt == nil && inv.ExpiresAt.After(now) {
			p := PendingStaffInvitation{Email: inv.Email, Role: invitationRole(inv), InvitedBy: inv.InvitedBy, ExpiresAt: inv.ExpiresAt}
			if p.Role == db.RoleMediator {
				p.RulingLimit = inv.RulingLimit
				if p.RulingLimit == 0 {
					p.RulingLimit = DefaultRulingLimit
				}
			}
			pending = append(pending, p)
		}
	}
	sort.Slice(pending, func(i, j int) bool { return pending[i].ExpiresAt.Before(pending[j].ExpiresAt) })
	return staff, pending
}

// SetStaffActive deactivates or reactivates a staff account. Deactivating
// signs them out everywhere at once. An admin cannot deactivate themselves,
// and the last active admin can never be deactivated.
func (s *AuthService) SetStaffActive(_ context.Context, actorID, targetID uuid.UUID, active bool) (*StaffMember, error) {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	target, exists := s.UsersByID[targetID]
	if !exists || !db.IsStaffRole(target.Role) {
		return nil, errors.New("staff member not found")
	}
	if !active {
		if targetID == actorID {
			return nil, errors.New("you cannot deactivate your own account")
		}
		if target.Role == db.RoleAdmin {
			activeAdmins := 0
			for _, u := range s.UsersByID {
				if u.Role == db.RoleAdmin && !u.IsSuspended {
					activeAdmins++
				}
			}
			if activeAdmins <= 1 && !target.IsSuspended {
				return nil, errors.New("cannot deactivate the last active admin")
			}
		}
	}
	target.IsSuspended = !active
	target.UpdatedAt = time.Now()
	if !active {
		s.revokeAllSessionsLocked(targetID)
	}
	return &StaffMember{
		ID: target.ID, Name: target.Name, Email: target.Email, Role: target.Role,
		IsActive: !target.IsSuspended, CreatedAt: target.CreatedAt,
	}, nil
}

// Staff role changes (SetStaffRole).
var (
	ErrOwnRole          = errors.New("You can't change your own role. Ask another admin.")
	ErrAdminRoleFixed   = errors.New("An admin's role isn't changed here.")
	ErrStaffNotFound    = errors.New("staff member not found")
	ErrSameRole         = errors.New("They already have that role.")
	ErrInvalidStaffRole = errors.New("role must be mediator, senior_mediator or support")
)

// ChangeableStaffRole checks a role an admin may give a staff member.
func ChangeableStaffRole(role string) (db.UserRole, error) {
	switch r := db.UserRole(strings.ToLower(strings.TrimSpace(role))); r {
	case db.RoleMediator, db.RoleSeniorMediator, db.RoleSupport:
		return r, nil
	}
	return "", ErrInvalidStaffRole
}

// SetStaffRole changes a mediator's, senior mediator's or support agent's
// role to another of those. An admin can't change their own role, and an
// admin's role isn't changed here. Giving the same role again is refused
// (ErrSameRole). Leaving the mediator role clears the ruling limit; becoming
// a mediator sets DefaultRulingLimit unless one is stored. The new role
// applies from the person's next request (ValidateSession reads it each
// time). The caller returns the cases the new role can't hold to the queue
// (DisputeService.ReturnCasesAfterRoleChange). It returns the member as now
// and their previous role.
func (s *AuthService) SetStaffRole(_ context.Context, actorID, targetID uuid.UUID, role db.UserRole) (*StaffMember, db.UserRole, error) {
	if role != db.RoleMediator && role != db.RoleSeniorMediator && role != db.RoleSupport {
		return nil, "", ErrInvalidStaffRole
	}
	if actorID == targetID {
		return nil, "", ErrOwnRole
	}
	s.Mu.Lock()
	target, ok := s.UsersByID[targetID]
	if !ok || target.DeletedAt != nil || !db.IsStaffRole(target.Role) {
		s.Mu.Unlock()
		return nil, "", ErrStaffNotFound
	}
	if target.Role == db.RoleAdmin {
		s.Mu.Unlock()
		return nil, "", ErrAdminRoleFixed
	}
	old := target.Role
	if old == role {
		s.Mu.Unlock()
		return nil, "", ErrSameRole
	}
	target.Role = role
	if role == db.RoleMediator {
		if target.RulingLimit <= 0 {
			target.RulingLimit = DefaultRulingLimit
		}
	} else {
		target.RulingLimit = 0
	}
	target.UpdatedAt = time.Now()
	member := staffMember(target)
	s.Mu.Unlock()

	s.events.emit(Event{Kind: EventStaffRoleChanged, UserID: targetID, Item: string(old), Reason: string(role), Amount: member.RulingLimit})
	return &member, old, nil
}

// RevokeMediatorInvitation cancels any pending invitation for the email.
func (s *AuthService) RevokeMediatorInvitation(_ context.Context, email string) bool {
	cleanEmail := strings.ToLower(strings.TrimSpace(email))
	s.Mu.Lock()
	defer s.Mu.Unlock()
	revoked := false
	for hash, inv := range s.MediatorInvitations {
		if inv.Email == cleanEmail && inv.AcceptedAt == nil {
			delete(s.MediatorInvitations, hash)
			revoked = true
		}
	}
	return revoked
}

func hashInvitationToken(token string) string {
	hash := sha256.Sum256([]byte(token))
	return hex.EncodeToString(hash[:])
}

// ErrInvalidCredentials is the one answer to a wrong password, whether or not
// the email has an account.
var ErrInvalidCredentials = errors.New("invalid email or password")

func (s *AuthService) Login(ctx context.Context, email, password, userAgent, ip string) (*db.User, *Session, error) {
	s.Mu.Lock()
	defer s.Mu.Unlock()

	cleanEmail := strings.ToLower(strings.TrimSpace(email))
	user, exists := s.UsersByEmail[cleanEmail]
	if !exists {
		return nil, nil, ErrInvalidCredentials
	}

	// The password is checked first, so a suspension is only revealed to
	// someone who knows it.
	if err := bcrypt.CompareHashAndPassword([]byte(user.PasswordHash), []byte(password)); err != nil {
		return nil, nil, ErrInvalidCredentials
	}

	if user.IsSuspended {
		return nil, nil, errors.New("account is suspended")
	}

	return user, s.createSessionLocked(user.ID, userAgent, ip, SessionTTL), nil
}

// AccountEmail returns the stored email of the account signing in with email
// (any case and spacing), and whether there is one.
func (s *AuthService) AccountEmail(email string) (string, bool) {
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	user, ok := s.UsersByEmail[strings.ToLower(strings.TrimSpace(email))]
	if !ok || user == nil {
		return "", false
	}
	return user.Email, true
}

// PasswordResetEmail returns the email of the account a reset token belongs
// to ("" if the token is unknown).
func (s *AuthService) PasswordResetEmail(token string) string {
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	record, ok := s.TokensByValue[token]
	if !ok || record.TokenType != "password_reset" {
		return ""
	}
	if user := s.UsersByID[record.UserID]; user != nil {
		return user.Email
	}
	return ""
}

// RepairAdminPassword sets the password on an existing admin account that has
// no stored password hash. Older builds dropped hashes when saving state, which
// left accounts unable to sign in after a restart. It never overwrites a
// working password and only touches admin accounts. It reports whether it
// changed anything.
func (s *AuthService) RepairAdminPassword(ctx context.Context, email, password string) (bool, error) {
	s.Mu.Lock()
	defer s.Mu.Unlock()

	user, exists := s.UsersByEmail[strings.ToLower(strings.TrimSpace(email))]
	if !exists || user.Role != db.RoleAdmin || user.PasswordHash != "" {
		return false, nil
	}
	hashedPassword, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return false, errors.New("failed to hash password")
	}
	user.PasswordHash = string(hashedPassword)
	user.UpdatedAt = time.Now()
	return true, nil
}

// SessionTTL is how long an issued login session (and its token) stays valid.
const SessionTTL = 7 * 24 * time.Hour

// ErrSessionInvalid means a token's session was revoked, expired, never
// issued, or belongs to a suspended or missing account.
var ErrSessionInvalid = errors.New("session is no longer valid")

func (s *AuthService) createSessionLocked(userID uuid.UUID, userAgent, ip string, ttl time.Duration) *Session {
	now := time.Now()
	session := &Session{
		ID:        uuid.New(),
		UserID:    userID,
		UserAgent: userAgent,
		IPAddress: ip,
		CreatedAt: now,
		ExpiresAt: now.Add(ttl),
	}
	session.LastSeenAt = now
	s.Sessions[session.ID] = session
	s.UserSessions[userID] = append(s.UserSessions[userID], session.ID)
	return session
}

// CreateSession registers a server-side session for a user who was just
// authenticated by another flow (e.g. sign-up), so its token can be revoked.
func (s *AuthService) CreateSession(_ context.Context, userID uuid.UUID, userAgent, ip string) (*Session, error) {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	user, exists := s.UsersByID[userID]
	if !exists {
		return nil, errors.New("user not found")
	}
	if user.IsSuspended {
		return nil, errors.New("account is suspended")
	}
	return s.createSessionLocked(userID, userAgent, ip, SessionTTL), nil
}

// ValidateSession is called on every authenticated request. It rejects tokens
// whose session was revoked or expired, or whose account is suspended, and
// returns the account's current role so role changes take effect immediately.
func (s *AuthService) ValidateSession(_ context.Context, userID, sessionID uuid.UUID) (db.UserRole, error) {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	now := time.Now()
	session, exists := s.Sessions[sessionID]
	if !exists || session.UserID != userID || session.IsRevoked || !now.Before(session.ExpiresAt) {
		return "", ErrSessionInvalid
	}
	user, exists := s.UsersByID[userID]
	if !exists || user.IsSuspended || user.DeletedAt != nil {
		return "", ErrSessionInvalid
	}
	// Optional inactivity sign-out.
	if user.SessionIdleLock && !session.LastSeenAt.IsZero() && now.Sub(session.LastSeenAt) > sessionIdleTimeout {
		session.IsRevoked = true
		return "", ErrSessionInvalid
	}
	if now.Sub(session.LastSeenAt) > time.Minute {
		session.LastSeenAt = now
	}
	return user.Role, nil
}

// RevokeAllSessions signs a user out everywhere.
func (s *AuthService) RevokeAllSessions(_ context.Context, userID uuid.UUID) {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	s.revokeAllSessionsLocked(userID)
}

func (s *AuthService) revokeAllSessionsLocked(userID uuid.UUID) {
	for _, sid := range s.UserSessions[userID] {
		if sess, ok := s.Sessions[sid]; ok {
			sess.IsRevoked = true
		}
	}
}

func (s *AuthService) OAuthLogin(ctx context.Context, provider, email, name, providerUID, userAgent, ip string) (*db.User, *Session, error) {
	return s.OAuthLoginWithTerms(ctx, provider, email, name, providerUID, userAgent, ip, nil, "")
}

func (s *AuthService) OAuthLoginWithTerms(
	ctx context.Context,
	provider, email, name, providerUID, userAgent, ip string,
	termsAcceptedAt *time.Time,
	termsVersion string,
) (*db.User, *Session, error) {
	s.Mu.Lock()
	defer s.Mu.Unlock()

	cleanEmail := strings.ToLower(strings.TrimSpace(email))
	if cleanEmail == "" {
		return nil, nil, errors.New("email is required for OAuth login")
	}

	user, exists := s.UsersByEmail[cleanEmail]
	now := time.Now()

	if !exists {
		if termsAcceptedAt == nil || termsVersion == "" {
			return nil, nil, errors.New("accepting the terms of service is required to create an account")
		}
		randomBytes := make([]byte, 24)
		_, _ = rand.Read(randomBytes)
		randomPassword, _ := bcrypt.GenerateFromPassword(randomBytes, bcrypt.DefaultCost)

		user = &db.User{
			ID:              uuid.New(),
			Role:            db.RoleBuyer,
			Email:           cleanEmail,
			PasswordHash:    string(randomPassword),
			PasswordUnset:   true,
			Name:            strings.TrimSpace(name),
			KYCStatus:       db.KYCPending,
			RatingAvg:       0,
			RatingCount:     0,
			IsSuspended:     false,
			EmailVerifiedAt: &now,
			TermsAcceptedAt: termsAcceptedAt,
			TermsVersion:    termsVersion,
			CreatedAt:       now,
			UpdatedAt:       now,
		}

		s.UsersByID[user.ID] = user
		s.UsersByEmail[cleanEmail] = user
	} else if user.IsSuspended {
		return nil, nil, errors.New("account is suspended")
	}

	sessionID := uuid.New()
	session := &Session{
		ID:        sessionID,
		UserID:    user.ID,
		UserAgent: userAgent,
		IPAddress: ip,
		CreatedAt: now,
		ExpiresAt: now.Add(7 * 24 * time.Hour),
		IsRevoked: false,
	}

	s.Sessions[sessionID] = session
	s.UserSessions[user.ID] = append(s.UserSessions[user.ID], sessionID)

	return user, session, nil
}

// GoogleLogin signs in with a verified Google identity. See socialLoginLocked.
func (s *AuthService) GoogleLogin(identity *GoogleIdentity, userAgent, ip string, termsAccepted bool, termsVersion string) (*db.User, *Session, error) {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	if s.GoogleAccounts == nil {
		s.GoogleAccounts = make(map[string]uuid.UUID)
	}
	user, session, err := s.socialLoginLocked(s.GoogleAccounts, identity, userAgent, ip, termsAccepted, termsVersion)
	if err == nil {
		// Links made before the same-email rule have no stored Google email.
		// The verified identity of this real sign-in fills it in; a stored
		// email is never overwritten.
		if s.GoogleEmails[identity.Subject] == "" && s.GoogleAccounts[identity.Subject] == user.ID {
			s.setGoogleEmailLocked(identity.Subject, identity.Email)
		}
	}
	return user, session, err
}

// FacebookLogin signs in with a verified Facebook identity. See socialLoginLocked.
func (s *AuthService) FacebookLogin(identity *SocialIdentity, userAgent, ip string, termsAccepted bool, termsVersion string) (*db.User, *Session, error) {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	if s.FacebookAccounts == nil {
		s.FacebookAccounts = make(map[string]uuid.UUID)
	}
	return s.socialLoginLocked(s.FacebookAccounts, identity, userAgent, ip, termsAccepted, termsVersion)
}

// socialLoginLocked finds the user by linked provider account first, then by
// email (linking the account), and otherwise creates a buyer account, which
// requires accepting the terms.
func (s *AuthService) socialLoginLocked(accounts map[string]uuid.UUID, identity *SocialIdentity, userAgent, ip string, termsAccepted bool, termsVersion string) (*db.User, *Session, error) {
	if identity == nil || identity.Subject == "" || identity.Email == "" {
		return nil, nil, errors.New("invalid sign-in identity")
	}

	var user *db.User
	if userID, linked := accounts[identity.Subject]; linked {
		user = s.UsersByID[userID]
	}
	if user == nil {
		if existing, ok := s.UsersByEmail[identity.Email]; ok {
			user = existing
			s.claimUnverifiedAccountLocked(user)
		} else {
			if !termsAccepted || termsVersion == "" {
				return nil, nil, errors.New("accepting the terms of service is required to create an account")
			}
			if err := s.allowNewAccountLocked(identity.Email, identity.InviteCode); err != nil {
				return nil, nil, err
			}
			user = s.newOAuthUserLocked(identity.Email, identity.Name, termsVersion)
		}
		accounts[identity.Subject] = user.ID
	}
	if user.IsSuspended {
		return nil, nil, errors.New("account is suspended")
	}
	return user, s.createSessionLocked(user.ID, userAgent, ip, SessionTTL), nil
}

// LinkGoogleAccount connects a Google account to a signed-in user so they can
// sign in with Google later, even if the Google email differs from theirs.
func (s *AuthService) LinkGoogleAccount(userID uuid.UUID, identity *GoogleIdentity) error {
	if identity == nil || identity.Subject == "" {
		return errors.New("invalid Google identity")
	}
	s.Mu.Lock()
	defer s.Mu.Unlock()
	if s.GoogleAccounts == nil {
		s.GoogleAccounts = make(map[string]uuid.UUID)
	}
	if _, ok := s.UsersByID[userID]; !ok {
		return errors.New("user not found")
	}
	if owner, linked := s.GoogleAccounts[identity.Subject]; linked {
		if owner == userID {
			if identity.Email != "" {
				s.setGoogleEmailLocked(identity.Subject, identity.Email)
			}
			return nil
		}
		return errors.New("this Google account is already linked to another Scrowpoint account")
	}
	for sub, owner := range s.GoogleAccounts {
		if owner == userID {
			delete(s.GoogleAccounts, sub)
			delete(s.GoogleEmails, sub)
		}
	}
	s.GoogleAccounts[identity.Subject] = userID
	s.setGoogleEmailLocked(identity.Subject, identity.Email)
	return nil
}

func (s *AuthService) setGoogleEmailLocked(subject, email string) {
	if s.GoogleEmails == nil {
		s.GoogleEmails = make(map[string]string)
	}
	s.GoogleEmails[subject] = strings.ToLower(strings.TrimSpace(email))
}

// claimUnverifiedAccountLocked runs when a sign-in provider proves ownership of an email
// whose account never verified it. Whoever registered it may not own the
// address, so their password and sessions are invalidated (account
// pre-hijacking defence); the real owner can set a password via reset.
func (s *AuthService) claimUnverifiedAccountLocked(user *db.User) {
	if user.EmailVerifiedAt != nil {
		return
	}
	now := time.Now()
	user.PasswordHash = randomPasswordHash()
	user.PasswordUnset = true
	user.EmailVerifiedAt = &now
	user.UpdatedAt = now
	s.revokeAllSessionsLocked(user.ID)
}

func (s *AuthService) newOAuthUserLocked(email, name, termsVersion string) *db.User {
	now := time.Now()
	if strings.TrimSpace(name) == "" {
		name = strings.SplitN(email, "@", 2)[0]
	}
	user := &db.User{
		ID:              uuid.New(),
		Role:            db.RoleBuyer,
		Email:           email,
		PasswordHash:    randomPasswordHash(),
		PasswordUnset:   true,
		Name:            strings.TrimSpace(name),
		KYCStatus:       db.KYCPending,
		RatingAvg:       0,
		EmailVerifiedAt: &now,
		TermsAcceptedAt: &now,
		TermsVersion:    termsVersion,
		CreatedAt:       now,
		UpdatedAt:       now,
	}
	s.UsersByID[user.ID] = user
	s.UsersByEmail[email] = user
	return user
}

// randomPasswordHash gives OAuth-only accounts an unguessable password so the
// password login path can never match them until the user sets one.
func randomPasswordHash() string {
	randomBytes := make([]byte, 24)
	_, _ = rand.Read(randomBytes)
	hash, _ := bcrypt.GenerateFromPassword(randomBytes, bcrypt.DefaultCost)
	return string(hash)
}

func (s *AuthService) Logout(ctx context.Context, sessionID uuid.UUID) error {
	s.Mu.Lock()
	defer s.Mu.Unlock()

	session, exists := s.Sessions[sessionID]
	if !exists {
		return nil
	}
	session.IsRevoked = true
	return nil
}

func (s *AuthService) GetUserByID(ctx context.Context, userID uuid.UUID) (*db.User, error) {
	s.Mu.RLock()
	defer s.Mu.RUnlock()

	user, exists := s.UsersByID[userID]
	if !exists || user.DeletedAt != nil {
		return nil, errors.New("user not found")
	}
	return user, nil
}

func (s *AuthService) RequestEmailVerification(ctx context.Context, userID uuid.UUID) (string, error) {
	s.Mu.Lock()
	defer s.Mu.Unlock()

	token, err := generateUniqueEmailOTP(s.TokensByValue)
	if err != nil {
		return "", err
	}
	s.TokensByValue[token] = &VerificationToken{
		Token:     token,
		UserID:    userID,
		TokenType: "email_verify",
		ExpiresAt: time.Now().Add(10 * time.Minute),
	}
	return token, nil
}

func (s *AuthService) VerifyEmail(ctx context.Context, tokenStr string) error {
	return s.verifyEmail(ctx, uuid.Nil, tokenStr)
}

func (s *AuthService) VerifyEmailForUser(ctx context.Context, userID uuid.UUID, tokenStr string) error {
	if userID == uuid.Nil {
		return errors.New("authenticated user is required")
	}
	return s.verifyEmail(ctx, userID, tokenStr)
}

func (s *AuthService) verifyEmail(_ context.Context, userID uuid.UUID, tokenStr string) error {
	s.Mu.Lock()
	defer s.Mu.Unlock()

	tokenRecord, exists := s.TokensByValue[tokenStr]
	if !exists || tokenRecord.TokenType != "email_verify" ||
		(userID != uuid.Nil && tokenRecord.UserID != userID) {
		return errors.New("invalid or expired verification token")
	}

	if time.Now().After(tokenRecord.ExpiresAt) {
		delete(s.TokensByValue, tokenStr)
		return errors.New("verification token has expired")
	}

	user, exists := s.UsersByID[tokenRecord.UserID]
	if !exists {
		return errors.New("user not found")
	}

	now := time.Now()
	user.EmailVerifiedAt = &now
	user.UpdatedAt = now

	delete(s.TokensByValue, tokenStr)
	return nil
}

func generateUniqueEmailOTP(existing map[string]*VerificationToken) (string, error) {
	for attempt := 0; attempt < 10; attempt++ {
		code, err := rand.Int(rand.Reader, big.NewInt(1_000_000))
		if err != nil {
			return "", fmt.Errorf("generate email verification code: %w", err)
		}
		token := fmt.Sprintf("%06d", code.Int64())
		if _, exists := existing[token]; !exists {
			return token, nil
		}
	}
	return "", errors.New("could not generate a unique email verification code")
}

func (s *AuthService) RequestPasswordReset(ctx context.Context, email string) (string, error) {
	s.Mu.Lock()
	defer s.Mu.Unlock()

	cleanEmail := strings.ToLower(strings.TrimSpace(email))
	user, exists := s.UsersByEmail[cleanEmail]
	if !exists {
		return "", nil
	}

	token := generateSecureToken()
	s.TokensByValue[token] = &VerificationToken{
		Token:     token,
		UserID:    user.ID,
		TokenType: "password_reset",
		ExpiresAt: time.Now().Add(1 * time.Hour),
	}
	return token, nil
}

func (s *AuthService) ResetPassword(ctx context.Context, tokenStr, newPassword string) error {
	s.Mu.Lock()
	defer s.Mu.Unlock()

	if len(newPassword) < 8 {
		return errors.New("new password must be at least 8 characters long")
	}
	if err := checkPasswordStrength(newPassword); err != nil {
		return err
	}

	tokenRecord, exists := s.TokensByValue[tokenStr]
	if !exists || tokenRecord.TokenType != "password_reset" {
		return errors.New("invalid or expired reset token")
	}

	if time.Now().After(tokenRecord.ExpiresAt) {
		delete(s.TokensByValue, tokenStr)
		return errors.New("reset token has expired")
	}

	user, exists := s.UsersByID[tokenRecord.UserID]
	if !exists {
		return errors.New("user not found")
	}

	hashedPassword, err := bcrypt.GenerateFromPassword([]byte(newPassword), bcrypt.DefaultCost)
	if err != nil {
		return errors.New("failed to hash new password")
	}

	now := time.Now()
	user.PasswordHash = string(hashedPassword)
	user.PasswordUnset = false
	user.UpdatedAt = now
	// The reset link was opened from this inbox, which proves the address.
	if user.EmailVerifiedAt == nil {
		user.EmailVerifiedAt = &now
	}
	// Whoever had the old password is signed out on every device.
	s.revokeAllSessionsLocked(user.ID)

	delete(s.TokensByValue, tokenStr)
	return nil
}

// MinPasswordLength is the shortest password a customer may set. Staff
// (admins, mediators, support) need MinStaffPasswordLength.
const (
	MinPasswordLength      = 8
	MinStaffPasswordLength = 12
	MaxPasswordLength      = 72 // bcrypt reads no further
)

// ErrWrongPassword means the current password given was wrong.
var ErrWrongPassword = errors.New("your current password is incorrect")

// ChangePassword sets a new password after checking the current one, and
// signs out every other device. keepSessionID (the session making the
// change) stays signed in.
func (s *AuthService) ChangePassword(ctx context.Context, userID, keepSessionID uuid.UUID, oldPassword, newPassword string) error {
	s.Mu.Lock()
	defer s.Mu.Unlock()

	user, exists := s.UsersByID[userID]
	if !exists || user.DeletedAt != nil {
		return errors.New("user not found")
	}

	if err := bcrypt.CompareHashAndPassword([]byte(user.PasswordHash), []byte(oldPassword)); err != nil {
		return ErrWrongPassword
	}

	if err := checkNewPassword(user, newPassword); err != nil {
		return err
	}
	if newPassword == oldPassword {
		return errors.New("choose a password different from your current one")
	}

	hashedPassword, err := bcrypt.GenerateFromPassword([]byte(newPassword), bcrypt.DefaultCost)
	if err != nil {
		return errors.New("failed to hash password")
	}

	user.PasswordHash = string(hashedPassword)
	user.PasswordUnset = false
	user.UpdatedAt = time.Now()
	// Anyone else who had the old password is signed out.
	for _, sid := range s.UserSessions[user.ID] {
		if sess, ok := s.Sessions[sid]; ok && sid != keepSessionID {
			sess.IsRevoked = true
		}
	}
	return nil
}

// IsNewDevice reports whether sessionID is the account's first sign-in from
// its browser and device: the account has signed in before, but never with
// this user agent. The first sign-in after sign-up is not new.
func (s *AuthService) IsNewDevice(userID, sessionID uuid.UUID) bool {
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	current, ok := s.Sessions[sessionID]
	if !ok || current.UserID != userID {
		return false
	}
	earlier := 0
	for _, sid := range s.UserSessions[userID] {
		sess, ok := s.Sessions[sid]
		// Scoped sessions (a phone handed the identity check, a sign-in
		// still waiting for its 2FA code) are not full sign-ins.
		if !ok || sid == sessionID || sess.Scope != "" || sess.CreatedAt.After(current.CreatedAt) {
			continue
		}
		earlier++
		if sess.UserAgent == current.UserAgent {
			return false
		}
	}
	return earlier > 0
}

func (s *AuthService) ListSessions(ctx context.Context, userID uuid.UUID) ([]Session, error) {
	s.Mu.RLock()
	defer s.Mu.RUnlock()

	sessionIDs := s.UserSessions[userID]
	var activeSessions []Session

	for _, sid := range sessionIDs {
		sess, ok := s.Sessions[sid]
		if ok && !sess.IsRevoked && time.Now().Before(sess.ExpiresAt) {
			activeSessions = append(activeSessions, *sess)
		}
	}
	return activeSessions, nil
}

// SignedInSessions lists the account's full sign-ins that are still valid,
// newest first. Identity-check handoffs and half-finished two-step sign-ins
// aren't devices the user would recognise, so they're left out.
func (s *AuthService) SignedInSessions(userID uuid.UUID) []Session {
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	now := time.Now()
	var out []Session
	for _, sid := range s.UserSessions[userID] {
		sess, ok := s.Sessions[sid]
		if !ok || sess.IsRevoked || !now.Before(sess.ExpiresAt) || sess.Scope != "" {
			continue
		}
		out = append(out, *sess)
	}
	sort.Slice(out, func(i, j int) bool { return lastActive(out[i]).After(lastActive(out[j])) })
	return out
}

func lastActive(s Session) time.Time {
	if s.LastSeenAt.After(s.CreatedAt) {
		return s.LastSeenAt
	}
	return s.CreatedAt
}

// RevokeOtherSessions signs the account out everywhere except keepSessionID
// and returns how many sessions it ended.
func (s *AuthService) RevokeOtherSessions(userID, keepSessionID uuid.UUID) int {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	n := 0
	for _, sid := range s.UserSessions[userID] {
		if sess, ok := s.Sessions[sid]; ok && sid != keepSessionID && !sess.IsRevoked {
			sess.IsRevoked = true
			n++
		}
	}
	return n
}

// GoogleLinked reports whether a Google account can sign in to this account.
func (s *AuthService) GoogleLinked(userID uuid.UUID) bool {
	return s.linkedGoogleSubject(userID) != ""
}

// linkedGoogleSubject is the Google account ID linked to userID, or "".
func (s *AuthService) linkedGoogleSubject(userID uuid.UUID) string {
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	for sub, owner := range s.GoogleAccounts {
		if owner == userID {
			return sub
		}
	}
	return ""
}

// LinkGoogleAccountChanged links identity like LinkGoogleAccount and reports
// whether that changed anything: false when this Google account was already
// the linked one. replaced: a different Google account was linked before.
func (s *AuthService) LinkGoogleAccountChanged(userID uuid.UUID, identity *GoogleIdentity) (changed, replaced bool, err error) {
	before := s.linkedGoogleSubject(userID)
	if err := s.LinkGoogleAccount(userID, identity); err != nil {
		return false, false, err
	}
	if before == identity.Subject {
		return false, false, nil
	}
	return true, before != "", nil
}

func (s *AuthService) RevokeSession(ctx context.Context, userID, sessionID uuid.UUID) error {
	s.Mu.Lock()
	defer s.Mu.Unlock()

	sess, exists := s.Sessions[sessionID]
	if !exists || sess.UserID != userID {
		return errors.New("session not found")
	}
	sess.IsRevoked = true
	return nil
}

func generateSecureToken() string {
	b := make([]byte, 32)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// SessionScopeKYC marks a session created by a desktop-to-phone handoff. It
// may only use the identity-verification endpoints.
const SessionScopeKYC = "kyc"

const (
	// KYCHandoffTTL is how long a handoff code (the QR code) stays valid.
	KYCHandoffTTL = 10 * time.Minute
	// KYCHandoffSessionTTL is how long the phone's KYC-only session lasts.
	KYCHandoffSessionTTL = 30 * time.Minute
)

// KYCHandoff is a single-use code that lets a user continue identity
// verification on another device.
type KYCHandoff struct {
	UserID    uuid.UUID
	ExpiresAt time.Time
}

var ErrKYCHandoffInvalid = errors.New("this verification link is invalid, expired, or already used")

// CreateKYCHandoff issues a single-use handoff code for userID, replacing any
// earlier one. It can't be created from a handoff session, so a phone can't
// mint further codes.
func (s *AuthService) CreateKYCHandoff(userID, fromSessionID uuid.UUID) (string, time.Time, error) {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	if session, ok := s.Sessions[fromSessionID]; !ok || session.Scope != "" {
		return "", time.Time{}, errors.New("continue on phone must be started from your signed-in device")
	}
	user, ok := s.UsersByID[userID]
	if !ok || user.IsSuspended {
		return "", time.Time{}, errors.New("account is not available")
	}
	if s.KYCHandoffs == nil {
		s.KYCHandoffs = make(map[string]*KYCHandoff)
	}
	now := time.Now()
	for hash, handoff := range s.KYCHandoffs {
		if now.After(handoff.ExpiresAt) || handoff.UserID == userID {
			delete(s.KYCHandoffs, hash)
		}
	}
	code := generateSecureToken()
	expiresAt := now.Add(KYCHandoffTTL)
	s.KYCHandoffs[hashInvitationToken(code)] = &KYCHandoff{UserID: userID, ExpiresAt: expiresAt}
	return code, expiresAt, nil
}

// RedeemKYCHandoff exchanges a handoff code for a KYC-only session. Codes
// work once.
func (s *AuthService) RedeemKYCHandoff(code, userAgent, ip string) (*db.User, *Session, error) {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	hash := hashInvitationToken(strings.TrimSpace(code))
	handoff, ok := s.KYCHandoffs[hash]
	if ok {
		delete(s.KYCHandoffs, hash)
	}
	if !ok || time.Now().After(handoff.ExpiresAt) {
		return nil, nil, ErrKYCHandoffInvalid
	}
	user, ok := s.UsersByID[handoff.UserID]
	if !ok || user.IsSuspended {
		return nil, nil, ErrKYCHandoffInvalid
	}
	session := s.createSessionLocked(user.ID, userAgent, ip, KYCHandoffSessionTTL)
	session.Scope = SessionScopeKYC
	return user, session, nil
}

// SessionScope returns a session's scope ("" for full access).
func (s *AuthService) SessionScope(sessionID uuid.UUID) string {
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	if session, ok := s.Sessions[sessionID]; ok {
		return session.Scope
	}
	return ""
}
