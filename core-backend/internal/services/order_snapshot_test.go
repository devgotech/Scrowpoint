package services

import (
	"context"
	"encoding/json"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// snapshotFixture is a live listing with every fact set, and a buyer.
func snapshotFixture(t *testing.T) (coverageFixture, *PaymentService) {
	t.Helper()
	f := newCoverageFixture(t)
	payments, _ := newCancelPayments(t, f)
	// Free the listing the fixture's own order locked.
	if _, err := payments.CancelUnpaidOrder(context.Background(), f.order.ID, f.buyer.ID); err != nil {
		t.Fatalf("cancel fixture order: %v", err)
	}
	f.listings.Mu.Lock()
	l := f.listing
	l.Category, l.Brand, l.Model, l.Storage, l.Color = "smartphone", "Apple", "iPhone 13", "128GB", "Blue"
	l.Condition, l.BatteryHealth, l.Description = db.ConditionGood, 88, "Clean phone"
	l.Origin, l.WarrantyUntil = "nigeria_used", "2027-03"
	l.Faults, l.Repairs, l.InTheBox = []string{"scratched_screen"}, []string{"battery_replaced"}, []string{"charger", "box"}
	l.Specs = map[string]string{"ram": "6"}
	l.IMEI, l.IMEILast4 = "356938035643809", "3809"
	f.listings.MediaByListing[l.ID] = []*db.ListingMedia{
		{ID: uuid.New(), ListingID: l.ID, MediaURL: "https://media.example/b.jpg", MediaType: "image", SortOrder: 2},
		{ID: uuid.New(), ListingID: l.ID, MediaURL: "https://media.example/a.jpg", MediaType: "image", SortOrder: 1},
		{ID: uuid.New(), ListingID: l.ID, MediaURL: "https://media.example/v.mp4", MediaType: "video", SortOrder: 0},
	}
	f.listings.Mu.Unlock()
	return f, payments
}

func TestOrderKeepsASnapshotOfTheListing(t *testing.T) {
	ctx := context.Background()
	f, payments := snapshotFixture(t)

	order, err := f.orders.CreateOrder(ctx, f.buyer.ID, CreateOrderInput{ListingID: f.listing.ID, DeliveryAddress: testShipTo()})
	if err != nil {
		t.Fatalf("CreateOrder: %v", err)
	}
	snap := order.ListingSnapshot
	if snap == nil {
		t.Fatal("order has no listing snapshot")
	}
	if snap.Brand != "Apple" || snap.Model != "iPhone 13" || snap.Storage != "128GB" || snap.Condition != db.ConditionGood ||
		snap.BatteryHealth != 88 || snap.Origin != "nigeria_used" || snap.WarrantyUntil != "2027-03" ||
		snap.Description != "Clean phone" || snap.Color != "Blue" || snap.Price != 200000 || snap.Currency != "NGN" {
		t.Fatalf("snapshot facts = %+v", snap)
	}
	if !reflect.DeepEqual(snap.Faults, []string{"scratched_screen"}) || !reflect.DeepEqual(snap.InTheBox, []string{"charger", "box"}) ||
		!reflect.DeepEqual(snap.Repairs, []string{"battery_replaced"}) || snap.Specs["ram"] != "6" {
		t.Fatalf("snapshot lists = %+v", snap)
	}
	if want := []string{"https://media.example/a.jpg", "https://media.example/b.jpg"}; !reflect.DeepEqual(snap.Photos, want) {
		t.Fatalf("photos = %v, want %v (ordered, no video)", snap.Photos, want)
	}
	if snap.TakenAt.IsZero() {
		t.Error("TakenAt not set")
	}

	// The full IMEI is never in the snapshot, in memory or as JSON.
	if snap.IMEILast4 != "3809" {
		t.Errorf("IMEILast4 = %q", snap.IMEILast4)
	}
	raw, _ := json.Marshal(order)
	if strings.Contains(string(raw), "356938035643809") {
		t.Error("the full IMEI is in the order JSON")
	}

	// The seller edits the listing after the buyer cancels: the snapshot stays.
	if _, err := payments.CancelUnpaidOrder(ctx, order.ID, f.buyer.ID); err != nil {
		t.Fatalf("cancel: %v", err)
	}
	if f.listing.Status != db.ListingLive {
		t.Fatalf("listing status = %s, want live", f.listing.Status)
	}
	if _, err := f.listings.UpdateListing(ctx, f.seller.ID, f.listing.ID, DraftListingInput{Description: "Totally different", Price: 1000}); err != nil {
		t.Fatalf("UpdateListing: %v", err)
	}
	f.listings.Mu.Lock()
	f.listing.Faults[0] = "cracked_back"
	f.listing.Specs["ram"] = "99"
	f.listings.Mu.Unlock()

	got, err := f.orders.GetOrderByID(ctx, order.ID, f.buyer.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Listing == nil || got.Listing.Description != "Totally different" {
		t.Fatalf("live listing = %+v, want the edit visible there", got.Listing)
	}
	s := got.ListingSnapshot
	if s == nil || s.Description != "Clean phone" || s.Price != 200000 || s.Faults[0] != "scratched_screen" || s.Specs["ram"] != "6" {
		t.Fatalf("snapshot changed with the listing: %+v", s)
	}
}

func TestListingSnapshotSurvivesSaveAndLoad(t *testing.T) {
	ctx := context.Background()
	f, _ := snapshotFixture(t)
	order, err := f.orders.CreateOrder(ctx, f.buyer.ID, CreateOrderInput{ListingID: f.listing.ID, DeliveryAddress: testShipTo()})
	if err != nil {
		t.Fatal(err)
	}
	// An older order, made before snapshots, stays nil.
	oldID := uuid.New()
	f.orders.Mu.Lock()
	f.orders.OrdersByID[oldID] = &db.Order{ID: oldID, BuyerID: f.buyer.ID, ListingID: f.listing.ID}
	f.orders.Mu.Unlock()

	disputes1 := NewDisputeService(f.orders, f.escrow, f.auth)
	kyc1 := NewKYCService(f.auth, NewSmileIDClient("", ""))
	first := PersistentServices{Auth: f.auth, Listings: f.listings, Orders: f.orders, Escrow: f.escrow,
		Payments: NewPaymentService("s", f.escrow, f.orders, f.auth), Disputes: disputes1, KYC: kyc1,
		Moderation: NewModerationService(f.auth, disputes1, f.orders, kyc1), Notifications: NewNotificationService(),
		Waitlist: NewWaitlistService(), Support: NewSupportService()}
	states, err := first.Export()
	if err != nil {
		t.Fatal(err)
	}

	auth2 := NewAuthService()
	listings2 := NewListingService(auth2)
	orders2 := NewOrderService(listings2, auth2)
	escrow2 := NewEscrowService(orders2, auth2)
	second := PersistentServices{Auth: auth2, Listings: listings2, Orders: orders2, Escrow: escrow2,
		Payments: NewPaymentService("s", escrow2, orders2, auth2), Disputes: NewDisputeService(orders2, escrow2, auth2),
		KYC: NewKYCService(auth2, NewSmileIDClient("", "")), Notifications: NewNotificationService(),
		Waitlist: NewWaitlistService(), Support: NewSupportService()}
	second.Moderation = NewModerationService(auth2, second.Disputes, orders2, second.KYC)
	if err := second.Restore(states); err != nil {
		t.Fatal(err)
	}

	got := orders2.OrdersByID[order.ID]
	if got == nil || got.ListingSnapshot == nil {
		t.Fatalf("restored order lost its snapshot: %+v", got)
	}
	want := *order.ListingSnapshot
	restored := *got.ListingSnapshot
	// Compare the time as an instant: after a save and load it can come back
	// with a different *time.Location (UTC instead of Local, as on CI), which
	// reflect.DeepEqual counts as different even though it's the same moment.
	if !restored.TakenAt.Equal(want.TakenAt) {
		t.Errorf("restored TakenAt = %v, want %v", restored.TakenAt, want.TakenAt)
	}
	restored.TakenAt, want.TakenAt = time.Time{}, time.Time{}
	if !reflect.DeepEqual(restored, want) {
		t.Errorf("restored snapshot = %+v, want %+v", restored, want)
	}
	if orders2.OrdersByID[oldID].ListingSnapshot != nil {
		t.Error("an older order grew a snapshot")
	}
}

func TestDisputeCaseCarriesTheListingSnapshot(t *testing.T) {
	ctx := context.Background()
	service, order, buyerID := newDisputeServiceFixture(db.EscrowStateInspectionPeriod)
	adminID := uuid.New()
	service.authService.UsersByID[adminID] = &db.User{ID: adminID, Name: "Staff", Role: db.RoleAdmin}
	service.authService.UsersByID[buyerID] = &db.User{ID: buyerID, Name: "Ada Obi", Role: db.RoleBuyer}
	dispute, err := service.OpenDispute(ctx, buyerID, OpenDisputeInput{OrderID: order.ID, IssueType: "not_as_described", Notes: "x"})
	if err != nil {
		t.Fatal(err)
	}

	c, err := service.Case(ctx, dispute.ID, adminID, db.RoleAdmin)
	if err != nil {
		t.Fatal(err)
	}
	if c.ListingSnapshot != nil {
		t.Fatal("an order with no snapshot should give the case none")
	}

	order.ListingSnapshot = db.NewListingSnapshot(&db.Listing{Brand: "Apple", Model: "iPhone 13", IMEI: "356938035643809"}, order.CreatedAt)
	c, err = service.Case(ctx, dispute.ID, adminID, db.RoleAdmin)
	if err != nil {
		t.Fatal(err)
	}
	if c.ListingSnapshot == nil || c.ListingSnapshot.Brand != "Apple" || c.ListingSnapshot.IMEILast4 != "3809" {
		t.Fatalf("case snapshot = %+v", c.ListingSnapshot)
	}
	raw, _ := json.Marshal(c)
	if !strings.Contains(string(raw), `"listingSnapshot"`) || strings.Contains(string(raw), "356938035643809") {
		t.Errorf("case JSON = %s", raw)
	}
}
