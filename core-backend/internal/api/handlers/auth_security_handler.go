package handlers

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/emails"
	"core-backend/internal/services"
)

// MFAChallengeData is returned instead of a session when the account has
// two-factor sign-in on. The token only works for POST /api/auth/login/2fa.
type MFAChallengeData struct {
	MFARequired bool      `json:"mfaRequired"`
	MFAToken    string    `json:"mfaToken"`
	ExpiresAt   time.Time `json:"expiresAt"`
}

// holdForSecondFactor answers a sign-in with an MFA challenge when the user
// has 2FA on. It returns true when it has written the response.
func (h *AuthHandler) holdForSecondFactor(w http.ResponseWriter, user *db.User, session *services.Session) bool {
	if user == nil || session == nil || !h.authService.TwoFactorEnabled(user.ID) {
		return false
	}
	h.authService.HoldSessionForMFA(session.ID)
	token, err := h.tokenGen.GenerateToken(user, session.ID, 10*time.Minute)
	if err != nil {
		JSONError(w, http.StatusInternalServerError, "Failed to generate session token")
		return true
	}
	JSONSuccess(w, http.StatusOK, MFAChallengeData{MFARequired: true, MFAToken: token, ExpiresAt: time.Now().Add(10 * time.Minute)})
	return true
}

// LookupUser returns the account with the given id.
func (h *AuthHandler) LookupUser(ctx context.Context, userID uuid.UUID) (*db.User, error) {
	return h.authService.GetUserByID(ctx, userID)
}

// IsMFAPendingSession reports whether a session is waiting for its 2FA code.
func (h *AuthHandler) IsMFAPendingSession(sessionID uuid.UUID) bool {
	return h.authService.SessionScope(sessionID) == services.SessionScopeMFA
}

func decodeCode(r *http.Request) (string, bool) {
	var req struct {
		Code string `json:"code"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Code == "" {
		return "", false
	}
	return req.Code, true
}

// CompleteMFALogin handles POST /api/auth/login/2fa.
func (h *AuthHandler) CompleteMFALogin(w http.ResponseWriter, r *http.Request, sessionID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	code, ok := decodeCode(r)
	if !ok {
		JSONError(w, http.StatusBadRequest, "Enter your authenticator or recovery code")
		return
	}
	// Wrong codes count against the account like wrong passwords, so starting
	// a new sign-in doesn't give a fresh set of guesses.
	account := normalizeAccount(h.authService.MFASessionEmail(sessionID))
	if account != "" && h.signIns != nil {
		if wait := h.signIns.wait(account); wait > 0 {
			writeTooManyAttempts(w, wait)
			return
		}
	}
	user, session, wrong, err := h.authService.CompleteMFALoginCounted(sessionID, code)
	if err != nil {
		if wrong && account != "" {
			h.signInFailed(account)
		}
		JSONError(w, http.StatusUnauthorized, err.Error())
		return
	}
	h.signInSucceeded(account)
	h.alertNewSignIn(user, session)
	token, err := h.tokenGen.GenerateToken(user, session.ID, services.SessionTTL)
	if err != nil {
		JSONError(w, http.StatusInternalServerError, "Failed to generate session token")
		return
	}
	writeAuthResponse(w, r, http.StatusOK, AuthResponseData{User: user, Token: token, ExpiresAt: session.ExpiresAt})
}

// TwoFactorSetup handles POST /api/auth/2fa/setup.
func (h *AuthHandler) TwoFactorSetup(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	secret, otpauth, err := h.authService.BeginTwoFactorSetup(userID)
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, map[string]string{"secret": secret, "otpauthUrl": otpauth})
}

// TwoFactorEnable handles POST /api/auth/2fa/enable {code}.
func (h *AuthHandler) TwoFactorEnable(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	code, ok := decodeCode(r)
	if !ok {
		JSONError(w, http.StatusBadRequest, "Enter the 6-digit code from your authenticator app")
		return
	}
	codes, err := h.authService.EnableTwoFactor(userID, code)
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, map[string]interface{}{"recoveryCodes": codes})
}

// TwoFactorDisable handles POST /api/auth/2fa/disable {code}.
func (h *AuthHandler) TwoFactorDisable(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	code, ok := decodeCode(r)
	if !ok {
		JSONError(w, http.StatusBadRequest, "Enter an authenticator or recovery code")
		return
	}
	if err := h.authService.DisableTwoFactor(userID, code); err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, map[string]string{"message": "Two-factor sign-in turned off"})
}

// UpdateSecuritySettings handles POST /api/auth/security {sessionIdleLock}.
func (h *AuthHandler) UpdateSecuritySettings(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	var req struct {
		SessionIdleLock *bool `json:"sessionIdleLock"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.SessionIdleLock == nil {
		JSONError(w, http.StatusBadRequest, "sessionIdleLock is required")
		return
	}
	user, err := h.authService.SetSessionIdleLock(userID, *req.SessionIdleLock)
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, user)
}

