-- Fix round 4 (PR #1042): durable held volume-bonus entitlements and
-- forfeit relabel backfill. Quality over speed, money fails closed.
--
-- Volume bonus: a suspended/forfeited/drawn-float station's bonus was
-- held with no row written, so a later period paying first made the
-- held period permanently out-of-order (earned bonus forfeited). Held
-- rows snapshot volume/bonus, reserve eligibility and cap room in the
-- existing status-blind sums, and transition held -> paid with the
-- same idempotency keys once the hold clears.
ALTER TABLE credit_station_volume_bonuses
  ADD COLUMN IF NOT EXISTS held_reason VARCHAR(64);

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'credit_station_volume_bonuses_status_check'
       AND conrelid = 'credit_station_volume_bonuses'::regclass
  ) THEN
    ALTER TABLE credit_station_volume_bonuses
      DROP CONSTRAINT credit_station_volume_bonuses_status_check;
  END IF;
END $$;

ALTER TABLE credit_station_volume_bonuses
  ADD CONSTRAINT credit_station_volume_bonuses_status_check
  CHECK (status IN ('paid', 'held'));

-- Forfeit relabel backfill: forfeitBond only stamped active lines, so
-- a margin/legacy frozen line of an already-forfeited station could
-- auto-reopen on a fresh bond past the explicit admin unfreeze gate.
UPDATE credit_station_float_lines f
   SET frozen_reason = 'forfeit'
  FROM credit_stations s
 WHERE s.id = f.station_id
   AND s.bond_state = 'forfeited'
   AND f.status = 'frozen'
   AND COALESCE(f.frozen_reason, '') <> 'forfeit';
