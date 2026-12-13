package services

import (
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// sentToSeller opens a dispute of the given issue, adds a video unless it's
// "not received", and submits it, so the seller can respond.
func sentToSeller(t *testing.T, f *returnFixture, issue string) *db.Dispute {
	t.Helper()
	videos := 1
	if issue == IssueNotReceived {
		videos = 0
	}
	dispute := openWithEvidence(t, f, issue, videos)
	if _, err := f.disputes.FinalizeEvidenceSubmission(f.ctx, dispute.ID, f.buyer.ID); err != nil {
		t.Fatalf("Finalize: %v", err)
	}
	return dispute
}

func TestSellerAcceptingADispute(t *testing.T) {
	cases := []struct {
		name       string
		issue      string
		wantStatus db.DisputeStatus
		wantOrder  db.EscrowState
		wantReturn db.ReturnStage
	}{
		// Nothing arrived, nothing to send back: the buyer is refunded now.
		{"never arrived refunds the buyer", IssueNotReceived, db.DisputeStatusResolved, db.EscrowStateRefunded, ""},
		// Every other issue still starts a return.
		{"a fault starts a return", "dead_on_arrival", db.DisputeStatusAdminMediation, db.EscrowStateDisputed, db.ReturnStageAwaitingReturn},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := newReturnFixture(t)
			events := recordEvents(f)
			// The escrow service reports the refund on the same events.
			f.escrow.SetEvents(f.orders.events)
			dispute := sentToSeller(t, f, tc.issue)

			got, err := f.disputes.RespondToDispute(f.ctx, dispute.ID, f.seller.ID, SellerResponseInput{Decision: DecisionAcceptFault})
			if err != nil {
				t.Fatalf("Respond: %v", err)
			}
			if got.Status != tc.wantStatus || got.ReturnStage != tc.wantReturn {
				t.Fatalf("dispute = %s / %q, want %s / %q", got.Status, got.ReturnStage, tc.wantStatus, tc.wantReturn)
			}
			if state := f.state(t); state != tc.wantOrder {
				t.Fatalf("order = %s, want %s", state, tc.wantOrder)
			}
			refunded := eventsOfKind(events(), EventOrderRefunded)
			returnAccepted := eventsOfKind(events(), EventDisputeReturnAccepted)
			if tc.issue == IssueNotReceived {
				if got.ReturnDeadline != nil || len(returnAccepted) != 0 {
					t.Fatal("a return was started for an item that never arrived")
				}
				if got.MediationOutcome == nil || *got.MediationOutcome != db.MediationOutcomeRefundBuyer || !got.RulingRefundFee || got.RulingSettledAt == nil {
					t.Fatalf("ruling = %+v, want a settled full refund with the fee", got)
				}
				if len(refunded) != 1 || refunded[0].Order.BuyerID != f.buyer.ID {
					t.Fatalf("refund events = %+v, want one for the buyer", refunded)
				}
				// The seller agreed, so there's nothing to appeal, and the
				// sweeper doesn't pay a second time.
				if f.disputes.SweepDisputes(f.ctx, time.Now().Add(48*time.Hour)) {
					t.Fatal("the sweeper changed a settled refund")
				}
				if _, err := f.disputes.SubmitAppeal(f.ctx, dispute.ID, f.seller.ID, AppealInput{Reason: "I changed my mind about the refund"}); err == nil {
					t.Fatal("the seller appealed their own refund")
				}
			} else if len(refunded) != 0 || len(returnAccepted) != 1 {
				t.Fatalf("refunds %d, return events %d; want a return, not a refund", len(refunded), len(returnAccepted))
			}
		})
	}
}

func TestContestingNotReceivedStillGoesToAMediator(t *testing.T) {
	f := newReturnFixture(t)
	dispute := sentToSeller(t, f, IssueNotReceived)
	got, err := f.disputes.RespondToDispute(f.ctx, dispute.ID, f.seller.ID, SellerResponseInput{
		Decision: DecisionContest, Notes: "Delivered on Monday; the courier has a signature.", PhotoKeys: []string{testProofKey(f.seller.ID)},
	})
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != db.DisputeStatusAdminMediation || got.MediationOutcome != nil || f.state(t) != db.EscrowStateDisputed {
		t.Fatalf("dispute = %s %v, order %s; want it with a mediator and the money held", got.Status, got.MediationOutcome, f.state(t))
	}
}

func TestReturnDeadlineNeverPaysTheSellerOnNotReceived(t *testing.T) {
	f := newReturnFixture(t)
	dispute := sentToSeller(t, f, IssueNotReceived)
	// A not-received dispute somehow waiting for a return (say, from before
	// this rule) whose return window has passed.
	past := time.Now().Add(-time.Hour)
	f.disputes.Mu.Lock()
	d := f.disputes.DisputesByID[dispute.ID]
	d.Status = db.DisputeStatusAdminMediation
	d.ReturnStage = db.ReturnStageAwaitingReturn
	d.ReturnDeadline = &past
	f.disputes.Mu.Unlock()

	if got := f.disputes.ExpireReturnWindows(f.ctx, time.Now()); got != 0 {
		t.Fatalf("closed %d, want 0", got)
	}
	if state := f.state(t); state != db.EscrowStateDisputed {
		t.Fatalf("order = %s, want the money still held", state)
	}
}

