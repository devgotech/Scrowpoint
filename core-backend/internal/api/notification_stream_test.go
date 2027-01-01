package api

import (
	"bufio"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/api/handlers"
	"core-backend/internal/api/middleware"
	"core-backend/internal/db"
	"core-backend/internal/services"
)

type bellFixture struct {
	server   *httptest.Server
	notes    *services.NotificationService
	userID   uuid.UUID
	token    string
	saves    atomic.Int32
	finished chan struct{} // one value each time a stream request returns
}

// newBellFixture serves the real router behind services.PersistingHandler,
// as cmd/api does, on a real HTTP server.
func newBellFixture(t *testing.T) *bellFixture {
	t.Helper()
	t.Setenv("ENV", "test")
	t.Setenv("CORS_ALLOWED_ORIGIN", "")
	t.Setenv("ALLOWED_ORIGINS", "")

	auth := services.NewAuthService()
	user, err := auth.SignUp(context.Background(), services.SignUpInput{
		Email: "bell-stream@example.com", Password: "test-pass-123", Name: "Bell Stream",
	})
	if err != nil {
		t.Fatalf("SignUp: %v", err)
	}
	tokens := middleware.NewAuthMiddleware("bell-stream-test-secret")
	token, err := tokens.GenerateToken(user, uuid.New(), time.Hour)
	if err != nil {
		t.Fatalf("GenerateToken: %v", err)
	}
	notes := services.NewNotificationService()
	router := NewRouter(
		handlers.NewAuthHandler(auth, tokens),
		nil, nil, nil, nil, nil, nil, nil, nil,
		handlers.NewNotificationHandler(notes),
		tokens,
		nil,
	)

	f := &bellFixture{notes: notes, userID: user.ID, token: token, finished: make(chan struct{}, 16)}
	persisting := services.PersistingHandler(router, func(context.Context) error {
		f.saves.Add(1)
		return nil
	})
	f.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		persisting.ServeHTTP(w, r)
		if services.IsNotificationStream(r) {
			f.finished <- struct{}{}
		}
	}))
	f.server.Config.RegisterOnShutdown(notes.Hub().Shutdown)
	t.Cleanup(f.server.Close)
	return f
}

type bellStream struct {
	resp   *http.Response
	frames chan string
	cancel context.CancelFunc
}

func (f *bellFixture) open(t *testing.T, token string) *bellStream {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, f.server.URL+"/api/notifications/stream", nil)
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := f.server.Client().Do(req)
	if err != nil {
		cancel()
		t.Fatalf("GET stream: %v", err)
	}
	s := &bellStream{resp: resp, frames: make(chan string, 32), cancel: cancel}
	t.Cleanup(func() {
		cancel()
		_ = resp.Body.Close()
	})
	if resp.StatusCode == http.StatusOK {
		go func() {
			defer close(s.frames)
			reader := bufio.NewReader(resp.Body)
			var frame strings.Builder
			for {
				line, err := reader.ReadString('\n')
				if err != nil {
					return
				}
				if line == "\n" {
					s.frames <- frame.String()
					frame.Reset()
					continue
				}
				frame.WriteString(line)
			}
		}()
	}
	return s
}

func (s *bellStream) expect(t *testing.T, want string) {
	t.Helper()
	select {
	case got, ok := <-s.frames:
		if !ok {
			t.Fatalf("stream ended, want frame %q", want)
		}
		if got != want {
			t.Fatalf("frame = %q, want %q", got, want)
		}
	case <-time.After(3 * time.Second):
		t.Fatalf("no frame within 3s, want %q", want)
	}
}

func (s *bellStream) expectEnd(t *testing.T) {
	t.Helper()
	deadline := time.After(3 * time.Second)
	for {
		select {
		case _, ok := <-s.frames:
			if !ok {
				return
			}
		case <-deadline:
			t.Fatal("stream did not end")
		}
	}
}

