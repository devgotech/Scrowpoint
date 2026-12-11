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

func (r *eventRecorder) ofKind(kind EventKind) []Event {
	r.mu.Lock()
	defer r.mu.Unlock()
	var out []Event
	for _, ev := range r.events {
		if ev.Kind == kind {
			out = append(out, ev)
		}
	}
	return out
}

func (f *moneyFixture) askToCancel(order *db.Order, user uuid.UUID, note string) (*MutualCancelState, error) {
	return f.escrow.RequestMutualCancel(f.ctx, order.ID, user, note, time.Now())
}

func TestMutualCancelAcceptedRefundsEverythingWithNoStrike(t *testing.T) {
	for _, asker := range []string{"buyer", "seller"} {
		t.Run(asker+" asks", func(t *testing.T) {
			f, rec := sellerCancelFixture(t)
			order := f.paidOrder(100000)
			from, other := f.buyer.ID, f.seller.ID
			if asker == "seller" {
				from, other = f.seller.ID, f.buyer.ID
			}
			state, err := f.askToCancel(order, from, "Call me on 08031234567 please")
			if err != nil || state.Request == nil || state.Request.Status != db.CancelRequestOpen || !state.Request.Mine || state.Request.From != asker {
				t.Fatalf("ask = %+v, %v", state, err)
			}
			if strings.Contains(state.Request.Note, "08031234567") {
				t.Fatalf("note kept the phone number: %q", state.Request.Note)
			}
			reqs := rec.ofKind(EventCancelRequested)
			if len(reqs) != 1 || reqs[0].UserID != other || reqs[0].Reason != asker || reqs[0].ExpiresAt == nil || reqs[0].SenderName == "" {
				t.Fatalf("request events = %+v", reqs)
			}
			// The other side sees it as theirs to answer.
			theirs, err := f.escrow.MutualCancelState(f.ctx, order.ID, other, time.Now())
			if err != nil || theirs.Request == nil || theirs.Request.Mine || theirs.CanAsk {
				t.Fatalf("other side's view = %+v, %v", theirs, err)
			}

			res, err := f.escrow.RespondMutualCancel(f.ctx, order.ID, other, true, time.Now())
			if err != nil || res.Order == nil || !res.ListingBackOnSale {
				t.Fatalf("accept = %+v, %v", res, err)
			}
			got := f.storedOrder(order.ID)
			if got.EscrowState != db.EscrowStateRefunded || got.CancelReason != db.CancelReasonMutual || got.CancelledAt == nil || got.SellerCancelReason != "" {
				t.Fatalf("order = %s / %q / %q / %v", got.EscrowState, got.CancelReason, got.SellerCancelReason, got.CancelledAt)
			}
			if got.BuyerRefundAmount != order.TotalAmount || !got.RefundIncludesFee || got.SellerPayoutAmount != 0 {
				t.Fatalf("refund %.2f (fee %v), payout %.2f; want %.2f with the fee", got.BuyerRefundAmount, got.RefundIncludesFee, got.SellerPayoutAmount, order.TotalAmount)
			}
			if st := f.mustStrikes(f.seller.ID); st.ActiveStrikes != 0 || len(st.Strikes) != 0 || st.ListingsPausedAt != nil {
				t.Fatalf("seller strikes = %+v, want none", st)
			}
			if s := f.listingStatus(order.ListingID); s != db.ListingLive {
				t.Fatalf("listing = %s, want live (back on sale)", s)
			}
			// Both sides are told once; no dispute refund event, no strike event.
			done := rec.ofKind(EventOrderMutualCancelled)
			if len(done) != 2 || done[0].UserID == done[1].UserID || !done[0].ListingBackOnSale || done[0].Reason != asker {
				t.Fatalf("cancelled events = %+v", done)
			}
			if len(rec.ofKind(EventOrderRefunded)) != 0 || len(rec.ofKind(EventOrderSellerCancelled)) != 0 {
				t.Fatal("mutual cancel sent a dispute-refund or seller-cancel event")
			}
			// The money sweep refunds the whole charge to Paystack; the seller is never paid.
			f.payments.SweepMoney(f.ctx, time.Now())
			calls := f.paystack.calls("/refund")
			if len(calls) != 1 || calls[0].body["amount"] != float64(koboOf(order.TotalAmount)) {
				t.Fatalf("refund calls = %+v", calls)
			}
			if n := len(f.paystack.calls("/transfer")); n != 0 {
				t.Fatalf("seller paid for a cancelled order (%d transfers)", n)
			}
			// Once it's done, nothing more can be asked.
			if _, err := f.askToCancel(order, from, ""); !errors.Is(err, ErrCancelRequestState) {
				t.Fatalf("ask after cancel = %v, want ErrCancelRequestState", err)
			}
			after, _ := f.escrow.MutualCancelState(f.ctx, order.ID, from, time.Now())
			if after.Request != nil || after.CanAsk {
				t.Fatalf("state after cancel = %+v", after)
			}
		})
	}
}

