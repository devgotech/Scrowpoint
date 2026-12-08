-- One server at a time may save application state. A starting server takes
-- the next generation before it loads state; saves from an older generation
-- are refused, so two servers (during a deploy) can't overwrite each other.
CREATE TABLE IF NOT EXISTS application_writer (
    id SMALLINT PRIMARY KEY CHECK (id = 1),
    generation BIGINT NOT NULL,
    claimed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Earlier copies of each section, at most one an hour per section, kept for
-- 7 days, so a section can be put back after a bad save.
CREATE TABLE IF NOT EXISTS application_service_state_history (
    id BIGSERIAL PRIMARY KEY,
    service_name TEXT NOT NULL,
    payload JSONB NOT NULL,
    saved_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS application_service_state_history_name_saved
    ON application_service_state_history (service_name, saved_at DESC);
