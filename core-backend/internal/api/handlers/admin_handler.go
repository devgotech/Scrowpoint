package handlers

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

type AdminHandler struct {
	disputeService    *services.DisputeService
	moderationService *services.ModerationService
	mediaHandler      *MediaHandler
}

func NewAdminHandler(
	disputeService *services.DisputeService,
	moderationService *services.ModerationService,
	mediaHandler *MediaHandler,
) *AdminHandler {
	return &AdminHandler{
		disputeService:    disputeService,
		moderationService: moderationService,
		mediaHandler:      mediaHandler,
	}
}

// ListDisputes returns the arbitration queue: all cases for admins, assigned
// cases only for mediators.
func (h *AdminHandler) ListDisputes(w http.ResponseWriter, r *http.Request, actorID uuid.UUID, role db.UserRole) {
	q := r.URL.Query()
	status := q.Get("status")
	page, _ := strconv.Atoi(q.Get("page"))
	limit, _ := strconv.Atoi(q.Get("limit"))

	disputes, total, err := h.disputeService.ListDisputesForStaff(r.Context(), actorID, role, status, page, limit)
	if err != nil {
		JSONError(w, http.StatusInternalServerError, err.Error())
		return
	}

	if page < 1 {
		page = 1
	}
	if limit < 1 {
		limit = 20
	}

	// Each case with what its queue row shows: the gadget, the two sides,
	// the money held, and the current stage with its deadline.
	type queueItem struct {
		db.Dispute
		Summary services.DisputeQueueSummary `json:"summary"`
	}
	items := make([]queueItem, 0, len(disputes))
	for i := range disputes {
		items = append(items, queueItem{Dispute: disputes[i], Summary: h.disputeService.QueueSummary(r.Context(), &disputes[i])})
	}

	JSONSuccess(w, http.StatusOK, PaginatedData{
		Items: items,
		Total: total,
		Page:  page,
		Limit: limit,
	})
}

func (h *AdminHandler) AssignDispute(w http.ResponseWriter, r *http.Request, adminID uuid.UUID) {
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	disputeID, err := uuid.Parse(parts[3])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid dispute UUID")
		return
	}

	// Body is optional: {"assigneeId": "<staff uuid>"}. Without it the
	// calling admin takes the case.
	assigneeID := adminID
	var req struct {
		AssigneeID string `json:"assigneeId"`
	}
	if r.Body != nil && r.ContentLength != 0 {
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			JSONError(w, http.StatusBadRequest, "Invalid request payload")
			return
		}
	}
	if strings.TrimSpace(req.AssigneeID) != "" {
		parsed, err := uuid.Parse(strings.TrimSpace(req.AssigneeID))
		if err != nil {
			JSONError(w, http.StatusBadRequest, "Invalid assignee UUID")
			return
		}
		assigneeID = parsed
	}

	dispute, err := h.disputeService.AssignDispute(r.Context(), disputeID, assigneeID)
	if err != nil {
		writeDisputeError(w, err)
		return
	}

	JSONSuccess(w, http.StatusOK, dispute)
}

func (h *AdminHandler) GetDisputeEvidence(w http.ResponseWriter, r *http.Request, actorID uuid.UUID, role db.UserRole) {
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) != 5 {
		JSONError(w, http.StatusBadRequest, "Dispute ID is required")
		return
	}
	disputeID, err := uuid.Parse(parts[3])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid dispute UUID")
		return
	}

	dispute, err := h.disputeService.GetDisputeByID(r.Context(), disputeID)
	if err != nil {
		JSONError(w, http.StatusNotFound, err.Error())
		return
	}
	if !h.disputeService.CanStaffAccessDispute(disputeID, actorID, role) {
		JSONError(w, http.StatusForbidden, services.ErrDisputeForbidden.Error())
		return
	}

	evidence := make([]map[string]interface{}, 0, len(dispute.Evidence))
	for _, item := range dispute.Evidence {
		downloadURL, err := h.mediaHandler.PrivateEvidenceDownloadURL(r, item.MediaURL)
		if err != nil {
			JSONError(w, http.StatusServiceUnavailable, "Private dispute evidence could not be accessed")
			return
		}
		evidence = append(evidence, map[string]interface{}{
			"id":           item.ID,
			"disputeId":    item.DisputeID,
			"submittedBy":  item.SubmittedBy,
			"party":        h.disputeService.EvidenceParty(dispute.OrderID, item.SubmittedBy),
			"evidenceType": item.EvidenceType,
			"mediaUrl":     item.MediaURL,
			"downloadUrl":  downloadURL,
			"description":  item.Description,
			"createdAt":    item.CreatedAt,
		})
	}

	response := map[string]interface{}{
		"disputeId":           dispute.ID,
		"orderId":             dispute.OrderID,
		"issueType":           dispute.IssueType,
		"evidence":            evidence,
		"sellerResponseNotes": dispute.SellerResponseNotes,
		"mediatorNotes":       dispute.MediatorNotes,
		"buyerNotes":          dispute.BuyerNotes,
	}
	// The case: the gadget, the money held, the two sides, deadlines, the
	// dispute timeline and the trade chat.
	if c, err := h.disputeService.Case(r.Context(), disputeID, actorID); err == nil {
		response["case"] = c
	}
	// The device check: IMEI/serial at listing, at packing and on the
	// returned device, with the photos taken at each step.
	if check, err := h.disputeService.DeviceCheck(r.Context(), dispute.OrderID, actorID, role); err == nil {
		response["deviceCheck"] = newDeviceCheckView(h.mediaHandler, r, check)
	}
	JSONSuccess(w, http.StatusOK, response)
}