func TestMutualCancelDeclineAndWithdraw(t *testing.T) {
	f, rec := sellerCancelFixture(t)
	order := f.paidOrder(50000)
	if _, err := f.askToCancel(order, f.buyer.ID, ""); err != nil {
		t.Fatal(err)
	}
	// The asker can't answer their own request, and a stranger can't see it.
	if _, err := f.escrow.RespondMutualCancel(f.ctx, order.ID, f.buyer.ID, true, time.Now()); !errors.Is(err, ErrCancelRequestOwn) {
		t.Fatalf("own accept = %v, want ErrCancelRequestOwn", err)
	}
	if _, err := f.escrow.RespondMutualCancel(f.ctx, order.ID, f.buyer.ID, false, time.Now()); !errors.Is(err, ErrCancelRequestOwn) {
		t.Fatalf("own decline = %v, want ErrCancelRequestOwn", err)
	}
	if err := f.escrow.WithdrawMutualCancel(f.ctx, order.ID, f.seller.ID, time.Now()); !errors.Is(err, ErrCancelRequestNotYours) {
		t.Fatalf("other side withdraws = %v, want ErrCancelRequestNotYours", err)
	}
	stranger := f.signUp("stranger@example.com", "Stranger", false)
	if _, err := f.escrow.RespondMutualCancel(f.ctx, order.ID, stranger.ID, true, time.Now()); err == nil || err.Error() != "order not found" {
		t.Fatalf("stranger accepts = %v", err)
	}
	if got := f.storedOrder(order.ID); got.EscrowState != db.EscrowStateFundsHeld {
		t.Fatalf("state = %s after refused answers", got.EscrowState)
	}

	// Decline: back to normal, the asker is told, and can ask again.
	if _, err := f.escrow.RespondMutualCancel(f.ctx, order.ID, f.seller.ID, false, time.Now()); err != nil {
		t.Fatal(err)
	}
	if got := f.storedOrder(order.ID); got.EscrowState != db.EscrowStateFundsHeld || got.CancelReason != "" {
		t.Fatalf("declined order = %s / %q", got.EscrowState, got.CancelReason)
	}
	dec := rec.ofKind(EventCancelRequestAnswered)
	if len(dec) != 1 || dec[0].UserID != f.buyer.ID || dec[0].Reason != "declined" {
		t.Fatalf("answer events = %+v", dec)
	}
	st, _ := f.escrow.MutualCancelState(f.ctx, order.ID, f.buyer.ID, time.Now())
	if st.Request == nil || st.Request.Status != db.CancelRequestDeclined || !st.CanAsk {
		t.Fatalf("state after decline = %+v", st)
	}
	if _, err := f.escrow.RespondMutualCancel(f.ctx, order.ID, f.seller.ID, true, time.Now()); !errors.Is(err, ErrCancelRequestNone) {
		t.Fatalf("accepting a declined request = %v, want ErrCancelRequestNone", err)
	}

	// Withdraw: the other side is told, and the old request can't be accepted.
	if _, err := f.askToCancel(order, f.buyer.ID, ""); err != nil {
		t.Fatal(err)
	}
	if err := f.escrow.WithdrawMutualCancel(f.ctx, order.ID, f.buyer.ID, time.Now()); err != nil {
		t.Fatal(err)
	}
	ans := rec.ofKind(EventCancelRequestAnswered)
	if len(ans) != 2 || ans[1].UserID != f.seller.ID || ans[1].Reason != "withdrawn" {
		t.Fatalf("answer events = %+v", ans)
	}
	if _, err := f.escrow.RespondMutualCancel(f.ctx, order.ID, f.seller.ID, true, time.Now()); !errors.Is(err, ErrCancelRequestNone) {
		t.Fatalf("accepting a withdrawn request = %v, want ErrCancelRequestNone", err)
	}
	if err := f.escrow.WithdrawMutualCancel(f.ctx, order.ID, f.buyer.ID, time.Now()); !errors.Is(err, ErrCancelRequestNone) {
		t.Fatalf("withdrawing twice = %v, want ErrCancelRequestNone", err)
	}
	// Three asks per side per order at most (decline, withdraw, then a third).
	if _, err := f.askToCancel(order, f.buyer.ID, ""); err != nil {
		t.Fatal(err)
	}
	if _, err := f.escrow.RespondMutualCancel(f.ctx, order.ID, f.seller.ID, false, time.Now()); err != nil {
		t.Fatal(err)
	}
	if _, err := f.askToCancel(order, f.buyer.ID, ""); !errors.Is(err, ErrCancelRequestLimit) {
		t.Fatalf("fourth ask = %v, want ErrCancelRequestLimit", err)
	}
	if _, err := f.askToCancel(order, f.seller.ID, ""); err != nil {
		t.Fatalf("the other side's first ask = %v", err)
	}
}

