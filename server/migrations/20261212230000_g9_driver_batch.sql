-- Group 9 driver batch (2026-12-12 fix loop, D-2060..D-2063).
-- Additive only; no amount is moved or rewritten by this migration.
--
-- 1. delivery_job_stops.is_core marks the job's own origin pickup and
--    destination dropoff (materialized by ensureJobStops). Added stops
--    are never core. Backfill: the earliest stop of each type per job
--    is the core one, because core stops are always materialized
--    before any added stop can exist. Core stops cannot be skipped.
-- 2. External payout evidence records the amount actually paid
--    outside the platform, so attestation can check it against
--    payout_cents and fail closed on mismatch. Nullable for rows
--    recorded before this column; new records require it in the app
--    and attestation refuses a missing amount.
-- 3. Restaurant support notification dispatch gets a real claim state
--    ('processing') with attempts/claimed_at/last_error so a failure
--    or process death after claim retries instead of stranding the
--    row as 'failed' forever.
ALTER TABLE delivery_job_stops
  ADD COLUMN IF NOT EXISTS is_core BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE delivery_job_stops s
   SET is_core = TRUE
 WHERE s.id IN (
   SELECT DISTINCT ON (delivery_job_id, stop_type) id
     FROM delivery_job_stops
    ORDER BY delivery_job_id, stop_type, id ASC
 )
   AND s.is_core = FALSE;

ALTER TABLE delivery_driver_payout_external_evidence
  ADD COLUMN IF NOT EXISTS amount_cents BIGINT
    CHECK (amount_cents IS NULL OR amount_cents > 0);

ALTER TABLE restaurant_support_notification_events
  ADD COLUMN IF NOT EXISTS attempts INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_error TEXT;

DO $$
DECLARE
  constraint_name TEXT;
BEGIN
  SELECT conname INTO constraint_name
    FROM pg_constraint
   WHERE conrelid = 'restaurant_support_notification_events'::regclass
     AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%delivery_status%'
   LIMIT 1;
  IF constraint_name IS NOT NULL THEN
    EXECUTE format('ALTER TABLE restaurant_support_notification_events DROP CONSTRAINT %I', constraint_name);
  END IF;
END $$;

ALTER TABLE restaurant_support_notification_events
  ADD CONSTRAINT restaurant_support_notification_events_delivery_status_ck
  CHECK (delivery_status IN ('pending', 'processing', 'sent', 'skipped', 'failed'));
