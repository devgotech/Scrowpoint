package services

import (
	"context"
	"errors"
	"fmt"
	"slices"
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
	// VideoKeys are the seller's own videos (purpose "dispute_evidence"),
	// at most MaxResponseVideos. Optional.
	VideoKeys []string `json:"videoKeys,omitempty"`
	// TrackingPhotoKeys are photos of the seller's proof of delivery: a
	// waybill, a courier receipt or the tracking page (purpose
	// "shipping_proof"). Kept apart from PhotoKeys so the mediator sees what
	// they are. Optional.
	TrackingPhotoKeys []string `json:"trackingPhotoKeys,omitempty"`
}

// sellerResponseItems is the seller's checked evidence for a response.
type sellerResponseItems struct {
	photos, videos, tracking []string
}

// withoutKeys returns keys minus any in drop, so one photo sent as both
// proof of delivery and an ordinary photo is kept once.
func withoutKeys(keys, drop []string) []string {
	out := keys[:0:0]
	for _, key := range keys {
		if !slices.Contains(drop, key) {
			out = append(out, key)
		}
	}
	return out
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
	// NoReturn, on a full refund, refunds as soon as the ruling is final
	// without the item coming back first (a counterfeit or unsafe item, or
	// one that costs more to send back than it's worth). NoReturnReason says
	// why: MinNoReturnReason to MaxNoReturnReason characters.
	NoReturn       bool   `json:"noReturn,omitempty"`
	NoReturnReason string `json:"noReturnReason,omitempty"`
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
	// MediaJobs, when set, gets a job for each video submitted as evidence.
	MediaJobs     *MediaJobQueue
	orderService  *OrderService
	escrowService *EscrowService
	authService   *AuthService
	// returnAddr is the seller's return address, by dispute
	// (dispute_return_address.go). Kept apart from the disputes so no
	// dispute, case or timeline carries it; saved with the disputes.
	returnAddr map[uuid.UUID]*ReturnAddress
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
		returnAddr:    make(map[uuid.UUID]*ReturnAddress),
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
	// The buyer is told now, so leaving the page doesn't hide the clock. The
	// seller hears once the buyer's evidence is in.
	s.emitDisputeEventLocked(EventDisputeStarted, dispute, partyBuyer)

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

	now := time.Now()
	// While the dispute collects evidence either side may add to it. Once a
	// mediator has it, only a side the mediator asked for more can, until the
	// request's deadline.
	var request *db.EvidenceRequest
	if !collectingEvidence(dispute) {
		if request = activeRequestLocked(dispute, party, now); request == nil {
			return nil, fmt.Errorf("cannot submit evidence when dispute is in %s status", dispute.Status)
		}
	}

	if in.MediaURL == "" {
		return nil, errors.New("mediaUrl is required")
	}
	if err := checkEvidenceKey(in.EvidenceType, in.MediaURL, userID); err != nil {
		return nil, err
	}

	if err := s.checkEvidenceLimitLocked(dispute.ID, userID, in.EvidenceType, request); err != nil {
		return nil, err
	}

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
	if request != nil {
		id := request.ID
		evidence.RequestID = &id
	}

	s.EvidenceByDsp[dispute.ID] = append(s.EvidenceByDsp[dispute.ID], evidence)
	if evidence.EvidenceType == db.EvidenceTypeVideo && strings.HasPrefix(evidence.MediaURL, "dispute_evidence/") {
		s.MediaJobs.Enqueue(MediaJobDisputeVideo, "private", evidence.MediaURL, dispute.ID, evidence.ID)
	}
	s.appendTimelineLocked(dispute.ID, party, "EVIDENCE_SUBMITTED", fmt.Sprintf("Uploaded %s evidence: %s", in.EvidenceType, in.Description))
	if request != nil {
		s.markRequestAnsweredLocked(dispute, request, party, now)
	}

	return &evidence, nil
}

