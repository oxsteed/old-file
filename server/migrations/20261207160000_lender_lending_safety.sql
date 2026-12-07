-- Lender lending safety (Slice D, D-1575..D-1578). Additive and idempotent.
--
-- D-1575 (#41): agreement signing evidence.
-- D-1576 (#45): payout sweep failure records.
-- D-1577 (#47): transfer confirmation columns on payout releases and withdrawals.

-- ── D-1575: agreement evidence ─────────────────────────────────────────────
ALTER TABLE lender_profiles
  ADD COLUMN IF NOT EXISTS agreement_document_hash CHAR(64),
  ADD COLUMN IF NOT EXISTS agreement_ip TEXT,
  ADD COLUMN IF NOT EXISTS agreement_user_agent TEXT;
CREATE TABLE IF NOT EXISTS lender_agreement_signatures (
  id                BIGSERIAL PRIMARY KEY,
  user_id           UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  agreement_version VARCHAR(64) NOT NULL,
  document_hash     CHAR(64) NOT NULL,
  ip_address        TEXT,
  user_agent        TEXT,
  signed_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_lender_agreement_signatures_user
  ON lender_agreement_signatures (user_id, signed_at DESC);

-- ── D-1576: payout sweep failures ──────────────────────────────────────────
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

-- ── D-1577: transfer confirmation ─────────────────────────────────────────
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
