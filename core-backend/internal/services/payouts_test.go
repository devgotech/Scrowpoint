package services

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// fakePaystack answers the Paystack calls payouts and refunds make.
type fakePaystack struct {
	mu       sync.Mutex
	requests []fakeRequest
	// transfer is what POST /transfer answers: a status ("success",
	// "pending", "failed", "otp"), "refuse" (HTTP 400) or "down" (HTTP 502).
	transfer string
	verify   string // GET /transfer/verify: a status, or "missing" (404)
	refund   string // POST /refund: a status, "refuse" or "conflict" (409)
	// lookup is what GET /refund?reference= finds: a status, or "" for none.
	lookup string
	server   *httptest.Server
}

type fakeRequest struct {
	method, path string
	body         map[string]any
}

func newFakePaystack(t *testing.T) *fakePaystack {
	f := &fakePaystack{transfer: "success", verify: "success", refund: "pending"}
	f.server = httptest.NewServer(http.HandlerFunc(f.serve))
	t.Cleanup(f.server.Close)
	return f
}

func (f *fakePaystack) serve(w http.ResponseWriter, r *http.Request) {
	var body map[string]any
	raw, _ := io.ReadAll(r.Body)
	_ = json.Unmarshal(raw, &body)
	f.mu.Lock()
	f.requests = append(f.requests, fakeRequest{r.Method, r.URL.Path, body})
	transfer, verify, refund, lookup := f.transfer, f.verify, f.refund, f.lookup
	f.mu.Unlock()

	ok := func(data any) {
		_ = json.NewEncoder(w).Encode(map[string]any{"status": true, "message": "ok", "data": data})
	}
	no := func(code int, msg string) {
		w.WriteHeader(code)
		_ = json.NewEncoder(w).Encode(map[string]any{"status": false, "message": msg})
	}
	switch {
	case r.URL.Path == "/bank/resolve":
		ok(map[string]any{"account_name": "ADA OBI"})
	case r.URL.Path == "/transferrecipient":
		ok(map[string]any{"recipient_code": "RCP_" + fmt.Sprint(body["account_number"])})
	case r.URL.Path == "/transfer":
		switch transfer {
		case "refuse":
			no(http.StatusBadRequest, "Your balance is not enough to fulfil this request")
		case "down":
			w.WriteHeader(http.StatusBadGateway)
		default:
			ok(map[string]any{"status": transfer, "transfer_code": "TRF_1", "reference": body["reference"]})
		}
	case strings.HasPrefix(r.URL.Path, "/transfer/verify/"):
		if verify == "missing" {
			no(http.StatusNotFound, "Transfer not found")
			return
		}
		ok(map[string]any{"status": verify, "transfer_code": "TRF_1"})
	case r.URL.Path == "/refund" && r.Method == http.MethodGet:
		if lookup == "" {
			ok([]any{})
			return
		}
		ok([]any{map[string]any{"id": 9002, "status": lookup, "reference": r.URL.Query().Get("reference")}})
	case r.URL.Path == "/refund":
		if refund == "conflict" {
			no(http.StatusConflict, "Duplicate refund reference")
			return
		}
		if refund == "refuse" {
			no(http.StatusBadRequest, "Transaction has been fully reversed")
			return
		}
		ok(map[string]any{"id": 9001, "status": refund})
	case strings.HasPrefix(r.URL.Path, "/refund/"):
		ok(map[string]any{"status": "processed"})
	default:
		no(http.StatusNotFound, "no route")
	}
}

// calls lists the requests to path (for /refund, only the refunds sent).
func (f *fakePaystack) calls(path string) []fakeRequest {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []fakeRequest
	for _, r := range f.requests {
		if r.path == path && (r.method == http.MethodPost || path != "/refund") {
			out = append(out, r)
		}
	}
	return out
}

type moneyFixture struct {
	t        *testing.T
	ctx      context.Context
	paystack *fakePaystack
	auth     *AuthService
	listings *ListingService
	orders   *OrderService
	escrow   *EscrowService
	payments *PaymentService
	events   *eventRecorder
	seller   *db.User
	buyer    *db.User
}

