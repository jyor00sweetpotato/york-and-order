-- Adds the email intake log: one row per email received by /inbound/email/<secret>.
-- Additive only; safe to run more than once.
-- Apply with: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f script/sql/004-inbound-emails.sql

BEGIN;

CREATE TABLE IF NOT EXISTS inbound_emails (
  id serial PRIMARY KEY,
  message_id text NOT NULL,
  received_at timestamp NOT NULL DEFAULT now(),
  from_address text,
  subject text,
  status text NOT NULL,
  reason text,
  created_count integer NOT NULL DEFAULT 0,
  skipped_count integer NOT NULL DEFAULT 0,
  results jsonb
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'inbound_emails_message_id_unique') THEN
    -- Name matches what drizzle-kit generates for messageId: text(...).notNull().unique()
    ALTER TABLE inbound_emails ADD CONSTRAINT inbound_emails_message_id_unique UNIQUE (message_id);
  END IF;
END $$;

COMMIT;
