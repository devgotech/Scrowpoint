package services

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// ShippingProofFolder is the private-storage folder for photos taken when a
// device is packed: by the seller when shipping, by the buyer when sending a
// return, and by the seller when checking a return that came back.
const ShippingProofFolder = "shipping_proof"

// Limits on proof photos per step.
const (
	MinProofPhotos = 1
	MaxProofPhotos = 6
)

// ValidProofKey reports whether key is a shipping-proof photo uploaded by
// owner: "shipping_proof/<owner>/<uuid>.jpg". Checking the owner stops
// anyone attaching a photo someone else uploaded.
func ValidProofKey(key string, owner uuid.UUID) bool {
	parts := strings.Split(key, "/")
	if len(parts) != 3 || parts[0] != ShippingProofFolder || parts[1] != owner.String() {
		return false
	}
	name, ok := strings.CutSuffix(parts[2], ".jpg")
	if !ok {
		return false
	}
	_, err := uuid.Parse(name)
	return err == nil
}

// IsProofKey reports whether key is any shipping-proof photo, whoever
// uploaded it. Used before presigning a download.
func IsProofKey(key string) bool {
	parts := strings.Split(key, "/")
	if len(parts) != 3 {
		return false
	}
	owner, err := uuid.Parse(parts[1])
	return err == nil && ValidProofKey(key, owner)
}

// checkProofPhotos validates a step's photos: between min and MaxProofPhotos,
// each uploaded by owner, no repeats. It returns the cleaned list.
func checkProofPhotos(keys []string, owner uuid.UUID, min int, what string) ([]string, error) {
	seen := make(map[string]bool, len(keys))
	clean := make([]string, 0, len(keys))
	for _, key := range keys {
		key = strings.TrimSpace(key)
		if key == "" || seen[key] {
			continue
		}
		if !ValidProofKey(key, owner) {
			return nil, errors.New("one of the photos wasn't uploaded from your account; upload it again")
		}
		seen[key] = true
		clean = append(clean, key)
	}
	if len(clean) < min {
		return nil, fmt.Errorf("add at least %d photo of %s", min, what)
	}
	if len(clean) > MaxProofPhotos {
		return nil, fmt.Errorf("add at most %d photos", MaxProofPhotos)
	}
	return clean, nil
}

// imeiLast4 returns the last 4 characters of a normalized IMEI or serial.
func imeiLast4(imei string) string {
	if len(imei) < 4 {
		return imei
	}
	return imei[len(imei)-4:]
}

// DeviceCheck is what the buyer, the seller and the mediator see about the
// device on an order: the IMEI or serial recorded at listing (last 4 only),
// what the seller recorded when packing it, and the return, if there is one.
type DeviceCheck struct {
	OrderID          uuid.UUID  `json:"orderId"`
	ViewerRole       string     `json:"viewerRole"`
	ListingIMEILast4 string     `json:"listingImeiLast4,omitempty"`
	ShippedIMEILast4 string     `json:"shippedImeiLast4,omitempty"`
	ShippedAt        *time.Time `json:"shippedAt,omitempty"`
	PackingPhotoKeys []string   `json:"packingPhotoKeys,omitempty"`
	// WaybillPhotoKeys: the waybill or courier receipt the seller showed to
	// stop a cancel for late shipping.
	WaybillPhotoKeys []string            `json:"waybillPhotoKeys,omitempty"`
	Dispute          *DeviceCheckDispute `json:"dispute,omitempty"`
}

