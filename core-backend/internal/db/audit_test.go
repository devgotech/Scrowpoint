package db

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestAuditLogInPostgres(t *testing.T) {
	runtimeURL := os.Getenv("POSTGRES_TEST_DATABASE_URL")
	if runtimeURL == "" {
		t.Skip("POSTGRES_TEST_DATABASE_URL is not configured")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	store, err := OpenPostgres(ctx, runtimeURL, os.Getenv("POSTGRES_TEST_DATABASE_URL_UNPOOLED"))
	if err != nil {
		t.Fatal(err)
	}
	defer store.Close()

	actor, other := uuid.New(), uuid.New()
	target := "target-" + uuid.NewString()
	base := time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)
	entries := []AuditEntry{
		{ID: uuid.New(), At: base, ActorID: actor, ActorName: "Ada", ActorRole: "admin", Action: "dispute.ruled", TargetType: "dispute", TargetID: target,
			Details: map[string]interface{}{"outcome": "refund_buyer", "refundAmount": float64(5000)}},
		{ID: uuid.New(), At: base.Add(time.Hour), ActorID: actor, ActorName: "Ada", ActorRole: "admin", Action: "dispute.ruling_approved", TargetID: target},
		{ID: uuid.New(), At: base.Add(2 * time.Hour), ActorID: other, ActorName: "Bo", ActorRole: "admin", Action: "payout.retried", TargetID: target},
	}
	defer store.Pool.ExecContext(context.Background(), "DELETE FROM staff_audit_log WHERE target_id = $1", target)
	for _, e := range entries {
		if err := store.InsertAuditEntry(ctx, e); err != nil {
			t.Fatal(err)
		}
	}

	all, err := store.ListAuditEntries(ctx, AuditFilter{TargetID: target})
	if err != nil || len(all) != 3 || all[0].Action != "payout.retried" {
		t.Fatalf("all = %v, %v", all, err)
	}
	if all[2].Details["refundAmount"] != float64(5000) {
		t.Fatalf("details = %v", all[2].Details)
	}
	disputes, _ := store.ListAuditEntries(ctx, AuditFilter{TargetID: target, Action: "dispute"})
	if len(disputes) != 2 {
		t.Fatalf("dispute group = %d", len(disputes))
	}
	mine, _ := store.ListAuditEntries(ctx, AuditFilter{TargetID: target, ActorID: &actor, Limit: 1})
	if len(mine) != 1 || mine[0].Action != "dispute.ruling_approved" {
		t.Fatalf("page 1 = %v", mine)
	}
	next, _ := store.ListAuditEntries(ctx, AuditFilter{TargetID: target, ActorID: &actor, Before: &mine[0].At})
	if len(next) != 1 || next[0].Action != "dispute.ruled" {
		t.Fatalf("page 2 = %v", next)
	}
	to := base.Add(90 * time.Minute)
	from := base.Add(30 * time.Minute)
	window, _ := store.ListAuditEntries(ctx, AuditFilter{TargetID: target, From: &from, To: &to})
	if len(window) != 1 {
		t.Fatalf("window = %v", window)
	}
}
