package services

import (
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// testClock is a settable clock for the payment service.
type testClock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *testClock) Now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}

func (c *testClock) Advance(d time.Duration) {
	c.mu.Lock()
	c.t = c.t.Add(d)
	c.mu.Unlock()
}

func newHoldFixture(t *testing.T) (*moneyFixture, *testClock) {
	f := newMoneyFixture(t, "sk_test_fake")
	clock := &testClock{t: time.Now()}
	f.payments.now = clock.Now
	return f, clock
}

func (f *moneyFixture) addNumbered(number string, isDefault bool) *db.SavedPaymentMethod {
	f.t.Helper()
	m, err := f.payments.AddPayoutAccount(f.ctx, f.seller.ID, AddPayoutAccountInput{AccountNumber: number, BankCode: "058", IsDefault: isDefault})
	if err != nil || !payoutAccountUsable(m) {
		f.t.Fatalf("payout account = %+v, %v", m, err)
	}
	copied := *m
	return &copied
}

func (f *moneyFixture) account(id uuid.UUID) db.SavedPaymentMethod {
	f.t.Helper()
	f.payments.mu.RLock()
	defer f.payments.mu.RUnlock()
	for _, m := range f.payments.paymentMethods[f.seller.ID] {
		if m.ID == id {
			return *m
		}
	}
	f.t.Fatal("no such account")
	return db.SavedPaymentMethod{}
}

func (f *moneyFixture) eventsOf(kinds ...EventKind) []Event {
	f.events.mu.Lock()
	defer f.events.mu.Unlock()
	var out []Event
	for _, ev := range f.events.events {
		for _, k := range kinds {
			if ev.Kind == k {
				out = append(out, ev)
			}
		}
	}
	return out
}

// released is a paid order released to the seller, so a payout is owed.
func (f *moneyFixture) released(price float64) *db.Order {
	order := f.paidOrder(price)
	f.release(order)
	return order
}

func TestFirstPayoutAccountEverIsTrustedAndNotHeld(t *testing.T) {
	f, _ := newHoldFixture(t)
	first := f.addNumbered("0123456789", false)
	if first.TrustedAt == nil || first.PayoutHoldUntil != nil {
		t.Fatalf("first account: trusted %v, hold %v", first.TrustedAt, first.PayoutHoldUntil)
	}
	order := f.released(100000)
	f.payments.SweepMoney(f.ctx, time.Now())
	if p := f.payout(order.ID); p.Status != db.PayoutStatusCompleted {
		t.Fatalf("a new seller's first payout waited: %+v", p)
	}
}

func TestRejectedFirstTryDoesNotHoldTheRealFirstAccount(t *testing.T) {
	f, _ := newHoldFixture(t)
	f.payments.mu.Lock()
	f.payments.paymentMethods[f.seller.ID] = append(f.payments.paymentMethods[f.seller.ID], &db.SavedPaymentMethod{
		ID: uuid.New(), UserID: f.seller.ID, Type: db.PaymentMethodTypeBank, BankCode: "058",
		AccountNumberLast4: "9999", NameMatchStatus: PayoutNameRejected,
	})
	f.payments.mu.Unlock()
	first := f.addNumbered("0123456789", true)
	if first.TrustedAt == nil || first.PayoutHoldUntil != nil {
		t.Fatalf("real first account after a rejected try: trusted %v, hold %v", first.TrustedAt, first.PayoutHoldUntil)
	}
}

