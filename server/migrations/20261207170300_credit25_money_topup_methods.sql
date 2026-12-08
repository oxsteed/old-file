-- Slice C (25-item Credit build, D-1567..D-1570): explicit Stripe methods,
-- bank (ACH) processing state and saved payment methods. Additive and
-- idempotent. The `processing` status and the new columns are required by
-- the top-up service before any bank debit can be tracked end to end.

-- ── Top-ups: bank processing state, method type, failure code ─────────────
ALTER TABLE oxsteed_credit_topups DROP CONSTRAINT IF EXISTS oxsteed_credit_topups_status_check;
ALTER TABLE oxsteed_credit_topups
  ADD CONSTRAINT oxsteed_credit_topups_status_check
  CHECK (status IN ('pending', 'processing', 'completed', 'failed', 'requires_attention'));
ALTER TABLE oxsteed_credit_topups
  ADD COLUMN IF NOT EXISTS payment_method_type VARCHAR(32),
  ADD COLUMN IF NOT EXISTS processing_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS failure_code VARCHAR(64),
  ADD COLUMN IF NOT EXISTS saved_payment_method_id BIGINT;

-- ── One Stripe Customer per member; display rows for saved methods ──────────
-- No card data ever touches OxSteed: brand/last4/bank name only, plus the
-- Stripe mandate id so later bank debits reuse the setup mandate.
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

-- A top-up charged from a saved method names the row; clearing it on
-- removal keeps history without dangling references. Guard scoped to the
-- table (conrelid) so a same-named constraint elsewhere cannot skip it.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'oxsteed_credit_topups_saved_payment_method_fk'
       AND conrelid = 'oxsteed_credit_topups'::regclass
  ) THEN
    ALTER TABLE oxsteed_credit_topups
      ADD CONSTRAINT oxsteed_credit_topups_saved_payment_method_fk
      FOREIGN KEY (saved_payment_method_id)
      REFERENCES credit_saved_payment_methods(id) ON DELETE SET NULL;
  END IF;
END $$;
