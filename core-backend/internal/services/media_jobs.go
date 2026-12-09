package services

import (
	"errors"
	"path"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
)

// Videos are processed after upload by the media service (media-service/,
// with ffmpeg), never in the upload itself: it makes a poster image and a
// smaller 720p MP4 without metadata, and measures the real length. Until a
// job is done, and if it fails, pages use the original video.
//
// The media service asks for work (Claim) and reports back (Complete or
// Fail) through /api/internal/media-jobs, so the API never needs to reach it.

const (
	MediaJobListingVideo = "listing_video"
	MediaJobDisputeVideo = "dispute_video"

	MediaJobPending    = "pending"
	MediaJobProcessing = "processing"
	MediaJobDone       = "done"
	MediaJobFailed     = "failed"

	// MediaJobMaxAttempts is how often a video is tried before giving up.
	MediaJobMaxAttempts = 3
	// MediaJobClaimTimeout is how long the media service has for a job
	// before it is handed out again (it may have restarted mid-job).
	MediaJobClaimTimeout = 15 * time.Minute
	// mediaJobKeep is how long finished and failed jobs stay listed.
	mediaJobKeep = 7 * 24 * time.Hour
)

// MediaJob is one video to process.
type MediaJob struct {
	ID   uuid.UUID `json:"id"`
	Kind string    `json:"kind"`
	// Bucket is "public" (listing videos) or "private" (dispute evidence);
	// the media service has the bucket names.
	Bucket    string `json:"bucket"`
	SourceKey string `json:"sourceKey"`
	// PosterKey and PlaybackKey are where the media service must write the
	// poster image and the smaller copy, in the same bucket.
	PosterKey   string `json:"posterKey"`
	PlaybackKey string `json:"playbackKey"`
	// OwnerID is the listing or dispute; ItemID the listing media or
	// evidence record the results belong to.
	OwnerID   uuid.UUID  `json:"ownerId"`
	ItemID    uuid.UUID  `json:"itemId"`
	Status    string     `json:"status"`
	Attempts  int        `json:"attempts"`
	Error     string     `json:"error,omitempty"`
	ClaimedAt *time.Time `json:"claimedAt,omitempty"`
	CreatedAt time.Time  `json:"createdAt"`
	UpdatedAt time.Time  `json:"updatedAt"`
}

// MediaJobResult is what the media service reports for a finished job.
type MediaJobResult struct {
	PosterKey   string  `json:"posterKey"`
	PlaybackKey string  `json:"playbackKey"`
	DurationSec float64 `json:"durationSec"`
	Width       int     `json:"width"`
	Height      int     `json:"height"`
	SizeBytes   int64   `json:"sizeBytes"`
}

var (
	ErrMediaJobNotFound = errors.New("media job not found")
	ErrMediaJobNotOwned = errors.New("this job isn't being processed; claim it first")
	ErrMediaJobKeys     = errors.New("the result must use the job's posterKey and playbackKey")
)

// MediaJobQueue holds the video jobs. It is saved with the rest of the
// service state.
type MediaJobQueue struct {
	mu   sync.Mutex
	jobs map[uuid.UUID]*MediaJob
	now  func() time.Time
	// apply records a finished job's results on its listing or dispute.
	apply map[string]func(job MediaJob, result MediaJobResult) error
}

func NewMediaJobQueue() *MediaJobQueue {
	return &MediaJobQueue{
		jobs:  map[uuid.UUID]*MediaJob{},
		now:   time.Now,
		apply: map[string]func(MediaJob, MediaJobResult) error{},
	}
}

// OnComplete sets what happens when a job of this kind finishes.
func (q *MediaJobQueue) OnComplete(kind string, apply func(job MediaJob, result MediaJobResult) error) {
	q.mu.Lock()
	defer q.mu.Unlock()
	q.apply[kind] = apply
}

// processedKeys are the poster and smaller copy's keys for a source video:
// next to it, named after it.
func processedKeys(sourceKey string) (poster, playback string) {
	base := strings.TrimSuffix(sourceKey, path.Ext(sourceKey))
	return base + "-poster.jpg", base + "-720.mp4"
}

// processedEvidenceKey matches the poster and smaller copy of a dispute
// video: dispute_evidence/<folder id>/<video id>-poster.jpg or -720.mp4.
var processedEvidenceKey = regexp.MustCompile(`^dispute_evidence/[0-9a-f-]{36}/[0-9a-f-]{36}-(poster\.jpg|720\.mp4)$`)

// IsProcessedEvidenceKey reports whether key is a dispute video's poster or
// smaller copy, which staff may open like the video itself.
func IsProcessedEvidenceKey(key string) bool {
	return processedEvidenceKey.MatchString(key)
}

// Enqueue adds a job for a video, replacing any unfinished job for the same
// item (a seller re-recording, say). A nil queue does nothing.
func (q *MediaJobQueue) Enqueue(kind, bucket, sourceKey string, ownerID, itemID uuid.UUID) *MediaJob {
	if q == nil || sourceKey == "" {
		return nil
	}
	q.mu.Lock()
	defer q.mu.Unlock()
	now := q.now()
	for id, job := range q.jobs {
		if job.ItemID == itemID && job.Status != MediaJobDone {
			delete(q.jobs, id)
		}
	}
	poster, playback := processedKeys(sourceKey)
	job := &MediaJob{
		ID:          uuid.New(),
		Kind:        kind,
		Bucket:      bucket,
		SourceKey:   sourceKey,
		PosterKey:   poster,
		PlaybackKey: playback,
		OwnerID:     ownerID,
		ItemID:      itemID,
		Status:      MediaJobPending,
		CreatedAt:   now,
		UpdatedAt:   now,
	}
	q.jobs[job.ID] = job
	q.pruneLocked(now)
	copy := *job
	return &copy
}

