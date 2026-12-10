-- Adds recurring tasks: a repeat rule on each todo and a series id linking the
-- occurrences of one recurring task. Additive only; safe to run more than once.
-- Apply with: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f script/sql/003-recurring-tasks.sql

BEGIN;

ALTER TABLE todos ADD COLUMN IF NOT EXISTS repeat_rule text;
ALTER TABLE todos ADD COLUMN IF NOT EXISTS series_id integer;

COMMIT;
