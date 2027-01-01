package services

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

func TestListingVideoGetsPosterAndSmallerCopy(t *testing.T) {
	ctx := context.Background()
	auth := NewAuthService()
	seller, err := auth.SignUp(ctx, SignUpInput{Email: "jobs-seller@example.com", Password: "test-pass-123", Name: "Seller"})
	if err != nil {
		t.Fatal(err)
	}
	listings := NewListingService(auth)
	listings.MediaBaseURL = testMediaBaseURL
	queue := NewMediaJobQueue()
	listings.MediaJobs = queue
	queue.OnComplete(MediaJobListingVideo, listings.ApplyVideoResult)

	first := testVideoURL(seller.ID, ".webm")
	video, err := listings.AddDraftMedia(ctx, seller.ID, MediaUploadInput{MediaURL: first, MediaType: "video", DurationSec: 45})
	if err != nil {
		t.Fatal(err)
	}
	job := queue.Claim()
	if job == nil || job.Kind != MediaJobListingVideo || job.Bucket != "public" || job.ItemID != video.ID {
		t.Fatalf("job = %+v", job)
	}
	source := strings.TrimPrefix(first, testMediaBaseURL+"/")
	base := strings.TrimSuffix(source, ".webm")
	if job.SourceKey != source || job.PosterKey != base+"-poster.jpg" || job.PlaybackKey != base+"-720.mp4" {
		t.Fatalf("keys = %s %s %s", job.SourceKey, job.PosterKey, job.PlaybackKey)
	}
	if queue.Claim() != nil {
		t.Fatal("a claimed job was handed out twice")
	}

	// The worker must write where it was told to.
	if err := queue.Complete(job.ID, MediaJobResult{PosterKey: "elsewhere.jpg", PlaybackKey: job.PlaybackKey}); err != ErrMediaJobKeys {
		t.Fatalf("wrong keys: %v", err)
	}
	if err := queue.Complete(job.ID, MediaJobResult{PosterKey: job.PosterKey, PlaybackKey: job.PlaybackKey, DurationSec: 47.6}); err != nil {
		t.Fatal(err)
	}
	draft, _ := listings.GetOrCreateDraft(ctx, seller.ID)
	var got *db.ListingMedia
	for _, m := range listings.MediaByListing[draft.ID] {
		if m.MediaType == "video" {
			got = m
		}
	}
	if got == nil || got.PosterURL != testMediaBaseURL+"/"+job.PosterKey || got.PlaybackURL != testMediaBaseURL+"/"+job.PlaybackKey || got.DurationSec != 48 {
		t.Fatalf("video after processing = %+v", got)
	}

	// Re-recording queues the new video; a result for the old one is ignored.
	if _, err := listings.AddDraftMedia(ctx, seller.ID, MediaUploadInput{MediaURL: testVideoURL(seller.ID, ".webm"), MediaType: "video", DurationSec: 40}); err != nil {
		t.Fatal(err)
	}
	next := queue.Claim()
	if next == nil || next.ItemID == video.ID {
		t.Fatalf("next job = %+v", next)
	}
	if err := listings.ApplyVideoResult(*job, MediaJobResult{PosterKey: job.PosterKey, PlaybackKey: job.PlaybackKey}); err == nil {
		t.Fatal("an old video's result was applied to the new one")
	}
}