// ApplyVideoResult records the media service's poster, smaller copy and
// measured length on a video in a dispute's evidence.
func (s *DisputeService) ApplyVideoResult(job MediaJob, result MediaJobResult) error {
	s.Mu.Lock()
	defer s.Mu.Unlock()
	evidence := s.EvidenceByDsp[job.OwnerID]
	for i := range evidence {
		if evidence[i].ID != job.ItemID {
			continue
		}
		if evidence[i].MediaURL != job.SourceKey {
			return errors.New("the evidence changed")
		}
		evidence[i].PosterKey = result.PosterKey
		evidence[i].PlaybackKey = result.PlaybackKey
		if seconds := int(result.DurationSec + 0.5); seconds > 0 {
			evidence[i].DurationSec = seconds
		}
		evidence[i].UpdatedAt = time.Now()
		return nil
	}
	return errors.New("the evidence was removed")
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
	if !collectingEvidence(dispute) {
		return nil, errors.New("the evidence for this dispute has already been submitted")
	}
	if !s.canFinalizeLocked(dispute) {
		return nil, errors.New("minimum 1 photo or video proof required before submitting dispute")
	}

	s.finalizeEvidenceLocked(dispute, time.Now(), "buyer", "EVIDENCE_FINALIZED", "Buyer finalized evidence. 24h timer started for seller response.")
	return dispute, nil
}

// collectingEvidence reports whether the buyer can still add evidence.
func collectingEvidence(d *db.Dispute) bool {
	return d.Status == db.DisputeStatusOpen || d.Status == db.DisputeStatusEvidenceCollection
}

// canFinalizeLocked reports whether the buyer's evidence is enough to send
// the case to the seller. A buyer can't film a parcel that never came, so
// "not received" needs no proof from them: the seller answers it with proof
// of delivery. Callers hold s.Mu.
func (s *DisputeService) canFinalizeLocked(d *db.Dispute) bool {
	return len(s.EvidenceByDsp[d.ID]) > 0 || d.IssueType == IssueNotReceived
}

// finalizeEvidenceLocked moves a dispute from evidence collection to the
// seller, starts the seller's 24-hour window and tells the seller. Both the
// buyer's "submit" and the evidence deadline use it. Callers hold s.Mu.
func (s *DisputeService) finalizeEvidenceLocked(dispute *db.Dispute, now time.Time, actor, action, note string) {
	sellerDeadline := now.Add(SellerResponseWindow)
	dispute.Status = db.DisputeStatusSellerReview
	dispute.SellerResponseDeadline = &sellerDeadline
	dispute.UpdatedAt = now

	s.appendTimelineLocked(dispute.ID, actor, action, note)
	s.emitDisputeEventLocked(EventDisputeOpened, dispute, partySeller)
}

// Seller decisions on a dispute.
const (
	DecisionAcceptFault = "accept_fault"
	DecisionContest     = "contest"
)

// ErrReturnIMEIMismatch: the seller's check says "same condition" but the
// IMEI they typed isn't the listing's.
var ErrReturnIMEIMismatch = errors.New("that IMEI doesn't match the one on your listing")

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
	var items sellerResponseItems
	var err error
	if items.photos, err = checkProofPhotos(in.PhotoKeys, sellerID, 0, ""); err != nil {
		return nil, err
	}
	if items.tracking, err = checkProofPhotos(in.TrackingPhotoKeys, sellerID, 0, ""); err != nil {
		return nil, err
	}
	if items.videos, err = checkEvidenceVideos(in.VideoKeys, sellerID); err != nil {
		return nil, err
	}
	items.photos = withoutKeys(items.photos, items.tracking)
	if _, err := s.requireParty(disputeID, sellerID, partySeller); err != nil {
		return nil, err
	}

	dispute, refundNow, err := s.respondLocked(disputeID, sellerID, in, notes, items)
	if err != nil {
		return nil, err
	}
	// "Not received" accepted: the seller agrees it never arrived, so the
	// buyer is refunded now through the same settlement a ruling uses.
	if refundNow {
		s.settleRuling(ctx, disputeID)
		s.Mu.RLock()
		out := copyDisputeLocked(dispute)
		s.Mu.RUnlock()
		return out, nil
	}
	return dispute, nil
}