func newMoneyFixture(t *testing.T, secret string) *moneyFixture {
	t.Helper()
	t.Setenv("ENV", "test")
	t.Setenv("ALLOW_DEV_MOCK_PAYMENTS", "false")
	paystack := newFakePaystack(t)
	auth := NewAuthService()
	listings := NewListingService(auth)
	orders := NewOrderService(listings, auth)
	escrow := NewEscrowService(orders, auth)
	payments := NewPaymentService(secret, escrow, orders, auth, PaymentServiceConfig{PaystackAPIBaseURL: paystack.server.URL})
	events, rec := NewEvents(), &eventRecorder{}
	events.Listen(rec.listen)
	payments.SetEvents(events)
	f := &moneyFixture{t: t, ctx: context.Background(), paystack: paystack, auth: auth, listings: listings,
		orders: orders, escrow: escrow, payments: payments, events: rec}
	f.seller = f.signUp("seller@example.com", "Ada Obi", true)
	f.buyer = f.signUp("buyer@example.com", "Tunde Bakare", false)
	return f
}

func (f *moneyFixture) signUp(email, name string, verified bool) *db.User {
	f.t.Helper()
	u, err := f.auth.SignUp(f.ctx, SignUpInput{Email: email, Password: "password-123", Name: name})
	if err != nil {
		f.t.Fatal(err)
	}
	f.auth.Mu.Lock()
	stored := f.auth.UsersByID[u.ID]
	if verified {
		stored.KYCStatus = db.KYCApproved
		stored.LegalName = strings.ToUpper(name)
	}
	f.auth.Mu.Unlock()
	return stored
}

func (f *moneyFixture) addAccount() *db.SavedPaymentMethod {
	f.t.Helper()
	m, err := f.payments.AddPayoutAccount(f.ctx, f.seller.ID, AddPayoutAccountInput{AccountNumber: "0123456789", BankCode: "058"})
	if err != nil || !payoutAccountUsable(m) {
		f.t.Fatalf("payout account = %+v, %v", m, err)
	}
	return m
}

// paidOrder is an order the buyer paid through Paystack, in funds_held.
func (f *moneyFixture) paidOrder(price float64) *db.Order {
	f.t.Helper()
	listing := &db.Listing{ID: uuid.New(), SellerID: f.seller.ID, Brand: "Apple", Model: "iPhone", Price: price, Currency: "NGN", Status: db.ListingLocked}
	f.listings.ListingsByID[listing.ID] = listing
	quote, _ := db.CalculateEscrowQuote(price, "NGN")
	now := time.Now()
	order := &db.Order{ID: uuid.New(), ListingID: listing.ID, BuyerID: f.buyer.ID, EscrowState: db.EscrowStateCreated,
		ItemPrice: price, PlatformFee: quote.PlatformFee, GatewayFee: quote.GatewayFee, TotalAmount: quote.TotalDue,
		Currency: "NGN", Listing: listing, CreatedAt: now, UpdatedAt: now}
	f.orders.Mu.Lock()
	f.orders.OrdersByID[order.ID] = order
	f.orders.OrdersByBuyer[f.buyer.ID] = append(f.orders.OrdersByBuyer[f.buyer.ID], order.ID)
	f.orders.OrdersBySeller[f.seller.ID] = append(f.orders.OrdersBySeller[f.seller.ID], order.ID)
	f.orders.Mu.Unlock()
	ref := "SP-CHG-" + order.ID.String()[:8]
	if _, err := f.escrow.FundEscrow(f.ctx, order.ID, f.buyer.ID, db.PaymentMethodCard, ref); err != nil {
		f.t.Fatal(err)
	}
	f.payments.mu.Lock()
	f.payments.payments[ref] = &db.Payment{ID: uuid.New(), OrderID: order.ID, Amount: order.TotalAmount, Currency: "NGN",
		Status: db.PaymentStatusFunded, GatewayReference: ref}
	f.payments.mu.Unlock()
	return order
}

func (f *moneyFixture) release(order *db.Order) {
	f.t.Helper()
	f.orders.Mu.Lock()
	f.orders.OrdersByID[order.ID].EscrowState = db.EscrowStateInspectionPeriod
	f.orders.Mu.Unlock()
	if _, err := f.escrow.ReleaseFundsToSeller(f.ctx, order.ID, false, "test"); err != nil {
		f.t.Fatal(err)
	}
}

func (f *moneyFixture) payout(orderID uuid.UUID) db.Payout {
	f.t.Helper()
	f.payments.mu.RLock()
	defer f.payments.mu.RUnlock()
	p := f.payments.payoutForOrderLocked(orderID)
	if p == nil {
		f.t.Fatal("no payout for the order")
	}
	return *p
}

