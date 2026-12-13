package handlers

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"strings"

	"github.com/google/uuid"

	"core-backend/internal/services"
)

type KYCHandler struct {
	kycService *services.KYCService
	docLinks   func(r *http.Request, ownerID uuid.UUID, key string) (string, error)
}

func NewKYCHandler(kycService *services.KYCService) *KYCHandler {
	return &KYCHandler{
		kycService: kycService,
	}
}

// WithDocumentLinks lets the admin review list include short-lived links to
// the ID and selfie photos of manual checks (MediaHandler.IdentityDocumentURL).
func (h *KYCHandler) WithDocumentLinks(links func(r *http.Request, ownerID uuid.UUID, key string) (string, error)) *KYCHandler {
	h.docLinks = links
	return h
}

func (h *KYCHandler) StartSmileIDSession(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	// Optional, sandbox only: which Smile ID test identity to use.
	var body struct {
		SandboxOutcome string `json:"sandboxOutcome"`
	}
	if r.Body != nil {
		_ = json.NewDecoder(io.LimitReader(r.Body, 4<<10)).Decode(&body)
	}
	session, err := h.kycService.StartSmileIDSession(
		r.Context(),
		userID,
		os.Getenv("SMILE_ID_CALLBACK_URL"),
		os.Getenv("FRONTEND_BASE_URL"),
		body.SandboxOutcome,
	)
	if errors.Is(err, services.ErrKYCAlreadyApproved) {
		JSONError(w, http.StatusConflict, err.Error())
		return
	}
	if services.IsStaffRefusal(err) {
		JSONError(w, http.StatusForbidden, err.Error())
		return
	}
	if err != nil {
		JSONError(w, http.StatusBadGateway, err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, session)
}

// SmileIDCaptureSubmitted is called by the verify page when Smile ID's
// capture flow reports success for a session.
func (h *KYCHandler) SmileIDCaptureSubmitted(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	var req struct {
		SessionID  string `json:"sessionId"`
		SmileJobID string `json:"smileJobId"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.SessionID == "" {
		JSONError(w, http.StatusBadRequest, "sessionId is required")
		return
	}
	if err := h.kycService.MarkSmileIDCaptureSubmitted(r.Context(), userID, req.SessionID, req.SmileJobID); err != nil {
		JSONError(w, http.StatusNotFound, err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, map[string]string{"status": "awaiting_result"})
}

func (h *KYCHandler) SmileIDWebhook(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	payload, err := io.ReadAll(r.Body)
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid Smile ID webhook body")
		return
	}
	if err := h.kycService.HandleSmileIDWebhook(
		r.Header.Get("Response-Timestamp"),
		r.Header.Get("Response-Signature"),
		payload,
	); err != nil {
		if errors.Is(err, services.ErrSmileIDResultIgnored) {
			JSONSuccess(w, http.StatusOK, map[string]string{"status": "ignored"})
			return
		}
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, map[string]string{"status": "processed"})
}

func (h *KYCHandler) SubmitKYC(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	var req services.KYCSubmitInput
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}

	if req.ProviderRef == "" && req.DocumentURL == "" && req.SelfieURL == "" && req.IDNumber == "" && req.IDType == "" {
		JSONError(w, http.StatusBadRequest, "providerVerificationRef or identity documents (idType, idNumber, documentUrl, selfieUrl) are required")
		return
	}

	verification, err := h.kycService.SubmitKYC(r.Context(), userID, req)
	if errors.Is(err, services.ErrKYCAlreadyApproved) {
		JSONError(w, http.StatusConflict, err.Error())
		return
	}
	if refuseStaff(w, err) {
		return
	}
	if errors.Is(err, services.ErrManualPhotoNotYours) {
		JSONError(w, http.StatusForbidden, err.Error())
		return
	}
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	JSONSuccess(w, http.StatusCreated, verification)
}

func (h *KYCHandler) GetStatus(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	status, err := h.kycService.GetStatus(r.Context(), userID)
	if err != nil {
		JSONError(w, http.StatusInternalServerError, err.Error())
		return
	}

	JSONSuccess(w, http.StatusOK, status)
}

func (h *KYCHandler) GetHistory(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	history, err := h.kycService.GetHistory(r.Context(), userID)
	if err != nil {
		JSONError(w, http.StatusInternalServerError, err.Error())
		return
	}

	JSONSuccess(w, http.StatusOK, history)
}

// ListPending returns identity submissions waiting for an admin decision.
// Photos of manual checks come back as 5-minute links; without storage the
// rest of the review is still listed.
func (h *KYCHandler) ListPending(w http.ResponseWriter, r *http.Request) {
	reviews := h.kycService.ListPendingReviews(r.Context())
	if h.docLinks != nil {
		for i := range reviews {
			review := &reviews[i]
			if review.DocumentKey != "" {
				review.DocumentURL, _ = h.docLinks(r, review.UserID, review.DocumentKey)
			}
			if review.SelfieKey != "" {
				review.SelfieURL, _ = h.docLinks(r, review.UserID, review.SelfieKey)
			}
		}
	}
	JSONSuccess(w, http.StatusOK, reviews)
}

func (h *KYCHandler) AdminReview(w http.ResponseWriter, r *http.Request, adminID uuid.UUID) {
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) < 5 {
		JSONError(w, http.StatusBadRequest, "Verification ID is required")
		return
	}

	verifID, err := uuid.Parse(parts[3])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid verification UUID")
		return
	}

	var req struct {
		Approve   bool   `json:"approve"`
		Reason    string `json:"reason,omitempty"`
		LegalName string `json:"legalName,omitempty"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}

	updatedRecord, err := h.kycService.ReviewIdentityCheck(r.Context(), verifID, services.KYCReviewInput{
		ReviewerID: adminID, Approve: req.Approve, Reason: req.Reason, LegalName: req.LegalName,
	})
	if errors.Is(err, services.ErrSelfReview) {
		JSONError(w, http.StatusForbidden, err.Error())
		return
	}
	if errors.Is(err, services.ErrKYCReviewSuperseded) {
		JSONError(w, http.StatusConflict, err.Error())
		return
	}
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	JSONSuccess(w, http.StatusOK, updatedRecord)
}

// AdminRequestReverification handles POST /api/admin/users/{id}/kyc/reverify.
func (h *KYCHandler) AdminRequestReverification(w http.ResponseWriter, r *http.Request, adminID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) != 6 {
		JSONError(w, http.StatusNotFound, "Admin endpoint not found")
		return
	}
	userID, err := uuid.Parse(parts[3])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid user ID")
		return
	}
	var req struct {
		Reason string `json:"reason"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	record, err := h.kycService.RequestReverification(r.Context(), adminID, userID, req.Reason)
	if errors.Is(err, services.ErrSelfReview) {
		JSONError(w, http.StatusForbidden, err.Error())
		return
	}
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, record)
}