// DeviceCheckDispute is the order's main dispute, as far as the return goes.
type DeviceCheckDispute struct {
	ID                     uuid.UUID        `json:"id"`
	Status                 db.DisputeStatus `json:"status"`
	IssueType              string           `json:"issueType"`
	EvidenceDeadline       *time.Time       `json:"evidenceDeadline,omitempty"` // the end of the buyer's 24 hours for evidence
	SellerResponseDeadline *time.Time       `json:"sellerResponseDeadline,omitempty"`
	SellerResponseNotes    string           `json:"sellerResponseNotes,omitempty"`
	SellerResponseMissedAt *time.Time       `json:"sellerResponseMissedAt,omitempty"`
	ReturnStage            db.ReturnStage   `json:"returnStage,omitempty"`
	ReturnDeadline         *time.Time       `json:"returnDeadline,omitempty"`
	ReturnCarrier          string           `json:"returnCarrier,omitempty"`
	ReturnTrackingNumber   string           `json:"returnTrackingNumber,omitempty"`
	ReturnShippedAt        *time.Time       `json:"returnShippedAt,omitempty"`
	ReturnPhotoKeys        []string         `json:"returnPhotoKeys,omitempty"`
	ReturnCheck            *db.ReturnCheck  `json:"returnCheck,omitempty"`
	// RulingReturn: a final refund ruling asked for the item back.
	// ReturnCheckDueAt is when the seller's silence counts as "arrived as
	// sent"; ReturnMissedAt when the buyer let the 72 hours pass.
	RulingReturn     bool       `json:"rulingReturn,omitempty"`
	ReturnCheckDueAt *time.Time `json:"returnCheckDueAt,omitempty"`
	ReturnMissedAt   *time.Time `json:"returnMissedAt,omitempty"`
	// ReturnAddressDueAt is when the seller must give the return address
	// by; HasReturnAddress whether they have (the address itself is only
	// served by GET /api/disputes/{id}/return-address).
	// ReturnAddressMissedAt is when they let the 48 hours pass and the buyer
	// was refunded without sending it back.
	ReturnAddressDueAt    *time.Time `json:"returnAddressDueAt,omitempty"`
	HasReturnAddress      bool       `json:"hasReturnAddress"`
	ReturnAddressMissedAt *time.Time `json:"returnAddressMissedAt,omitempty"`
	// RulingDueAt is when a case waiting on a mediator's decision is due
	// (the same date staff see); buyer and seller only, nil when the case
	// isn't waiting on that decision.
	RulingDueAt      *time.Time           `json:"rulingDueAt,omitempty"`
	MediationOutcome *db.MediationOutcome `json:"mediationOutcome,omitempty"`
	// Offer is the seller's offer of part of the item price back (D5).
	Offer *db.PartialRefundOffer `json:"offer,omitempty"`
	// ItemPrice is the order's item price, which an offer must stay under.
	ItemPrice float64 `json:"itemPrice,omitempty"`
	// OfferAllowed: the seller may answer with an offer (the buyer can keep
	// the device for this problem).
	OfferAllowed bool `json:"offerAllowed"`
	// BuyerNotes is what the buyer wrote when opening the dispute.
	BuyerNotes string `json:"buyerNotes,omitempty"`
	// The mediator's ruling: their reasons, a partial refund's amount, and
	// when the money moves (RulingSettlesAt) or moved (RulingSettledAt).
	MediatorNotes      string     `json:"mediatorNotes,omitempty"`
	RulingRefundAmount float64    `json:"rulingRefundAmount,omitempty"`
	RulingRefundFee    bool       `json:"rulingRefundFee,omitempty"`
	RulingSettlesAt    *time.Time `json:"rulingSettlesAt,omitempty"`
	RulingSettledAt    *time.Time `json:"rulingSettledAt,omitempty"`
	// RulingNoReturnReason: the full refund needs no return, and why.
	RulingNoReturnReason string `json:"rulingNoReturnReason,omitempty"`
	// Appeal is the case's appeal, if any; CanAppeal says the viewer may
	// appeal now.
	Appeal    *DeviceCheckAppeal `json:"appeal,omitempty"`
	CanAppeal bool               `json:"canAppeal"`
	// EvidenceRequest is a mediator's request to the viewer that is still open
	// for answers (buyer or seller only). While there is one, the viewer may
	// add evidence even though the evidence window has closed.
	EvidenceRequest *EvidenceRequestView `json:"evidenceRequest,omitempty"`
	// EvidenceLeft is how many more photos and videos the viewer may add
	// (buyer or seller only).
	EvidenceLeft *EvidenceLeft `json:"evidenceLeft,omitempty"`
	// Evidence is what both sides have added, oldest first. Each item's
	// MediaKey is turned into a short-lived link by the handler.
	Evidence []DeviceCheckEvidence `json:"-"`
}

