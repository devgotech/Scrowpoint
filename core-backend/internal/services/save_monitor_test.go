package services

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"core-backend/internal/db"
)

func TestSaveMonitorReportsFailingSaves(t *testing.T) {
	m := NewSaveMonitor()
	now := time.Date(2026, 12, 8, 10, 0, 0, 0, time.UTC)
	m.now = func() time.Time { return now }
	var result error
	persist := m.Wrap(func(context.Context) error { return result })

	if s := m.Status(); s.LastSavedAt != nil || s.Failing {
		t.Fatalf("before any save: %+v", s)
	}
	_ = persist(context.Background())
	failedAt := now.Add(time.Minute)
	now = failedAt
	result = errors.New("database down")
	_ = persist(context.Background())
	now = now.Add(time.Minute)
	_ = persist(context.Background())
	s := m.Status()
	if !s.Failing || !s.FailingSince.Equal(failedAt) || !s.LastSavedAt.Equal(failedAt.Add(-time.Minute)) {
		t.Fatalf("while failing: %+v", s)
	}
	result = nil
	_ = persist(context.Background())
	if s := m.Status(); s.Failing || s.FailingSince != nil || !s.LastSavedAt.Equal(now) {
		t.Fatalf("after recovering: %+v", s)
	}
}

func TestReplacedServerStopsAndTurnsRequestsAway(t *testing.T) {
	m := NewSaveMonitor()
	stopped := make(chan struct{})
	m.OnReplaced(func() { close(stopped) })
	saves := 0
	persist := m.Wrap(func(context.Context) error {
		saves++
		return db.ErrWriterReplaced
	})
	handled := 0
	app := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		handled++
		w.WriteHeader(http.StatusCreated)
	})
	server := m.Guard(PersistingHandler(app, persist))

	// The change that found the server replaced: not saved, so not reported done.
	rec := httptest.NewRecorder()
	server.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/orders", nil))
	if rec.Code != http.StatusServiceUnavailable || rec.Header().Get("Retry-After") == "" {
		t.Fatalf("status = %d, want 503 with Retry-After", rec.Code)
	}
	select {
	case <-stopped:
	case <-time.After(time.Second):
		t.Fatal("background jobs weren't stopped")
	}
	// Later requests aren't handled at all, and nothing more is saved.
	rec = httptest.NewRecorder()
	server.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/orders", nil))
	if rec.Code != http.StatusServiceUnavailable || handled != 1 || saves != 1 {
		t.Fatalf("status = %d, handled %d, saved %d", rec.Code, handled, saves)
	}
	if err := persist(context.Background()); !errors.Is(err, db.ErrWriterReplaced) || saves != 1 {
		t.Fatalf("persist after takeover = %v (saves %d)", err, saves)
	}
	// Health still answers 200.
	rec = httptest.NewRecorder()
	server.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/health", nil))
	if rec.Code != http.StatusCreated || !m.Status().Replaced {
		t.Fatalf("health = %d, status %+v", rec.Code, m.Status())
	}
}

func TestHealthAnswersWhileSavesFail(t *testing.T) {
	saves := 0
	persist := func(context.Context) error { saves++; return errors.New("database down") }
	app := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusOK) })
	server := PersistingHandler(app, persist)
	rec := httptest.NewRecorder()
	server.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/health", nil))
	if rec.Code != http.StatusOK || saves != 0 {
		t.Fatalf("health = %d after %d saves", rec.Code, saves)
	}
	rec = httptest.NewRecorder()
	server.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/listings", nil))
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("other request = %d, want 500 while saves fail", rec.Code)
	}
}
