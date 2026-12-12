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

// ruleRefund sends a dispute to a mediator and has an admin rule a full
// refund with in's fee and return choices.
func ruleRefund(t *testing.T, f *returnFixture, dispute *db.Dispute, in DisputeVerdictInput) uuid.UUID {
	t.Helper()
	f.disputes.Mu.Lock()
	f.disputes.DisputesByID[dispute.ID].Status = db.DisputeStatusAdminMediation
	f.disputes.Mu.Unlock()
	in.Outcome = db.MediationOutcomeRefundBuyer
	if in.Notes == "" {
		in.Notes = "The screen is not original"
	}
	mediator := uuid.New()
	if _, err := f.disputes.IssueMediationVerdict(f.ctx, dispute.ID, mediator, db.RoleAdmin, in); err != nil {
		t.Fatalf("ruling: %v", err)
	}
	return mediator
}

// finalReturn rules a full refund and lets the appeal window pass, which
// starts the return, and has the seller give the return address, which
// starts the buyer's 72 hours.
func finalReturn(t *testing.T, f *returnFixture, fee bool) *db.Dispute {
	t.Helper()
	dispute := f.disputed(t)
	ruleRefund(t, f, dispute, DisputeVerdictInput{RefundFee: fee})
	f.disputes.SweepDisputes(f.ctx, time.Now().Add(AppealWindow+time.Minute))
	f.giveAddress(t, dispute.ID)
	return dispute
}

