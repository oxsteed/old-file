-- INERT DESIGN PROTOTYPE. Do not copy into server/migrations or run on live DB.
-- Test only against a disposable synthetic metadata-only schema.
-- The owner must first add/verify the phone shape marker under the legacy
-- plaintext bridge and drain old writers. No drop or activation is here.

-- Exact prior country evidence from migration 908 except phone-shape is
-- a verified canonical-writer-derived operational boolean. A nullable
-- unclassified marker cannot establish US address evidence.
CREATE OR REPLACE FUNCTION users_us_address_evidence_metadata(p_country TEXT,p_phone_us_shape BOOLEAN,p_zip TEXT,p_state TEXT)
RETURNS BOOLEAN LANGUAGE SQL IMMUTABLE AS $$
  SELECT upper(btrim(COALESCE(p_country,'')))='US'
     AND p_phone_us_shape IS TRUE
     AND btrim(COALESCE(p_zip,'')) ~ '^[0-9]{5}(-[0-9]{4})?$'
     AND upper(btrim(COALESCE(p_state,''))) = ANY (ARRAY[
       'AL','AK','AZ','AR','CA','CO','CT','DE','DC','FL','GA','HI','ID','IL','IN','IA','KS','KY','LA','ME','MD',
       'MA','MI','MN','MS','MO','MT','NE','NV','NH','NJ','NM','NY','NC','ND','OH','OK','OR','PA','RI','SC','SD',
       'TN','TX','UT','VT','VA','WA','WV','WI','WY','PR','GU','VI','AS','MP'])
$$;
CREATE OR REPLACE FUNCTION users_country_confirmation_metadata() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' AND NEW.country IS DISTINCT FROM OLD.country THEN
    NEW.country_confirmed:=TRUE;
    NEW.country_confirmed_at:=NOW();
    NEW.country_confirmation_source:='changed';
  ELSIF NOT COALESCE(NEW.country_confirmed,FALSE) THEN
    IF upper(btrim(COALESCE(NEW.country,''))) NOT IN ('','US') THEN
      NEW.country_confirmed:=TRUE;
      NEW.country_confirmed_at:=NOW();
      NEW.country_confirmation_source:='non_default';
    ELSIF users_us_address_evidence_metadata(NEW.country,NEW.contact_phone_us_shape,NEW.zip_code,NEW.state) THEN
      NEW.country_confirmed:=TRUE;
      NEW.country_confirmed_at:=NOW();
      NEW.country_confirmation_source:='us_address_evidence';
    END IF;
  END IF;
  RETURN NEW;
END $$;
-- Test fixture creates fresh trigger names. Later reviewed replacement must
-- retire the legacy trigger in the same controlled schema release.
CREATE TRIGGER trg_users_country_confirmation_metadata
  BEFORE INSERT OR UPDATE OF country,contact_phone_us_shape,zip_code,state ON users
  FOR EACH ROW EXECUTE FUNCTION users_country_confirmation_metadata();

-- Same normalized email under unchanged dedicated BI key has same index.
-- Ciphertext can rotate independently without invalidating verification.
-- Changing BI key requires coordinated proof/rebuild; no bypass provided here.
CREATE OR REPLACE FUNCTION require_email_verification_metadata()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.email_blind_index IS DISTINCT FROM OLD.email_blind_index THEN
    NEW.email_verified:=FALSE;
    NEW.email_verified_at:=NULL;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trigger_require_reverify_metadata
  BEFORE UPDATE OF email_blind_index ON users FOR EACH ROW
  WHEN (NEW.email_blind_index IS DISTINCT FROM OLD.email_blind_index)
  EXECUTE FUNCTION require_email_verification_metadata();

-- Cannot cryptographically verify writer-derived metadata inside PostgreSQL
-- without DEKs. Restrict direct writes; this guard enforces null consistency,
-- row binding and no independent metadata edit with unchanged identity.
CREATE OR REPLACE FUNCTION guard_users_contact_metadata() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' AND NEW.id IS DISTINCT FROM OLD.id THEN
    RAISE EXCEPTION 'users contact binding id is immutable';
  END IF;
  IF (NEW.email_encrypted IS NULL) IS DISTINCT FROM (NEW.email_blind_index IS NULL)
     OR (NEW.email_blind_index IS NULL) IS DISTINCT FROM (NEW.is_internal_contact_domain IS NULL)
     OR (NEW.phone_encrypted IS NULL) IS DISTINCT FROM (NEW.phone_blind_index IS NULL)
     OR NEW.contact_phone_us_shape IS NULL
     OR (NEW.phone_encrypted IS NULL AND NEW.contact_phone_us_shape IS TRUE)
     OR (NEW.deleted_at IS NULL AND NEW.email_encrypted IS NULL) THEN
    RAISE EXCEPTION 'users contact metadata incomplete';
  END IF;
  IF TG_OP='UPDATE' THEN
    IF NEW.email_blind_index IS NOT DISTINCT FROM OLD.email_blind_index
       AND NEW.is_internal_contact_domain IS DISTINCT FROM OLD.is_internal_contact_domain THEN
      RAISE EXCEPTION 'independent internal contact classification change';
    END IF;
    -- Phone BI normalizes formatting; two canonical strings with the same
    -- index can differ in exact legacy phone-shape semantics. A real phone
    -- rewrite has new authenticated ciphertext even if its BI is unchanged.
    IF NEW.phone_encrypted IS NOT DISTINCT FROM OLD.phone_encrypted
       AND NEW.contact_phone_us_shape IS DISTINCT FROM OLD.contact_phone_us_shape THEN
      RAISE EXCEPTION 'independent phone evidence change';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_users_contact_metadata_guard
  BEFORE INSERT OR UPDATE OF id,email_encrypted,email_blind_index,is_internal_contact_domain,
    phone_encrypted,phone_blind_index,contact_phone_us_shape,deleted_at ON users
  FOR EACH ROW EXECUTE FUNCTION guard_users_contact_metadata();

-- Metadata-only view design. Exact existing tier arithmetic; removing a
-- projected column changes view contract, so do not CREATE OR REPLACE old
-- view in place. Verify consumers/owner/ACLs and dependency RESTRICT before
-- any reviewed replacement; never CASCADE and never expose encrypted IDs.
CREATE VIEW user_effective_tier_metadata_preview AS
SELECT id,role,membership_tier,trial_ends_at,didit_status,didit_verified_at,
  CASE WHEN membership_tier='pro' THEN 'pro'
       WHEN trial_ends_at IS NOT NULL AND trial_ends_at>NOW() THEN 'pro'
       ELSE COALESCE(membership_tier,'free') END AS effective_tier,
  CASE WHEN trial_ends_at IS NOT NULL AND trial_ends_at>NOW()
      AND (membership_tier IS NULL OR membership_tier!='pro') THEN TRUE ELSE FALSE END AS is_trial_active,
  CASE WHEN trial_ends_at IS NOT NULL AND trial_ends_at>NOW()
      THEN GREATEST(0,EXTRACT(DAY FROM (trial_ends_at-NOW()))::INT) ELSE 0 END AS trial_days_left
FROM users;
