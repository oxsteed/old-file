-- Stage operational classification for the existing user-management
-- exclusion; no production row backfill or contact read cutover is implied.
-- NULL is unclassified, and strict readers must fail closed on it.
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_internal_contact_domain BOOLEAN;

-- Exact legacy suffix predicate only. Each caller preserves its own explicit
-- placeholder ID exclusion. NULL email cannot prove non-internal.
CREATE OR REPLACE FUNCTION users_internal_system_classification(contact_email TEXT)
RETURNS BOOLEAN LANGUAGE SQL IMMUTABLE AS $$
  SELECT CASE
    WHEN contact_email IS NULL THEN NULL
    ELSE LOWER(contact_email) LIKE '%@oxsteed.internal'
  END
$$;

-- Canonical contact writers remain dual-write in leg 2. Derive the flag on
-- every new user/contact change, including direct SQL and erasure. Someone
-- attempting to set the flag directly cannot forge classification.
-- Leg 3 must replace this plaintext-dependent trigger with reviewed
-- canonical writer derivation before dropping email.
CREATE OR REPLACE FUNCTION derive_users_internal_system_classification()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.is_internal_contact_domain := users_internal_system_classification(NEW.email);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_users_internal_system_classification ON users;
CREATE TRIGGER trg_users_internal_system_classification
  BEFORE INSERT OR UPDATE OF id, email, is_internal_contact_domain ON users
  FOR EACH ROW EXECUTE FUNCTION derive_users_internal_system_classification();
