package db

import (
	"time"

	"github.com/google/uuid"
)

// Courier partner (D6, context_docs/16_delivery_methods.md). A seller can let
// Scrowpoint book the courier: the buyer gets live prices at checkout, the
// label is booked from Scrowpoint's courier wallet once Paystack confirms the
// payment, and the courier's updates move the order (picked up = sent,
// delivered = the 48-hour check starts). Off unless COURIER_PROVIDER is set.

// DeliveryFeeCourier: Scrowpoint books the courier. The buyer pays the
// courier's price at checkout; it is held in escrow like the seller's own
// delivery fee, refunded with the item, and kept by Scrowpoint on release
// when a label was booked (Scrowpoint paid the courier).
const DeliveryFeeCourier DeliveryFeeMode = "courier"

// EscrowTxCourierFee: on release, the delivery fee leaves escrow to
// Scrowpoint, which paid the courier for the label.
const EscrowTxCourierFee EscrowTxType = "courier_fee"

// EscrowTxCourierCostRecharge: part of the courier cost Scrowpoint paid,
// taken from the seller's payout after an at-fault refund. It is money
// Scrowpoint gets back from the seller, not money held in escrow, so it
// doesn't change the escrow balance.
const EscrowTxCourierCostRecharge EscrowTxType = "courier_cost_recharge"

// CourierRechargeStatus is where a courier cost charged to a seller is.
type CourierRechargeStatus string

const (
	// CourierRechargeOwed: being taken from the seller's next payouts.
	CourierRechargeOwed CourierRechargeStatus = "owed"
	// CourierRechargeCollected: all of it has been taken.
	CourierRechargeCollected CourierRechargeStatus = "collected"
)

// CourierRecharge is the courier cost Scrowpoint paid for an order that was
// then refunded because of the seller (a dispute ended with the buyer
// refunded after the courier had collected it). It is taken from the
// seller's next payouts that haven't been sent, and kept by Scrowpoint; a
// shortfall stays owed. One per order.
type CourierRecharge struct {
	ID        uuid.UUID             `json:"id"`
	DisputeID uuid.UUID             `json:"disputeId"`
	OrderID   uuid.UUID             `json:"orderId"`
	SellerID  uuid.UUID             `json:"sellerId"`
	Currency  string                `json:"currency"`
	Status    CourierRechargeStatus `json:"status"`
	// Amount is the order's courier cost; Collected how much has been taken.
	Amount      float64    `json:"amount"`
	Collected   float64    `json:"collected,omitempty"`
	CollectedAt *time.Time `json:"collectedAt,omitempty"`
	CreatedAt   time.Time  `json:"createdAt"`
	UpdatedAt   time.Time  `json:"updatedAt"`
}

// CourierAddress is a pickup or delivery address for the courier, in
// Nigeria. A seller's pickup address is never shown to a buyer; a buyer's
// delivery address is shown in full only to the buyer and staff (the
// courier's label carries both, as any courier label does).
type CourierAddress struct {
	Name     string `json:"name"`
	Phone    string `json:"phone"`
	Street   string `json:"street"`
	City     string `json:"city"`
	State    string `json:"state"`
	Postcode string `json:"postcode,omitempty"`
}

// Where the label booking is (CourierShipment.BookingStatus).
const (
	CourierBookingNone       = ""
	CourierBookingInProgress = "booking" // claimed under the order lock; the provider is being called
	CourierBookingBooked     = "booked"  // the label is paid and the courier will collect it
	CourierBookingFailed     = "failed"  // the seller sends it themselves the usual way
	CourierBookingCancelling = "cancelling"
	CourierBookingCancelled  = "cancelled" // the label was cancelled (order refunded before pickup, or by the courier)
	CourierBookingCancelFail = "cancel_failed"
)

// CourierEvent is one line of the courier's tracking timeline.
type CourierEvent struct {
	At          time.Time `json:"at"`
	Status      string    `json:"status"`
	Description string    `json:"description,omitempty"`
	Location    string    `json:"location,omitempty"`
}

