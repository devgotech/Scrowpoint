package handlers

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"strings"

	"github.com/google/uuid"

	"core-backend/internal/services"
)

// MediaJobsHandler is how the media service gets video jobs and reports
// results: POST /api/internal/media-jobs/claim, then
// POST /api/internal/media-jobs/{id}/complete or /fail. Every call carries
// MEDIA_SERVICE_TOKEN as a bearer token; without it set, the routes are off.
type MediaJobsHandler struct {
	queue *services.MediaJobQueue
	token []byte
}

func NewMediaJobsHandler(queue *services.MediaJobQueue) *MediaJobsHandler {
	return NewMediaJobsHandlerWithToken(queue, os.Getenv("MEDIA_SERVICE_TOKEN"))
}

func NewMediaJobsHandlerWithToken(queue *services.MediaJobQueue, token string) *MediaJobsHandler {
	return &MediaJobsHandler{queue: queue, token: []byte(strings.TrimSpace(token))}
}

// Configured reports whether MEDIA_SERVICE_TOKEN is set.
func (h *MediaJobsHandler) Configured() bool {
	return h != nil && len(h.token) >= 32
}

func (h *MediaJobsHandler) authorized(r *http.Request) bool {
	scheme, token, ok := strings.Cut(r.Header.Get("Authorization"), " ")
	if !ok || !strings.EqualFold(scheme, "Bearer") {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(strings.TrimSpace(token)), h.token) == 1
}

// Handle serves /api/internal/media-jobs/...
func (h *MediaJobsHandler) Handle(w http.ResponseWriter, r *http.Request) {
	if !h.Configured() {
		JSONError(w, http.StatusServiceUnavailable, "Video processing isn't set up on this server")
		return
	}
	if !h.authorized(r) {
		JSONError(w, http.StatusUnauthorized, "Unauthorized")
		return
	}
	if r.Method != http.MethodPost {
		JSONError(w, http.StatusMethodNotAllowed, "Method not allowed")
		return
	}
	parts := strings.Split(strings.Trim(r.URL.Path, "/"), "/")
	switch {
	case len(parts) == 4 && parts[3] == "claim":
		job := h.queue.Claim()
		if job == nil {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		JSONSuccess(w, http.StatusOK, job)
	case len(parts) == 5 && (parts[4] == "complete" || parts[4] == "fail"):
		id, err := uuid.Parse(parts[3])
		if err != nil {
			JSONError(w, http.StatusBadRequest, "Invalid job id")
			return
		}
		r.Body = http.MaxBytesReader(w, r.Body, 16<<10)
		if parts[4] == "complete" {
			var result services.MediaJobResult
			if err := json.NewDecoder(r.Body).Decode(&result); err != nil {
				JSONError(w, http.StatusBadRequest, "Invalid request payload")
				return
			}
			err = h.queue.Complete(id, result)
		} else {
			var in struct {
				Error     string `json:"error"`
				Permanent bool   `json:"permanent"`
			}
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
				JSONError(w, http.StatusBadRequest, "Invalid request payload")
				return
			}
			err = h.queue.Fail(id, in.Error, in.Permanent)
		}
		switch {
		case errors.Is(err, services.ErrMediaJobNotFound):
			JSONError(w, http.StatusNotFound, err.Error())
		case errors.Is(err, services.ErrMediaJobNotOwned):
			JSONError(w, http.StatusConflict, err.Error())
		case err != nil:
			JSONError(w, http.StatusBadRequest, err.Error())
		default:
			job, _ := h.queue.Get(id)
			JSONSuccess(w, http.StatusOK, job)
		}
	default:
		JSONError(w, http.StatusNotFound, "Not found")
	}
}
