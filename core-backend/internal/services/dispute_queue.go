package services

import (
	"context"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// Status filters for the staff dispute queue, besides a plain dispute status.
// DisputeFilterActive lists every case that isn't resolved yet, plus
// resolved cases whose ruling hasn't been carried out: still open for appeal,
// or the payout failed and is retried. DisputeFilterAppealWindow lists just
// those resolved ones.
const (
	DisputeFilterActive       = "active"
	DisputeFilterAppealWindow = "appeal_window"
)

// awaitingSettlement reports whether a resolved case's ruling is still to be
// carried out: open for appeal (RulingSettlesAt set, not yet settled) or its
// payout failed (RulingSettleError).
func awaitingSettlement(d *db.Dispute) bool {
	return d.Status == db.DisputeStatusResolved &&
		((d.RulingSettlesAt != nil && d.RulingSettledAt == nil) || d.RulingSettleError != "")
}

// matchesFilter reports whether a case belongs in the queue under status
// (a filter above, a dispute status, or "" for every case).
func matchesFilter(d *db.Dispute, status string) bool {
	switch status {
	case "":
		return true
	case DisputeFilterActive:
		return d.Status != db.DisputeStatusResolved || awaitingSettlement(d)
	case DisputeFilterAppealWindow:
		return awaitingSettlement(d)
	}
	return string(d.Status) == status
}

// Who a case is waiting on.
const (
	WaitingOnBuyer  = "buyer"
	WaitingOnSeller = "seller"
	WaitingOnStaff  = "staff"
)

// DisputeQueueSummary is what a row of the staff dispute queue shows.
type DisputeQueueSummary struct {
	Gadget     string `json:"gadget"`
	BuyerName  string `json:"buyerName"`
	SellerName string `json:"sellerName"`
	Currency   string `json:"currency"`
	// AmountHeld is what the buyer paid, held until the case is decided.
	AmountHeld float64 `json:"amountHeld"`
	Issue      string  `json:"issue"`

	// Stage says where the case is, in words ("Waiting for the seller").
	Stage     string `json:"stage"`
	WaitingOn string `json:"waitingOn,omitempty"`
	// DueAt is the deadline of the current stage, if it has one.
	DueAt        *time.Time `json:"dueAt,omitempty"`
	AssigneeName string     `json:"assigneeName,omitempty"`
	// Flags say why the case needs a senior mediator; NeedsSenior is true
	// when it does (flagged, a ruling to approve, or an appeal for a
	// senior).
	Flags       []string `json:"flags"`
	NeedsSenior bool     `json:"needsSenior"`
	// UnassignedSince is when the case was left unassigned while waiting on
	// staff ("Unassigned for 5 h"); absent while it's assigned or waiting on
	// the buyer or seller. Staff are alerted after UnassignedAlertAfter.
	UnassignedSince *time.Time `json:"unassignedSince,omitempty"`
}

// orderDetails is the gadget, the money and the two sides of a disputed order.
type orderDetails struct {
	gadget, buyerName, sellerName, currency string
	listingID                               uuid.UUID
	snapshot                                *db.ListingSnapshot
	liveVideos                              []db.ListingVideo
	escrowState                             db.EscrowState
	itemPrice, deliveryFee, fees, total     float64
}

func (s *DisputeService) orderDetails(ctx context.Context, orderID uuid.UUID) (*orderDetails, error) {
	order, err := s.orderService.GetOrderByID(ctx, orderID, uuid.Nil)
	if err != nil {
		return nil, err
	}
	d := &orderDetails{
		escrowState: order.EscrowState,
		currency:    order.Currency,
		itemPrice:   order.ItemPrice,
		deliveryFee: order.DeliveryFee,
		total:       order.TotalAmount,
		buyerName:   order.BuyerName,
		listingID:   order.ListingID,
		snapshot:    order.ListingSnapshot,
		sellerName:  "Seller",
	}
	if d.currency == "" {
		d.currency = "NGN"
	}
	if fees := db.RoundToKobo(order.TotalAmount - order.EscrowHeld()); fees > 0 {
		d.fees = fees
	}
	if d.buyerName == "" {
		d.buyerName = "Buyer"
	}
	if order.Listing != nil {
		d.gadget = gadgetName(order.Listing)
		d.liveVideos = db.ListingVideos(order.Listing.Media)
		if s.authService != nil {
			if seller, err := s.authService.GetUserByID(ctx, order.Listing.SellerID); err == nil {
				if pub := db.NewPublicSeller(seller); pub != nil {
					d.sellerName = pub.DisplayName
				}
			}
		}
	}
	if d.gadget == "" {
		d.gadget = "Gadget"
	}
	return d, nil
}

// QueueSummary describes one case for the staff dispute queue.
func (s *DisputeService) QueueSummary(ctx context.Context, d *db.Dispute) DisputeQueueSummary {
	out := DisputeQueueSummary{
		Gadget:     "Gadget",
		BuyerName:  "Buyer",
		SellerName: "Seller",
		Currency:   "NGN",
		Issue:      IssueLabel(d.IssueType),
	}
	if s.orderService != nil {
		if o, err := s.orderDetails(ctx, d.OrderID); err == nil {
			out.Gadget, out.BuyerName, out.SellerName = o.gadget, o.buyerName, o.sellerName
			out.Currency, out.AmountHeld = o.currency, o.total
		}
	}
	if d.AssignedAdminID != nil && s.authService != nil {
		if staff, err := s.authService.GetUserByID(ctx, *d.AssignedAdminID); err == nil {
			out.AssigneeName = staff.Name
		}
	}

	out.Flags, out.NeedsSenior = s.seniorNeed(ctx, d)
	if out.Flags == nil {
		out.Flags = []string{}
	}
	if d.AssignedAdminID == nil && d.Status != db.DisputeStatusResolved && d.Staff != nil && d.Staff.UnassignedSince != nil {
		since := *d.Staff.UnassignedSince
		out.UnassignedSince = &since
	}

	out.Stage, out.WaitingOn, out.DueAt = s.stageOf(d)
	return out
}

// stageOf says where a case is, who it waits on, and the deadline of that
// step, if it has one.
func (s *DisputeService) stageOf(d *db.Dispute) (stage, waitingOn string, dueAt *time.Time) {
	return stageWith(d, s.AppealFor(d.ID))
}

// stageWith is stageOf given the case's appeal (nil if none). It reads only
// what it's given, so it can run with or without s.Mu held.
func stageWith(d *db.Dispute, appeal *db.Appeal) (stage, waitingOn string, dueAt *time.Time) {
	var out struct {
		Stage, WaitingOn string
		DueAt            *time.Time
	}
	switch d.Status {
	case db.DisputeStatusOpen, db.DisputeStatusEvidenceCollection:
		out.Stage, out.WaitingOn, out.DueAt = "Buyer adding evidence", WaitingOnBuyer, d.EvidenceDeadline
	case db.DisputeStatusSellerReview:
		if d.Offer != nil && d.Offer.Status == db.OfferPending {
			due := d.Offer.ExpiresAt
			out.Stage, out.WaitingOn, out.DueAt = "Buyer answering the seller's offer", WaitingOnBuyer, &due
			break
		}
		out.Stage, out.WaitingOn, out.DueAt = "Waiting for the seller", WaitingOnSeller, d.SellerResponseDeadline
	case db.DisputeStatusAdminMediation:
		switch {
		case d.Offer != nil && d.Offer.Status == db.OfferPending:
			due := d.Offer.ExpiresAt
			stage := "Buyer answering the seller's offer"
			if d.Offer.FromMediator() {
				stage = "Both sides answering your suggestion"
			}
			out.Stage, out.WaitingOn, out.DueAt = stage, WaitingOnBuyer, &due
		case awaitingReturnAddress(d):
			out.Stage, out.WaitingOn, out.DueAt = "Waiting for the seller's return address", WaitingOnSeller, d.ReturnAddressDueAt
		case d.ReturnStage == db.ReturnStageAwaitingReturn:
			out.Stage, out.WaitingOn, out.DueAt = "Buyer returning the device", WaitingOnBuyer, d.ReturnDeadline
		case d.ReturnStage == db.ReturnStageShipped:
			out.Stage, out.WaitingOn, out.DueAt = "Seller checking the return", WaitingOnSeller, d.ReturnCheckDueAt
		case d.SellerResponseMissedAt != nil:
			out.Stage, out.WaitingOn, out.DueAt = "Needs a decision (seller didn't answer)", WaitingOnStaff, RulingDueAt(d)
		default:
			out.Stage, out.WaitingOn, out.DueAt = "Needs a decision", WaitingOnStaff, RulingDueAt(d)
		}
	case db.DisputeStatusAppealed:
		out.Stage, out.WaitingOn = "Appeal to decide", WaitingOnStaff
		if appeal != nil && appeal.DecideBy != nil {
			due := *appeal.DecideBy
			out.DueAt = &due
		}
	case db.DisputeStatusResolved:
		switch {
		case d.RulingSettleError != "":
			out.Stage, out.WaitingOn = "Ruling couldn't be paid out (retrying)", WaitingOnStaff
		case d.RulingSettlesAt != nil && d.RulingSettledAt == nil:
			out.Stage, out.DueAt = "Ruled; open for appeal", d.RulingSettlesAt
		default:
			out.Stage = "Resolved"
		}
	default:
		out.Stage = string(d.Status)
	}
	// A ruling can be proposed at any stage; until a senior decides, that's
	// what the case is waiting for.
	if d.Staff != nil && d.Staff.ProposedRuling != nil && d.MediationOutcome == nil {
		out.Stage, out.WaitingOn, out.DueAt = "Ruling waiting for a senior's approval", WaitingOnStaff, nil
	}
	return out.Stage, out.WaitingOn, out.DueAt
}
