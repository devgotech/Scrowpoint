package services

import (
	"context"
	"errors"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/courier"
	"core-backend/internal/db"
)

func (f *courierFixture) switchOff() {
	f.t.Helper()
	if _, err := f.couriers.SetSwitch(f.ctx, false, uuid.New(), "Ada Admin", time.Now()); err != nil {
		f.t.Fatal(err)
	}
}

// Off: new quotes, new courier checkouts and the seller's courier option are
// refused; the other delivery methods carry on.
func TestCourierSwitchOffRefusesNewOrders(t *testing.T) {
	f := newCourierFixture(t)
	listing := f.courierListing(100000)
	q := f.quote(listing)
	f.switchOff()
	if f.couriers.AcceptingNew() || !f.couriers.Configured() {
		t.Fatal("switch off should stop new orders only")
	}
	if _, err := f.couriers.QuoteForListing(f.ctx, f.buyer.ID, listing.ID, f.address, time.Now()); !errors.Is(err, ErrCourierOff) {
		t.Fatalf("quote while switched off: %v", err)
	}
	// A quote taken before the switch can't be used to check out either.
	var choiceErr *ErrDeliveryChoice
	_, err := f.orders.CreateOrder(f.ctx, f.buyer.ID, CreateOrderInput{ListingID: listing.ID, FulfillmentMethod: db.FulfillmentShipping,
		CourierQuoteID: q.QuoteID, CourierRateID: "RT-GIG"})
	if !errors.As(err, &choiceErr) {
		t.Fatalf("courier checkout while switched off: %v", err)
	}
	// The seller can't newly choose it.
	if _, err := f.listings.UpdateDraft(f.ctx, f.seller.ID, DraftListingInput{DeliveryFeeMode: db.DeliveryFeeCourier,
		DeliveryMethods: []db.FulfillmentMethod{db.FulfillmentShipping}}); !errors.Is(err, ErrCourierOff) {
		t.Fatalf("seller chose courier while switched off: %v", err)
	}
	// Other ways to get it still work.
	other := f.deliveryListing(80000)
	order, err := f.orders.CreateOrder(f.ctx, f.buyer.ID, CreateOrderInput{ListingID: other.ID, FulfillmentMethod: db.FulfillmentPark, DeliveryState: "Oyo"})
	if err != nil || order.Courier != nil {
		t.Fatalf("park order while switched off: %+v, %v", order, err)
	}
	// Back on: quotes work again.
	if _, err := f.couriers.SetSwitch(f.ctx, true, uuid.New(), "Ada Admin", time.Now()); err != nil {
		t.Fatal(err)
	}
	f.quote(listing)
}

// A seller can still edit a live listing that already uses courier while it
// is paused, as long as they don't newly choose it.
func TestCourierSwitchOffDoesNotBlockEditingAnExistingCourierListing(t *testing.T) {
	f := newCourierFixture(t)
	listing := f.courierListing(100000)
	f.switchOff()
	if _, err := f.listings.UpdateListing(f.ctx, f.seller.ID, listing.ID, DraftListingInput{DeliveryFeeMode: db.DeliveryFeeCourier}); errors.Is(err, ErrCourierOff) {
		t.Fatalf("editing a courier listing was blocked: %v", err)
	}
}

