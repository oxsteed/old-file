-- OxSteed Logistics driver bond forfeiture (D-2292, superseding
-- the D-2281 limb that freed the bond reservation on every paid
-- loss). A paid loss records an explicit attribution; only a
-- driver-custody loss supported by the custody record slashes the
-- reserved bond, capped at the claim, into the insurance pool as a
-- bond_forfeiture escrow entry. Additive; prior logistics
-- migrations are untouched.

ALTER TABLE logistics_parcel_claims
  ADD COLUMN IF NOT EXISTS loss_attribution VARCHAR(24)
    CHECK (loss_attribution IS NULL OR loss_attribution IN
      ('driver_custody','station_custody','unattributed','exculpated')),
  ADD COLUMN IF NOT EXISTS bond_slash_minor BIGINT NOT NULL DEFAULT 0
    CHECK (bond_slash_minor >= 0),
  ADD COLUMN IF NOT EXISTS bond_slash_currency CHAR(3),
  ADD COLUMN IF NOT EXISTS attributed_driver_user_id UUID
    REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE logistics_escrow_entries
  DROP CONSTRAINT IF EXISTS logistics_escrow_entries_kind_check;
ALTER TABLE logistics_escrow_entries
  ADD CONSTRAINT logistics_escrow_entries_kind_check
  CHECK (kind IN ('hold','recipient_hold','release_driver',
    'release_origin_station','release_dest_station','platform_fee',
    'insurance_pool','refund','storage_fee','claim_payout',
    'prepaid_funding','partner_refund','bond_forfeiture'));

ALTER TABLE logistics_custody_events
  DROP CONSTRAINT IF EXISTS logistics_custody_events_event_type_check;
ALTER TABLE logistics_custody_events
  ADD CONSTRAINT logistics_custody_events_event_type_check
  CHECK (event_type IN ('created','intake','driver_accepted',
    'dispatched','arrived_dest','out_for_delivery','delivered',
    'exception','returned','cancelled','storage_fee_paid',
    'claim_opened','recipient_consent','prepaid_funded',
    'handoff_pending','handoff_confirmed','exception_resolved',
    'reweighed','sender_consent','lost','escrow_resolved',
    'bond_slashed'));

-- Bond reduction block and driver slash history look claims up by
-- attributed driver and by open loss state per shipment.
CREATE INDEX IF NOT EXISTS idx_parcel_claims_attributed_driver
  ON logistics_parcel_claims (attributed_driver_user_id, decided_at DESC)
  WHERE bond_slash_minor > 0;
CREATE INDEX IF NOT EXISTS idx_parcel_claims_open_loss
  ON logistics_parcel_claims (shipment_id)
  WHERE kind = 'loss' AND status IN ('open','approved');