func (f *moneyFixture) refund(orderID uuid.UUID) db.Refund {
	f.t.Helper()
	r := f.payments.RefundForOrder(orderID)
	if r == nil {
		f.t.Fatal("no refund for the order")
	}
	return *r
}

func (f *moneyFixture) count(kind EventKind) int {
	n := 0
	for _, k := range f.events.kinds() {
		if k == kind {
			n++
		}
	}
	return n
}

func (f *moneyFixture) webhook(event, field, value string) {
	f.t.Helper()
	payload := fmt.Sprintf(`{"event":%q,"data":{%q:%q,"status":"x"}}`, event, field, value)
	if err := f.payments.HandlePaystackWebhook(f.ctx, []byte(payload)); err != nil {
		f.t.Fatalf("webhook %s: %v", event, err)
	}
}

func TestReleasedOrderIsTransferredToTheSellerOnce(t *testing.T) {
	f := newMoneyFixture(t, "sk_test_fake")
	f.addAccount()
	order := f.paidOrder(200000)
	f.release(order)

	f.payments.SweepMoney(f.ctx, time.Now())
	f.payments.SweepMoney(f.ctx, time.Now())

	transfers := f.paystack.calls("/transfer")
	if len(transfers) != 1 {
		t.Fatalf("transfers = %d, want 1", len(transfers))
	}
	body := transfers[0].body
	ref := "SP-PO-" + strings.ToUpper(order.ID.String()[:8]) + "-1"
	if body["amount"] != float64(20000000) || body["recipient"] != "RCP_0123456789" || body["reference"] != ref || body["source"] != "balance" {
		t.Fatalf("transfer request = %+v", body)
	}
	p := f.payout(order.ID)
	if p.Status != db.PayoutStatusCompleted || p.PaidAt == nil || p.Amount != 200000 || p.Account == "" {
		t.Fatalf("payout = %+v", p)
	}
	if f.count(EventPayoutSent) != 1 {
		t.Fatalf("payout_sent events = %d", f.count(EventPayoutSent))
	}
	summary, _ := f.payments.GetSellerEarningsSummary(f.ctx, f.seller.ID)
	if summary.AvailableBalance != 0 || summary.TotalPaidOut != 200000 {
		t.Fatalf("summary = %+v", summary)
	}
}

func TestPendingTransferCompletesByWebhookOrCheck(t *testing.T) {
	f := newMoneyFixture(t, "sk_test_fake")
	f.addAccount()
	f.paystack.transfer = "pending"
	first, second := f.paidOrder(100000), f.paidOrder(120000)
	f.release(first)
	f.release(second)
	f.payments.SweepMoney(f.ctx, time.Now())
	if p := f.payout(first.ID); p.Status != db.PayoutStatusProcessing {
		t.Fatalf("status = %s, want processing", p.Status)
	}
	summary, _ := f.payments.GetSellerEarningsSummary(f.ctx, f.seller.ID)
	if summary.AvailableBalance != 220000 {
		t.Fatalf("owed while sending = %.2f, want 220000", summary.AvailableBalance)
	}

	// The webhook completes the first, twice without a second email.
	f.webhook("transfer.success", "reference", f.payout(first.ID).Reference)
	f.webhook("transfer.success", "reference", f.payout(first.ID).Reference)
	if p := f.payout(first.ID); p.Status != db.PayoutStatusCompleted || f.count(EventPayoutSent) != 1 {
		t.Fatalf("after webhook: %s, %d sent events", p.Status, f.count(EventPayoutSent))
	}

	// No webhook for the second: after 10 minutes we ask Paystack.
	f.payments.SweepMoney(f.ctx, time.Now().Add(11*time.Minute))
	if p := f.payout(second.ID); p.Status != db.PayoutStatusCompleted {
		t.Fatalf("after check: %s", p.Status)
	}
}

