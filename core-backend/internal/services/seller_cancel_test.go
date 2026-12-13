package services

import (
	"context"
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// sellerCancelFixture is the money fixture with escrow events recorded.
func sellerCancelFixture(t *testing.T) (*moneyFixture, *eventRecorder) {
	t.Helper()
	f := newMoneyFixture(t, "sk_test_fake")
	events, rec := NewEvents(), &eventRecorder{}
	events.Listen(rec.listen)
	f.escrow.SetEvents(events)
	f.orders.SetEvents(events)
	return f, rec
}

func (f *moneyFixture) storedOrder(id uuid.UUID) db.Order {
	f.t.Helper()
	f.orders.Mu.RLock()
	defer f.orders.Mu.RUnlock()
	return *f.orders.OrdersByID[id]
}

func (f *moneyFixture) listingStatus(id uuid.UUID) db.ListingStatus {
	f.listings.Mu.RLock()
	defer f.listings.Mu.RUnlock()
	return f.listings.ListingsByID[id].Status
}

func TestSellerCancelsAPaidOrderAndTheBuyerGetsEverythingBack(t *testing.T) {
	f, rec := sellerCancelFixture(t)
	order := f.paidOrder(100000)

	res, err := f.escrow.SellerCancel(f.ctx, order.ID, f.seller.ID, SellerCancelInput{Reason: db.SellerCancelSoldElsewhere})
	if err != nil {
		t.Fatalf("seller cancel: %v", err)
	}
	got := f.storedOrder(order.ID)
	if got.EscrowState != db.EscrowStateRefunded || got.CancelReason != db.CancelReasonSeller ||
		got.SellerCancelReason != db.SellerCancelSoldElsewhere || got.CancelledAt == nil {
		t.Fatalf("order = %s / %q / %q / %v", got.EscrowState, got.CancelReason, got.SellerCancelReason, got.CancelledAt)
	}
	if got.BuyerRefundAmount != order.TotalAmount || !got.RefundIncludesFee || got.SellerPayoutAmount != 0 {
		t.Fatalf("refund %.2f (fee %v), payout %.2f; want %.2f with the fee and no payout",
			got.BuyerRefundAmount, got.RefundIncludesFee, got.SellerPayoutAmount, order.TotalAmount)
	}
	if res.ActiveStrikes != 1 || res.ListingsPaused || res.ListingBackOnSale || res.Strike.OrderID != order.ID {
		t.Fatalf("result = %+v", res)
	}
	// Sold elsewhere: the listing comes off sale but isn't deleted.
	f.listings.Mu.RLock()
	l := f.listings.ListingsByID[order.ListingID]
	status, deleted := l.Status, l.DeletedAt != nil
	f.listings.Mu.RUnlock()
	if status != db.ListingRemoved || deleted {
		t.Fatalf("listing = %s (deleted %v), want removed, not deleted", status, deleted)
	}

	// The ledger: deposit, fees, then the item price out of escrow.
	ledger, err := f.escrow.GetLedger(f.ctx, order.ID, f.buyer.ID)
	if err != nil || len(ledger) == 0 || ledger[len(ledger)-1].TransactionType != db.EscrowTxRefund {
		t.Fatalf("ledger = %+v, %v", ledger, err)
	}
	if bal := ledger[len(ledger)-1].BalanceAfter; bal != 0 {
		t.Fatalf("escrow balance after refund = %.2f, want 0", bal)
	}

	// One event for both sides; no separate "refunded" email.
	var cancelled *Event
	for i, ev := range rec.events {
		if ev.Kind == EventOrderRefunded {
			t.Fatal("a seller cancel also sent the dispute refund event")
		}
		if ev.Kind == EventOrderSellerCancelled {
			cancelled = &rec.events[i]
		}
	}
	if cancelled == nil || cancelled.Strikes != 1 || cancelled.Reason != db.SellerCancelSoldElsewhere || cancelled.SellerID() != f.seller.ID || cancelled.SellerName == "" {
		t.Fatalf("event = %+v", cancelled)
	}

	// The sweep refunds the whole charge through Paystack; the seller is never paid.
	f.payments.SweepMoney(f.ctx, time.Now())
	calls := f.paystack.calls("/refund")
	if len(calls) != 1 || calls[0].body["amount"] != float64(koboOf(order.TotalAmount)) {
		t.Fatalf("refund calls = %+v, want one of %.0f kobo", calls, order.TotalAmount*100)
	}
	if r := f.refund(order.ID); !r.IncludesFee || r.Amount != order.TotalAmount {
		t.Fatalf("refund = %+v", r)
	}
	if n := len(f.paystack.calls("/transfer")); n != 0 {
		t.Fatalf("seller was paid for a cancelled order (%d transfers)", n)
	}
	summary, err := f.payments.GetSellerEarningsSummary(f.ctx, f.seller.ID)
	if err != nil || summary.PendingBalance != 0 || summary.AvailableBalance != 0 {
		t.Fatalf("seller wallet = %+v, %v; want nothing pending or owed", summary, err)
	}
	// Refunded orders don't count as a purchase, so rewards don't fire on it.
	if orderHoldsPurchase(got, time.Now()) {
		t.Fatal("a seller-cancelled order still counts as the buyer's purchase")
	}

	// A second tap is refused and changes nothing.
	if _, err := f.escrow.SellerCancel(f.ctx, order.ID, f.seller.ID, SellerCancelInput{Reason: db.SellerCancelSoldElsewhere}); !errors.Is(err, ErrSellerCancelState) {
		t.Fatalf("second cancel = %v, want ErrSellerCancelState", err)
	}
	if n := f.mustStrikes(f.seller.ID).ActiveStrikes; n != 1 {
		t.Fatalf("strikes after a double tap = %d, want 1", n)
	}
}

func (f *moneyFixture) mustStrikes(sellerID uuid.UUID) *SellerStrikes {
	f.t.Helper()
	s, err := f.escrow.SellerStrikes(f.ctx, sellerID, time.Now())
	if err != nil {
		f.t.Fatal(err)
	}
	return s
}

func TestSellerCancelListingHandlingByReason(t *testing.T) {
	cases := []struct {
		reason, note string
		wantStatus   db.ListingStatus
		backOnSale   bool
	}{
		{db.SellerCancelSoldElsewhere, "", db.ListingRemoved, false},
		{db.SellerCancelDamaged, "", db.ListingRemoved, false},
		{db.SellerCancelCantShip, "", db.ListingLive, true},
		{db.SellerCancelOther, "Travelling for two weeks, call me on 08031234567", db.ListingLive, true},
	}
	for _, c := range cases {
		t.Run(c.reason, func(t *testing.T) {
			f, _ := sellerCancelFixture(t)
			order := f.paidOrder(50000)
			res, err := f.escrow.SellerCancel(f.ctx, order.ID, f.seller.ID, SellerCancelInput{Reason: c.reason, Note: c.note})
			if err != nil {
				t.Fatal(err)
			}
			if s := f.listingStatus(order.ListingID); s != c.wantStatus || res.ListingBackOnSale != c.backOnSale {
				t.Fatalf("listing = %s (back on sale %v), want %s (%v)", s, res.ListingBackOnSale, c.wantStatus, c.backOnSale)
			}
			got := f.storedOrder(order.ID)
			if c.reason == db.SellerCancelOther {
				if got.SellerCancelNote == "" || strings.Contains(got.SellerCancelNote, "08031234567") {
					t.Fatalf("note = %q, want stored with the phone number hidden", got.SellerCancelNote)
				}
			} else if got.SellerCancelNote != "" {
				t.Fatalf("note = %q, want none", got.SellerCancelNote)
			}
		})
	}
}

func TestSellerCancelNeedsAReason(t *testing.T) {
	f, _ := sellerCancelFixture(t)
	order := f.paidOrder(50000)
	for _, in := range []SellerCancelInput{
		{},
		{Reason: "changed_my_mind"},
		{Reason: db.SellerCancelOther},
		{Reason: db.SellerCancelOther, Note: " no "},
		{Reason: db.SellerCancelOther, Note: strings.Repeat("x", 301)},
	} {
		_, err := f.escrow.SellerCancel(f.ctx, order.ID, f.seller.ID, in)
		if !errors.Is(err, ErrSellerCancelReason) && !errors.Is(err, ErrSellerCancelNote) {
			t.Errorf("%+v: error = %v, want a reason error", in, err)
		}
	}
	if got := f.storedOrder(order.ID); got.EscrowState != db.EscrowStateFundsHeld {
		t.Fatalf("state = %s, want still funds_held", got.EscrowState)
	}
}

func TestOnlyTheSellerCanCancelAPaidOrder(t *testing.T) {
	f, _ := sellerCancelFixture(t)
	order := f.paidOrder(50000)
	other := f.signUp("other-seller@example.com", "Other Seller", true)
	in := SellerCancelInput{Reason: db.SellerCancelCantShip}

	if _, err := f.escrow.SellerCancel(f.ctx, order.ID, f.buyer.ID, in); !errors.Is(err, ErrNotOrderSeller) {
		t.Fatalf("buyer: %v, want ErrNotOrderSeller", err)
	}
	if _, err := f.escrow.SellerCancel(f.ctx, order.ID, other.ID, in); err == nil || err.Error() != "order not found" {
		t.Fatalf("another seller: %v, want order not found", err)
	}
	staff := f.signUp("staff@example.com", "Staff Member", false)
	if _, err := f.auth.ChangeRole(staff.ID, db.RoleAdmin); err != nil {
		t.Fatal(err)
	}
	if _, err := f.escrow.SellerCancel(f.ctx, order.ID, staff.ID, in); !errors.Is(err, ErrStaffCannotTrade) {
		t.Fatalf("staff: %v, want ErrStaffCannotTrade", err)
	}
	// A seller who became staff can't cancel their old order either (staff don't trade).
	if _, err := f.auth.ChangeRole(f.seller.ID, db.RoleSeniorMediator); err != nil {
		t.Fatal(err)
	}
	if _, err := f.escrow.SellerCancel(f.ctx, order.ID, f.seller.ID, in); !errors.Is(err, ErrStaffCannotTrade) {
		t.Fatalf("seller now staff: %v, want ErrStaffCannotTrade", err)
	}
	if got := f.storedOrder(order.ID); got.EscrowState != db.EscrowStateFundsHeld {
		t.Fatalf("state = %s, want still funds_held", got.EscrowState)
	}
}

func TestSellerCantCancelOnceSentDisputedUnpaidOrEnded(t *testing.T) {
	in := SellerCancelInput{Reason: db.SellerCancelCantShip}

	t.Run("shipped", func(t *testing.T) {
		f, _ := sellerCancelFixture(t)
		order := f.paidOrder(50000)
		if _, err := f.escrow.TransitionToInTransit(f.ctx, order.ID, f.seller.ID, "TRK123", "GIG", testProof(f.seller.ID, "1234")); err != nil {
			t.Fatal(err)
		}
		if _, err := f.escrow.SellerCancel(f.ctx, order.ID, f.seller.ID, in); !errors.Is(err, ErrSellerCancelState) {
			t.Fatalf("error = %v, want ErrSellerCancelState", err)
		}
		if got := f.storedOrder(order.ID); got.EscrowState != db.EscrowStateInTransit || got.CancelReason != "" {
			t.Fatalf("order = %s / %q, want in_transit untouched", got.EscrowState, got.CancelReason)
		}
	})
	for _, state := range []db.EscrowState{db.EscrowStateDisputed, db.EscrowStateCreated, db.EscrowStatePendingPayment, db.EscrowStateCancelled, db.EscrowStateCompleted} {
		t.Run(string(state), func(t *testing.T) {
			f, _ := sellerCancelFixture(t)
			order := f.paidOrder(50000)
			f.orders.Mu.Lock()
			f.orders.OrdersByID[order.ID].EscrowState = state
			f.orders.Mu.Unlock()
			if _, err := f.escrow.SellerCancel(f.ctx, order.ID, f.seller.ID, in); !errors.Is(err, ErrSellerCancelState) {
				t.Fatalf("error = %v, want ErrSellerCancelState", err)
			}
			got := f.storedOrder(order.ID)
			if got.EscrowState != state || got.CancelReason != "" || got.BuyerRefundAmount != 0 {
				t.Fatalf("order = %s / %q / %.2f, want untouched", got.EscrowState, got.CancelReason, got.BuyerRefundAmount)
			}
			if n := f.mustStrikes(f.seller.ID).ActiveStrikes; n != 0 {
				t.Fatalf("strikes = %d, want 0", n)
			}
		})
	}
	t.Run("tracking recorded", func(t *testing.T) {
		f, _ := sellerCancelFixture(t)
		order := f.paidOrder(50000)
		f.orders.Mu.Lock()
		f.orders.OrdersByID[order.ID].TrackingNumber = "TRK999"
		f.orders.Mu.Unlock()
		if _, err := f.escrow.SellerCancel(f.ctx, order.ID, f.seller.ID, in); !errors.Is(err, ErrSellerCancelState) {
			t.Fatalf("error = %v, want ErrSellerCancelState", err)
		}
	})
}

func TestSellerCancelRacingShipOrAnotherCancelHasOneWinner(t *testing.T) {
	for i := 0; i < 20; i++ {
		f, _ := sellerCancelFixture(t)
		order := f.paidOrder(50000)
		var wg sync.WaitGroup
		var cancelErr, shipErr error
		wg.Add(2)
		go func() {
			defer wg.Done()
			_, cancelErr = f.escrow.SellerCancel(f.ctx, order.ID, f.seller.ID, SellerCancelInput{Reason: db.SellerCancelCantShip})
		}()
		go func() {
			defer wg.Done()
			_, shipErr = f.escrow.TransitionToInTransit(f.ctx, order.ID, f.seller.ID, "TRK123", "GIG", testProof(f.seller.ID, "1234"))
		}()
		wg.Wait()
		if (cancelErr == nil) == (shipErr == nil) {
			t.Fatalf("cancel err %v, ship err %v: want exactly one to succeed", cancelErr, shipErr)
		}
		got := f.storedOrder(order.ID)
		strikes := f.mustStrikes(f.seller.ID).ActiveStrikes
		if cancelErr == nil && (got.EscrowState != db.EscrowStateRefunded || got.ShippedAt != nil || strikes != 1) {
			t.Fatalf("cancel won but order = %s shipped %v, strikes %d", got.EscrowState, got.ShippedAt, strikes)
		}
		if shipErr == nil && (got.EscrowState != db.EscrowStateInTransit || got.BuyerRefundAmount != 0 || got.CancelReason != "" || strikes != 0) {
			t.Fatalf("ship won but order = %s refund %.2f reason %q, strikes %d", got.EscrowState, got.BuyerRefundAmount, got.CancelReason, strikes)
		}
	}

	f, _ := sellerCancelFixture(t)
	order := f.paidOrder(50000)
	var wg sync.WaitGroup
	results := make(chan error, 5)
	for i := 0; i < 5; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, err := f.escrow.SellerCancel(f.ctx, order.ID, f.seller.ID, SellerCancelInput{Reason: db.SellerCancelSoldElsewhere})
			results <- err
		}()
	}
	wg.Wait()
	close(results)
	ok := 0
	for err := range results {
		if err == nil {
			ok++
		} else if !errors.Is(err, ErrSellerCancelState) {
			t.Fatalf("losing cancel error = %v", err)
		}
	}
	if ok != 1 {
		t.Fatalf("%d cancels went through, want 1", ok)
	}
	if n := f.mustStrikes(f.seller.ID).ActiveStrikes; n != 1 {
		t.Fatalf("strikes = %d, want 1", n)
	}
	f.payments.SweepMoney(f.ctx, time.Now())
	if n := len(f.paystack.calls("/refund")); n != 1 {
		t.Fatalf("refunds sent = %d, want 1", n)
	}
}

