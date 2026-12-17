package services

import (
	"sync"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// EventKind names something that happened to an order or a payout that a
// customer is told about (by email, through internal/notify).
type EventKind string

const (
	EventOrderPlaced           EventKind = "order_placed"            // buyer created the order
	EventOrderFunded           EventKind = "order_funded"            // payment is held in escrow
	EventOrderShipped          EventKind = "order_shipped"           // seller added tracking
	EventOrderDelivered        EventKind = "order_delivered"         // the 48-hour inspection started
	EventOrderInspectionEnding EventKind = "order_inspection_ending" // 12 hours or less of inspection left
	EventOrderReleased         EventKind = "order_released"          // funds released to the seller
	EventOrderRefunded         EventKind = "order_refunded"          // item price refunded to the buyer
	EventOrderCancelled        EventKind = "order_cancelled"         // an unpaid order was cancelled; its listing is on sale again
	// EventOrderSellerCancelled: the seller cancelled a paid order before
	// sending it and the buyer is refunded everything. Reason is the seller's
	// reason code and Text their words for "other"; Strikes is the seller's
	// active strikes now, ListingsPaused whether that paused their listings,
	// ListingBackOnSale whether the listing is on sale again, SellerName the
	// seller's public name.
	EventOrderSellerCancelled EventKind = "order_seller_cancelled"
	// The ship-by deadline (ship_deadline.go). ShipByDue reminds the seller
	// (Amount: hours left, 24 or 6). ShipExtensionRequested tells the buyer
	// the seller asked for 2 more days; ShipExtensionAnswered tells both
	// sides the answer (Reason: accepted, declined or auto_granted).
	// ShipCancelStarted: the order is cancel_pending, money held 24 hours
	// (Automatic: it started on its own on day 5). ShipCancelObjected: the
	// seller proved it was sent before the cancel and it's on its way again.
	// ShipCancelKept: the buyer got it and kept the order (inspection
	// started). ShipCancelRefunded: 24 hours passed, the buyer is refunded
	// everything and the seller got a strike (Strikes, ListingsPaused).
	EventOrderShipByDue             EventKind = "order_ship_by_due"
	EventOrderShipExtensionAsked    EventKind = "order_ship_extension_requested"
	EventOrderShipExtensionAnswered EventKind = "order_ship_extension_answered"
	EventOrderShipCancelStarted     EventKind = "order_ship_cancel_started"
	EventOrderShipCancelObjected    EventKind = "order_ship_cancel_objected"
	EventOrderShipCancelKept        EventKind = "order_ship_cancel_kept"
	EventOrderShipCancelRefunded    EventKind = "order_ship_cancel_refunded"
	// Courier booked by Scrowpoint (D6, courier_service.go). Booked tells
	// the seller the label is paid and the courier will collect it;
	// BookingFailed tells both sides the seller sends it the usual way.
	// CourierUpdate is a step the courier reported, Reason one of the
	// CourierUpdate* values; Text is the provider's next step, if any.
	EventOrderCourierBooked        EventKind = "order_courier_booked"
	EventOrderCourierBookingFailed EventKind = "order_courier_booking_failed"
	EventOrderCourierUpdate        EventKind = "order_courier_update"
	EventOrderMessage              EventKind = "order_message"           // a trade chat message for UserID, from SenderName
	EventPayoutSent                EventKind = "payout_sent"             // an order's payout reached Paystack's bank transfer
	EventPayoutHeld                EventKind = "payout_held"             // an order's payout can't be sent yet (Reason says why)
	EventPayoutFailed              EventKind = "payout_failed"           // the bank didn't accept an order's payout
	EventPayoutAccountHeld         EventKind = "payout_account_held"     // a new account waits for review
	EventPayoutAccountApproved     EventKind = "payout_account_approved" // an admin approved a held account
	EventPayoutAccountRejected     EventKind = "payout_account_rejected" // an admin rejected a held account
	// Security alerts about the seller's own payout accounts, sent at once
	// (payout_account_hold.go). Account is the account (bank name and last 4
	// digits only are shown), Account.UpdatedAt when it happened, and
	// Account.PayoutHoldUntil when payouts to it may start, if held. For
	// Default, Automatic means it became the default because the seller
	// removed their default account.
	EventPayoutAccountAdded   EventKind = "payout_account_added"
	EventPayoutAccountRemoved EventKind = "payout_account_removed"
	EventPayoutAccountDefault EventKind = "payout_account_default"

	// Identity checks. Each is sent once, when the user's status changes.
	EventIdentitySubmitted EventKind = "identity_submitted" // selfie and ID sent (Smile ID or manual upload)
	EventIdentityInReview  EventKind = "identity_in_review" // a person has to decide
	EventIdentityApproved  EventKind = "identity_approved"  // verified
	EventIdentityRejected  EventKind = "identity_rejected"  // failed; the user can try again
	EventIdentityReverify  EventKind = "identity_reverify"  // an admin asked the user to verify again

	// Disputes. Each goes to one side of the order (UserID); Reason is the
	// reported issue and ExpiresAt the seller's response deadline.
	EventDisputeOpened            EventKind = "dispute_opened"             // the buyer's evidence is in; the seller has 24 hours to respond
	EventDisputeStarted           EventKind = "dispute_started"            // the buyer opened a dispute; they have 24 hours to add evidence (buyer only; ExpiresAt: that deadline, Text: the issue type)
	EventDisputeEvidenceDue       EventKind = "dispute_evidence_due"       // a few hours left and no evidence yet (buyer only; ExpiresAt: the deadline, Text: the issue type)
	EventDisputeEvidenceRequested EventKind = "dispute_evidence_requested" // a mediator asked this side for more (ExpiresAt: answer by, Text: what they asked for)
	EventDisputeResponseMissed    EventKind = "dispute_response_missed"    // the seller didn't respond in time; a mediator decides
	EventDisputeContested         EventKind = "dispute_contested"          // the seller disagreed; a mediator decides (both sides)
	EventDisputeReturnAccepted    EventKind = "dispute_return_accepted"    // the seller accepted a return (buyer; ExpiresAt: send it back by, or AddressBy: the seller gives the address by)
	EventDisputeReturnShipped     EventKind = "dispute_return_shipped"     // the buyer sent it back (seller; Text: tracking, Item: courier; ExpiresAt: check it by, for a ruling's return)
	// EventDisputeReturnRequired: a final "refund the buyer" ruling needs
	// the item back first (both sides; ExpiresAt: send it back by, or
	// AddressBy: the seller gives the return address by).
	EventDisputeReturnRequired EventKind = "dispute_return_required"
	// EventDisputeReturnCheckDue: a ruling's return is due to be checked
	// within a day (seller; ExpiresAt: the check deadline, after which the
	// buyer is refunded).
	EventDisputeReturnCheckDue EventKind = "dispute_return_check_due"
	// The seller's return address (dispute_return_address.go). None of
	// these carries the address. ReturnAddressReady: the seller gave it (or
	// changed it: Reason "changed"); the buyer's 72 hours run (buyer;
	// ExpiresAt: send it back by). ReturnAddressDue: a day left to give it
	// (seller; ExpiresAt: give it by). ReturnAddressMissed: the seller gave
	// none in 48 hours, so the buyer is refunded without sending it back
	// (both sides).
	EventDisputeReturnAddressReady  EventKind = "dispute_return_address_ready"
	EventDisputeReturnAddressDue    EventKind = "dispute_return_address_due"
	EventDisputeReturnAddressMissed EventKind = "dispute_return_address_missed"
	// EventDisputeReturnAddressExtended: staff gave the seller more time to
	// give the return address (both sides; ExpiresAt: the new deadline).
	EventDisputeReturnAddressExtended EventKind = "dispute_return_address_extended"
	// Partial refund offers (D5). OfferMade goes to the buyer (ExpiresAt:
	// when to answer by); OfferAccepted and OfferDeclined to the seller
	// (Reason "declined" or "expired"; ExpiresAt: the return deadline).
	// Amount is the offer, Text the seller's note.
	// Rulings and appeals. Ruled goes to both sides (Item: the outcome,
	// ExpiresAt: when money moves unless appealed); Appealed to both (Reason:
	// the appellant's side); AppealDecided to both (Reason: upheld or
	// overturned, Item: the outcome now in force). Text is staff's notes,
	// Amount a partial refund.
	EventDisputeRuled         EventKind = "dispute_ruled"
	EventDisputeAppealed      EventKind = "dispute_appealed"
	EventDisputeAppealDecided EventKind = "dispute_appeal_decided"
	EventDisputeOfferMade     EventKind = "dispute_offer_made"
	EventDisputeOfferAccepted EventKind = "dispute_offer_accepted"
	EventDisputeOfferDeclined EventKind = "dispute_offer_declined"

	// EventReferralRewarded: a referred friend's first purchase completed and
	// earned UserID fee credit.
	EventReferralRewarded EventKind = "referral_rewarded"

	// Account suspension. UserID is the account and Reason what the admin
	// wrote, which the user is emailed.
	EventAccountSuspended  EventKind = "account_suspended"
	EventAccountReinstated EventKind = "account_reinstated"

	// Reports. EventReportReviewed tells the reporter (UserID) an admin has
	// looked at their report; it never says what was done. EventListingTakenDown
	// tells the seller (UserID) which listing (Item) came down and why (Reason).
	EventReportReviewed   EventKind = "report_reviewed"
	EventListingTakenDown EventKind = "listing_taken_down"

	// EventReviewPosted tells the seller (UserID) the buyer of Order rated
	// them Amount stars, with the comment in Text.
	EventReviewPosted EventKind = "review_posted"

	// Return delivery costs (D4). Approved and Declined go to the buyer
	// (UserID); Charged tells the seller (UserID) the cost will come out of
	// their next payouts. ReturnCost is the cost, Item the gadget, Reason the
	// staff notes. Paying the buyer uses the payout events, with
	// Payout.Kind "return_cost".
	EventReturnCostApproved EventKind = "return_cost_approved"
	EventReturnCostDeclined EventKind = "return_cost_declined"
	EventReturnCostCharged  EventKind = "return_cost_charged"

	// EventCourierCostCharged tells the seller (UserID) the courier cost
	// Scrowpoint paid on a refunded order (CourierRecharge) will be taken from
	// their next payouts. Item is the gadget, Reason the mediator's notes.
	EventCourierCostCharged EventKind = "courier_cost_charged"

	// Staff alerts. EventDisputeUnassigned tells a staff member (UserID) a
	// case (DisputeID, about Order) has waited on staff with nobody assigned
	// since Since, longer than UnassignedAlertAfter; Reason "needs_senior"
	// when it needs a senior mediator or an admin. EventStaffRoleChanged
	// tells a staff member (UserID) an admin changed their role from Item to
	// Reason; Amount is a mediator's ruling limit.
	EventDisputeUnassigned EventKind = "dispute_unassigned"
	EventStaffRoleChanged  EventKind = "staff_role_changed"
)

// Event carries copies of the records involved, so a listener can read them
// without holding the services' locks.
type Event struct {
	Kind    EventKind
	Order   *db.Order              // order events
	Payout  *db.Payout             // payout events
	Account *db.SavedPaymentMethod // payout and payout-account events
	Reason  string                 // EventPayoutAccountRejected, EventIdentityRejected, EventIdentityReverify, account events
	// Identity events: who, the verified legal name (approved), and the
	// verification record's provider reference (in review).
	UserID      uuid.UUID
	LegalName   string
	IdentityRef string
	// EventReferralRewarded: the friend's first name, the credit and when it
	// expires.
	FriendName string
	Amount     float64
	ExpiresAt  *time.Time
	// EventOrderMessage: who sent it (first name) and its text, with contact
	// details already hidden.
	SenderName string
	Text       string
	// EventListingTakenDown and return costs: the gadget's brand and model.
	Item       string
	ReturnCost *db.ReturnCost
	// EventCourierCostCharged: the charge. EventDisputeRuled, for the seller:
	// CourierCost is what the ruling charges them (0 when nothing).
	CourierRecharge *db.CourierRecharge
	CourierCost     float64
	// EventOrderReleased: the inspection time ran out and the worker released it.
	Automatic bool
	// EventDisputeRuled and EventDisputeAppealDecided: the ruling is a full
	// refund that waits for the item to come back.
	ReturnFirst bool
	// EventDisputeReturnRequired and EventDisputeReturnAccepted: the return
	// waits for the seller's return address until then (ExpiresAt is nil
	// until the buyer's 72 hours start).
	AddressBy *time.Time
	// EventOrderSellerCancelled (see there).
	Strikes           int
	ListingsPaused    bool
	ListingBackOnSale bool
	SellerName        string
	// EventSellerStrikeRemoved: the strike removal put the seller's listings
	// live again (Strikes is what they have left).
	Unpaused bool
	// EventOrderFunded: where the seller sends it, when they arrange the
	// courier themselves. For the seller's email only; never stored with
	// the event or put in an in-app notice.
	ShipTo *db.CourierAddress
	// Staff alerts: the case, and since when it has waited.
	DisputeID uuid.UUID
	Since     *time.Time
}

// IsIdentity reports whether ev is about an identity check.
func (e Event) IsIdentity() bool {
	switch e.Kind {
	case EventIdentitySubmitted, EventIdentityInReview, EventIdentityApproved, EventIdentityRejected, EventIdentityReverify:
		return true
	}
	return false
}

// SellerID is the seller of the event's order, or uuid.Nil.
func (e Event) SellerID() uuid.UUID {
	if e.Order != nil && e.Order.Listing != nil {
		return e.Order.Listing.SellerID
	}
	return uuid.Nil
}

// Events passes events to one listener. Services emit while they may still
// hold their own locks, so the listener must return quickly and must not call
// back into the services synchronously. A nil *Events drops everything.
type Events struct {
	mu     sync.RWMutex
	listen func(Event)
}

// NewEvents returns an event hook with no listener yet.
func NewEvents() *Events { return &Events{} }

// Listen sets the function every event is passed to.
func (e *Events) Listen(fn func(Event)) {
	e.mu.Lock()
	e.listen = fn
	e.mu.Unlock()
}

func (e *Events) emit(ev Event) {
	if e == nil {
		return
	}
	e.mu.RLock()
	fn := e.listen
	e.mu.RUnlock()
	if fn != nil {
		fn(ev)
	}
}

func orderEvent(kind EventKind, order *db.Order) Event {
	copied := *order
	return Event{Kind: kind, Order: &copied}
}

func accountEvent(kind EventKind, account *db.SavedPaymentMethod) Event {
	copied := *account
	return Event{Kind: kind, Account: &copied}
}
