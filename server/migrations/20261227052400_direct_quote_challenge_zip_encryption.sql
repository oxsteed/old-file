-- Source-disabled additive encryption of the stored verification challenge
-- ZIP audit value only. Current quote ZIP verification and plaintext stay
-- unchanged here; no data backfill or policy change.
ALTER TABLE direct_quote_lookup_challenges
  ADD COLUMN IF NOT EXISTS zip_code_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS zip_code_encryption_version SMALLINT;
DO $$ BEGIN
  IF NOT EXISTS(SELECT 1 FROM pg_constraint WHERE conname='direct_quote_challenge_zip_envelope_consistent'
    AND conrelid='direct_quote_lookup_challenges'::regclass) THEN
    ALTER TABLE direct_quote_lookup_challenges ADD CONSTRAINT direct_quote_challenge_zip_envelope_consistent CHECK (
      (zip_code_encrypted IS NULL AND zip_code_encryption_version IS NULL)
      OR (zip_code_encrypted IS NOT NULL AND zip_code_encryption_version IS NOT DISTINCT FROM 2)
    );
  END IF;
END $$;
CREATE OR REPLACE FUNCTION invalidate_direct_quote_challenge_zip_envelope()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.zip_code_encrypted := NULL;
  NEW.zip_code_encryption_version := NULL;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS invalidate_direct_quote_challenge_zip_on_update ON direct_quote_lookup_challenges;
CREATE TRIGGER invalidate_direct_quote_challenge_zip_on_update
BEFORE UPDATE OF id,quote_request_id,challenge_token,code_hash,zip_code ON direct_quote_lookup_challenges
FOR EACH ROW WHEN (
  OLD.id IS DISTINCT FROM NEW.id OR OLD.quote_request_id IS DISTINCT FROM NEW.quote_request_id
  OR OLD.challenge_token IS DISTINCT FROM NEW.challenge_token OR OLD.code_hash IS DISTINCT FROM NEW.code_hash
  OR OLD.zip_code IS DISTINCT FROM NEW.zip_code
)
EXECUTE FUNCTION invalidate_direct_quote_challenge_zip_envelope();