// Off: orders already placed keep being booked (including one paid after the
// switch went off), tracked, updated by webhooks and cancelled after refunds.
func TestCourierSwitchOffKeepsBookedOrdersWorking(t *testing.T) {
	f := newCourierFixture(t)
	booked := f.bookedOrder(100000)
	paid := f.courierOrder(100000) // paid, not booked yet
	third := f.courierOrder(100000)
	f.switchOff()

	// Paid just before the switch went off: still booked, by a call and by the sweep.
	if err := f.couriers.BookOrder(f.ctx, paid.ID, time.Now()); err != nil {
		t.Fatalf("booking a paid order while switched off: %v", err)
	}
	if cs := f.storedOrder(paid.ID).Courier; cs.BookingStatus != db.CourierBookingBooked {
		t.Fatalf("courier = %+v", cs)
	}
	if run := f.couriers.Sweep(f.ctx, time.Now()); run.Booked != 1 {
		t.Fatalf("sweep while switched off = %+v", run)
	}
	if cs := f.storedOrder(third.ID).Courier; cs.BookingStatus != db.CourierBookingBooked {
		t.Fatalf("courier = %+v", cs)
	}

	// Webhooks apply.
	if err := f.hook(courier.WebhookEvent{Kind: courier.EventPickedUp, Key: "off-1", ShipmentIDs: []string{f.shipmentOf(booked.ID)}, OccurredAt: time.Now()}); err != nil {
		t.Fatalf("webhook while switched off: %v", err)
	}
	if f.storedOrder(booked.ID).Courier.PickedUpAt == nil {
		t.Fatal("the webhook was not applied while switched off")
	}

	// Tracking refresh reads the provider.
	f.bookedAgo(paid.ID, 3*time.Hour)
	f.provider.mu.Lock()
	f.provider.shipment = courier.Shipment{Status: courier.StatusBooked, TrackingNumber: "GIG-OFF"}
	f.provider.mu.Unlock()
	f.couriers.RefreshTracking(f.ctx, paid.ID, time.Now())
	if cs := f.storedOrder(paid.ID).Courier; cs.TrackingNo != "GIG-OFF" {
		t.Fatalf("tracking not refreshed while switched off: %+v", cs)
	}

	// A refund still cancels the label.
	if _, err := f.escrow.RefundBuyer(f.ctx, third.ID, "test"); err != nil {
		t.Fatal(err)
	}
	if run := f.couriers.Sweep(f.ctx, time.Now()); run.Cancelled != 1 || atomic.LoadInt32(&f.provider.cancelled) != 1 {
		t.Fatalf("label not cancelled while switched off: %+v", run)
	}
}

// Payment confirmed after the switch went off still starts the booking.
func TestCourierSwitchOffStillBooksAnOrderPaidAfterwards(t *testing.T) {
	f := newCourierFixture(t)
	f.couriers.SetAutoBook(true)
	listing := f.courierListing(100000)
	q := f.quote(listing)
	order, err := f.orders.CreateOrder(f.ctx, f.buyer.ID, CreateOrderInput{ListingID: listing.ID, FulfillmentMethod: db.FulfillmentShipping,
		CourierQuoteID: q.QuoteID, CourierRateID: "RT-GIG"})
	if err != nil {
		t.Fatal(err)
	}
	f.switchOff()
	if _, err := f.escrow.FundEscrow(f.ctx, order.ID, f.buyer.ID, db.PaymentMethodCard, "SP-CHG-late"); err != nil {
		t.Fatal(err)
	}
	f.couriers.OrderFunded(order.ID)
	f.couriers.Wait()
	if cs := f.storedOrder(order.ID).Courier; cs.BookingStatus != db.CourierBookingBooked {
		t.Fatalf("an order paid after the switch went off was not booked: %+v", cs)
	}
}

// Not configured: off whatever the switch says, and the switch can't turn it on.
func TestCourierNotConfiguredIsOffWhateverTheSwitchSays(t *testing.T) {
	f := newMoneyFixture(t, "sk_test_x")
	off := NewCourierService(nil, f.orders, f.auth)
	if _, err := off.SetSwitch(f.ctx, true, uuid.New(), "Ada Admin", time.Now()); !errors.Is(err, ErrCourierNotConfigured) {
		t.Fatalf("switch on without a provider: %v", err)
	}
	if v := off.SwitchView(); v.Configured || v.Enabled || off.AcceptingNew() {
		t.Fatalf("view = %+v", v)
	}
	// Even a saved "on" from earlier doesn't turn it on.
	off.restoreState(courierState{Switch: &courierSwitch{Off: false, At: timePtr(time.Now())}})
	if off.AcceptingNew() || off.SwitchView().Enabled {
		t.Fatal("accepting new orders with no provider")
	}
}