// RequestEmailChange handles POST /api/auth/email/change {newEmail}: it
// emails one code to the current address and one to the new address.
func (h *AuthHandler) RequestEmailChange(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	var req struct {
		NewEmail string `json:"newEmail"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	if wait := h.emailCodeLimited(r, "email-change", userID.String(), emailCodesPerAccount); wait > 0 {
		writeTooManyAttempts(w, wait)
		return
	}
	currentEmail, currentCode, newCode, err := h.authService.RequestEmailChange(userID, req.NewEmail)
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	previewCurrent, err := h.deliverTemplate(r, currentEmail, emails.EmailChangeCurrent{Code: currentCode})
	if err != nil {
		JSONError(w, http.StatusBadGateway, err.Error())
		return
	}
	previewNew, err := h.deliverTemplate(r, req.NewEmail, emails.EmailChangeNew{Code: newCode})
	if err != nil {
		JSONError(w, http.StatusBadGateway, err.Error())
		return
	}
	response := map[string]interface{}{
		"message":           "We sent a code to your current email and another to your new email.",
		"twoFactorRequired": h.authService.TwoFactorEnabled(userID),
	}
	if previewCurrent && previewNew {
		response["currentCodePreview"] = currentCode
		response["newCodePreview"] = newCode
	}
	JSONSuccess(w, http.StatusOK, response)
}

// ConfirmEmailChange handles POST /api/auth/email/change/confirm.
func (h *AuthHandler) ConfirmEmailChange(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	var req struct {
		CurrentCode   string `json:"currentCode"`
		NewCode       string `json:"newCode"`
		TwoFactorCode string `json:"twoFactorCode"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.CurrentCode == "" || req.NewCode == "" {
		JSONError(w, http.StatusBadRequest, "Enter both codes")
		return
	}
	oldEmail, newEmail, err := h.authService.ConfirmEmailChange(userID, req.CurrentCode, req.NewCode, req.TwoFactorCode)
	if err != nil {
		status := http.StatusBadRequest
		if errors.Is(err, services.ErrTwoFactorRequired) {
			status = http.StatusPreconditionRequired
		}
		JSONError(w, status, err.Error())
		return
	}
	// Tell the old address, so an unexpected change gets noticed. Best effort.
	_, _ = h.deliverTemplate(r, oldEmail, emails.EmailChangedAlert{NewEmail: newEmail, At: time.Now()})
	user, err := h.authService.GetUserByID(r.Context(), userID)
	if err != nil {
		JSONError(w, http.StatusNotFound, "User not found")
		return
	}
	JSONSuccess(w, http.StatusOK, user)
}

// DeliverEmail sends an email with the handler's sender and records it in the
// email log (development without SMTP returns preview=true instead of sending).
func (h *AuthHandler) DeliverEmail(r *http.Request, msg services.EmailMessage) (bool, error) {
	return h.deliverEmail(r, msg)
}

// requestIP is the address a request appears to come from. It is evidence for
// an admin reviewer, not a security control, so a forwarded-for header is used
// when present.
func requestIP(r *http.Request) string {
	if forwarded := r.Header.Get("X-Forwarded-For"); forwarded != "" {
		return strings.TrimSpace(strings.Split(forwarded, ",")[0])
	}
	if host, _, err := net.SplitHostPort(r.RemoteAddr); err == nil {
		return host
	}
	return r.RemoteAddr
}

// StartAccountRecovery handles POST /api/auth/recovery/start {reason} from a
// sign-in waiting for its 2FA code. It emails a code to the account address.
func (h *AuthHandler) StartAccountRecovery(w http.ResponseWriter, r *http.Request, sessionID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	var req struct {
		Reason string `json:"reason"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	account := normalizeAccount(h.authService.MFASessionEmail(sessionID))
	if account == "" {
		account = sessionID.String()
	}
	if wait := h.emailCodeLimited(r, "recovery", account, emailCodesPerAccount); wait > 0 {
		writeTooManyAttempts(w, wait)
		return
	}
	email, code, view, err := h.authService.StartAccountRecovery(sessionID, req.Reason, requestIP(r), r.UserAgent())
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	response := map[string]interface{}{"request": view, "email": maskEmail(email)}
	if code != "" {
		preview, err := h.deliverTemplate(r, email, emails.AccountRecoveryCode{Code: code})
		if err != nil {
			JSONError(w, http.StatusBadGateway, err.Error())
			return
		}
		if preview {
			response["codePreview"] = code
		}
	}
	JSONSuccess(w, http.StatusOK, response)
}

// VerifyAccountRecovery handles POST /api/auth/recovery/verify {code}.
func (h *AuthHandler) VerifyAccountRecovery(w http.ResponseWriter, r *http.Request, sessionID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	code, ok := decodeCode(r)
	if !ok {
		JSONError(w, http.StatusBadRequest, "Enter the code from the email")
		return
	}
	view, err := h.authService.VerifyAccountRecoveryEmail(sessionID, code)
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, map[string]interface{}{"request": view})
}

// AccountRecoveryStatus handles GET /api/auth/recovery.
func (h *AuthHandler) AccountRecoveryStatus(w http.ResponseWriter, r *http.Request, sessionID uuid.UUID) {
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	view, err := h.authService.AccountRecoveryStatus(sessionID)
	if err != nil {
		JSONError(w, http.StatusUnauthorized, err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, map[string]interface{}{"request": view})
}

// maskEmail shows enough of an address to recognise it: j***@example.com.
func maskEmail(email string) string {
	at := strings.LastIndex(email, "@")
	if at <= 0 {
		return email
	}
	return email[:1] + "***" + email[at:]
}

// RequestIP is the caller's address as the rest of the API sees it (behind
// the proxy, the forwarded address).
func RequestIP(r *http.Request) string { return requestIP(r) }
