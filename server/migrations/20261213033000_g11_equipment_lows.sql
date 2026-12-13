-- Group 11 slice 3 LOWs (2026-12-13). Additive only.
-- A9: the listing timezone the pickup window is read in (IANA name,
-- stamped from the owner at creation when unset; NULL stays honestly
-- unknown for listings created before this column).
ALTER TABLE tool_rentals ADD COLUMN IF NOT EXISTS timezone VARCHAR(64);

-- B14: one open damage claim per booking, enforced by the database so
-- concurrent filings by both parties cannot both insert. Guarded: if
-- production already holds duplicate open claims, creating the unique
-- index would fail the deploy, so the migration checks first and skips
-- (with a notice) until the duplicates are resolved; the server-side
-- check plus 23505 handling still refuse new duplicates either way.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM tool_rental_damage_claims
     WHERE status = 'open'
     GROUP BY booking_id HAVING COUNT(*) > 1
  ) THEN
    RAISE NOTICE 'g11: duplicate open damage claims exist; skipping unique index tool_rental_damage_claims_one_open_idx until they are resolved';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS tool_rental_damage_claims_one_open_idx
      ON tool_rental_damage_claims (booking_id) WHERE status = 'open';
  END IF;
END $$;

-- B9: one open escalation per booking per party, same guarded pattern.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM tool_rental_escalations
     WHERE status IN ('open', 'in_review')
     GROUP BY booking_id, opened_by HAVING COUNT(*) > 1
  ) THEN
    RAISE NOTICE 'g11: duplicate open escalations exist; skipping unique index tool_rental_escalations_one_open_idx until they are resolved';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS tool_rental_escalations_one_open_idx
      ON tool_rental_escalations (booking_id, opened_by)
      WHERE status IN ('open', 'in_review');
  END IF;
END $$;