func TestRefusedTransferWaitsForAnAdminOrANewAccount(t *testing.T) {
	f := newMoneyFixture(t, "sk_test_fake")
	f.addAccount()
	f.paystack.transfer = "refuse"
	order := f.paidOrder(100000)
	f.release(order)
	f.payments.SweepMoney(f.ctx, time.Now())
	p := f.payout(order.ID)
	if p.Status != db.PayoutStatusFailed || !strings.Contains(p.FailureReason, "balance is not enough") {
		t.Fatalf("payout = %+v", p)
	}
	if f.count(EventPayoutFailed) != 1 {
		t.Fatalf("failed events = %d", f.count(EventPayoutFailed))
	}
	f.payments.SweepMoney(f.ctx, time.Now())
	if n := len(f.paystack.calls("/transfer")); n != 1 {
		t.Fatalf("retried on its own to the same account: %d transfers", n)
	}

	if _, err := f.payments.RetryPayout(p.SellerID, p.ID); !errors.Is(err, ErrSelfReview) {
		t.Fatalf("retrying your own payout = %v, want the self-review refusal", err)
	}
	f.paystack.transfer = "success"
	if _, err := f.payments.RetryPayout(uuid.New(), p.ID); err != nil {
		t.Fatal(err)
	}
	f.payments.SweepMoney(f.ctx, time.Now())
	p = f.payout(order.ID)
	if p.Status != db.PayoutStatusCompleted || !strings.HasSuffix(p.Reference, "-2") {
		t.Fatalf("after retry: %+v", p)
	}
	if _, err := f.payments.RetryPayout(uuid.New(), p.ID); err != ErrNothingToRetry {
		t.Fatalf("retry of a paid payout = %v", err)
	}
}

func TestPayoutIsHeldUntilTheSellerCanBePaid(t *testing.T) {
	f := newMoneyFixture(t, "sk_test_fake")
	order := f.paidOrder(100000)
	f.release(order)
	f.payments.SweepMoney(f.ctx, time.Now())
	f.payments.SweepMoney(f.ctx, time.Now())
	if p := f.payout(order.ID); p.Status != db.PayoutStatusHeld || p.FailureReason != reasonNoAccount {
		t.Fatalf("payout = %+v", p)
	}
	if f.count(EventPayoutHeld) != 1 {
		t.Fatalf("held events = %d, want 1 over two sweeps", f.count(EventPayoutHeld))
	}

	f.addAccount()
	f.payments.SweepMoney(f.ctx, time.Now())
	if p := f.payout(order.ID); p.Status != db.PayoutStatusCompleted {
		t.Fatalf("after adding an account: %+v", p)
	}
}

func TestAccountSavedBeforePayoutsMustBeAddedAgain(t *testing.T) {
	f := newMoneyFixture(t, "sk_test_fake")
	m := f.addAccount()
	f.payments.mu.Lock()
	delete(f.payments.recipientCodes, m.ID)
	f.payments.mu.Unlock()
	order := f.paidOrder(100000)
	f.release(order)
	f.payments.SweepMoney(f.ctx, time.Now())
	if p := f.payout(order.ID); p.Status != db.PayoutStatusHeld || p.FailureReason != reasonReaddAccount {
		t.Fatalf("payout = %+v", p)
	}
}

func TestUnverifiedSellerIsHeld(t *testing.T) {
	f := newMoneyFixture(t, "sk_test_fake")
	f.addAccount()
	f.auth.Mu.Lock()
	f.seller.KYCStatus = db.KYCPending
	f.auth.Mu.Unlock()
	order := f.paidOrder(100000)
	f.release(order)
	f.payments.SweepMoney(f.ctx, time.Now())
	if p := f.payout(order.ID); p.Status != db.PayoutStatusHeld || p.FailureReason != reasonNeedsKYC {
		t.Fatalf("payout = %+v", p)
	}
}

func TestTransferWithNoAnswerIsCheckedNotResent(t *testing.T) {
	f := newMoneyFixture(t, "sk_test_fake")
	f.addAccount()
	f.paystack.transfer = "down"
	order := f.paidOrder(100000)
	f.release(order)
	f.payments.SweepMoney(f.ctx, time.Now())
	f.payments.SweepMoney(f.ctx, time.Now().Add(time.Minute))
	if p := f.payout(order.ID); p.Status != db.PayoutStatusProcessing || len(f.paystack.calls("/transfer")) != 1 {
		t.Fatalf("payout %s after %d transfers, want processing after 1", p.Status, len(f.paystack.calls("/transfer")))
	}
	// Paystack never got it: back to pending, then sent with a new reference.
	f.paystack.verify, f.paystack.transfer = "missing", "success"
	f.payments.SweepMoney(f.ctx, time.Now().Add(11*time.Minute))
	f.payments.SweepMoney(f.ctx, time.Now().Add(12*time.Minute))
	p := f.payout(order.ID)
	if p.Status != db.PayoutStatusCompleted || !strings.HasSuffix(p.Reference, "-2") {
		t.Fatalf("payout = %+v", p)
	}
}

