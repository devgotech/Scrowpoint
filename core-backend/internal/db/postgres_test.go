package db

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestPostgresServiceStateRoundTrip(t *testing.T) {
	runtimeURL := os.Getenv("POSTGRES_TEST_DATABASE_URL")
	if runtimeURL == "" {
		t.Skip("POSTGRES_TEST_DATABASE_URL is not configured")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()

	store, err := OpenPostgres(ctx, runtimeURL, os.Getenv("POSTGRES_TEST_DATABASE_URL_UNPOOLED"))
	if err != nil {
		t.Fatal("open PostgreSQL persistence test database:", err)
	}
	defer store.Close()

	key := "test-" + uuid.NewString()
	defer store.Pool.ExecContext(context.Background(), "DELETE FROM application_service_state WHERE service_name = $1", key)

	expected := []byte(`{"recordId":"persisted"}`)
	if err := store.SaveServiceStates(ctx, map[string][]byte{key: expected}); err != nil {
		t.Fatal(err)
	}
	states, err := store.LoadServiceStates(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var got, want map[string]string
	if err := json.Unmarshal(states[key], &got); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(expected, &want); err != nil {
		t.Fatal(err)
	}
	if got["recordId"] != want["recordId"] {
		t.Fatalf("state round trip = %s, want %s", states[key], expected)
	}

	// Several sections in one save, updating an existing one.
	second := "test-" + uuid.NewString()
	defer store.Pool.ExecContext(context.Background(), "DELETE FROM application_service_state WHERE service_name = $1", second)
	if err := store.SaveServiceStates(ctx, map[string][]byte{
		key:    []byte(`{"recordId":"updated"}`),
		second: []byte(`{"recordId":"second"}`),
	}); err != nil {
		t.Fatal(err)
	}
	states, err = store.LoadServiceStates(ctx)
	if err != nil {
		t.Fatal(err)
	}
	for name, wantID := range map[string]string{key: "updated", second: "second"} {
		var row map[string]string
		if err := json.Unmarshal(states[name], &row); err != nil || row["recordId"] != wantID {
			t.Fatalf("%s = %s (%v), want recordId %q", name, states[name], err, wantID)
		}
	}
}

func openTestPostgres(t *testing.T) (*Postgres, context.Context) {
	t.Helper()
	runtimeURL := os.Getenv("POSTGRES_TEST_DATABASE_URL")
	if runtimeURL == "" {
		t.Skip("POSTGRES_TEST_DATABASE_URL is not configured")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	t.Cleanup(cancel)
	store, err := OpenPostgres(ctx, runtimeURL, os.Getenv("POSTGRES_TEST_DATABASE_URL_UNPOOLED"))
	if err != nil {
		t.Fatal("open PostgreSQL persistence test database:", err)
	}
	t.Cleanup(func() { store.Close() })
	return store, ctx
}

func TestOlderServerCannotSaveAfterANewerOneClaims(t *testing.T) {
	old, ctx := openTestPostgres(t)
	current, _ := openTestPostgres(t)
	key := "test-" + uuid.NewString()
	t.Cleanup(func() {
		old.Pool.Exec("DELETE FROM application_service_state WHERE service_name = $1", key)
		old.Pool.Exec("DELETE FROM application_service_state_history WHERE service_name = $1", key)
	})

	first, err := old.ClaimWriter(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if err := old.SaveServiceStates(ctx, map[string][]byte{key: []byte(`{"v":"old"}`)}); err != nil {
		t.Fatal(err)
	}
	second, err := current.ClaimWriter(ctx)
	if err != nil || second != first+1 {
		t.Fatalf("second claim = %d, %v (first %d)", second, err, first)
	}
	if err := current.SaveServiceStates(ctx, map[string][]byte{key: []byte(`{"v":"new"}`)}); err != nil {
		t.Fatal(err)
	}
	// The old server's last save (say, at shutdown) is refused.
	err = old.SaveServiceStates(ctx, map[string][]byte{key: []byte(`{"v":"stale"}`)})
	if !errors.Is(err, ErrWriterReplaced) {
		t.Fatalf("old server save = %v, want ErrWriterReplaced", err)
	}
	states, err := current.LoadServiceStates(ctx)
	if err != nil {
		t.Fatal(err)
	}
	var got map[string]string
	if err := json.Unmarshal(states[key], &got); err != nil || got["v"] != "new" {
		t.Fatalf("state = %s, want the newer server's", states[key])
	}
}

func TestSavesKeepAnHourlyHistoryForAWeek(t *testing.T) {
	store, ctx := openTestPostgres(t)
	key := "test-" + uuid.NewString()
	t.Cleanup(func() {
		store.Pool.Exec("DELETE FROM application_service_state WHERE service_name = $1", key)
		store.Pool.Exec("DELETE FROM application_service_state_history WHERE service_name = $1", key)
	})
	history := func() []string {
		rows, err := store.Pool.QueryContext(ctx, `SELECT payload->>'v' FROM application_service_state_history WHERE service_name = $1 ORDER BY saved_at`, key)
		if err != nil {
			t.Fatal(err)
		}
		defer rows.Close()
		var out []string
		for rows.Next() {
			var v string
			_ = rows.Scan(&v)
			out = append(out, v)
		}
		return out
	}
	save := func(v string) {
		if err := store.SaveServiceStates(ctx, map[string][]byte{key: []byte(`{"v":"` + v + `"}`)}); err != nil {
			t.Fatal(err)
		}
	}

	save("1")
	save("2") // within the hour: not kept again
	if h := history(); len(h) != 1 || h[0] != "1" {
		t.Fatalf("history = %v, want [1]", h)
	}
	// An hour later, the next save is kept.
	store.Pool.ExecContext(ctx, `UPDATE application_service_state_history SET saved_at = saved_at - INTERVAL '61 minutes' WHERE service_name = $1`, key)
	save("3")
	if h := history(); len(h) != 2 || h[1] != "3" {
		t.Fatalf("history = %v, want [1 3]", h)
	}
	// Copies older than a week go at the next prune.
	store.Pool.ExecContext(ctx, `UPDATE application_service_state_history SET saved_at = NOW() - INTERVAL '8 days' WHERE service_name = $1 AND payload->>'v' = '1'`, key)
	store.mu.Lock()
	store.lastPrune = time.Time{}
	store.mu.Unlock()
	save("4")
	if h := history(); len(h) != 1 || h[0] != "3" {
		t.Fatalf("history = %v, want [3]", h)
	}
}
