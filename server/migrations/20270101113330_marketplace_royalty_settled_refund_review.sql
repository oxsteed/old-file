-- Canonical partial wallet-only returns may settle without increasing card
-- refunds or setting the whole order refunded. Mark review from the actual
-- settled refund row (including that path); never reverse or infer allocation.
CREATE FUNCTION marketplace_franchise_settled_refund_review() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o marketplace_orders%ROWTYPE; returned BIGINT;
BEGIN
 IF TG_OP='UPDATE' THEN
  IF (NEW.status='succeeded' OR OLD.status='succeeded') AND
     ROW(NEW.order_id,NEW.transaction_id) IS DISTINCT FROM ROW(OLD.order_id,OLD.transaction_id) THEN
   RAISE EXCEPTION 'Settled Marketplace refund identity is immutable' USING ERRCODE='23514';
  END IF;
 END IF;
 IF NEW.status <> 'succeeded' OR NEW.settled_at IS NULL OR
    (TG_OP='UPDATE' AND OLD.status='succeeded' AND OLD.settled_at IS NOT NULL) THEN RETURN NEW; END IF;
 SELECT * INTO o FROM marketplace_orders WHERE id=NEW.order_id;
 IF NOT FOUND OR o.currency_code IS DISTINCT FROM 'USD' OR NOT EXISTS(SELECT 1 FROM marketplace_transactions t WHERE t.id=NEW.transaction_id AND t.order_id=NEW.order_id AND UPPER(t.currency)='USD') THEN RETURN NEW; END IF;
 SELECT COALESCE(SUM(refunded_amount_cents),0)::bigint INTO returned FROM marketplace_transactions WHERE order_id=o.id;
 UPDATE marketplace_franchise_royalty_evidence SET
  refunded_card_minor=GREATEST(refunded_card_minor,returned),refund_review_required=TRUE,
  order_refunded_status=order_refunded_status OR o.status='refunded',updated_at=NOW()
 WHERE order_id=o.id AND state<>'not_applicable';
 IF NOT FOUND AND NOT EXISTS(SELECT 1 FROM marketplace_franchise_royalty_evidence WHERE order_id=o.id) AND (
  EXISTS(SELECT 1 FROM platform_ledger WHERE idempotency_key='franchise-royalty:marketplace_sale:'||o.id::text)
  OR EXISTS(SELECT 1 FROM franchise_marketing_fee_accruals WHERE source_type='marketplace_sale' AND source_id=o.id::text)
 ) THEN
  INSERT INTO marketplace_franchise_royalty_evidence(order_id,gross_minor,currency_code,state,review_reason,refunded_card_minor,refund_review_required,order_refunded_status)
  VALUES(o.id,o.total_cents,'USD','review_required','historical_refund_review',returned,TRUE,o.status='refunded') ON CONFLICT(order_id) DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER marketplace_franchise_settled_refund_review AFTER INSERT OR UPDATE OF status,settled_at,order_id,transaction_id ON marketplace_transaction_refunds
 FOR EACH ROW EXECUTE FUNCTION marketplace_franchise_settled_refund_review();


-- Review existing exact settled refund records too; never reconstruct a
-- historical order-line allocation, rate, payable or reversal.
WITH settled AS (
 SELECT DISTINCT r.order_id FROM marketplace_transaction_refunds r
 JOIN marketplace_transactions t ON t.id=r.transaction_id AND t.order_id=r.order_id AND UPPER(t.currency)='USD'
 WHERE r.status='succeeded' AND r.settled_at IS NOT NULL
), proof AS (
 SELECT o.id,o.status,COALESCE((SELECT SUM(t.refunded_amount_cents) FROM marketplace_transactions t WHERE t.order_id=o.id),0)::bigint AS returned
 FROM settled s JOIN marketplace_orders o ON o.id=s.order_id AND o.currency_code='USD'
)
UPDATE marketplace_franchise_royalty_evidence e SET
 refunded_card_minor=GREATEST(e.refunded_card_minor,p.returned),refund_review_required=TRUE,
 order_refunded_status=e.order_refunded_status OR p.status='refunded',updated_at=NOW()
FROM proof p WHERE e.order_id=p.id AND e.state<>'not_applicable' AND
 (NOT e.refund_review_required OR e.refunded_card_minor<p.returned OR (p.status='refunded' AND NOT e.order_refunded_status));
INSERT INTO marketplace_franchise_royalty_evidence(order_id,gross_minor,currency_code,state,review_reason,refunded_card_minor,refund_review_required,order_refunded_status)
SELECT o.id,o.total_cents,'USD','review_required','historical_refund_review',
 COALESCE((SELECT SUM(t.refunded_amount_cents) FROM marketplace_transactions t WHERE t.order_id=o.id),0)::bigint,TRUE,o.status='refunded'
FROM marketplace_orders o WHERE o.currency_code='USD'
 AND EXISTS(SELECT 1 FROM marketplace_transaction_refunds r JOIN marketplace_transactions t ON t.id=r.transaction_id AND t.order_id=r.order_id AND UPPER(t.currency)='USD'
   WHERE r.order_id=o.id AND r.status='succeeded' AND r.settled_at IS NOT NULL)
 AND (EXISTS(SELECT 1 FROM platform_ledger WHERE idempotency_key='franchise-royalty:marketplace_sale:'||o.id::text)
   OR EXISTS(SELECT 1 FROM franchise_marketing_fee_accruals WHERE source_type='marketplace_sale' AND source_id=o.id::text))
ON CONFLICT(order_id) DO NOTHING;
