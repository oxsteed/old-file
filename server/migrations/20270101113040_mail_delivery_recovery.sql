-- Explicit operational evidence for recipient rebooking and release of an
-- untransferred driver assignment. Existing historical scans stay intact.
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
    'bond_slashed','driver_released','mail_rebooked'));

-- Voluntary split of the already posted driver compensation after
-- independently confirmed destination receipt; no new rate or money.
CREATE TABLE logistics_mail_driver_splits (
  shipment_id uuid PRIMARY KEY REFERENCES logistics_shipments(id) ON DELETE RESTRICT,
  linehaul_driver_user_id uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  linehaul_pay_minor bigint NOT NULL CHECK (linehaul_pay_minor>0),
  last_mile_pay_minor bigint NOT NULL CHECK (last_mile_pay_minor>0),
  consented_at timestamptz NOT NULL DEFAULT NOW()
);
CREATE OR REPLACE FUNCTION prevent_mail_driver_split_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Mail driver split consent is immutable';
END
$$;
CREATE TRIGGER mail_driver_split_immutable BEFORE UPDATE OR DELETE ON logistics_mail_driver_splits
FOR EACH ROW EXECUTE FUNCTION prevent_mail_driver_split_mutation();