func TestThirdStrikeIn90DaysPausesListingsUntilStaffRemoveOne(t *testing.T) {
	f, rec := sellerCancelFixture(t)
	// A strike from 100 days ago doesn't count.
	old := time.Now().Add(-100 * 24 * time.Hour)
	f.orders.Mu.Lock()
	f.orders.Strikes[f.seller.ID] = []*db.SellerStrike{{ID: uuid.New(), SellerID: f.seller.ID, OrderID: uuid.New(), Reason: db.SellerCancelCantShip, CreatedAt: old}}
	f.orders.Mu.Unlock()

	// Another live listing of theirs, on the marketplace.
	other := &db.Listing{ID: uuid.New(), SellerID: f.seller.ID, Brand: "Samsung", Model: "S23", Price: 300000, Currency: "NGN",
		Status: db.ListingLive, CreatedAt: time.Now()}
	f.listings.Mu.Lock()
	f.listings.ListingsByID[other.ID] = other
	f.listings.Mu.Unlock()
	onMarket := func() bool {
		found, _, _ := f.listings.SearchListings(f.ctx, ListingFilter{})
		for _, l := range found {
			if l.ID == other.ID {
				return true
			}
		}
		return false
	}

	for i := 1; i <= 2; i++ {
		res, err := f.escrow.SellerCancel(f.ctx, f.paidOrder(50000).ID, f.seller.ID, SellerCancelInput{Reason: db.SellerCancelCantShip})
		if err != nil || res.ActiveStrikes != i || res.ListingsPaused {
			t.Fatalf("cancel %d: %+v, %v; want %d strikes, not paused", i, res, err, i)
		}
	}
	if !onMarket() {
		t.Fatal("listing hidden at 2 strikes (plus an old one)")
	}
	res, err := f.escrow.SellerCancel(f.ctx, f.paidOrder(50000).ID, f.seller.ID, SellerCancelInput{Reason: db.SellerCancelDamaged})
	if err != nil || res.ActiveStrikes != 3 || !res.ListingsPaused {
		t.Fatalf("third cancel: %+v, %v; want 3 strikes and paused", res, err)
	}
	last := rec.events[len(rec.events)-1]
	if last.Kind != EventOrderSellerCancelled || last.Strikes != 3 || !last.ListingsPaused {
		t.Fatalf("last event = %+v, want the cancel with 3 strikes, paused", last)
	}

	// Paused: hidden from buyers, can't be bought, can't publish or relist.
	if onMarket() {
		t.Fatal("a paused seller's listing is still on the marketplace")
	}
	if _, err := f.orders.CreateOrder(f.ctx, f.buyer.ID, CreateOrderInput{ListingID: other.ID, DeliveryAddress: testShipTo()}); !errors.Is(err, ErrSellerSuspended) {
		t.Fatalf("ordering from a paused seller: %v, want ErrSellerSuspended", err)
	}
	f.listings.Mu.Lock()
	other.Status = db.ListingRemoved
	f.listings.Mu.Unlock()
	if _, err := f.listings.RelistListing(f.ctx, f.seller.ID, other.ID); !errors.Is(err, ErrListingsPaused) {
		t.Fatalf("relist while paused: %v, want ErrListingsPaused", err)
	}
	f.listings.Mu.Lock()
	other.Status = db.ListingLive
	f.listings.Mu.Unlock()
	strikes := f.mustStrikes(f.seller.ID)
	if strikes.ListingsPausedAt == nil || strikes.ActiveStrikes != 3 || len(strikes.Strikes) != 4 {
		t.Fatalf("strikes = %+v", strikes)
	}

	// Staff remove one: under 3, so the listings come back.
	staff := f.signUp("senior@example.com", "Senior Mediator", false)
	if _, err := f.auth.ChangeRole(staff.ID, db.RoleSeniorMediator); err != nil {
		t.Fatal(err)
	}
	target := strikes.Strikes[0].ID
	if _, err := f.escrow.RemoveSellerStrike(f.ctx, staff.ID, f.seller.ID, target, "no", time.Now()); !errors.Is(err, ErrStrikeNote) {
		t.Fatalf("short note: %v, want ErrStrikeNote", err)
	}
	if _, err := f.escrow.RemoveSellerStrike(f.ctx, staff.ID, f.seller.ID, uuid.New(), "Courier strike that week", time.Now()); !errors.Is(err, ErrStrikeNotFound) {
		t.Fatalf("unknown strike: %v, want ErrStrikeNotFound", err)
	}
	after, err := f.escrow.RemoveSellerStrike(f.ctx, staff.ID, f.seller.ID, target, "Courier strike that week", time.Now())
	if err != nil || after.ActiveStrikes != 2 || after.ListingsPausedAt != nil {
		t.Fatalf("after removing: %+v, %v; want 2 strikes, unpaused", after, err)
	}
	removed := after.Strikes[0]
	if removed.RemovedAt == nil || removed.RemovedBy == nil || *removed.RemovedBy != staff.ID || removed.RemovalNote != "Courier strike that week" {
		t.Fatalf("removed strike = %+v", removed)
	}
	if _, err := f.escrow.RemoveSellerStrike(f.ctx, staff.ID, f.seller.ID, target, "Courier strike that week", time.Now()); !errors.Is(err, ErrStrikeAlreadyRemoved) {
		t.Fatalf("removing twice: %v, want ErrStrikeAlreadyRemoved", err)
	}
	if !onMarket() {
		t.Fatal("listing still hidden after staff unpaused the seller")
	}
}