func (f *returnFixture) dispute(t *testing.T, id uuid.UUID) db.Dispute {
	t.Helper()
	got, err := f.disputes.GetDisputeByID(f.ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	return *got
}

func (f *returnFixture) listing(t *testing.T) db.Listing {
	t.Helper()
	listing, ok := f.orders.listingService.lookup(f.order.ListingID)
	if !ok {
		t.Fatal("listing missing")
	}
	f.orders.listingService.Mu.RLock()
	defer f.orders.listingService.Mu.RUnlock()
	return *listing
}

func (f *returnFixture) shipBack(t *testing.T, id uuid.UUID) {
	t.Helper()
	// The buyer sends it once the seller has given the return address.
	if !f.disputes.HasReturnAddress(id) {
		f.giveAddress(t, id)
	}
	if _, err := f.disputes.MarkReturnShipped(f.ctx, id, f.buyer.ID, ReturnShipmentInput{
		Carrier: "GIG", TrackingNumber: "RET-77", PhotoKeys: []string{testProofKey(f.buyer.ID)},
	}); err != nil {
		t.Fatalf("MarkReturnShipped: %v", err)
	}
}

func TestRefundRulingAsksForTheItemBackOnceFinal(t *testing.T) {
	f := newReturnFixture(t)
	events := recordEvents(f)
	dispute := f.disputed(t)
	ruleRefund(t, f, dispute, DisputeVerdictInput{})

	ruled := eventsOfKind(events(), EventDisputeRuled)
	if len(ruled) != 2 || !ruled[0].ReturnFirst || !ruled[1].ReturnFirst {
		t.Fatalf("ruled events = %+v, want ReturnFirst on both", ruled)
	}
	timeline, _ := f.disputes.GetTimeline(f.ctx, dispute.ID)
	if last := timeline[len(timeline)-1]; !strings.Contains(last.Description, "72 hours to send the item back") {
		t.Fatalf("ruling line = %q", last.Description)
	}

	// Inside the appeal window nothing moves.
	f.disputes.SweepDisputes(f.ctx, time.Now().Add(AppealWindow-time.Minute))
	if d := f.dispute(t, dispute.ID); d.ReturnStage != "" || d.Status != db.DisputeStatusResolved {
		t.Fatalf("inside the window: stage %q status %s", d.ReturnStage, d.Status)
	}

	f.disputes.SweepDisputes(f.ctx, time.Now().Add(AppealWindow+time.Minute))
	if d := f.dispute(t, dispute.ID); d.ReturnDeadline != nil || d.ReturnAddressDueAt == nil {
		t.Fatalf("return started with deadline %v, address due %v: the buyer's clock waits for the address", d.ReturnDeadline, d.ReturnAddressDueAt)
	}
	required := eventsOfKind(events(), EventDisputeReturnRequired)
	if len(required) != 2 || required[0].ExpiresAt != nil || required[0].AddressBy == nil {
		t.Fatalf("return-required events = %+v", required)
	}
	before := time.Now()
	f.giveAddress(t, dispute.ID)
	after := time.Now()
	d := f.dispute(t, dispute.ID)
	if f.state(t) != db.EscrowStateDisputed {
		t.Fatalf("order = %s: the money moved before the item came back", f.state(t))
	}
	if !d.RulingReturn || d.ReturnStage != db.ReturnStageAwaitingReturn || d.Status != db.DisputeStatusAdminMediation ||
		d.RulingSettledAt != nil || d.MediationOutcome == nil || *d.MediationOutcome != db.MediationOutcomeRefundBuyer {
		t.Fatalf("dispute after the window = %+v", d)
	}
	if d.ReturnDeadline == nil || d.ReturnDeadline.Before(before.Add(ReturnWindow)) || d.ReturnDeadline.After(after.Add(ReturnWindow)) {
		t.Fatalf("return deadline = %v, want 72h after the seller gave the address", d.ReturnDeadline)
	}
	if l := f.listing(t); l.Status != db.ListingLocked {
		t.Fatalf("listing = %s while the return is open", l.Status)
	}
	// A second sweep neither pays nor restarts the return.
	f.disputes.SweepDisputes(f.ctx, time.Now().Add(AppealWindow+2*time.Minute))
	if again := f.dispute(t, dispute.ID); !again.ReturnDeadline.Equal(*d.ReturnDeadline) || f.state(t) != db.EscrowStateDisputed {
		t.Fatalf("second sweep changed the return: %v, order %s", again.ReturnDeadline, f.state(t))
	}
	// The ruling is final: no appeal now.
	if _, err := f.disputes.SubmitAppeal(f.ctx, dispute.ID, f.seller.ID, AppealInput{Reason: "Too late to appeal this ruling now"}); !errors.Is(err, ErrAppealClosed) {
		t.Fatalf("appeal during the return: %v", err)
	}
	// Waiting on the buyer, never overdue for a mediator.
	if q := f.disputes.QueueSummary(f.ctx, &d); q.WaitingOn != WaitingOnBuyer || q.DueAt == nil || !q.DueAt.Equal(*d.ReturnDeadline) {
		t.Fatalf("queue = %+v", q)
	}
	if RulingDueAt(&d) != nil {
		t.Fatal("a case waiting on a return has a ruling due date")
	}
	late := d.CreatedAt.Add(CaseDecisionWindow + 24*time.Hour)
	for _, flag := range f.disputes.SeniorFlags(f.ctx, dispute.ID, late) {
		if flag == FlagOverdue {
			t.Fatal("a case waiting on a return was flagged overdue")
		}
	}
	// The buyer's view says it's a ruling's return.
	check, _ := f.disputes.DeviceCheck(f.ctx, f.order.ID, f.buyer.ID, db.RoleBuyer)
	if !check.Dispute.RulingReturn || check.Dispute.CanAppeal {
		t.Fatalf("buyer's view = %+v", check.Dispute)
	}
}

func TestRulingReturnCheckedRefundsWithTheRulingsFee(t *testing.T) {
	for _, fee := range []bool{false, true} {
		t.Run(map[bool]string{false: "item price", true: "with our fee"}[fee], func(t *testing.T) {
			f := newReturnFixture(t)
			events := recordEvents(f)
			dispute := finalReturn(t, f, fee)
			shipped := time.Now()
			f.shipBack(t, dispute.ID)
			d := f.dispute(t, dispute.ID)
			if d.ReturnCheckDueAt == nil || d.ReturnCheckDueAt.Before(shipped.Add(ReturnTransitAllowance+ReturnCheckWindow)) {
				t.Fatalf("check due = %v, want tracking + 72h + 48h", d.ReturnCheckDueAt)
			}
			if sent := eventsOfKind(events(), EventDisputeReturnShipped); len(sent) != 1 || sent[0].ExpiresAt == nil {
				t.Fatalf("shipped events = %+v, want the check deadline", sent)
			}
			if f.state(t) != db.EscrowStateDisputed {
				t.Fatal("refunded before the seller checked it")
			}
			if _, err := f.disputes.CheckReturn(f.ctx, dispute.ID, f.seller.ID, ReturnCheckInput{IMEI: testListingIMEI, ConditionOK: true}); err != nil {
				t.Fatal(err)
			}
			order := f.orders.OrdersByID[f.order.ID]
			want := order.SellerAmount()
			if fee {
				want = order.TotalAmount
			}
			if order.EscrowState != db.EscrowStateRefunded || order.BuyerRefundAmount != db.RoundToKobo(want) || order.RefundIncludesFee != fee {
				t.Fatalf("order %s refund %v fee %v, want %v", order.EscrowState, order.BuyerRefundAmount, order.RefundIncludesFee, want)
			}
			d = f.dispute(t, dispute.ID)
			if d.Status != db.DisputeStatusResolved || d.ReturnStage != db.ReturnStageAccepted || d.RulingSettledAt == nil {
				t.Fatalf("dispute = %+v", d)
			}
		})
	}
}

func TestRulingReturnSellerSilenceRefunds(t *testing.T) {
	f := newReturnFixture(t)
	dispute := finalReturn(t, f, false)
	f.shipBack(t, dispute.ID)
	due := *f.dispute(t, dispute.ID).ReturnCheckDueAt

	f.disputes.SweepDisputes(f.ctx, due.Add(-time.Minute))
	if f.state(t) != db.EscrowStateDisputed {
		t.Fatal("refunded before the seller's time ran out")
	}
	f.disputes.SweepDisputes(f.ctx, due.Add(time.Minute))
	if f.state(t) != db.EscrowStateRefunded {
		t.Fatalf("order = %s after the seller stayed silent", f.state(t))
	}
	d := f.dispute(t, dispute.ID)
	if d.ReturnStage != db.ReturnStageAccepted || d.RulingSettledAt == nil {
		t.Fatalf("dispute = %+v", d)
	}
	timeline, _ := f.disputes.GetTimeline(f.ctx, dispute.ID)
	found := false
	for _, item := range timeline {
		found = found || item.Action == "RETURN_CHECK_MISSED"
	}
	if !found {
		t.Fatal("no timeline line for the seller's silence")
	}
	// Too late to check now.
	if _, err := f.disputes.CheckReturn(f.ctx, dispute.ID, f.seller.ID, ReturnCheckInput{IMEI: testListingIMEI, ConditionOK: true}); err == nil {
		t.Fatal("checked a return already settled")
	}
}

func TestSellerAcceptedReturnHasNoSilenceRule(t *testing.T) {
	f := newReturnFixture(t)
	dispute := f.returning(t)
	if f.disputes.AcceptSilentReturnChecks(time.Now().Add(30 * 24 * time.Hour)) {
		t.Fatal("a return the seller accepted was settled by silence")
	}
	if d := f.dispute(t, dispute.ID); d.RulingReturn || d.ReturnCheckDueAt != nil || d.ReturnStage != db.ReturnStageShipped {
		t.Fatalf("seller-accepted return = %+v", d)
	}
}

func TestRulingReturnRejectedGoesBackToAMediator(t *testing.T) {
	f := newReturnFixture(t)
	dispute := finalReturn(t, f, true)
	f.shipBack(t, dispute.ID)
	if _, err := f.disputes.CheckReturn(f.ctx, dispute.ID, f.seller.ID, ReturnCheckInput{
		IMEI: "356938035643809", Notes: "A different phone came back", PhotoKeys: []string{testProofKey(f.seller.ID)},
	}); err != nil {
		t.Fatal(err)
	}
	d := f.dispute(t, dispute.ID)
	if d.Status != db.DisputeStatusAdminMediation || d.ReturnStage != db.ReturnStageRejected || d.MediationOutcome != nil || d.RulingSettlesAt != nil {
		t.Fatalf("dispute after a rejected return = %+v", d)
	}
	if f.state(t) != db.EscrowStateDisputed {
		t.Fatal("money moved after the seller rejected the return")
	}
	// The wait for a decision starts at the seller's check, not the opening.
	if due := RulingDueAt(&d); due == nil || !due.Equal(d.ReturnCheck.CheckedAt.Add(CaseDecisionWindow)) {
		t.Fatalf("ruling due = %v", due)
	}
	if q := f.disputes.QueueSummary(f.ctx, &d); q.WaitingOn != WaitingOnStaff {
		t.Fatalf("queue = %+v", q)
	}
	// Silence or the buyer's deadline can't settle it any more.
	f.disputes.SweepDisputes(f.ctx, time.Now().Add(30*24*time.Hour))
	f.disputes.ExpireReturnWindows(f.ctx, time.Now().Add(30*24*time.Hour))
	if f.state(t) != db.EscrowStateDisputed {
		t.Fatal("a sweep settled a rejected return")
	}

	// A mediator rules again; the item is back, so a refund needs no return.
	if _, err := f.disputes.IssueMediationVerdict(f.ctx, dispute.ID, uuid.New(), db.RoleAdmin,
		DisputeVerdictInput{Outcome: db.MediationOutcomeRefundBuyer, Notes: "The IMEI on the box matches; seller swapped it"}); err != nil {
		t.Fatalf("second ruling: %v", err)
	}
	f.disputes.SweepDisputes(f.ctx, time.Now().Add(AppealWindow+time.Minute))
	if f.state(t) != db.EscrowStateRefunded {
		t.Fatalf("order = %s after the second ruling", f.state(t))
	}
}

func TestRulingReturnMissedReleasesToTheSeller(t *testing.T) {
	f := newReturnFixture(t)
	dispute := finalReturn(t, f, false)
	deadline := *f.dispute(t, dispute.ID).ReturnDeadline

	if n := f.disputes.ExpireReturnWindows(f.ctx, deadline.Add(-time.Minute)); n != 0 {
		t.Fatalf("closed %d before the deadline", n)
	}
	if n := f.disputes.ExpireReturnWindows(f.ctx, deadline.Add(time.Minute)); n != 1 {
		t.Fatalf("closed %d after the deadline, want 1", n)
	}
	if f.state(t) != db.EscrowStateReleasedManual {
		t.Fatalf("order = %s, want the money with the seller", f.state(t))
	}
	d := f.dispute(t, dispute.ID)
	if d.Status != db.DisputeStatusResolved || *d.MediationOutcome != db.MediationOutcomeReleaseToSeller ||
		d.ReturnMissedAt == nil || d.RulingSettledAt == nil || d.MediatorNotes != "The screen is not original" {
		t.Fatalf("dispute = %+v", d)
	}
	timeline, _ := f.disputes.GetTimeline(f.ctx, dispute.ID)
	missed := false
	for _, item := range timeline {
		if item.Action == "RETURN_MISSED" {
			missed = strings.Contains(item.Description, "final ruling")
		}
	}
	if !missed {
		t.Fatal("timeline doesn't say the ruling's return was missed")
	}
	if _, err := f.disputes.MarkReturnShipped(f.ctx, dispute.ID, f.buyer.ID, ReturnShipmentInput{
		Carrier: "GIG", TrackingNumber: "LATE-1", PhotoKeys: []string{testProofKey(f.buyer.ID)},
	}); err == nil {
		t.Fatal("a return was sent after the money went to the seller")
	}
	if l := f.listing(t); l.Status != db.ListingSold {
		t.Fatalf("listing = %s, want sold", l.Status)
	}
}

func TestNotReceivedRulingRefundsStraightAway(t *testing.T) {
	f := newReturnFixture(t)
	dispute := openWithEvidence(t, f, IssueNotReceived, 0)
	ruleRefund(t, f, dispute, DisputeVerdictInput{RefundFee: true})
	f.disputes.SweepDisputes(f.ctx, time.Now().Add(AppealWindow+time.Minute))
	if f.state(t) != db.EscrowStateRefunded {
		t.Fatalf("order = %s, want refunded at once", f.state(t))
	}
	if d := f.dispute(t, dispute.ID); d.RulingReturn || d.ReturnStage != "" {
		t.Fatalf("a never-arrived item was asked back: %+v", d)
	}
}

func TestNoReturnNeededNeedsAReasonAndRefundsStraightAway(t *testing.T) {
	f := newReturnFixture(t)
	dispute := f.disputed(t)
	f.disputes.Mu.Lock()
	f.disputes.DisputesByID[dispute.ID].Status = db.DisputeStatusAdminMediation
	f.disputes.Mu.Unlock()
	for _, reason := range []string{"", "  ab  ", strings.Repeat("x", MaxNoReturnReason+1)} {
		_, err := f.disputes.IssueMediationVerdict(f.ctx, dispute.ID, uuid.New(), db.RoleAdmin, DisputeVerdictInput{
			Outcome: db.MediationOutcomeRefundBuyer, Notes: "Counterfeit", NoReturn: true, NoReturnReason: reason,
		})
		if !errors.Is(err, ErrNoReturnReason) {
			t.Fatalf("reason %q: err = %v, want ErrNoReturnReason", reason, err)
		}
	}
	reason := "Counterfeit; it must not go back on sale"
	ruleRefund(t, f, dispute, DisputeVerdictInput{Notes: "Counterfeit", NoReturn: true, NoReturnReason: "  " + reason + " "})
	d := f.dispute(t, dispute.ID)
	if d.RulingNoReturnReason != reason {
		t.Fatalf("stored reason = %q", d.RulingNoReturnReason)
	}
	timeline, _ := f.disputes.GetTimeline(f.ctx, dispute.ID)
	if last := timeline[len(timeline)-1]; !strings.Contains(last.Description, "no return needed ("+reason+")") {
		t.Fatalf("timeline = %q", last.Description)
	}
	check, _ := f.disputes.DeviceCheck(f.ctx, f.order.ID, f.buyer.ID, db.RoleBuyer)
	if check.Dispute.RulingNoReturnReason != reason {
		t.Fatalf("the buyer doesn't see why: %+v", check.Dispute)
	}
	if c, err := f.disputes.Case(f.ctx, dispute.ID, uuid.New(), db.RoleAdmin); err != nil || c.RulingNoReturnReason != reason {
		t.Fatalf("case = %+v, %v", c, err)
	}
	f.disputes.SweepDisputes(f.ctx, time.Now().Add(AppealWindow+time.Minute))
	if f.state(t) != db.EscrowStateRefunded {
		t.Fatalf("order = %s, want refunded with no return", f.state(t))
	}
}

func TestNoReturnIsOnlyForAFullRefund(t *testing.T) {
	f := newReturnFixture(t)
	in := DisputeVerdictInput{Outcome: db.MediationOutcomeReleaseToSeller, NoReturn: true, NoReturnReason: "Not relevant here"}
	if err := f.disputes.checkRuling(f.ctx, uuid.New(), &in); err != nil || in.NoReturn || in.NoReturnReason != "" {
		t.Fatalf("release with no-return: %+v, %v", in, err)
	}
	in = DisputeVerdictInput{Outcome: db.MediationOutcomeRefundBuyer, NoReturnReason: "Ticked off, so ignored"}
	if err := f.disputes.checkRuling(f.ctx, uuid.New(), &in); err != nil || in.NoReturnReason != "" {
		t.Fatalf("reason without the tick: %+v, %v", in, err)
	}
}

func TestProposedRulingKeepsNoReturnThroughApproval(t *testing.T) {
	f := newReturnFixture(t)
	mediator := f.staff(t, "nr-mediator@example.com", db.RoleMediator, 1000)
	senior := f.staff(t, "nr-senior@example.com", db.RoleSeniorMediator, 0)
	dispute := f.inMediation(t, mediator.ID)
	if _, err := f.disputes.IssueMediationVerdict(f.ctx, dispute.ID, mediator.ID, db.RoleMediator, DisputeVerdictInput{
		Outcome: db.MediationOutcomeRefundBuyer, Notes: "Unsafe battery", NoReturn: true, NoReturnReason: "Swollen battery, unsafe to post",
	}); err != nil {
		t.Fatal(err)
	}
	if _, err := f.disputes.ReviewRuling(f.ctx, dispute.ID, senior.ID, db.RoleSeniorMediator, RulingReviewInput{Approve: true}); err != nil {
		t.Fatal(err)
	}
	if d := f.dispute(t, dispute.ID); d.RulingNoReturnReason != "Swollen battery, unsafe to post" {
		t.Fatalf("approved ruling lost the reason: %q", d.RulingNoReturnReason)
	}
}

func TestAppealDecisionStartsTheReturn(t *testing.T) {
	t.Run("upheld refund", func(t *testing.T) {
		f := newReturnFixture(t)
		dispute := f.disputed(t)
		ruleRefund(t, f, dispute, DisputeVerdictInput{})
		appeal, err := f.disputes.SubmitAppeal(f.ctx, dispute.ID, f.seller.ID, AppealInput{Reason: "The screen was original when it left me"})
		if err != nil {
			t.Fatal(err)
		}
		f.disputes.SweepDisputes(f.ctx, time.Now().Add(AppealWindow+time.Hour))
		if d := f.dispute(t, dispute.ID); d.ReturnStage != "" {
			t.Fatal("a return started while the appeal waited")
		}
		decided := time.Now()
		if _, err := f.disputes.DecideAppeal(f.ctx, appeal.ID, uuid.New(), db.RoleAdmin, AppealDecisionInput{Uphold: true, Notes: "The photos show a replaced screen"}); err != nil {
			t.Fatal(err)
		}
		d := f.dispute(t, dispute.ID)
		if d.ReturnStage != db.ReturnStageAwaitingReturn || d.ReturnDeadline != nil || d.ReturnAddressDueAt == nil ||
			d.ReturnAddressDueAt.Before(decided.Add(ReturnAddressWindow)) || d.ReturnAddressDueAt.After(time.Now().Add(ReturnAddressWindow)) ||
			f.state(t) != db.EscrowStateDisputed {
			t.Fatalf("after upholding: stage %q address due %v order %s", d.ReturnStage, d.ReturnAddressDueAt, f.state(t))
		}
	})
	t.Run("overturned to a refund with no return", func(t *testing.T) {
		f := newReturnFixture(t)
		dispute := f.disputed(t)
		f.disputes.Mu.Lock()
		f.disputes.DisputesByID[dispute.ID].Status = db.DisputeStatusAdminMediation
		f.disputes.Mu.Unlock()
		if _, err := f.disputes.IssueMediationVerdict(f.ctx, dispute.ID, uuid.New(), db.RoleAdmin,
			DisputeVerdictInput{Outcome: db.MediationOutcomeReleaseToSeller, Notes: "Looks fine"}); err != nil {
			t.Fatal(err)
		}
		appeal, err := f.disputes.SubmitAppeal(f.ctx, dispute.ID, f.buyer.ID, AppealInput{Reason: "It's a counterfeit, see the serial check"})
		if err != nil {
			t.Fatal(err)
		}
		if _, err := f.disputes.DecideAppeal(f.ctx, appeal.ID, uuid.New(), db.RoleAdmin, AppealDecisionInput{
			Notes: "Counterfeit", Ruling: &DisputeVerdictInput{Outcome: db.MediationOutcomeRefundBuyer, NoReturn: true, NoReturnReason: "Counterfeit"},
		}); err != nil {
			t.Fatal(err)
		}
		if f.state(t) != db.EscrowStateRefunded {
			t.Fatalf("order = %s, want refunded at the decision", f.state(t))
		}
	})
}

func TestRefundTakesTheListingOffSale(t *testing.T) {
	f := newReturnFixture(t)
	if l := f.listing(t); l.Status != db.ListingLocked {
		t.Fatalf("listing = %s before the refund", l.Status)
	}
	dispute := f.returning(t) // the seller accepted a return
	if _, err := f.disputes.CheckReturn(f.ctx, dispute.ID, f.seller.ID, ReturnCheckInput{IMEI: testListingIMEI, ConditionOK: true}); err != nil {
		t.Fatal(err)
	}
	l := f.listing(t)
	if l.Status != db.ListingRemoved || l.RefundedBackAt == nil {
		t.Fatalf("listing after the refund = %s, refunded back %v", l.Status, l.RefundedBackAt)
	}

	// The seller can put it back on sale once they've checked it.
	f.auth.Mu.Lock()
	f.auth.UsersByID[f.seller.ID].KYCStatus = db.KYCApproved
	f.auth.Mu.Unlock()
	f.orders.listingService.Mu.Lock()
	stored := f.orders.listingService.ListingsByID[f.order.ListingID]
	stored.FulfillmentMethod = db.FulfillmentLocalHandoff
	f.orders.listingService.Mu.Unlock()
	relisted, err := f.orders.listingService.RelistListing(f.ctx, f.seller.ID, f.order.ListingID)
	if err != nil {
		t.Fatalf("relist: %v", err)
	}
	if relisted.Status != db.ListingLive || relisted.RefundedBackAt != nil {
		t.Fatalf("relisted = %s, refunded back %v", relisted.Status, relisted.RefundedBackAt)
	}
}

func TestRefundLeavesOtherListingStatesAlone(t *testing.T) {
	for _, status := range []db.ListingStatus{db.ListingSold, db.ListingLive, db.ListingRemoved} {
		f := newReturnFixture(t)
		f.orders.listingService.Mu.Lock()
		f.orders.listingService.ListingsByID[f.order.ListingID].Status = status
		f.orders.listingService.Mu.Unlock()
		if _, err := f.escrow.RefundBuyerWithFee(f.ctx, f.order.ID, false, "test"); err != nil {
			t.Fatal(err)
		}
		if l := f.listing(t); l.Status != status || l.RefundedBackAt != nil {
			t.Errorf("%s listing became %s", status, l.Status)
		}
	}
	// A taken-down listing that is somehow still locked stays as it is.
	f := newReturnFixture(t)
	now := time.Now()
	f.orders.listingService.Mu.Lock()
	f.orders.listingService.ListingsByID[f.order.ListingID].TakenDownAt = &now
	f.orders.listingService.Mu.Unlock()
	if _, err := f.escrow.RefundBuyerWithFee(f.ctx, f.order.ID, false, "test"); err != nil {
		t.Fatal(err)
	}
	if l := f.listing(t); l.Status != db.ListingLocked {
		t.Errorf("taken-down listing became %s", l.Status)
	}
}

func TestRepairRefundedListings(t *testing.T) {
	f := newReturnFixture(t)
	// A refund from before the fix: the order is refunded, the listing locked.
	f.orders.Mu.Lock()
	f.orders.OrdersByID[f.order.ID].EscrowState = db.EscrowStateRefunded
	f.orders.Mu.Unlock()

	// Another listing still has an open order: untouched.
	open := newReturnFixture(t)
	f.orders.listingService.Mu.Lock()
	openListing := *open.listingCopy(t)
	f.orders.listingService.ListingsByID[openListing.ID] = &openListing
	f.orders.listingService.Mu.Unlock()
	f.orders.Mu.Lock()
	openOrder := *open.orders.OrdersByID[open.order.ID]
	f.orders.OrdersByID[openOrder.ID] = &openOrder
	f.orders.Mu.Unlock()

	if n := f.orders.RepairRefundedListings(time.Now()); n != 1 {
		t.Fatalf("repaired %d, want 1", n)
	}
	if l := f.listing(t); l.Status != db.ListingRemoved || l.RefundedBackAt == nil {
		t.Fatalf("listing = %s", l.Status)
	}
	f.orders.listingService.Mu.RLock()
	other := f.orders.listingService.ListingsByID[openListing.ID].Status
	f.orders.listingService.Mu.RUnlock()
	if other != db.ListingLocked {
		t.Fatalf("listing with an open order = %s", other)
	}
	if n := f.orders.RepairRefundedListings(time.Now()); n != 0 {
		t.Fatalf("second run repaired %d", n)
	}
}

func (f *returnFixture) listingCopy(t *testing.T) *db.Listing {
	t.Helper()
	l := f.listing(t)
	return &l
}

func TestRulingReturnFieldsSurviveARestart(t *testing.T) {
	f := newReturnFixture(t)
	dispute := finalReturn(t, f, true)
	f.shipBack(t, dispute.ID)
	f.disputes.Mu.Lock()
	stored := f.disputes.DisputesByID[dispute.ID]
	stored.RulingNoReturnReason = "kept for the test"
	missed := time.Now().Truncate(time.Second)
	stored.ReturnMissedAt = &missed
	stored.ReturnCheckReminderSentAt = &missed
	f.disputes.Mu.Unlock()
	refundedAt := time.Now().Truncate(time.Second)
	f.orders.listingService.Mu.Lock()
	f.orders.listingService.ListingsByID[f.order.ListingID].RefundedBackAt = &refundedAt
	f.orders.listingService.Mu.Unlock()

	payments := NewPaymentService("sk_test_fake", f.escrow, f.orders, f.auth)
	saved := PersistentServices{
		Auth: f.auth, Listings: f.orders.listingService, Orders: f.orders, Escrow: f.escrow, Payments: payments,
		Disputes: f.disputes, KYC: NewKYCService(f.auth, NewSmileIDClient("", "")),
		Moderation: NewModerationService(f.auth, f.disputes, f.orders, nil), Notifications: NewNotificationService(),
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
	disputes := NewDisputeService(orders, escrow, auth)
	restored := PersistentServices{
		Auth: auth, Listings: listings, Orders: orders, Escrow: escrow, Payments: NewPaymentService("sk_test_fake", escrow, orders, auth),
		Disputes: disputes, KYC: NewKYCService(auth, NewSmileIDClient("", "")), Moderation: NewModerationService(auth, disputes, orders, nil),
		Notifications: NewNotificationService(), Waitlist: NewWaitlistService(), Support: NewSupportService(),
	}
	if err := restored.Restore(states); err != nil {
		t.Fatal(err)
	}
	want := f.dispute(t, dispute.ID)
	got := disputes.DisputesByID[dispute.ID]
	if !got.RulingReturn || got.ReturnCheckDueAt == nil || !got.ReturnCheckDueAt.Equal(*want.ReturnCheckDueAt) ||
		got.ReturnMissedAt == nil || !got.ReturnMissedAt.Equal(missed) || got.RulingNoReturnReason != "kept for the test" || !got.RulingRefundFee ||
		got.ReturnCheckReminderSentAt == nil || !got.ReturnCheckReminderSentAt.Equal(missed) {
		t.Fatalf("restored dispute = %+v", got)
	}
	if l := listings.ListingsByID[f.order.ListingID]; l.RefundedBackAt == nil || !l.RefundedBackAt.Equal(refundedAt) {
		t.Fatalf("restored listing refunded back = %v", l.RefundedBackAt)
	}
}

// The buyer sending the item back at the very moment the deadline sweep runs
// ends one way only: either the return is in (and the money stays held) or
// the money went to the seller (and the return is refused).
func TestReturnShippedAndDeadlineSweepRace(t *testing.T) {
	for i := 0; i < 20; i++ {
		f := newReturnFixture(t)
		dispute := finalReturn(t, f, false)
		sweepAt := f.dispute(t, dispute.ID).ReturnDeadline.Add(time.Minute)

		var wg sync.WaitGroup
		var shipErr error
		var closed int
		wg.Add(2)
		go func() {
			defer wg.Done()
			_, shipErr = f.disputes.MarkReturnShipped(f.ctx, dispute.ID, f.buyer.ID, ReturnShipmentInput{
				Carrier: "GIG", TrackingNumber: "RACE-1", PhotoKeys: []string{testProofKey(f.buyer.ID)},
			})
		}()
		go func() {
			defer wg.Done()
			closed = f.disputes.ExpireReturnWindows(f.ctx, sweepAt)
		}()
		wg.Wait()

		d := f.dispute(t, dispute.ID)
		state := f.state(t)
		switch {
		case shipErr == nil && closed == 0:
			if d.ReturnStage != db.ReturnStageShipped || state != db.EscrowStateDisputed || d.ReturnMissedAt != nil {
				t.Fatalf("shipped won, but stage %q order %s missed %v", d.ReturnStage, state, d.ReturnMissedAt)
			}
		case shipErr != nil && closed == 1:
			if d.ReturnTrackingNumber != "" || state != db.EscrowStateReleasedManual || d.ReturnMissedAt == nil {
				t.Fatalf("sweep won, but tracking %q order %s", d.ReturnTrackingNumber, state)
			}
		default:
			t.Fatalf("both or neither happened: ship err %v, closed %d", shipErr, closed)
		}
	}
}

// The seller is reminded once, a day before their check is due, that
// silence refunds the buyer.
func TestReturnCheckReminderGoesOnceADayBefore(t *testing.T) {
	f := newReturnFixture(t)
	events := recordEvents(f)
	dispute := finalReturn(t, f, false)
	f.shipBack(t, dispute.ID)
	due := *f.dispute(t, dispute.ID).ReturnCheckDueAt

	f.disputes.SweepDisputes(f.ctx, due.Add(-ReturnCheckReminderLead-time.Minute))
	if got := eventsOfKind(events(), EventDisputeReturnCheckDue); len(got) != 0 {
		t.Fatalf("reminded too early: %+v", got)
	}
	f.disputes.SweepDisputes(f.ctx, due.Add(-ReturnCheckReminderLead+time.Minute))
	f.disputes.SweepDisputes(f.ctx, due.Add(-time.Hour))
	got := eventsOfKind(events(), EventDisputeReturnCheckDue)
	if len(got) != 1 || got[0].UserID != f.seller.ID || got[0].ExpiresAt == nil || !got[0].ExpiresAt.Equal(due) {
		t.Fatalf("reminders = %+v, want one to the seller", got)
	}
	if d := f.dispute(t, dispute.ID); d.ReturnCheckReminderSentAt == nil {
		t.Fatal("reminder not recorded")
	}
	if f.state(t) != db.EscrowStateDisputed {
		t.Fatal("money moved on the reminder")
	}
}

// Once the seller has decided, no reminder goes.
func TestReturnCheckReminderNotSentAfterADecision(t *testing.T) {
	for _, tc := range []struct {
		name string
		in   func(f *returnFixture) ReturnCheckInput
	}{
		{"accepted", func(f *returnFixture) ReturnCheckInput {
			return ReturnCheckInput{IMEI: testListingIMEI, ConditionOK: true}
		}},
		{"not as sent", func(f *returnFixture) ReturnCheckInput {
			return ReturnCheckInput{IMEI: "356938035643809", Notes: "A different phone", PhotoKeys: []string{testProofKey(f.seller.ID)}}
		}},
		{"not arrived", func(f *returnFixture) ReturnCheckInput { return ReturnCheckInput{NotArrived: true} }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := newReturnFixture(t)
			events := recordEvents(f)
			dispute := finalReturn(t, f, false)
			f.shipBack(t, dispute.ID)
			due := *f.dispute(t, dispute.ID).ReturnCheckDueAt
			if _, err := f.disputes.CheckReturn(f.ctx, dispute.ID, f.seller.ID, tc.in(f)); err != nil {
				t.Fatal(err)
			}
			if n := f.disputes.RemindReturnChecks(due.Add(-time.Hour)); n != 0 {
				t.Fatalf("sent %d reminders after the seller decided", n)
			}
			f.disputes.SweepDisputes(f.ctx, due.Add(-time.Hour))
			if got := eventsOfKind(events(), EventDisputeReturnCheckDue); len(got) != 0 {
				t.Fatalf("reminders = %+v", got)
			}
		})
	}
}

// "It hasn't arrived" sends the case back to a mediator: no refund, and the
// seller's silence can no longer refund the buyer.
func TestReturnNotArrivedGoesToAMediator(t *testing.T) {
	f := newReturnFixture(t)
	dispute := finalReturn(t, f, true)
	f.shipBack(t, dispute.ID)
	if _, err := f.disputes.CheckReturn(f.ctx, dispute.ID, f.buyer.ID, ReturnCheckInput{NotArrived: true}); err == nil {
		t.Fatal("the buyer said the return hasn't arrived")
	}
	d, err := f.disputes.CheckReturn(f.ctx, dispute.ID, f.seller.ID, ReturnCheckInput{NotArrived: true, Notes: "  Nothing at the depot  "})
	if err != nil {
		t.Fatal(err)
	}
	if d.Status != db.DisputeStatusAdminMediation || d.ReturnStage != db.ReturnStageRejected || d.MediationOutcome != nil ||
		d.RulingSettlesAt != nil || d.ReturnCheckDueAt != nil || d.ReturnCheck == nil || !d.ReturnCheck.NotArrived ||
		d.ReturnCheck.Notes != "Nothing at the depot" {
		t.Fatalf("dispute after not arrived = %+v", d)
	}
	timeline, _ := f.disputes.GetTimeline(f.ctx, dispute.ID)
	found := false
	for _, item := range timeline {
		found = found || (item.Action == "RETURN_NOT_ARRIVED" && strings.Contains(item.Description, "Seller says the return hasn't arrived"))
	}
	if !found {
		t.Fatalf("no timeline line: %+v", timeline)
	}
	if due := RulingDueAt(d); due == nil || !due.Equal(d.ReturnCheck.CheckedAt.Add(CaseDecisionWindow)) {
		t.Fatalf("ruling due = %v", due)
	}
	if q := f.disputes.QueueSummary(f.ctx, d); q.WaitingOn != WaitingOnStaff {
		t.Fatalf("queue = %+v", q)
	}
	if f.disputes.AcceptSilentReturnChecks(time.Now().Add(30 * 24 * time.Hour)) {
		t.Fatal("silence settled a return the seller said hasn't arrived")
	}
	f.disputes.SweepDisputes(f.ctx, time.Now().Add(30*24*time.Hour))
	f.disputes.ExpireReturnWindows(f.ctx, time.Now().Add(30*24*time.Hour))
	if f.state(t) != db.EscrowStateDisputed {
		t.Fatalf("order = %s, want the money held", f.state(t))
	}
	if _, err := f.disputes.CheckReturn(f.ctx, dispute.ID, f.seller.ID, ReturnCheckInput{NotArrived: true}); err == nil {
		t.Fatal("said not arrived twice")
	}
}

// "It hasn't arrived" is only for a return a ruling asked for.
func TestReturnNotArrivedOnlyForARulingsReturn(t *testing.T) {
	f := newReturnFixture(t)
	dispute := f.returning(t)
	if _, err := f.disputes.CheckReturn(f.ctx, dispute.ID, f.seller.ID, ReturnCheckInput{NotArrived: true}); err == nil {
		t.Fatal("not arrived accepted on a return the seller agreed to")
	}
	if d := f.dispute(t, dispute.ID); d.ReturnStage != db.ReturnStageShipped || d.ReturnCheck != nil {
		t.Fatalf("dispute = %+v", d)
	}
}

// The scam: the buyer adds tracking for a parcel never sent. The seller says
// it hasn't arrived, a mediator rules again, and the seller is paid.
func TestFakeReturnTrackingEndsWithAMediator(t *testing.T) {
	f := newReturnFixture(t)
	events := recordEvents(f)
	dispute := finalReturn(t, f, false)
	f.shipBack(t, dispute.ID)
	due := *f.dispute(t, dispute.ID).ReturnCheckDueAt

	f.disputes.SweepDisputes(f.ctx, due.Add(-time.Hour))
	if got := eventsOfKind(events(), EventDisputeReturnCheckDue); len(got) != 1 {
		t.Fatalf("reminders = %+v", got)
	}
	if _, err := f.disputes.CheckReturn(f.ctx, dispute.ID, f.seller.ID, ReturnCheckInput{NotArrived: true}); err != nil {
		t.Fatal(err)
	}
	f.disputes.SweepDisputes(f.ctx, due.Add(time.Hour))
	if f.state(t) != db.EscrowStateDisputed {
		t.Fatalf("order = %s after the deadline, want the money held", f.state(t))
	}
	if _, err := f.disputes.IssueMediationVerdict(f.ctx, dispute.ID, uuid.New(), db.RoleAdmin,
		DisputeVerdictInput{Outcome: db.MediationOutcomeReleaseToSeller, Notes: "The tracking number was never used"}); err != nil {
		t.Fatalf("second ruling: %v", err)
	}
	f.disputes.SweepDisputes(f.ctx, due.Add(AppealWindow+2*time.Hour))
	if s := f.state(t); s == db.EscrowStateRefunded || s == db.EscrowStateDisputed {
		t.Fatalf("order = %s after ruling for the seller", s)
	}
}