// respondLocked records the seller's response under s.Mu. refundNow is set
// when the buyer is to be refunded straight away (see RespondToDispute).
func (s *DisputeService) respondLocked(disputeID, sellerID uuid.UUID, in SellerResponseInput, notes string, items sellerResponseItems) (*db.Dispute, bool, error) {
	s.Mu.Lock()
	defer s.Mu.Unlock()

	dispute, exists := s.DisputesByID[disputeID]
	if !exists {
		return nil, false, ErrDisputeNotFound
	}
	if dispute.Status != db.DisputeStatusSellerReview {
		return nil, false, errors.New("this dispute isn't waiting for your response")
	}
	if dispute.Offer != nil && dispute.Offer.Status == db.OfferPending {
		return nil, false, errors.New("you've made an offer; wait for the buyer to accept it or send the device back")
	}

	now := time.Now()
	dispute.SellerResponseNotes = notes
	dispute.UpdatedAt = now
	add := func(kind db.EvidenceType, key, description string) {
		evidence := db.DisputeEvidence{
			ID:           uuid.New(),
			DisputeID:    dispute.ID,
			SubmittedBy:  sellerID,
			EvidenceType: kind,
			MediaURL:     key,
			Description:  description,
			CreatedAt:    now,
			UpdatedAt:    now,
		}
		s.EvidenceByDsp[dispute.ID] = append(s.EvidenceByDsp[dispute.ID], evidence)
		if kind == db.EvidenceTypeVideo {
			s.MediaJobs.Enqueue(MediaJobDisputeVideo, "private", key, dispute.ID, evidence.ID)
		}
	}
	for _, key := range items.tracking {
		add(db.EvidenceTypeTracking, key, "Seller's proof of delivery (waybill or tracking)")
	}
	for _, key := range items.photos {
		add(db.EvidenceTypePhoto, key, "Seller's photo with their response")
	}
	for _, key := range items.videos {
		add(db.EvidenceTypeVideo, key, "Seller's video with their response")
	}

	if in.Decision == DecisionAcceptFault && dispute.IssueType == IssueNotReceived {
		// Nothing arrived, so there is nothing to send back: accepting means
		// refunding the buyer in full, with our fee, as a mediator would rule
		// for a seller who never delivered. No appeal window: the seller
		// agreed. settleRuling moves the money once the lock is released, and
		// the sweeper retries it if that fails.
		outcome := db.MediationOutcomeRefundBuyer
		dispute.Status = db.DisputeStatusResolved
		dispute.MediationOutcome = &outcome
		dispute.RulingRefundFee = true
		dispute.RulingRefundAmount = 0
		dispute.RulingSettledAt = nil
		dispute.RulingSettleError = ""
		dispute.RulingSettlesAt = &now
		dispute.MediatorNotes = "The seller agreed the item never arrived. The buyer is refunded in full."
		s.appendTimelineLocked(dispute.ID, "seller", "ACCEPTED_NOT_RECEIVED", "Seller agreed the item never arrived. Refunding the buyer in full, with the escrow fee.")
		return dispute, true, nil
	}
	if in.Decision == DecisionAcceptFault {
		// The buyer's 72 hours start once the seller gives the return
		// address, which they have 48 hours to do (dispute_return_address.go).
		dispute.ReturnStage = db.ReturnStageAwaitingReturn
		startReturnAddressLocked(dispute, now)
		dispute.Status = db.DisputeStatusAdminMediation
		s.appendTimelineLocked(dispute.ID, "seller", "ACCEPTED_FAULT",
			"Seller accepted a return. They have 48 hours to give the return address; the buyer's 72 hours to send the item back start once it's in. If they don't give it, the buyer is refunded without sending it back.")
		s.emitDisputeEventLocked(EventDisputeReturnAccepted, dispute, partyBuyer)
	} else {
		dispute.Status = db.DisputeStatusAdminMediation
		s.appendTimelineLocked(dispute.ID, "seller", "DENIED_FAULT", fmt.Sprintf("Seller contested claim: %s. Case routed to Admin mediation queue.", notes))
		s.emitDisputeEventLocked(EventDisputeContested, dispute, partyBuyer)
		s.emitDisputeEventLocked(EventDisputeContested, dispute, partySeller)
	}

	return dispute, false, nil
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
	if awaitingReturnAddress(dispute) {
		return nil, ErrReturnAddressNotYet
	}
	if dispute.ReturnDeadline != nil && now.After(*dispute.ReturnDeadline) {
		return nil, errors.New("the return window has closed; a mediator will decide this case")
	}

	dispute.ReturnStage = db.ReturnStageShipped
	dispute.ReturnCarrier = carrier
	dispute.ReturnTrackingNumber = tracking
	dispute.ReturnShippedAt = &now
	dispute.ReturnPhotoKeys = photos
	if dispute.RulingReturn {
		// No delivery signal comes back for a return: the seller's check is
		// due once it has had time to arrive, then ReturnCheckWindow.
		due := now.Add(ReturnTransitAllowance + ReturnCheckWindow)
		dispute.ReturnCheckDueAt = &due
	}
	dispute.UpdatedAt = now

	s.appendTimelineLocked(dispute.ID, "buyer", "RETURN_SHIPPED", fmt.Sprintf("Buyer sent the item back with %s. Tracking: %s", orDefault(carrier, "a courier"), tracking))
	s.emitDisputeEventLocked(EventDisputeReturnShipped, dispute, partySeller)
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
	// NotArrived, on a return a ruling asked for, says the parcel never
	// reached the seller: no IMEI is needed, the case goes back to a
	// mediator and the money stays held.
	NotArrived bool `json:"notArrived,omitempty"`
}

