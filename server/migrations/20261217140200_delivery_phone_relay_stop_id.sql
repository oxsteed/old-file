-- Driver MED-1 (D-2287): phone relays were keyed by stop TYPE
-- (pickup/dropoff), so a job with two stops of the same type shared
-- one relay row and the second stop's contact silently dialed the
-- first stop's target phone (cross-stop disclosure), and a contact
-- phone change never updated target_phone. Relays are now keyed by
-- the stop row itself.
--
-- Additive: stop_id is nullable so pre-existing rows survive the
-- migration, but a legacy row without a stop_id is never reused for
-- a specific stop. Active legacy relays are ended here (fail
-- closed); the driver's next stops read mints a stop-keyed relay.
-- The old type-keyed unique index is dropped because it would block
-- a second same-type stop from ever holding its own active relay.
-- The stop_key check stays: stop_key still records the stop type,
-- which selects the provisioned relay number.

ALTER TABLE delivery_phone_relays
  ADD COLUMN IF NOT EXISTS stop_id BIGINT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'delivery_phone_relays_stop_id_fk'
       AND conrelid = 'delivery_phone_relays'::regclass
  ) THEN
    ALTER TABLE delivery_phone_relays
      ADD CONSTRAINT delivery_phone_relays_stop_id_fk
      FOREIGN KEY (stop_id) REFERENCES delivery_job_stops(id) ON DELETE CASCADE;
  END IF;
END $$;

UPDATE delivery_phone_relays
   SET status = 'ended', ended_at = NOW(), ended_reason = 'stop_keyed_relay'
 WHERE stop_id IS NULL AND status = 'active';

DROP INDEX IF EXISTS uq_delivery_phone_relay_active;

CREATE UNIQUE INDEX IF NOT EXISTS uq_delivery_phone_relay_active_stop
  ON delivery_phone_relays (delivery_job_id, stop_id, driver_user_id)
  WHERE status = 'active' AND stop_id IS NOT NULL;
