package services

import (
	"context"
	"sort"
	"sync"

	"core-backend/internal/db"
)

// AuditStore keeps the staff audit log: entries are added, never changed.
// Production uses *db.Postgres; tests and database-less runs use
// MemoryAuditStore.
type AuditStore interface {
	InsertAuditEntry(ctx context.Context, e db.AuditEntry) error
	ListAuditEntries(ctx context.Context, f db.AuditFilter) ([]db.AuditEntry, error)
}

// MemoryAuditStore is an AuditStore held in memory (lost on restart).
type MemoryAuditStore struct {
	mu      sync.RWMutex
	entries []db.AuditEntry
}

func NewMemoryAuditStore() *MemoryAuditStore { return &MemoryAuditStore{} }

func (m *MemoryAuditStore) InsertAuditEntry(_ context.Context, e db.AuditEntry) error {
	m.mu.Lock()
	m.entries = append(m.entries, e)
	m.mu.Unlock()
	return nil
}

func (m *MemoryAuditStore) ListAuditEntries(_ context.Context, f db.AuditFilter) ([]db.AuditEntry, error) {
	m.mu.RLock()
	matched := []db.AuditEntry{}
	for _, e := range m.entries {
		if f.Matches(e) {
			matched = append(matched, e)
		}
	}
	m.mu.RUnlock()
	sort.SliceStable(matched, func(i, j int) bool { return matched[i].At.After(matched[j].At) })
	limit := f.Limit
	if limit <= 0 || limit > db.MaxAuditPage {
		limit = 50
	}
	if len(matched) > limit {
		matched = matched[:limit]
	}
	return matched, nil
}
