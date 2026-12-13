package services

import (
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

func testEvidenceVideoKey(owner uuid.UUID) string {
	return DisputeEvidenceFolder + "/" + owner.String() + "/" + uuid.NewString() + ".mp4"
}

// The seller can answer with videos and proof-of-delivery photos as well as
// ordinary photos, each their own upload.
func TestSellerResponseTakesVideosAndProofOfDelivery(t *testing.T) {
	f := newReturnFixture(t)
	dispute := sentToSeller(t, f, IssueNotReceived)

	cases := []struct {
		name    string
		in      SellerResponseInput
		wantErr error
	}{
		{"buyer's video", SellerResponseInput{VideoKeys: []string{testEvidenceVideoKey(f.buyer.ID)}}, ErrEvidenceNotOurs},
		{"outside video", SellerResponseInput{VideoKeys: []string{"https://elsewhere.example/v.mp4"}}, ErrEvidenceNotOurs},
		{"photo as a video", SellerResponseInput{VideoKeys: []string{testProofKey(f.seller.ID)}}, ErrEvidenceNotOurs},
		{"three videos", SellerResponseInput{VideoKeys: []string{testEvidenceVideoKey(f.seller.ID), testEvidenceVideoKey(f.seller.ID), testEvidenceVideoKey(f.seller.ID)}}, nil},
		{"buyer's waybill photo", SellerResponseInput{TrackingPhotoKeys: []string{testProofKey(f.buyer.ID)}}, nil},
		{"chat photo as a waybill", SellerResponseInput{TrackingPhotoKeys: []string{testChatPhotoKey(f.seller.ID)}}, nil},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			in := tc.in
			in.Decision, in.Notes = DecisionContest, "Delivered on Monday; the courier has a signature."
			_, err := f.disputes.RespondToDispute(f.ctx, dispute.ID, f.seller.ID, in)
			if err == nil {
				t.Fatal("accepted")
			}
			if tc.wantErr != nil && !errors.Is(err, tc.wantErr) {
				t.Fatalf("err = %v, want %v", err, tc.wantErr)
			}
		})
	}
	if n := f.disputes.EvidenceCount(dispute.ID); n != 0 {
		t.Fatalf("%d items stored from refused responses", n)
	}

	jobs := NewMediaJobQueue()
	f.disputes.MediaJobs = jobs
	video, waybill, photo := testEvidenceVideoKey(f.seller.ID), testProofKey(f.seller.ID), testProofKey(f.seller.ID)
	got, err := f.disputes.RespondToDispute(f.ctx, dispute.ID, f.seller.ID, SellerResponseInput{
		Decision: DecisionContest, Notes: "Delivered on Monday; the courier has a signature.",
		VideoKeys: []string{video, video}, TrackingPhotoKeys: []string{waybill},
		// The waybill sent again as an ordinary photo is kept once.
		PhotoKeys: []string{photo, waybill},
	})
	if err != nil {
		t.Fatalf("Respond: %v", err)
	}
	if got.Status != db.DisputeStatusAdminMediation {
		t.Fatalf("status = %s, want with a mediator", got.Status)
	}

	check, err := f.disputes.DeviceCheck(f.ctx, f.order.ID, f.buyer.ID, db.RoleBuyer)
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]db.EvidenceType{video: db.EvidenceTypeVideo, waybill: db.EvidenceTypeTracking, photo: db.EvidenceTypePhoto}
	seen := map[string]bool{}
	for _, item := range check.Dispute.Evidence {
		if item.Party != partySeller {
			continue
		}
		if seen[item.MediaKey] {
			t.Fatalf("%s stored twice", item.MediaKey)
		}
		seen[item.MediaKey] = true
		if kind, ok := want[item.MediaKey]; !ok || kind != item.Type {
			t.Fatalf("seller evidence %+v, want one of %v", item, want)
		}
	}
	if len(seen) != len(want) {
		t.Fatalf("seller evidence = %v, want %v", seen, want)
	}

	// The video goes to the media service like a buyer's video.
	jobs.mu.Lock()
	var videoJobs int
	for _, job := range jobs.jobs {
		if job.Kind == MediaJobDisputeVideo && job.SourceKey == video && job.OwnerID == dispute.ID {
			videoJobs++
		}
	}
	jobs.mu.Unlock()
	if videoJobs != 1 {
		t.Fatalf("media jobs for the seller's video = %d, want 1", videoJobs)
	}
}

// The buyer's page shows when the 24 hours to add evidence end.
func TestDeviceCheckShowsTheEvidenceDeadline(t *testing.T) {
	f := newReturnFixture(t)
	dispute := openWithEvidence(t, f, "dead_on_arrival", 0)
	check, err := f.disputes.DeviceCheck(f.ctx, f.order.ID, f.buyer.ID, db.RoleBuyer)
	if err != nil {
		t.Fatal(err)
	}
	if check.Dispute == nil || check.Dispute.EvidenceDeadline == nil || dispute.EvidenceDeadline == nil ||
		!check.Dispute.EvidenceDeadline.Equal(*dispute.EvidenceDeadline) {
		t.Fatalf("evidence deadline = %v, want %v", check.Dispute, dispute.EvidenceDeadline)
	}
	if left := time.Until(*check.Dispute.EvidenceDeadline); left < 23*time.Hour || left > 24*time.Hour {
		t.Fatalf("deadline in %v, want about 24 hours", left)
	}
}