func TestSecondAccountIsHeld24HoursThenSentByTheSweeper(t *testing.T) {
	f, clock := newHoldFixture(t)
	f.addNumbered("0123456789", false)
	second := f.addNumbered("0123459999", true)
	if second.TrustedAt != nil || second.PayoutHoldUntil == nil || !second.PayoutHoldUntil.Equal(clock.Now().Add(24*time.Hour)) {
		t.Fatalf("second account: trusted %v, hold %v", second.TrustedAt, second.PayoutHoldUntil)
	}
	order := f.released(100000)
	start := clock.Now()
	f.payments.SweepMoney(f.ctx, start)
	f.payments.SweepMoney(f.ctx, start.Add(time.Hour))
	p := f.payout(order.ID)
	want := reasonNewAccountHold(*second.PayoutHoldUntil)
	if p.Status != db.PayoutStatusHeld || p.FailureReason != want {
		t.Fatalf("payout = %s %q, want held %q", p.Status, p.FailureReason, want)
	}
	if !strings.Contains(want, "New bank account: for your safety, payouts to it start at ") || !strings.Contains(want, LagosTime(*second.PayoutHoldUntil)+" (Lagos time).") {
		t.Fatalf("reason = %q", want)
	}
	if n := f.count(EventPayoutHeld); n != 1 {
		t.Fatalf("held events = %d over two sweeps, want 1", n)
	}
	if n := len(f.paystack.calls("/transfer")); n != 0 {
		t.Fatalf("sent during the hold: %d transfers", n)
	}

	// 24 hours on, the worker's next tick sends it by itself, to the new account.
	f.payments.SweepMoney(f.ctx, start.Add(24*time.Hour+time.Minute))
	p = f.payout(order.ID)
	if p.Status != db.PayoutStatusCompleted || p.PaymentMethodID == nil || *p.PaymentMethodID != second.ID {
		t.Fatalf("after the hold: %+v", p)
	}
	if got := f.account(second.ID); got.TrustedAt == nil || got.PayoutHoldUntil != nil {
		t.Fatalf("paid account not trusted: %+v", got)
	}
}

func TestLagosTimeIsWATWhateverTheServerZone(t *testing.T) {
	at := time.Date(2026, 12, 14, 14, 15, 0, 0, time.UTC)
	if got := LagosTime(at); got != "3:15 PM, 14 Dec" {
		t.Fatalf("LagosTime = %q", got)
	}
	if got := reasonNewAccountHold(at); got != "New bank account: for your safety, payouts to it start at 3:15 PM, 14 Dec (Lagos time)." {
		t.Fatalf("reason = %q", got)
	}
}

func TestUntrustedAccountMadeDefaultIsHeld(t *testing.T) {
	f, clock := newHoldFixture(t)
	f.addNumbered("0123456789", false)
	second := f.addNumbered("0123459999", false)
	clock.Advance(30 * time.Hour) // its first hold has ended, and it was never paid
	if err := f.payments.SetDefaultPaymentMethod(f.ctx, f.seller.ID, second.ID); err != nil {
		t.Fatal(err)
	}
	got := f.account(second.ID)
	if got.PayoutHoldUntil == nil || !got.PayoutHoldUntil.Equal(clock.Now().Add(24*time.Hour)) {
		t.Fatalf("hold = %v, want 24h from the switch", got.PayoutHoldUntil)
	}
	order := f.released(100000)
	f.payments.SweepMoney(f.ctx, clock.Now())
	if p := f.payout(order.ID); p.Status != db.PayoutStatusHeld || !strings.HasPrefix(p.FailureReason, "New bank account") {
		t.Fatalf("payout = %+v", p)
	}
}

func TestSwitchingBackToATrustedAccountIsNotHeld(t *testing.T) {
	f, clock := newHoldFixture(t)
	first := f.addNumbered("0123456789", false)
	f.addNumbered("0123459999", true)
	if err := f.payments.SetDefaultPaymentMethod(f.ctx, f.seller.ID, first.ID); err != nil {
		t.Fatal(err)
	}
	if got := f.account(first.ID); got.PayoutHoldUntil != nil {
		t.Fatalf("trusted account held: %v", got.PayoutHoldUntil)
	}
	order := f.released(100000)
	f.payments.SweepMoney(f.ctx, clock.Now())
	if p := f.payout(order.ID); p.Status != db.PayoutStatusCompleted || *p.PaymentMethodID != first.ID {
		t.Fatalf("payout = %+v", p)
	}
}

func TestActiveHoldIsNotExtendedByMakingTheAccountDefaultAgain(t *testing.T) {
	f, clock := newHoldFixture(t)
	first := f.addNumbered("0123456789", false)
	second := f.addNumbered("0123459999", false)
	hold := *second.PayoutHoldUntil
	for i := 0; i < 2; i++ {
		clock.Advance(5 * time.Hour)
		if err := f.payments.SetDefaultPaymentMethod(f.ctx, f.seller.ID, second.ID); err != nil {
			t.Fatal(err)
		}
		if got := f.account(second.ID); got.PayoutHoldUntil == nil || !got.PayoutHoldUntil.Equal(hold) {
			t.Fatalf("round %d: hold %v, want still %v", i, got.PayoutHoldUntil, hold)
		}
		if err := f.payments.SetDefaultPaymentMethod(f.ctx, f.seller.ID, first.ID); err != nil {
			t.Fatal(err)
		}
	}
}

