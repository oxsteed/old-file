-- New reviewed pricing applies only to future explicitly accepted USD funding.
-- Historic purchase rows retain their existing exact stored amount/fee/net.
-- Historic manual submissions remain NULL (fixed legacy math at verification).
ALTER TABLE restaurant_credit_reserve_purchases ADD COLUMN pricing_policy_version integer CHECK(pricing_policy_version>=0);
CREATE TABLE restaurant_credit_funding_quotes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 restaurant_id bigint NOT NULL REFERENCES food_restaurants(id) ON DELETE CASCADE,
 operator_user_id uuid NOT NULL,
 request_id uuid NOT NULL,
 amount_cents bigint NOT NULL CHECK(amount_cents>0),
 fee_cents bigint NOT NULL CHECK(fee_cents>=0),
 issuable_cents bigint NOT NULL CHECK(issuable_cents>0 AND fee_cents+issuable_cents=amount_cents),
 currency_code char(3) NOT NULL CHECK(currency_code='USD'),
 pricing_policy_version integer NOT NULL CHECK(pricing_policy_version>0),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz NOT NULL CHECK(expires_at>created_at),
 UNIQUE(restaurant_id,request_id)
);
ALTER TABLE restaurant_credit_funding_submissions
 ADD COLUMN pricing_policy_version integer CHECK(pricing_policy_version>=0),
 ADD COLUMN fee_cents bigint CHECK(fee_cents>=0),
 ADD COLUMN issuable_cents bigint CHECK(issuable_cents>0),
 ADD COLUMN funding_quote_id uuid UNIQUE REFERENCES restaurant_credit_funding_quotes(id) DEFERRABLE INITIALLY DEFERRED,
 ADD COLUMN reviewed_transfer_at timestamptz,
 ADD CONSTRAINT credit_funding_pricing_snapshot CHECK(
  (pricing_policy_version IS NULL AND fee_cents IS NULL AND issuable_cents IS NULL AND funding_quote_id IS NULL)
  OR (pricing_policy_version IS NOT NULL AND pricing_policy_version=0 AND fee_cents IS NOT NULL AND issuable_cents IS NOT NULL AND fee_cents+issuable_cents=amount_cents AND funding_quote_id IS NULL)
  OR (pricing_policy_version IS NOT NULL AND pricing_policy_version>0 AND fee_cents IS NOT NULL AND issuable_cents IS NOT NULL AND fee_cents+issuable_cents=amount_cents AND funding_quote_id IS NOT NULL AND currency_code='USD')),
 ADD CONSTRAINT credit_funding_reviewed_transfer CHECK(reviewed_transfer_at IS NULL OR (funding_quote_id IS NOT NULL AND status='verified'));
CREATE FUNCTION restaurant_funding_quote_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Funding quote is immutable' USING ERRCODE='23514'; END $$;
CREATE TRIGGER restaurant_funding_quote_no_update BEFORE UPDATE ON restaurant_credit_funding_quotes FOR EACH ROW EXECUTE FUNCTION restaurant_funding_quote_immutable();
CREATE FUNCTION restaurant_reserve_pricing_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.amount_cents,NEW.fee_cents,NEW.issuable_cents,NEW.currency_code,NEW.pricing_policy_version,NEW.restaurant_id)
  IS DISTINCT FROM (OLD.amount_cents,OLD.fee_cents,OLD.issuable_cents,OLD.currency_code,OLD.pricing_policy_version,OLD.restaurant_id)
 THEN RAISE EXCEPTION 'Reserve price snapshot is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER restaurant_reserve_pricing_no_update BEFORE UPDATE ON restaurant_credit_reserve_purchases FOR EACH ROW EXECUTE FUNCTION restaurant_reserve_pricing_immutable();
CREATE FUNCTION restaurant_funding_pricing_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE q restaurant_credit_funding_quotes%ROWTYPE;
BEGIN
 IF TG_OP='UPDATE' THEN
  IF (NEW.amount_cents,NEW.fee_cents,NEW.issuable_cents,NEW.currency_code,NEW.pricing_policy_version,NEW.restaurant_id,NEW.funding_quote_id,NEW.proof_submitted_by)
   IS DISTINCT FROM (OLD.amount_cents,OLD.fee_cents,OLD.issuable_cents,OLD.currency_code,OLD.pricing_policy_version,OLD.restaurant_id,OLD.funding_quote_id,OLD.proof_submitted_by)
   OR (OLD.reviewed_transfer_at IS NOT NULL AND NEW.reviewed_transfer_at IS DISTINCT FROM OLD.reviewed_transfer_at)
  THEN RAISE EXCEPTION 'Funding price snapshot is immutable' USING ERRCODE='23514'; END IF;
 END IF;
 IF NEW.funding_quote_id IS NOT NULL THEN
  SELECT * INTO q FROM restaurant_credit_funding_quotes WHERE id=NEW.funding_quote_id;
  IF NOT FOUND OR (q.restaurant_id,q.operator_user_id,q.amount_cents,q.fee_cents,q.issuable_cents,q.currency_code,q.pricing_policy_version)
   IS DISTINCT FROM (NEW.restaurant_id,NEW.proof_submitted_by,NEW.amount_cents,NEW.fee_cents,NEW.issuable_cents,NEW.currency_code,NEW.pricing_policy_version)
   OR (NEW.status='verified' AND (NEW.reviewed_transfer_at IS NULL OR NEW.reviewed_transfer_at<q.created_at OR NEW.reviewed_transfer_at>=q.expires_at))
  THEN RAISE EXCEPTION 'Funding quote evidence mismatch' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER restaurant_funding_pricing_terms BEFORE INSERT OR UPDATE ON restaurant_credit_funding_submissions FOR EACH ROW EXECUTE FUNCTION restaurant_funding_pricing_guard();
REVOKE ALL ON restaurant_credit_funding_quotes FROM PUBLIC;
REVOKE ALL ON FUNCTION restaurant_funding_quote_immutable(),restaurant_reserve_pricing_immutable(),restaurant_funding_pricing_guard() FROM PUBLIC;
