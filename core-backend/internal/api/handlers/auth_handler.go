package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/emails"
	"core-backend/internal/notify"
	"core-backend/internal/services"
)

type TokenGenerator interface {
	GenerateToken(user *db.User, sessionID uuid.UUID, ttl time.Duration) (string, error)
}

type AuthHandler struct {
	authService *services.AuthService
	tokenGen    TokenGenerator
	emailSender services.EmailSender
	emailLog    *services.EmailLog
	deletion    *services.AccountDeletion
	// audit records account owners' sign-in method changes; nil records nothing.
	audit services.AuditStore
	// verifyGoogle checks a Google credential; nil uses Google's real keys.
	verifyGoogle func(ctx context.Context, credential string) (*services.GoogleIdentity, error)
	// background tracks security alerts still being sent after a response.
	background sync.WaitGroup
	// limits slows down unauthenticated lookups, sign-in attempts per
	// address and email-code requests; nil allows everything.
	limits *supportLimiter
	// signIns counts failed sign-ins per account; nil counts nothing.
	signIns *signInGuard
	// passwordChanges counts wrong current passwords per user when changing
	// the password; nil counts nothing.
	passwordChanges *signInGuard
}

func NewAuthHandler(
	authService *services.AuthService,
	tokenGen TokenGenerator,
	emailSenders ...services.EmailSender,
) *AuthHandler {
	handler := &AuthHandler{
		authService:     authService,
		tokenGen:        tokenGen,
		limits:          newSupportLimiter(),
		signIns:         newSignInGuard(),
		passwordChanges: newPasswordChangeGuard(),
	}
	if len(emailSenders) > 0 {
		handler.emailSender = emailSenders[0]
	}
	return handler
}

type SignupRequest struct {
	Email         string      `json:"email"`
	Password      string      `json:"password"`
	Name          string      `json:"name,omitempty"`
	FullName      string      `json:"fullName,omitempty"`
	Phone         string      `json:"phone,omitempty"`
	Location      string      `json:"location,omitempty"`
	Role          db.UserRole `json:"role,omitempty"`
	TermsAccepted bool        `json:"termsAccepted"`
	// InviteCode is the founding invite from the sign-up link. Needed while
	// sign-ups are invite-only, unless the invite was sent to this email.
	InviteCode string `json:"inviteCode,omitempty"`
}

type LoginRequest struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

type OAuthRequest struct {
	Email         string `json:"email"`
	Name          string `json:"name"`
	ProviderUID   string `json:"providerUid"`
	TermsAccepted bool   `json:"termsAccepted"`
}

type ResetPasswordRequest struct {
	Token       string `json:"token"`
	NewPassword string `json:"newPassword"`
}

type ChangePasswordRequest struct {
	OldPassword string `json:"oldPassword"`
	NewPassword string `json:"newPassword"`
}

type CreateMediatorInvitationRequest struct {
	Email string `json:"email"`
	// Role is mediator (default), senior_mediator or support.
	Role string `json:"role,omitempty"`
	// RulingLimit is a mediator's ruling limit (0: the default).
	RulingLimit float64 `json:"rulingLimit,omitempty"`
}

type AcceptMediatorInvitationRequest struct {
	Token    string `json:"token"`
	Name     string `json:"name"`
	Password string `json:"password"`
}

type AuthResponseData struct {
	User                    *db.User  `json:"user"`
	Token                   string    `json:"token"`
	ExpiresAt               time.Time `json:"expiresAt"`
	VerificationCodePreview string    `json:"verificationCodePreview,omitempty"`
}

const TermsOfServiceVersion = "SPP-TOS-2026-009"