func TestStrikesStayPausedWhenTheyAgeOutUntilStaffAct(t *testing.T) {
	f, _ := sellerCancelFixture(t)
	for i := 0; i < 3; i++ {
		if _, err := f.escrow.SellerCancel(f.ctx, f.paidOrder(50000).ID, f.seller.ID, SellerCancelInput{Reason: db.SellerCancelCantShip}); err != nil {
			t.Fatal(err)
		}
	}
	later, err := f.escrow.SellerStrikes(f.ctx, f.seller.ID, time.Now().Add(StrikeWindow+time.Hour))
	if err != nil || later.ActiveStrikes != 0 || later.ListingsPausedAt == nil {
		t.Fatalf("after 90 days: %+v, %v; want no active strikes but still paused", later, err)
	}
}

func TestStrikesAndSellerCancelSurviveARestart(t *testing.T) {
	ctx := context.Background()
	f, _ := sellerCancelFixture(t)
	var orderID uuid.UUID
	for i := 0; i < 3; i++ {
		orderID = f.paidOrder(50000).ID
		if _, err := f.escrow.SellerCancel(ctx, orderID, f.seller.ID, SellerCancelInput{Reason: db.SellerCancelOther, Note: "Battery died in storage"}); err != nil {
			t.Fatal(err)
		}
	}
	saved := PersistentServices{
		Auth: f.auth, Listings: f.listings, Orders: f.orders, Escrow: f.escrow, Payments: f.payments,
		Disputes: NewDisputeService(f.orders, f.escrow, f.auth), KYC: NewKYCService(f.auth, NewSmileIDClient("", "")),
		Moderation: NewModerationService(f.auth, nil, f.orders, nil), Notifications: NewNotificationService(),
		Waitlist: NewWaitlistService(), Support: NewSupportService(),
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
	restored := PersistentServices{
		Auth: auth, Listings: listings, Orders: orders, Escrow: escrow, Payments: payments, Disputes: disputes,
		KYC: NewKYCService(auth, NewSmileIDClient("", "")), Moderation: NewModerationService(auth, disputes, orders, nil),
		Notifications: NewNotificationService(), Waitlist: NewWaitlistService(), Support: NewSupportService(),
	}
	if err := restored.Restore(states); err != nil {
		t.Fatal(err)
	}
	got := *orders.OrdersByID[orderID]
	if got.CancelReason != db.CancelReasonSeller || got.SellerCancelReason != db.SellerCancelOther || got.SellerCancelNote != "Battery died in storage" || got.CancelledAt == nil {
		t.Fatalf("restored order = %q / %q / %q / %v", got.CancelReason, got.SellerCancelReason, got.SellerCancelNote, got.CancelledAt)
	}
	strikes, err := escrow.SellerStrikes(ctx, f.seller.ID, time.Now())
	if err != nil || strikes.ActiveStrikes != 3 || len(strikes.Strikes) != 3 || strikes.ListingsPausedAt == nil {
		t.Fatalf("restored strikes = %+v, %v; want 3 and paused", strikes, err)
	}
}

func TestSellerCancelReasonWords(t *testing.T) {
	cases := []struct{ reason, note, buyer, seller string }{
		{db.SellerCancelSoldElsewhere, "", "it was sold elsewhere", "Sold elsewhere"},
		{db.SellerCancelDamaged, "", "it's damaged or faulty", "Damaged or faulty"},
		{db.SellerCancelCantShip, "", "they can't send it", "Can't ship"},
		{db.SellerCancelOther, "Moving abroad", "Moving abroad", "Other: Moving abroad"},
	}
	for _, c := range cases {
		if got := SellerCancelReasonText(c.reason, c.note); got != c.buyer {
			t.Errorf("buyer text for %s = %q, want %q", c.reason, got, c.buyer)
		}
		if got := SellerCancelReasonLabel(c.reason, c.note); got != c.seller {
			t.Errorf("seller label for %s = %q, want %q", c.reason, got, c.seller)
		}
	}
}
