package services

import (
	"context"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// DisputeFilterActive lists every case that isn't resolved yet.
const DisputeFilterActive = "active"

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

	out.Flags = s.SeniorFlags(ctx, d.ID, time.Now())
	if out.Flags == nil {
		out.Flags = []string{}
	}
	out.NeedsSenior = len(out.Flags) > 0 ||
		(d.Staff != nil && d.Staff.ProposedRuling != nil) ||
		(d.Status == db.DisputeStatusAppealed && s.AppealNeedsSenior(ctx, d.ID))

	out.Stage, out.WaitingOn, out.DueAt = s.stageOf(d)
	return out
}

// stageOf says where a case is, who it waits on, and the deadline of that
// step, if it has one.
func (s *DisputeService) stageOf(d *db.Dispute) (stage, waitingOn string, dueAt *time.Time) {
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
		if a := s.AppealFor(d.ID); a != nil {
			out.DueAt = a.DecideBy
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
