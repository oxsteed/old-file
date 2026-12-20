-- Portal Phase 4 shift execution home (D-2391): employee handoff notes
-- in the log book are store-scoped. Additive only: location_id is
-- nullable for legacy manager entries, backfilled from the linked crew
-- shift where one exists. Assigned-scope readers only see entries for
-- their stores (by entry location or linked shift location); a legacy
-- entry with neither stays brand-scope only, never guessed into a store.
ALTER TABLE restaurant_logbook_entries
  ADD COLUMN IF NOT EXISTS location_id BIGINT;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'restaurant_logbook_entries_location_fk'
      AND conrelid = 'restaurant_logbook_entries'::regclass
  ) THEN
    ALTER TABLE restaurant_logbook_entries
      ADD CONSTRAINT restaurant_logbook_entries_location_fk
      FOREIGN KEY (location_id) REFERENCES restaurant_locations(id) ON DELETE SET NULL;
  END IF;
END $$;

UPDATE restaurant_logbook_entries e
   SET location_id = s.location_id
  FROM restaurant_crew_shifts s
 WHERE e.shift_id = s.id
   AND e.location_id IS NULL
   AND s.location_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_restaurant_logbook_restaurant_location_created
  ON restaurant_logbook_entries (restaurant_id, location_id, created_at DESC);
