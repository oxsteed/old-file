-- Didit money-tier routing + encrypted verification event ledger
-- (decisions 2026-12-17/18). Additive only.
--
-- OxSteed keeps its own 5-year record of every verification event:
-- result, time, document type, document country, risk and consent.
-- The sensitive detail is field-encrypted ciphertext only
-- (detail_ciphertext, purpose 'identity', registered for rotation in
-- server/security/encryptedColumns.js). There is structurally no
-- column that could hold a face template, a document image, a
-- document number, or a date of birth. retain_until is event time
-- plus 5 years; rows past it are deletion-due, never silently kept.
-- workflow_tier records which Didit workflow minted the session:
-- 'base' ($0.43) or 'money' (Money Tier AML, $0.63) for Station,
-- payout, cash-out and high-value-helper verifications.

CREATE TABLE IF NOT EXISTS verification_event_ledger (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id               UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  provider              VARCHAR(30) NOT NULL DEFAULT 'didit',
  workflow_tier         VARCHAR(10) NOT NULL DEFAULT 'base'
                        CHECK (workflow_tier IN ('base', 'money')),
  purpose               VARCHAR(60) NOT NULL DEFAULT 'base',
  result                VARCHAR(20) NOT NULL
                        CHECK (result IN ('pending', 'verified', 'declined',
                          'duplicate', 'expired', 'abandoned', 'canceled',
                          'failed', 'in_review')),
  provider_session_hash CHAR(64),
  detail_ciphertext     TEXT NOT NULL,
  event_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
  retain_until          TIMESTAMPTZ NOT NULL,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (retain_until > event_at)
);

-- One ledger event per provider session and result: webhook
-- redelivery and mint retries record the event exactly once.
CREATE UNIQUE INDEX IF NOT EXISTS uq_verification_event_ledger_session_result
  ON verification_event_ledger (provider, provider_session_hash, result)
  WHERE provider_session_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_verification_event_ledger_user
  ON verification_event_ledger (user_id, event_at DESC);
CREATE INDEX IF NOT EXISTS idx_verification_event_ledger_retention
  ON verification_event_ledger (retain_until);
