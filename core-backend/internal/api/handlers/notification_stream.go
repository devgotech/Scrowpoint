package handlers

import (
	"errors"
	"io"
	"log"
	"net/http"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/services"
)

// NotificationStreamKeepAlive is how often an idle bell stream sends a
// comment line, so proxies don't close it as dead. A variable so tests can
// shorten it.
var NotificationStreamKeepAlive = 25 * time.Second

const (
	streamPreamble       = "retry: 5000\n\nevent: ready\ndata: {}\n\n"
	streamNotification   = "event: notification\ndata: {}\n\n"
	streamKeepAliveFrame = ": keep-alive\n\n"
)

// Stream is GET /api/notifications/stream: a Server-Sent Events stream that
// says "event: notification" whenever the user's notifications change (new
// one, one read, all read). It carries no content; the browser fetches
// GET /api/notifications again. The stream ends when the browser leaves or
// the server shuts down; the browser's EventSource reconnects by itself.
//
// The http.Server has no WriteTimeout, which is what lets this stay open.
// Keep it that way (or exempt this path) if one is ever added.
func (h *NotificationHandler) Stream(w http.ResponseWriter, r *http.Request, userID uuid.UUID) {
	hub := h.notificationService.Hub()
	pings, unsubscribe, err := hub.Subscribe(userID)
	switch {
	case errors.Is(err, services.ErrTooManyNotificationStreams):
		JSONError(w, http.StatusTooManyRequests, "Too many open notification streams. Close another tab and try again.")
		return
	case err != nil:
		w.Header().Set("Retry-After", "5")
		JSONError(w, http.StatusServiceUnavailable, "The server is restarting, please try again in a few seconds")
		return
	}
	defer unsubscribe()

	header := w.Header()
	header.Set("Content-Type", "text/event-stream")
	header.Set("Cache-Control", "no-cache")
	header.Set("X-Accel-Buffering", "no")
	header.Del("Content-Length")
	w.WriteHeader(http.StatusOK)

	// Flushes through any wrapper that has Unwrap; a writer that can't flush
	// would hold every event back, so end the stream instead.
	flusher := http.NewResponseController(w)
	send := func(frame string) bool {
		if _, err := io.WriteString(w, frame); err != nil {
			return false
		}
		if err := flusher.Flush(); err != nil {
			if errors.Is(err, http.ErrNotSupported) {
				log.Printf("[NOTIFY-STREAM] response writer can't flush; ending the stream")
			}
			return false
		}
		return true
	}
	if !send(streamPreamble) {
		return
	}

	keepAlive := time.NewTicker(NotificationStreamKeepAlive)
	defer keepAlive.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-hub.Done():
			return
		case <-pings:
			if !send(streamNotification) {
				return
			}
		case <-keepAlive.C:
			if !send(streamKeepAliveFrame) {
				return
			}
		}
	}
}
