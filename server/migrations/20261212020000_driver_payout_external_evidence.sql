-- ADMIN-B3 (Emile approved 2026-12-11): verified non-Stripe evidence
-- path for driver payouts paid outside Stripe (bank transfer, Venmo,
-- other). Until now a payout could only be marked paid with a Stripe
-- transfer id verified against Stripe, so a driver actually paid by
-- bank or Venmo could never be closed honestly.
--
-- This table records evidence of a payment already made outside the
-- platform; it moves no money. One operator records the destination
-- label and the external reference, and a second, distinct operator
-- must attest before the payout flips to paid (fails closed: no
-- attestation, no close; the attestor can never be the recorder, also
-- enforced by CHECK below). Destination is a label only (Venmo handle,
-- bank name plus last 4); full account numbers are refused by the
-- application and must never be stored here.
--
-- Additive and idempotent.
CREATE TABLE IF NOT EXISTS delivery_driver_payout_external_evidence (
  id BIGSERIAL PRIMARY KEY,
  payout_id BIGINT NOT NULL REFERENCES delivery_driver_payouts(id) ON DELETE CASCADE,
  method VARCHAR(24) NOT NULL CHECK (method IN ('bank', 'venmo', 'other')),
  destination VARCHAR(200) NOT NULL CHECK (btrim(destination) <> ''),
  reference VARCHAR(200) NOT NULL CHECK (btrim(reference) <> ''),
  note TEXT,
  status VARCHAR(24) NOT NULL DEFAULT 'pending_attestation'
    CHECK (status IN ('pending_attestation', 'attested', 'withdrawn')),
  recorded_by_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  attested_by_user_id UUID REFERENCES users(id) ON DELETE RESTRICT,
  attested_at TIMESTAMPTZ,
  withdrawn_by_user_id UUID REFERENCES users(id) ON DELETE RESTRICT,
  withdrawn_at TIMESTAMPTZ,
  CONSTRAINT delivery_driver_payout_external_evidence_attestor_ck CHECK (
    (status = 'attested' AND attested_by_user_id IS NOT NULL
      AND attested_by_user_id <> recorded_by_user_id AND attested_at IS NOT NULL)
    OR (status <> 'attested' AND attested_by_user_id IS NULL)
  )
);

-- One open evidence record per payout: a second recorder cannot stack a
-- competing claim while one awaits attestation (withdraw first).
CREATE UNIQUE INDEX IF NOT EXISTS idx_driver_payout_external_evidence_pending
  ON delivery_driver_payout_external_evidence (payout_id)
  WHERE status = 'pending_attestation';

-- One external reference pays one payout, mirroring the payment_reference
-- uniqueness on the payout row itself. Withdrawn evidence frees the
-- reference so a corrected record can be filed.
CREATE UNIQUE INDEX IF NOT EXISTS idx_driver_payout_external_evidence_reference
  ON delivery_driver_payout_external_evidence (reference)
  WHERE status IN ('pending_attestation', 'attested');

CREATE INDEX IF NOT EXISTS idx_driver_payout_external_evidence_payout
  ON delivery_driver_payout_external_evidence (payout_id, recorded_at DESC);
