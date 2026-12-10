package services

import (
	"context"
	"errors"
	"log"
	"net/http"
	"sync"
	"time"

	"core-backend/internal/db"
)

// SaveMonitor watches the saves of application state: when the last one
// succeeded, since when they have been failing, and whether another server
// has taken over saving (after which this one must stop changing anything).
type SaveMonitor struct {
	mu           sync.Mutex
	lastOK       time.Time
	failingSince time.Time
	replaced     bool
	onReplaced   []func()
	now          func() time.Time
}

// SaveStatus is what /health reports about saving.
type SaveStatus struct {
	// LastSavedAt is when memory and the database last matched after a save.
	LastSavedAt *time.Time `json:"lastSavedAt,omitempty"`
	// Failing is true while saves are failing; FailingSince says from when.
	Failing      bool       `json:"failing"`
	FailingSince *time.Time `json:"failingSince,omitempty"`
	// Replaced is true once a newer server has taken over saving: this one
	// refuses changes, /health answers 503 and it shuts itself down after a
	// short grace period.
	Replaced bool `json:"replaced"`
}

func NewSaveMonitor() *SaveMonitor {
	return &SaveMonitor{now: time.Now}
}

// OnReplaced registers fn to run (once, in its own goroutine) when another
// server takes over saving.
func (m *SaveMonitor) OnReplaced(fn func()) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.onReplaced = append(m.onReplaced, fn)
}

// Wrap returns persist with its outcome recorded.
func (m *SaveMonitor) Wrap(persist func(context.Context) error) func(context.Context) error {
	return func(ctx context.Context) error {
		if m.Replaced() {
			return db.ErrWriterReplaced
		}
		err := persist(ctx)
		m.record(err)
		return err
	}
}

func (m *SaveMonitor) record(err error) {
	m.mu.Lock()
	now := m.now().UTC()
	var run []func()
	switch {
	case err == nil:
		m.lastOK = now
		m.failingSince = time.Time{}
	case errors.Is(err, db.ErrWriterReplaced):
		if !m.replaced {
			m.replaced = true
			run = m.onReplaced
			log.Printf("[PERSIST] Another server has taken over saving; this one stops saving, sending money and accepting changes.")
		}
	default:
		if m.failingSince.IsZero() {
			m.failingSince = now
		}
	}
	m.mu.Unlock()
	for _, fn := range run {
		go fn()
	}
}

// Replaced reports whether another server has taken over saving.
func (m *SaveMonitor) Replaced() bool {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.replaced
}

func (m *SaveMonitor) Status() SaveStatus {
	m.mu.Lock()
	defer m.mu.Unlock()
	status := SaveStatus{Failing: !m.failingSince.IsZero(), Replaced: m.replaced}
	if !m.lastOK.IsZero() {
		lastOK := m.lastOK
		status.LastSavedAt = &lastOK
	}
	if status.Failing {
		since := m.failingSince
		status.FailingSince = &since
	}
	return status
}

// Guard turns requests away once another server has taken over saving.
// Health checks are let through so they can report "replaced" (503): the
// host then moves traffic to the new server, and this one exits shortly
// after. Clients retry and reach the new server.
func (m *SaveMonitor) Guard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if m.Replaced() && !IsHealthPath(r.URL.Path) {
			writeUpdating(w)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// IsHealthPath is true for the health probes, which change nothing.
func IsHealthPath(path string) bool {
	return path == "/health" || path == "/api/health" || path == "/"
}

func writeUpdating(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Retry-After", "5")
	w.WriteHeader(http.StatusServiceUnavailable)
	_, _ = w.Write([]byte(`{"error":"the server is being updated, please try again in a few seconds"}`))
}
