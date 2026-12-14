-- G4R2-A2 (2026-12-14): service radius was NOT NULL DEFAULT 10, so an
-- unset radius rendered as an invented "serves up to 10 miles".
-- Nullable with no default: unset means unknown and the profile hides
-- the line. Existing rows keep their stored value (a recorded 10 may
-- be a real choice and is not rewritten).
ALTER TABLE helper_profiles
  ALTER COLUMN service_radius_miles DROP NOT NULL,
  ALTER COLUMN service_radius_miles DROP DEFAULT;