// CheckReturn records what the seller found in the returned parcel. If it
// is the same device (its IMEI or serial matches the listing) in the same
// condition, the buyer is refunded. Otherwise the seller must say what is
// wrong and add photos; a sub-case holds the refund for a mediator.
func (s *DisputeService) CheckReturn(ctx context.Context, disputeID, sellerID uuid.UUID, in ReturnCheckInput) (*db.Dispute, error) {
	if in.NotArrived {
		return s.returnNotArrived(disputeID, sellerID, in)
	}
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
		// "Same condition" with an IMEI that doesn't match: most often a
		// typo. Say so, rather than asking what's wrong with the device.
		if notes == "" && in.ConditionOK && listingIMEI != "" {
			return nil, fmt.Errorf("%w (it ends in %s). Check it for typos; if it's a different device, say what's wrong and add photos", ErrReturnIMEIMismatch, imeiLast4(listingIMEI))
		}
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
		// The same case goes back to a mediator, with the seller's check
		// and photos (no separate case, so it can only be ruled once).
		dispute.ReturnStage = db.ReturnStageRejected
		dispute.Status = db.DisputeStatusAdminMediation
		s.appendTimelineLocked(dispute.ID, "seller", "RETURN_REJECTED", reason+". Seller: "+notes+". Refund held for a mediator.")
		if dispute.RulingReturn {
			s.rulingReturnRejectedLocked(dispute)
		}
		out := copyDisputeLocked(dispute)
		s.Mu.Unlock()
		return out, nil
	}

	if dispute.RulingReturn {
		// A ruling's return: the ruling's refund (with its fee choice) is now
		// due, through the same settlement as any ruling, which the sweep
		// retries if moving the money fails.
		rulingReturnAcceptedLocked(dispute, now)
		s.appendTimelineLocked(dispute.ID, "seller", "RETURN_ACCEPTED", "Seller checked the returned device: same IMEI/serial, same condition. Refunding the buyer as the mediator ruled.")
		s.Mu.Unlock()
		s.settleRuling(ctx, disputeID)
		s.Mu.RLock()
		out := copyDisputeLocked(dispute)
		s.Mu.RUnlock()
		return out, nil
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
// act on the dispute. Admins and senior mediators can handle any case;
// mediators only their own.
func canHandleLocked(d *db.Dispute, actorID uuid.UUID, role db.UserRole) bool {
	switch role {
	case db.RoleAdmin, db.RoleSeniorMediator:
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
	// Staff who are the buyer or seller on the order see it as a party only.
	s.Mu.RLock()
	dispute, exists := s.DisputesByID[disputeID]
	var orderID uuid.UUID
	if exists {
		orderID = dispute.OrderID
	}
	s.Mu.RUnlock()
	if !exists || s.orderParty(orderID, actorID) != "" {
		return false
	}
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	dispute, exists = s.DisputesByID[disputeID]
	return exists && canHandleLocked(dispute, actorID, role)
}

// IssueMediationVerdict records a mediator's ruling. The money doesn't move
// yet: the ruling waits AppealWindow, during which either side may appeal
// once. SweepDisputes settles rulings whose window has passed.
func (s *DisputeService) IssueMediationVerdict(
	ctx context.Context,
	disputeID uuid.UUID,
	actorID uuid.UUID,
	role db.UserRole,
	in DisputeVerdictInput,
) (*db.Dispute, error) {
	if err := s.checkRuling(ctx, disputeID, &in); err != nil {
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
	if s.isOrderParty(ctx, orderID, actorID) {
		return nil, ErrDisputeForbidden
	}
	// An ordinary mediator can't rule on a flagged or escalated case, and a
	// ruling above their limit waits for a senior mediator's approval.
	propose := false
	if role == db.RoleMediator {
		if len(s.SeniorFlags(ctx, disputeID, time.Now())) > 0 {
			if !s.CanStaffAccessDispute(disputeID, actorID, role) {
				return nil, ErrDisputeForbidden
			}
			return nil, ErrNeedsSenior
		}
		propose = s.overLimit(disputeID, s.rulingLimitFor(ctx, actorID, role))
	}

	s.Mu.Lock()
	defer s.Mu.Unlock()
	dispute := s.DisputesByID[disputeID]
	if !canHandleLocked(dispute, actorID, role) {
		return nil, ErrDisputeForbidden
	}
	// A ruling can only ever be made once (an appeal can replace it).
	if dispute.Status == db.DisputeStatusResolved || dispute.Status == db.DisputeStatusAppealed || dispute.MediationOutcome != nil {
		return nil, errors.New("a verdict has already been issued for this dispute")
	}

	now := time.Now()
	if dispute.AssignedAdminID == nil {
		dispute.AssignedAdminID = &actorID
	}
	st := staffStateLocked(dispute)
	if st.ProposedRuling != nil {
		if !isSeniorRole(role) {
			return nil, ErrRulingAwaitingApproval
		}
		// A senior ruling directly replaces the proposal.
		st.ProposedRuling = nil
	}
	if propose {
		st.ProposedRuling = &db.ProposedRuling{
			Outcome: in.Outcome, RefundAmount: in.RefundAmount, RefundFee: in.RefundFee, NoReturnReason: in.NoReturnReason,
			Notes: in.Notes, By: actorID, At: now,
		}
		st.SentBackNote, st.SentBackAt, st.SentBackBy = "", nil, nil
		dispute.UpdatedAt = now
		s.appendTimelineLocked(dispute.ID, "admin", "RULING_PROPOSED",
			fmt.Sprintf("Proposed ruling, above the mediator's limit, waiting for a senior mediator: %s. Notes: %s", rulingText(in), in.Notes))
		return copyDisputeLocked(dispute), nil
	}
	st.RulingByRole = role
	st.RulingApprovedBy, st.RulingApprovedAt = nil, nil
	s.withdrawOfferLocked(dispute, now)
	s.recordRulingLocked(dispute, actorID, in, now)
	settles := now.Add(AppealWindow)
	dispute.RulingSettlesAt = &settles
	s.appendTimelineLocked(dispute.ID, "admin", "VERDICT_ISSUED",
		fmt.Sprintf("Ruling: %s. Notes: %s. %s", rulingText(in), in.Notes, rulingMoneyLine(dispute, settles)))
	s.emitRulingEventLocked(EventDisputeRuled, dispute, partyBuyer, "")
	s.emitRulingEventLocked(EventDisputeRuled, dispute, partySeller, "")
	return copyDisputeLocked(dispute), nil
}

func (s *DisputeService) GetDisputeByID(ctx context.Context, disputeID uuid.UUID) (*db.Dispute, error) {
	s.Mu.RLock()
	defer s.Mu.RUnlock()

	dispute, exists := s.DisputesByID[disputeID]
	if !exists {
		return nil, errors.New("dispute not found")
	}

	disputeCopy := copyDisputeLocked(dispute)
	disputeCopy.Evidence = s.evidenceCopyLocked(dispute.ID)
	return disputeCopy, nil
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
		item := copyDisputeLocked(d)
		item.Evidence = s.evidenceCopyLocked(d.ID)
		list = append(list, *item)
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

// AssignDispute hands a case to a staff member (a mediator, senior mediator
// or admin). Admins and senior mediators call this; the assignee must be
// active staff and not a party to the order being disputed.
func (s *DisputeService) AssignDispute(ctx context.Context, disputeID, assigneeID uuid.UUID) (*db.Dispute, error) {
	if s.authService != nil {
		assignee, err := s.authService.GetUserByID(ctx, assigneeID)
		if err != nil {
			return nil, errors.New("assignee not found")
		}
		if !db.IsMediatorRole(assignee.Role) && assignee.Role != db.RoleAdmin {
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
		return nil, ErrDisputeNotFound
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
