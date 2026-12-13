package services

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"

	"core-backend/internal/db"
)

func gotPing(ch <-chan struct{}) bool {
	select {
	case <-ch:
		return true
	case <-time.After(200 * time.Millisecond):
		return false
	}
}

func noPing(ch <-chan struct{}) bool {
	select {
	case <-ch:
		return false
	default:
		return true
	}
}

func mustSubscribe(t *testing.T, hub *NotificationHub, userID uuid.UUID) (<-chan struct{}, func()) {
	t.Helper()
	ch, unsubscribe, err := hub.Subscribe(userID)
	if err != nil {
		t.Fatalf("Subscribe: %v", err)
	}
	return ch, unsubscribe
}

func TestNotificationHubPublishReachesEveryStreamOfThatUserOnly(t *testing.T) {
	hub := NewNotificationHub()
	alice, bob := uuid.New(), uuid.New()
	tab1, _ := mustSubscribe(t, hub, alice)
	tab2, _ := mustSubscribe(t, hub, alice)
	other, _ := mustSubscribe(t, hub, bob)

	hub.Publish(alice)

	if !gotPing(tab1) || !gotPing(tab2) {
		t.Fatal("every open stream of the user should get the ping")
	}
	if !noPing(other) {
		t.Fatal("another user's stream got a ping")
	}
}

func TestNotificationHubUnsubscribeStopsDeliveryAndIsIdempotent(t *testing.T) {
	hub := NewNotificationHub()
	user := uuid.New()
	gone, unsubscribe := mustSubscribe(t, hub, user)
	kept, _ := mustSubscribe(t, hub, user)

	unsubscribe()
	unsubscribe() // a second call does nothing (and closes nothing)

	if n := hub.Streams(user); n != 1 {
		t.Fatalf("Streams = %d, want 1", n)
	}
	hub.Publish(user)
	if !noPing(gone) {
		t.Fatal("an unsubscribed stream still got a ping")
	}
	if !gotPing(kept) {
		t.Fatal("the remaining stream lost its ping")
	}
}

func TestNotificationHubFullBufferDoesNotBlock(t *testing.T) {
	hub := NewNotificationHub()
	user := uuid.New()
	ch, _ := mustSubscribe(t, hub, user)

	done := make(chan struct{})
	go func() {
		for i := 0; i < 100; i++ {
			hub.Publish(user) // nobody reads: all but the first are dropped
		}
		close(done)
	}()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("Publish blocked on a stream that isn't reading")
	}
	if !gotPing(ch) {
		t.Fatal("the waiting ping was lost")
	}
	if !noPing(ch) {
		t.Fatal("pings should merge into one while one is waiting")
	}
}

func TestNotificationHubCapsStreamsPerUser(t *testing.T) {
	hub := NewNotificationHub()
	user := uuid.New()
	var unsubs []func()
	for i := 0; i < MaxNotificationStreamsPerUser; i++ {
		_, unsubscribe := mustSubscribe(t, hub, user)
		unsubs = append(unsubs, unsubscribe)
	}
	if _, _, err := hub.Subscribe(user); !errors.Is(err, ErrTooManyNotificationStreams) {
		t.Fatalf("stream %d: err = %v, want ErrTooManyNotificationStreams", MaxNotificationStreamsPerUser+1, err)
	}
	// Another user is not affected.
	if _, _, err := hub.Subscribe(uuid.New()); err != nil {
		t.Fatalf("other user: %v", err)
	}
	// Closing one frees a place.
	unsubs[0]()
	if _, _, err := hub.Subscribe(user); err != nil {
		t.Fatalf("after closing one: %v", err)
	}
}

func TestNotificationHubShutdownEndsStreamsAndRefusesNewOnes(t *testing.T) {
	hub := NewNotificationHub()
	mustSubscribe(t, hub, uuid.New())
	hub.Shutdown()
	hub.Shutdown() // safe twice
	select {
	case <-hub.Done():
	default:
		t.Fatal("Done should be closed after Shutdown")
	}
	if _, _, err := hub.Subscribe(uuid.New()); !errors.Is(err, ErrNotificationHubClosed) {
		t.Fatalf("err = %v, want ErrNotificationHubClosed", err)
	}
}

func TestNotificationServicePublishesOnEveryChange(t *testing.T) {
	service := NewNotificationService()
	ctx := context.Background()
	user := uuid.New()
	ch, _ := mustSubscribe(t, service.Hub(), user)

	n, err := service.SendNotification(ctx, user, db.NotificationChannelInApp, "ORDER_CREATED", "New order", "Someone bought your phone", nil)
	if err != nil {
		t.Fatalf("SendNotification: %v", err)
	}
	if !gotPing(ch) {
		t.Fatal("SendNotification did not ping the stream")
	}
	if err := service.MarkAsRead(ctx, user, n.ID); err != nil {
		t.Fatalf("MarkAsRead: %v", err)
	}
	if !gotPing(ch) {
		t.Fatal("MarkAsRead did not ping the stream")
	}
	if err := service.MarkAllAsRead(ctx, user); err != nil {
		t.Fatalf("MarkAllAsRead: %v", err)
	}
	if !gotPing(ch) {
		t.Fatal("MarkAllAsRead did not ping the stream")
	}
	// A failed mark-read changes nothing and pings no one.
	if err := service.MarkAsRead(ctx, user, uuid.New()); err == nil {
		t.Fatal("MarkAsRead of an unknown notification should fail")
	}
	if !noPing(ch) {
		t.Fatal("a failed MarkAsRead should not ping")
	}
}