func TestRemovingTheAccountAHeldPayoutWouldGoTo(t *testing.T) {
	t.Run("the next default is held too", func(t *testing.T) {
		f, clock := newHoldFixture(t)
		first := f.addNumbered("0123456789", false)
		second := f.addNumbered("0123451111", false)
		clock.Advance(2 * time.Hour)
		third := f.addNumbered("0123452222", true)
		order := f.released(100000)
		f.payments.SweepMoney(f.ctx, clock.Now())
		if p := f.payout(order.ID); p.FailureReason != reasonNewAccountHold(*third.PayoutHoldUntil) {
			t.Fatalf("payout = %+v", p)
		}

		// Removing the third makes the second (newest usable) the default,
		// still on its own hold, not a new one.
		promoted, err := f.payments.RemovePaymentMethod(f.ctx, f.seller.ID, third.ID)
		if err != nil || promoted == nil || promoted.ID != second.ID {
			t.Fatalf("promoted = %+v, %v", promoted, err)
		}
		f.payments.SweepMoney(f.ctx, clock.Now())
		if p := f.payout(order.ID); p.Status != db.PayoutStatusHeld || p.FailureReason != reasonNewAccountHold(*second.PayoutHoldUntil) {
			t.Fatalf("after removing the third: %+v", p)
		}

		// Removing that one too goes back to the trusted first account.
		if promoted, err := f.payments.RemovePaymentMethod(f.ctx, f.seller.ID, second.ID); err != nil || promoted.ID != first.ID {
			t.Fatalf("promoted = %+v, %v", promoted, err)
		}
		f.payments.SweepMoney(f.ctx, clock.Now())
		if p := f.payout(order.ID); p.Status != db.PayoutStatusCompleted || *p.PaymentMethodID != first.ID {
			t.Fatalf("after removing the second: %+v", p)
		}
	})
	t.Run("no account left", func(t *testing.T) {
		f, clock := newHoldFixture(t)
		first := f.addNumbered("0123456789", false)
		second := f.addNumbered("0123451111", true)
		order := f.released(100000)
		f.payments.SweepMoney(f.ctx, clock.Now())
		for _, id := range []uuid.UUID{second.ID, first.ID} {
			if _, err := f.payments.RemovePaymentMethod(f.ctx, f.seller.ID, id); err != nil {
				t.Fatal(err)
			}
		}
		f.payments.SweepMoney(f.ctx, clock.Now())
		if p := f.payout(order.ID); p.Status != db.PayoutStatusHeld || p.FailureReason != reasonNoAccount {
			t.Fatalf("payout = %+v", p)
		}
		// Not the first account ever any more (removed ones count): held.
		again := f.addNumbered("0123456789", false)
		if again.TrustedAt != nil || again.PayoutHoldUntil == nil {
			t.Fatalf("re-added account: trusted %v, hold %v", again.TrustedAt, again.PayoutHoldUntil)
		}
		f.payments.SweepMoney(f.ctx, clock.Now())
		if p := f.payout(order.ID); !strings.HasPrefix(p.FailureReason, "New bank account") {
			t.Fatalf("payout = %+v", p)
		}
	})
}

func TestPayoutAlreadyAtPaystackIsUntouchedByAccountChanges(t *testing.T) {
	f, clock := newHoldFixture(t)
	first := f.addNumbered("0123456789", false)
	f.paystack.transfer = "pending"
	order := f.released(100000)
	f.payments.SweepMoney(f.ctx, clock.Now())
	before := f.payout(order.ID)
	if before.Status != db.PayoutStatusProcessing {
		t.Fatalf("status = %s", before.Status)
	}
	f.addNumbered("0123459999", true)
	if _, err := f.payments.RemovePaymentMethod(f.ctx, f.seller.ID, first.ID); err != nil {
		t.Fatal(err)
	}
	f.payments.SweepMoney(f.ctx, clock.Now())
	after := f.payout(order.ID)
	if after.Status != db.PayoutStatusProcessing || after.Reference != before.Reference ||
		*after.PaymentMethodID != first.ID || after.RecipientCode != before.RecipientCode {
		t.Fatalf("processing payout changed: %+v", after)
	}
	if n := len(f.paystack.calls("/transfer")); n != 1 {
		t.Fatalf("transfers = %d", n)
	}
	f.webhook("transfer.success", "reference", after.Reference)
	if p := f.payout(order.ID); p.Status != db.PayoutStatusCompleted {
		t.Fatalf("status = %s", p.Status)
	}
}