func (f *bellFixture) expectHandlerReturned(t *testing.T) {
	t.Helper()
	select {
	case <-f.finished:
	case <-time.After(3 * time.Second):
		t.Fatal("stream handler did not return")
	}
}

const (
	readyFrames        = "retry: 5000\n"
	readyEventFrame    = "event: ready\ndata: {}\n"
	notificationFrame  = "event: notification\ndata: {}\n"
	keepAliveFrameText = ": keep-alive\n"
)

func expectReady(t *testing.T, s *bellStream) {
	t.Helper()
	s.expect(t, readyFrames)
	s.expect(t, readyEventFrame)
}

func TestNotificationStreamRefusesSignedOut(t *testing.T) {
	f := newBellFixture(t)
	s := f.open(t, "")
	if s.resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("status = %d, want 401", s.resp.StatusCode)
	}
	if ct := s.resp.Header.Get("Content-Type"); ct != "application/json" {
		t.Fatalf("Content-Type = %q, want application/json", ct)
	}
	var body struct {
		Error *string `json:"error"`
	}
	if err := json.NewDecoder(s.resp.Body).Decode(&body); err != nil || body.Error == nil {
		t.Fatalf("want a JSON error, got err=%v body=%+v", err, body)
	}
}

func TestNotificationStreamSendsReadyThenAnEventPerChange(t *testing.T) {
	f := newBellFixture(t)
	s := f.open(t, f.token)
	if s.resp.StatusCode != http.StatusOK {
		t.Fatalf("status = %d, want 200", s.resp.StatusCode)
	}
	for header, want := range map[string]string{
		"Content-Type":      "text/event-stream",
		"Cache-Control":     "no-cache",
		"X-Accel-Buffering": "no",
	} {
		if got := s.resp.Header.Get(header); got != want {
			t.Errorf("%s = %q, want %q", header, got, want)
		}
	}
	expectReady(t, s)

	ctx := context.Background()
	note, err := f.notes.SendNotification(ctx, f.userID, db.NotificationChannelInApp, "ORDER_CREATED", "New order", "Someone bought your phone", nil)
	if err != nil {
		t.Fatalf("SendNotification: %v", err)
	}
	s.expect(t, notificationFrame)

	// Someone else's notification says nothing on this stream.
	if _, err := f.notes.SendNotification(ctx, uuid.New(), db.NotificationChannelInApp, "ORDER_CREATED", "Other", "Other", nil); err != nil {
		t.Fatalf("SendNotification other: %v", err)
	}
	if err := f.notes.MarkAsRead(ctx, f.userID, note.ID); err != nil {
		t.Fatalf("MarkAsRead: %v", err)
	}
	s.expect(t, notificationFrame)

	// Mark all read through the API, as another tab would.
	req, _ := http.NewRequest(http.MethodPut, f.server.URL+"/api/notifications/mark-all-read", nil)
	req.Header.Set("Authorization", "Bearer "+f.token)
	resp, err := f.server.Client().Do(req)
	if err != nil {
		t.Fatalf("mark-all-read: %v", err)
	}
	_ = resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("mark-all-read status = %d", resp.StatusCode)
	}
	s.expect(t, notificationFrame)
}

func TestNotificationStreamSendsKeepAlive(t *testing.T) {
	previous := handlers.NotificationStreamKeepAlive
	handlers.NotificationStreamKeepAlive = 30 * time.Millisecond
	t.Cleanup(func() { handlers.NotificationStreamKeepAlive = previous })

	f := newBellFixture(t)
	s := f.open(t, f.token)
	expectReady(t, s)
	s.expect(t, keepAliveFrameText)
}

func TestNotificationStreamEndsWhenTheBrowserLeaves(t *testing.T) {
	f := newBellFixture(t)
	s := f.open(t, f.token)
	expectReady(t, s)
	if n := f.notes.Hub().Streams(f.userID); n != 1 {
		t.Fatalf("Streams = %d, want 1", n)
	}
	s.cancel()
	f.expectHandlerReturned(t)
	if n := f.notes.Hub().Streams(f.userID); n != 0 {
		t.Fatalf("Streams after leaving = %d, want 0", n)
	}
}

