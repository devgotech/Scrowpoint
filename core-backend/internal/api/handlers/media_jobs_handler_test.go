package handlers

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"

	"core-backend/internal/services"
)

func TestMediaJobsNeedTheServiceToken(t *testing.T) {
	const token = "media-service-test-token-0123456789abcdef"
	queue := services.NewMediaJobQueue()
	h := NewMediaJobsHandlerWithToken(queue, token)
	call := func(path, auth, body string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, path, strings.NewReader(body))
		if auth != "" {
			req.Header.Set("Authorization", auth)
		}
		rec := httptest.NewRecorder()
		h.Handle(rec, req)
		return rec
	}

	if rec := call("/api/internal/media-jobs/claim", "", ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("no token = %d", rec.Code)
	}
	if rec := call("/api/internal/media-jobs/claim", "Bearer wrong-token", ""); rec.Code != http.StatusUnauthorized {
		t.Fatalf("wrong token = %d", rec.Code)
	}
	if rec := call("/api/internal/media-jobs/claim", "Bearer "+token, ""); rec.Code != http.StatusNoContent {
		t.Fatalf("nothing to do = %d", rec.Code)
	}

	job := queue.Enqueue(services.MediaJobDisputeVideo, "private", "dispute_evidence/"+uuid.NewString()+"/"+uuid.NewString()+".mp4", uuid.New(), uuid.New())
	rec := call("/api/internal/media-jobs/claim", "Bearer "+token, "")
	var claimed struct{ Data services.MediaJob }
	_ = json.Unmarshal(rec.Body.Bytes(), &claimed)
	if rec.Code != http.StatusOK || claimed.Data.ID != job.ID || claimed.Data.PosterKey != job.PosterKey {
		t.Fatalf("claim = %d %s", rec.Code, rec.Body.String())
	}

	done := `{"posterKey":"` + job.PosterKey + `","playbackKey":"` + job.PlaybackKey + `","durationSec":31.5}`
	if rec := call("/api/internal/media-jobs/"+uuid.NewString()+"/complete", "Bearer "+token, done); rec.Code != http.StatusNotFound {
		t.Fatalf("unknown job = %d", rec.Code)
	}
	if rec := call("/api/internal/media-jobs/"+job.ID.String()+"/complete", "Bearer "+token, done); rec.Code != http.StatusOK {
		t.Fatalf("complete = %d %s", rec.Code, rec.Body.String())
	}
	if rec := call("/api/internal/media-jobs/"+job.ID.String()+"/fail", "Bearer "+token, `{"error":"late"}`); rec.Code != http.StatusConflict {
		t.Fatalf("fail after done = %d", rec.Code)
	}

	// Without a token configured, the routes are off.
	off := NewMediaJobsHandlerWithToken(queue, "")
	rec = httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/internal/media-jobs/claim", nil)
	req.Header.Set("Authorization", "Bearer ")
	off.Handle(rec, req)
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("unconfigured = %d", rec.Code)
	}
}