func TestEmailedCodeLiftsTheHold(t *testing.T) {
	f, clock := newHoldFixture(t)
	f.addNumbered("0123456789", false)
	held := f.addNumbered("0123459999", true)
	order := f.released(100000)

	// Another user can't ask for or use a code for this account.
	other := f.signUp("other@example.com", "Chidi Obi", true)
	if _, _, err := f.payments.StartPayoutAccountConfirm(other.ID, held.ID); !errors.Is(err, ErrPayoutAccountNotFound) {
		t.Fatalf("other user's start = %v", err)
	}

	// Expired.
	code, _, err := f.payments.StartPayoutAccountConfirm(f.seller.ID, held.ID)
	if err != nil || len(code) != 6 {
		t.Fatalf("code %q, %v", code, err)
	}
	clock.Advance(11 * time.Minute)
	if _, err := f.payments.ConfirmPayoutAccount(f.seller.ID, held.ID, code); !errors.Is(err, ErrPayoutConfirmExpired) {
		t.Fatalf("expired code = %v", err)
	}

	// Wrong, then someone else's, then right.
	code, _, _ = f.payments.StartPayoutAccountConfirm(f.seller.ID, held.ID)
	wrong := "000000"
	if code == wrong {
		wrong = "111111"
	}
	if _, err := f.payments.ConfirmPayoutAccount(f.seller.ID, held.ID, wrong); !errors.Is(err, ErrPayoutConfirmCode) {
		t.Fatalf("wrong code = %v", err)
	}
	if _, err := f.payments.ConfirmPayoutAccount(other.ID, held.ID, code); !errors.Is(err, ErrPayoutAccountNotFound) {
		t.Fatalf("other user's confirm = %v", err)
	}
	if got := f.account(held.ID); got.TrustedAt != nil {
		t.Fatal("trusted before the right code")
	}
	confirmed, err := f.payments.ConfirmPayoutAccount(f.seller.ID, held.ID, " "+code+" ")
	if err != nil || confirmed.TrustedAt == nil || confirmed.PayoutHoldUntil != nil {
		t.Fatalf("confirmed = %+v, %v", confirmed, err)
	}
	// Used once only.
	if _, err := f.payments.ConfirmPayoutAccount(f.seller.ID, held.ID, code); err == nil {
		t.Fatal("a used code worked again")
	}
	f.payments.SweepMoney(f.ctx, clock.Now())
	if p := f.payout(order.ID); p.Status != db.PayoutStatusCompleted || *p.PaymentMethodID != held.ID {
		t.Fatalf("payout after confirming = %+v", p)
	}
}

func TestConfirmCodeStopsAfterFiveWrongTries(t *testing.T) {
	f, _ := newHoldFixture(t)
	f.addNumbered("0123456789", false)
	held := f.addNumbered("0123459999", false)
	code, _, _ := f.payments.StartPayoutAccountConfirm(f.seller.ID, held.ID)
	wrong := "000000"
	if code == wrong {
		wrong = "111111"
	}
	for i := 0; i < payoutConfirmMaxAttempts; i++ {
		_, _ = f.payments.ConfirmPayoutAccount(f.seller.ID, held.ID, wrong)
	}
	if _, err := f.payments.ConfirmPayoutAccount(f.seller.ID, held.ID, code); !errors.Is(err, ErrPayoutConfirmExpired) {
		t.Fatalf("right code after 5 wrong tries = %v", err)
	}
}