func TestMutualCancelOneOpenRequestAndNoteLimit(t *testing.T) {
	f, _ := sellerCancelFixture(t)
	order := f.paidOrder(50000)
	if _, err := f.askToCancel(order, f.buyer.ID, strings.Repeat("x", 301)); !errors.Is(err, ErrCancelRequestNote) {
		t.Fatalf("long note = %v, want ErrCancelRequestNote", err)
	}
	if _, err := f.askToCancel(order, f.buyer.ID, strings.Repeat("x", 300)); err != nil {
		t.Fatalf("300 characters = %v", err)
	}
	for _, who := range []uuid.UUID{f.buyer.ID, f.seller.ID} {
		if _, err := f.askToCancel(order, who, ""); !errors.Is(err, ErrCancelRequestOpen) {
			t.Fatalf("second open request = %v, want ErrCancelRequestOpen", err)
		}
	}
	staff := f.signUp("staffer@example.com", "Staffer", false)
	if _, err := f.auth.ChangeRole(staff.ID, db.RoleAdmin); err != nil {
		t.Fatal(err)
	}
	if _, err := f.askToCancel(order, staff.ID, ""); !IsStaffRefusal(err) {
		t.Fatalf("staff ask = %v, want the staff refusal", err)
	}
}

func TestMutualCancelRefusedOncePastTheWindow(t *testing.T) {
	setup := map[string]func(f *moneyFixture, o *db.Order){
		"shipped": func(f *moneyFixture, o *db.Order) {
			if _, err := f.escrow.TransitionToInTransit(f.ctx, o.ID, f.seller.ID, "TRK123", "GIG", testProof(f.seller.ID, "1234")); err != nil {
				f.t.Fatal(err)
			}
		},
		"tracking recorded": func(f *moneyFixture, o *db.Order) {
			f.orders.Mu.Lock()
			f.orders.OrdersByID[o.ID].TrackingNumber = "TRK999"
			f.orders.Mu.Unlock()
		},
		"disputed":  func(f *moneyFixture, o *db.Order) { f.setState(o.ID, db.EscrowStateDisputed) },
		"unpaid":    func(f *moneyFixture, o *db.Order) { f.setState(o.ID, db.EscrowStatePendingPayment) },
		"cancelled": func(f *moneyFixture, o *db.Order) { f.setState(o.ID, db.EscrowStateCancelled) },
		"refunded":  func(f *moneyFixture, o *db.Order) { f.setState(o.ID, db.EscrowStateRefunded) },
	}
	for name, move := range setup {
		t.Run(name, func(t *testing.T) {
			f, _ := sellerCancelFixture(t)
			order := f.paidOrder(50000)
			// Not asked yet: refused.
			move(f, order)
			if _, err := f.askToCancel(order, f.buyer.ID, ""); !errors.Is(err, ErrCancelRequestState) {
				t.Fatalf("ask = %v, want ErrCancelRequestState", err)
			}
			if st, _ := f.escrow.MutualCancelState(f.ctx, order.ID, f.seller.ID, time.Now()); st.CanAsk {
				t.Fatal("canAsk is true past the window")
			}
		})
	}

	// Asked first, then the order moved on: the request is closed, accepting
	// is refused, and the sweep closes it quietly.
	for name, move := range setup {
		t.Run("asked then "+name, func(t *testing.T) {
			f, rec := sellerCancelFixture(t)
			order := f.paidOrder(50000)
			if _, err := f.askToCancel(order, f.buyer.ID, ""); err != nil {
				t.Fatal(err)
			}
			move(f, order)
			before := f.storedOrder(order.ID)
			if _, err := f.escrow.RespondMutualCancel(f.ctx, order.ID, f.seller.ID, true, time.Now()); !errors.Is(err, ErrCancelRequestState) {
				t.Fatalf("accept = %v, want ErrCancelRequestState", err)
			}
			after := f.storedOrder(order.ID)
			if after.EscrowState != before.EscrowState || after.CancelReason != "" || after.BuyerRefundAmount != before.BuyerRefundAmount {
				t.Fatalf("a refused accept changed the order: %s / %q / %.2f", after.EscrowState, after.CancelReason, after.BuyerRefundAmount)
			}
			if len(rec.ofKind(EventOrderMutualCancelled)) != 0 {
				t.Fatal("a refused accept sent the cancelled event")
			}
			if !f.escrow.SweepMutualCancels(f.ctx, time.Now()) {
				t.Fatal("sweep didn't close the request")
			}
			if n := len(rec.ofKind(EventCancelRequestAnswered)); n != 0 {
				t.Fatalf("closing for a moved-on order sent %d answer events, want none", n)
			}
			if f.escrow.SweepMutualCancels(f.ctx, time.Now()) {
				t.Fatal("sweep changed something twice")
			}
			f.orders.Mu.RLock()
			status := f.orders.CancelRequests[order.ID][0].Status
			f.orders.Mu.RUnlock()
			if status != db.CancelRequestClosed {
				t.Fatalf("status = %s, want closed", status)
			}
		})
	}
}

