package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/google/uuid"

	"core-backend/internal/emails"
	"core-backend/internal/services"
)

// WithAccountDeletion turns on the "Delete my account" endpoints.
func (h *AuthHandler) WithAccountDeletion(deletion *services.AccountDeletion) *AuthHandler {
	h.deletion = deletion
	return h
}

// AccountDeletion handles /api/users/me/deletion:
//
//	GET  -> what stops deletion now (open trades, payouts, refunds)
//	POST -> emails a confirmation code to the account address
func (h *AuthHandler) AccountDeletion(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	if h.deletion == nil {
		JSONError(w, http.StatusNotFound, "Not found")
		return
	}
	switch r.Method {
	case http.MethodGet:
		check, err := h.deletion.Check(r.Context(), userID)
		if err != nil {
			writeDeletionError(w, err)
			return
		}
		JSONSuccess(w, http.StatusOK, check)
	case http.MethodPost:
		if wait := h.emailCodeLimited(r, "deletion", userID.String(), emailCodesPerAccount); wait > 0 {
			writeTooManyAttempts(w, wait)
			return
		}
		email, code, err := h.deletion.Request(r.Context(), userID)
		if err != nil {
			writeDeletionError(w, err)
			return
		}
		preview, err := h.deliverTemplate(r, email, emails.AccountDeletionCode{Code: code})
		if err != nil {
			JSONError(w, http.StatusBadGateway, err.Error())
			return
		}
		response := map[string]interface{}{
			"message":           "We emailed you a code. Enter it to delete your account.",
			"twoFactorRequired": h.authService.TwoFactorEnabled(userID),
		}
		if preview {
			response["codePreview"] = code
		}
		JSONSuccess(w, http.StatusOK, response)
	default:
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
	}
}

// ConfirmAccountDeletion handles POST /api/users/me/deletion/confirm
// {code, twoFactorCode}: it deletes the account and signs it out.
func (h *AuthHandler) ConfirmAccountDeletion(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	if h.deletion == nil {
		JSONError(w, http.StatusNotFound, "Not found")
		return
	}
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	var req struct {
		Code          string `json:"code"`
		TwoFactorCode string `json:"twoFactorCode"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || strings.TrimSpace(req.Code) == "" {
		JSONError(w, http.StatusBadRequest, "Enter the code we emailed you")
		return
	}
	gone, err := h.deletion.Confirm(r.Context(), userID, req.Code, req.TwoFactorCode)
	if err != nil {
		writeDeletionError(w, err)
		return
	}
	h.sendLater(gone.Email, emails.AccountDeleted{UserName: gone.Name})
	ClearSessionCookie(w, r)
	JSONSuccess(w, http.StatusOK, map[string]string{"message": "Your account is deleted."})
}

func writeDeletionError(w http.ResponseWriter, err error) {
	status := http.StatusBadRequest
	switch {
	case errors.Is(err, services.ErrDeletionNoAccount):
		status = http.StatusNotFound
	case errors.Is(err, services.ErrDeletionStaff):
		status = http.StatusForbidden
	case errors.Is(err, services.ErrDeletionBlocked):
		status = http.StatusConflict
	case errors.Is(err, services.ErrTwoFactorRequired):
		status = http.StatusPreconditionRequired
	}
	JSONError(w, status, err.Error())
}