func TestMediaJobsRetryThenGiveUp(t *testing.T) {
	queue := NewMediaJobQueue()
	now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	queue.now = func() time.Time { return now }
	job := queue.Enqueue(MediaJobDisputeVideo, "private", "dispute_evidence/"+uuid.NewString()+"/"+uuid.NewString()+".mov", uuid.New(), uuid.New())

	// A failure is retried.
	claimed := queue.Claim()
	if err := queue.Fail(claimed.ID, "ffmpeg crashed", false); err != nil {
		t.Fatal(err)
	}
	if got, _ := queue.Get(job.ID); got.Status != MediaJobPending || got.Error != "ffmpeg crashed" {
		t.Fatalf("after one failure = %+v", got)
	}

	// A claim that times out (the service restarted) is handed out again.
	queue.Claim()
	now = now.Add(MediaJobClaimTimeout + time.Minute)
	again := queue.Claim()
	if again == nil || again.Attempts != 3 {
		t.Fatalf("reclaimed = %+v", again)
	}
	// The third failure is final.
	_ = queue.Fail(again.ID, "still broken", false)
	if got, _ := queue.Get(job.ID); got.Status != MediaJobFailed {
		t.Fatalf("after three attempts = %+v", got)
	}
	if queue.Claim() != nil {
		t.Fatal("a failed job was handed out")
	}
	if err := queue.Complete(job.ID, MediaJobResult{PosterKey: job.PosterKey, PlaybackKey: job.PlaybackKey}); err != ErrMediaJobNotOwned {
		t.Fatalf("completing a failed job: %v", err)
	}

	// A file that isn't a video fails at once.
	other := queue.Enqueue(MediaJobDisputeVideo, "private", "dispute_evidence/x/y.mp4", uuid.New(), uuid.New())
	queue.Claim()
	_ = queue.Fail(other.ID, "not a video", true)
	if got, _ := queue.Get(other.ID); got.Status != MediaJobFailed {
		t.Fatalf("permanent failure = %+v", got)
	}

	// Saved and restored; old finished jobs are dropped.
	raw, _ := json.Marshal(queue.exportState())
	var state mediaJobState
	_ = json.Unmarshal(raw, &state)
	restored := NewMediaJobQueue()
	restored.restoreState(state)
	if c := restored.Counts(); c[MediaJobFailed] != 2 {
		t.Fatalf("restored counts = %v", c)
	}
	now = now.Add(8 * 24 * time.Hour)
	queue.Enqueue(MediaJobDisputeVideo, "private", "dispute_evidence/a/b.mp4", uuid.New(), uuid.New())
	if c := queue.Counts(); c[MediaJobFailed] != 0 || c[MediaJobPending] != 1 {
		t.Fatalf("after a week = %v", c)
	}
}

func TestProcessedEvidenceKeys(t *testing.T) {
	d, v := uuid.NewString(), uuid.NewString()
	for _, ok := range []string{"dispute_evidence/" + d + "/" + v + "-poster.jpg", "dispute_evidence/" + d + "/" + v + "-720.mp4"} {
		if !IsProcessedEvidenceKey(ok) {
			t.Errorf("%s refused", ok)
		}
	}
	for _, bad := range []string{"dispute_evidence/" + d + "/" + v + ".mp4", "kyc/" + d + "/" + v + "-poster.jpg", "dispute_evidence/" + d + "/../" + v + "-poster.jpg"} {
		if IsProcessedEvidenceKey(bad) {
			t.Errorf("%s accepted", bad)
		}
	}
}

func TestDisputeVideoGetsPosterAndSmallerCopy(t *testing.T) {
	service, order, buyerID := newDisputeServiceFixture(db.EscrowStateInTransit)
	queue := NewMediaJobQueue()
	service.MediaJobs = queue
	queue.OnComplete(MediaJobDisputeVideo, service.ApplyVideoResult)
	dispute := &db.Dispute{ID: uuid.New(), OrderID: order.ID, Status: db.DisputeStatusEvidenceCollection}
	service.DisputesByID[dispute.ID] = dispute

	key := "dispute_evidence/" + buyerID.String() + "/" + uuid.NewString() + ".mov"
	evidence, err := service.SubmitEvidence(context.Background(), dispute.ID, buyerID, SubmitEvidenceInput{
		EvidenceType: db.EvidenceTypeVideo, MediaURL: key, Description: "Screen flickers",
	})
	if err != nil {
		t.Fatal(err)
	}
	// Photos and tracking numbers aren't videos.
	_, _ = service.SubmitEvidence(context.Background(), dispute.ID, buyerID, SubmitEvidenceInput{
		EvidenceType: db.EvidenceTypePhoto, MediaURL: "shipping_proof/a/b.jpg",
	})
	job := queue.Claim()
	if job == nil || job.Bucket != "private" || job.SourceKey != key || job.ItemID != evidence.ID || !IsProcessedEvidenceKey(job.PosterKey) || !IsProcessedEvidenceKey(job.PlaybackKey) {
		t.Fatalf("job = %+v", job)
	}
	if queue.Claim() != nil {
		t.Fatal("a photo got a video job")
	}
	if err := queue.Complete(job.ID, MediaJobResult{PosterKey: job.PosterKey, PlaybackKey: job.PlaybackKey, DurationSec: 12.2}); err != nil {
		t.Fatal(err)
	}
	got := service.EvidenceByDsp[dispute.ID][0]
	if got.PosterKey != job.PosterKey || got.PlaybackKey != job.PlaybackKey || got.DurationSec != 12 || got.MediaURL != key {
		t.Fatalf("evidence after processing = %+v", got)
	}
}
