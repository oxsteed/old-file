-- Each bid mutation must change the revision visible at JavaScript's millisecond
-- precision, even if two edits happen in the same millisecond or a transaction
-- began before a concurrent edit. Leave the shared updated_at trigger intact
-- for other tables.
CREATE OR REPLACE FUNCTION update_bid_review_timestamp()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := GREATEST(date_trunc('milliseconds', clock_timestamp()),
    date_trunc('milliseconds', OLD.updated_at) + interval '1 millisecond');
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_bids_updated ON bids;
CREATE TRIGGER trg_bids_updated BEFORE UPDATE ON bids
FOR EACH ROW EXECUTE FUNCTION update_bid_review_timestamp();
