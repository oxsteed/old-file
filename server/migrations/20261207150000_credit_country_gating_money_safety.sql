-- Credit, Restaurant Credit and Lending: country access, invite gating and
-- money safety (D-1466..D-1490). Additive and idempotent.

-- ── 1. Country access per feature (D-1466) ──────────────────────────────────
-- An empty list means "everywhere" (the default). Codes are ISO-3166 alpha-2.
CREATE TABLE IF NOT EXISTS platform_feature_countries (
  feature_key TEXT PRIMARY KEY REFERENCES platform_features(key) ON DELETE CASCADE,
  countries   TEXT[] NOT NULL DEFAULT '{}',
  updated_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT platform_feature_countries_codes
    CHECK (array_to_string(countries, ',') ~ '^([A-Z]{2}(,[A-Z]{2})*)?$')
);

-- ── 2. Verified country inputs (D-1467) ──────────────────────────────────────
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS didit_document_country CHAR(2);
ALTER TABLE identity_verifications
  ADD COLUMN IF NOT EXISTS document_country CHAR(2);

-- ── 3. Per-person country exceptions (D-1468) ────────────────────────────────
CREATE TABLE IF NOT EXISTS platform_country_exceptions (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id                  UUID REFERENCES users(id) ON DELETE CASCADE,
  email                    TEXT,
  feature_key              TEXT NOT NULL REFERENCES platform_features(key) ON DELETE CASCADE,
  reason                   TEXT NOT NULL CHECK (length(btrim(reason)) >= 3),
  source                   TEXT NOT NULL DEFAULT 'admin' CHECK (source IN ('invite', 'grant', 'admin')),
  source_id                UUID,
  expires_at               TIMESTAMPTZ,
  status                   TEXT NOT NULL DEFAULT 'pending'
                             CHECK (status IN ('pending', 'active', 'rejected', 'revoked')),
  requires_second_approval BOOLEAN NOT NULL DEFAULT FALSE,
  requested_by             UUID NOT NULL REFERENCES users(id),
  approved_by              UUID REFERENCES users(id),
  approved_at              TIMESTAMPTZ,
  decision_note            TEXT,
  revoked_by               UUID REFERENCES users(id),
  revoked_at               TIMESTAMPTZ,
  revoke_reason            TEXT,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT platform_country_exceptions_subject CHECK (user_id IS NOT NULL OR email IS NOT NULL),
  CONSTRAINT platform_country_exceptions_maker_checker
    CHECK (approved_by IS NULL OR requires_second_approval = FALSE OR approved_by <> requested_by)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_country_exception_open_user
  ON platform_country_exceptions (user_id, feature_key)
  WHERE status IN ('pending', 'active') AND user_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_country_exception_open_email
  ON platform_country_exceptions (lower(email), feature_key)
  WHERE status IN ('pending', 'active') AND user_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_country_exceptions_status
  ON platform_country_exceptions (status, created_at DESC);

-- ── 4. Expiring grants (D-1471: pilot env lists become grants) ───────────────
ALTER TABLE platform_feature_grants
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ;
ALTER TABLE platform_feature_grants
  DROP CONSTRAINT IF EXISTS platform_feature_grants_source_check;
ALTER TABLE platform_feature_grants
  ADD CONSTRAINT platform_feature_grants_source_check
  CHECK (source IN ('invite', 'request', 'admin', 'sector_invite', 'pilot', 'bundle'));
CREATE INDEX IF NOT EXISTS idx_platform_feature_grants_expiry
  ON platform_feature_grants (expires_at)
  WHERE revoked_at IS NULL AND expires_at IS NOT NULL;

-- ── 5. Partial kill switches (D-1474) ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS oxsteed_credit_direction_freezes (
  id           BIGSERIAL PRIMARY KEY,
  direction    TEXT NOT NULL CHECK (direction IN ('money_in', 'cash_out')),
  reason       TEXT NOT NULL CHECK (length(btrim(reason)) >= 3),
  frozen_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  frozen_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  cleared_by   UUID REFERENCES users(id) ON DELETE SET NULL,
  cleared_at   TIMESTAMPTZ,
  clear_reason TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_credit_direction_freeze_open
  ON oxsteed_credit_direction_freezes (direction) WHERE cleared_at IS NULL;

-- ── 6. Top-ups: bank (ACH) processing state and saved methods (D-1475..77) ───
ALTER TABLE oxsteed_credit_topups DROP CONSTRAINT IF EXISTS oxsteed_credit_topups_status_check;
ALTER TABLE oxsteed_credit_topups
  ADD CONSTRAINT oxsteed_credit_topups_status_check
  CHECK (status IN ('pending', 'processing', 'completed', 'failed', 'requires_attention'));
ALTER TABLE oxsteed_credit_topups
  ADD COLUMN IF NOT EXISTS payment_method_type VARCHAR(32),
  ADD COLUMN IF NOT EXISTS processing_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS failure_code VARCHAR(64),
  ADD COLUMN IF NOT EXISTS saved_payment_method_id BIGINT;

ALTER TABLE restaurant_topups DROP CONSTRAINT IF EXISTS restaurant_topups_status_check;
ALTER TABLE restaurant_topups
  ADD CONSTRAINT restaurant_topups_status_check
  CHECK (status IN ('pending', 'processing', 'succeeded', 'failed', 'canceled', 'requires_attention', 'clawed_back'));
ALTER TABLE restaurant_topups
  ADD COLUMN IF NOT EXISTS payment_method_type VARCHAR(32),
  ADD COLUMN IF NOT EXISTS processing_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS failure_code VARCHAR(80);

CREATE TABLE IF NOT EXISTS credit_stripe_customers (
  user_id            UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  stripe_customer_id VARCHAR(255) NOT NULL UNIQUE,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS credit_saved_payment_methods (
  id                       BIGSERIAL PRIMARY KEY,
  user_id                  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  stripe_customer_id       VARCHAR(255) NOT NULL,
  stripe_payment_method_id VARCHAR(255) NOT NULL UNIQUE,
  method_type              VARCHAR(32) NOT NULL CHECK (method_type IN ('card', 'us_bank_account')),
  brand                    VARCHAR(40),
  last4                    VARCHAR(4),
  bank_name                VARCHAR(120),
  exp_month                SMALLINT,
  exp_year                 SMALLINT,
  stripe_mandate_id        VARCHAR(255),
  created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  removed_at               TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_credit_saved_methods_user
  ON credit_saved_payment_methods (user_id) WHERE removed_at IS NULL;

-- ── 7. Restaurant Credit load policy and private proof uploads (D-1478..80) ──
ALTER TABLE food_restaurants
  ADD COLUMN IF NOT EXISTS credit_load_policy TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE food_restaurants DROP CONSTRAINT IF EXISTS food_restaurants_credit_load_policy_check;
ALTER TABLE food_restaurants
  ADD CONSTRAINT food_restaurants_credit_load_policy_check
  CHECK (credit_load_policy IN ('manual', 'card', 'both'));
-- Restaurants already approved for card top-ups keep both paths.
UPDATE food_restaurants r
   SET credit_load_policy = 'both'
  FROM restaurant_topup_eligibility e
 WHERE e.restaurant_id = r.id AND e.status = 'approved' AND r.credit_load_policy = 'manual';

CREATE TABLE IF NOT EXISTS food_wallet_load_proofs (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  restaurant_id BIGINT NOT NULL REFERENCES food_restaurants(id) ON DELETE CASCADE,
  customer_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  storage_key   TEXT NOT NULL,
  mime_type     VARCHAR(80) NOT NULL,
  size_bytes    INTEGER NOT NULL CHECK (size_bytes > 0),
  file_name     VARCHAR(200),
  sha256        CHAR(64) NOT NULL,
  request_id    BIGINT REFERENCES food_customer_wallet_load_requests(id) ON DELETE SET NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_food_wallet_load_proofs_owner
  ON food_wallet_load_proofs (customer_id, restaurant_id, created_at DESC);
ALTER TABLE food_customer_wallet_load_requests
  ADD COLUMN IF NOT EXISTS proof_upload_id UUID;

-- ── 8. Lender agreement evidence (D-1483) ────────────────────────────────────
ALTER TABLE lender_profiles
  ADD COLUMN IF NOT EXISTS agreement_document_hash CHAR(64),
  ADD COLUMN IF NOT EXISTS agreement_ip TEXT,
  ADD COLUMN IF NOT EXISTS agreement_user_agent TEXT;
CREATE TABLE IF NOT EXISTS lender_agreement_signatures (
  id               BIGSERIAL PRIMARY KEY,
  user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  agreement_version VARCHAR(64) NOT NULL,
  document_hash    CHAR(64) NOT NULL,
  ip_address       TEXT,
  user_agent       TEXT,
  signed_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_lender_agreement_signatures_user
  ON lender_agreement_signatures (user_id, signed_at DESC);

-- ── 9. Lender payout sweep failures and transfer confirmation (D-1484..85) ───
CREATE TABLE IF NOT EXISTS lender_payout_sweep_failures (
  id                  BIGSERIAL PRIMARY KEY,
  scheduled_payout_id UUID NOT NULL,
  error_code          VARCHAR(80) NOT NULL,
  error_message       TEXT,
  attempts            INTEGER NOT NULL DEFAULT 1,
  first_failed_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_failed_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at         TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_lender_payout_sweep_failure_open
  ON lender_payout_sweep_failures (scheduled_payout_id) WHERE resolved_at IS NULL;

ALTER TABLE lender_payout_releases
  ADD COLUMN IF NOT EXISTS transfer_status VARCHAR(24),
  ADD COLUMN IF NOT EXISTS transfer_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS transfer_reversed_at TIMESTAMPTZ;
ALTER TABLE lender_withdrawal_requests
  ADD COLUMN IF NOT EXISTS transfer_status VARCHAR(24),
  ADD COLUMN IF NOT EXISTS transfer_confirmed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS transfer_reversed_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_lender_withdrawals_stripe_transfer
  ON lender_withdrawal_requests (stripe_transfer_id) WHERE stripe_transfer_id IS NOT NULL;
