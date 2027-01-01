-- Preserve every legacy $1 purchase and its original Stripe reference.
-- A reviewed operational rate applies only to a newly pinned export.
BEGIN;
ALTER TABLE qr_export_purchases
 DROP CONSTRAINT qr_export_purchases_amount,
 ADD COLUMN policy_version integer NOT NULL DEFAULT 0 CHECK(policy_version>=0),
 ADD COLUMN checkout_attempt_id uuid,
 ADD COLUMN checkout_attempt_started_at timestamptz,
 ALTER COLUMN stripe_checkout_session_id DROP NOT NULL,
 ADD CONSTRAINT qr_export_purchases_amount CHECK(amount_cents BETWEEN 50 AND 100000 AND (policy_version>0 OR amount_cents=100)),
 ADD CONSTRAINT qr_export_attempt_pair CHECK((checkout_attempt_id IS NULL)=(checkout_attempt_started_at IS NULL)),
 ADD CONSTRAINT qr_export_session_pending CHECK(stripe_checkout_session_id IS NOT NULL OR (status='pending' AND checkout_attempt_id IS NOT NULL)),
 ADD CONSTRAINT qr_export_reviewed_attempt CHECK(policy_version=0 OR checkout_attempt_id IS NOT NULL);
CREATE UNIQUE INDEX qr_export_attempt_id_unique ON qr_export_purchases(checkout_attempt_id) WHERE checkout_attempt_id IS NOT NULL;
CREATE FUNCTION guard_qr_export_price_snapshot() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF ROW(NEW.user_id,NEW.qr_key,NEW.format,NEW.amount_cents,NEW.currency,NEW.policy_version) IS DISTINCT FROM
    ROW(OLD.user_id,OLD.qr_key,OLD.format,OLD.amount_cents,OLD.currency,OLD.policy_version)
 OR (OLD.status='paid' AND (NEW.status,NEW.stripe_checkout_session_id,NEW.stripe_payment_intent_id,NEW.paid_at,NEW.checkout_attempt_id,NEW.checkout_attempt_started_at)
      IS DISTINCT FROM (OLD.status,OLD.stripe_checkout_session_id,OLD.stripe_payment_intent_id,OLD.paid_at,OLD.checkout_attempt_id,OLD.checkout_attempt_started_at))
 OR (OLD.checkout_attempt_id IS NOT NULL AND NEW.checkout_attempt_id IS NULL)
 OR (NEW.checkout_attempt_id IS NOT DISTINCT FROM OLD.checkout_attempt_id AND NEW.checkout_attempt_started_at IS DISTINCT FROM OLD.checkout_attempt_started_at)
 OR (OLD.checkout_attempt_id IS NOT NULL AND OLD.stripe_checkout_session_id IS NOT NULL AND NEW.checkout_attempt_id IS NOT DISTINCT FROM OLD.checkout_attempt_id AND NEW.stripe_checkout_session_id IS DISTINCT FROM OLD.stripe_checkout_session_id)
 OR (NEW.checkout_attempt_id IS DISTINCT FROM OLD.checkout_attempt_id AND NEW.stripe_checkout_session_id IS NOT NULL)
 THEN RAISE EXCEPTION 'QR export price or checkout evidence is immutable' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION guard_qr_export_price_snapshot() FROM PUBLIC;
CREATE TRIGGER qr_export_price_snapshot_guard BEFORE UPDATE ON qr_export_purchases FOR EACH ROW EXECUTE FUNCTION guard_qr_export_price_snapshot();
COMMIT;
