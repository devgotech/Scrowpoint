package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"

	"github.com/google/uuid"

	"core-backend/internal/services"
)

// ListUsers handles GET /api/admin/users?q=&status=&role=&page=&limit=:
// customer accounts, newest first.
func (h *AdminHandler) ListUsers(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	page, _ := strconv.Atoi(q.Get("page"))
	limit, _ := strconv.Atoi(q.Get("limit"))
	status := q.Get("status")
	if status != "" && status != "active" && status != "suspended" {
		JSONError(w, http.StatusBadRequest, "status must be active or suspended")
		return
	}
	role := q.Get("role")
	if role != "" && role != "buyer" && role != "seller" {
		JSONError(w, http.StatusBadRequest, "role must be buyer or seller")
		return
	}
	filter := services.AdminUserFilter{Search: q.Get("q"), Status: status, Role: role, Page: page, Limit: limit}
	users, total := h.moderationService.ListUsers(r.Context(), filter)
	if page < 1 {
		page = 1
	}
	if limit < 1 || limit > 100 {
		limit = 25
	}
	JSONSuccess(w, http.StatusOK, PaginatedData{Items: users, Total: total, Page: page, Limit: limit})
}

// GetUser handles GET /api/admin/users/{id}.
func (h *AdminHandler) GetUser(w http.ResponseWriter, r *http.Request, id string) {
	userID, err := uuid.Parse(id)
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid user UUID")
		return
	}
	detail, err := h.moderationService.GetUserForAdmin(r.Context(), userID)
	if err != nil {
		writeAccountError(w, err)
		return
	}
	JSONSuccess(w, http.StatusOK, detail)
}

// SuspendUser handles POST /api/admin/users/{id}/suspend with {"reason"}.
func (h *AdminHandler) SuspendUser(w http.ResponseWriter, r *http.Request, adminID uuid.UUID, id string) {
	h.setSuspended(w, r, adminID, id, true)
}

// ReinstateUser handles POST /api/admin/users/{id}/reinstate with {"reason"}.
func (h *AdminHandler) ReinstateUser(w http.ResponseWriter, r *http.Request, adminID uuid.UUID, id string) {
	h.setSuspended(w, r, adminID, id, false)
}

func (h *AdminHandler) setSuspended(w http.ResponseWriter, r *http.Request, adminID uuid.UUID, id string, suspend bool) {
	userID, err := uuid.Parse(id)
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid user UUID")
		return
	}
	var req struct {
		Reason string `json:"reason"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Send a JSON body with a reason")
		return
	}
	var detail *services.AdminUserDetail
	if suspend {
		detail, err = h.moderationService.SuspendUserForAdmin(r.Context(), userID, adminID, req.Reason)
	} else {
		detail, err = h.moderationService.ReinstateUser(r.Context(), userID, adminID, req.Reason)
	}
	if err != nil {
		writeAccountError(w, err)
		return
	}
	JSONSuccess(w, http.StatusOK, detail)
}

func writeAccountError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, services.ErrAccountNotFound):
		JSONError(w, http.StatusNotFound, err.Error())
	case errors.Is(err, services.ErrAccountAlready), errors.Is(err, services.ErrAccountNotSuspended):
		JSONError(w, http.StatusConflict, err.Error())
	default:
		JSONError(w, http.StatusBadRequest, err.Error())
	}
}
