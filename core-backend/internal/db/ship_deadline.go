package db

import "time"

// The ship-by deadline (M10 step 3, context_docs/13): a paid order must be
// sent within 3 days. The seller can ask once for 2 more days; after the
// deadline the buyer can cancel, and 2 days after it the cancel starts on its
// own. A cancel holds the money in escrow for 24 hours (cancel_pending) so a
// seller who did send it in time can object with dated proof; then the buyer
// is refunded everything and the seller gets a strike.

// EscrowStateCancelPending: the buyer cancelled a paid order the seller
// didn't send by the deadline (or it cancelled itself 2 days later). The
// money stays held in escrow for 24 hours while the seller can show proof it
// was sent before the cancel; then the buyer is refunded.
const EscrowStateCancelPending EscrowState = "cancel_pending"

// CancelReasonShipDeadline: the seller didn't send a paid order by the
// ship-by deadline, and the buyer was refunded (Order.CancelReason).
const CancelReasonShipDeadline = "ship_deadline_missed"

// StrikeShipDeadlineMissed is the strike reason when a seller didn't send a
// paid order in time and the buyer was refunded.
const StrikeShipDeadlineMissed = "ship_deadline_missed"

// Why the seller asks for more time (ShipExtension.Reason). Other needs the
// seller's own words.
const (
	ShipExtensionHoliday       = "holiday"
	ShipExtensionCourierClosed = "courier_closed"
	ShipExtensionWaitingStock  = "waiting_on_stock"
	ShipExtensionOther         = "other"
)

// ValidShipExtensionReason reports whether r is one of the seller's reasons.
func ValidShipExtensionReason(r string) bool {
	switch r {
	case ShipExtensionHoliday, ShipExtensionCourierClosed, ShipExtensionWaitingStock, ShipExtensionOther:
		return true
	}
	return false
}

// Where a request for more time is (ShipExtension.Status).
const (
	ShipExtensionPending     = "pending"
	ShipExtensionAccepted    = "accepted"
	ShipExtensionDeclined    = "declined"
	ShipExtensionAutoGranted = "auto_granted" // the buyer didn't answer in 12 hours
)

// ShipExtension is the seller's one request for 2 more days to send a paid
// order. The buyer accepts or declines; with no answer by AnswerBy it is
// granted. When granted, the order's ShipBy moves to NewShipBy.
type ShipExtension struct {
	Reason      string     `json:"reason"`
	Note        string     `json:"note,omitempty"`
	Status      string     `json:"status"`
	RequestedAt time.Time  `json:"requestedAt"`
	AnswerBy    time.Time  `json:"answerBy"`
	AnsweredAt  *time.Time `json:"answeredAt,omitempty"`
	OldShipBy   time.Time  `json:"oldShipBy"`
	NewShipBy   time.Time  `json:"newShipBy"`
}

// How a ship-deadline cancel ended (ShipCancel.Outcome). Empty while it is
// pending.
const (
	ShipCancelRefunded = "refunded"       // 24 hours passed with no valid objection
	ShipCancelObjected = "seller_shipped" // the seller showed proof it was sent before the cancel
	ShipCancelKept     = "buyer_kept"     // the buyer got it and kept the order
)

// ShipCancel is a cancel for a missed ship-by deadline. While the order is
// cancel_pending the money is held; ObjectBy is the end of the seller's 24
// hours to show proof.
type ShipCancel struct {
	StartedAt time.Time `json:"startedAt"`
	// Automatic: the buyer didn't cancel, so it started on its own 2 days
	// after the deadline.
	Automatic bool       `json:"automatic,omitempty"`
	ObjectBy  time.Time  `json:"objectBy"`
	Outcome   string     `json:"outcome,omitempty"`
	EndedAt   *time.Time `json:"endedAt,omitempty"`
	// Objection is the seller's accepted proof that it was sent in time.
	Objection *ShipObjection `json:"objection,omitempty"`
	// Disputed: the buyer said the seller's proof isn't right and opened a
	// dispute.
	Disputed bool `json:"disputed,omitempty"`
}

// ShipObjection is the seller's proof that they sent the order before the
// cancel: photos of the waybill or courier receipt (private uploads) and the
// date and time the courier shows.
type ShipObjection struct {
	PhotoKeys      []string  `json:"photoKeys"`
	CourierDate    time.Time `json:"courierDate"`
	Carrier        string    `json:"carrier,omitempty"`
	TrackingNumber string    `json:"trackingNumber,omitempty"`
	SubmittedAt    time.Time `json:"submittedAt"`
}