// rulingNotes is the mediator's reasons once a ruling is made, and nothing
// before (staff notes aren't shown to the parties mid-case).
func rulingNotes(d *db.Dispute) string {
	if d.MediationOutcome == nil || *d.MediationOutcome == db.MediationOutcomePartialRefund {
		return ""
	}
	return d.MediatorNotes
}

// DeviceCheckAppeal is an appeal as both sides see it.
type DeviceCheckAppeal struct {
	Party           string               `json:"party"`
	Reason          string               `json:"reason"`
	Status          db.AppealStatus      `json:"status"`
	CreatedAt       time.Time            `json:"createdAt"`
	DecideBy        *time.Time           `json:"decideBy,omitempty"`
	DecidedAt       *time.Time           `json:"decidedAt,omitempty"`
	Notes           string               `json:"notes,omitempty"` // staff's reasons
	NewOutcome      *db.MediationOutcome `json:"newOutcome,omitempty"`
	NewRefundAmount float64              `json:"newRefundAmount,omitempty"`
	PhotoKeys       []string             `json:"-"`
}

// DeviceCheckEvidence is one piece of dispute evidence and whose it is.
type DeviceCheckEvidence struct {
	Party       string          `json:"party"` // "buyer" or "seller"
	SubmittedBy uuid.UUID       `json:"-"`
	Type        db.EvidenceType `json:"evidenceType"`
	MediaKey    string          `json:"-"`
	Description string          `json:"description,omitempty"`
	CreatedAt   time.Time       `json:"createdAt"`
}