func (h *AdminHandler) IssueVerdict(w http.ResponseWriter, r *http.Request, adminID uuid.UUID, role db.UserRole) {
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	disputeID, err := uuid.Parse(parts[3])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid dispute UUID")
		return
	}

	var req services.DisputeVerdictInput
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}

	dispute, err := h.disputeService.IssueMediationVerdict(r.Context(), disputeID, adminID, role, req)
	if err != nil {
		writeDisputeError(w, err)
		return
	}

	JSONSuccess(w, http.StatusOK, dispute)
}

func (h *AdminHandler) DecideAppeal(w http.ResponseWriter, r *http.Request, adminID uuid.UUID, role db.UserRole) {
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	appealID, err := uuid.Parse(parts[3])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid appeal UUID")
		return
	}

	var req struct {
		Uphold bool   `json:"uphold"`
		Notes  string `json:"notes"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}

	appeal, err := h.disputeService.DecideAppeal(r.Context(), appealID, adminID, role, req.Uphold, req.Notes)
	if err != nil {
		writeDisputeError(w, err)
		return
	}

	JSONSuccess(w, http.StatusOK, appeal)
}

func (h *AdminHandler) CreateReport(w http.ResponseWriter, r *http.Request, reportedBy uuid.UUID) {
	var req services.CreateReportInput
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}

	report, err := h.moderationService.CreateReport(r.Context(), reportedBy, req)
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	JSONSuccess(w, http.StatusCreated, report)
}

func (h *AdminHandler) ListReports(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	status := q.Get("status")
	page, _ := strconv.Atoi(q.Get("page"))
	limit, _ := strconv.Atoi(q.Get("limit"))

	reports, total, err := h.moderationService.ListReports(r.Context(), status, page, limit)
	if err != nil {
		JSONError(w, http.StatusInternalServerError, err.Error())
		return
	}

	if page < 1 {
		page = 1
	}
	if limit < 1 {
		limit = 20
	}

	JSONSuccess(w, http.StatusOK, PaginatedData{
		Items: reports,
		Total: total,
		Page:  page,
		Limit: limit,
	})
}

func (h *AdminHandler) DismissReport(w http.ResponseWriter, r *http.Request, adminID uuid.UUID) {
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	reportID, err := uuid.Parse(parts[3])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid report UUID")
		return
	}

	var req struct {
		Notes string `json:"notes"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)

	report, err := h.moderationService.DismissReport(r.Context(), reportID, adminID, req.Notes)
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	JSONSuccess(w, http.StatusOK, report)
}

func (h *AdminHandler) SuspendUser(w http.ResponseWriter, r *http.Request, adminID uuid.UUID) {
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	targetUserID, err := uuid.Parse(parts[3])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid user UUID")
		return
	}

	var req struct {
		Reason string `json:"reason"`
	}
	_ = json.NewDecoder(r.Body).Decode(&req)

	if err := h.moderationService.SuspendUser(r.Context(), targetUserID, adminID, req.Reason); err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	JSONSuccess(w, http.StatusOK, map[string]string{"message": "User suspended successfully"})
}

func (h *AdminHandler) GetSummary(w http.ResponseWriter, r *http.Request) {
	summary, err := h.moderationService.GetAdminSummary(r.Context())
	if err != nil {
		JSONError(w, http.StatusInternalServerError, err.Error())
		return
	}

	JSONSuccess(w, http.StatusOK, summary)
}
