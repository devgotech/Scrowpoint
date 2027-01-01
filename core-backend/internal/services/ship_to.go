package services

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// Where the seller sends it, for courier delivery the seller arranges
// themselves (context_docs/16_delivery_methods.md, "Seller's own courier:
// the buyer's address"). Courier through Scrowpoint (D6) keeps its own
// address with the courier service, on the same rules: the seller sees it
// only when no courier is coming and they were told to send it themselves. Park
// delivery and meeting in person need none.
//
// The buyer's full address is kept apart from the order (OrderService.shipTo,
// saved with the orders), so no order response, list, chat or listing can
// carry it. Only the buyer, the seller once the buyer has paid, and admins
// can read it (ShipToFor). It is deleted ShipToKeepAfterEnd after the order
// ends (SweepShipTo), or when the buyer deletes their account.

// ShipToKeepAfterEnd is how long the address is kept once an order has ended
// (completed, released, refunded or cancelled): long enough for a phone a
// failed claim sends back to the buyer. An open dispute or appeal keeps it
// longer, until that ends.
const ShipToKeepAfterEnd = 14 * 24 * time.Hour

var (
	// ErrNoShipTo: the order has no delivery address to show (another
	// delivery method, courier through Scrowpoint, or it was deleted after
	// the order ended).
	ErrNoShipTo = errors.New("this order has no delivery address to show")
	// ErrShipToNotYet: the seller asked before the buyer paid.
	ErrShipToNotYet = errors.New("you'll see where to send it once the buyer has paid")
	// ErrShipToMissing: a seller-courier order without an address can't be
	// paid for.
	ErrShipToMissing = errors.New("this order needs a delivery address before you pay; cancel it in your escrow room and start checkout again from the listing")
)

// SellerSendsByCourier reports whether the seller books the courier
// themselves for this delivery choice: courier delivery on a listing that
// doesn't use courier through Scrowpoint. Only then does the buyer give a
// delivery address for the seller.
func SellerSendsByCourier(method db.FulfillmentMethod, feeMode db.DeliveryFeeMode) bool {
	return method == db.FulfillmentShipping && feeMode != db.DeliveryFeeCourier
}

// sellerSendsInstead reports whether the courier Scrowpoint books isn't coming
// (it couldn't be booked, it cancelled, or it failed to collect), so the
// seller was told to send it themselves.
func sellerSendsInstead(o *db.Order) bool {
	if o == nil || o.DeliveryFeeMode != db.DeliveryFeeCourier || o.Courier == nil || o.Courier.PickedUpAt != nil {
		return false
	}
	return o.Courier.BookingStatus == db.CourierBookingFailed || o.Courier.BookingStatus == db.CourierBookingCancelled ||
		o.Courier.PickupFailedAt != nil
}

func orderNeedsShipTo(o *db.Order) bool {
	return o != nil && SellerSendsByCourier(o.FulfillmentMethod, o.DeliveryFeeMode)
}

// cleanShipTo checks the buyer's delivery address with the same rules as a
// courier address (D6); the message is safe to show the buyer.
func cleanShipTo(in *db.CourierAddress) (*db.CourierAddress, error) {
	if in == nil {
		return nil, &ErrDeliveryChoice{"enter your delivery address: name, phone number, street, city or area, and state"}
	}
	addr, err := CleanCourierAddress(*in)
	if err != nil {
		return nil, &ErrDeliveryChoice{err.Error()}
	}
	addr.Postcode = ""
	return &addr, nil
}

// setShipToLocked keeps an order's delivery address. The caller holds s.Mu.
func (s *OrderService) setShipToLocked(orderID uuid.UUID, addr *db.CourierAddress) {
	if addr == nil {
		return
	}
	if s.shipTo == nil {
		s.shipTo = map[uuid.UUID]*db.CourierAddress{}
	}
	a := *addr
	s.shipTo[orderID] = &a
}

// hasShipTo reports whether an order has a delivery address kept.
func (s *OrderService) hasShipTo(orderID uuid.UUID) bool {
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	_, ok := s.shipTo[orderID]
	return ok
}

// shipToCopy is a copy of an order's delivery address, or nil. For the
// seller's "send it now" email, which goes only once the buyer has paid.
func (s *OrderService) shipToCopy(orderID uuid.UUID) *db.CourierAddress {
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	a, ok := s.shipTo[orderID]
	if !ok {
		return nil
	}
	out := *a
	return &out
}

// orderEndedAt is when an order ended (completed, released, refunded or
// cancelled), or false while it is still going.
func orderEndedAt(o *db.Order) (time.Time, bool) {
	switch o.EscrowState {
	case db.EscrowStateCompleted, db.EscrowStateReleasedManual, db.EscrowStateRefunded, db.EscrowStateCancelled:
	default:
		return time.Time{}, false
	}
	switch {
	case o.CompletedAt != nil:
		return *o.CompletedAt, true
	case o.CancelledAt != nil:
		return *o.CancelledAt, true
	}
	return o.UpdatedAt, true
}