// DeviceCheck returns the order's device check for userID: the buyer, the
// seller, an admin, or a mediator assigned to one of the order's disputes.
func (s *DisputeService) DeviceCheck(ctx context.Context, orderID, userID uuid.UUID, role db.UserRole) (*DeviceCheck, error) {
	viewer := s.orderParty(orderID, userID)

	s.Mu.RLock()
	var main *db.Dispute
	staffOK := role == db.RoleAdmin
	for _, d := range s.DisputesByID {
		if d.OrderID != orderID || d.DeletedAt != nil {
			continue
		}
		if canHandleLocked(d, userID, role) {
			staffOK = true
		}
		if d.ParentDisputeID == nil && (main == nil || d.CreatedAt.After(main.CreatedAt)) {
			main = d
		}
	}
	var dispute *DeviceCheckDispute
	if main != nil {
		dispute = &DeviceCheckDispute{
			ID: main.ID, Status: main.Status, IssueType: main.IssueType, EvidenceDeadline: main.EvidenceDeadline,
			SellerResponseDeadline: main.SellerResponseDeadline, SellerResponseNotes: main.SellerResponseNotes,
			ReturnStage: main.ReturnStage, ReturnDeadline: main.ReturnDeadline,
			ReturnCarrier: main.ReturnCarrier, ReturnTrackingNumber: main.ReturnTrackingNumber,
			ReturnShippedAt: main.ReturnShippedAt, ReturnPhotoKeys: append([]string(nil), main.ReturnPhotoKeys...),
			MediationOutcome: main.MediationOutcome, Offer: copyOffer(main.Offer),
			ItemPrice: s.itemPrice(orderID), OfferAllowed: main.ParentDisputeID == nil && offerAllowedFor(main.IssueType),
			BuyerNotes: main.BuyerNotes, SellerResponseMissedAt: main.SellerResponseMissedAt,
			MediatorNotes: rulingNotes(main), RulingRefundAmount: main.RulingRefundAmount, RulingRefundFee: main.RulingRefundFee,
			RulingSettlesAt: main.RulingSettlesAt, RulingSettledAt: main.RulingSettledAt,
			RulingReturn: main.RulingReturn, ReturnCheckDueAt: main.ReturnCheckDueAt, ReturnMissedAt: main.ReturnMissedAt,
			ReturnAddressDueAt: main.ReturnAddressDueAt, HasReturnAddress: s.hasReturnAddressLocked(main.ID),
			ReturnAddressMissedAt: main.ReturnAddressMissedAt,
		}
		if main.MediationOutcome != nil {
			dispute.RulingNoReturnReason = main.RulingNoReturnReason
		}
		if a, ok := s.AppealsByDsp[main.ID]; ok {
			dispute.Appeal = &DeviceCheckAppeal{
				Party: a.Party, Reason: a.Reason, Status: a.Status, CreatedAt: a.CreatedAt, DecideBy: a.DecideBy,
				DecidedAt: a.DecidedAt, Notes: a.ArbitratorVerdictNotes, NewOutcome: a.NewOutcome,
				NewRefundAmount: a.NewRefundAmount, PhotoKeys: append([]string(nil), a.PhotoKeys...),
			}
		} else if (viewer == partyBuyer || viewer == partySeller) && appealableLocked(main, time.Now()) {
			dispute.CanAppeal = true
		}
		for _, item := range s.EvidenceByDsp[main.ID] {
			if item.DeletedAt != nil {
				continue
			}
			dispute.Evidence = append(dispute.Evidence, DeviceCheckEvidence{
				SubmittedBy: item.SubmittedBy, Type: item.EvidenceType, MediaKey: item.MediaURL,
				Description: item.Description, CreatedAt: item.CreatedAt,
			})
		}
		if viewer == partyBuyer || viewer == partySeller {
			dispute.RulingDueAt = RulingDueAt(main)
			dispute.EvidenceRequest = viewerEvidenceRequestLocked(main, viewer, time.Now())
			left := s.evidenceLeftLocked(main.ID, userID, activeRequestLocked(main, viewer, time.Now()))
			dispute.EvidenceLeft = &left
		}
		if main.ReturnCheck != nil {
			check := *main.ReturnCheck
			check.PhotoKeys = append([]string(nil), check.PhotoKeys...)
			dispute.ReturnCheck = &check
		}
	}
	s.Mu.RUnlock()
	if dispute != nil {
		for i := range dispute.Evidence {
			dispute.Evidence[i].Party = s.orderParty(orderID, dispute.Evidence[i].SubmittedBy)
		}
	}

	if viewer == "" {
		if !staffOK || (role != db.RoleAdmin && !db.IsMediatorRole(role)) {
			return nil, ErrNotDisputeParty
		}
		viewer = "staff"
	}

	s.orderService.Mu.RLock()
	order, ok := s.orderService.OrdersByID[orderID]
	var check *DeviceCheck
	var listingID uuid.UUID
	if ok && order.DeletedAt == nil {
		listingID = order.ListingID
		check = &DeviceCheck{
			OrderID:          order.ID,
			ViewerRole:       viewer,
			ShippedIMEILast4: order.ShippedIMEILast4,
			ShippedAt:        order.ShippedAt,
			PackingPhotoKeys: append([]string(nil), order.PackingPhotoKeys...),
			Dispute:          dispute,
		}
		if c := order.ShipCancel; c != nil && c.Objection != nil {
			check.WaybillPhotoKeys = append([]string(nil), c.Objection.PhotoKeys...)
		}
	}
	s.orderService.Mu.RUnlock()
	if check == nil {
		return nil, errors.New("order not found")
	}
	if listing, found := s.orderService.listingService.lookup(listingID); found {
		check.ListingIMEILast4 = listing.IMEILast4
	}
	return check, nil
}