func (f *moneyFixture) setState(id uuid.UUID, state db.EscrowState) {
	f.orders.Mu.Lock()
	f.orders.OrdersByID[id].EscrowState = state
	f.orders.Mu.Unlock()
}

func TestMutualCancelRequestExpiresAfter24Hours(t *testing.T) {
	f, rec := sellerCancelFixture(t)
	order := f.paidOrder(50000)
	start := time.Now()
	if _, err := f.escrow.RequestMutualCancel(f.ctx, order.ID, f.seller.ID, "", start); err != nil {
		t.Fatal(err)
	}
	// Not yet.
	if f.escrow.SweepMutualCancels(f.ctx, start.Add(CancelRequestTTL-time.Minute)) {
		t.Fatal("swept before 24 hours")
	}
	// Past 24 hours the request is no longer open, even before the sweep runs.
	late := start.Add(CancelRequestTTL + time.Minute)
	st, _ := f.escrow.MutualCancelState(f.ctx, order.ID, f.buyer.ID, late)
	if st.Request == nil || st.Request.Status != db.CancelRequestExpired || !st.CanAsk {
		t.Fatalf("state after 24h = %+v", st)
	}
	if _, err := f.escrow.RespondMutualCancel(f.ctx, order.ID, f.buyer.ID, true, late); !errors.Is(err, ErrCancelRequestNone) {
		t.Fatalf("accepting a lapsed request = %v, want ErrCancelRequestNone", err)
	}
	if got := f.storedOrder(order.ID); got.EscrowState != db.EscrowStateFundsHeld {
		t.Fatalf("state = %s", got.EscrowState)
	}
	// The sweep tells the asker, once.
	if !f.escrow.SweepMutualCancels(f.ctx, late) || f.escrow.SweepMutualCancels(f.ctx, late) {
		t.Fatal("sweep should change once, then nothing")
	}
	ans := rec.ofKind(EventCancelRequestAnswered)
	if len(ans) != 1 || ans[0].UserID != f.seller.ID || ans[0].Reason != "expired" {
		t.Fatalf("answer events = %+v", ans)
	}
	// A new request can be made afterwards.
	if _, err := f.escrow.RequestMutualCancel(f.ctx, order.ID, f.buyer.ID, "", late); err != nil {
		t.Fatalf("ask again after lapse = %v", err)
	}
}