func (h *AuthHandler) SignUp(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}

	var req SignupRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	if !req.TermsAccepted {
		JSONError(w, http.StatusBadRequest, "You must accept the Terms of Service before creating an account")
		return
	}

	displayName := req.Name
	if displayName == "" {
		displayName = req.FullName
	}

	// SEC-01 Hardening: Prevent mass-assignment privilege escalation to admin.
	// Public registration can only provision buyer or seller roles.
	assignedRole := db.RoleBuyer
	if strings.EqualFold(string(req.Role), string(db.RoleSeller)) {
		assignedRole = db.RoleSeller
	}

	acceptedAt := time.Now().UTC()
	user, err := h.authService.SignUp(r.Context(), services.SignUpInput{
		Email:           req.Email,
		Password:        req.Password,
		Name:            displayName,
		Phone:           req.Phone,
		Location:        req.Location,
		Role:            assignedRole,
		TermsAcceptedAt: &acceptedAt,
		TermsVersion:    TermsOfServiceVersion,
		InviteCode:      req.InviteCode,
	})
	if err != nil {
		JSONError(w, signUpErrorStatus(err), err.Error())
		return
	}

	session, err := h.authService.CreateSession(r.Context(), user.ID, r.UserAgent(), r.RemoteAddr)
	if err != nil {
		JSONError(w, http.StatusInternalServerError, "Failed to create session")
		return
	}
	ttl := services.SessionTTL
	token, err := h.tokenGen.GenerateToken(user, session.ID, ttl)
	if err != nil {
		JSONError(w, http.StatusInternalServerError, "Failed to issue security token")
		return
	}
	verificationCode, err := h.authService.RequestEmailVerification(r.Context(), user.ID)
	if err != nil {
		JSONError(w, http.StatusInternalServerError, "Unable to create email verification code")
		return
	}
	preview, err := h.deliverTemplate(r, user.Email, emails.EmailVerification{UserName: user.Name, Code: verificationCode})
	if err != nil {
		JSONError(w, http.StatusBadGateway, err.Error())
		return
	}
	verificationCodePreview := ""
	if preview {
		verificationCodePreview = verificationCode
	}

	writeAuthResponse(w, r, http.StatusCreated, AuthResponseData{
		User:                    user,
		Token:                   token,
		ExpiresAt:               time.Now().Add(ttl),
		VerificationCodePreview: verificationCodePreview,
	})
}

func (h *AuthHandler) CreateMediatorInvitation(w http.ResponseWriter, r *http.Request, adminID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	var req CreateMediatorInvitationRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	role, err := services.InvitableStaffRole(req.Role)
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	token, expiresAt, err := h.authService.InviteStaff(r.Context(), adminID, req.Email, role, req.RulingLimit)
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	email := strings.ToLower(strings.TrimSpace(req.Email))
	inviteURL := frontendBaseURL() + "/mediator-invite?token=" + url.QueryEscape(token)
	invite := emails.StaffInvitation{Role: string(role), URL: inviteURL, ExpiresAt: expiresAt}
	if inviter, err := h.authService.GetUserByID(r.Context(), adminID); err == nil {
		invite.InviterName = strings.Fields(inviter.Name + " ")[0]
	}
	limit := 0.0
	if role == db.RoleMediator {
		limit = req.RulingLimit
		if limit <= 0 {
			limit = services.DefaultRulingLimit
		}
		invite.Limit = notify.Money(limit, "NGN")
	}
	// The link is also returned, so the admin can send it another way if
	// the email doesn't arrive.
	emailed, emailError := false, ""
	if _, err := h.deliverTemplate(r, email, invite); err != nil {
		emailError = err.Error()
	} else {
		emailed = h.emailSender != nil && h.emailSender.Configured()
		if !emailed {
			emailError = "email isn't set up on this server"
		}
	}
	JSONSuccess(w, http.StatusCreated, map[string]interface{}{
		"token":       token,
		"email":       email,
		"role":        role,
		"rulingLimit": limit,
		"expiresAt":   expiresAt,
		"emailed":     emailed,
		"emailError":  emailError,
	})
}

// staffInviteLookupsPerIPPerMinute caps invite lookups from one address.
const staffInviteLookupsPerIPPerMinute = 30

