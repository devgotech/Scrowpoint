package services

import (
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// deliveryListing is a live listing from Lagos that takes courier, park and
// in-person delivery, with a ₦3,000 / ₦6,000 delivery fee paid at checkout.
func (f *moneyFixture) deliveryListing(price float64) *db.Listing {
	f.t.Helper()
	listing := &db.Listing{ID: uuid.New(), SellerID: f.seller.ID, Brand: "Apple", Model: "iPhone", Price: price, Currency: "NGN",
		Status: db.ListingLive, LocationCity: "Ikeja", LocationState: "Lagos State",
		DeliveryMethods:      []db.FulfillmentMethod{db.FulfillmentShipping, db.FulfillmentPark, db.FulfillmentLocalHandoff},
		DeliveryFeeMode:      db.DeliveryFeeAtCheckout,
		DeliveryFeeSameState: 3000, DeliveryFeeOtherState: 6000,
		CreatedAt: time.Now(), UpdatedAt: time.Now()}
	f.listings.Mu.Lock()
	f.listings.ListingsByID[listing.ID] = listing
	f.listings.Mu.Unlock()
	return listing
}

func TestDeliveryFeeIsPricedByMethodAndState(t *testing.T) {
	f := newMoneyFixture(t, "sk_test_x")
	listing := f.deliveryListing(100000)

	// Without the buyer's state the fee can't be known yet, so the preview
	// leaves it out.
	q, err := f.orders.GetQuoteForListing(f.ctx, listing.ID, DeliveryChoice{})
	if err != nil || q.DeliveryFee != 0 || q.FulfillmentMethod != db.FulfillmentShipping {
		t.Fatalf("quote without state = %+v, %v", q, err)
	}
	q, err = f.orders.GetQuoteForListing(f.ctx, listing.ID, DeliveryChoice{Method: db.FulfillmentPark, State: "lagos"})
	if err != nil || q.DeliveryFee != 3000 {
		t.Fatalf("Lagos park quote = %+v, %v", q, err)
	}
	// The escrow fee is on the item only; the processing fee covers delivery.
	if q.PlatformFee != 5000 || q.TotalDue != db.RoundToKobo(100000+3000+5000+q.GatewayFee) ||
		q.GatewayFee != db.PaystackFee(108000, "NGN") {
		t.Fatalf("Lagos quote fees = %+v", q)
	}
	q, _ = f.orders.GetQuoteForListing(f.ctx, listing.ID, DeliveryChoice{Method: db.FulfillmentShipping, State: "Oyo"})
	if q.DeliveryFee != 6000 {
		t.Fatalf("Oyo quote delivery fee = %v, want 6000", q.DeliveryFee)
	}
	q, _ = f.orders.GetQuoteForListing(f.ctx, listing.ID, DeliveryChoice{Method: db.FulfillmentLocalHandoff})
	if q.DeliveryFee != 0 || q.DeliveryFeeMode != "" {
		t.Fatalf("in-person quote = %+v, want no delivery fee", q)
	}

	// Checkout needs the state.
	var choiceErr *ErrDeliveryChoice
	if _, err := f.orders.CreateOrder(f.ctx, f.buyer.ID, CreateOrderInput{ListingID: listing.ID, FulfillmentMethod: db.FulfillmentPark}); !errors.As(err, &choiceErr) {
		t.Fatalf("order without state = %v, want a delivery choice error", err)
	}
	order, err := f.orders.CreateOrder(f.ctx, f.buyer.ID, CreateOrderInput{ListingID: listing.ID, FulfillmentMethod: db.FulfillmentPark, DeliveryState: "Oyo"})
	if err != nil {
		t.Fatal(err)
	}
	want := db.WithPaymentFee(db.EscrowQuote{ItemPrice: 100000, DeliveryFee: 6000, PlatformFee: 5000, Currency: "NGN"})
	if order.DeliveryFee != 6000 || order.DeliveryState != "Oyo" || order.FulfillmentMethod != db.FulfillmentPark ||
		order.DeliveryFeeMode != db.DeliveryFeeAtCheckout || order.TotalAmount != want.TotalDue {
		t.Fatalf("order = fee %v state %q method %q mode %q total %v, want total %v",
			order.DeliveryFee, order.DeliveryState, order.FulfillmentMethod, order.DeliveryFeeMode, order.TotalAmount, want.TotalDue)
	}
	if got := OrderQuote(*order); got.DeliveryFee != 6000 || got.TotalDue != order.TotalAmount {
		t.Fatalf("stored order quote = %+v", got)
	}

	// The same choice carries on with the unpaid order; a different one
	// can't change its price.
	again, err := f.orders.CreateOrder(f.ctx, f.buyer.ID, CreateOrderInput{ListingID: listing.ID, FulfillmentMethod: db.FulfillmentPark, DeliveryState: "Oyo"})
	if err != nil || again.ID != order.ID {
		t.Fatalf("same choice again = %v, %v; want the same order", again, err)
	}
	if _, err := f.orders.CreateOrder(f.ctx, f.buyer.ID, CreateOrderInput{ListingID: listing.ID, FulfillmentMethod: db.FulfillmentShipping, DeliveryAddress: testShipToIn("Lagos")}); !errors.As(err, &choiceErr) {
		t.Fatalf("different choice on an unpaid order = %v, want a delivery choice error", err)
	}
}

func TestDeliveryMethodMustBeOffered(t *testing.T) {
	f := newMoneyFixture(t, "sk_test_x")
	listing := f.deliveryListing(100000)
	f.listings.Mu.Lock()
	listing.DeliveryMethods = []db.FulfillmentMethod{db.FulfillmentShipping}
	listing.DeliveryFeeMode = db.DeliveryFeeOnCollection
	f.listings.Mu.Unlock()

	var choiceErr *ErrDeliveryChoice
	if _, err := f.orders.CreateOrder(f.ctx, f.buyer.ID, CreateOrderInput{ListingID: listing.ID, FulfillmentMethod: db.FulfillmentPark}); !errors.As(err, &choiceErr) {
		t.Fatalf("park on a courier-only listing = %v, want a delivery choice error", err)
	}
	if _, err := f.orders.CreateOrder(f.ctx, f.buyer.ID, CreateOrderInput{ListingID: listing.ID, FulfillmentMethod: "drone"}); !errors.As(err, &choiceErr) {
		t.Fatalf("unknown method = %v, want a delivery choice error", err)
	}
	// Paid on collection: no state needed and nothing extra at checkout.
	order, err := f.orders.CreateOrder(f.ctx, f.buyer.ID, CreateOrderInput{ListingID: listing.ID, DeliveryAddress: testShipTo()})
	if err != nil || order.DeliveryFee != 0 || order.DeliveryFeeMode != db.DeliveryFeeOnCollection || order.FulfillmentMethod != db.FulfillmentShipping {
		t.Fatalf("on-collection order = %+v, %v", order, err)
	}
}

// paidOrderWithDelivery is paidOrder with a delivery fee paid at checkout.
func (f *moneyFixture) paidOrderWithDelivery(price, delivery float64) *db.Order {
	f.t.Helper()
	listing := &db.Listing{ID: uuid.New(), SellerID: f.seller.ID, Brand: "Apple", Model: "iPhone", Price: price, Currency: "NGN", Status: db.ListingLocked}
	f.listings.ListingsByID[listing.ID] = listing
	base, _ := db.CalculateEscrowQuote(price, "NGN")
	base.DeliveryFee = delivery
	quote := db.WithPaymentFee(base)
	now := time.Now()
	order := &db.Order{ID: uuid.New(), ListingID: listing.ID, BuyerID: f.buyer.ID, EscrowState: db.EscrowStateCreated,
		ItemPrice: price, DeliveryFee: delivery, DeliveryFeeMode: db.DeliveryFeeAtCheckout, PlatformFee: quote.PlatformFee,
		GatewayFee: quote.GatewayFee, TotalAmount: quote.TotalDue, Currency: "NGN", Listing: listing, CreatedAt: now, UpdatedAt: now}
	f.orders.Mu.Lock()
	f.orders.OrdersByID[order.ID] = order
	f.orders.OrdersByBuyer[f.buyer.ID] = append(f.orders.OrdersByBuyer[f.buyer.ID], order.ID)
	f.orders.OrdersBySeller[f.seller.ID] = append(f.orders.OrdersBySeller[f.seller.ID], order.ID)
	f.orders.Mu.Unlock()
	if _, err := f.escrow.FundEscrow(f.ctx, order.ID, f.buyer.ID, db.PaymentMethodCard, "SP-CHG-"+order.ID.String()[:8]); err != nil {
		f.t.Fatal(err)
	}
	return order
}

func TestDeliveryFeeGoesWithTheItem(t *testing.T) {
	f := newMoneyFixture(t, "sk_test_x")

	// Released: the seller gets the item price and the delivery fee.
	released := f.paidOrderWithDelivery(100000, 4000)
	f.release(released)
	if got := f.orders.OrdersByID[released.ID].SellerPayoutAmount; got != 104000 {
		t.Fatalf("payout = %v, want 104000", got)
	}

	// Refunded (escrow fee kept): the buyer gets the item and delivery back.
	refunded := f.paidOrderWithDelivery(100000, 4000)
	if _, err := f.escrow.RefundBuyer(f.ctx, refunded.ID, "not as described"); err != nil {
		t.Fatal(err)
	}
	if got := f.orders.OrdersByID[refunded.ID].BuyerRefundAmount; got != 104000 {
		t.Fatalf("refund = %v, want 104000", got)
	}

	// Never sent: everything back.
	never := f.paidOrderWithDelivery(100000, 4000)
	if _, err := f.escrow.RefundBuyerWithFee(f.ctx, never.ID, true, "never shipped"); err != nil {
		t.Fatal(err)
	}
	if got := f.orders.OrdersByID[never.ID].BuyerRefundAmount; got != never.TotalAmount {
		t.Fatalf("full refund = %v, want %v", got, never.TotalAmount)
	}

	// Partial refund: the buyer keeps the phone and gets the amount back; the
	// seller gets the rest of the item price and keeps the delivery fee. Our
	// fees aren't refunded.
	split := f.paidOrderWithDelivery(100000, 4000)
	f.orders.Mu.Lock()
	f.orders.OrdersByID[split.ID].EscrowState = db.EscrowStateDisputed
	f.orders.Mu.Unlock()
	if _, err := f.escrow.RefundPart(f.ctx, split.ID, 100000, false, "too much"); err == nil {
		t.Fatal("refunded the whole item price as a partial refund")
	}
	got, err := f.escrow.RefundPart(f.ctx, split.ID, 30000, false, "damaged in delivery")
	if err != nil {
		t.Fatal(err)
	}
	if got.SellerPayoutAmount != 74000 || got.BuyerRefundAmount != 30000 || got.RefundIncludesFee || got.RefundAgreed {
		t.Fatalf("partial refund: seller %v buyer %v fee %v agreed %v", got.SellerPayoutAmount, got.BuyerRefundAmount, got.RefundIncludesFee, got.RefundAgreed)
	}
}

func TestParkDeliveryNeedsParkAndDriver(t *testing.T) {
	f := newMoneyFixture(t, "sk_test_x")
	order := f.paidOrderWithDelivery(100000, 3000)
	f.orders.Mu.Lock()
	f.orders.OrdersByID[order.ID].FulfillmentMethod = db.FulfillmentPark
	f.orders.Mu.Unlock()
	photo := []string{ShippingProofFolder + "/" + f.seller.ID.String() + "/" + uuid.NewString() + ".jpg"}

	var proofErr *ShipmentProofError
	if _, err := f.escrow.TransitionToInTransit(f.ctx, order.ID, f.seller.ID, "", "", ShipmentProof{PackingPhotoKeys: photo}); !errors.As(err, &proofErr) {
		t.Fatalf("park delivery without details = %v, want a proof error", err)
	}
	bad := &ParkDetails{DepartPark: "Jibowu", ArrivalPark: "Iwo Road", DriverName: "Musa", DriverPhone: "12345"}
	if _, err := f.escrow.TransitionToInTransit(f.ctx, order.ID, f.seller.ID, "", "", ShipmentProof{PackingPhotoKeys: photo, Park: bad}); !errors.As(err, &proofErr) {
		t.Fatalf("bad driver phone = %v, want a proof error", err)
	}
	good := &ParkDetails{DepartPark: " Jibowu  park ", ArrivalPark: "Iwo Road, Ibadan", DriverName: "Musa Bello", DriverPhone: "+234 803-123-4567"}
	sent, err := f.escrow.TransitionToInTransit(f.ctx, order.ID, f.seller.ID, "WB-88", "", ShipmentProof{PackingPhotoKeys: photo, Park: good})
	if err != nil {
		t.Fatal(err)
	}
	if sent.Park == nil || sent.Park.DepartPark != "Jibowu park" || sent.Park.DriverPhone != "08031234567" ||
		sent.TrackingCarrier != "Park delivery" || sent.TrackingNumber != "WB-88" || sent.EscrowState != db.EscrowStateInTransit {
		t.Fatalf("sent = park %+v carrier %q tracking %q state %q", sent.Park, sent.TrackingCarrier, sent.TrackingNumber, sent.EscrowState)
	}
}

func TestCourierDeliveryStillNeedsTracking(t *testing.T) {
	f := newMoneyFixture(t, "sk_test_x")
	order := f.paidOrderWithDelivery(100000, 0)
	photo := []string{ShippingProofFolder + "/" + f.seller.ID.String() + "/" + uuid.NewString() + ".jpg"}
	var proofErr *ShipmentProofError
	if _, err := f.escrow.TransitionToInTransit(f.ctx, order.ID, f.seller.ID, "", "GIG", ShipmentProof{PackingPhotoKeys: photo}); !errors.As(err, &proofErr) {
		t.Fatalf("courier without tracking = %v, want a proof error", err)
	}
	if _, err := f.escrow.TransitionToInTransit(f.ctx, order.ID, f.seller.ID, "GIG-123", "GIG", ShipmentProof{PackingPhotoKeys: photo}); err != nil {
		t.Fatal(err)
	}
}

func TestNigerianMobile(t *testing.T) {
	for in, want := range map[string]string{
		"08031234567": "08031234567", "+2348031234567": "08031234567", "234 803 123 4567": "08031234567",
		"0703-123-4567": "07031234567", "(0803) 123 4567": "08031234567",
		"0603123456": "", "08031234": "", "0803123456a": "", "+44 20 7946 0958": "",
	} {
		got, ok := NigerianMobile(in)
		if (want == "") == ok || got != want {
			t.Errorf("NigerianMobile(%q) = %q, %v; want %q", in, got, ok, want)
		}
	}
}

func TestSameState(t *testing.T) {
	for _, c := range []struct {
		a, b string
		want bool
	}{
		{"Lagos State", "lagos", true}, {"FCT", "Abuja", true}, {"Oyo", "Ogun", false}, {"", "", false}, {" Kano State ", "KANO", true},
	} {
		if got := db.SameState(c.a, c.b); got != c.want {
			t.Errorf("SameState(%q, %q) = %v", c.a, c.b, got)
		}
	}
}

func TestListingDeliverySettings(t *testing.T) {
	l := &db.Listing{}
	if err := applyDelivery(l, DraftListingInput{DeliveryMethods: []db.FulfillmentMethod{"drone"}}); err == nil {
		t.Fatal("unknown method accepted")
	}
	if err := applyDelivery(l, DraftListingInput{DeliveryMethods: []db.FulfillmentMethod{}}); err == nil {
		t.Fatal("no methods accepted")
	}
	tooMuch := db.MaxDeliveryFee + 1
	if err := applyDelivery(l, DraftListingInput{DeliveryFeeSameState: &tooMuch}); err == nil {
		t.Fatal("fee above the cap accepted")
	}
	if err := applyDelivery(l, DraftListingInput{DeliveryFeeMode: "maybe"}); err == nil {
		t.Fatal("unknown fee mode accepted")
	}

	// Meeting in person only needs nothing more.
	if err := applyDelivery(l, DraftListingInput{DeliveryMethods: []db.FulfillmentMethod{db.FulfillmentLocalHandoff, db.FulfillmentLocalHandoff}}); err != nil {
		t.Fatal(err)
	}
	if len(l.DeliveryMethods) != 1 || l.FulfillmentMethod != db.FulfillmentLocalHandoff || checkDeliveryReady(l) != nil {
		t.Fatalf("in-person listing = %+v", l)
	}

	// Courier needs to know how delivery is paid, and different fees need the
	// seller's state.
	same, other := 2500.0, 5000.0
	if err := applyDelivery(l, DraftListingInput{DeliveryMethods: []db.FulfillmentMethod{db.FulfillmentShipping, db.FulfillmentPark}}); err != nil {
		t.Fatal(err)
	}
	if checkDeliveryReady(l) == nil {
		t.Fatal("courier listing ready without a fee mode")
	}
	if err := applyDelivery(l, DraftListingInput{DeliveryFeeMode: db.DeliveryFeeAtCheckout, DeliveryFeeSameState: &same, DeliveryFeeOtherState: &other}); err != nil {
		t.Fatal(err)
	}
	if checkDeliveryReady(l) == nil {
		t.Fatal("different fees ready without the seller's state")
	}
	l.LocationState = "Lagos"
	if err := checkDeliveryReady(l); err != nil {
		t.Fatal(err)
	}
}