func TestEvidenceMustBeTheSubmittersOwnUpload(t *testing.T) {
	f := newReturnFixture(t)
	dispute := openWithEvidence(t, f, "dead_on_arrival", 0)
	ownVideo := DisputeEvidenceFolder + "/" + f.buyer.ID.String() + "/" + uuid.NewString() + ".mp4"
	cases := []struct {
		name    string
		in      SubmitEvidenceInput
		wantErr error
	}{
		{"outside image", SubmitEvidenceInput{EvidenceType: db.EvidenceTypePhoto, MediaURL: "https://elsewhere.example/receipt.jpg"}, ErrEvidenceNotOurs},
		{"outside video", SubmitEvidenceInput{EvidenceType: db.EvidenceTypeVideo, MediaURL: "https://elsewhere.example/v.mp4"}, ErrEvidenceNotOurs},
		{"seller's photo", SubmitEvidenceInput{EvidenceType: db.EvidenceTypePhoto, MediaURL: testProofKey(f.seller.ID)}, ErrEvidenceNotOurs},
		{"seller's video", SubmitEvidenceInput{EvidenceType: db.EvidenceTypeVideo, MediaURL: DisputeEvidenceFolder + "/" + f.seller.ID.String() + "/" + uuid.NewString() + ".mp4"}, ErrEvidenceNotOurs},
		{"video key as a photo", SubmitEvidenceInput{EvidenceType: db.EvidenceTypePhoto, MediaURL: ownVideo}, ErrEvidenceNotOurs},
		{"chat photo", SubmitEvidenceInput{EvidenceType: db.EvidenceTypePhoto, MediaURL: testChatPhotoKey(f.buyer.ID)}, ErrEvidenceNotOurs},
		{"path tricks", SubmitEvidenceInput{EvidenceType: db.EvidenceTypeVideo, MediaURL: DisputeEvidenceFolder + "/" + f.buyer.ID.String() + "/../x.mp4"}, ErrEvidenceNotOurs},
		{"no type", SubmitEvidenceInput{MediaURL: ownVideo}, ErrEvidenceType},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if _, err := f.disputes.SubmitEvidence(f.ctx, dispute.ID, f.buyer.ID, tc.in); !errors.Is(err, tc.wantErr) {
				t.Fatalf("err = %v, want %v", err, tc.wantErr)
			}
		})
	}
	if n := f.disputes.EvidenceCount(dispute.ID); n != 0 {
		t.Fatalf("%d refused items were stored", n)
	}

	for _, in := range []SubmitEvidenceInput{
		{EvidenceType: db.EvidenceTypeVideo, MediaURL: ownVideo},
		{EvidenceType: db.EvidenceTypePhoto, MediaURL: testProofKey(f.buyer.ID)},
		{EvidenceType: db.EvidenceTypeTracking, MediaURL: testProofKey(f.buyer.ID)},
	} {
		if _, err := f.disputes.SubmitEvidence(f.ctx, dispute.ID, f.buyer.ID, in); err != nil {
			t.Fatalf("own %s upload refused: %v", in.EvidenceType, err)
		}
	}
	// The seller can add their own evidence too, but not the buyer's.
	if _, err := f.disputes.SubmitEvidence(f.ctx, dispute.ID, f.seller.ID, SubmitEvidenceInput{EvidenceType: db.EvidenceTypeVideo, MediaURL: ownVideo}); !errors.Is(err, ErrEvidenceNotOurs) {
		t.Fatalf("seller attaching the buyer's video = %v", err)
	}
	if _, err := f.disputes.SubmitEvidence(f.ctx, dispute.ID, f.seller.ID, SubmitEvidenceInput{EvidenceType: db.EvidenceTypePhoto, MediaURL: testProofKey(f.seller.ID)}); err != nil {
		t.Fatalf("seller's own photo: %v", err)
	}
}

// The seller's response photos were already limited to their own
// shipping-proof uploads; keep it that way.
func TestSellerResponsePhotosMustBeTheirOwnUploads(t *testing.T) {
	f := newReturnFixture(t)
	dispute := sentToSeller(t, f, "dead_on_arrival")
	for _, key := range []string{"https://elsewhere.example/receipt.jpg", testProofKey(f.buyer.ID), testChatPhotoKey(f.seller.ID)} {
		if _, err := f.disputes.RespondToDispute(f.ctx, dispute.ID, f.seller.ID, SellerResponseInput{
			Decision: DecisionContest, Notes: "It worked when I packed it.", PhotoKeys: []string{key},
		}); err == nil {
			t.Fatalf("seller photo %q was accepted", key)
		}
	}
}
