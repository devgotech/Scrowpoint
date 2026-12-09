package services

import (
	"errors"
	"testing"
	"time"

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
	if _, err := f.disputes.AnswerOffer(f.ctx, dispute.ID, f.seller.ID, AnswerOfferInput{Accept: true}); !errors.Is(err, ErrNotDisputeParty) {
		t.Errorf("seller answering: %v", err)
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

func TestDeclinedOrExpiredOfferMeansAReturn(t *testing.T) {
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
		want := db.OfferDeclined
		if expire {
			want = db.OfferExpired
		}
		if d.Offer.Status != want || d.ReturnStage != db.ReturnStageAwaitingReturn || d.ReturnDeadline == nil || d.Status != db.DisputeStatusAdminMediation {
			t.Fatalf("expire=%v dispute = %+v offer %+v", expire, d, d.Offer)
		}
		declined := eventsOfKind(events(), EventDisputeOfferDeclined)
		if len(declined) != 1 || declined[0].UserID != f.seller.ID || declined[0].Reason != string(want) || declined[0].ExpiresAt == nil {
			t.Fatalf("expire=%v declined events = %+v", expire, declined)
		}
		if f.orders.OrdersByID[f.order.ID].EscrowState == db.EscrowStateReleasedManual {
			t.Fatal("money moved on a declined offer")
		}
		// The return goes on as usual.
		if _, err := f.disputes.MarkReturnShipped(f.ctx, dispute.ID, f.buyer.ID, ReturnShipmentInput{
			Carrier: "GIG", TrackingNumber: "RET-1", PhotoKeys: []string{testProofKey(f.buyer.ID)},
		}); err != nil {
			t.Fatalf("expire=%v return: %v", expire, err)
		}
	}
}
