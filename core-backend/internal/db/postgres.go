package db

import (
	"context"
	"database/sql"
	_ "embed"
	"errors"
	"fmt"
	"sort"
	"strings"
	"sync"
	"time"

	_ "github.com/jackc/pgx/v5/stdlib"
)

//go:embed migrations/001_application_service_state.sql
var applicationStateMigration string

//go:embed migrations/002_writer_and_history.sql
var writerAndHistoryMigration string

//go:embed migrations/003_staff_audit_log.sql
var staffAuditLogMigration string

// ErrWriterReplaced means another server has taken over saving application
// state: this one must stop saving and stop sending money.
var ErrWriterReplaced = errors.New("another server has taken over saving application state")

const (
	// historyEvery is how often a section's earlier copy is kept.
	historyEvery = time.Hour
	// historyKeep is how long earlier copies are kept.
	historyKeep = 7 * 24 * time.Hour
)

type Postgres struct {
	Pool *sql.DB

	mu sync.Mutex
	// generation is this server's turn as the writer, from ClaimWriter; 0
	// means it never claimed (tools and tests), and its saves aren't checked.
	generation int64
	lastPrune  time.Time
}

func OpenPostgres(ctx context.Context, runtimeURL, migrationURL string) (*Postgres, error) {
	if runtimeURL == "" {
		return nil, errors.New("DATABASE_URL is required for PostgreSQL runtime")
	}

	pool, err := sql.Open("pgx", runtimeURL)
	if err != nil {
		return nil, errors.New("open PostgreSQL runtime pool")
	}
	pool.SetMaxOpenConns(10)
	pool.SetMaxIdleConns(2)
	pool.SetConnMaxLifetime(30 * time.Minute)
	pool.SetConnMaxIdleTime(5 * time.Minute)

	if err := pool.PingContext(ctx); err != nil {
		_ = pool.Close()
		return nil, errors.New("connect to PostgreSQL runtime using DATABASE_URL")
	}

	migrationPool := pool
	closeMigrationPool := false
	if migrationURL != "" && migrationURL != runtimeURL {
		migrationPool, err = sql.Open("pgx", migrationURL)
		if err != nil {
			_ = pool.Close()
			return nil, errors.New("open PostgreSQL migration connection")
		}
		closeMigrationPool = true
		if err := migrationPool.PingContext(ctx); err != nil {
			_ = migrationPool.Close()
			_ = pool.Close()
			return nil, errors.New("connect to PostgreSQL migration endpoint using DATABASE_URL_UNPOOLED")
		}
	}
	if closeMigrationPool {
		defer migrationPool.Close()
	}

	for _, migration := range []string{applicationStateMigration, writerAndHistoryMigration, staffAuditLogMigration} {
		if _, err := migrationPool.ExecContext(ctx, migration); err != nil {
			_ = pool.Close()
			return nil, errors.New("apply PostgreSQL application-state migration")
		}
	}

	return &Postgres{Pool: pool}, nil
}

func (p *Postgres) LoadServiceStates(ctx context.Context) (map[string][]byte, error) {
	rows, err := p.Pool.QueryContext(ctx, `
		SELECT service_name, payload
		FROM application_service_state`)
	if err != nil {
		return nil, fmt.Errorf("load PostgreSQL application state: %w", err)
	}
	defer rows.Close()

	states := make(map[string][]byte)
	for rows.Next() {
		var name string
		var payload []byte
		if err := rows.Scan(&name, &payload); err != nil {
			return nil, fmt.Errorf("read PostgreSQL application state: %w", err)
		}
		states[name] = payload
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate PostgreSQL application state: %w", err)
	}
	return states, nil
}

// saveServiceStatesSQL upserts all given sections in one statement (one round
// trip to the database; a single statement is atomic on its own). Rows are
// written in a fixed (sorted) order: during a deploy the old and the new
// instance can save at the same time, and writing the same rows in different
// orders makes Postgres cancel one of them as a deadlock.
const saveServiceStatesSQL = `
	INSERT INTO application_service_state (service_name, payload, updated_at)
	SELECT s.name, s.payload::jsonb, NOW()
	FROM unnest($1::text[], $2::text[]) AS s(name, payload)
	ORDER BY s.name
	ON CONFLICT (service_name) DO UPDATE
	SET payload = EXCLUDED.payload, updated_at = NOW()`

