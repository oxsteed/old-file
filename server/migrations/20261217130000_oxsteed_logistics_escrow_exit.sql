-- OxSteed Logistics escrow exit and consent hardening
-- (fix round D-2281, PR #1051 re-review). Sender reweigh consent,
-- idempotent driver bond registration, paid-loss terminal status,
-- and admin escrow resolution events. Additive; prior logistics
-- migrations are untouched.

ALTER TABLE logistics_shipments
  ADD COLUMN IF NOT EXISTS sender_consent_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS sender_consent_minor BIGINT
    CHECK (sender_consent_minor IS NULL OR sender_consent_minor >= 0);

ALTER TABLE logistics_driver_profiles
  ADD COLUMN IF NOT EXISTS bond_idempotency_key VARCHAR(160),
  ADD COLUMN IF NOT EXISTS bond_idempotency_fingerprint VARCHAR(64);

-- Paid loss closes custody as lost, a terminal status beside
-- delivered, returned, and cancelled.
ALTER TABLE logistics_shipments
  DROP CONSTRAINT IF EXISTS logistics_shipments_status_check;
ALTER TABLE logistics_shipments
  ADD CONSTRAINT logistics_shipments_status_check
  CHECK (status IN ('created','dropped_off','in_transit',
    'at_dest_station','out_for_delivery','delivered','exception',
    'returned','cancelled','lost'));

ALTER TABLE logistics_custody_events
  DROP CONSTRAINT IF EXISTS logistics_custody_events_event_type_check;
ALTER TABLE logistics_custody_events
  ADD CONSTRAINT logistics_custody_events_event_type_check
  CHECK (event_type IN ('created','intake','driver_accepted',
    'dispatched','arrived_dest','out_for_delivery','delivered',
    'exception','returned','cancelled','storage_fee_paid',
    'claim_opened','recipient_consent','prepaid_funded',
    'handoff_pending','handoff_confirmed','exception_resolved',
    'reweighed','sender_consent','lost','escrow_resolved'));

CREATE INDEX IF NOT EXISTS idx_parcel_shipments_escrow_exit
  ON logistics_shipments (updated_at)
  WHERE status IN ('returned','lost') AND escrow_state = 'disputed';
