-- INERT design for additive prerequisite release (not in migrations).
-- No sweep, no source activation. NULL is unclassified.
ALTER TABLE users ADD COLUMN IF NOT EXISTS contact_phone_us_shape BOOLEAN;
CREATE OR REPLACE FUNCTION users_canonical_phone_shape(p_phone TEXT)
RETURNS BOOLEAN LANGUAGE SQL IMMUTABLE AS $$
  SELECT regexp_replace(COALESCE(p_phone,''),'[^0-9+]','','g') ~ '^\+1[0-9]{10}$'
$$;
CREATE OR REPLACE FUNCTION derive_users_canonical_phone_shape()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.contact_phone_us_shape:=users_canonical_phone_shape(NEW.phone);
  RETURN NEW;
END $$;
CREATE TRIGGER trg_users_canonical_phone_shape
  BEFORE INSERT OR UPDATE OF id,phone,contact_phone_us_shape ON users
  FOR EACH ROW EXECUTE FUNCTION derive_users_canonical_phone_shape();
-- A separately authorized bounded owner backfill would set this marker only
-- for exact locked/CAS legacy rows and verify full equality before cutover.
-- Do not use country_confirmed as a proxy; it preserves historical evidence.
