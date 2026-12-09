package db

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
)

// AuditEntry is one thing a staff member did on the admin side: who, what,
// to which record, and the details they gave (amounts, reasons, outcomes).
type AuditEntry struct {
	ID         uuid.UUID              `json:"id"`
	At         time.Time              `json:"at"`
	ActorID    uuid.UUID              `json:"actorId"`
	ActorName  string                 `json:"actorName"`
	ActorRole  string                 `json:"actorRole"`
	Action     string                 `json:"action"`
	TargetType string                 `json:"targetType,omitempty"`
	TargetID   string                 `json:"targetId,omitempty"`
	Details    map[string]interface{} `json:"details,omitempty"`
	IPAddress  string                 `json:"ipAddress,omitempty"`
}

// AuditFilter narrows a read of the audit log. Zero values don't filter.
type AuditFilter struct {
	ActorID *uuid.UUID
	// Action matches the whole action or its group ("dispute" matches
	// "dispute.ruled").
	Action   string
	TargetID string
	From     *time.Time
	To       *time.Time
	// Before pages backwards: entries strictly older than this.
	Before *time.Time
	Limit  int
}

// MaxAuditPage is the most entries one read returns.
const MaxAuditPage = 200

func (f AuditFilter) limit() int {
	if f.Limit <= 0 || f.Limit > MaxAuditPage {
		return 50
	}
	return f.Limit
}

// Matches reports whether e passes the filter (used by the in-memory store).
func (f AuditFilter) Matches(e AuditEntry) bool {
	if f.ActorID != nil && e.ActorID != *f.ActorID {
		return false
	}
	if f.Action != "" && e.Action != f.Action && !strings.HasPrefix(e.Action, f.Action+".") {
		return false
	}
	if f.TargetID != "" && e.TargetID != f.TargetID {
		return false
	}
	if f.From != nil && e.At.Before(*f.From) {
		return false
	}
	if f.To != nil && !e.At.Before(*f.To) {
		return false
	}
	if f.Before != nil && !e.At.Before(*f.Before) {
		return false
	}
	return true
}

// InsertAuditEntry adds one entry. Entries are never changed afterwards.
func (p *Postgres) InsertAuditEntry(ctx context.Context, e AuditEntry) error {
	details, err := json.Marshal(e.Details)
	if err != nil || e.Details == nil {
		details = []byte("{}")
	}
	_, err = p.Pool.ExecContext(ctx, `INSERT INTO staff_audit_log
		(id, at, actor_id, actor_name, actor_role, action, target_type, target_id, details, ip_address)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)`,
		e.ID, e.At, e.ActorID, e.ActorName, e.ActorRole, e.Action, e.TargetType, e.TargetID, string(details), e.IPAddress)
	if err != nil {
		return fmt.Errorf("save audit entry: %w", err)
	}
	return nil
}

// ListAuditEntries returns entries matching f, newest first.
func (p *Postgres) ListAuditEntries(ctx context.Context, f AuditFilter) ([]AuditEntry, error) {
	var where []string
	var args []interface{}
	add := func(cond string, v interface{}) {
		args = append(args, v)
		where = append(where, fmt.Sprintf(cond, len(args)))
	}
	if f.ActorID != nil {
		add("actor_id = $%d", *f.ActorID)
	}
	if f.Action != "" {
		args = append(args, f.Action, f.Action+".%")
		where = append(where, fmt.Sprintf("(action = $%d OR action LIKE $%d)", len(args)-1, len(args)))
	}
	if f.TargetID != "" {
		add("target_id = $%d", f.TargetID)
	}
	if f.From != nil {
		add("at >= $%d", *f.From)
	}
	if f.To != nil {
		add("at < $%d", *f.To)
	}
	if f.Before != nil {
		add("at < $%d", *f.Before)
	}
	query := `SELECT id, at, actor_id, actor_name, actor_role, action, target_type, target_id, details, ip_address FROM staff_audit_log`
	if len(where) > 0 {
		query += " WHERE " + strings.Join(where, " AND ")
	}
	args = append(args, f.limit())
	query += fmt.Sprintf(" ORDER BY at DESC, id DESC LIMIT $%d", len(args))

	rows, err := p.Pool.QueryContext(ctx, query, args...)
	if err != nil {
		return nil, fmt.Errorf("read audit log: %w", err)
	}
	defer rows.Close()
	out := []AuditEntry{}
	for rows.Next() {
		var e AuditEntry
		var details []byte
		if err := rows.Scan(&e.ID, &e.At, &e.ActorID, &e.ActorName, &e.ActorRole, &e.Action, &e.TargetType, &e.TargetID, &details, &e.IPAddress); err != nil {
			return nil, fmt.Errorf("read audit log: %w", err)
		}
		if len(details) > 0 {
			_ = json.Unmarshal(details, &e.Details)
		}
		out = append(out, e)
	}
	return out, rows.Err()
}
