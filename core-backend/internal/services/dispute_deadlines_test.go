package services

import (
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

// openWithEvidence opens a dispute on the fixture's order and adds a video,
// but never presses submit: the buyer's evidence is in, finalize isn't.
func openWithEvidence(t *testing.T, f *returnFixture, issue string, videos int) *db.Dispute {
	t.Helper()
	if _, err := f.escrow.TransitionToInTransit(f.ctx, f.order.ID, f.seller.ID, "GIG-1", "GIG", testProof(f.seller.ID, "7518")); err != nil {
		t.Fatalf("ship: %v", err)
	}
	dispute, err := f.disputes.OpenDispute(f.ctx, f.buyer.ID, OpenDisputeInput{OrderID: f.order.ID, IssueType: issue, Notes: "It won't turn on."})
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < videos; i++ {
		key := "dispute_evidence/" + f.buyer.ID.String() + "/" + uuid.NewString() + ".mp4"
		if _, err := f.disputes.SubmitEvidence(f.ctx, dispute.ID, f.buyer.ID, SubmitEvidenceInput{EvidenceType: db.EvidenceTypeVideo, MediaURL: key}); err != nil {
			t.Fatal(err)
		}
	}
	return dispute
}

func TestEvidenceDeadlineSendsUploadedEvidenceToTheSeller(t *testing.T) {
	cases := []struct {
		name          string
		issue         string
		videos        int
		wantStatus    db.DisputeStatus
		wantFinalized int
		wantDismissed int
		wantOrder     db.EscrowState
	}{
		{"videos but never submitted", "dead_on_arrival", 2, db.DisputeStatusSellerReview, 1, 0, db.EscrowStateDisputed},
		{"never arrived needs no proof", IssueNotReceived, 0, db.DisputeStatusSellerReview, 1, 0, db.EscrowStateDisputed},
		{"no evidence at all", "dead_on_arrival", 0, db.DisputeStatusResolved, 0, 1, db.EscrowStateReleasedManual},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := newReturnFixture(t)
			events := recordEvents(f)
			dispute := openWithEvidence(t, f, tc.issue, tc.videos)

			// Before the deadline nothing happens.
			if got := f.disputes.ExpireEvidenceWindows(f.ctx, time.Now().Add(23*time.Hour)); got != (EvidenceDeadlineResult{}) {
				t.Fatalf("before the deadline = %+v, want nothing", got)
			}

			after := time.Now().Add(25 * time.Hour)
			got := f.disputes.ExpireEvidenceWindows(f.ctx, after)
			if got.Finalized != tc.wantFinalized || got.Dismissed != tc.wantDismissed {
				t.Fatalf("result = %+v, want finalized %d dismissed %d", got, tc.wantFinalized, tc.wantDismissed)
			}
			stored, err := f.disputes.GetDisputeByID(f.ctx, dispute.ID)
			if err != nil {
				t.Fatal(err)
			}
			if stored.Status != tc.wantStatus {
				t.Fatalf("status = %s, want %s", stored.Status, tc.wantStatus)
			}
			if state := f.state(t); state != tc.wantOrder {
				t.Fatalf("order = %s, want %s", state, tc.wantOrder)
			}
			timeline, _ := f.disputes.GetTimeline(f.ctx, dispute.ID)
			last := timeline[len(timeline)-1]

			if tc.wantStatus == db.DisputeStatusSellerReview {
				// Same as the buyer pressing submit: the seller's 24 hours
				// start from the deadline run, and the seller is told.
				if stored.SellerResponseDeadline == nil || !stored.SellerResponseDeadline.Equal(after.Add(SellerResponseWindow)) {
					t.Fatalf("seller deadline = %v, want 24h after the run", stored.SellerResponseDeadline)
				}
				if last.Action != "EVIDENCE_WINDOW_ENDED" || last.Actor != "system" {
					t.Fatalf("last timeline item = %+v, want a system EVIDENCE_WINDOW_ENDED", last)
				}
				opened := eventsOfKind(events(), EventDisputeOpened)
				if len(opened) != 1 || opened[0].UserID != f.seller.ID {
					t.Fatalf("dispute_opened events = %+v, want one to the seller", opened)
				}
				// The seller's window then runs as normal.
				if !f.disputes.SweepDisputes(f.ctx, after.Add(SellerResponseWindow+time.Minute)) {
					t.Fatal("the seller's missed response wasn't swept")
				}
			} else if last.Action != "EVIDENCE_MISSED" {
				t.Fatalf("last timeline item = %+v, want EVIDENCE_MISSED", last)
			}

			// A second run changes nothing.
			if again := f.disputes.ExpireEvidenceWindows(f.ctx, after.Add(time.Hour)); again != (EvidenceDeadlineResult{}) {
				t.Fatalf("second run = %+v, want nothing", again)
			}
		})
	}
}