func TestRefundGoesBackThroughPaystack(t *testing.T) {
	f := newMoneyFixture(t, "sk_test_fake")
	order := f.paidOrder(100000)
	refunded, err := f.escrow.RefundBuyer(f.ctx, order.ID, "test")
	if err != nil || refunded.BuyerRefundAmount != 100000 || refunded.EscrowState != db.EscrowStateRefunded {
		t.Fatalf("refund = %+v, %v", refunded, err)
	}
	f.payments.SweepMoney(f.ctx, time.Now())
	calls := f.paystack.calls("/refund")
	if len(calls) != 1 || calls[0].body["amount"] != float64(10000000) || calls[0].body["transaction"] != "SP-CHG-"+order.ID.String()[:8] {
		t.Fatalf("refund calls = %+v", calls)
	}
	r := f.refund(order.ID)
	if r.Status != db.RefundStatusProcessing || r.GatewayRefundID != "9001" {
		t.Fatalf("refund = %+v", r)
	}
	f.webhook("refund.processed", "transaction_reference", r.TransactionReference)
	if r := f.refund(order.ID); r.Status != db.RefundStatusCompleted || r.ProcessedAt == nil {
		t.Fatalf("after webhook: %+v", r)
	}
	f.payments.SweepMoney(f.ctx, time.Now())
	if n := len(f.paystack.calls("/refund")); n != 1 {
		t.Fatalf("refund sent %d times", n)
	}
	if n := len(f.paystack.calls("/transfer")); n != 0 {
		t.Fatalf("a refunded order paid the seller (%d transfers)", n)
	}
}

func TestRefundWithFeeReturnsEverythingPaid(t *testing.T) {
	f := newMoneyFixture(t, "sk_test_fake")
	order := f.paidOrder(100000)
	if _, err := f.escrow.RefundBuyerWithFee(f.ctx, order.ID, true, "seller never shipped"); err != nil {
		t.Fatal(err)
	}
	f.payments.SweepMoney(f.ctx, time.Now())
	r := f.refund(order.ID)
	if r.Amount != order.TotalAmount || !r.IncludesFee {
		t.Fatalf("refund = %+v, want %.2f with the fee", r, order.TotalAmount)
	}
	// Processing too long without a webhook: we ask Paystack.
	f.payments.SweepMoney(f.ctx, time.Now().Add(11*time.Minute))
	if r := f.refund(order.ID); r.Status != db.RefundStatusCompleted {
		t.Fatalf("after check: %+v", r)
	}
}

func TestTwoRefundsAtOnceRefundOnce(t *testing.T) {
	f := newMoneyFixture(t, "sk_test_fake")
	order := f.paidOrder(100000)
	var wg sync.WaitGroup
	results := make(chan error, 4)
	for i := 0; i < 4; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, err := f.escrow.RefundBuyer(f.ctx, order.ID, "race")
			results <- err
		}()
	}
	wg.Wait()
	close(results)
	ok := 0
	for err := range results {
		if err == nil {
			ok++
		}
	}
	if ok != 1 {
		t.Fatalf("%d refunds succeeded, want 1", ok)
	}
}

func TestPartialRefundPaysEachSide(t *testing.T) {
	f := newMoneyFixture(t, "sk_test_fake")
	f.addAccount()
	order := f.paidOrder(100001)
	f.orders.Mu.Lock()
	f.orders.OrdersByID[order.ID].EscrowState = db.EscrowStateDisputed
	f.orders.Mu.Unlock()
	split, err := f.escrow.RefundPart(f.ctx, order.ID, 30000, false, "both at fault")
	if err != nil {
		t.Fatal(err)
	}
	if split.EscrowState != db.EscrowStateReleasedManual || split.BuyerRefundAmount != 30000 || split.SellerPayoutAmount != 70001 {
		t.Fatalf("split = %s, refund %.2f, payout %.2f", split.EscrowState, split.BuyerRefundAmount, split.SellerPayoutAmount)
	}
	f.payments.SweepMoney(f.ctx, time.Now())
	if p := f.payout(order.ID); p.Amount != 70001 || p.Status != db.PayoutStatusCompleted {
		t.Fatalf("payout = %+v", p)
	}
	if r := f.refund(order.ID); r.Amount != 30000 {
		t.Fatalf("refund = %+v", r)
	}
	if _, err := f.escrow.RefundPart(f.ctx, order.ID, 30000, false, "again"); err == nil {
		t.Fatal("split twice")
	}
}

