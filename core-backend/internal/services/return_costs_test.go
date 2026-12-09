package services

import (
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// returnCostFixture is a money fixture with a dispute on a paid order whose
// return the buyer has sent.
func returnCostFixture(t *testing.T) (*moneyFixture, *DisputeService, *db.Order, *db.Dispute) {
	t.Helper()
	f := newMoneyFixture(t, "sk_test_fake")
	f.addAccount()
	disputes := NewDisputeService(f.orders, f.escrow, f.auth)
	f.payments.SetDisputes(disputes)
	order := f.paidOrder(150000)
	now := time.Now()
	d := &db.Dispute{ID: uuid.New(), OrderID: order.ID, Status: db.DisputeStatusSellerReview,
		ReturnStage: db.ReturnStageAwaitingReturn, CreatedAt: now, UpdatedAt: now}
	disputes.DisputesByID[d.ID] = d
	return f, disputes, order, d
}

func receiptKey(owner uuid.UUID) string {
	return ShippingProofFolder + "/" + owner.String() + "/" + uuid.New().String() + ".jpg"
}

func settleForBuyer(disputes *DisputeService, d *db.Dispute) {
	disputes.Mu.Lock()
	outcome := db.MediationOutcomeRefundBuyer
	d.Status, d.MediationOutcome, d.ReturnStage = db.DisputeStatusResolved, &outcome, db.ReturnStageAccepted
	disputes.Mu.Unlock()
}

func TestReturnCostClaimRules(t *testing.T) {
	f, _, order, d := returnCostFixture(t)
	claim := func(by uuid.UUID, in ClaimReturnCostInput) error {
		_, err := f.payments.ClaimReturnCost(f.ctx, by, d.ID, in)
		return err
	}
	valid := ClaimReturnCostInput{Amount: 6500, ReceiptKeys: []string{receiptKey(f.buyer.ID)}, Note: "GIG from Ikeja to Abuja"}

	if err := claim(f.buyer.ID, valid); !errors.Is(err, ErrReturnCostNoReturn) {
		t.Fatalf("before sending it back: %v", err)
	}
	d.ReturnStage = db.ReturnStageShipped

	cases := []struct {
		name string
		by   uuid.UUID
		in   ClaimReturnCostInput
		want error
	}{
		{"seller", f.seller.ID, valid, ErrNotDisputeParty},
		{"zero", f.buyer.ID, ClaimReturnCostInput{Amount: 0, ReceiptKeys: valid.ReceiptKeys}, ErrReturnCostAmount},
		{"too much", f.buyer.ID, ClaimReturnCostInput{Amount: order.TotalAmount + 1, ReceiptKeys: valid.ReceiptKeys}, ErrReturnCostTooMuch},
	}
	for _, c := range cases {
		if err := claim(c.by, c.in); !errors.Is(err, c.want) {
			t.Errorf("%s: %v, want %v", c.name, err, c.want)
		}
	}
	if err := claim(f.buyer.ID, ClaimReturnCostInput{Amount: 6500}); err == nil || !strings.Contains(err.Error(), "receipt") {
		t.Errorf("no receipt: %v", err)
	}
	if err := claim(f.buyer.ID, ClaimReturnCostInput{Amount: 6500, ReceiptKeys: []string{receiptKey(f.seller.ID)}}); err == nil {
		t.Error("accepted someone else's photo")
	}

	cost, err := f.payments.ClaimReturnCost(f.ctx, f.buyer.ID, d.ID, valid)
	if err != nil {
		t.Fatal(err)
	}
	if cost.Status != db.ReturnCostClaimed || cost.ClaimedAmount != 6500 || cost.SellerID != f.seller.ID || cost.OrderID != order.ID {
		t.Errorf("claim = %+v", cost)
	}
	if err := claim(f.buyer.ID, valid); !errors.Is(err, ErrReturnCostExists) {
		t.Errorf("second claim: %v", err)
	}

	seen, err := f.payments.ReturnCostForDispute(d.ID, f.seller.ID)
	if err != nil || seen == nil || len(seen.ReceiptKeys) != 0 || seen.BuyerNote != "" {
		t.Errorf("seller's view = %+v %v", seen, err)
	}
	if seen, _ := f.payments.ReturnCostForDispute(d.ID, f.buyer.ID); seen == nil || len(seen.ReceiptKeys) != 1 {
		t.Errorf("buyer's view = %+v", seen)
	}
	if _, err := f.payments.ReturnCostForDispute(d.ID, uuid.New()); !errors.Is(err, ErrNotDisputeParty) {
		t.Errorf("stranger: %v", err)
	}
}

func TestReturnCostIsTakenFromSellerPayoutsThenSentToTheBuyer(t *testing.T) {
	f, disputes, _, d := returnCostFixture(t)
	d.ReturnStage = db.ReturnStageShipped
	cost, err := f.payments.ClaimReturnCost(f.ctx, f.buyer.ID, d.ID, ClaimReturnCostInput{Amount: 6500, ReceiptKeys: []string{receiptKey(f.buyer.ID)}})
	if err != nil {
		t.Fatal(err)
	}
	admin := uuid.New()
	decide := func(in DecideReturnCostInput) error {
		_, err := f.payments.DecideReturnCost(f.ctx, admin, cost.ID, in)
		return err
	}
	if err := decide(DecideReturnCostInput{Approve: true, Amount: 6000, Notes: "short"}); !errors.Is(err, ErrReturnCostNotes) {
		t.Errorf("short notes: %v", err)
	}
	if err := decide(DecideReturnCostInput{Approve: true, Amount: 6000, Notes: "Receipt checks out with GIG"}); !errors.Is(err, ErrReturnCostNotAtFault) {
		t.Errorf("before the dispute is settled: %v", err)
	}
	settleForBuyer(disputes, d)
	if err := decide(DecideReturnCostInput{Approve: true, Amount: 7000, Notes: "Receipt checks out with GIG"}); !errors.Is(err, ErrReturnCostApproveMax) {
		t.Errorf("more than claimed: %v", err)
	}
	approved, err := f.payments.DecideReturnCost(f.ctx, admin, cost.ID, DecideReturnCostInput{Approve: true, Amount: 6000, Notes: "Receipt checks out with GIG"})
	if err != nil {
		t.Fatal(err)
	}
	if approved.Status != db.ReturnCostOwed || approved.Amount != 6000 || approved.DecidedBy == nil || *approved.DecidedBy != admin {
		t.Errorf("approved = %+v", approved)
	}
	if err := decide(DecideReturnCostInput{Approve: false, Notes: "Changed my mind on it"}); !errors.Is(err, ErrReturnCostDecided) {
		t.Errorf("deciding twice: %v", err)
	}
	if f.count(EventReturnCostApproved) != 1 || f.count(EventReturnCostCharged) != 1 {
		t.Errorf("events: %v", f.events.kinds())
	}

	// Nothing to take it from yet: it stays owed.
	f.payments.SweepMoney(f.ctx, time.Now())
	if c := f.payments.returnCosts[cost.ID]; c.Status != db.ReturnCostOwed || c.Collected != 0 {
		t.Fatalf("with no payouts: %+v", c)
	}

	// A small sale covers part of it; nothing is sent for that sale.
	small := f.paidOrder(4000)
	f.release(small)
	f.payments.SweepMoney(f.ctx, time.Now())
	p := f.payout(small.ID)
	if p.Status != db.PayoutStatusCompleted || p.Amount != 0 || p.Gross != 4000 || len(p.Deductions) != 1 || p.Deductions[0].Amount != 4000 {
		t.Fatalf("small payout = %+v", p)
	}
	if n := len(f.paystack.calls("/transfer")); n != 0 {
		t.Fatalf("transfers after the small sale = %d, want 0", n)
	}
	if c := f.payments.returnCosts[cost.ID]; c.Collected != 4000 || c.Status != db.ReturnCostOwed {
		t.Fatalf("after the small sale: %+v", c)
	}

	// The next sale covers the rest; the buyer has no bank account yet.
	big := f.paidOrder(200000)
	f.release(big)
	f.payments.SweepMoney(f.ctx, time.Now())
	p = f.payout(big.ID)
	if p.Status != db.PayoutStatusCompleted || p.Amount != 198000 || p.Gross != 200000 {
		t.Fatalf("big payout = %+v", p)
	}
	c := *f.payments.returnCosts[cost.ID]
	if c.Status != db.ReturnCostCollected || c.Collected != 6000 || c.RepayPayoutID == nil || c.CollectedAt == nil {
		t.Fatalf("after the big sale: %+v", c)
	}
	f.payments.mu.RLock()
	repay := *f.payments.payoutByIDLocked(*c.RepayPayoutID)
	f.payments.mu.RUnlock()
	if repay.Kind != db.PayoutKindReturnCost || repay.SellerID != f.buyer.ID || repay.Amount != 6000 ||
		repay.Status != db.PayoutStatusHeld || repay.FailureReason != reasonNeedsKYC {
		t.Fatalf("repayment = %+v", repay)
	}

	// The buyer verifies and adds an account: it's sent.
	f.auth.Mu.Lock()
	f.auth.UsersByID[f.buyer.ID].KYCStatus = db.KYCApproved
	f.auth.UsersByID[f.buyer.ID].LegalName = "ADA OBI"
	f.auth.Mu.Unlock()
	if _, err := f.payments.AddPayoutAccount(f.ctx, f.buyer.ID, AddPayoutAccountInput{AccountNumber: "0987654321", BankCode: "044"}); err != nil {
		t.Fatal(err)
	}
	f.payments.SweepMoney(f.ctx, time.Now())
	transfers := f.paystack.calls("/transfer")
	if len(transfers) != 2 {
		t.Fatalf("transfers = %d, want 2", len(transfers))
	}
	if body := transfers[0].body; body["amount"] != float64(19800000) {
		t.Errorf("seller transfer = %+v", body)
	}
	body := transfers[1].body
	wantRef := "SP-RC-" + strings.ToUpper(cost.ID.String()[:8]) + "-1"
	if body["amount"] != float64(600000) || body["reference"] != wantRef || !strings.Contains(body["reason"].(string), "return delivery") {
		t.Errorf("buyer transfer = %+v", body)
	}
	if c := f.payments.returnCosts[cost.ID]; c.Status != db.ReturnCostRepaid || c.RepaidAt == nil {
		t.Errorf("after sending: %+v", c)
	}

	// Admins see the repayment and the deductions in the money queue.
	view := f.payments.MoneyQueueView(f.ctx)
	var sawRepay, sawDeducted bool
	for _, it := range view.Items {
		if it.Kind == "return_cost" && it.Amount == 6000 && it.OrderID == d.OrderID {
			sawRepay = true
		}
		if it.Kind == "payout" && it.Gross == 200000 && it.Deducted == 2000 {
			sawDeducted = true
		}
	}
	if !sawRepay || !sawDeducted {
		t.Errorf("money queue = %+v", view.Items)
	}
	list, counts := f.payments.ReturnCostsForAdmin(f.ctx)
	if len(list) != 1 || list[0].RepayStatus != string(db.PayoutStatusCompleted) || !list[0].SellerAtFault || counts.Owed != 0 {
		t.Errorf("admin list = %+v %+v", list, counts)
	}
}

func TestReturnCostDeclineAndWaive(t *testing.T) {
	f, disputes, _, d := returnCostFixture(t)
	d.ReturnStage = db.ReturnStageShipped
	cost, _ := f.payments.ClaimReturnCost(f.ctx, f.buyer.ID, d.ID, ClaimReturnCostInput{Amount: 6500, ReceiptKeys: []string{receiptKey(f.buyer.ID)}})
	if _, err := f.payments.WaiveReturnCost(uuid.New(), cost.ID, "Settled outside the app"); !errors.Is(err, ErrReturnCostWaive) {
		t.Errorf("waiving a claim: %v", err)
	}
	declined, err := f.payments.DecideReturnCost(f.ctx, uuid.New(), cost.ID, DecideReturnCostInput{Notes: "Receipt is from a different route"})
	if err != nil || declined.Status != db.ReturnCostDeclined || f.count(EventReturnCostDeclined) != 1 {
		t.Fatalf("decline: %+v %v", declined, err)
	}

	// A second dispute: approved, then waived before any sale.
	order := f.paidOrder(90000)
	d2 := &db.Dispute{ID: uuid.New(), OrderID: order.ID, ReturnStage: db.ReturnStageShipped, CreatedAt: time.Now()}
	disputes.DisputesByID[d2.ID] = d2
	settleForBuyer(disputes, d2)
	c2, err := f.payments.ClaimReturnCost(f.ctx, f.buyer.ID, d2.ID, ClaimReturnCostInput{Amount: 5000, ReceiptKeys: []string{receiptKey(f.buyer.ID)}})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.payments.DecideReturnCost(f.ctx, uuid.New(), c2.ID, DecideReturnCostInput{Approve: true, Amount: 5000, Notes: "Receipt checks out fine"}); err != nil {
		t.Fatal(err)
	}
	_, counts := f.payments.ReturnCostsForAdmin(f.ctx)
	if counts.Owed != 1 || counts.OwedAmount != 5000 {
		t.Errorf("counts = %+v", counts)
	}
	waived, err := f.payments.WaiveReturnCost(uuid.New(), c2.ID, "Seller paid the buyer directly")
	if err != nil || waived.Status != db.ReturnCostWaived {
		t.Fatalf("waive: %+v %v", waived, err)
	}
	sale := f.paidOrder(50000)
	f.release(sale)
	f.payments.SweepMoney(f.ctx, time.Now())
	if p := f.payout(sale.ID); p.Amount != 50000 || len(p.Deductions) != 0 {
		t.Errorf("a waived cost was still taken: %+v", p)
	}
}

func TestReturnCostsSurviveRestart(t *testing.T) {
	svc := newTestPersistentServices()
	id, seller := uuid.New(), uuid.New()
	now := time.Now().UTC().Truncate(time.Second)
	svc.Payments.returnCosts[id] = &db.ReturnCost{ID: id, SellerID: seller, BuyerID: uuid.New(), Status: db.ReturnCostOwed,
		Amount: 6000, Collected: 4000, ClaimedAmount: 6500, ReceiptKeys: []string{"shipping_proof/x/y.jpg"}, Currency: "NGN", CreatedAt: now}
	orderID := uuid.New()
	svc.Payments.payouts[seller] = []*db.Payout{{ID: uuid.New(), SellerID: seller, OrderID: &orderID, Amount: 0, Gross: 4000,
		Deductions: []db.PayoutDeduction{{ReturnCostID: id, Amount: 4000}}, Status: db.PayoutStatusCompleted, CreatedAt: now}}
	states, err := svc.Export()
	if err != nil {
		t.Fatal(err)
	}
	restored := newTestPersistentServices()
	if err := restored.Restore(states); err != nil {
		t.Fatal(err)
	}
	c := restored.Payments.returnCosts[id]
	if c == nil || c.Collected != 4000 || c.Amount != 6000 || len(c.ReceiptKeys) != 1 {
		t.Errorf("restored cost = %+v", c)
	}
	if p := restored.Payments.payouts[seller]; len(p) != 1 || p[0].Gross != 4000 || len(p[0].Deductions) != 1 {
		t.Errorf("restored payout = %+v", p)
	}
}
