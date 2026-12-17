package services

import (
	"context"
	"strings"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// DisputeCase is what a mediator sees about the trade behind a dispute: the
// gadget, the money held, who the two sides are, where the case stands, and
// the trade chat. Names follow the rest of the product: the buyer's first
// name and the seller's public name, never their accounts.
type DisputeCase struct {
	Status           db.DisputeStatus     `json:"status"`
	MediationOutcome *db.MediationOutcome `json:"mediationOutcome,omitempty"`
	AssignedAdminID  *uuid.UUID           `json:"assignedAdminId,omitempty"`
	OpenedAt         time.Time            `json:"openedAt"`

	EvidenceDeadline       *time.Time `json:"evidenceDeadline,omitempty"`
	SellerResponseDeadline *time.Time `json:"sellerResponseDeadline,omitempty"`
	ReturnDeadline         *time.Time `json:"returnDeadline,omitempty"`
	ReturnStage            string     `json:"returnStage,omitempty"`
	// RulingReturn: the return was started by a final refund ruling.
	// ReturnCheckDueAt is when the seller's silence counts as "arrived as
	// sent"; ReturnMissedAt when the buyer let the 72 hours pass.
	RulingReturn     bool       `json:"rulingReturn,omitempty"`
	ReturnShippedAt  *time.Time `json:"returnShippedAt,omitempty"`
	ReturnCheckDueAt *time.Time `json:"returnCheckDueAt,omitempty"`
	ReturnMissedAt   *time.Time `json:"returnMissedAt,omitempty"`
	// ReturnNotArrived: the seller said a ruling's return never reached them.
	ReturnNotArrived bool `json:"returnNotArrived,omitempty"`
	// ReturnAddressDueAt is when the seller must give the return address
	// by; HasReturnAddress whether they have (the address itself is only
	// served by GET /api/disputes/{id}/return-address).
	// ReturnAddressMissedAt is when they let the 48 hours pass.
	ReturnAddressDueAt    *time.Time `json:"returnAddressDueAt,omitempty"`
	HasReturnAddress      bool       `json:"hasReturnAddress"`
	ReturnAddressMissedAt *time.Time `json:"returnAddressMissedAt,omitempty"`
	// ReturnAddressExtendedAt is when staff gave the seller more time (once;
	// who and why are in Staff).
	ReturnAddressExtendedAt *time.Time `json:"returnAddressExtendedAt,omitempty"`
	// RulingDueAt is when a case waiting on a mediator's decision becomes
	// overdue (CaseDecisionWindow after it opened); nil at other stages.
	RulingDueAt *time.Time `json:"rulingDueAt,omitempty"`
	// Offer is the latest partial refund offer or suggestion (D5).
	Offer *db.PartialRefundOffer `json:"offer,omitempty"`
	// The ruling: a partial refund's amount, whether our fee goes back, and
	// when the money moves (or moved, or why moving it failed).
	RulingRefundAmount float64    `json:"rulingRefundAmount,omitempty"`
	RulingRefundFee    bool       `json:"rulingRefundFee,omitempty"`
	RulingSettlesAt    *time.Time `json:"rulingSettlesAt,omitempty"`
	RulingSettledAt    *time.Time `json:"rulingSettledAt,omitempty"`
	RulingSettleError  string     `json:"rulingSettleError,omitempty"`
	// RulingNoReturnReason: the full refund needs no return, and why.
	RulingNoReturnReason string `json:"rulingNoReturnReason,omitempty"`
	// CourierCost is set when a courier Scrowpoint booked had collected the
	// item: a full refund charges it to the seller unless the ruling waives it.
	CourierCost   *CourierCostView `json:"courierCost,omitempty"`
	MediatorNotes string           `json:"mediatorNotes,omitempty"`
	// VerdictIssuedBy is who ruled; a mediator can't decide the appeal of
	// their own ruling.
	VerdictIssuedBy *uuid.UUID `json:"verdictIssuedBy,omitempty"`
	// Appeal is the case's appeal, if any.
	Appeal *db.Appeal `json:"appeal,omitempty"`
	// Staff is escalation, a proposed ruling and its approval.
	Staff *db.DisputeStaffState `json:"staff,omitempty"`
	// Flags say why the case needs a senior mediator (FlagEscalated, ...).
	Flags []string `json:"flags"`
	// AppealNeedsSenior: an appeal of this case goes to a senior mediator.
	AppealNeedsSenior bool `json:"appealNeedsSenior"`
	// CanDecideAppeal: the viewer may decide this case's appeal as far as who
	// ruled goes. False for whoever made or approved the ruling, unless
	// they're an admin and no one else could decide.
	CanDecideAppeal bool `json:"canDecideAppeal"`
	// ViewerRulingLimit is the viewer's ruling limit; 0 means none (senior
	// mediators and admins). A ruling above it waits for a senior.
	ViewerRulingLimit float64 `json:"viewerRulingLimit"`

	// ListingID is the listing behind the order, so the mediator view can show
	// what the seller declared.
	ListingID string `json:"listingId,omitempty"`
	// ListingSnapshot is the listing as it was when the buyer ordered (E7); nil on older orders, where the live listing is all there is.
	ListingSnapshot *db.ListingSnapshot `json:"listingSnapshot,omitempty"`
	// ListingVideos are the listing's inspection video(s) the buyer was
	// promised: the snapshot's, or the live listing's when the order's
	// snapshot has none (older orders).
	ListingVideos []db.ListingVideo `json:"listingVideos"`
	// EvidenceRequests are what mediators asked each side for, oldest first,
	// with where each stands.
	EvidenceRequests []EvidenceRequestView `json:"evidenceRequests"`
	Gadget           string                `json:"gadget"`
	EscrowState      db.EscrowState        `json:"escrowState"`
	Currency         string                `json:"currency"`
	ItemPrice        float64               `json:"itemPrice"`
	DeliveryFee      float64               `json:"deliveryFee"`
	// Fees is the escrow and payment processing fees the buyer paid:
	// TotalAmount less the item price and delivery fee.
	Fees        float64 `json:"fees"`
	TotalAmount float64 `json:"totalAmount"`

	BuyerName  string `json:"buyerName"`
	SellerName string `json:"sellerName"`

	Timeline []DisputeTimelineItem `json:"timeline"`
	Chat     []db.OrderChatMessage `json:"chat"`
}

// Case builds the DisputeCase for staff member actorID (with role). The
// caller checks CanStaffAccessDispute first.
func (s *DisputeService) Case(ctx context.Context, disputeID, actorID uuid.UUID, role db.UserRole) (*DisputeCase, error) {
	dispute, err := s.GetDisputeByID(ctx, disputeID)
	if err != nil {
		return nil, err
	}
	c := &DisputeCase{
		Status:                 dispute.Status,
		MediationOutcome:       dispute.MediationOutcome,
		AssignedAdminID:        dispute.AssignedAdminID,
		OpenedAt:               dispute.CreatedAt,
		EvidenceDeadline:       dispute.EvidenceDeadline,
		SellerResponseDeadline: dispute.SellerResponseDeadline,
		ReturnDeadline:         dispute.ReturnDeadline,
		ReturnStage:            string(dispute.ReturnStage),
		RulingReturn:           dispute.RulingReturn,
		ReturnShippedAt:        dispute.ReturnShippedAt,
		ReturnCheckDueAt:       dispute.ReturnCheckDueAt,
		ReturnMissedAt:         dispute.ReturnMissedAt,
		ReturnNotArrived:       dispute.ReturnCheck != nil && dispute.ReturnCheck.NotArrived,
		ReturnAddressDueAt:     dispute.ReturnAddressDueAt,
		HasReturnAddress:       s.HasReturnAddress(disputeID),
		ReturnAddressMissedAt:  dispute.ReturnAddressMissedAt,
		ReturnAddressExtendedAt: dispute.ReturnAddressExtendedAt,
		RulingNoReturnReason:   dispute.RulingNoReturnReason,
		RulingDueAt:            RulingDueAt(dispute),
		Offer:                  copyOffer(dispute.Offer),
		RulingRefundAmount:     dispute.RulingRefundAmount,
		RulingRefundFee:        dispute.RulingRefundFee,
		RulingSettlesAt:        dispute.RulingSettlesAt,
		RulingSettledAt:        dispute.RulingSettledAt,
		RulingSettleError:      dispute.RulingSettleError,
		MediatorNotes:          dispute.MediatorNotes,
		VerdictIssuedBy:        dispute.VerdictIssuedBy,
		Appeal:                 s.AppealFor(disputeID),
		Staff:                  dispute.Staff,
		Flags:                  s.SeniorFlags(ctx, disputeID, time.Now()),
		AppealNeedsSenior:      s.AppealNeedsSenior(ctx, disputeID),
		CanDecideAppeal:        s.CanDecideAppeal(ctx, disputeID, actorID, role),
		ViewerRulingLimit:      s.rulingLimitFor(ctx, actorID, role),
		Timeline:               []DisputeTimelineItem{},
		Chat:                   []db.OrderChatMessage{},
		ListingVideos:          []db.ListingVideo{},
		EvidenceRequests:       evidenceRequestViews(dispute.EvidenceRequests, time.Now()),
	}
	if timeline, err := s.GetTimeline(ctx, disputeID); err == nil {
		c.Timeline = timeline
	}
	if s.orderService == nil {
		return c, nil
	}

	o, err := s.orderDetails(ctx, dispute.OrderID)
	if err != nil {
		return nil, err
	}
	c.EscrowState, c.Currency = o.escrowState, o.currency
	c.ItemPrice, c.DeliveryFee, c.Fees, c.TotalAmount = o.itemPrice, o.deliveryFee, o.fees, o.total
	c.BuyerName, c.SellerName, c.Gadget = o.buyerName, o.sellerName, o.gadget
	if order, ok := s.orderService.orderCopy(dispute.OrderID); ok {
		c.CourierCost = courierCostView(order, dispute)
	}
	if o.listingID != uuid.Nil {
		c.ListingID = o.listingID.String()
	}
	if o.snapshot != nil {
		snap := *o.snapshot
		c.ListingSnapshot = &snap
	}
	if videos := caseListingVideos(o.snapshot, o.liveVideos); len(videos) > 0 {
		c.ListingVideos = videos
	}

	if chat, err := s.orderService.GetOrderMessages(ctx, dispute.OrderID.String(), actorID); err == nil && chat != nil {
		c.Chat = chat
	}
	return c, nil
}

// caseListingVideos picks the listing videos to show: the snapshot's (what
// the buyer ordered against), or the live listing's when the snapshot has
// none. A snapshot video whose poster or smaller copy wasn't ready when the
// order was made takes them from the live listing if it is the same video.
func caseListingVideos(snap *db.ListingSnapshot, live []db.ListingVideo) []db.ListingVideo {
	if snap == nil || len(snap.Videos) == 0 {
		return append([]db.ListingVideo(nil), live...)
	}
	out := append([]db.ListingVideo(nil), snap.Videos...)
	for i := range out {
		if out[i].PlaybackURL != "" && out[i].PosterURL != "" {
			continue
		}
		for _, l := range live {
			if l.URL == out[i].URL {
				if out[i].PosterURL == "" {
					out[i].PosterURL = l.PosterURL
				}
				if out[i].PlaybackURL == "" {
					out[i].PlaybackURL = l.PlaybackURL
				}
				if out[i].DurationSec == 0 {
					out[i].DurationSec = l.DurationSec
				}
			}
		}
	}
	return out
}

// EvidenceParty is "buyer" or "seller" for the side that submitted a piece
// of evidence, or "" when the submitter is neither (staff).
func (s *DisputeService) EvidenceParty(orderID, submittedBy uuid.UUID) string {
	return s.orderParty(orderID, submittedBy)
}

// gadgetName is "Apple iPhone 13 Pro 256GB": brand, model and storage.
func gadgetName(l *db.Listing) string {
	parts := make([]string, 0, 3)
	for _, p := range []string{l.Brand, l.Model, l.Storage} {
		if p = strings.TrimSpace(p); p != "" {
			parts = append(parts, p)
		}
	}
	return strings.Join(parts, " ")
}