// LookupStaffInvitation is GET /api/auth/staff-invites/{token}. It is public:
// the token is the credential. It returns the masked email, the role, when the
// invite lapses and whether it is valid, used or expired, and nothing else.
func (h *AuthHandler) LookupStaffInvitation(w http.ResponseWriter, r *http.Request, token string) {
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	if h.limits != nil {
		if ok, _ := h.limits.take(addressRules("staff-invite", r, staffInviteLookupsPerIPPerMinute, time.Minute)...); !ok {
			JSONError(w, http.StatusTooManyRequests, "Too many attempts. Please wait a minute and try again.")
			return
		}
	}
	info, err := h.authService.LookupStaffInvitation(r.Context(), token)
	if err != nil {
		JSONError(w, http.StatusNotFound, services.ErrStaffInviteUnknown.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, info)
}

func (h *AuthHandler) AcceptMediatorInvitation(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	var req AcceptMediatorInvitationRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	user, err := h.authService.AcceptMediatorInvitation(r.Context(), req.Token, req.Name, req.Password)
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	authenticatedUser, session, err := h.authService.Login(
		r.Context(),
		user.Email,
		req.Password,
		r.UserAgent(),
		r.RemoteAddr,
	)
	if err != nil {
		JSONError(w, http.StatusInternalServerError, "Failed to create staff session")
		return
	}
	ttl := 7 * 24 * time.Hour
	token, err := h.tokenGen.GenerateToken(authenticatedUser, session.ID, ttl)
	if err != nil {
		JSONError(w, http.StatusInternalServerError, "Failed to issue security token")
		return
	}
	writeAuthResponse(w, r, http.StatusCreated, AuthResponseData{
		User:      authenticatedUser,
		Token:     token,
		ExpiresAt: session.ExpiresAt,
	})
}

func (h *AuthHandler) Login(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}

	var req LoginRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}

	// Limits come before the password check and answer the same whether or
	// not the email has an account.
	account := normalizeAccount(req.Email)
	if wait := h.signInLimited(r, account); wait > 0 {
		writeTooManyAttempts(w, wait)
		return
	}

	user, sess, err := h.authService.Login(r.Context(), req.Email, req.Password, r.UserAgent(), r.RemoteAddr)
	if err != nil {
		if errors.Is(err, services.ErrInvalidCredentials) {
			h.signInFailed(account)
		}
		JSONError(w, http.StatusUnauthorized, err.Error())
		return
	}
	if h.holdForSecondFactor(w, user, sess) {
		// Not signed in yet: failures are cleared once the code is right.
		return
	}
	h.signInSucceeded(account)
	h.alertNewSignIn(user, sess)

	ttl := 7 * 24 * time.Hour
	token, err := h.tokenGen.GenerateToken(user, sess.ID, ttl)
	if err != nil {
		JSONError(w, http.StatusInternalServerError, "Failed to generate session token")
		return
	}

	writeAuthResponse(w, r, http.StatusOK, AuthResponseData{
		User:      user,
		Token:     token,
		ExpiresAt: sess.ExpiresAt,
	})
}

// signUpErrorStatus is 403 when sign-ups are invite-only and there's no
// invite, so the website can point people to the waitlist; 400 otherwise.
func signUpErrorStatus(err error) int {
	if errors.Is(err, services.ErrInviteRequired) {
		return http.StatusForbidden
	}
	return http.StatusBadRequest
}

func (h *AuthHandler) GoogleConfig(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	clientID := strings.TrimSpace(os.Getenv("GOOGLE_OAUTH_CLIENT_ID"))
	if clientID == "" {
		JSONError(w, http.StatusServiceUnavailable, "Google sign-in is not configured")
		return
	}
	JSONSuccess(w, http.StatusOK, map[string]string{"clientId": clientID})
}

