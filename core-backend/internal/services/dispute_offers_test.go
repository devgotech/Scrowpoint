package services

import (
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

func TestSellerOfferRules(t *testing.T) {
	f := newReturnFixture(t)
	dispute := f.disputed(t)
	offer := func(amount float64) error {
		_, err := f.disputes.OfferPartialRefund(f.ctx, dispute.ID, f.seller.ID, OfferInput{Amount: amount})
		return err
	}
	if _, err := f.disputes.OfferPartialRefund(f.ctx, dispute.ID, f.buyer.ID, OfferInput{Amount: 1000}); !errors.Is(err, ErrNotDisputeParty) {
		t.Errorf("buyer offering: %v", err)
	}
	for _, bad := range []float64{0, -5, f.order.ItemPrice, f.order.ItemPrice + 1} {
		if err := offer(bad); !errors.Is(err, ErrOfferAmount) {
			t.Errorf("offer %v: %v", bad, err)
		}
	}
	if _, err := f.disputes.AnswerOffer(f.ctx, dispute.ID, f.buyer.ID, AnswerOfferInput{Accept: true}); !errors.Is(err, ErrNoPendingOffer) {
		t.Errorf("answering with no offer: %v", err)
	}
	if err := offer(150000); err != nil {
		t.Fatal(err)
	}
	if err := offer(100000); !errors.Is(err, ErrOfferNotAllowed) {
		t.Errorf("second offer: %v", err)
	}
	if _, err := f.disputes.RespondToDispute(f.ctx, dispute.ID, f.seller.ID, SellerResponseInput{Decision: DecisionAcceptFault}); err == nil {
		t.Error("responded again while the offer waits")
	}
	if _, err := f.disputes.AnswerOffer(f.ctx, dispute.ID, f.seller.ID, AnswerOfferInput{Accept: true}); !errors.Is(err, ErrNoPendingOffer) {
		t.Errorf("seller answering their own offer: %v", err)
	}
	// The seller's 24 hours stop; the sweeper leaves it alone.
	if f.disputes.SweepDisputes(f.ctx, time.Now().Add(30*time.Hour)) && f.disputes.DisputesByID[dispute.ID].Status != db.DisputeStatusSellerReview {
		t.Error("an answered dispute went to a mediator")
	}
	queue := f.disputes.QueueSummary(f.ctx, f.disputes.DisputesByID[dispute.ID])
	if queue.WaitingOn != WaitingOnBuyer {
		t.Errorf("queue = %+v", queue)
	}
}

func TestOfferNotPossibleWhenTheBuyerCantKeepIt(t *testing.T) {
	f := newReturnFixture(t)
	dispute := f.disputed(t)
	f.disputes.DisputesByID[dispute.ID].IssueType = "counterfeit"
	if _, err := f.disputes.OfferPartialRefund(f.ctx, dispute.ID, f.seller.ID, OfferInput{Amount: 1000}); !errors.Is(err, ErrOfferIssue) {
		t.Errorf("counterfeit: %v", err)
	}
}

func TestBuyerAcceptsOfferAndKeepsTheDevice(t *testing.T) {
	f := newReturnFixture(t)
	events := recordEvents(f)
	f.escrow.SetEvents(f.orders.events)
	dispute := f.disputed(t)
	if _, err := f.disputes.OfferPartialRefund(f.ctx, dispute.ID, f.seller.ID, OfferInput{Amount: 75000, Notes: "Sorry about the crack"}); err != nil {
		t.Fatal(err)
	}
	made := eventsOfKind(events(), EventDisputeOfferMade)
	if len(made) != 1 || made[0].UserID != f.buyer.ID || made[0].Amount != 75000 || made[0].ExpiresAt == nil || made[0].Text != "Sorry about the crack" {
		t.Fatalf("offer made events = %+v", made)
	}
	check, _ := f.disputes.DeviceCheck(f.ctx, f.order.ID, f.buyer.ID, db.RoleBuyer)
	if check.Dispute.Offer == nil || check.Dispute.Offer.Status != db.OfferPending {
		t.Fatalf("device check offer = %+v", check.Dispute.Offer)
	}

	got, err := f.disputes.AnswerOffer(f.ctx, dispute.ID, f.buyer.ID, AnswerOfferInput{Accept: true})
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != db.DisputeStatusResolved || got.MediationOutcome == nil || *got.MediationOutcome != db.MediationOutcomePartialRefund || got.Offer.Status != db.OfferAccepted {
		t.Fatalf("dispute = %+v", got)
	}
	order := f.orders.OrdersByID[f.order.ID]
	if order.EscrowState != db.EscrowStateReleasedManual || order.BuyerRefundAmount != 75000 || !order.RefundAgreed || order.RefundIncludesFee ||
		order.SellerPayoutAmount != order.ItemPrice-75000+order.DeliveryFee {
		t.Fatalf("order = state %s refund %v seller %v agreed %v", order.EscrowState, order.BuyerRefundAmount, order.SellerPayoutAmount, order.RefundAgreed)
	}
	if n := len(eventsOfKind(events(), EventDisputeOfferAccepted)); n != 1 {
		t.Errorf("accepted events = %d", n)
	}
	if n := len(eventsOfKind(events(), EventOrderRefunded)); n != 1 {
		t.Errorf("refund events = %d", n)
	}
	if _, err := f.disputes.AnswerOffer(f.ctx, dispute.ID, f.buyer.ID, AnswerOfferInput{Accept: false}); !errors.Is(err, ErrNoPendingOffer) {
		t.Errorf("answering twice: %v", err)
	}
}

func TestDeclinedOrExpiredOfferGoesToAMediator(t *testing.T) {
	for _, expire := range []bool{false, true} {
		f := newReturnFixture(t)
		events := recordEvents(f)
		dispute := f.disputed(t)
		if _, err := f.disputes.OfferPartialRefund(f.ctx, dispute.ID, f.seller.ID, OfferInput{Amount: 50000}); err != nil {
			t.Fatal(err)
		}
		if expire {
			if !f.disputes.SweepDisputes(f.ctx, time.Now().Add(OfferWindow+time.Minute)) {
				t.Fatal("sweep changed nothing")
			}
		} else if _, err := f.disputes.AnswerOffer(f.ctx, dispute.ID, f.buyer.ID, AnswerOfferInput{Accept: false}); err != nil {
			t.Fatal(err)
		}
		d := f.disputes.DisputesByID[dispute.ID]
		want, wantBy := db.OfferDeclined, "buyer"
		if expire {
			want, wantBy = db.OfferExpired, ""
		}
		if d.Offer.Status != want || d.Offer.DeclinedBy != wantBy || d.ReturnStage != "" || d.Status != db.DisputeStatusAdminMediation {
			t.Fatalf("expire=%v dispute status %s return %q offer %+v", expire, d.Status, d.ReturnStage, d.Offer)
		}
		declined := eventsOfKind(events(), EventDisputeOfferDeclined)
		wantEvents := 1 // the seller hears the buyer said no
		if expire {
			wantEvents = 2 // both hear nobody answered
		}
		if len(declined) != wantEvents || declined[0].Reason != "seller:"+string(want) {
			t.Fatalf("expire=%v declined events = %+v", expire, declined)
		}
		if !expire && declined[0].UserID != f.seller.ID {
			t.Fatalf("decline told %v, want the seller", declined[0].UserID)
		}
		if f.orders.OrdersByID[f.order.ID].EscrowState == db.EscrowStateReleasedManual {
			t.Fatal("money moved on a declined offer")
		}
		if q := f.disputes.QueueSummary(f.ctx, d); q.WaitingOn != WaitingOnStaff {
			t.Fatalf("queue = %+v", q)
		}
		// The seller can try again while the mediator has it.
		if _, err := f.disputes.OfferPartialRefund(f.ctx, dispute.ID, f.seller.ID, OfferInput{Amount: 60000}); err != nil {
			t.Fatalf("expire=%v second offer: %v", expire, err)
		}
	}
}

func TestMediatorSuggestionNeedsBothSides(t *testing.T) {
	f := newReturnFixture(t)
	events := recordEvents(f)
	f.escrow.SetEvents(f.orders.events)
	dispute := f.disputed(t)
	admin := uuid.New()
	suggest := func() error {
		_, err := f.disputes.SuggestPartialRefund(f.ctx, dispute.ID, admin, db.RoleAdmin, OfferInput{Amount: 40000, Notes: "Screen crack"})
		return err
	}
	// Not while the seller is still answering the dispute.
	if err := suggest(); !errors.Is(err, ErrOfferNotAllowed) {
		t.Fatalf("suggesting during seller review: %v", err)
	}
	f.disputes.DisputesByID[dispute.ID].Status = db.DisputeStatusAdminMediation
	if _, err := f.disputes.SuggestPartialRefund(f.ctx, dispute.ID, f.buyer.ID, db.RoleBuyer, OfferInput{Amount: 40000}); !errors.Is(err, ErrDisputeForbidden) {
		t.Fatalf("buyer suggesting: %v", err)
	}
	if err := suggest(); err != nil {
		t.Fatal(err)
	}
	made := eventsOfKind(events(), EventDisputeOfferMade)
	if len(made) != 2 || made[0].Reason != "mediator:pending" {
		t.Fatalf("suggestion events = %+v", made)
	}
	if _, err := f.disputes.AnswerOffer(f.ctx, dispute.ID, f.seller.ID, AnswerOfferInput{Accept: true}); err != nil {
		t.Fatal(err)
	}
	if f.orders.OrdersByID[f.order.ID].EscrowState == db.EscrowStateReleasedManual {
		t.Fatal("money moved after one yes")
	}
	got, err := f.disputes.AnswerOffer(f.ctx, dispute.ID, f.buyer.ID, AnswerOfferInput{Accept: true})
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != db.DisputeStatusResolved || *got.MediationOutcome != db.MediationOutcomePartialRefund {
		t.Fatalf("dispute = %+v", got)
	}
	order := f.orders.OrdersByID[f.order.ID]
	if order.BuyerRefundAmount != 40000 || !order.RefundAgreed {
		t.Fatalf("order refund %v agreed %v", order.BuyerRefundAmount, order.RefundAgreed)
	}
	if accepted := eventsOfKind(events(), EventDisputeOfferAccepted); len(accepted) != 1 || accepted[0].UserID != f.seller.ID {
		t.Fatalf("accepted events = %+v", accepted)
	}
}

func TestSellerDecliningASuggestionLeavesItToTheMediator(t *testing.T) {
	f := newReturnFixture(t)
	dispute := f.disputed(t)
	f.disputes.DisputesByID[dispute.ID].Status = db.DisputeStatusAdminMediation
	if _, err := f.disputes.SuggestPartialRefund(f.ctx, dispute.ID, uuid.New(), db.RoleAdmin, OfferInput{Amount: 40000}); err != nil {
		t.Fatal(err)
	}
	if _, err := f.disputes.AnswerOffer(f.ctx, dispute.ID, f.buyer.ID, AnswerOfferInput{Accept: true}); err != nil {
		t.Fatal(err)
	}
	if _, err := f.disputes.AnswerOffer(f.ctx, dispute.ID, f.seller.ID, AnswerOfferInput{Accept: false}); err != nil {
		t.Fatal(err)
	}
	d := f.disputes.DisputesByID[dispute.ID]
	if d.Offer.Status != db.OfferDeclined || d.Offer.DeclinedBy != "seller" || d.Status != db.DisputeStatusAdminMediation || d.MediationOutcome != nil {
		t.Fatalf("dispute status %s offer %+v", d.Status, d.Offer)
	}
}

func TestPartialRefundRulingSetsTheAmountAndWithdrawsAnOffer(t *testing.T) {
	f := newReturnFixture(t)
	dispute := f.disputed(t)
	if _, err := f.disputes.OfferPartialRefund(f.ctx, dispute.ID, f.seller.ID, OfferInput{Amount: 50000}); err != nil {
		t.Fatal(err)
	}
	admin := uuid.New()
	rule := func(amount float64) error {
		_, err := f.disputes.IssueMediationVerdict(f.ctx, dispute.ID, admin, db.RoleAdmin,
			DisputeVerdictInput{Outcome: db.MediationOutcomeSplit, Notes: "Crack from delivery", RefundAmount: amount})
		return err
	}
	if err := rule(0); !errors.Is(err, ErrPartialRefundAmount) {
		t.Fatalf("ruling without an amount: %v", err)
	}
	if err := rule(f.order.ItemPrice); !errors.Is(err, ErrPartialRefundAmount) {
		t.Fatalf("ruling the whole price: %v", err)
	}
	if d := f.disputes.DisputesByID[dispute.ID]; d.Offer.Status != db.OfferPending || d.MediationOutcome != nil {
		t.Fatalf("a failed ruling changed the case: status %s offer %+v", d.Status, d.Offer)
	}
	if err := rule(70000); err != nil {
		t.Fatal(err)
	}
	d := f.disputes.DisputesByID[dispute.ID]
	if d.Offer.Status != db.OfferWithdrawn || d.Status != db.DisputeStatusResolved {
		t.Fatalf("offer %+v status %s", d.Offer, d.Status)
	}
	// The money waits for the appeal window.
	if f.orders.OrdersByID[f.order.ID].EscrowState == db.EscrowStateReleasedManual {
		t.Fatal("money moved before the appeal window ended")
	}
	f.disputes.SweepDisputes(f.ctx, time.Now().Add(AppealWindow+time.Minute))
	order := f.orders.OrdersByID[f.order.ID]
	if order.BuyerRefundAmount != 70000 || order.RefundAgreed || order.RefundIncludesFee ||
		order.SellerPayoutAmount != order.ItemPrice-70000+order.DeliveryFee {
		t.Fatalf("order refund %v seller %v agreed %v", order.BuyerRefundAmount, order.SellerPayoutAmount, order.RefundAgreed)
	}
	if _, err := f.disputes.AnswerOffer(f.ctx, dispute.ID, f.buyer.ID, AnswerOfferInput{Accept: true}); !errors.Is(err, ErrNoPendingOffer) {
		t.Fatalf("answering a withdrawn offer: %v", err)
	}
}
