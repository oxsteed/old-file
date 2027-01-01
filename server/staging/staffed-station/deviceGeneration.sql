-- Staged successor only. Never installed or backfilled by the app runner.
-- A new reviewed binding is pinned to the exact canonical credential.
-- Old bindings lacking proof cannot acquire it opportunistically.
CREATE TABLE staffed_station.binding_generations (
  binding_id uuid PRIMARY KEY REFERENCES staffed_station.bindings(id),
  credential_fingerprint text NOT NULL CHECK (credential_fingerprint ~ '^[0-9a-f]{64}$')
);
REVOKE ALL ON staffed_station.binding_generations FROM PUBLIC;
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON staffed_station.binding_generations
  FOR EACH STATEMENT EXECUTE FUNCTION staffed_station.immutable();
CREATE FUNCTION staffed_station.pin_device_generation() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE fingerprint text;
BEGIN
  -- check_binding already establishes exact store, role and lease with row
  -- locks; this independently refuses absent/noncanonical token evidence.
  SELECT pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(a.device_token_hash,'UTF8')),'hex')
    INTO fingerprint
    FROM public.restaurant_app_devices a
   WHERE a.id=NEW.source_device_id AND a.device_token_hash ~ '^[0-9a-f]{64}$'
     AND a.status='paired' AND a.app_key='pos'
     AND a.device_token_expires_at=NEW.source_valid_until
   FOR SHARE OF a;
  IF NOT FOUND OR fingerprint IS NULL THEN RAISE EXCEPTION 'invalid device generation'; END IF;
  INSERT INTO staffed_station.binding_generations(binding_id,credential_fingerprint)
    VALUES(NEW.id,fingerprint);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION staffed_station.pin_device_generation() FROM PUBLIC;
CREATE TRIGGER pin_device_generation AFTER INSERT ON staffed_station.bindings
  FOR EACH ROW EXECUTE FUNCTION staffed_station.pin_device_generation();
