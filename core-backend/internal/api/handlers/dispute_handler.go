package handlers

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"

	"core-backend/internal/db"
	"core-backend/internal/services"
)

type DisputeHandler struct {
	disputeService *services.DisputeService
	media          *MediaHandler
}

func NewDisputeHandler(disputeService *services.DisputeService) *DisputeHandler {
	return &DisputeHandler{
		disputeService: disputeService,
	}
}

func (h *DisputeHandler) OpenDispute(w http.ResponseWriter, r *http.Request, buyerID uuid.UUID) {
	var req struct {
		OrderID      uuid.UUID `json:"orderId"`
		IssueType    string    `json:"issueType"`
		Notes        string    `json:"notes,omitempty"`
		Reason       string    `json:"reason,omitempty"`
		ClaimSummary string    `json:"claimSummary,omitempty"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}

	input := services.OpenDisputeInput{
		OrderID:   req.OrderID,
		IssueType: req.IssueType,
		Notes:     req.Notes,
	}
	if input.IssueType == "" {
		input.IssueType = req.Reason
	}
	if input.Notes == "" {
		input.Notes = req.ClaimSummary
	}

	dispute, err := h.disputeService.OpenDispute(r.Context(), buyerID, input)
	if err != nil {
		JSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	JSONSuccess(w, http.StatusCreated, forParty(dispute))
}

// disputeIDFromPath reads the dispute ID from /api/disputes/{id}/...
func disputeIDFromPath(w http.ResponseWriter, r *http.Request) (uuid.UUID, bool) {
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	if len(parts) < 3 {
		JSONError(w, http.StatusBadRequest, "Dispute ID is required")
		return uuid.Nil, false
	}
	disputeID, err := uuid.Parse(parts[2])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid dispute UUID")
		return uuid.Nil, false
	}
	return disputeID, true
}

// writeDisputeError maps a dispute service error to a status code.
func writeDisputeError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, services.ErrDisputeNotFound):
		JSONError(w, http.StatusNotFound, err.Error())
	case errors.Is(err, services.ErrNotDisputeParty), errors.Is(err, services.ErrDisputeForbidden), errors.Is(err, services.ErrSelfReview),
		errors.Is(err, services.ErrNeedsSenior), errors.Is(err, services.ErrAppealOwnRuling), errors.Is(err, services.ErrCaseNeedsSenior):
		JSONError(w, http.StatusForbidden, err.Error())
	case errors.Is(err, services.ErrAppealNotFound), errors.Is(err, services.ErrNoReturnAddressHere):
		JSONError(w, http.StatusNotFound, err.Error())
	case errors.Is(err, services.ErrOfferNotAllowed), errors.Is(err, services.ErrNoPendingOffer),
		errors.Is(err, services.ErrAppealClosed), errors.Is(err, services.ErrAppealExists), errors.Is(err, services.ErrAppealDecided),
		errors.Is(err, services.ErrRulingAwaitingApproval), errors.Is(err, services.ErrNoProposedRuling), errors.Is(err, services.ErrAlreadyEscalated),
		errors.Is(err, services.ErrEvidenceRequestClosed), errors.Is(err, services.ErrEvidenceRequestOpen),
		errors.Is(err, services.ErrReturnAddressClosed), errors.Is(err, services.ErrReturnAddressNotYet),
		errors.Is(err, services.ErrReturnAddressExtended), errors.Is(err, services.ErrNoReturnAddressWait),
		errors.Is(err, services.ErrCaseTaken), errors.Is(err, services.ErrCaseNotOpen), errors.Is(err, services.ErrCaseChanged):
		JSONError(w, http.StatusConflict, err.Error())
	default:
		JSONError(w, http.StatusBadRequest, err.Error())
	}
}

// forParty is a dispute as the buyer or seller may see it: without the
// staff-only side.
func forParty(d *db.Dispute) *db.Dispute {
	if d == nil {
		return nil
	}
	out := *d
	out.Staff = nil
	// The courier cost choice is staff and seller business, shown to the
	// seller as a notice, never as the mediator's free text.
	out.RulingCourierWaived, out.RulingCourierCharge, out.RulingCourierWaiveReason = false, false, ""
	// What a mediator asked for is shown to the side asked, through the
	// device check, not here.
	out.EvidenceRequests = nil
	return &out
}

// canView answers 404 for a dispute the user may not see, so its existence
// isn't revealed.
func (h *DisputeHandler) canView(w http.ResponseWriter, disputeID, userID uuid.UUID, role db.UserRole) bool {
	if !h.disputeService.CanViewDispute(disputeID, userID, role) {
		JSONError(w, http.StatusNotFound, "dispute not found")
		return false
	}
	return true
}

func (h *DisputeHandler) GetDispute(w http.ResponseWriter, r *http.Request, userID uuid.UUID, role db.UserRole) {
	disputeID, ok := disputeIDFromPath(w, r)
	if !ok || !h.canView(w, disputeID, userID, role) {
		return
	}

	dispute, err := h.disputeService.GetDisputeByID(r.Context(), disputeID)
	if err != nil {
		JSONError(w, http.StatusNotFound, err.Error())
		return
	}

	JSONSuccess(w, http.StatusOK, forParty(dispute))
}

func (h *DisputeHandler) GetTimeline(w http.ResponseWriter, r *http.Request, userID uuid.UUID, role db.UserRole) {
	disputeID, ok := disputeIDFromPath(w, r)
	if !ok || !h.canView(w, disputeID, userID, role) {
		return
	}

	timeline, err := h.disputeService.GetTimeline(r.Context(), disputeID)
	if err != nil {
		JSONError(w, http.StatusNotFound, err.Error())
		return
	}

	JSONSuccess(w, http.StatusOK, timeline)
}

func (h *DisputeHandler) SubmitEvidence(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	disputeID, err := uuid.Parse(parts[2])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid dispute UUID")
		return
	}

	var req services.SubmitEvidenceInput
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}

	evidence, err := h.disputeService.SubmitEvidence(r.Context(), disputeID, userID, req)
	if err != nil {
		writeDisputeError(w, err)
		return
	}

	JSONSuccess(w, http.StatusCreated, evidence)
}

func (h *DisputeHandler) FinalizeEvidence(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	disputeID, err := uuid.Parse(parts[2])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid dispute UUID")
		return
	}

	dispute, err := h.disputeService.FinalizeEvidenceSubmission(r.Context(), disputeID, userID)
	if err != nil {
		writeDisputeError(w, err)
		return
	}

	JSONSuccess(w, http.StatusOK, forParty(dispute))
}

func (h *DisputeHandler) Respond(w http.ResponseWriter, r *http.Request, sellerID uuid.UUID) {
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	disputeID, err := uuid.Parse(parts[2])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid dispute UUID")
		return
	}

	var req services.SellerResponseInput
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}

	dispute, err := h.disputeService.RespondToDispute(r.Context(), disputeID, sellerID, req)
	if err != nil {
		writeDisputeError(w, err)
		return
	}

	JSONSuccess(w, http.StatusOK, forParty(dispute))
}

// GetReturnLabel returns the return's deadline and stage (and a label, if
// one was ever issued) to the buyer or seller.
func (h *DisputeHandler) GetReturnLabel(w http.ResponseWriter, r *http.Request, userID uuid.UUID, role db.UserRole) {
	disputeID, ok := disputeIDFromPath(w, r)
	if !ok || !h.canView(w, disputeID, userID, role) {
		return
	}

	dispute, err := h.disputeService.GetDisputeByID(r.Context(), disputeID)
	if err != nil {
		JSONError(w, http.StatusNotFound, err.Error())
		return
	}

	if dispute.ReturnDeadline == nil && dispute.ReturnAddressDueAt == nil {
		JSONError(w, http.StatusNotFound, "No return has been agreed on this dispute")
		return
	}

	out := map[string]string{
		"returnLabelUrl": dispute.ReturnLabelURL,
		"returnStage":    string(dispute.ReturnStage),
	}
	// While the seller hasn't given the return address, the buyer's clock
	// hasn't started: there is no deadline yet, only when the address is due.
	if dispute.ReturnDeadline != nil {
		out["deadline"] = dispute.ReturnDeadline.UTC().Format(time.RFC3339)
	}
	if dispute.ReturnAddressDueAt != nil {
		out["returnAddressDueAt"] = dispute.ReturnAddressDueAt.UTC().Format(time.RFC3339)
	}
	JSONSuccess(w, http.StatusOK, out)
}

// maxReturnAddressBytes caps the return address request body.
const maxReturnAddressBytes = 4 << 10

// ReturnAddress is GET and PUT /api/disputes/{id}/return-address: where the
// buyer sends the item back. GET: the buyer once the return has started, the
// seller, and staff who may see the case (services.ReturnAddressFor). PUT:
// the seller gives or corrects it while the item hasn't been sent. The
// address is personal data: never logged, never cached.
func (h *DisputeHandler) ReturnAddress(w http.ResponseWriter, r *http.Request, userID uuid.UUID, role db.UserRole) {
	disputeID, ok := disputeIDFromPath(w, r)
	if !ok {
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	switch r.Method {
	case http.MethodGet:
		view, err := h.disputeService.ReturnAddressFor(r.Context(), disputeID, userID, role, time.Now())
		if errors.Is(err, services.ErrDisputeNotFound) {
			JSONError(w, http.StatusNotFound, "dispute not found")
			return
		}
		if err != nil {
			writeDisputeError(w, err)
			return
		}
		JSONSuccess(w, http.StatusOK, view)
	case http.MethodPut:
		var req services.ReturnAddress
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxReturnAddressBytes)).Decode(&req); err != nil {
			JSONError(w, http.StatusBadRequest, "Enter the return address: name, phone number, street, city or area, and state")
			return
		}
		view, err := h.disputeService.SetReturnAddress(r.Context(), disputeID, userID, req)
		if err != nil {
			writeDisputeError(w, err)
			return
		}
		JSONSuccess(w, http.StatusOK, view)
	default:
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
	}
}

// MarkReturnShipped is the buyer sending the item back: courier, tracking
// and at least one photo of it packed.
func (h *DisputeHandler) MarkReturnShipped(w http.ResponseWriter, r *http.Request, buyerID uuid.UUID) {
	disputeID, ok := disputeIDFromPath(w, r)
	if !ok {
		return
	}

	var req services.ReturnShipmentInput
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxShipRequestBytes)).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "trackingNumber is required")
		return
	}
	tracking, msg := cleanShippingField(req.TrackingNumber, "trackingNumber", maxTrackingNumberLength)
	if msg != "" {
		JSONError(w, http.StatusBadRequest, msg)
		return
	}
	for _, c := range tracking {
		if !isTrackingRune(c) {
			JSONError(w, http.StatusBadRequest, "trackingNumber may only contain letters, digits, spaces and - _ / .")
			return
		}
	}
	carrier, msg := cleanShippingField(req.Carrier, "carrier", maxCarrierLength)
	if msg != "" {
		JSONError(w, http.StatusBadRequest, msg)
		return
	}
	req.Carrier, req.TrackingNumber = carrier, tracking

	dispute, err := h.disputeService.MarkReturnShipped(r.Context(), disputeID, buyerID, req)
	if err != nil {
		writeDisputeError(w, err)
		return
	}

	JSONSuccess(w, http.StatusOK, forParty(dispute))
}

// ConfirmReturn is the seller checking the returned item against the IMEI
// recorded at listing. A match in good condition refunds the buyer; anything
// else opens a sub-case for a mediator.
func (h *DisputeHandler) ConfirmReturn(w http.ResponseWriter, r *http.Request, sellerID uuid.UUID) {
	disputeID, ok := disputeIDFromPath(w, r)
	if !ok {
		return
	}

	var req services.ReturnCheckInput
	if r.Body != nil {
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxShipRequestBytes)).Decode(&req); err != nil && !errors.Is(err, io.EOF) {
			JSONError(w, http.StatusBadRequest, "Invalid request payload")
			return
		}
	}
	if utf8.RuneCountInString(req.Notes) > maxReturnNotesLength {
		JSONError(w, http.StatusBadRequest, "notes is too long")
		return
	}

	dispute, err := h.disputeService.CheckReturn(r.Context(), disputeID, sellerID, req)
	if err != nil {
		writeDisputeError(w, err)
		return
	}

	JSONSuccess(w, http.StatusOK, forParty(dispute))
}

// maxReturnNotesLength bounds the seller's note on a returned item.
const maxReturnNotesLength = 1000

func (h *DisputeHandler) SubmitAppeal(w http.ResponseWriter, r *http.Request, appellantID uuid.UUID) {
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	disputeID, err := uuid.Parse(parts[2])
	if err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid dispute UUID")
		return
	}

	var req services.AppealInput
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		JSONError(w, http.StatusBadRequest, "Invalid request payload")
		return
	}

	appeal, err := h.disputeService.SubmitAppeal(r.Context(), disputeID, appellantID, req)
	if err != nil {
		writeDisputeError(w, err)
		return
	}

	JSONSuccess(w, http.StatusCreated, appeal)
}

// Offer is POST /api/disputes/{id}/offer: the seller offers part of the
// item price back so the buyer can keep the device (D5).
func (h *DisputeHandler) Offer(w http.ResponseWriter, r *http.Request, sellerID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	disputeID, ok := disputeIDFromPath(w, r)
	if !ok {
		return
	}
	var in services.OfferInput
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		JSONError(w, http.StatusBadRequest, "Send the amount you're offering")
		return
	}
	dispute, err := h.disputeService.OfferPartialRefund(r.Context(), disputeID, sellerID, in)
	if err != nil {
		writeDisputeError(w, err)
		return
	}
	JSONSuccess(w, http.StatusOK, forParty(dispute))
}

// AnswerOffer is POST /api/disputes/{id}/offer-answer with {accept}: the
// buyer keeps the device for the offered amount back, or sends it back for
// a full refund.
func (h *DisputeHandler) AnswerOffer(w http.ResponseWriter, r *http.Request, buyerID uuid.UUID) {
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	disputeID, ok := disputeIDFromPath(w, r)
	if !ok {
		return
	}
	var in services.AnswerOfferInput
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		JSONError(w, http.StatusBadRequest, "Send accept true or false")
		return
	}
	dispute, err := h.disputeService.AnswerOffer(r.Context(), disputeID, buyerID, in)
	if err != nil {
		writeDisputeError(w, err)
		return
	}
	JSONSuccess(w, http.StatusOK, forParty(dispute))
}
