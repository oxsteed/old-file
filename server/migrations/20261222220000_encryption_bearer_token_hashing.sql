-- Encryption usable-secrets slice (spec 6.5 + 6.2/7, D-2640..D-2643):
-- bearer tokens are stored only as v1.<sha256(domain:token)> through
-- server/security/bearerTokens.js; the plaintext is shown once to its
-- holder. Legacy plaintext rows dual-read (candidate lookup) until the
-- plaintext sweeper converts them in place guarded on the exact old
-- value. This migration backfills nothing: hashing legacy rows is a
-- sweep, never schema DDL. It only widens columns whose old width
-- assumed a 64-char plaintext token, relaxes the learner link length
-- checks to the stored-hash shape, and adds pending-registration
-- contact blind indexes (HMAC, utils/blindIndex) so resume/dedupe can
-- resolve without reading the plaintext email/phone columns, which
-- stay named phase2-contact debt until field encryption lands.

ALTER TABLE public.pending_registrations
  ALTER COLUMN token TYPE VARCHAR(80);
ALTER TABLE public.business_invite_tokens
  ALTER COLUMN token TYPE VARCHAR(80);
ALTER TABLE public.sms_opt_in_tokens
  ALTER COLUMN token TYPE VARCHAR(80);

ALTER TABLE public.pending_registrations
  ADD COLUMN IF NOT EXISTS email_blind_index TEXT,
  ADD COLUMN IF NOT EXISTS phone_blind_index TEXT;

CREATE INDEX IF NOT EXISTS idx_pending_registrations_email_blind_index
  ON public.pending_registrations (email_blind_index)
  WHERE email_blind_index IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_pending_registrations_phone_blind_index
  ON public.pending_registrations (phone_blind_index)
  WHERE phone_blind_index IS NOT NULL;

DO $$
DECLARE
  target_table TEXT;
  constraint_row RECORD;
BEGIN
  FOREACH target_table IN ARRAY ARRAY['learner_portfolio_links', 'learner_application_result_links']
  LOOP
    FOR constraint_row IN
      SELECT conname
        FROM pg_constraint
       WHERE conrelid = ('public.' || target_table)::regclass
         AND contype = 'c'
         AND pg_get_constraintdef(oid) LIKE '%char_length(token)%'
    LOOP
      EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', target_table, constraint_row.conname);
    END LOOP;
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
       WHERE conname = target_table || '_token_stored_shape'
         AND conrelid = ('public.' || target_table)::regclass
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (token ~ %L)',
        target_table,
        target_table || '_token_stored_shape',
        '^(v1\.)?[0-9a-f]{64}$'
      );
    END IF;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'pending_registrations_email_blind_index_hex'
       AND conrelid = 'public.pending_registrations'::regclass
  ) THEN
    ALTER TABLE public.pending_registrations
      ADD CONSTRAINT pending_registrations_email_blind_index_hex
      CHECK (email_blind_index IS NULL OR email_blind_index ~ '^[0-9a-f]{64}$');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'pending_registrations_phone_blind_index_hex'
       AND conrelid = 'public.pending_registrations'::regclass
  ) THEN
    ALTER TABLE public.pending_registrations
      ADD CONSTRAINT pending_registrations_phone_blind_index_hex
      CHECK (phone_blind_index IS NULL OR phone_blind_index ~ '^[0-9a-f]{64}$');
  END IF;
END $$;

COMMENT ON COLUMN public.pending_registrations.token IS
  'Stored bearer-token hash v1.<sha256> (D-2640); plaintext shown once at issuance, legacy plaintext dual-read until swept.';
COMMENT ON COLUMN public.pending_registrations.email_blind_index IS
  'HMAC blind index (contact-email purpose) for resume/dedupe lookup without reading plaintext email (D-2642).';
COMMENT ON COLUMN public.pending_registrations.phone_blind_index IS
  'HMAC blind index (contact-phone purpose) for lookup without reading plaintext phone (D-2642).';
COMMENT ON COLUMN public.business_invite_tokens.token IS
  'Stored bearer-token hash v1.<sha256> (D-2640); plaintext shown once at creation, never listed.';
COMMENT ON COLUMN public.users.email_verify_token IS
  'Stored bearer-token hash v1.<sha256> (D-2640); legacy plaintext dual-read until swept or consumed.';
COMMENT ON COLUMN public.sms_opt_in_tokens.token IS
  'HMAC hash of the 6-digit opt-in code (D-2641); never a bare hash of a low-entropy code.';
