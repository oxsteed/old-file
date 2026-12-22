-- Append-only actor FK drop (persona-matrix cleanup, D-2536 follow-up).
--
-- Same class as 088b (platform_ledger) and the 2026-11-13 wallet FK
-- drops: actor_user_id REFERENCES users(id) ON DELETE SET NULL makes
-- user deletion issue an UPDATE against an append-only table whose
-- no-update rule (DO INSTEAD NOTHING) swallows it, so Postgres aborts
-- the delete with "referential integrity query ... gave unexpected
-- result" even when no row references the user. That blocks deleting
-- any user, including marked persona-matrix fixtures during cleanup.
--
-- Keep the immutable rows and the historical actor UUID; drop only
-- FK enforcement, exactly as the earlier migrations in this class did.

ALTER TABLE oxsteed_credit_partner_funding_records
  DROP CONSTRAINT IF EXISTS oxsteed_credit_partner_funding_records_actor_user_id_fkey;

ALTER TABLE main_app_payment_request_events
  DROP CONSTRAINT IF EXISTS main_app_payment_request_events_actor_user_id_fkey;