func TestRefundWithoutAPaystackPaymentIsHeld(t *testing.T) {
	f := newMoneyFixture(t, "sk_test_fake")
	order := f.paidOrder(100000)
	f.payments.mu.Lock()
	for ref, p := range f.payments.payments {
		if p.OrderID == order.ID {
			delete(f.payments.payments, ref)
		}
	}
	f.payments.mu.Unlock()
	if _, err := f.escrow.RefundBuyer(f.ctx, order.ID, "test"); err != nil {
		t.Fatal(err)
	}
	f.payments.SweepMoney(f.ctx, time.Now())
	if r := f.refund(order.ID); r.Status != db.RefundStatusHeld || r.FailureReason != reasonNoPayment {
		t.Fatalf("refund = %+v", r)
	}
}

func TestWithoutPaystackMoneyWaitsAndDevModeSimulates(t *testing.T) {
	f := newMoneyFixture(t, "")
	f.addAccount() // test-mode bank lookup, no recipient
	order := f.paidOrder(100000)
	f.release(order)
	f.payments.SweepMoney(f.ctx, time.Now())
	if p := f.payout(order.ID); p.Status != db.PayoutStatusHeld || p.FailureReason != reasonNotSwitchedOn || f.count(EventPayoutHeld) != 0 {
		t.Fatalf("payout = %+v (held events %d)", p, f.count(EventPayoutHeld))
	}

	t.Setenv("ENV", "development")
	t.Setenv("ALLOW_DEV_MOCK_PAYMENTS", "true")
	f.payments.SweepMoney(f.ctx, time.Now())
	if p := f.payout(order.ID); p.Status != db.PayoutStatusCompleted || !strings.HasPrefix(p.GatewayTransferCode, "TEST_") {
		t.Fatalf("dev payout = %+v", p)
	}
	if n := len(f.paystack.calls("/transfer")); n != 0 {
		t.Fatalf("dev mode called Paystack %d times", n)
	}
}

func TestPayoutRecipientsSurviveSaveAndRestore(t *testing.T) {
	f := newMoneyFixture(t, "sk_test_fake")
	m := f.addAccount()
	f.paystack.transfer = "pending"
	order := f.paidOrder(100000)
	f.release(order)
	f.payments.SweepMoney(f.ctx, time.Now())

	ps := PersistentServices{Auth: f.auth, Listings: f.listings, Orders: f.orders, Escrow: f.escrow, Payments: f.payments,
		Disputes: NewDisputeService(f.orders, f.escrow, f.auth), KYC: NewKYCService(f.auth, nil),
		Moderation: NewModerationService(f.auth, nil, f.orders, nil), Notifications: NewNotificationService(),
		Waitlist: NewWaitlistService(), Support: NewSupportService()}
	states, err := ps.Export()
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(states["orders"]), "RCP_") {
		t.Fatal("recipient code leaked into order state")
	}
	restored := NewPaymentService("sk_test_fake", f.escrow, f.orders, f.auth)
	ps.Payments = restored
	if err := ps.Restore(states); err != nil {
		t.Fatal(err)
	}
	if restored.recipientCodes[m.ID] != "RCP_0123456789" {
		t.Fatalf("recipient code lost: %q", restored.recipientCodes[m.ID])
	}
	restored.mu.RLock()
	p := restored.payoutForOrderLocked(order.ID)
	restored.mu.RUnlock()
	if p == nil || p.RecipientCode != "RCP_0123456789" || p.Status != db.PayoutStatusProcessing {
		t.Fatalf("restored payout = %+v", p)
	}
}

func TestPayoutJSONHidesTheRecipientCode(t *testing.T) {
	raw, _ := json.Marshal(db.Payout{RecipientCode: "RCP_secret"})
	if strings.Contains(string(raw), "RCP_secret") {
		t.Fatalf("payout JSON shows the recipient: %s", raw)
	}
}