func (h *AuthHandler) OAuth(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	if r.URL.Path != "/api/auth/oauth/google" {
		JSONError(w, http.StatusNotFound, "OAuth provider is not available")
		return
	}
	var req struct {
		Credential    string `json:"credential"`
		TermsAccepted bool   `json:"termsAccepted"`
		InviteCode    string `json:"inviteCode,omitempty"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Credential == "" {
		JSONError(w, http.StatusBadRequest, "Google credential is required")
		return
	}
	identity, err := services.VerifyGoogleIdentity(r.Context(), req.Credential, os.Getenv("GOOGLE_OAUTH_CLIENT_ID"))
	if err != nil {
		JSONError(w, http.StatusUnauthorized, err.Error())
		return
	}
	identity.InviteCode = req.InviteCode
	user, session, err := h.authService.GoogleLogin(identity, r.UserAgent(), r.RemoteAddr, req.TermsAccepted, TermsOfServiceVersion)
	if err != nil {
		JSONError(w, signUpErrorStatus(err), err.Error())
		return
	}
	if h.holdForSecondFactor(w, user, session) {
		return
	}
	h.welcomeIfNew(user.ID, services.WelcomeNewSocialAccount)
	token, err := h.tokenGen.GenerateToken(user, session.ID, services.SessionTTL)
	if err != nil {
		JSONError(w, http.StatusInternalServerError, "Failed to generate session token")
		return
	}
	writeAuthResponse(w, r, http.StatusOK, AuthResponseData{User: user, Token: token, ExpiresAt: session.ExpiresAt})
}

// facebookAppCredentials returns the Facebook app ID and secret, treating the
// .env.example placeholders ("your_...") as unset.
func facebookAppCredentials() (string, string) {
	appID := strings.TrimSpace(os.Getenv("FACEBOOK_APP_ID"))
	secret := strings.TrimSpace(os.Getenv("FACEBOOK_APP_SECRET"))
	if appID == "" || secret == "" || strings.HasPrefix(appID, "your_") || strings.HasPrefix(secret, "your_") {
		return "", ""
	}
	return appID, secret
}

func (h *AuthHandler) FacebookConfig(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	appID, _ := facebookAppCredentials()
	if appID == "" {
		JSONError(w, http.StatusServiceUnavailable, "Facebook sign-in is not configured")
		return
	}
	JSONSuccess(w, http.StatusOK, map[string]string{"appId": appID, "graphVersion": services.FacebookGraphVersion})
}

// FacebookOAuth exchanges a Facebook Login access token for a Scrowpoint
// session after verifying the token with the Graph API.
func (h *AuthHandler) FacebookOAuth(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	var req struct {
		AccessToken   string `json:"accessToken"`
		TermsAccepted bool   `json:"termsAccepted"`
		InviteCode    string `json:"inviteCode,omitempty"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.AccessToken == "" {
		JSONError(w, http.StatusBadRequest, "Facebook access token is required")
		return
	}
	appID, secret := facebookAppCredentials()
	identity, err := services.VerifyFacebookIdentity(r.Context(), req.AccessToken, appID, secret)
	if err != nil {
		JSONError(w, http.StatusUnauthorized, err.Error())
		return
	}
	identity.InviteCode = req.InviteCode
	user, session, err := h.authService.FacebookLogin(identity, r.UserAgent(), r.RemoteAddr, req.TermsAccepted, TermsOfServiceVersion)
	if err != nil {
		JSONError(w, signUpErrorStatus(err), err.Error())
		return
	}
	if h.holdForSecondFactor(w, user, session) {
		return
	}
	h.welcomeIfNew(user.ID, services.WelcomeNewSocialAccount)
	token, err := h.tokenGen.GenerateToken(user, session.ID, services.SessionTTL)
	if err != nil {
		JSONError(w, http.StatusInternalServerError, "Failed to generate session token")
		return
	}
	writeAuthResponse(w, r, http.StatusOK, AuthResponseData{User: user, Token: token, ExpiresAt: session.ExpiresAt})
}

// CreateKYCHandoff returns a single-use link (shown as a QR code) that lets
// the signed-in user continue identity verification on their phone.
func (h *AuthHandler) CreateKYCHandoff(w http.ResponseWriter, r *http.Request, userID, sessionID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	user, err := h.authService.GetUserByID(r.Context(), userID)
	if err != nil {
		JSONError(w, http.StatusNotFound, "User not found")
		return
	}
	if user.KYCStatus == db.KYCApproved {
		JSONError(w, http.StatusConflict, "your identity is already verified")
		return
	}
	code, expiresAt, err := h.authService.CreateKYCHandoff(userID, sessionID)
	if err != nil {
		JSONError(w, http.StatusForbidden, err.Error())
		return
	}
	frontendURL := strings.TrimRight(os.Getenv("FRONTEND_BASE_URL"), "/")
	if frontendURL == "" {
		frontendURL = "http://localhost:3000"
	}
	JSONSuccess(w, http.StatusCreated, map[string]interface{}{
		"url":       frontendURL + "/kyc-handoff?code=" + url.QueryEscape(code),
		"expiresAt": expiresAt,
	})
}

// RedeemKYCHandoff signs a phone in with a handoff code. The session can
// only use identity-verification endpoints and expires after 30 minutes.
func (h *AuthHandler) RedeemKYCHandoff(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	var req struct {
		Code string `json:"code"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Code == "" {
		JSONError(w, http.StatusBadRequest, "Verification code is required")
		return
	}
	user, session, err := h.authService.RedeemKYCHandoff(req.Code, r.UserAgent(), r.RemoteAddr)
	if err != nil {
		JSONError(w, http.StatusUnauthorized, err.Error())
		return
	}
	token, err := h.tokenGen.GenerateToken(user, session.ID, services.KYCHandoffSessionTTL)
	if err != nil {
		JSONError(w, http.StatusInternalServerError, "Failed to generate session token")
		return
	}
	writeAuthResponse(w, r, http.StatusOK, AuthResponseData{User: user, Token: token, ExpiresAt: session.ExpiresAt})
}

// IsKYCOnlySession reports whether a session came from a phone handoff.
func (h *AuthHandler) IsKYCOnlySession(sessionID uuid.UUID) bool {
	return h.authService.SessionScope(sessionID) == services.SessionScopeKYC
}

// GoogleLink handles GET /api/auth/link/google: whether Google is linked, as
// a masked email, and which proofs linking or unlinking asks for.
func (h *AuthHandler) GoogleLink(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	switch r.Method {
	case http.MethodGet:
		JSONSuccess(w, http.StatusOK, h.authService.GoogleLinkStatus(userID))
	case http.MethodPost:
		h.LinkGoogle(w, r, userID)
	default:
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
	}
}

// LinkGoogle handles POST /api/auth/link/google {credential, password,
// twoFactorCode}. A live session isn't enough: the user must also confirm
// with their password and, if two-step sign-in is on, a code. The Google
// account must have the same email as this account.
func (h *AuthHandler) LinkGoogle(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	var req struct {
		Credential    string `json:"credential"`
		Password      string `json:"password"`
		TwoFactorCode string `json:"twoFactorCode"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Credential == "" {
		JSONError(w, http.StatusBadRequest, "Google credential is required")
		return
	}
	verify := h.verifyGoogle
	if verify == nil {
		verify = func(ctx context.Context, credential string) (*services.GoogleIdentity, error) {
			return services.VerifyGoogleIdentity(ctx, credential, os.Getenv("GOOGLE_OAUTH_CLIENT_ID"))
		}
	}
	identity, err := verify(r.Context(), req.Credential)
	if err != nil {
		JSONError(w, http.StatusUnauthorized, err.Error())
		return
	}
	changed, replaced, err := h.authService.LinkGoogleConfirmed(userID, identity, req.Password, req.TwoFactorCode)
	if err != nil {
		JSONError(w, reconfirmStatus(err), err.Error())
		return
	}
	// A new way to sign in is worth telling the owner about: if someone else
	// is in the account, this is how they would keep a way back in.
	if user, err := h.authService.GetUserByID(r.Context(), userID); err == nil && changed {
		h.sendLater(user.Email, emails.GoogleLinked{GoogleEmail: identity.Email, Replaced: replaced, At: time.Now()})
	}
	if changed {
		h.recordAccountAudit(r, userID, "account.google_linked", map[string]interface{}{"googleEmail": services.MaskGoogleEmail(identity.Email), "replaced": replaced})
	}
	JSONSuccess(w, http.StatusOK, map[string]string{"message": "Google account linked"})
}

// UnlinkGoogle handles POST /api/auth/unlink/google {password, twoFactorCode}.
// It needs the same confirmation as linking, and is refused when Google is
// the only way to sign in.
func (h *AuthHandler) UnlinkGoogle(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	var req struct {
		Password      string `json:"password"`
		TwoFactorCode string `json:"twoFactorCode"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	googleEmail, err := h.authService.UnlinkGoogle(userID, req.Password, req.TwoFactorCode)
	if err != nil {
		JSONError(w, reconfirmStatus(err), err.Error())
		return
	}
	if user, err := h.authService.GetUserByID(r.Context(), userID); err == nil {
		h.sendLater(user.Email, emails.GoogleUnlinked{GoogleEmail: googleEmail, At: time.Now()})
	}
	h.recordAccountAudit(r, userID, "account.google_unlinked", map[string]interface{}{"googleEmail": services.MaskGoogleEmail(googleEmail)})
	JSONSuccess(w, http.StatusOK, map[string]string{"message": "Google account unlinked"})
}

// reconfirmStatus picks the HTTP status for a link or unlink failure.
func reconfirmStatus(err error) int {
	switch {
	case errors.Is(err, services.ErrReconfirmLocked):
		return http.StatusTooManyRequests
	case errors.Is(err, services.ErrReconfirmPassword), errors.Is(err, services.ErrTwoFactorRequired):
		return http.StatusBadRequest
	case errors.Is(err, services.ErrGoogleNeedsPassword), errors.Is(err, services.ErrGoogleNotLinked):
		return http.StatusConflict
	default:
		return http.StatusBadRequest
	}
}

// WithAuditStore records sign-in method changes (Google linked or unlinked)
// in the audit log.
func (h *AuthHandler) WithAuditStore(store services.AuditStore) *AuthHandler {
	h.audit = store
	return h
}

// recordAccountAudit writes one audit entry for an account owner's own
// security change. The change already happened; a failed write is logged.
func (h *AuthHandler) recordAccountAudit(r *http.Request, userID uuid.UUID, action string, details map[string]interface{}) {
	if h.audit == nil {
		return
	}
	user, err := h.authService.GetUserByID(r.Context(), userID)
	if err != nil {
		return
	}
	entry := db.AuditEntry{
		ID:         uuid.New(),
		At:         time.Now().UTC(),
		ActorID:    userID,
		ActorName:  user.Name,
		ActorRole:  string(user.Role),
		Action:     action,
		TargetType: "user",
		TargetID:   userID.String(),
		Details:    details,
		IPAddress:  requestIP(r),
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 5*time.Second)
	defer cancel()
	if err := h.audit.InsertAuditEntry(ctx, entry); err != nil {
		log.Printf("[AUDIT] could not record %s for %s: %v", action, userID, err)
	}
}

// PreviewOAuth is the unverified demo sign-in used by the preset accounts in
// the auth form. The router only exposes it outside production.
func (h *AuthHandler) PreviewOAuth(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}

	// Path: /api/auth/oauth/preview/{provider}
	pathParts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	provider := "google"
	if len(pathParts) >= 5 {
		provider = pathParts[4]
	}

	var req OAuthRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}

	var acceptedAt *time.Time
	if req.TermsAccepted {
		now := time.Now().UTC()
		acceptedAt = &now
	}
	user, sess, err := h.authService.OAuthLoginWithTerms(
		r.Context(),
		provider,
		req.Email,
		req.Name,
		req.ProviderUID,
		r.UserAgent(),
		r.RemoteAddr,
		acceptedAt,
		TermsOfServiceVersion,
	)
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	if h.holdForSecondFactor(w, user, sess) {
		return
	}
	h.alertNewSignIn(user, sess)

	token, err := h.tokenGen.GenerateToken(user, sess.ID, 7*24*time.Hour)
	if err != nil {
		JSONError(w, http.StatusInternalServerError, "Failed to generate session token")
		return
	}

	writeAuthResponse(w, r, http.StatusOK, AuthResponseData{
		User:      user,
		Token:     token,
		ExpiresAt: sess.ExpiresAt,
	})
}

func (h *AuthHandler) Logout(w http.ResponseWriter, r *http.Request, sessionID uuid.UUID) {
	_ = h.authService.Logout(r.Context(), sessionID)
	ClearSessionCookie(w, r)
	JSONSuccess(w, http.StatusOK, map[string]string{"message": "Logged out successfully"})
}

func (h *AuthHandler) GetCurrentUser(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	user, err := h.authService.GetUserByID(r.Context(), userID)
	if err != nil {
		JSONError(w, http.StatusNotFound, "User not found")
		return
	}
	JSONSuccess(w, http.StatusOK, struct {
		*db.User
		// GoogleLinked and FacebookLinked: that account can sign in to this one.
		GoogleLinked   bool `json:"googleLinked"`
		FacebookLinked bool `json:"facebookLinked"`
	}{user, h.authService.GoogleLinked(userID), h.authService.FacebookLinked(userID)})
}

func (h *AuthHandler) VerifyEmail(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}

	var req struct {
		Token string `json:"token"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Token == "" {
		JSONError(w, http.StatusBadRequest, "Token is required")
		return
	}

	if err := h.authService.VerifyEmailForUser(r.Context(), userID, req.Token); err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	h.welcomeIfNew(userID, services.WelcomeEmailWindow)

	JSONSuccess(w, http.StatusOK, map[string]string{"message": "Email verified successfully"})
}

func (h *AuthHandler) ResendVerification(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	if wait := h.emailCodeLimited(r, "verify", userID.String(), emailCodesPerAccount); wait > 0 {
		writeTooManyAttempts(w, wait)
		return
	}
	token, err := h.authService.RequestEmailVerification(r.Context(), userID)
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	user, err := h.authService.GetUserByID(r.Context(), userID)
	if err != nil {
		JSONError(w, http.StatusNotFound, "User not found")
		return
	}
	preview, err := h.deliverTemplate(r, user.Email, emails.EmailVerification{UserName: user.Name, Code: token, Resend: true})
	if err != nil {
		JSONError(w, http.StatusBadGateway, err.Error())
		return
	}

	response := map[string]string{
		"message": "Verification code sent to your registered email",
	}
	if preview {
		response["verificationCodePreview"] = token
	}
	JSONSuccess(w, http.StatusOK, response)
}

func (h *AuthHandler) RequestPasswordReset(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}

	var req struct {
		Email string `json:"email"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Email == "" {
		JSONError(w, http.StatusBadRequest, "Email is required")
		return
	}
	// Limited per address and per email, known or not, so the form can't
	// flood an inbox or tell which emails have accounts.
	if wait := h.emailCodeLimited(r, "reset", normalizeAccount(req.Email), passwordResetsPerAccount); wait > 0 {
		writeTooManyAttempts(w, wait)
		return
	}

	token, err := h.authService.RequestPasswordReset(r.Context(), req.Email)
	if err != nil {
		JSONError(w, http.StatusInternalServerError, "Unable to create password reset token")
		return
	}
	response := map[string]string{
		"message": "If this email exists, a password reset link has been sent",
	}
	if token != "" {
		frontendURL := strings.TrimRight(os.Getenv("FRONTEND_BASE_URL"), "/")
		if frontendURL == "" {
			frontendURL = "http://localhost:3000"
		}
		resetURL := frontendURL + "/forgot-password?token=" + url.QueryEscape(token)
		preview, err := h.deliverTemplate(r, req.Email, emails.PasswordReset{ResetURL: resetURL})
		if err != nil {
			// Answer as for an unknown email, so a delivery problem (e.g. a
			// suppressed address) doesn't show that the account exists. The
			// email log has the details; no address goes in this line.
			log.Printf("[AUTH] password reset email not sent")
		}
		if err == nil && preview {
			response["resetTokenPreview"] = token
		}
	}
	JSONSuccess(w, http.StatusOK, response)
}

// frontendBaseURL is the website's address, for links in emails.
func frontendBaseURL() string {
	if base := strings.TrimRight(os.Getenv("FRONTEND_BASE_URL"), "/"); base != "" {
		return base
	}
	return "http://localhost:3000"
}

// deliverEmail sends msg and records the result in the email log. In
// development without SMTP it returns preview=true instead of sending, so the
// caller can show the code in the API response.
func (h *AuthHandler) deliverEmail(r *http.Request, msg services.EmailMessage) (bool, error) {
	return h.deliverEmailCtx(r.Context(), msg)
}

func (h *AuthHandler) deliverEmailCtx(ctx context.Context, msg services.EmailMessage) (bool, error) {
	if h.emailSender == nil || !h.emailSender.Configured() {
		if os.Getenv("ENV") == "development" {
			h.emailLog.Record(msg, services.EmailResultPreview, nil)
			return true, nil
		}
		err := errors.New("SMTP email delivery is not configured")
		h.emailLog.Record(msg, services.EmailResultFailed, err)
		return false, err
	}
	if blocked, why := h.emailLog.Blocked(msg); blocked {
		err := errors.New(why)
		h.emailLog.Record(msg, services.EmailResultSuppressed, err)
		return false, fmt.Errorf("we can't email this address: %s", why)
	}
	if err := h.emailSender.SendMessage(ctx, msg); err != nil {
		h.emailLog.Record(msg, services.EmailResultFailed, err)
		return false, fmt.Errorf("email delivery failed: %w", err)
	}
	h.emailLog.Record(msg, services.EmailResultSent, nil)
	return false, nil
}

// deliverTemplate renders email (HTML, text and illustration) and sends it.
func (h *AuthHandler) deliverTemplate(r *http.Request, to string, email emails.Email) (bool, error) {
	msg, err := renderEmail("", to, email)
	if err != nil {
		return false, err
	}
	return h.deliverEmail(r, msg)
}

// WithEmailLog records every email this handler sends.
func (h *AuthHandler) WithEmailLog(emailLog *services.EmailLog) *AuthHandler {
	h.emailLog = emailLog
	return h
}

func (h *AuthHandler) ResetPassword(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}

	var req ResetPasswordRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}

	account := normalizeAccount(h.authService.PasswordResetEmail(req.Token))
	if err := h.authService.ResetPassword(r.Context(), req.Token, req.NewPassword); err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	// The owner proved the inbox: let them sign in straight away.
	if account != "" {
		h.signInSucceeded(account)
	}

	JSONSuccess(w, http.StatusOK, map[string]string{"message": "Password has been successfully updated"})
}

// ChangePassword is POST /api/auth/change-password {oldPassword, newPassword}.
// Every other device is signed out and the account is emailed. Wrong current
// passwords are counted per user: after a few, tries are slowed like sign-in,
// and the owner is emailed once per run.
func (h *AuthHandler) ChangePassword(w http.ResponseWriter, r *http.Request, userID, sessionID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	var req ChangePasswordRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}

	account := userID.String()
	if h.passwordChanges != nil {
		if wait := h.passwordChanges.wait(account); wait > 0 {
			writeTooManyAttempts(w, wait)
			return
		}
	}
	if err := h.authService.ChangePassword(r.Context(), userID, sessionID, req.OldPassword, req.NewPassword); err != nil {
		if errors.Is(err, services.ErrWrongPassword) && h.passwordChanges != nil && h.passwordChanges.fail(account) {
			if user, uerr := h.authService.GetUserByID(r.Context(), userID); uerr == nil {
				h.sendLater(user.Email, emails.PasswordChangeAttemptsAlert{Failures: passwordChangeAlertAt, At: time.Now()})
			}
		}
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	if h.passwordChanges != nil {
		h.passwordChanges.clear(account)
	}
	if user, err := h.authService.GetUserByID(r.Context(), userID); err == nil {
		h.sendLater(user.Email, emails.PasswordChanged{At: time.Now()})
	}

	JSONSuccess(w, http.StatusOK, map[string]string{"message": "Password changed. Other devices were signed out."})
}

// SetPasswordCode: POST /api/auth/set-password/code emails a 6-digit code
// for setting a password without the current one (Google and Facebook
// sign-ups, or a forgotten password).
func (h *AuthHandler) SetPasswordCode(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	if wait := h.emailCodeLimited(r, "password-set", userID.String(), emailCodesPerAccount); wait > 0 {
		writeTooManyAttempts(w, wait)
		return
	}
	email, code, err := h.authService.StartPasswordSet(userID)
	if err != nil {
		JSONError(w, http.StatusNotFound, err.Error())
		return
	}
	preview, err := h.deliverTemplate(r, email, emails.PasswordSetCode{Code: code})
	if err != nil {
		JSONError(w, http.StatusBadGateway, err.Error())
		return
	}
	response := map[string]string{"message": "We emailed you a code."}
	if preview {
		response["codePreview"] = code
	}
	JSONSuccess(w, http.StatusOK, response)
}

// SetPassword: POST /api/auth/set-password {code, newPassword} sets the
// password with the emailed code. Other devices are signed out.
func (h *AuthHandler) SetPassword(w http.ResponseWriter, r *http.Request, userID, sessionID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	var req struct {
		Code        string `json:"code"`
		NewPassword string `json:"newPassword"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || strings.TrimSpace(req.Code) == "" {
		JSONError(w, http.StatusBadRequest, "Enter the code we emailed you")
		return
	}
	if err := h.authService.SetPasswordWithCode(userID, sessionID, req.Code, req.NewPassword); err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	if user, err := h.authService.GetUserByID(r.Context(), userID); err == nil {
		h.sendLater(user.Email, emails.PasswordChanged{At: time.Now()})
	}
	JSONSuccess(w, http.StatusOK, map[string]string{"message": "Password set. Other devices were signed out."})
}

// SessionView is one signed-in device as Settings > Security shows it.
type SessionView struct {
	ID uuid.UUID `json:"id"`
	// Device is the browser and system, e.g. "Chrome on Windows"; empty when
	// the browser didn't say.
	Device       string    `json:"device"`
	IPAddress    string    `json:"ipAddress,omitempty"`
	SignedInAt   time.Time `json:"signedInAt"`
	LastActiveAt time.Time `json:"lastActiveAt"`
	// Current is the device making this request.
	Current bool `json:"current"`
}

// ListSessions: GET /api/auth/sessions, the account's signed-in devices,
// most recently active first.
func (h *AuthHandler) ListSessions(w http.ResponseWriter, r *http.Request, userID, currentSessionID uuid.UUID) {
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	sessions := h.authService.SignedInSessions(userID)
	out := make([]SessionView, 0, len(sessions))
	for _, s := range sessions {
		last := s.LastSeenAt
		if last.Before(s.CreatedAt) {
			last = s.CreatedAt
		}
		out = append(out, SessionView{
			ID: s.ID, Device: deviceName(s.UserAgent), IPAddress: s.IPAddress,
			SignedInAt: s.CreatedAt, LastActiveAt: last, Current: s.ID == currentSessionID,
		})
	}
	JSONSuccess(w, http.StatusOK, out)
}

// EndSession: DELETE /api/auth/sessions/{id} signs one other device out.
// This device signs out with POST /api/auth/logout instead.
func (h *AuthHandler) EndSession(w http.ResponseWriter, r *http.Request, userID, currentSessionID uuid.UUID) {
	if r.Method != http.MethodDelete {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	id, err := uuid.Parse(strings.TrimPrefix(r.URL.Path, "/api/auth/sessions/"))
	if err != nil {
		JSONError(w, http.StatusNotFound, "session not found")
		return
	}
	if id == currentSessionID {
		JSONError(w, http.StatusBadRequest, "that's this device; use Sign out instead")
		return
	}
	h.RevokeSession(w, r, userID, id)
}

// EndOtherSessions: POST /api/auth/sessions/revoke-others signs every other
// device out.
func (h *AuthHandler) EndOtherSessions(w http.ResponseWriter, r *http.Request, userID, currentSessionID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	n := h.authService.RevokeOtherSessions(userID, currentSessionID)
	JSONSuccess(w, http.StatusOK, map[string]int{"signedOut": n})
}

func (h *AuthHandler) RevokeSession(w http.ResponseWriter, r *http.Request, userID, sessionID uuid.UUID) {
	if err := h.authService.RevokeSession(r.Context(), userID, sessionID); err != nil {
		JSONError(w, http.StatusNotFound, err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, map[string]string{"message": "Session revoked"})
}
