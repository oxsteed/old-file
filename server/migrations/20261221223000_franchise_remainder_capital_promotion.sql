-- Franchise remainder (D-2443, D-2444): capital gets its own currency
-- (stamped forward at intake, never guessed for legacy rows) and an
-- approved candidate location promotes into a real location exactly
-- once, linked both ways.
ALTER TABLE franchise_applications
  ADD COLUMN IF NOT EXISTS capital_currency CHAR(3)
    CHECK (capital_currency IS NULL OR capital_currency ~ '^[A-Z]{3}$');

ALTER TABLE franchise_candidate_locations
  ADD COLUMN IF NOT EXISTS promoted_location_id UUID
    REFERENCES franchise_locations(id) ON DELETE SET NULL;

ALTER TABLE franchise_locations
  ADD COLUMN IF NOT EXISTS candidate_location_id UUID
    REFERENCES franchise_candidate_locations(id) ON DELETE SET NULL;

-- One candidate promotes to at most one location, enforced in the DB
-- so a concurrent double promotion cannot mint two locations.
CREATE UNIQUE INDEX IF NOT EXISTS idx_franchise_locations_candidate_unique
  ON franchise_locations(candidate_location_id)
  WHERE candidate_location_id IS NOT NULL;