// shipToExpired reports whether an order ended more than ShipToKeepAfterEnd ago.
func shipToExpired(o *db.Order, now time.Time) bool {
	ended, ok := orderEndedAt(o)
	return ok && now.Sub(ended) > ShipToKeepAfterEnd
}

// ShipToView answers GET /api/orders/{id}/delivery-address.
type ShipToView struct {
	Address db.CourierAddress `json:"deliveryAddress"`
	// Viewer is who is asking: buyer, seller or staff.
	Viewer string `json:"viewer"`
}

// ShipToFor is an order's delivery address for viewerID. Who may ask is
// exactly who may read the order (GetOrderByID: its buyer, its seller, or an
// admin); anyone else gets the same "forbidden" as for the order. The seller
// sees it only once the buyer has paid. Nobody sees it once the order has
// been over for ShipToKeepAfterEnd.
func (s *OrderService) ShipToFor(ctx context.Context, orderID, viewerID uuid.UUID, now time.Time) (*ShipToView, error) {
	if viewerID == uuid.Nil {
		return nil, errors.New("forbidden: unauthorized access to order")
	}
	order, err := s.GetOrderByID(ctx, orderID, viewerID)
	if err != nil {
		return nil, err
	}
	viewer := "staff"
	switch {
	case order.BuyerID == viewerID:
		viewer = "buyer"
	case order.Listing != nil && order.Listing.SellerID == viewerID:
		viewer = "seller"
	}
	ownCourier := orderNeedsShipTo(order)
	if (!ownCourier && !sellerSendsInstead(order)) || shipToExpired(order, now) {
		return nil, ErrNoShipTo
	}
	if viewer == "seller" && (orderUnpaid(*order) || order.EscrowState == db.EscrowStateCancelled) {
		return nil, ErrShipToNotYet
	}
	// Told to send it only while the sale is on: not once it was refunded or is
	// being cancelled without ever being sent.
	if viewer == "seller" && !ownCourier && order.EscrowState != db.EscrowStateFundsHeld && order.ShippedAt == nil {
		return nil, ErrNoShipTo
	}
	addr := s.shipToCopy(orderID)
	if !ownCourier {
		addr, _ = s.couriers.DeliveryAddress(orderID)
	}
	if addr == nil {
		return nil, ErrNoShipTo
	}
	return &ShipToView{Address: *addr, Viewer: viewer}, nil
}

// SweepShipTo deletes the delivery addresses (the seller's own courier, and
// courier through Scrowpoint) of orders that ended more than
// ShipToKeepAfterEnd ago, and of orders that no longer exist. caseOpen, when
// set, keeps the address of an order with a dispute or appeal still open.
// Returns how many it deleted.
func (s *OrderService) SweepShipTo(now time.Time, caseOpen func(orderID uuid.UUID) bool) int {
	courierIDs := s.couriers.deliveryAddressOrders()
	s.Mu.RLock()
	kept := make([]uuid.UUID, 0, len(s.shipTo)+len(courierIDs))
	for id := range s.shipTo {
		kept = append(kept, id)
	}
	kept = append(kept, courierIDs...)
	var due []uuid.UUID
	for _, id := range kept {
		o, ok := s.OrdersByID[id]
		if !ok || o.DeletedAt != nil || shipToExpired(o, now) {
			due = append(due, id)
		}
	}
	s.Mu.RUnlock()
	n := 0
	for _, id := range due {
		// Asked outside the order lock: the dispute service takes its own.
		if caseOpen != nil && caseOpen(id) {
			continue
		}
		s.Mu.Lock()
		if _, ok := s.shipTo[id]; ok {
			delete(s.shipTo, id)
			n++
		}
		s.Mu.Unlock()
		n += s.couriers.forgetDeliveryAddresses(id)
	}
	return n
}

// ForgetShipToOf deletes the delivery addresses on a user's orders and their
// courier pickup address (their account is being deleted, which needs every
// order settled first).
func (s *OrderService) ForgetShipToOf(userID uuid.UUID) {
	s.Mu.Lock()
	ids := append([]uuid.UUID(nil), s.OrdersByBuyer[userID]...)
	for _, id := range ids {
		delete(s.shipTo, id)
	}
	s.Mu.Unlock()
	s.couriers.forgetDeliveryAddresses(ids...)
	s.couriers.forgetPickupAddress(userID)
}

// OrderCaseOpen reports whether an order has a dispute that isn't resolved
// or an appeal waiting for a decision.
func (s *DisputeService) OrderCaseOpen(orderID uuid.UUID) bool {
	s.Mu.RLock()
	defer s.Mu.RUnlock()
	for id, d := range s.DisputesByID {
		if d.OrderID != orderID {
			continue
		}
		if d.Status != db.DisputeStatusResolved {
			return true
		}
		if a := s.AppealsByDsp[id]; a != nil && a.Status == db.AppealStatusPending {
			return true
		}
	}
	return false
}
