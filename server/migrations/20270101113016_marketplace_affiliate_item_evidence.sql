-- Pin a commission to its actual checkout line, not the buyer's cart or
-- mutable catalog source. Only unambiguous historical matches are backfilled.
ALTER TABLE affiliate_commissions ADD COLUMN IF NOT EXISTS order_item_id BIGINT REFERENCES marketplace_order_items(id) ON DELETE RESTRICT;
WITH exact_match AS (
 SELECT ac.id,MIN(oi.id) AS item_id FROM affiliate_commissions ac
 JOIN marketplace_order_items oi ON oi.order_id=ac.order_id AND oi.product_id=ac.product_id
  AND oi.affiliate_program_id=ac.affiliate_program_id
 WHERE ac.order_item_id IS NULL AND ac.legacy_duplicate IS FALSE
 GROUP BY ac.id HAVING COUNT(*)=1
)
UPDATE affiliate_commissions ac SET order_item_id=m.item_id FROM exact_match m WHERE ac.id=m.id;
CREATE INDEX IF NOT EXISTS idx_affiliate_commissions_order_item ON affiliate_commissions(order_item_id);
CREATE OR REPLACE FUNCTION guard_affiliate_commission_item_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.order_item_id IS NOT NULL AND NEW.order_item_id IS DISTINCT FROM OLD.order_item_id THEN
  RAISE EXCEPTION 'affiliate commission item evidence is immutable' USING ERRCODE='23514';
 END IF;
 IF NEW.order_item_id IS NOT NULL AND NOT EXISTS(
   SELECT 1 FROM marketplace_order_items oi WHERE oi.id=NEW.order_item_id AND oi.order_id=NEW.order_id
     AND oi.product_id=NEW.product_id AND oi.affiliate_program_id=NEW.affiliate_program_id
 ) THEN RAISE EXCEPTION 'affiliate commission item scope mismatch' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_affiliate_commission_item_evidence_update BEFORE UPDATE OF order_item_id,order_id,product_id,affiliate_program_id ON affiliate_commissions
 FOR EACH ROW EXECUTE FUNCTION guard_affiliate_commission_item_evidence();
-- INSERT has no OLD row; use a separate check function without assigning it.
CREATE OR REPLACE FUNCTION guard_affiliate_commission_insert_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.order_item_id IS NOT NULL AND NOT EXISTS(
   SELECT 1 FROM marketplace_order_items oi WHERE oi.id=NEW.order_item_id AND oi.order_id=NEW.order_id
     AND oi.product_id=NEW.product_id AND oi.affiliate_program_id=NEW.affiliate_program_id
 ) THEN RAISE EXCEPTION 'affiliate commission item scope mismatch' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_affiliate_commission_insert_scope BEFORE INSERT ON affiliate_commissions
 FOR EACH ROW EXECUTE FUNCTION guard_affiliate_commission_insert_scope();

-- Refund allocations are immutable intent quantities from a separately
-- approved physical return, and become reversal evidence only after the
-- matching canonical refund succeeds. No provider receipt/identity copied.
CREATE TABLE marketplace_refund_item_allocations (
 refund_id BIGINT NOT NULL REFERENCES marketplace_transaction_refunds(id) ON DELETE RESTRICT,
 order_item_id BIGINT NOT NULL REFERENCES marketplace_order_items(id) ON DELETE RESTRICT,
 quantity INTEGER NOT NULL CHECK(quantity>0),
 gross_merchandise_minor BIGINT NOT NULL CHECK(gross_merchandise_minor>=0),
 buyer_portion_minor BIGINT NOT NULL CHECK(buyer_portion_minor>=0),
 PRIMARY KEY(refund_id,order_item_id)
);
CREATE INDEX idx_marketplace_refund_item_allocations_item ON marketplace_refund_item_allocations(order_item_id);

CREATE OR REPLACE FUNCTION validate_marketplace_refund_item_allocation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r marketplace_transaction_refunds%ROWTYPE; i marketplace_order_items%ROWTYPE; q BIGINT; g NUMERIC;
BEGIN
 SELECT * INTO r FROM marketplace_transaction_refunds WHERE id=NEW.refund_id;
 PERFORM 1 FROM marketplace_orders WHERE id=r.order_id FOR UPDATE;
 SELECT * INTO i FROM marketplace_order_items WHERE id=NEW.order_item_id FOR UPDATE;
 IF r.id IS NULL OR r.status<>'pending' OR i.id IS NULL OR i.order_id<>r.order_id OR i.suborder_id IS NULL
  OR NEW.quantity>i.quantity OR NEW.gross_merchandise_minor>i.total_price_cents
  OR NOT EXISTS(SELECT 1 FROM marketplace_return_refund_links l JOIN order_return_request_lines rl
       ON rl.return_request_id=l.return_request_id AND rl.order_item_id=i.id AND rl.quantity=NEW.quantity
       WHERE l.refund_id=r.id AND l.order_id=i.order_id AND l.suborder_id=i.suborder_id)
 THEN RAISE EXCEPTION 'refund item allocation scope or amount mismatch' USING ERRCODE='23514'; END IF;
 SELECT COALESCE(SUM(a.quantity),0),COALESCE(SUM(a.gross_merchandise_minor),0) INTO q,g
 FROM marketplace_refund_item_allocations a JOIN marketplace_transaction_refunds prior ON prior.id=a.refund_id
 WHERE a.order_item_id=i.id AND prior.status IN ('pending','succeeded');
 IF q+NEW.quantity>i.quantity OR g+NEW.gross_merchandise_minor>i.total_price_cents
 THEN RAISE EXCEPTION 'refund item allocation exceeds original purchase' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER marketplace_refund_item_scope BEFORE INSERT ON marketplace_refund_item_allocations
 FOR EACH ROW EXECUTE FUNCTION validate_marketplace_refund_item_allocation();