// CourierShipment is a courier booked through Scrowpoint for an order.
// DeliveryFee on the order is what the buyer paid; CourierCost what
// Scrowpoint paid the provider for the label, kept for reconciliation.
type CourierShipment struct {
	Provider string `json:"provider"`
	// The buyer's choice at checkout: the provider's rate, the courier and
	// their price and estimate.
	RateID        string    `json:"rateId"`
	CourierName   string    `json:"courierName"`
	CourierRef    string    `json:"courierRef,omitempty"`
	CourierLogo   string    `json:"courierLogo,omitempty"`
	Amount        float64   `json:"amount"`
	Currency      string    `json:"currency"`
	DeliveryTime  string    `json:"deliveryTime,omitempty"`
	QuotedAt      time.Time `json:"quotedAt"`
	RateExpiresAt time.Time `json:"rateExpiresAt"`
	// Where it's going. The buyer's full address is kept apart from the
	// order (services.CourierService) so no order response can carry it.
	DeliveryCity  string `json:"deliveryCity,omitempty"`
	DeliveryState string `json:"deliveryState,omitempty"`
	// The provider's references for the quote's addresses and parcel.
	PickupAddressRef   string `json:"pickupAddressRef,omitempty"`
	DeliveryAddressRef string `json:"deliveryAddressRef,omitempty"`
	ParcelRef          string `json:"parcelRef,omitempty"`

	BookingStatus    string     `json:"bookingStatus,omitempty"`
	BookingStartedAt *time.Time `json:"bookingStartedAt,omitempty"`
	ShipmentID       string     `json:"shipmentId,omitempty"`
	BookedAt         *time.Time `json:"bookedAt,omitempty"`
	// BookingError is why booking failed, in plain words for staff.
	BookingError string  `json:"bookingError,omitempty"`
	CourierCost  float64 `json:"courierCost,omitempty"`
	TrackingNo   string  `json:"trackingNumber,omitempty"`
	TrackingURL  string  `json:"trackingUrl,omitempty"`
	LabelURL     string  `json:"labelUrl,omitempty"`
	// Status is the provider's last status (normalised: booked, in_transit,
	// delivered, returned, cancelled).
	Status         string         `json:"status,omitempty"`
	PickedUpAt     *time.Time     `json:"pickedUpAt,omitempty"`
	DeliveredAt    *time.Time     `json:"deliveredAt,omitempty"`
	ReturnedAt     *time.Time     `json:"returnedAt,omitempty"`
	PickupFailedAt *time.Time     `json:"pickupFailedAt,omitempty"`
	CancelledAt    *time.Time     `json:"cancelledAt,omitempty"`
	Events         []CourierEvent `json:"events,omitempty"`
	// StaffAlert says what staff need to look at (empty when nothing).
	StaffAlert   string     `json:"staffAlert,omitempty"`
	StaffAlertAt *time.Time `json:"staffAlertAt,omitempty"`
	// The last problem staff marked dealt with: what it said, who, when and
	// their note. The audit log keeps every one.
	ResolvedAlert string     `json:"resolvedAlert,omitempty"`
	ResolvedBy    *uuid.UUID `json:"resolvedBy,omitempty"`
	ResolvedAt    *time.Time `json:"resolvedAt,omitempty"`
	ResolvedNote  string     `json:"resolvedNote,omitempty"`
	// RefreshedAt is when tracking was last read from the provider.
	RefreshedAt *time.Time `json:"refreshedAt,omitempty"`
}

// CourierLabelPaid reports whether Scrowpoint paid for a label that is still
// good: then the delivery fee is Scrowpoint's on release, not the seller's.
// A failed or cancelled booking leaves the seller to send it, so they keep
// the fee as with their own delivery fee.
func (o Order) CourierLabelPaid() bool {
	return o.DeliveryFeeMode == DeliveryFeeCourier && o.Courier != nil && o.Courier.BookedAt != nil &&
		o.Courier.BookingStatus != CourierBookingCancelled
}

// EscrowHeld is the money escrow holds for the trade: the item price and
// any delivery fee paid at checkout. A full refund pays this back.
func (o Order) EscrowHeld() float64 { return roundToCent(o.ItemPrice + o.DeliveryFee) }
