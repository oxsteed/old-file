-- G16-B25 (2026-12-13). Additive only.
-- One open (unrevoked) result link per application, enforced by the
-- database so concurrent creates cannot both pass the service's
-- check-then-insert (D-988). Expired unrevoked rows are cleared by
-- the create path before insert, so they never block a fresh link.
-- Guarded (D-2079 precedent): skip with a notice when duplicates
-- already exist, until they are resolved by hand.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM learner_application_result_links
     WHERE revoked_at IS NULL
     GROUP BY application_id HAVING COUNT(*) > 1
  ) THEN
    RAISE NOTICE 'g16-b25: duplicate open result links exist; skipping unique index learner_result_link_one_open_idx until resolved';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS learner_result_link_one_open_idx
      ON learner_application_result_links (application_id)
      WHERE revoked_at IS NULL;
  END IF;
END $$;
