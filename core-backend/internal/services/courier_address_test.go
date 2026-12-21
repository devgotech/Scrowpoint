package services

import (
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// When Scrowpoint can't book the courier the seller sends it themselves, so
// they (and nobody new) can see where. A booked courier keeps it from them.
func TestSellerSeesTheAddressOnlyWhenTheBookingFailed(t *testing.T) {
	f := newCourierFixture(t)
	booked := f.bookedOrder(200000)
	if _, err := f.orders.ShipToFor(f.ctx, booked.ID, f.seller.ID, time.Now()); !errors.Is(err, ErrNoShipTo) {
		t.Fatalf("booked courier: seller got %v, want ErrNoShipTo", err)
	}

	f.provider.bookErr = errors.New("insufficient wallet balance")
	order := f.courierOrder(210000)
	if _, err := f.orders.ShipToFor(f.ctx, order.ID, f.seller.ID, time.Now()); !errors.Is(err, ErrNoShipTo) {
		t.Fatalf("not booked yet: seller got %v, want ErrNoShipTo", err)
	}
	_ = f.couriers.BookOrder(f.ctx, order.ID, time.Now())
	view, err := f.orders.ShipToFor(f.ctx, order.ID, f.seller.ID, time.Now())
	if err != nil || view.Viewer != "seller" || view.Address.Street != f.address.Street || view.Address.Name != f.address.Name {
		t.Fatalf("failed booking: seller got %+v, %v", view, err)
	}
	if _, err := f.orders.ShipToFor(f.ctx, order.ID, uuid.New(), time.Now()); err == nil {
		t.Fatal("a stranger read the delivery address")
	}

	change := func(id uuid.UUID, fn func(o *db.Order)) {
		f.orders.Mu.Lock()
		defer f.orders.Mu.Unlock()
		o := f.orders.OrdersByID[id]
		cs := *o.Courier
		o.Courier = &cs
		fn(o)
	}
	sellerSees := func(id uuid.UUID) bool {
		_, err := f.orders.ShipToFor(f.ctx, id, f.seller.ID, time.Now())
		return err == nil
	}
	now := time.Now()
	change(booked.ID, func(o *db.Order) { o.Courier.BookingStatus = db.CourierBookingCancelled })
	if !sellerSees(booked.ID) {
		t.Fatal("the courier cancelled and the seller can't see where to send it")
	}
	change(booked.ID, func(o *db.Order) {
		o.Courier.BookingStatus, o.Courier.PickupFailedAt = db.CourierBookingBooked, &now
	})
	if !sellerSees(booked.ID) {
		t.Fatal("the pickup failed and the seller can't see where to send it")
	}
	change(booked.ID, func(o *db.Order) { o.Courier.PickedUpAt = &now })
	if sellerSees(booked.ID) {
		t.Fatal("the courier has it but the seller sees the address")
	}
	change(order.ID, func(o *db.Order) { o.EscrowState = db.EscrowStateRefunded })
	if sellerSees(order.ID) {
		t.Fatal("refunded without being sent, but the seller sees the address")
	}
}

// Courier addresses go on the same schedule as the seller's own courier's:
// 14 days after the order ends, later while a case is open.
func TestCourierAddressesAreDeletedAfterTheOrderEnds(t *testing.T) {
	f := newCourierFixture(t)
	order := f.bookedOrder(200000)
	later := time.Now().Add(ShipToKeepAfterEnd + time.Hour)
	if n := f.orders.SweepShipTo(later, nil); n != 0 {
		t.Fatalf("swept %d addresses of an order still going", n)
	}
	ended := time.Now()
	f.orders.Mu.Lock()
	o := f.orders.OrdersByID[order.ID]
	o.EscrowState, o.CompletedAt = db.EscrowStateCompleted, &ended
	f.orders.Mu.Unlock()
	if n := f.orders.SweepShipTo(ended.Add(ShipToKeepAfterEnd-time.Hour), nil); n != 0 {
		t.Fatalf("swept %d addresses too early", n)
	}
	if n := f.orders.SweepShipTo(later, func(uuid.UUID) bool { return true }); n != 0 {
		t.Fatalf("swept %d addresses with a case open", n)
	}
	if n := f.orders.SweepShipTo(later, func(uuid.UUID) bool { return false }); n != 1 {
		t.Fatalf("swept %d addresses, want 1", n)
	}
	if _, ok := f.couriers.DeliveryAddress(order.ID); ok {
		t.Fatal("the courier address is still kept")
	}
	if _, ok := f.couriers.PickupAddress(f.seller.ID); !ok {
		t.Fatal("the seller's pickup address went too")
	}
}

func TestClosingAnAccountDeletesItsCourierAddresses(t *testing.T) {
	f := newCourierFixture(t)
	order := f.bookedOrder(200000)
	f.orders.ForgetShipToOf(f.seller.ID)
	if _, ok := f.couriers.PickupAddress(f.seller.ID); ok {
		t.Fatal("the pickup address is still kept")
	}
	if _, ok := f.couriers.DeliveryAddress(order.ID); !ok {
		t.Fatal("the seller leaving deleted the buyer's address")
	}
	f.orders.ForgetShipToOf(f.buyer.ID)
	if _, ok := f.couriers.DeliveryAddress(order.ID); ok {
		t.Fatal("the delivery address is still kept")
	}
}