func TestCourierSwitchRecordsWhoAndWhen(t *testing.T) {
	f := newCourierFixture(t)
	if v := f.couriers.SwitchView(); !v.SwitchOn || !v.Enabled || v.ChangedAt != nil {
		t.Fatalf("fresh view = %+v", v)
	}
	at := time.Date(2026, 12, 17, 9, 0, 0, 0, time.UTC)
	v, err := f.couriers.SetSwitch(f.ctx, false, uuid.New(), "Ada Admin", at)
	if err != nil || v.SwitchOn || v.Enabled || v.ChangedBy != "Ada Admin" || v.ChangedAt == nil || !v.ChangedAt.Equal(at) {
		t.Fatalf("view = %+v, %v", v, err)
	}
}

// A switch that can't be saved doesn't change.
func TestCourierSwitchIsNotChangedWhenItCannotBeSaved(t *testing.T) {
	f := newCourierFixture(t)
	f.couriers.SetCheckpoint(func(context.Context) error { return errors.New("db down") })
	if _, err := f.couriers.SetSwitch(f.ctx, false, uuid.New(), "Ada Admin", time.Now()); err == nil {
		t.Fatal("expected an error")
	}
	if !f.couriers.AcceptingNew() {
		t.Fatal("the switch changed though it was not saved")
	}
}

// The switch survives a restart and a redeploy.
func TestCourierSwitchSurvivesARestart(t *testing.T) {
	f := newCourierFixture(t)
	by := uuid.New()
	at := time.Date(2026, 12, 17, 9, 0, 0, 0, time.UTC)
	if _, err := f.couriers.SetSwitch(f.ctx, false, by, "Ada Admin", at); err != nil {
		t.Fatal(err)
	}
	saved := PersistentServices{
		Auth: f.auth, Listings: f.listings, Orders: f.orders, Escrow: f.escrow, Payments: f.payments,
		Disputes: NewDisputeService(f.orders, f.escrow, f.auth), KYC: NewKYCService(f.auth, NewSmileIDClient("", "")),
		Moderation: NewModerationService(f.auth, nil, f.orders, nil), Notifications: NewNotificationService(),
		Waitlist: NewWaitlistService(), Support: NewSupportService(), Couriers: f.couriers,
	}
	states, err := saved.Export()
	if err != nil {
		t.Fatal(err)
	}
	auth := NewAuthService()
	listings := NewListingService(auth)
	orders := NewOrderService(listings, auth)
	escrow := NewEscrowService(orders, auth)
	payments := NewPaymentService("sk_test_fake", escrow, orders, auth)
	disputes := NewDisputeService(orders, escrow, auth)
	couriers := NewCourierService(f.provider, orders, auth)
	restored := PersistentServices{
		Auth: auth, Listings: listings, Orders: orders, Escrow: escrow, Payments: payments, Disputes: disputes,
		KYC: NewKYCService(auth, NewSmileIDClient("", "")), Moderation: NewModerationService(auth, disputes, orders, nil),
		Notifications: NewNotificationService(), Waitlist: NewWaitlistService(), Support: NewSupportService(), Couriers: couriers,
	}
	if err := restored.Restore(states); err != nil {
		t.Fatal(err)
	}
	v := couriers.SwitchView()
	if v.SwitchOn || v.Enabled || v.ChangedBy != "Ada Admin" || v.ChangedAt == nil || !v.ChangedAt.Equal(at) || !v.Configured {
		t.Fatalf("restored view = %+v", v)
	}
}

// A draft already set to courier can be edited while paused, but not published.
func TestCourierSwitchOffStillBlocksPublishingACourierDraft(t *testing.T) {
	f := newCourierFixture(t)
	if _, err := f.listings.UpdateDraft(f.ctx, f.seller.ID, DraftListingInput{DeliveryFeeMode: db.DeliveryFeeCourier,
		DeliveryMethods: []db.FulfillmentMethod{db.FulfillmentShipping}}); err != nil {
		t.Fatal(err)
	}
	f.switchOff()
	if _, err := f.listings.UpdateDraft(f.ctx, f.seller.ID, DraftListingInput{DeliveryFeeMode: db.DeliveryFeeCourier, LocationCity: "Ikeja"}); errors.Is(err, ErrCourierOff) {
		t.Fatalf("editing an unchanged courier draft was blocked: %v", err)
	}
	if err := f.listings.checkCourierChoice(f.seller.ID, db.DeliveryFeeCourier); !errors.Is(err, ErrCourierOff) {
		t.Fatalf("publish check while switched off: %v", err)
	}
}