func TestMutualCancelAcceptRacingShipHasOneWinner(t *testing.T) {
	for i := 0; i < 20; i++ {
		f, _ := sellerCancelFixture(t)
		order := f.paidOrder(50000)
		if _, err := f.askToCancel(order, f.buyer.ID, ""); err != nil {
			t.Fatal(err)
		}
		var wg sync.WaitGroup
		var acceptErr, shipErr error
		wg.Add(2)
		go func() {
			defer wg.Done()
			_, acceptErr = f.escrow.RespondMutualCancel(f.ctx, order.ID, f.seller.ID, true, time.Now())
		}()
		go func() {
			defer wg.Done()
			_, shipErr = f.escrow.TransitionToInTransit(f.ctx, order.ID, f.seller.ID, "TRK123", "GIG", testProof(f.seller.ID, "1234"))
		}()
		wg.Wait()
		if (acceptErr == nil) == (shipErr == nil) {
			t.Fatalf("accept err %v, ship err %v: want exactly one to succeed", acceptErr, shipErr)
		}
		got := f.storedOrder(order.ID)
		if acceptErr == nil && (got.EscrowState != db.EscrowStateRefunded || got.ShippedAt != nil) {
			t.Fatalf("accept won but order = %s shipped %v", got.EscrowState, got.ShippedAt)
		}
		if shipErr == nil && (got.EscrowState != db.EscrowStateInTransit || got.BuyerRefundAmount != 0 || got.CancelReason != "") {
			t.Fatalf("ship won but order = %s refund %.2f reason %q", got.EscrowState, got.BuyerRefundAmount, got.CancelReason)
		}
	}

	// Two accepts at once (and a withdraw): one refund only.
	f, rec := sellerCancelFixture(t)
	order := f.paidOrder(50000)
	if _, err := f.askToCancel(order, f.buyer.ID, ""); err != nil {
		t.Fatal(err)
	}
	var wg sync.WaitGroup
	results := make(chan error, 6)
	for i := 0; i < 5; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, err := f.escrow.RespondMutualCancel(f.ctx, order.ID, f.seller.ID, true, time.Now())
			results <- err
		}()
	}
	wg.Add(1)
	go func() {
		defer wg.Done()
		results <- f.escrow.WithdrawMutualCancel(f.ctx, order.ID, f.buyer.ID, time.Now())
	}()
	wg.Wait()
	close(results)
	ok := 0
	for err := range results {
		if err == nil {
			ok++
		}
	}
	got := f.storedOrder(order.ID)
	cancelled := got.EscrowState == db.EscrowStateRefunded
	accepts := len(rec.ofKind(EventOrderMutualCancelled))
	if cancelled && accepts != 2 {
		t.Fatalf("cancelled with %d cancelled events, want 2 (one per side)", accepts)
	}
	if !cancelled && accepts != 0 {
		t.Fatalf("not cancelled but %d cancelled events", accepts)
	}
	f.payments.SweepMoney(f.ctx, time.Now())
	want := 0
	if cancelled {
		want = 1
	}
	if n := len(f.paystack.calls("/refund")); n != want {
		t.Fatalf("refunds sent = %d, want %d (ok results %d)", n, want, ok)
	}
}