func TestMissedEvidenceDismissalIsUndoneWhenTheReleaseFails(t *testing.T) {
	f := newReturnFixture(t)
	dispute := openWithEvidence(t, f, "dead_on_arrival", 0)
	// Money can't move from this state, so the release fails.
	f.orders.Mu.Lock()
	f.orders.OrdersByID[f.order.ID].EscrowState = db.EscrowStateRefunded
	f.orders.Mu.Unlock()

	for i := 0; i < 3; i++ {
		if got := f.disputes.ExpireEvidenceWindows(f.ctx, time.Now().Add(25*time.Hour)); got.Dismissed != 0 {
			t.Fatalf("run %d dismissed %d, want 0", i, got.Dismissed)
		}
	}
	stored, _ := f.disputes.GetDisputeByID(f.ctx, dispute.ID)
	if stored.Status != db.DisputeStatusEvidenceCollection || stored.MediationOutcome != nil {
		t.Fatalf("dispute = %s %v, want it back in evidence collection", stored.Status, stored.MediationOutcome)
	}
	timeline, _ := f.disputes.GetTimeline(f.ctx, dispute.ID)
	failed := 0
	for _, item := range timeline {
		if item.Action == "RELEASE_FAILED" {
			failed++
		}
		if item.Action == "EVIDENCE_MISSED" {
			t.Fatal("timeline says the dispute was closed, but it wasn't")
		}
	}
	if failed != 1 {
		t.Fatalf("RELEASE_FAILED lines = %d, want 1 however many runs", failed)
	}
}

func TestReturnDeadlineLeavesRuledCasesToTheRuling(t *testing.T) {
	f := newReturnFixture(t)
	dispute := openWithEvidence(t, f, "dead_on_arrival", 1)
	past := time.Now().Add(-time.Minute)
	outcome := db.MediationOutcomeRefundBuyer
	f.disputes.Mu.Lock()
	d := f.disputes.DisputesByID[dispute.ID]
	d.Status = db.DisputeStatusAdminMediation
	d.ReturnDeadline = &past
	d.MediationOutcome = &outcome
	f.disputes.Mu.Unlock()

	if got := f.disputes.ExpireReturnWindows(f.ctx, time.Now()); got != 0 {
		t.Fatalf("closed %d, want 0: a mediator already ruled", got)
	}

	f.disputes.Mu.Lock()
	d.MediationOutcome = nil
	f.disputes.Mu.Unlock()
	if got := f.disputes.ExpireReturnWindows(f.ctx, time.Now()); got != 1 {
		t.Fatalf("closed %d, want 1", got)
	}
	if state := f.state(t); state != db.EscrowStateReleasedManual {
		t.Fatalf("order = %s, want released to the seller", state)
	}
	timeline, _ := f.disputes.GetTimeline(f.ctx, dispute.ID)
	if last := timeline[len(timeline)-1]; last.Action != "RETURN_MISSED" {
		t.Fatalf("last timeline item = %+v, want RETURN_MISSED", last)
	}
}

// TestDeadlinesAndEvidenceDontRace runs the deadline sweep while evidence is
// submitted and read. Run with -race: it catches any read of the evidence
// map without the service's lock.
func TestDeadlinesAndEvidenceDontRace(t *testing.T) {
	f := newReturnFixture(t)
	dispute := openWithEvidence(t, f, "dead_on_arrival", 0)
	// A second dispute past its deadline, so the sweep has work while the
	// first one takes evidence.
	other := &db.Dispute{ID: uuid.New(), OrderID: uuid.New(), Status: db.DisputeStatusEvidenceCollection, IssueType: IssueNotReceived}
	past := time.Now().Add(-time.Minute)
	other.EvidenceDeadline = &past
	f.disputes.Mu.Lock()
	f.disputes.DisputesByID[other.ID] = other
	f.disputes.Mu.Unlock()

	var wg sync.WaitGroup
	for w := 0; w < 4; w++ {
		wg.Add(3)
		go func() {
			defer wg.Done()
			for i := 0; i < 20; i++ {
				key := "dispute_evidence/" + f.buyer.ID.String() + "/" + uuid.NewString() + ".mp4"
				_, _ = f.disputes.SubmitEvidence(f.ctx, dispute.ID, f.buyer.ID, SubmitEvidenceInput{EvidenceType: db.EvidenceTypeVideo, MediaURL: key})
			}
		}()
		go func() {
			defer wg.Done()
			for i := 0; i < 20; i++ {
				// Before this dispute's own deadline, so only the other one moves.
				f.disputes.ExpireEvidenceWindows(f.ctx, time.Now())
				f.disputes.ExpireReturnWindows(f.ctx, time.Now())
			}
		}()
		go func() {
			defer wg.Done()
			for i := 0; i < 20; i++ {
				if got, err := f.disputes.GetDisputeByID(f.ctx, dispute.ID); err == nil {
					for _, item := range got.Evidence {
						_ = item.MediaURL
					}
				}
				_ = f.disputes.EvidenceCount(dispute.ID)
			}
		}()
	}
	wg.Wait()

	// 80 videos were offered at once; the per-side cap holds exactly, however
	// the goroutines interleave.
	if n := f.disputes.EvidenceCount(dispute.ID); n != MaxEvidenceVideos {
		t.Fatalf("evidence = %d, want the cap of %d", n, MaxEvidenceVideos)
	}
	stored, _ := f.disputes.GetDisputeByID(f.ctx, other.ID)
	if stored.Status != db.DisputeStatusSellerReview {
		t.Fatalf("other dispute = %s, want sent to the seller", stored.Status)
	}
}

// A copy of a dispute's evidence doesn't change when the stored list does.
func TestGetDisputeByIDReturnsACopyOfTheEvidence(t *testing.T) {
	f := newReturnFixture(t)
	dispute := openWithEvidence(t, f, "dead_on_arrival", 1)
	got, err := f.disputes.GetDisputeByID(f.ctx, dispute.ID)
	if err != nil {
		t.Fatal(err)
	}
	f.disputes.Mu.Lock()
	f.disputes.EvidenceByDsp[dispute.ID][0].PosterKey = "changed"
	f.disputes.Mu.Unlock()
	if got.Evidence[0].PosterKey != "" {
		t.Fatal("the returned evidence shares memory with the service")
	}
}
