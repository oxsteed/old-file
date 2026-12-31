-- A bid revision is monotonic per row; timestamps alone no longer identify
-- all alternatives auto-rejected by one hire. One server-created opaque hire
-- UUID is recorded on the accepted bid and its auto-rejected alternatives.
-- Historical rows stay unchanged for the old exact timestamp-equality proof.
ALTER TABLE bids ADD COLUMN IF NOT EXISTS hire_provenance_id UUID;
ALTER TABLE bids ADD COLUMN IF NOT EXISTS auto_rejected_hire_id UUID;
CREATE UNIQUE INDEX IF NOT EXISTS bids_hire_provenance_unique
  ON bids(hire_provenance_id) WHERE hire_provenance_id IS NOT NULL;
CREATE OR REPLACE FUNCTION clear_bid_auto_rejection_provenance()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status <> 'rejected' THEN
    NEW.auto_rejected_hire_id := NULL;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_bids_auto_rejection_provenance ON bids;
CREATE TRIGGER trg_bids_auto_rejection_provenance BEFORE UPDATE ON bids
FOR EACH ROW EXECUTE FUNCTION clear_bid_auto_rejection_provenance();
