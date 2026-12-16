-- OxSteed Logistics hardening (fix round D-2280, PR #1051 review).
-- Funded escrow accounting per payer, recipient named-fee consent,
-- verified prepaid partner funding, recipient-only pickup code,
-- real driver bond reservation, two-sided custody handoffs,
-- exception resume-to-origin, cumulative storage fees, and claim
-- duplicate protection. Additive; the parcels migration is untouched.

ALTER TABLE logistics_shipments
  ADD COLUMN IF NOT EXISTS idempotency_fingerprint VARCHAR(64),
  ADD COLUMN IF NOT EXISTS recipient_fee_keys JSONB NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS recipient_fee_minor BIGINT NOT NULL DEFAULT 0
    CHECK (recipient_fee_minor >= 0),
  ADD COLUMN IF NOT EXISTS recipient_consent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS recipient_consent_minor BIGINT
    CHECK (recipient_consent_minor IS NULL OR recipient_consent_minor >= 0),
  ADD COLUMN IF NOT EXISTS sender_paid_minor BIGINT NOT NULL DEFAULT 0
    CHECK (sender_paid_minor >= 0),
  ADD COLUMN IF NOT EXISTS prepaid_funded_minor BIGINT NOT NULL DEFAULT 0
    CHECK (prepaid_funded_minor >= 0),
  ADD COLUMN IF NOT EXISTS prepaid_funded_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS prepaid_funded_by UUID
    REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS driver_bond_hold_minor BIGINT NOT NULL DEFAULT 0
    CHECK (driver_bond_hold_minor >= 0),
  ADD COLUMN IF NOT EXISTS exception_from_status VARCHAR(24)
    CHECK (exception_from_status IS NULL OR exception_from_status IN
      ('created','dropped_off','in_transit','at_dest_station','out_for_delivery')),
  ADD COLUMN IF NOT EXISTS pending_handoff VARCHAR(24)
    CHECK (pending_handoff IS NULL OR pending_handoff IN
      ('dispatch','dest_receipt','last_mile_release')),
  ADD COLUMN IF NOT EXISTS pending_handoff_by UUID
    REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS pending_handoff_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS actual_weight_grams INTEGER
    CHECK (actual_weight_grams IS NULL
      OR (actual_weight_grams > 0 AND actual_weight_grams <= 500000)),
  ADD COLUMN IF NOT EXISTS storage_fee_paid_minor BIGINT NOT NULL DEFAULT 0
    CHECK (storage_fee_paid_minor >= 0);

-- Backfill funded accounting for any rows created before this
-- migration: sender-paid escrow held the total; recipient-pays and
-- prepaid rows were never funded by the sender.
UPDATE logistics_shipments
   SET sender_paid_minor = total_minor
 WHERE payment_mode = 'credit_escrow' AND sender_paid_minor = 0
   AND escrow_state IN ('held','disputed','released');
UPDATE logistics_shipments
   SET storage_fee_paid_minor = storage_fee_minor
 WHERE storage_fee_paid = TRUE AND storage_fee_paid_minor = 0;

ALTER TABLE logistics_shipments
  DROP CONSTRAINT IF EXISTS logistics_shipments_escrow_state_check;
ALTER TABLE logistics_shipments
  ADD CONSTRAINT logistics_shipments_escrow_state_check
  CHECK (escrow_state IN ('held','pending_recipient','pending_funding',
    'prepaid','released','refunded','disputed'));

ALTER TABLE logistics_custody_events
  DROP CONSTRAINT IF EXISTS logistics_custody_events_event_type_check;
ALTER TABLE logistics_custody_events
  ADD CONSTRAINT logistics_custody_events_event_type_check
  CHECK (event_type IN ('created','intake','driver_accepted','dispatched',
    'arrived_dest','out_for_delivery','delivered','exception','returned',
    'cancelled','storage_fee_paid','claim_opened','recipient_consent',
    'prepaid_funded','handoff_pending','handoff_confirmed',
    'exception_resolved','reweighed'));

ALTER TABLE logistics_escrow_entries
  DROP CONSTRAINT IF EXISTS logistics_escrow_entries_kind_check;
ALTER TABLE logistics_escrow_entries
  ADD CONSTRAINT logistics_escrow_entries_kind_check
  CHECK (kind IN ('hold','recipient_hold','release_driver',
    'release_origin_station','release_dest_station','platform_fee',
    'insurance_pool','refund','storage_fee','claim_payout',
    'prepaid_funding','partner_refund'));

-- One open claim per parcel per kind, enforced under concurrency.
CREATE UNIQUE INDEX IF NOT EXISTS idx_parcel_claims_one_open_per_kind
  ON logistics_parcel_claims (shipment_id, kind) WHERE status = 'open';
CREATE INDEX IF NOT EXISTS idx_parcel_shipments_pending_handoff
  ON logistics_shipments (pending_handoff) WHERE pending_handoff IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_parcel_shipments_awaiting_funding
  ON logistics_shipments (created_at)
  WHERE payment_mode = 'prepaid_partner' AND prepaid_funded_minor < total_minor;
