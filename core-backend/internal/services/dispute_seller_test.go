package services

import (
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// recordEvents collects every event the order service emits.
func recordEvents(f *returnFixture) func() []Event {
	var mu sync.Mutex
	var got []Event
	events := NewEvents()
	events.Listen(func(ev Event) {
		mu.Lock()
		got = append(got, ev)
		mu.Unlock()
	})
	f.orders.SetEvents(events)
	return func() []Event {
		mu.Lock()
		defer mu.Unlock()
		return append([]Event(nil), got...)
	}
}

func eventsOfKind(all []Event, kind EventKind) []Event {
	var out []Event
	for _, ev := range all {
		if ev.Kind == kind {
			out = append(out, ev)
		}
	}
	return out
}

func TestSellerIsToldWhenADisputeNeedsTheirResponse(t *testing.T) {
	f := newReturnFixture(t)
	events := recordEvents(f)
	f.disputed(t)

	opened := eventsOfKind(events(), EventDisputeOpened)
	if len(opened) != 1 {
		t.Fatalf("dispute_opened events = %d, want 1", len(opened))
	}
	ev := opened[0]
	if ev.UserID != f.seller.ID {
		t.Fatalf("dispute_opened went to %s, want the seller", ev.UserID)
	}
	if ev.Reason != "Not as described" || ev.ExpiresAt == nil || ev.Order == nil || ev.Order.ID != f.order.ID {
		t.Fatalf("dispute_opened = %+v, want the issue, the deadline and the order", ev)
	}
	if left := time.Until(*ev.ExpiresAt); left < 23*time.Hour || left > SellerResponseWindow {
		t.Fatalf("deadline in %v, want about 24 hours", left)
	}
}

func TestSellerSeesTheClaimAndAddsPhotosToTheirResponse(t *testing.T) {
	f := newReturnFixture(t)
	if _, err := f.escrow.TransitionToInTransit(f.ctx, f.order.ID, f.seller.ID, "GIG-1", "GIG", testProof(f.seller.ID, "7518")); err != nil {
		t.Fatal(err)
	}
	dispute, err := f.disputes.OpenDispute(f.ctx, f.buyer.ID, OpenDisputeInput{OrderID: f.order.ID, IssueType: "dead_on_arrival", Notes: "It won't turn on at all."})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := f.disputes.SubmitEvidence(f.ctx, dispute.ID, f.buyer.ID, SubmitEvidenceInput{EvidenceType: db.EvidenceTypeVideo, MediaURL: "dispute_evidence/" + f.buyer.ID.String() + "/" + uuid.NewString() + ".mp4"}); err != nil {
		t.Fatal(err)
	}
	if _, err := f.disputes.FinalizeEvidenceSubmission(f.ctx, dispute.ID, f.buyer.ID); err != nil {
		t.Fatal(err)
	}

	// Before responding, the seller sees what the buyer said and sent.
	check, err := f.disputes.DeviceCheck(f.ctx, f.order.ID, f.seller.ID, db.RoleSeller)
	if err != nil {
		t.Fatal(err)
	}
	if check.Dispute == nil || check.Dispute.BuyerNotes != "It won't turn on at all." {
		t.Fatalf("seller's view of the dispute = %+v, want the buyer's notes", check.Dispute)
	}
	if len(check.Dispute.Evidence) != 1 || check.Dispute.Evidence[0].Party != "buyer" {
		t.Fatalf("evidence = %+v, want the buyer's video", check.Dispute.Evidence)
	}

	// Contesting needs a reason.
	if _, err := f.disputes.RespondToDispute(f.ctx, dispute.ID, f.seller.ID, SellerResponseInput{Decision: DecisionContest, Notes: "no"}); err == nil {
		t.Fatal("contest without a reason was accepted")
	}
	// Photos must be the seller's own uploads.
	if _, err := f.disputes.RespondToDispute(f.ctx, dispute.ID, f.seller.ID, SellerResponseInput{
		Decision: DecisionContest, Notes: "It powered on when I packed it.", PhotoKeys: []string{testProofKey(f.buyer.ID)},
	}); err == nil {
		t.Fatal("someone else's photo was accepted")
	}
	if _, err := f.disputes.RespondToDispute(f.ctx, dispute.ID, f.seller.ID, SellerResponseInput{Decision: "maybe", Notes: "Not sure about this one"}); err == nil {
		t.Fatal("an unknown decision was accepted")
	}

	photo := testProofKey(f.seller.ID)
	updated, err := f.disputes.RespondToDispute(f.ctx, dispute.ID, f.seller.ID, SellerResponseInput{
		Decision: DecisionContest, Notes: "  It powered on when I packed it.  ", PhotoKeys: []string{photo, photo},
	})
	if err != nil {
		t.Fatalf("Respond: %v", err)
	}
	if updated.Status != db.DisputeStatusAdminMediation || updated.SellerResponseNotes != "It powered on when I packed it." {
		t.Fatalf("after contesting: status %s, notes %q", updated.Status, updated.SellerResponseNotes)
	}

	check, err = f.disputes.DeviceCheck(f.ctx, f.order.ID, f.buyer.ID, db.RoleBuyer)
	if err != nil {
		t.Fatal(err)
	}
	var sellerPhotos int
	for _, item := range check.Dispute.Evidence {
		if item.Party == "seller" {
			sellerPhotos++
			if item.MediaKey != photo || item.Type != db.EvidenceTypePhoto {
				t.Fatalf("seller evidence = %+v", item)
			}
		}
	}
	if sellerPhotos != 1 {
		t.Fatalf("seller photos = %d, want 1 (the same photo twice counts once)", sellerPhotos)
	}
}

func TestDisputeGoesToAMediatorWhenTheSellerDoesNotRespond(t *testing.T) {
	f := newReturnFixture(t)
	events := recordEvents(f)
	dispute := f.disputed(t)

	if f.disputes.SweepDisputes(f.ctx, time.Now().Add(23*time.Hour)) {
		t.Fatal("the sweep moved a dispute before the deadline")
	}
	if !f.disputes.SweepDisputes(f.ctx, time.Now().Add(SellerResponseWindow+time.Minute)) {
		t.Fatal("the sweep didn't move a dispute past its deadline")
	}
	got, err := f.disputes.GetDisputeByID(f.ctx, dispute.ID)
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != db.DisputeStatusAdminMediation {
		t.Fatalf("status = %s, want admin_mediation", got.Status)
	}
	timeline, _ := f.disputes.GetTimeline(f.ctx, dispute.ID)
	if last := timeline[len(timeline)-1]; last.Action != "SELLER_NO_RESPONSE" || !strings.Contains(last.Description, "24 hours") {
		t.Fatalf("last timeline entry = %+v", last)
	}

	missed := eventsOfKind(events(), EventDisputeResponseMissed)
	told := map[uuid.UUID]bool{}
	for _, ev := range missed {
		told[ev.UserID] = true
	}
	if len(missed) != 2 || !told[f.buyer.ID] || !told[f.seller.ID] {
		t.Fatalf("dispute_response_missed went to %v, want the buyer and the seller", told)
	}

	// Once with a mediator, the seller can't respond any more, and the sweep
	// leaves it alone (past the one alert that nobody has taken it).
	if _, err := f.disputes.RespondToDispute(f.ctx, dispute.ID, f.seller.ID, SellerResponseInput{Decision: DecisionAcceptFault}); err == nil {
		t.Fatal("the seller responded after the deadline")
	}
	f.disputes.SweepDisputes(f.ctx, time.Now().Add(48*time.Hour))
	if f.disputes.SweepDisputes(f.ctx, time.Now().Add(49*time.Hour)) {
		t.Fatal("the sweep changed a dispute already with a mediator")
	}
	if got, _ := f.disputes.GetDisputeByID(f.ctx, dispute.ID); got.Status != db.DisputeStatusAdminMediation {
		t.Fatalf("status = %s after more sweeps", got.Status)
	}
}
