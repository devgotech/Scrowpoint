package services

import (
	"context"
	"errors"
	"fmt"
	"math"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

type OpenDisputeInput struct {
	OrderID   uuid.UUID `json:"orderId"`
	IssueType string    `json:"issueType"`
	Notes     string    `json:"notes,omitempty"`
}

type SubmitEvidenceInput struct {
	EvidenceType db.EvidenceType `json:"evidenceType"`
	MediaURL     string          `json:"mediaUrl"`
	Description  string          `json:"description,omitempty"`
}

type SellerResponseInput struct {
	Decision string `json:"decision"`
	Notes    string `json:"notes"`
	// PhotoKeys are the seller's own photos for the mediator (uploaded with
	// purpose "shipping_proof"): the device before it went out, the box, a
	// delivery receipt. Optional.
	PhotoKeys []string `json:"photoKeys,omitempty"`
}

type SubCaseInput struct {
	IssueType   string `json:"issueType"`
	Description string `json:"description"`
}

type DisputeVerdictInput struct {
	Outcome db.MediationOutcome `json:"outcome"`
	Notes   string              `json:"notes"`
	// RefundFee also gives back the escrow fee (and payment fee) on a full
	// refund, e.g. when the seller never shipped. Off by default.
	RefundFee bool `json:"refundFee,omitempty"`
	// RefundAmount is how much of the item price goes back to the buyer on a
	// "split" (partial refund) ruling; the buyer keeps the device.
	RefundAmount float64 `json:"refundAmount,omitempty"`
}

type AppealInput struct {
	Reason string `json:"reason"`
}

type DisputeTimelineItem struct {
	Timestamp   time.Time `json:"timestamp"`
	Actor       string    `json:"actor"`
	Action      string    `json:"action"`
	Description string    `json:"description"`
}

type DisputeService struct {
	Mu            sync.RWMutex
	DisputesByID  map[uuid.UUID]*db.Dispute
	EvidenceByDsp map[uuid.UUID][]db.DisputeEvidence
	AppealsByDsp  map[uuid.UUID]*db.Appeal
	Timelines     map[uuid.UUID][]DisputeTimelineItem
	orderService  *OrderService
	escrowService *EscrowService
	authService   *AuthService
}

func NewDisputeService(
	orderService *OrderService,
	escrowService *EscrowService,
	authService *AuthService,
) *DisputeService {
	return &DisputeService{
		DisputesByID:  make(map[uuid.UUID]*db.Dispute),
		EvidenceByDsp: make(map[uuid.UUID][]db.DisputeEvidence),
		AppealsByDsp:  make(map[uuid.UUID]*db.Appeal),
		Timelines:     make(map[uuid.UUID][]DisputeTimelineItem),
		orderService:  orderService,
		escrowService: escrowService,
		authService:   authService,
	}
}

func (s *DisputeService) OpenDispute(ctx context.Context, buyerID uuid.UUID, in OpenDisputeInput) (*db.Dispute, error) {
	order, err := s.orderService.GetOrderByID(ctx, in.OrderID, buyerID)
	if err != nil {
		return nil, err
	}

	if order.BuyerID != buyerID {
		return nil, errors.New("forbidden: only the buyer can initiate a dispute on this order")
	}

	if order.EscrowState != db.EscrowStateInspectionPeriod && order.EscrowState != db.EscrowStateInTransit {
		return nil, fmt.Errorf("cannot open dispute on order with state: %s", order.EscrowState)
	}

	s.Mu.Lock()
	defer s.Mu.Unlock()

	now := time.Now()
	evidenceDeadline := now.Add(24 * time.Hour)

	dispute := &db.Dispute{
		ID:               uuid.New(),
		OrderID:          order.ID,
		IssueType:        in.IssueType,
		Status:           db.DisputeStatusEvidenceCollection,
		EvidenceDeadline: &evidenceDeadline,
		MediatorNotes:    in.Notes,
		BuyerNotes:       in.Notes,
		CreatedAt:        now,
		UpdatedAt:        now,
	}

	s.orderService.Mu.Lock()
	storedOrder, exists := s.orderService.OrdersByID[order.ID]
	if !exists || storedOrder.DeletedAt != nil {
		s.orderService.Mu.Unlock()
		return nil, errors.New("order not found")
	}
	if storedOrder.EscrowState != db.EscrowStateInspectionPeriod && storedOrder.EscrowState != db.EscrowStateInTransit {
		s.orderService.Mu.Unlock()
		return nil, fmt.Errorf("cannot open dispute on order with state: %s", storedOrder.EscrowState)
	}
	storedOrder.EscrowState = db.EscrowStateDisputed
	storedOrder.UpdatedAt = now
	s.orderService.Mu.Unlock()

	s.DisputesByID[dispute.ID] = dispute
	s.appendTimelineLocked(dispute.ID, "buyer", "DISPUTE_OPENED", fmt.Sprintf("Dispute opened for issue: %s. Escrow funds hard-frozen.", in.IssueType))

	return dispute, nil
}

// Who a user is on a dispute's order.
const (
	partyBuyer  = "buyer"
	partySeller = "seller"
)

// ErrNotDisputeParty is returned when someone who isn't the buyer or seller
// on the order (or not the one the step is for) acts on a dispute.
var ErrNotDisputeParty = errors.New("forbidden: only the buyer or seller on this order can do that")

// ErrDisputeNotFound is returned for an unknown dispute ID.
var ErrDisputeNotFound = errors.New("dispute not found")

// orderParty returns "buyer" or "seller" for userID on the order, or "".
// It takes the order and listing locks briefly, never the dispute lock.
func (s *DisputeService) orderParty(orderID, userID uuid.UUID) string {
	if s.orderService == nil || userID == uuid.Nil {
		return ""
	}
	s.orderService.Mu.RLock()
	order, ok := s.orderService.OrdersByID[orderID]
	var buyerID, listingID uuid.UUID
	if ok {
		buyerID, listingID = order.BuyerID, order.ListingID
	}
	s.orderService.Mu.RUnlock()
	if !ok {
		return ""
	}
	if buyerID == userID {
		return partyBuyer
	}
	if listing, found := s.orderService.listingService.lookup(listingID); found && listing.SellerID == userID {
		return partySeller
	}
	return ""
}

// disputeParty returns userID's part on the dispute's order ("" for none).
func (s *DisputeService) disputeParty(disputeID, userID uuid.UUID) (string, error) {
	s.Mu.RLock()
	dispute, exists := s.DisputesByID[disputeID]
	var orderID uuid.UUID
	if exists {
		orderID = dispute.OrderID
	}
	s.Mu.RUnlock()
	if !exists {
		return "", ErrDisputeNotFound
	}
	return s.orderParty(orderID, userID), nil
}

// requireParty checks userID is the wanted party ("" accepts either side).
func (s *DisputeService) requireParty(disputeID, userID uuid.UUID, want string) (string, error) {
	party, err := s.disputeParty(disputeID, userID)
	if err != nil {
		return "", err
	}
	if party == "" || (want != "" && party != want) {
		return "", ErrNotDisputeParty
	}
	return party, nil
}

// CanViewDispute reports whether userID may read the dispute: the buyer or
// seller on the order, an admin, or the mediator assigned to it.
func (s *DisputeService) CanViewDispute(disputeID, userID uuid.UUID, role db.UserRole) bool {
	if party, err := s.disputeParty(disputeID, userID); err != nil {
		return false
	} else if party != "" {
		return true
	}
	return s.CanStaffAccessDispute(disputeID, userID, role)
}

// isClosed reports whether a dispute is past the point where parties act.
func isClosed(d *db.Dispute) bool {
	return d.Status == db.DisputeStatusResolved || d.Status == db.DisputeStatusAppealed
}

func (s *DisputeService) SubmitEvidence(ctx context.Context, disputeID, userID uuid.UUID, in SubmitEvidenceInput) (*db.DisputeEvidence, error) {
	party, err := s.requireParty(disputeID, userID, "")
	if err != nil {
		return nil, err
	}

	s.Mu.Lock()
	defer s.Mu.Unlock()

	dispute, exists := s.DisputesByID[disputeID]
	if !exists {
		return nil, ErrDisputeNotFound
	}

	if dispute.Status != db.DisputeStatusOpen && dispute.Status != db.DisputeStatusEvidenceCollection {
		return nil, fmt.Errorf("cannot submit evidence when dispute is in %s status", dispute.Status)
	}

	if in.MediaURL == "" {
		return nil, errors.New("mediaUrl is required")
	}

	now := time.Now()
	evidence := db.DisputeEvidence{
		ID:           uuid.New(),
		DisputeID:    dispute.ID,
		SubmittedBy:  userID,
		EvidenceType: in.EvidenceType,
		MediaURL:     in.MediaURL,
		Description:  in.Description,
		CreatedAt:    now,
		UpdatedAt:    now,
	}

	s.EvidenceByDsp[dispute.ID] = append(s.EvidenceByDsp[dispute.ID], evidence)
	s.appendTimelineLocked(dispute.ID, party, "EVIDENCE_SUBMITTED", fmt.Sprintf("Uploaded %s evidence: %s", in.EvidenceType, in.Description))

	return &evidence, nil
}

// IssueNotReceived is the dispute issue type for an item that never arrived.
const IssueNotReceived = "not_received"

func (s *DisputeService) FinalizeEvidenceSubmission(ctx context.Context, disputeID, userID uuid.UUID) (*db.Dispute, error) {
	if _, err := s.requireParty(disputeID, userID, partyBuyer); err != nil {
		return nil, err
	}

	s.Mu.Lock()
	defer s.Mu.Unlock()

	dispute, exists := s.DisputesByID[disputeID]
	if !exists {
		return nil, ErrDisputeNotFound
	}
	if dispute.Status != db.DisputeStatusOpen && dispute.Status != db.DisputeStatusEvidenceCollection {
		return nil, errors.New("the evidence for this dispute has already been submitted")
	}

	// A buyer can't film a parcel that never came, so "not received" needs no
	// proof from them: the seller answers it with proof of delivery.
	evidenceList := s.EvidenceByDsp[dispute.ID]
	if len(evidenceList) == 0 && dispute.IssueType != IssueNotReceived {
		return nil, errors.New("minimum 1 photo or video proof required before submitting dispute")
	}

	now := time.Now()
	sellerDeadline := now.Add(SellerResponseWindow)

	dispute.Status = db.DisputeStatusSellerReview
	dispute.SellerResponseDeadline = &sellerDeadline
	dispute.UpdatedAt = now

	s.appendTimelineLocked(dispute.ID, "buyer", "EVIDENCE_FINALIZED", "Buyer finalized evidence. 24h timer started for seller response.")
	s.emitDisputeEventLocked(EventDisputeOpened, dispute, partySeller)
	return dispute, nil
}

// Seller decisions on a dispute.
const (
	DecisionAcceptFault = "accept_fault"
	DecisionContest     = "contest"
)

// ReturnWindow is how long the buyer has to send the item back once the
// seller accepts a return.
const ReturnWindow = 72 * time.Hour

func (s *DisputeService) RespondToDispute(ctx context.Context, disputeID, sellerID uuid.UUID, in SellerResponseInput) (*db.Dispute, error) {
	if in.Decision != DecisionAcceptFault && in.Decision != DecisionContest {
		return nil, errors.New("decision must be accept_fault or contest")
	}
	notes := strings.TrimSpace(in.Notes)
	if len([]rune(notes)) > MaxSellerResponseLength {
		return nil, fmt.Errorf("keep your response under %d characters", MaxSellerResponseLength)
	}
	// A mediator decides a contested claim, so they need the seller's side.
	if in.Decision == DecisionContest && len([]rune(notes)) < MinContestLength {
		return nil, errors.New("say why you disagree, so the mediator can weigh it")
	}
	photos, err := checkProofPhotos(in.PhotoKeys, sellerID, 0, "")
	if err != nil {
		return nil, err
	}
	if _, err := s.requireParty(disputeID, sellerID, partySeller); err != nil {
		return nil, err
	}

	s.Mu.Lock()
	defer s.Mu.Unlock()

	dispute, exists := s.DisputesByID[disputeID]
	if !exists {
		return nil, ErrDisputeNotFound
	}
	if dispute.Status != db.DisputeStatusSellerReview {
		return nil, errors.New("this dispute isn't waiting for your response")
	}
	if dispute.Offer != nil && dispute.Offer.Status == db.OfferPending {
		return nil, errors.New("you've made an offer; wait for the buyer to accept it or send the device back")
	}

	now := time.Now()
	dispute.SellerResponseNotes = notes
	dispute.UpdatedAt = now
	for _, key := range photos {
		s.EvidenceByDsp[dispute.ID] = append(s.EvidenceByDsp[dispute.ID], db.DisputeEvidence{
			ID:           uuid.New(),
			DisputeID:    dispute.ID,
			SubmittedBy:  sellerID,
			EvidenceType: db.EvidenceTypePhoto,
			MediaURL:     key,
			Description:  "Seller's photo with their response",
			CreatedAt:    now,
			UpdatedAt:    now,
		})
	}

	if in.Decision == DecisionAcceptFault {
		returnDeadline := now.Add(ReturnWindow)
		dispute.ReturnDeadline = &returnDeadline
		dispute.ReturnStage = db.ReturnStageAwaitingReturn
		dispute.Status = db.DisputeStatusAdminMediation
		s.appendTimelineLocked(dispute.ID, "seller", "ACCEPTED_FAULT", "Seller accepted a return. The buyer has 72 hours to send the item back.")
	} else {
		dispute.Status = db.DisputeStatusAdminMediation
		s.appendTimelineLocked(dispute.ID, "seller", "DENIED_FAULT", fmt.Sprintf("Seller contested claim: %s. Case routed to Admin mediation queue.", notes))
	}

	return dispute, nil
}

// ReturnShipmentInput is the buyer sending the item back.
type ReturnShipmentInput struct {
	Carrier        string   `json:"carrier"`
	TrackingNumber string   `json:"trackingNumber"`
	PhotoKeys      []string `json:"photoKeys"`
}

// MarkReturnShipped records the buyer sending the item back, with a photo of
// it packed. Only the buyer can, and only while a return is due.
func (s *DisputeService) MarkReturnShipped(ctx context.Context, disputeID, buyerID uuid.UUID, in ReturnShipmentInput) (*db.Dispute, error) {
	// The handler cleans and length-checks the courier and tracking number.
	carrier := strings.TrimSpace(in.Carrier)
	tracking := strings.TrimSpace(in.TrackingNumber)
	if tracking == "" {
		return nil, errors.New("trackingNumber is required")
	}
	photos, err := checkProofPhotos(in.PhotoKeys, buyerID, MinProofPhotos, "the item packed for return")
	if err != nil {
		return nil, err
	}
	if _, err := s.requireParty(disputeID, buyerID, partyBuyer); err != nil {
		return nil, err
	}

	s.Mu.Lock()
	defer s.Mu.Unlock()

	dispute, exists := s.DisputesByID[disputeID]
	if !exists {
		return nil, ErrDisputeNotFound
	}
	if isClosed(dispute) || dispute.ReturnStage != db.ReturnStageAwaitingReturn {
		return nil, errors.New("there's no return waiting to be sent on this dispute")
	}
	now := time.Now()
	if dispute.ReturnDeadline != nil && now.After(*dispute.ReturnDeadline) {
		return nil, errors.New("the return window has closed; a mediator will decide this case")
	}

	dispute.ReturnStage = db.ReturnStageShipped
	dispute.ReturnCarrier = carrier
	dispute.ReturnTrackingNumber = tracking
	dispute.ReturnShippedAt = &now
	dispute.ReturnPhotoKeys = photos
	dispute.UpdatedAt = now

	s.appendTimelineLocked(dispute.ID, "buyer", "RETURN_SHIPPED", fmt.Sprintf("Buyer sent the item back with %s. Tracking: %s", orDefault(carrier, "a courier"), tracking))
	return dispute, nil
}

// ReturnCheckInput is the seller checking the item that came back.
type ReturnCheckInput struct {
	// IMEI is the IMEI or serial on the returned device (*#06# or the label).
	IMEI string `json:"imei"`
	// ConditionOK is true when the device came back as it was sent.
	ConditionOK bool     `json:"conditionOk"`
	Notes       string   `json:"notes,omitempty"`
	PhotoKeys   []string `json:"photoKeys,omitempty"`
}

// CheckReturn records what the seller found in the returned parcel. If it
// is the same device (its IMEI or serial matches the listing) in the same
// condition, the buyer is refunded. Otherwise the seller must say what is
// wrong and add photos; a sub-case holds the refund for a mediator.
func (s *DisputeService) CheckReturn(ctx context.Context, disputeID, sellerID uuid.UUID, in ReturnCheckInput) (*db.Dispute, error) {
	found := normalizeIMEI(in.IMEI)
	if len(found) < 8 || len(found) > 20 {
		return nil, errors.New("enter the IMEI (dial *#06#) or serial number of the device that came back")
	}
	notes := strings.TrimSpace(in.Notes)
	if _, err := s.requireParty(disputeID, sellerID, partySeller); err != nil {
		return nil, err
	}

	s.Mu.RLock()
	existing, exists := s.DisputesByID[disputeID]
	var orderID uuid.UUID
	if exists {
		orderID = existing.OrderID
	}
	s.Mu.RUnlock()
	if !exists {
		return nil, ErrDisputeNotFound
	}
	listingIMEI := s.listingIMEI(orderID)
	matches := listingIMEI != "" && found == listingIMEI
	accepted := matches && in.ConditionOK

	var photos []string
	if !accepted {
		if notes == "" {
			return nil, errors.New("say what's wrong with the device that came back")
		}
		var err error
		photos, err = checkProofPhotos(in.PhotoKeys, sellerID, MinProofPhotos, "the device that came back")
		if err != nil {
			return nil, err
		}
	} else if len(in.PhotoKeys) > 0 {
		var err error
		if photos, err = checkProofPhotos(in.PhotoKeys, sellerID, 0, "the device that came back"); err != nil {
			return nil, err
		}
	}

	s.Mu.Lock()
	dispute := s.DisputesByID[disputeID]
	if isClosed(dispute) || dispute.ReturnStage != db.ReturnStageShipped {
		s.Mu.Unlock()
		return nil, errors.New("there's no returned item waiting for your check on this dispute")
	}

	now := time.Now()
	check := &db.ReturnCheck{
		CheckedAt:      now,
		IMEIFoundLast4: imeiLast4(found),
		IMEIMatches:    matches,
		ConditionOK:    in.ConditionOK,
		Notes:          notes,
		PhotoKeys:      photos,
	}
	dispute.ReturnCheck = check
	dispute.UpdatedAt = now

	if !accepted {
		reason := "Returned item is damaged or not as sent"
		if !matches {
			reason = fmt.Sprintf("Returned device doesn't match: IMEI/serial ending %s, listing ends %s", check.IMEIFoundLast4, imeiLast4(listingIMEI))
		}
		subCase := &db.Dispute{
			ID:              uuid.New(),
			OrderID:         dispute.OrderID,
			ParentDisputeID: &dispute.ID,
			IssueType:       "return_mismatch",
			Status:          db.DisputeStatusAdminMediation,
			MediatorNotes:   reason + ". Seller: " + notes,
			CreatedAt:       now,
			UpdatedAt:       now,
		}
		s.DisputesByID[subCase.ID] = subCase
		check.SubCaseID = &subCase.ID
		dispute.ReturnStage = db.ReturnStageRejected
		dispute.Status = db.DisputeStatusAdminMediation
		s.appendTimelineLocked(dispute.ID, "seller", "RETURN_REJECTED", reason+". Refund held for a mediator.")
		s.appendTimelineLocked(subCase.ID, "system", "SUB_CASE_INITIALIZED", fmt.Sprintf("Linked to parent dispute %s", dispute.ID))
		s.Mu.Unlock()
		return dispute, nil
	}

	prevStatus := dispute.Status
	dispute.ReturnStage = db.ReturnStageAccepted
	dispute.Status = db.DisputeStatusResolved
	outcome := db.MediationOutcomeRefundBuyer
	dispute.MediationOutcome = &outcome
	s.appendTimelineLocked(dispute.ID, "seller", "RETURN_ACCEPTED", "Seller checked the returned device: same IMEI/serial, same condition. Refunding the buyer.")
	s.Mu.Unlock()

	if _, err := s.escrowService.RefundBuyer(ctx, dispute.OrderID, "Seller accepted the returned device"); err != nil {
		s.Mu.Lock()
		dispute.ReturnStage = db.ReturnStageShipped
		dispute.ReturnCheck = nil
		dispute.Status = prevStatus
		dispute.MediationOutcome = nil
		dispute.UpdatedAt = time.Now()
		s.appendTimelineLocked(dispute.ID, "system", "REFUND_FAILED", fmt.Sprintf("Refund failed; the return check was not applied: %v", err))
		s.Mu.Unlock()
		return nil, err
	}

	return dispute, nil
}

// listingIMEI is the full, normalized IMEI or serial recorded on the
// order's listing, or "" when there is none.
func (s *DisputeService) listingIMEI(orderID uuid.UUID) string {
	if s.orderService == nil {
		return ""
	}
	s.orderService.Mu.RLock()
	order, ok := s.orderService.OrdersByID[orderID]
	var listingID uuid.UUID
	if ok {
		listingID = order.ListingID
	}
	s.orderService.Mu.RUnlock()
	if !ok {
		return ""
	}
	listing, found := s.orderService.listingService.lookup(listingID)
	if !found {
		return ""
	}
	return normalizeIMEI(listing.IMEI)
}

func (s *DisputeService) OpenSubCase(ctx context.Context, parentDisputeID, sellerID uuid.UUID, in SubCaseInput) (*db.Dispute, error) {
	if _, err := s.requireParty(parentDisputeID, sellerID, partySeller); err != nil {
		return nil, err
	}
	if strings.TrimSpace(in.IssueType) == "" {
		return nil, errors.New("issueType is required")
	}

	s.Mu.Lock()
	defer s.Mu.Unlock()

	parent, exists := s.DisputesByID[parentDisputeID]
	if !exists {
		return nil, errors.New("parent dispute not found")
	}
	if isClosed(parent) {
		return nil, errors.New("this dispute is already closed")
	}

	now := time.Now()
	subCase := &db.Dispute{
		ID:              uuid.New(),
		OrderID:         parent.OrderID,
		ParentDisputeID: &parent.ID,
		IssueType:       in.IssueType,
		Status:          db.DisputeStatusAdminMediation,
		MediatorNotes:   in.Description,
		CreatedAt:       now,
		UpdatedAt:       now,
	}

	s.DisputesByID[subCase.ID] = subCase
	s.appendTimelineLocked(parent.ID, "seller", "SUB_CASE_OPENED", fmt.Sprintf("Sub-case %s created: %s. Refund halted pending arbitration.", subCase.ID.String()[:8], in.IssueType))
	s.appendTimelineLocked(subCase.ID, "system", "SUB_CASE_INITIALIZED", fmt.Sprintf("Linked to parent dispute %s", parent.ID))

	return subCase, nil
}

func orDefault(value, fallback string) string {
	if value == "" {
		return fallback
	}
	return value
}

// ErrDisputeForbidden is returned when a staff member may not act on a dispute:
// a mediator who is not assigned to it, or anyone who is a party to the order.
var ErrDisputeForbidden = errors.New("forbidden: you are not permitted to act on this dispute")

// canHandleLocked reports whether staff member actorID (with role) may view or
// act on the dispute. Admins can handle any case; mediators only their own.
func canHandleLocked(d *db.Dispute, actorID uuid.UUID, role db.UserRole) bool {
	switch role {
	case db.RoleAdmin:
		return true
	case db.RoleMediator:
		return d.AssignedAdminID != nil && *d.AssignedAdminID == actorID
	default:
		return false
	}
}

// isOrderParty reports whether userID is the buyer or seller on the order, so
// nobody can rule on a dispute about their own trade.
func (s *DisputeService) isOrderParty(ctx context.Context, orderID, userID uuid.UUID) bool {
	if s.orderService == nil {
		return false
	}
	order, err := s.orderService.GetOrderByID(ctx, orderID, uuid.Nil)
	if err != nil || order == nil {
		return false
	}
	if order.BuyerID == userID {
		return true
	}
	return order.Listing != nil && order.Listing.SellerID == userID
}

// CanStaffAccessDispute is used by read endpoints (e.g. evidence) to keep
// mediators to the cases assigned to them.
func (s *DisputeService) CanStaffAccessDispute(disputeID, actorID uuid.UUID, role db.UserRole) bool {
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	dispute, exists := s.DisputesByID[disputeID]
	return exists && canHandleLocked(dispute, actorID, role)
}

func (s *DisputeService) IssueMediationVerdict(
	ctx context.Context,
	disputeID uuid.UUID,
	actorID uuid.UUID,
	role db.UserRole,
	in DisputeVerdictInput,
) (*db.Dispute, error) {
	switch in.Outcome {
	case db.MediationOutcomeRefundBuyer, db.MediationOutcomeReleaseToSeller, db.MediationOutcomeSplit:
	default:
		return nil, errors.New("outcome must be refund_buyer, release_to_seller, or split")
	}
	if in.Outcome == db.MediationOutcomeSplit {
		in.RefundAmount = db.RoundToKobo(in.RefundAmount)
		if math.IsNaN(in.RefundAmount) || in.RefundAmount <= 0 {
			return nil, ErrPartialRefundAmount
		}
	}

	s.Mu.RLock()
	existing, exists := s.DisputesByID[disputeID]
	var orderID uuid.UUID
	if exists {
		orderID = existing.OrderID
	}
	s.Mu.RUnlock()
	if !exists {
		return nil, errors.New("dispute not found")
	}
	if s.isOrderParty(ctx, orderID, actorID) {
		return nil, ErrDisputeForbidden
	}

	s.Mu.Lock()
	dispute := s.DisputesByID[disputeID]
	if !canHandleLocked(dispute, actorID, role) {
		s.Mu.Unlock()
		return nil, ErrDisputeForbidden
	}
	// A verdict moves escrow money, so it can only ever be issued once.
	if dispute.Status == db.DisputeStatusResolved || dispute.MediationOutcome != nil {
		s.Mu.Unlock()
		return nil, errors.New("a verdict has already been issued for this dispute")
	}

	// Reserve the verdict under the lock so two staff members cannot both rule;
	// if the escrow movement below fails, the reservation is rolled back so the
	// case can be ruled on again.
	prevStatus, prevAssigned := dispute.Status, dispute.AssignedAdminID
	prevNotes := dispute.MediatorNotes
	prevOffer := copyOffer(dispute.Offer)
	rollback := func(cause error) error {
		s.Mu.Lock()
		dispute.Status = prevStatus
		dispute.MediationOutcome = nil
		dispute.AssignedAdminID = prevAssigned
		dispute.VerdictIssuedBy = nil
		dispute.MediatorNotes = prevNotes
		dispute.Offer = prevOffer
		dispute.UpdatedAt = time.Now()
		s.appendTimelineLocked(dispute.ID, "admin", "VERDICT_ROLLED_BACK", fmt.Sprintf("Escrow settlement failed; verdict not applied: %v", cause))
		s.Mu.Unlock()
		return cause
	}

	now := time.Now()
	dispute.Status = db.DisputeStatusResolved
	dispute.MediationOutcome = &in.Outcome
	if dispute.AssignedAdminID == nil {
		dispute.AssignedAdminID = &actorID
	}
	dispute.VerdictIssuedBy = &actorID
	dispute.MediatorNotes = in.Notes
	dispute.UpdatedAt = now
	s.withdrawOfferLocked(dispute, now)
	ruling := string(in.Outcome)
	if in.Outcome == db.MediationOutcomeSplit {
		ruling = fmt.Sprintf("partial refund of %.2f to the buyer, who keeps the device", in.RefundAmount)
	}
	s.appendTimelineLocked(dispute.ID, "admin", "VERDICT_ISSUED", fmt.Sprintf("Ruling: %s. Notes: %s", ruling, in.Notes))
	s.Mu.Unlock()

	switch in.Outcome {
	case db.MediationOutcomeRefundBuyer:
		_, err := s.escrowService.RefundBuyerWithFee(ctx, dispute.OrderID, in.RefundFee, "Admin arbitration ruling: refunded to buyer")
		if err != nil {
			return nil, rollback(err)
		}
	case db.MediationOutcomeReleaseToSeller:
		_, err := s.escrowService.ReleaseFundsToSeller(ctx, dispute.OrderID, true, "Admin arbitration ruling: released to seller")
		if err != nil {
			return nil, rollback(err)
		}
	case db.MediationOutcomeSplit:
		if _, err := s.escrowService.RefundPart(ctx, dispute.OrderID, in.RefundAmount, false, "Admin arbitration ruling: partial refund"); err != nil {
			return nil, rollback(err)
		}
	}

	return dispute, nil
}

func (s *DisputeService) SubmitAppeal(ctx context.Context, disputeID, appellantID uuid.UUID, in AppealInput) (*db.Appeal, error) {
	if _, err := s.requireParty(disputeID, appellantID, ""); err != nil {
		return nil, err
	}

	s.Mu.Lock()
	defer s.Mu.Unlock()

	dispute, exists := s.DisputesByID[disputeID]
	if !exists {
		return nil, errors.New("dispute not found")
	}

	if dispute.Status != db.DisputeStatusResolved {
		return nil, errors.New("can only appeal a resolved dispute outcome")
	}

	if in.Reason == "" {
		return nil, errors.New("appeal reason is required")
	}

	now := time.Now()
	appeal := &db.Appeal{
		ID:          uuid.New(),
		DisputeID:   dispute.ID,
		AppellantID: appellantID,
		Reason:      in.Reason,
		Status:      db.AppealStatusPending,
		CreatedAt:   now,
		UpdatedAt:   now,
	}

	dispute.Status = db.DisputeStatusAppealed
	dispute.UpdatedAt = now
	s.AppealsByDsp[dispute.ID] = appeal
	s.appendTimelineLocked(dispute.ID, "user", "APPEAL_FILED", fmt.Sprintf("Appeal filed by user: %s", in.Reason))

	return appeal, nil
}

func (s *DisputeService) DecideAppeal(ctx context.Context, appealID, arbitratorID uuid.UUID, role db.UserRole, uphold bool, notes string) (*db.Appeal, error) {
	s.Mu.RLock()
	var orderID uuid.UUID
	found := false
	for _, a := range s.AppealsByDsp {
		if a.ID == appealID {
			if d, ok := s.DisputesByID[a.DisputeID]; ok {
				orderID = d.OrderID
			}
			found = true
			break
		}
	}
	s.Mu.RUnlock()
	if !found {
		return nil, errors.New("appeal record not found")
	}
	if s.isOrderParty(ctx, orderID, arbitratorID) {
		return nil, ErrDisputeForbidden
	}

	s.Mu.Lock()
	defer s.Mu.Unlock()

	var targetAppeal *db.Appeal
	for _, a := range s.AppealsByDsp {
		if a.ID == appealID {
			targetAppeal = a
			break
		}
	}

	if targetAppeal == nil {
		return nil, errors.New("appeal record not found")
	}
	if targetAppeal.DecidedAt != nil {
		return nil, errors.New("this appeal has already been decided")
	}
	if dispute, ok := s.DisputesByID[targetAppeal.DisputeID]; ok {
		if !canHandleLocked(dispute, arbitratorID, role) {
			return nil, ErrDisputeForbidden
		}
		// An appeal is a second look: a mediator cannot review their own verdict.
		// Admins keep final authority so a single-admin team is never stuck.
		if role == db.RoleMediator && dispute.VerdictIssuedBy != nil && *dispute.VerdictIssuedBy == arbitratorID {
			return nil, ErrDisputeForbidden
		}
	} else if role != db.RoleAdmin {
		return nil, ErrDisputeForbidden
	}

	now := time.Now()
	targetAppeal.ArbitratorID = &arbitratorID
	targetAppeal.ArbitratorVerdictNotes = notes
	targetAppeal.DecidedAt = &now
	targetAppeal.UpdatedAt = now

	if uphold {
		targetAppeal.Status = db.AppealStatusUpheld
		s.appendTimelineLocked(targetAppeal.DisputeID, "admin", "APPEAL_UPHELD", fmt.Sprintf("Arbitration upheld original decision. Notes: %s", notes))
	} else {
		targetAppeal.Status = db.AppealStatusOverturned
		s.appendTimelineLocked(targetAppeal.DisputeID, "admin", "APPEAL_OVERTURNED", fmt.Sprintf("Arbitration overturned original decision. Notes: %s", notes))
	}

	return targetAppeal, nil
}

func (s *DisputeService) GetDisputeByID(ctx context.Context, disputeID uuid.UUID) (*db.Dispute, error) {
	s.Mu.RLock()
	defer s.Mu.RUnlock()

	dispute, exists := s.DisputesByID[disputeID]
	if !exists {
		return nil, errors.New("dispute not found")
	}

	disputeCopy := *dispute
	disputeCopy.Evidence = s.EvidenceByDsp[dispute.ID]
	return &disputeCopy, nil
}

func (s *DisputeService) ListDisputes(ctx context.Context, status string, page, limit int) ([]db.Dispute, int, error) {
	return s.listDisputes(status, page, limit, func(*db.Dispute) bool { return true })
}

// ListDisputesForStaff returns the queue a staff member may see: every case
// for admins, and only cases assigned to them for mediators.
func (s *DisputeService) ListDisputesForStaff(ctx context.Context, actorID uuid.UUID, role db.UserRole, status string, page, limit int) ([]db.Dispute, int, error) {
	return s.listDisputes(status, page, limit, func(d *db.Dispute) bool {
		return canHandleLocked(d, actorID, role)
	})
}

func (s *DisputeService) listDisputes(status string, page, limit int, include func(*db.Dispute) bool) ([]db.Dispute, int, error) {
	s.Mu.RLock()
	defer s.Mu.RUnlock()

	list := []db.Dispute{}
	for _, d := range s.DisputesByID {
		if status == DisputeFilterActive {
			if d.Status == db.DisputeStatusResolved {
				continue
			}
		} else if status != "" && string(d.Status) != status {
			continue
		}
		if !include(d) {
			continue
		}
		item := *d
		item.Evidence = s.EvidenceByDsp[d.ID]
		list = append(list, item)
	}

	sort.Slice(list, func(i, j int) bool {
		return list[i].CreatedAt.After(list[j].CreatedAt)
	})

	total := len(list)
	if page < 1 {
		page = 1
	}
	if limit < 1 || limit > 100 {
		limit = 20
	}

	start := (page - 1) * limit
	if start > total {
		return []db.Dispute{}, total, nil
	}

	end := start + limit
	if end > total {
		end = total
	}

	return list[start:end], total, nil
}

func (s *DisputeService) GetTimeline(ctx context.Context, disputeID uuid.UUID) ([]DisputeTimelineItem, error) {
	s.Mu.RLock()
	defer s.Mu.RUnlock()

	items, exists := s.Timelines[disputeID]
	if !exists {
		return []DisputeTimelineItem{}, nil
	}

	return items, nil
}

// UnassignOpenCases returns a deactivated staff member's unresolved cases to
// the unassigned queue so an admin can hand them to someone else.
func (s *DisputeService) UnassignOpenCases(_ context.Context, staffID uuid.UUID) int {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	count := 0
	for _, d := range s.DisputesByID {
		if d.AssignedAdminID == nil || *d.AssignedAdminID != staffID || d.Status == db.DisputeStatusResolved {
			continue
		}
		d.AssignedAdminID = nil
		d.UpdatedAt = time.Now()
		s.appendTimelineLocked(d.ID, "admin", "CASE_UNASSIGNED", "Assigned staff member was deactivated; case returned to the queue")
		count++
	}
	return count
}

// AssignDispute hands a case to a staff member (a mediator or admin). Only
// admins call this; the assignee must be active staff and not a party to the
// order being disputed.
func (s *DisputeService) AssignDispute(ctx context.Context, disputeID, assigneeID uuid.UUID) (*db.Dispute, error) {
	if s.authService != nil {
		assignee, err := s.authService.GetUserByID(ctx, assigneeID)
		if err != nil {
			return nil, errors.New("assignee not found")
		}
		if assignee.Role != db.RoleMediator && assignee.Role != db.RoleAdmin {
			return nil, errors.New("cases can only be assigned to mediators or admins")
		}
		if assignee.IsSuspended {
			return nil, errors.New("cannot assign a case to a deactivated staff member")
		}
	}

	s.Mu.RLock()
	existing, exists := s.DisputesByID[disputeID]
	var orderID uuid.UUID
	if exists {
		orderID = existing.OrderID
	}
	s.Mu.RUnlock()
	if !exists {
		return nil, errors.New("dispute not found")
	}
	if s.isOrderParty(ctx, orderID, assigneeID) {
		return nil, errors.New("cannot assign a case to the buyer or seller on the order")
	}

	s.Mu.Lock()
	defer s.Mu.Unlock()
	dispute := s.DisputesByID[disputeID]
	dispute.AssignedAdminID = &assigneeID
	dispute.UpdatedAt = time.Now()
	s.appendTimelineLocked(dispute.ID, "admin", "CASE_ASSIGNED", fmt.Sprintf("Case assigned to staff member %s", assigneeID.String()[:8]))

	return dispute, nil
}

func (s *DisputeService) appendTimelineLocked(disputeID uuid.UUID, actor, action, desc string) {
	s.Timelines[disputeID] = append(s.Timelines[disputeID], DisputeTimelineItem{
		Timestamp:   time.Now(),
		Actor:       actor,
		Action:      action,
		Description: desc,
	})
}
