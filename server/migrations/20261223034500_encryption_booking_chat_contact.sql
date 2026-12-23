-- Encryption booking/chat/contact slice (spec 6.2/6.5/7, D-2860..D-2862):
-- booking recipient/status/sponsor links and chat agreement tokens are
-- stored only as v1.<sha256(domain:token)> through
-- server/security/bearerTokens.js. The plaintext is shown once at
-- issuance, replacement, renewal, sponsor invite, or alternate
-- delivery; account parties and chat participants use authenticated
-- access instead of reading a usable link back, and internal
-- notifications/markers/cards carry no token. Legacy plaintext rows
-- dual-read (candidate lookup / in-memory compare) until the plaintext
-- sweeper converts them in place guarded on the exact old value.
--
-- Alternate link delivery mints its own credential on
-- booking_link_deliveries (token + revoked_at) instead of copying the
-- booking's role token, so delivery never reads a stored link back and
-- renewal/replacement/removal revokes deliveries with the role link.
--
-- booking_link_update_emails.email moves to email_encrypted (contact
-- DEK, AAD bound to booking_id) + email_blind_index (HMAC contact-email
-- purpose). The legacy email column becomes nullable dual-read debt:
-- new writes store NULL there, the sweeper converts and nulls legacy
-- rows, and a later checkpoint drops it after the zero-plaintext
-- proof. Dedupe moves to the blind index; the old unique constraint
-- stays harmless for legacy rows (NULLs never conflict).
--
-- users gains email_blind_index / phone_blind_index (HMAC contact
-- purposes), populated by the main account writers, dual-read by login
-- and booking contact resolution, backfilled by the sweeper.
-- users.email/phone plaintext stays named phase2-contact debt until
-- the full dual-read cutover.
--
-- This migration backfills nothing: hashing/encrypting/indexing legacy
-- rows is a sweep, never schema DDL. It only widens columns whose old
-- width assumed plaintext and adds the new storage columns/indexes.

ALTER TABLE public.booking_requests
  ALTER COLUMN recipient_token TYPE VARCHAR(80),
  ALTER COLUMN status_token TYPE VARCHAR(80);
ALTER TABLE public.booking_sponsorships
  ALTER COLUMN invite_token TYPE VARCHAR(80);
ALTER TABLE public.chat_agreements
  ALTER COLUMN token TYPE VARCHAR(80);

ALTER TABLE public.booking_link_deliveries
  ADD COLUMN IF NOT EXISTS token VARCHAR(80),
  ADD COLUMN IF NOT EXISTS revoked_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS delivered_to_email_blind_index TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS idx_booking_link_deliveries_token
  ON public.booking_link_deliveries (token) WHERE token IS NOT NULL;

ALTER TABLE public.booking_link_update_emails
  ADD COLUMN IF NOT EXISTS email_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS email_blind_index TEXT,
  ALTER COLUMN email DROP NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_booking_link_update_emails_blind
  ON public.booking_link_update_emails (booking_id, link_kind, email_blind_index)
  WHERE email_blind_index IS NOT NULL;

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS email_blind_index TEXT,
  ADD COLUMN IF NOT EXISTS phone_blind_index TEXT;
CREATE INDEX IF NOT EXISTS idx_users_email_blind_index
  ON public.users (email_blind_index) WHERE email_blind_index IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_users_phone_blind_index
  ON public.users (phone_blind_index) WHERE phone_blind_index IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'booking_link_update_emails_blind_index_hex'
      AND conrelid = 'public.booking_link_update_emails'::regclass
  ) THEN
    ALTER TABLE public.booking_link_update_emails
      ADD CONSTRAINT booking_link_update_emails_blind_index_hex
      CHECK (email_blind_index IS NULL OR email_blind_index ~ '^[a-f0-9]{64}$');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'booking_link_deliveries_email_blind_index_hex'
      AND conrelid = 'public.booking_link_deliveries'::regclass
  ) THEN
    ALTER TABLE public.booking_link_deliveries
      ADD CONSTRAINT booking_link_deliveries_email_blind_index_hex
      CHECK (delivered_to_email_blind_index IS NULL
        OR delivered_to_email_blind_index ~ '^[a-f0-9]{64}$');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'users_email_blind_index_hex'
      AND conrelid = 'public.users'::regclass
  ) THEN
    ALTER TABLE public.users
      ADD CONSTRAINT users_email_blind_index_hex
      CHECK (email_blind_index IS NULL OR email_blind_index ~ '^[a-f0-9]{64}$');
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'users_phone_blind_index_hex'
      AND conrelid = 'public.users'::regclass
  ) THEN
    ALTER TABLE public.users
      ADD CONSTRAINT users_phone_blind_index_hex
      CHECK (phone_blind_index IS NULL OR phone_blind_index ~ '^[a-f0-9]{64}$');
  END IF;
END $$;

COMMENT ON COLUMN public.booking_requests.recipient_token IS
  'Stored bearer-token hash v1.<sha256> (D-2860); plaintext shown once at create/replace/renew, account recipient uses authenticated access, legacy plaintext dual-read until swept.';
COMMENT ON COLUMN public.booking_requests.status_token IS
  'Stored bearer-token hash v1.<sha256> (D-2860); plaintext shown once at create/replace/renew, account site contact uses authenticated access, legacy plaintext dual-read until swept.';
COMMENT ON COLUMN public.booking_sponsorships.invite_token IS
  'Stored bearer-token hash v1.<sha256> (D-2860); plaintext shown once at invite and emailed to the sponsor, legacy plaintext dual-read until swept.';
COMMENT ON COLUMN public.booking_link_deliveries.token IS
  'Stored bearer-token hash v1.<sha256> (D-2860); alternate-delivery credential shown once at delivery, revoked with the role link.';
COMMENT ON COLUMN public.chat_agreements.token IS
  'Stored bearer-token hash v1.<sha256> (D-2861); markers and cards carry no token, participant/guest access is the read path, legacy plaintext dual-read until swept.';
COMMENT ON COLUMN public.booking_link_update_emails.email_encrypted IS
  'v2 envelope ciphertext of the update email (D-2862), contact DEK, AAD bound to booking_id.';
COMMENT ON COLUMN public.booking_link_update_emails.email_blind_index IS
  'HMAC blind index (contact-email purpose) for dedupe/removal without reading plaintext (D-2862).';
COMMENT ON COLUMN public.booking_link_deliveries.delivered_to_email_blind_index IS
  'HMAC blind index (contact-email purpose) proving the delivery address without storing it (D-2862); delivered_to_email plaintext is legacy debt the sweeper nulls.';
COMMENT ON COLUMN public.users.email_blind_index IS
  'HMAC blind index (contact-email purpose) for login/contact lookup (D-2862); plaintext email stays named phase2-contact debt.';
COMMENT ON COLUMN public.users.phone_blind_index IS
  'HMAC blind index (contact-phone purpose) for phone lookup (D-2862); plaintext phone stays named phase2-contact debt.';