func TestNotificationStreamEndsOnShutdownSignal(t *testing.T) {
	f := newBellFixture(t)
	s := f.open(t, f.token)
	expectReady(t, s)
	f.notes.Hub().Shutdown()
	f.expectHandlerReturned(t)
	s.expectEnd(t)
}

// With srv.RegisterOnShutdown(hub.Shutdown), as in cmd/api, Shutdown doesn't
// wait its timeout for open streams.
func TestServerShutdownDoesNotWaitForStreams(t *testing.T) {
	f := newBellFixture(t)
	s := f.open(t, f.token)
	expectReady(t, s)

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	started := time.Now()
	if err := f.server.Config.Shutdown(ctx); err != nil {
		t.Fatalf("Shutdown: %v", err)
	}
	if took := time.Since(started); took > 2*time.Second {
		t.Fatalf("Shutdown took %s with a stream open", took)
	}
	f.expectHandlerReturned(t)
}

func TestNotificationStreamCapsOpenStreamsPerUser(t *testing.T) {
	f := newBellFixture(t)
	var open []*bellStream
	for i := 0; i < services.MaxNotificationStreamsPerUser; i++ {
		s := f.open(t, f.token)
		if s.resp.StatusCode != http.StatusOK {
			t.Fatalf("stream %d status = %d", i+1, s.resp.StatusCode)
		}
		expectReady(t, s)
		open = append(open, s)
	}
	extra := f.open(t, f.token)
	if extra.resp.StatusCode != http.StatusTooManyRequests {
		t.Fatalf("stream %d status = %d, want 429", services.MaxNotificationStreamsPerUser+1, extra.resp.StatusCode)
	}
	if ct := extra.resp.Header.Get("Content-Type"); ct != "application/json" {
		t.Fatalf("429 Content-Type = %q, want application/json", ct)
	}

	// Closing a tab frees a place.
	// Wait for that stream's handler to unsubscribe (the refused request's
	// handler also returned, so a "some handler returned" signal isn't enough).
	open[0].cancel()
	deadline := time.Now().Add(2 * time.Second)
	for f.notes.Hub().Streams(f.userID) >= services.MaxNotificationStreamsPerUser {
		if time.Now().After(deadline) {
			t.Fatalf("closed stream still counted: %d open", f.notes.Hub().Streams(f.userID))
		}
		time.Sleep(5 * time.Millisecond)
	}
	again := f.open(t, f.token)
	if again.resp.StatusCode != http.StatusOK {
		t.Fatalf("after closing one, status = %d, want 200", again.resp.StatusCode)
	}
	expectReady(t, again)
}

// The stream goes through PersistingHandler like every request, but must not
// be held in its buffer: the ready event arrives while the handler is still
// running, and no save is made for it.
func TestNotificationStreamIsNotBufferedByPersistingHandler(t *testing.T) {
	f := newBellFixture(t)
	s := f.open(t, f.token)
	expectReady(t, s)
	select {
	case <-f.finished:
		t.Fatal("the handler had already returned: the ready event was buffered")
	default:
	}
	if n := f.saves.Load(); n != 0 {
		t.Fatalf("saves = %d, want 0 for a stream", n)
	}

	// An ordinary request still saves.
	req, _ := http.NewRequest(http.MethodGet, f.server.URL+"/api/notifications", nil)
	req.Header.Set("Authorization", "Bearer "+f.token)
	resp, err := f.server.Client().Do(req)
	if err != nil {
		t.Fatalf("GET notifications: %v", err)
	}
	_ = resp.Body.Close()
	if n := f.saves.Load(); n != 1 {
		t.Fatalf("saves after a normal request = %d, want 1", n)
	}
}