// Claim hands out the oldest job waiting, or one whose claim timed out.
// It returns nil when there is nothing to do.
func (q *MediaJobQueue) Claim() *MediaJob {
	q.mu.Lock()
	defer q.mu.Unlock()
	now := q.now()
	var ready []*MediaJob
	for _, job := range q.jobs {
		switch {
		case job.Status == MediaJobPending:
			ready = append(ready, job)
		case job.Status == MediaJobProcessing && job.ClaimedAt != nil && now.Sub(*job.ClaimedAt) > MediaJobClaimTimeout:
			if job.Attempts >= MediaJobMaxAttempts {
				job.Status = MediaJobFailed
				job.Error = "timed out"
				job.UpdatedAt = now
				continue
			}
			ready = append(ready, job)
		}
	}
	if len(ready) == 0 {
		return nil
	}
	sort.Slice(ready, func(i, j int) bool { return ready[i].CreatedAt.Before(ready[j].CreatedAt) })
	job := ready[0]
	job.Status = MediaJobProcessing
	job.Attempts++
	job.ClaimedAt = &now
	job.Error = ""
	job.UpdatedAt = now
	copy := *job
	return &copy
}

// Complete records a finished job and applies its results.
func (q *MediaJobQueue) Complete(id uuid.UUID, result MediaJobResult) error {
	q.mu.Lock()
	job, ok := q.jobs[id]
	if !ok {
		q.mu.Unlock()
		return ErrMediaJobNotFound
	}
	if job.Status != MediaJobProcessing {
		q.mu.Unlock()
		return ErrMediaJobNotOwned
	}
	if result.PosterKey != job.PosterKey || result.PlaybackKey != job.PlaybackKey {
		q.mu.Unlock()
		return ErrMediaJobKeys
	}
	apply := q.apply[job.Kind]
	snapshot := *job
	q.mu.Unlock()

	// Applied outside the queue's lock: it takes the listing or dispute lock.
	var applyErr error
	if apply != nil {
		applyErr = apply(snapshot, result)
	}

	q.mu.Lock()
	defer q.mu.Unlock()
	job, ok = q.jobs[id]
	if !ok {
		return nil // replaced by a newer video meanwhile
	}
	job.UpdatedAt = q.now()
	if applyErr != nil {
		job.Status = MediaJobFailed
		job.Error = applyErr.Error()
		return nil
	}
	job.Status = MediaJobDone
	return nil
}

// Fail records that the media service couldn't process a job. It is tried
// again unless it has had its attempts, or permanent is set (the file isn't
// a video, say).
func (q *MediaJobQueue) Fail(id uuid.UUID, reason string, permanent bool) error {
	q.mu.Lock()
	defer q.mu.Unlock()
	job, ok := q.jobs[id]
	if !ok {
		return ErrMediaJobNotFound
	}
	if job.Status != MediaJobProcessing {
		return ErrMediaJobNotOwned
	}
	if len(reason) > 500 {
		reason = reason[:500]
	}
	job.Error = reason
	job.ClaimedAt = nil
	job.UpdatedAt = q.now()
	if permanent || job.Attempts >= MediaJobMaxAttempts {
		job.Status = MediaJobFailed
	} else {
		job.Status = MediaJobPending
	}
	return nil
}

// Counts reports how many jobs are in each status.
func (q *MediaJobQueue) Counts() map[string]int {
	q.mu.Lock()
	defer q.mu.Unlock()
	counts := map[string]int{}
	for _, job := range q.jobs {
		counts[job.Status]++
	}
	return counts
}

// Get returns a copy of a job.
func (q *MediaJobQueue) Get(id uuid.UUID) (MediaJob, bool) {
	q.mu.Lock()
	defer q.mu.Unlock()
	job, ok := q.jobs[id]
	if !ok {
		return MediaJob{}, false
	}
	return *job, true
}

// pruneLocked drops finished and failed jobs older than a week.
func (q *MediaJobQueue) pruneLocked(now time.Time) {
	for id, job := range q.jobs {
		if (job.Status == MediaJobDone || job.Status == MediaJobFailed) && now.Sub(job.UpdatedAt) > mediaJobKeep {
			delete(q.jobs, id)
		}
	}
}

type mediaJobState struct {
	Jobs map[uuid.UUID]*MediaJob `json:"jobs"`
}

func (q *MediaJobQueue) exportState() mediaJobState {
	q.mu.Lock()
	defer q.mu.Unlock()
	jobs := make(map[uuid.UUID]*MediaJob, len(q.jobs))
	for id, job := range q.jobs {
		copy := *job
		jobs[id] = &copy
	}
	return mediaJobState{Jobs: jobs}
}

func (q *MediaJobQueue) restoreState(state mediaJobState) {
	q.mu.Lock()
	defer q.mu.Unlock()
	q.jobs = map[uuid.UUID]*MediaJob{}
	for id, job := range state.Jobs {
		if job != nil {
			q.jobs[id] = job
		}
	}
}
