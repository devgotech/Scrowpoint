package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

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

	dispute, previous, err := h.disputeService.AssignDisputeFrom(r.Context(), disputeID, assigneeID)
	if err != nil {
		writeDisputeError(w, err)
		return
	}

	JSONSuccess(w, http.StatusOK, assignedCase{Dispute: dispute, PreviousAssigneeID: previous})
}

// assignedCase is the answer to assigning or taking a case: the case, and
// who held it before (absent if nobody), which the audit log records.
type assignedCase struct {
	*db.Dispute
	PreviousAssigneeID *uuid.UUID `json:"previousAssigneeId,omitempty"`
}

// ClaimDispute handles POST /api/admin/disputes/{id}/claim: the caller takes
// an unassigned, undecided case themselves. 409 if someone else holds it or
// it's decided; 403 if it needs a senior and they're an ordinary mediator,
// it's about their own trade, or it's the appeal of their own ruling.
func (h *AdminHandler) ClaimDispute(w http.ResponseWriter, r *http.Request, actorID uuid.UUID, role db.UserRole) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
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
	dispute, err := h.disputeService.ClaimDispute(r.Context(), disputeID, actorID, role)
	if err != nil {
		writeDisputeError(w, err)
		return
	}
	JSONSuccess(w, http.StatusOK, assignedCase{Dispute: dispute})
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
		entry := map[string]interface{}{
			"id":           item.ID,
			"disputeId":    item.DisputeID,
			"submittedBy":  item.SubmittedBy,
			"party":        h.disputeService.EvidenceParty(dispute.OrderID, item.SubmittedBy),
			"evidenceType": item.EvidenceType,
			"mediaUrl":     item.MediaURL,
			"description":  item.Description,
			"createdAt":    item.CreatedAt,
		}
		// One file that can't be opened (a bad key, storage down) is marked
		// unavailable; the rest of the case still loads.
		downloadURL, err := h.mediaHandler.PrivateEvidenceDownloadURL(r, item.MediaURL)
		if err != nil {
			entry["unavailable"] = true
			entry["unavailableReason"] = evidenceUnavailableReason(err)
			evidence = append(evidence, entry)
			continue
		}
		entry["downloadUrl"] = downloadURL
		// A video's poster and smaller copy, once the media service has
		// made them. The original stays available as downloadUrl.
		if item.PosterKey != "" && item.PlaybackKey != "" {
			poster, posterErr := h.mediaHandler.PrivateEvidenceDownloadURL(r, item.PosterKey)
			playback, playbackErr := h.mediaHandler.PrivateEvidenceDownloadURL(r, item.PlaybackKey)
			if posterErr == nil && playbackErr == nil {
				entry["posterUrl"] = poster
				entry["playbackUrl"] = playback
			}
		}
		if item.DurationSec > 0 {
			entry["durationSec"] = item.DurationSec
		}
		evidence = append(evidence, entry)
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
	if c, err := h.disputeService.Case(r.Context(), disputeID, actorID, role); err == nil {
		c.Chat = withChatPhotoLinks(h.mediaHandler, r, c.Chat)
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

	var req services.AppealDecisionInput
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}

	appeal, err := h.disputeService.DecideAppeal(r.Context(), appealID, adminID, role, req)
	if err != nil {
		writeDisputeError(w, err)
		return
	}

	JSONSuccess(w, http.StatusOK, appeal)
}

func (h *AdminHandler) GetSummary(w http.ResponseWriter, r *http.Request) {
	summary, err := h.moderationService.GetAdminSummary(r.Context())
	if err != nil {
		JSONError(w, http.StatusInternalServerError, err.Error())
		return
	}

	JSONSuccess(w, http.StatusOK, summary)
}

