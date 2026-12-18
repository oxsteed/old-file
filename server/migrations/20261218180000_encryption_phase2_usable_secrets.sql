-- Encryption Phase 2 checkpoint 2A (spec 6.5): usable secrets.
--
-- 1. Stripe PaymentIntent client secrets are never warehoused: existing
--    values are nulled and a CHECK constraint makes re-storage
--    impossible. Checkout resume re-fetches the secret from Stripe by
--    PaymentIntent id (money paths fail closed on an unusable intent).
-- 2. business_advanced_settings.api_webhook_secret has no reader or
--    writer in the codebase; stored values are nulled and re-storage is
--    CHECK-blocked instead of encrypting a dead secret.
-- 3. Mobile push tokens move to token_encrypted (v2 envelope, AAD bound
--    to the owning user) plus token_hash for lookup/dedupe. The legacy
--    plaintext token column stays dual-read until the plaintext sweeper
--    converts every row and nulls it; a later checkpoint drops it once
--    the zero-plaintext proof holds in production.
-- 4. Business integration auth tokens widen to TEXT so v2 ciphertext
--    (longer than the plaintext) always fits when the sweeper converts
--    legacy rows in place.
-- 5. CCPA exports: content is stored as v2 ciphertext by the writer;
--    legacy plaintext rows dual-read until swept or deleted at 7 days.

UPDATE marketplace_transactions SET client_secret = NULL
 WHERE client_secret IS NOT NULL;
UPDATE logistics_payment_attempts SET stripe_client_secret = NULL
 WHERE stripe_client_secret IS NOT NULL;
UPDATE business_advanced_settings SET api_webhook_secret = NULL
 WHERE api_webhook_secret IS NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'marketplace_transactions_client_secret_never_stored'
       AND conrelid = 'public.marketplace_transactions'::regclass
  ) THEN
    ALTER TABLE public.marketplace_transactions
      ADD CONSTRAINT marketplace_transactions_client_secret_never_stored
      CHECK (client_secret IS NULL);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'logistics_attempts_client_secret_never_stored'
       AND conrelid = 'public.logistics_payment_attempts'::regclass
  ) THEN
    ALTER TABLE public.logistics_payment_attempts
      ADD CONSTRAINT logistics_attempts_client_secret_never_stored
      CHECK (stripe_client_secret IS NULL);
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'business_advanced_api_webhook_secret_never_stored'
       AND conrelid = 'public.business_advanced_settings'::regclass
  ) THEN
    ALTER TABLE public.business_advanced_settings
      ADD CONSTRAINT business_advanced_api_webhook_secret_never_stored
      CHECK (api_webhook_secret IS NULL);
  END IF;
END $$;

ALTER TABLE public.mobile_push_tokens
  ADD COLUMN IF NOT EXISTS token_encrypted TEXT,
  ADD COLUMN IF NOT EXISTS token_hash TEXT;
ALTER TABLE public.mobile_push_tokens ALTER COLUMN token DROP NOT NULL;
UPDATE public.mobile_push_tokens
   SET token_hash = encode(sha256(convert_to(token, 'UTF8')), 'hex')
 WHERE token IS NOT NULL AND token_hash IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_mobile_push_tokens_token_hash
  ON public.mobile_push_tokens (token_hash) WHERE token_hash IS NOT NULL;

ALTER TABLE public.business_integrations
  ALTER COLUMN auth_token TYPE TEXT,
  ALTER COLUMN auth_refresh_token TYPE TEXT;

CREATE INDEX IF NOT EXISTS idx_ccpa_data_exports_created_at
  ON public.ccpa_data_exports (created_at);
