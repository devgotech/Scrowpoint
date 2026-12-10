package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"

	"github.com/google/uuid"

	"core-backend/internal/services"
)

// CreateReport handles POST /api/reports: a signed-in user reports a listing
// or an account with {targetType, targetId, category, reason}.
func (h *AdminHandler) CreateReport(w http.ResponseWriter, r *http.Request, reportedBy uuid.UUID) {
	var req services.CreateReportInput
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	report, err := h.moderationService.CreateReport(r.Context(), reportedBy, req)
	switch {
	case err == nil:
		JSONSuccess(w, http.StatusCreated, report)
	case errors.Is(err, services.ErrReportTargetMissing):
		JSONError(w, http.StatusNotFound, err.Error())
	case errors.Is(err, services.ErrReportDuplicate):
		JSONError(w, http.StatusConflict, err.Error())
	case errors.Is(err, services.ErrReportLimit):
		JSONError(w, http.StatusTooManyRequests, err.Error())
	default:
		JSONError(w, http.StatusBadRequest, err.Error())
	}
}

// ListReports handles GET /api/admin/reports?status=open|reviewed|dismissed.
func (h *AdminHandler) ListReports(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	status := q.Get("status")
	if status != "" && status != "open" && status != "reviewed" && status != "dismissed" {
		JSONError(w, http.StatusBadRequest, "status must be open, reviewed or dismissed")
		return
	}
	page, _ := strconv.Atoi(q.Get("page"))
	limit, _ := strconv.Atoi(q.Get("limit"))
	items, total, counts := h.moderationService.ListReportsForAdmin(r.Context(), status, page, limit)
	if page < 1 {
		page = 1
	}
	if limit < 1 || limit > 100 {
		limit = 25
	}
	JSONSuccess(w, http.StatusOK, map[string]any{
		"items": items, "total": total, "page": page, "limit": limit, "counts": counts,
	})
}

// ResolveReport handles POST /api/admin/reports/{id}/resolve with
// {action, notes}. POST /api/admin/reports/{id}/dismiss with {notes} is the
// same as action "dismiss".
func (h *AdminHandler) ResolveReport(w http.ResponseWriter, r *http.Request, adminID uuid.UUID, id string, dismiss bool) {
	reportID, err := uuid.Parse(id)
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid report UUID")
		return
	}
	var req services.ResolveReportInput
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Send a JSON body with an action and notes")
		return
	}
	if dismiss {
		req.Action = services.ReportActionDismiss
	}
	result, err := h.moderationService.ResolveReport(r.Context(), adminID, reportID, req)
	switch {
	case err == nil:
		JSONSuccess(w, http.StatusOK, result)
	case errors.Is(err, services.ErrReportNotFound):
		JSONError(w, http.StatusNotFound, err.Error())
	case errors.Is(err, services.ErrSelfReview):
		JSONError(w, http.StatusForbidden, err.Error())
	case errors.Is(err, services.ErrReportClosed), errors.Is(err, services.ErrListingInEscrow), errors.Is(err, services.ErrListingSold):
		JSONError(w, http.StatusConflict, err.Error())
	default:
		JSONError(w, http.StatusBadRequest, err.Error())
	}
}