// GetMetrics handles GET /api/admin/metrics?range=today|30d|90d: the numbers
// behind the staff overview (sales, orders, new people, queues), in
// Africa/Lagos days.
func (h *AdminHandler) GetMetrics(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	metrics, err := h.moderationService.GetAdminMetrics(r.Context(), r.URL.Query().Get("range"), time.Now())
	if err != nil {
		if errors.Is(err, services.ErrBadMetricsRange) {
			JSONError(w, http.StatusBadRequest, err.Error())
			return
		}
		JSONError(w, http.StatusInternalServerError, err.Error())
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	JSONSuccess(w, http.StatusOK, metrics)
}

// Escalate handles POST /api/admin/disputes/{id}/escalate: a mediator hands
// the case to a senior mediator ({"reason": "complex|fraud|legal|other",
// "note": "..."}).
func (h *AdminHandler) Escalate(w http.ResponseWriter, r *http.Request, staffID uuid.UUID, role db.UserRole) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	disputeID, err := uuid.Parse(parts[3])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid dispute UUID")
		return
	}
	var req services.EscalateInput
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	dispute, err := h.disputeService.Escalate(r.Context(), disputeID, staffID, role, req)
	if err != nil {
		writeDisputeError(w, err)
		return
	}
	JSONSuccess(w, http.StatusOK, dispute)
}

// ExtendReturnAddress handles POST /api/admin/disputes/{id}/extend-return-address:
// staff give the seller more time to give the return address, once, with a
// reason ({"hours": 48, "reason": "..."}).
func (h *AdminHandler) ExtendReturnAddress(w http.ResponseWriter, r *http.Request, staffID uuid.UUID, role db.UserRole) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	disputeID, err := uuid.Parse(parts[3])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid dispute UUID")
		return
	}
	var req services.ExtendReturnAddressInput
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<10)).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	dispute, err := h.disputeService.ExtendReturnAddressDeadline(r.Context(), disputeID, staffID, role, req)
	if err != nil {
		writeDisputeError(w, err)
		return
	}
	JSONSuccess(w, http.StatusOK, dispute)
}

// ReviewRuling handles POST /api/admin/disputes/{id}/review-ruling: a senior
// mediator approves a mediator's proposed ruling or sends it back
// ({"approve": true|false, "note": "..."}).
func (h *AdminHandler) ReviewRuling(w http.ResponseWriter, r *http.Request, staffID uuid.UUID, role db.UserRole) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	disputeID, err := uuid.Parse(parts[3])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid dispute UUID")
		return
	}
	var req services.RulingReviewInput
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	dispute, err := h.disputeService.ReviewRuling(r.Context(), disputeID, staffID, role, req)
	if err != nil {
		writeDisputeError(w, err)
		return
	}
	JSONSuccess(w, http.StatusOK, dispute)
}

// SuggestOffer handles POST /api/admin/disputes/{id}/suggest-offer
// {refundAmount, note}: a mediator suggests an amount both sides can accept.
func (h *AdminHandler) SuggestOffer(w http.ResponseWriter, r *http.Request, adminID uuid.UUID, role db.UserRole) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	disputeID, err := uuid.Parse(parts[3])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid dispute UUID")
		return
	}
	var req services.OfferInput
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	dispute, err := h.disputeService.SuggestPartialRefund(r.Context(), disputeID, adminID, role, req)
	if err != nil {
		writeDisputeError(w, err)
		return
	}
	JSONSuccess(w, http.StatusOK, dispute)
}

// AskForMore handles POST /api/admin/disputes/{id}/ask-for-more: a mediator
// asks the buyer or seller for a named item ({"party": "buyer"|"seller",
// "request": "..."}), due in 24 hours.
func (h *AdminHandler) AskForMore(w http.ResponseWriter, r *http.Request, staffID uuid.UUID, role db.UserRole) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	disputeID, err := uuid.Parse(parts[3])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid dispute UUID")
		return
	}
	var req services.EvidenceRequestInput
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}
	created, err := h.disputeService.RequestEvidence(r.Context(), disputeID, staffID, role, req)
	if err != nil {
		writeDisputeError(w, err)
		return
	}
	JSONSuccess(w, http.StatusCreated, created)
}

// evidenceUnavailableReason says, in plain words, why a piece of evidence
// can't be opened.
func evidenceUnavailableReason(err error) string {
	if errors.Is(err, errInvalidEvidenceKey) {
		return "This file isn't in Scrowpoint's storage, so it can't be opened."
	}
	return "This file couldn't be opened right now. Try again shortly."
}
