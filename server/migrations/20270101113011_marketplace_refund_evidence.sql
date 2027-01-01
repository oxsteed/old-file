-- Outside-payment reconciliation: evidence only, never a provider transaction.
-- Bind the exact existing refund request, confirmed manual payment, payer,
-- original payee, amount/currency. No raw receipt or bank account details.
BEGIN;
ALTER TABLE marketplace_transaction_refunds
  ADD COLUMN IF NOT EXISTS cancellation_requested BOOLEAN NOT NULL DEFAULT FALSE;
CREATE TABLE IF NOT EXISTS marketplace_manual_refund_evidence (
  refund_id BIGINT PRIMARY KEY REFERENCES marketplace_transaction_refunds(id) ON DELETE RESTRICT,
  manual_payment_id BIGINT NOT NULL REFERENCES marketplace_manual_payments(id) ON DELETE RESTRICT,
  payer_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  payee_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  amount_minor BIGINT NOT NULL CHECK(amount_minor>0),
  currency_code CHAR(3) NOT NULL CHECK(currency_code='USD'),
  evidence_fingerprint CHAR(64) UNIQUE CHECK(evidence_fingerprint IS NULL OR evidence_fingerprint ~ '^[a-f0-9]{64}$'),
  merchant_attested_at TIMESTAMPTZ,
  payer_confirmed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK(payer_id<>payee_id),
  CHECK((evidence_fingerprint IS NULL)=(merchant_attested_at IS NULL)),
  CHECK(payer_confirmed_at IS NULL OR merchant_attested_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS marketplace_manual_refund_payer_idx ON marketplace_manual_refund_evidence(payer_id,created_at DESC);
CREATE INDEX IF NOT EXISTS marketplace_manual_refund_payee_idx ON marketplace_manual_refund_evidence(payee_id,created_at DESC);
COMMIT;
