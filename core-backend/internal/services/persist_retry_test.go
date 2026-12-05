package services

import (
	"context"
	"errors"
	"testing"
	"time"
)

func TestPersistWithRetryRecoversFromBriefFailures(t *testing.T) {
	calls := 0
	persist := func(context.Context) error {
		calls++
		if calls < 3 {
			return errors.New("deadlock detected")
		}
		return nil
	}
	if err := PersistWithRetry(context.Background(), persist, 5, time.Millisecond); err != nil {
		t.Fatalf("PersistWithRetry = %v, want success on the third try", err)
	}
	if calls != 3 {
		t.Fatalf("calls = %d, want 3", calls)
	}
}

func TestPersistWithRetryGivesUpWithTheLastError(t *testing.T) {
	calls := 0
	persist := func(context.Context) error {
		calls++
		return errors.New("still failing")
	}
	err := PersistWithRetry(context.Background(), persist, 3, time.Millisecond)
	if err == nil || err.Error() != "still failing" || calls != 3 {
		t.Fatalf("err = %v after %d calls, want the last error after 3", err, calls)
	}
}

func TestPersistWithRetryStopsWhenCancelled(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	persist := func(context.Context) error {
		cancel()
		return errors.New("down")
	}
	if err := PersistWithRetry(ctx, persist, 5, time.Hour); !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v, want context.Canceled", err)
	}
}
