package db

import (
	"context"
	"database/sql"
	_ "embed"
	"errors"
	"fmt"
	"sort"
	"strings"
	"time"

	_ "github.com/jackc/pgx/v5/stdlib"
)

//go:embed migrations/001_application_service_state.sql
var applicationStateMigration string

type Postgres struct {
	Pool *sql.DB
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

	if _, err := migrationPool.ExecContext(ctx, applicationStateMigration); err != nil {
		_ = pool.Close()
		return nil, errors.New("apply PostgreSQL application-state migration")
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

// SaveServiceStates upserts the given services' state.
func (p *Postgres) SaveServiceStates(ctx context.Context, states map[string][]byte) error {
	if len(states) == 0 {
		return nil
	}
	names := sortedStateNames(states)
	payloads := make([]string, len(names))
	for i, name := range names {
		payloads[i] = string(states[name])
	}
	if _, err := p.Pool.ExecContext(ctx, saveServiceStatesSQL, names, payloads); err != nil {
		return fmt.Errorf("save PostgreSQL application state (%s): %w", strings.Join(names, ", "), err)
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
