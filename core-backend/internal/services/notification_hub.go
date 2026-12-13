package services

import (
	"errors"
	"sync"

	"github.com/google/uuid"
)

// MaxNotificationStreamsPerUser caps the live bell streams one account may
// hold open at once (one per tab), so a runaway tab can't hold hundreds.
const MaxNotificationStreamsPerUser = 5

var (
	// ErrTooManyNotificationStreams: the account already has the maximum
	// number of live bell streams open.
	ErrTooManyNotificationStreams = errors.New("too many open notification streams")
	// ErrNotificationHubClosed: the server is shutting down.
	ErrNotificationHubClosed = errors.New("notification streams are closed")
)

// NotificationHub tells open bell streams that a user's notifications
// changed. It carries no content: a ping only means "fetch again".
//
// It lives in this process because the API runs as ONE instance with the
// notifications held in memory. Only if the API ever runs on more than one
// instance does this need a shared channel (for example Redis pub/sub), so a
// notification created on one instance reaches streams held by another.
type NotificationHub struct {
	mu     sync.Mutex
	subs   map[uuid.UUID]map[*hubSubscriber]struct{}
	closed chan struct{}
	once   sync.Once
}

type hubSubscriber struct {
	ch chan struct{}
}

func NewNotificationHub() *NotificationHub {
	return &NotificationHub{
		subs:   make(map[uuid.UUID]map[*hubSubscriber]struct{}),
		closed: make(chan struct{}),
	}
}

// Subscribe opens a feed of pings for one user. Each call (each tab) gets its
// own channel, buffered to one: pings that arrive while one is still waiting
// are merged into it. Call unsubscribe when the stream ends; calling it again
// does nothing. The channel is never closed, so watch Done for shutdown.
func (h *NotificationHub) Subscribe(userID uuid.UUID) (<-chan struct{}, func(), error) {
	h.mu.Lock()
	defer h.mu.Unlock()
	select {
	case <-h.closed:
		return nil, nil, ErrNotificationHubClosed
	default:
	}
	userSubs := h.subs[userID]
	if len(userSubs) >= MaxNotificationStreamsPerUser {
		return nil, nil, ErrTooManyNotificationStreams
	}
	if userSubs == nil {
		userSubs = make(map[*hubSubscriber]struct{})
		h.subs[userID] = userSubs
	}
	sub := &hubSubscriber{ch: make(chan struct{}, 1)}
	userSubs[sub] = struct{}{}

	unsubscribe := func() {
		h.mu.Lock()
		defer h.mu.Unlock()
		current := h.subs[userID]
		if _, ok := current[sub]; !ok {
			return
		}
		delete(current, sub)
		if len(current) == 0 {
			delete(h.subs, userID)
		}
	}
	return sub.ch, unsubscribe, nil
}

// Publish pings every open stream of one user. It never blocks: a stream
// that already has a ping waiting keeps that one.
func (h *NotificationHub) Publish(userID uuid.UUID) {
	if h == nil {
		return
	}
	h.mu.Lock()
	defer h.mu.Unlock()
	for sub := range h.subs[userID] {
		select {
		case sub.ch <- struct{}{}:
		default:
		}
	}
}

// Streams is how many streams a user has open.
func (h *NotificationHub) Streams(userID uuid.UUID) int {
	h.mu.Lock()
	defer h.mu.Unlock()
	return len(h.subs[userID])
}

// Done is closed when the server starts shutting down. Open streams end then,
// so http.Server.Shutdown doesn't wait its full timeout for them.
func (h *NotificationHub) Done() <-chan struct{} {
	return h.closed
}

// Shutdown ends every open stream and refuses new ones. Safe to call more
// than once.
func (h *NotificationHub) Shutdown() {
	h.once.Do(func() {
		h.mu.Lock()
		close(h.closed)
		h.mu.Unlock()
	})
}
