-- What staff did on the admin side (rulings, payouts, identity reviews,
-- suspensions, staff changes, report outcomes). Rows are only ever added:
-- the app never updates or deletes them.
CREATE TABLE IF NOT EXISTS staff_audit_log (
    id UUID PRIMARY KEY,
    at TIMESTAMPTZ NOT NULL,
    actor_id UUID NOT NULL,
    actor_name TEXT NOT NULL DEFAULT '',
    actor_role TEXT NOT NULL DEFAULT '',
    action TEXT NOT NULL,
    target_type TEXT NOT NULL DEFAULT '',
    target_id TEXT NOT NULL DEFAULT '',
    details JSONB NOT NULL DEFAULT '{}'::jsonb,
    ip_address TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS staff_audit_log_at ON staff_audit_log (at DESC);
CREATE INDEX IF NOT EXISTS staff_audit_log_actor_at ON staff_audit_log (actor_id, at DESC);
CREATE INDEX IF NOT EXISTS staff_audit_log_target ON staff_audit_log (target_id);