// saveHistorySQL keeps a copy of each section saved, unless one was kept
// within the last $3 seconds.
const saveHistorySQL = `
	INSERT INTO application_service_state_history (service_name, payload, saved_at)
	SELECT s.name, s.payload::jsonb, NOW()
	FROM unnest($1::text[], $2::text[]) AS s(name, payload)
	WHERE NOT EXISTS (
		SELECT 1 FROM application_service_state_history h
		WHERE h.service_name = s.name AND h.saved_at > NOW() - make_interval(secs => $3)
	)`

// ClaimWriter makes this server the one that saves application state, and
// must run before LoadServiceStates: it waits for any save in progress, and
// from then on saves from earlier servers are refused (ErrWriterReplaced). So
// everything an earlier server saved is in what this one loads, and nothing
// it does afterwards can overwrite this server's saves.
func (p *Postgres) ClaimWriter(ctx context.Context) (int64, error) {
	var generation int64
	err := p.Pool.QueryRowContext(ctx, `
		INSERT INTO application_writer (id, generation, claimed_at) VALUES (1, 1, NOW())
		ON CONFLICT (id) DO UPDATE
		SET generation = application_writer.generation + 1, claimed_at = NOW()
		RETURNING generation`).Scan(&generation)
	if err != nil {
		return 0, fmt.Errorf("claim PostgreSQL application-state writer: %w", err)
	}
	p.mu.Lock()
	p.generation = generation
	p.mu.Unlock()
	return generation, nil
}

// SaveServiceStates upserts the given services' state, keeps an hourly copy
// of each in the history, and drops copies older than a week. When this
// server has claimed the writer, it first checks it still holds it.
func (p *Postgres) SaveServiceStates(ctx context.Context, states map[string][]byte) error {
	if len(states) == 0 {
		return nil
	}
	names := sortedStateNames(states)
	payloads := make([]string, len(names))
	for i, name := range names {
		payloads[i] = string(states[name])
	}
	p.mu.Lock()
	generation := p.generation
	prune := time.Since(p.lastPrune) >= time.Hour
	p.mu.Unlock()

	tx, err := p.Pool.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("save PostgreSQL application state: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	if generation > 0 {
		// FOR SHARE: a server claiming the writer waits for this save, and
		// this save waits for a claim in progress, then sees it.
		var current int64
		err := tx.QueryRowContext(ctx, `SELECT generation FROM application_writer WHERE id = 1 FOR SHARE`).Scan(&current)
		if err != nil {
			return fmt.Errorf("check PostgreSQL application-state writer: %w", err)
		}
		if current != generation {
			return ErrWriterReplaced
		}
	}
	if _, err := tx.ExecContext(ctx, saveServiceStatesSQL, names, payloads); err != nil {
		return fmt.Errorf("save PostgreSQL application state (%s): %w", strings.Join(names, ", "), err)
	}
	if _, err := tx.ExecContext(ctx, saveHistorySQL, names, payloads, historyEvery.Seconds()); err != nil {
		return fmt.Errorf("save PostgreSQL application state history: %w", err)
	}
	if prune {
		if _, err := tx.ExecContext(ctx, `DELETE FROM application_service_state_history WHERE saved_at < NOW() - make_interval(secs => $1)`, historyKeep.Seconds()); err != nil {
			return fmt.Errorf("prune PostgreSQL application state history: %w", err)
		}
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("save PostgreSQL application state: %w", err)
	}
	if prune {
		p.mu.Lock()
		p.lastPrune = time.Now()
		p.mu.Unlock()
	}
	return nil
}

func (p *Postgres) Close() error {
	return p.Pool.Close()
}

// sortedStateNames returns the service names in a stable order.
func sortedStateNames(states map[string][]byte) []string {
	names := make([]string, 0, len(states))
	for name := range states {
		names = append(names, name)
	}
	sort.Strings(names)
	return names
}