func TestPayoutAccountChangesAreReported(t *testing.T) {
	f, _ := newHoldFixture(t)
	first := f.addNumbered("0123456789", false)
	second := f.addNumbered("0123459999", false)
	if err := f.payments.SetDefaultPaymentMethod(f.ctx, f.seller.ID, second.ID); err != nil {
		t.Fatal(err)
	}
	// Already the default: nothing changes, nothing is sent.
	if err := f.payments.SetDefaultPaymentMethod(f.ctx, f.seller.ID, second.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := f.payments.RemovePaymentMethod(f.ctx, f.seller.ID, second.ID); err != nil {
		t.Fatal(err)
	}

	added := f.eventsOf(EventPayoutAccountAdded)
	defaults := f.eventsOf(EventPayoutAccountDefault)
	removed := f.eventsOf(EventPayoutAccountRemoved)
	if len(added) != 2 || len(removed) != 1 || len(defaults) != 2 {
		t.Fatalf("added %d, removed %d, default %d", len(added), len(removed), len(defaults))
	}
	if defaults[0].Account.ID != second.ID || defaults[0].Automatic || defaults[0].Account.PayoutHoldUntil == nil {
		t.Fatalf("made default = %+v", defaults[0])
	}
	if defaults[1].Account.ID != first.ID || !defaults[1].Automatic {
		t.Fatalf("auto-promoted = %+v", defaults[1])
	}
	if removed[0].Account.ID != second.ID || removed[0].Account.DeletedAt == nil {
		t.Fatalf("removed = %+v", removed[0])
	}
	for _, ev := range append(append(added, defaults...), removed...) {
		if ev.Account.UserID != f.seller.ID || ev.Account.AccountNumberLast4 == "" {
			t.Fatalf("event account = %+v", ev.Account)
		}
	}
}

func TestBusinessPayoutAccountIsReportedAndHeld(t *testing.T) {
	f, _ := newHoldFixture(t)
	f.addNumbered("0123456789", false)
	f.payments.mu.Lock()
	f.payments.businesses[f.seller.ID] = &db.BusinessVerification{ID: uuid.New(), UserID: f.seller.ID, BusinessName: "ADA OBI", Status: db.BusinessVerified}
	f.payments.mu.Unlock()
	m, err := f.payments.AddPayoutAccount(f.ctx, f.seller.ID, AddPayoutAccountInput{AccountNumber: "0123457777", BankCode: "058", AccountType: PayoutAccountBusiness})
	if err != nil {
		t.Fatal(err)
	}
	if m.AccountType != PayoutAccountBusiness || m.PayoutHoldUntil == nil || m.TrustedAt != nil {
		t.Fatalf("business account = %+v", m)
	}
	added := f.eventsOf(EventPayoutAccountAdded)
	if len(added) != 2 || added[1].Account.ID != m.ID || added[1].Account.AccountType != PayoutAccountBusiness {
		t.Fatalf("added events = %+v", added)
	}
}

func TestAccountsSavedBeforeTheHoldAreTrusted(t *testing.T) {
	payments, _ := paymentTestFixture("test-secret")
	user := uuid.New()
	old := seedBankAccount(payments, user, "4821", PayoutNameMatched, true, 48*time.Hour)
	until := time.Now().Add(time.Hour)
	held := seedBankAccount(payments, user, "1180", PayoutNameMatched, false, time.Hour)
	held.PayoutHoldUntil = &until
	trustExistingPayoutAccounts(payments.paymentMethods)
	if old.TrustedAt == nil || !old.TrustedAt.Equal(old.CreatedAt) || old.PayoutHoldUntil != nil {
		t.Fatalf("existing account = %+v", old)
	}
	if held.TrustedAt != nil || held.PayoutHoldUntil == nil {
		t.Fatalf("held account changed: %+v", held)
	}
}

func TestPayoutHoldSurvivesSaveAndRestore(t *testing.T) {
	f, _ := newHoldFixture(t)
	f.addNumbered("0123456789", false)
	held := f.addNumbered("0123459999", true)
	ps := PersistentServices{Auth: f.auth, Listings: f.listings, Orders: f.orders, Escrow: f.escrow, Payments: f.payments,
		Disputes: NewDisputeService(f.orders, f.escrow, f.auth), KYC: NewKYCService(f.auth, nil),
		Moderation: NewModerationService(f.auth, nil, f.orders, nil), Notifications: NewNotificationService(),
		Waitlist: NewWaitlistService(), Support: NewSupportService()}
	saved, err := ps.Export()
	if err != nil {
		t.Fatal(err)
	}
	restoredPayments := NewPaymentService("sk_test_fake", f.escrow, f.orders, f.auth)
	ps.Payments = restoredPayments
	if err := ps.Restore(saved); err != nil {
		t.Fatal(err)
	}
	for _, m := range restoredPayments.paymentMethods[f.seller.ID] {
		if m.ID == held.ID && (m.PayoutHoldUntil == nil || !m.PayoutHoldUntil.Equal(*held.PayoutHoldUntil) || m.TrustedAt != nil) {
			t.Fatalf("restored held account = %+v", m)
		}
		if m.ID != held.ID && m.TrustedAt == nil {
			t.Fatalf("restored first account lost its trust: %+v", m)
		}
	}
}