CREATE OR REPLACE FUNCTION immutable_marketplace_refund_item_allocation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'refund item allocation is immutable' USING ERRCODE='23514'; END $$;
CREATE TRIGGER marketplace_refund_item_immutable BEFORE UPDATE OR DELETE ON marketplace_refund_item_allocations
 FOR EACH ROW EXECUTE FUNCTION immutable_marketplace_refund_item_allocation();

CREATE OR REPLACE FUNCTION reconcile_marketplace_refund_item_total() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE expected BIGINT; actual NUMERIC;
BEGIN
 SELECT amount_minor INTO expected FROM marketplace_return_refund_links WHERE refund_id=NEW.refund_id;
 SELECT COALESCE(SUM(buyer_portion_minor),0) INTO actual FROM marketplace_refund_item_allocations WHERE refund_id=NEW.refund_id;
 IF expected IS NULL OR actual<>expected THEN
  RAISE EXCEPTION 'refund item allocations do not reconcile to approved buyer amount' USING ERRCODE='23514';
 END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER marketplace_refund_item_total AFTER INSERT ON marketplace_refund_item_allocations
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION reconcile_marketplace_refund_item_total();
CREATE CONSTRAINT TRIGGER marketplace_return_refund_items_total AFTER INSERT ON marketplace_return_refund_links
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION reconcile_marketplace_refund_item_total();

-- NULL means ambiguous evidence and blocks a claim/transfer; unrelated
-- seller or product refunds never reduce this line's commission.
CREATE OR REPLACE FUNCTION marketplace_affiliate_kept_minor(p_commission_id BIGINT) RETURNS BIGINT
LANGUAGE sql STABLE AS $$
 WITH c AS (
  SELECT ac.*,o.status AS order_status,i.id AS item_id,i.quantity,i.fulfilled_quantity,i.total_price_cents
    FROM affiliate_commissions ac JOIN marketplace_orders o ON o.id=ac.order_id
    LEFT JOIN marketplace_order_items i ON i.id=ac.order_item_id AND i.order_id=ac.order_id AND i.product_id=ac.product_id
       AND i.affiliate_program_id=ac.affiliate_program_id
    WHERE ac.id=p_commission_id
 ), refunds AS (
  SELECT r.id,r.status,r.settled_at,r.amount_cents,l.amount_minor,l.cash_minor,
    COALESCE(SUM(a.buyer_portion_minor),0)::bigint AS allocated_buyer,
    COUNT(a.order_item_id)::int AS allocations_count
  FROM c JOIN marketplace_transaction_refunds r ON r.order_id=c.order_id AND r.status IN ('pending','succeeded')
  LEFT JOIN marketplace_return_refund_links l ON l.refund_id=r.id AND l.order_id=r.order_id
  LEFT JOIN marketplace_refund_item_allocations a ON a.refund_id=r.id
  GROUP BY r.id,l.amount_minor,l.cash_minor
 ), reversed AS (
  SELECT COALESCE(SUM(a.gross_merchandise_minor),0)::bigint gross,COALESCE(SUM(a.quantity),0)::bigint quantity
  FROM c JOIN marketplace_refund_item_allocations a ON a.order_item_id=c.item_id
  JOIN refunds r ON r.id=a.refund_id WHERE r.status='succeeded' AND r.settled_at IS NOT NULL
 )
 SELECT CASE WHEN c.order_status IN ('refunded','cancelled') THEN 0
    WHEN c.order_status NOT IN ('paid','processing','completed') OR c.legacy_duplicate IS TRUE THEN NULL
    WHEN EXISTS(SELECT 1 FROM refunds WHERE status<>'succeeded' OR settled_at IS NULL OR allocations_count=0
      OR amount_minor IS NULL OR amount_minor<>allocated_buyer OR cash_minor<>amount_cents) THEN NULL
    WHEN EXISTS(SELECT 1 FROM marketplace_transactions mt JOIN stripe_chargebacks sc
      ON sc.stripe_payment_intent_id=mt.payment_intent_id WHERE mt.order_id=c.order_id
      AND sc.stripe_status IN ('needs_response','warning_needs_response','under_review','warning_under_review','lost','charge_refunded')) THEN NULL
    WHEN c.item_id IS NULL THEN CASE WHEN EXISTS(SELECT 1 FROM refunds) THEN NULL ELSE c.commission_cents END
    WHEN c.commission_rate IS NULL OR c.commission_rate<0 OR c.quantity<=0 OR c.fulfilled_quantity<0
      OR c.fulfilled_quantity>c.quantity OR reversed.quantity>c.fulfilled_quantity THEN NULL
    ELSE (GREATEST((c.total_price_cents::bigint*c.fulfilled_quantity::bigint*2+c.quantity::bigint)/(c.quantity::bigint*2)-reversed.gross,0)
                 *(c.commission_rate*100)::bigint+5000)/10000
 END FROM c CROSS JOIN reversed;
$$;