func TestMutualCancelSurvivesARestart(t *testing.T) {
	f, _ := sellerCancelFixture(t)
	order := f.paidOrder(50000)
	if _, err := f.askToCancel(order, f.seller.ID, "Battery issue"); err != nil {
		t.Fatal(err)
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
	st, err := escrow.MutualCancelState(context.Background(), order.ID, f.buyer.ID, time.Now())
	if err != nil || st.Request == nil || st.Request.Status != db.CancelRequestOpen || st.Request.Mine || st.Request.From != "seller" || st.Request.Note != "Battery issue" {
		t.Fatalf("restored state = %+v, %v", st, err)
	}
	// And it can still be accepted after the restart.
	if _, err := escrow.RespondMutualCancel(context.Background(), order.ID, f.buyer.ID, true, time.Now()); err != nil {
		t.Fatalf("accept after restart = %v", err)
	}
}

func TestStrikeRemovedTellsTheSeller(t *testing.T) {
	f, rec := sellerCancelFixture(t)
	for i := 0; i < 3; i++ {
		if _, err := f.escrow.SellerCancel(f.ctx, f.paidOrder(50000).ID, f.seller.ID, SellerCancelInput{Reason: db.SellerCancelCantShip}); err != nil {
			t.Fatal(err)
		}
	}
	staff := f.signUp("senior2@example.com", "Senior Mediator", false)
	if _, err := f.auth.ChangeRole(staff.ID, db.RoleSeniorMediator); err != nil {
		t.Fatal(err)
	}
	strikes := f.mustStrikes(f.seller.ID)
	if _, err := f.escrow.RemoveSellerStrike(f.ctx, staff.ID, f.seller.ID, strikes.Strikes[0].ID, "Courier strike that week", time.Now()); err != nil {
		t.Fatal(err)
	}
	ev := rec.ofKind(EventSellerStrikeRemoved)
	if len(ev) != 1 || ev[0].UserID != f.seller.ID || ev[0].Strikes != 2 || !ev[0].Unpaused {
		t.Fatalf("events = %+v, want one with 2 strikes left and the listings unpaused", ev)
	}
	// A second removal leaves them under the limit already: no unpause.
	if _, err := f.escrow.RemoveSellerStrike(f.ctx, staff.ID, f.seller.ID, strikes.Strikes[1].ID, "Second one was a mistake", time.Now()); err != nil {
		t.Fatal(err)
	}
	ev = rec.ofKind(EventSellerStrikeRemoved)
	if len(ev) != 2 || ev[1].Strikes != 1 || ev[1].Unpaused {
		t.Fatalf("events = %+v", ev)
	}
	// Staff see who removed each strike; the plain seller view has copies without it.
	staffView, err := f.escrow.SellerStrikesForStaff(f.ctx, f.seller.ID, time.Now())
	if err != nil {
		t.Fatal(err)
	}
	named := 0
	for _, st := range staffView.Strikes {
		if st.RemovedAt != nil && st.RemovedByName == "Senior Mediator" {
			named++
		}
	}
	if named != 2 {
		t.Fatalf("%d strikes carry the staff name, want 2", named)
	}
	for _, st := range f.mustStrikes(f.seller.ID).Strikes {
		if st.RemovedByName != "" {
			t.Fatalf("the plain view carries a staff name: %+v", st)
		}
	}
	// A failed removal says nothing.
	if _, err := f.escrow.RemoveSellerStrike(f.ctx, staff.ID, f.seller.ID, strikes.Strikes[1].ID, "Second one was a mistake", time.Now()); err == nil {
		t.Fatal("removing twice worked")
	}
	if n := len(rec.ofKind(EventSellerStrikeRemoved)); n != 2 {
		t.Fatalf("%d strike-removed events, want 2", n)
	}
}
