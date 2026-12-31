-- Failure retry bookkeeping remains non-financial metadata; original
-- payer, currency, amount, canonical evidence and attempt IDs stay pinned.
ALTER TABLE hub_rental_funding ADD COLUMN refund_attempts integer NOT NULL DEFAULT 0 CHECK(refund_attempts>=0),
  ADD COLUMN next_refund_retry_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX hub_rental_refund_due ON hub_rental_funding(next_refund_retry_at,reservation_id) WHERE state='paid';

CREATE TRIGGER hub_financial_order_terms_immutable BEFORE UPDATE OF order_id,attempt,custody_id,buyer_user_id,
  seller_business_id,amount_minor,currency_code,fee_bps,hold_id,fee_minor,created_at
  ON hub_financial_orders FOR EACH ROW EXECUTE FUNCTION wms_immutable();
CREATE TRIGGER hub_rental_funding_terms_immutable BEFORE UPDATE OF reservation_id,custody_id,payer_user_id,
  operator_business_id,amount_minor,currency_code,purchase_transaction_id,created_at
  ON hub_rental_funding FOR EACH ROW EXECUTE FUNCTION wms_immutable();
CREATE TRIGGER hub_financial_orders_no_delete BEFORE DELETE OR TRUNCATE ON hub_financial_orders
  FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();
CREATE TRIGGER hub_rental_funding_no_delete BEFORE DELETE OR TRUNCATE ON hub_rental_funding
  FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();

CREATE FUNCTION hub_finance_attempt_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.state<>NEW.state AND NOT ((OLD.state='held' AND NEW.state IN ('captured','released','expired'))
   OR (OLD.state='captured' AND NEW.state='refunded')) THEN
   RAISE EXCEPTION 'invalid Hub financial state transition' USING ERRCODE='23514';
 END IF;
 IF (OLD.purchase_id IS NOT NULL AND OLD.purchase_id IS DISTINCT FROM NEW.purchase_id) OR
    (OLD.refund_id IS NOT NULL AND OLD.refund_id IS DISTINCT FROM NEW.refund_id) OR
    (OLD.fee_transaction_id IS NOT NULL AND OLD.fee_transaction_id IS DISTINCT FROM NEW.fee_transaction_id)
 THEN RAISE EXCEPTION 'immutable Hub journal reference' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hub_finance_attempt_transition_guard BEFORE UPDATE ON hub_financial_orders
  FOR EACH ROW EXECUTE FUNCTION hub_finance_attempt_transition();

CREATE FUNCTION hub_rental_funding_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.state='refunded' AND (NEW.state<>'refunded' OR OLD.refund_transaction_id IS DISTINCT FROM NEW.refund_transaction_id)
 THEN RAISE EXCEPTION 'immutable Hub rental refund' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hub_rental_funding_transition_guard BEFORE UPDATE ON hub_rental_funding
  FOR EACH ROW EXECUTE FUNCTION hub_rental_funding_transition();
