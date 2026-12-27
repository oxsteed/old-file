-- Additive staged offer compensation storage. No production write/read
-- activation, backfill, change to existing terms, or plaintext removal.
CREATE TABLE IF NOT EXISTS career_offer_compensation_private (
  offer_id BIGINT PRIMARY KEY REFERENCES career_offers(id) ON DELETE CASCADE,
  compensation_encrypted TEXT NOT NULL,
  pay_cents_encrypted TEXT NOT NULL,
  snapshot_pay_encrypted TEXT NOT NULL,
  CONSTRAINT career_offer_compensation_private_v2 CHECK (
    compensation_encrypted LIKE 'v2.%' AND pay_cents_encrypted LIKE 'v2.%'
    AND snapshot_pay_encrypted LIKE 'v2.%')
);
-- A legacy or external writer may change canonical terms. Never leave a
-- shadow claiming currency/pay from a previous row or snapshot. Only the
-- derived data is removed; staged application writes rebuild transactionally.
CREATE OR REPLACE FUNCTION invalidate_career_offer_compensation_private()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.id IS DISTINCT FROM NEW.id OR OLD.application_id IS DISTINCT FROM NEW.application_id
     OR OLD.compensation IS DISTINCT FROM NEW.compensation
     OR OLD.pay_cents IS DISTINCT FROM NEW.pay_cents
     OR OLD.accepted_terms_snapshot IS DISTINCT FROM NEW.accepted_terms_snapshot
     OR OLD.currency_code IS DISTINCT FROM NEW.currency_code
     OR OLD.pay_period IS DISTINCT FROM NEW.pay_period
     OR OLD.compensation_period IS DISTINCT FROM NEW.compensation_period THEN
    DELETE FROM career_offer_compensation_private WHERE offer_id=OLD.id;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS career_offer_compensation_private_invalidate ON career_offers;
CREATE TRIGGER career_offer_compensation_private_invalidate BEFORE UPDATE
ON career_offers FOR EACH ROW EXECUTE FUNCTION invalidate_career_offer_compensation_private();
