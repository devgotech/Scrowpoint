package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/google/uuid"

	"core-backend/internal/services"
)

// StaffHandler lets admins manage staff accounts (admins, mediators and support
// agents). All routes are
// admin-only (enforced by the router).
type StaffHandler struct {
	authService    *services.AuthService
	disputeService *services.DisputeService
}

func NewStaffHandler(authService *services.AuthService, disputeService *services.DisputeService) *StaffHandler {
	return &StaffHandler{authService: authService, disputeService: disputeService}
}

// ListStaff handles GET /api/admin/staff.
func (h *StaffHandler) ListStaff(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	staff, pending := h.authService.ListStaff(r.Context())
	JSONSuccess(w, http.StatusOK, map[string]interface{}{
		"staff":              staff,
		"pendingInvitations": pending,
	})
}

// ListAssignable handles GET /api/admin/mediators: everyone a case can be
// assigned to, for admins and senior mediators.
func (h *StaffHandler) ListAssignable(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	JSONSuccess(w, http.StatusOK, map[string]interface{}{"staff": h.authService.AssignableStaff(r.Context())})
}

// SetRulingLimit handles POST /api/admin/staff/{id}/ruling-limit
// {"rulingLimit": 500000}: a mediator's ruling limit (0: the default).
func (h *StaffHandler) SetRulingLimit(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) != 5 {
		JSONError(w, http.StatusBadRequest, "Staff member ID is required")
		return
	}
	targetID, err := uuid.Parse(parts[3])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid staff member UUID")
		return
	}
	var req struct {
		RulingLimit float64 `json:"rulingLimit"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	member, err := h.authService.SetRulingLimit(r.Context(), targetID, req.RulingLimit)
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	JSONSuccess(w, http.StatusOK, map[string]interface{}{"staff": member})
}

// SetRole handles POST /api/admin/staff/{id}/role {"role": "mediator" |
// "senior_mediator" | "support"} (admins only). Undecided cases the new role
// can't hold go back to the queue: all of them for support, the ones that
// need a senior for a mediator. Answers the member as now, the old and new
// role, and how many cases went back.
func (h *StaffHandler) SetRole(w http.ResponseWriter, r *http.Request, actorID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) != 5 {
		JSONError(w, http.StatusBadRequest, "Staff member ID is required")
		return
	}
	targetID, err := uuid.Parse(parts[3])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid staff member UUID")
		return
	}
	var req struct {
		Role string `json:"role"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	role, err := services.ChangeableStaffRole(req.Role)
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	member, oldRole, err := h.authService.SetStaffRole(r.Context(), actorID, targetID, role)
	switch {
	case errors.Is(err, services.ErrOwnRole), errors.Is(err, services.ErrAdminRoleFixed):
		JSONError(w, http.StatusForbidden, err.Error())
		return
	case errors.Is(err, services.ErrStaffNotFound):
		JSONError(w, http.StatusNotFound, err.Error())
		return
	case err != nil:
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	returned := 0
	if h.disputeService != nil {
		returned = h.disputeService.ReturnCasesAfterRoleChange(r.Context(), targetID, role)
	}
	JSONSuccess(w, http.StatusOK, map[string]interface{}{
		"staff":         member,
		"oldRole":       oldRole,
		"newRole":       role,
		"casesReturned": returned,
	})
}

// SetActive handles POST /api/admin/staff/{id}/deactivate and /reactivate.
func (h *StaffHandler) SetActive(w http.ResponseWriter, r *http.Request, actorID uuid.UUID, active bool) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) != 5 {
		JSONError(w, http.StatusBadRequest, "Staff member ID is required")
		return
	}
	targetID, err := uuid.Parse(parts[3])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid staff member UUID")
		return
	}
	member, err := h.authService.SetStaffActive(r.Context(), actorID, targetID, active)
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	unassigned := 0
	if !active && h.disputeService != nil {
		unassigned = h.disputeService.UnassignOpenCases(r.Context(), targetID)
	}
	JSONSuccess(w, http.StatusOK, map[string]interface{}{
		"staff":           member,
		"casesUnassigned": unassigned,
	})
}

// RevokeInvitation handles POST /api/admin/staff/invitations/revoke {"email": "..."}.
func (h *StaffHandler) RevokeInvitation(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	var req struct {
		Email string `json:"email"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || strings.TrimSpace(req.Email) == "" {
		JSONError(w, http.StatusBadRequest, "An email address is required")
		return
	}
	if !h.authService.RevokeMediatorInvitation(r.Context(), req.Email) {
		JSONError(w, http.StatusNotFound, "No pending invitation for that email")
		return
	}
	JSONSuccess(w, http.StatusOK, map[string]interface{}{"revoked": true})
}
