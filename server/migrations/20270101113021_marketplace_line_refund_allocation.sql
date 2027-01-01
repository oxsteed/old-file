-- Future reviewed original allocations only; deliberately no historical
-- inference or monetary backfill.
BEGIN;
ALTER TABLE pricing_operational_policies DROP CONSTRAINT pricing_operational_policies_policy_key_check;
ALTER TABLE pricing_operational_policies ADD CONSTRAINT pricing_operational_policies_policy_key_check
 CHECK(policy_key IN ('local_delivery','retail_shipping','retail_return_allocation','job_cancellation','qr_export','restaurant_reserve'));
CREATE TABLE marketplace_return_allocation_orders(
 order_id BIGINT PRIMARY KEY REFERENCES marketplace_orders(id) ON DELETE RESTRICT,
 policy_key TEXT NOT NULL DEFAULT 'retail_return_allocation' CHECK(policy_key='retail_return_allocation'),
 policy_revision INTEGER NOT NULL CHECK(policy_revision>0),
 refund_original_freight BOOLEAN NOT NULL CHECK(refund_original_freight IS TRUE),
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 FOREIGN KEY(policy_key,policy_revision) REFERENCES pricing_operational_policies(policy_key,revision) ON DELETE RESTRICT
);
CREATE TABLE marketplace_order_item_refund_basis(
 order_item_id BIGINT PRIMARY KEY REFERENCES marketplace_order_items(id) ON DELETE RESTRICT,
 order_id BIGINT NOT NULL REFERENCES marketplace_return_allocation_orders(order_id) ON DELETE RESTRICT,
 suborder_id BIGINT NOT NULL REFERENCES marketplace_suborders(id) ON DELETE RESTRICT,
 quantity INTEGER NOT NULL CHECK(quantity>0),
 gross_minor BIGINT NOT NULL CHECK(gross_minor>=0),
 discount_minor BIGINT NOT NULL CHECK(discount_minor BETWEEN 0 AND gross_minor),
 tax_minor BIGINT NOT NULL CHECK(tax_minor>=0),
 freight_minor BIGINT NOT NULL CHECK(freight_minor>=0),
 cash_minor BIGINT NOT NULL CHECK(cash_minor>=0),
 bonus_minor BIGINT NOT NULL CHECK(bonus_minor>=0),
 credit_minor BIGINT NOT NULL CHECK(credit_minor>=0),
 CHECK(gross_minor-discount_minor+tax_minor+freight_minor=cash_minor+bonus_minor+credit_minor)
);
CREATE INDEX marketplace_order_refund_basis_order_idx ON marketplace_order_item_refund_basis(order_id,suborder_id);
CREATE FUNCTION guard_marketplace_return_basis() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP<>'INSERT' THEN RAISE EXCEPTION 'Original return basis is immutable' USING ERRCODE='23514'; END IF;
 IF TG_TABLE_NAME='marketplace_return_allocation_orders' THEN
  IF NOT EXISTS(SELECT 1 FROM marketplace_orders o JOIN pricing_operational_policies p ON p.policy_key=NEW.policy_key AND p.revision=NEW.policy_revision
    WHERE o.id=NEW.order_id AND o.status='pending' AND o.currency_code='USD' AND o.hub_marketplace_order_id IS NULL
    AND p.status IN ('active','superseded') AND p.approved_by IS NOT NULL AND p.approved_by<>p.created_by
    AND p.effective_from<=clock_timestamp() AND (p.effective_to IS NULL OR p.effective_to>clock_timestamp())
    AND p.terms->>'enabled'='1' AND p.terms->>'refund_original_freight'='1') THEN
   RAISE EXCEPTION 'Return allocation requires effective independently reviewed policy' USING ERRCODE='23514'; END IF;
 ELSE
  IF NOT EXISTS(SELECT 1 FROM marketplace_order_items i JOIN marketplace_orders o ON o.id=i.order_id
    WHERE i.id=NEW.order_item_id AND i.order_id=NEW.order_id AND i.suborder_id=NEW.suborder_id
    AND i.quantity=NEW.quantity AND i.total_price_cents=NEW.gross_minor AND i.unit_price_cents::numeric*i.quantity=NEW.gross_minor
    AND o.status='pending') THEN RAISE EXCEPTION 'Original return line basis mismatch' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER marketplace_return_policy_pin_guard BEFORE INSERT OR UPDATE OR DELETE ON marketplace_return_allocation_orders
 FOR EACH ROW EXECUTE FUNCTION guard_marketplace_return_basis();
CREATE TRIGGER marketplace_return_basis_guard BEFORE INSERT OR UPDATE OR DELETE ON marketplace_order_item_refund_basis
 FOR EACH ROW EXECUTE FUNCTION guard_marketplace_return_basis();
ALTER TABLE marketplace_transaction_refunds ADD COLUMN settlement_kind TEXT CHECK(settlement_kind IN ('card','manual','wallet'));
ALTER TABLE marketplace_transaction_refunds DROP CONSTRAINT marketplace_transaction_refunds_amount_cents_check;
ALTER TABLE marketplace_transaction_refunds ADD CONSTRAINT marketplace_transaction_refunds_amount_cents_check
 CHECK(amount_cents>0 OR (amount_cents=0 AND settlement_kind IS NOT DISTINCT FROM 'wallet' AND provider_refund_id IS NULL));
ALTER TABLE marketplace_refund_item_allocations
 ADD COLUMN allocation_start INTEGER,
 ADD COLUMN discount_minor BIGINT,
 ADD COLUMN tax_minor BIGINT,
 ADD COLUMN freight_minor BIGINT,
 ADD COLUMN cash_minor BIGINT,
 ADD COLUMN bonus_minor BIGINT,
 ADD COLUMN credit_minor BIGINT,
 ADD CONSTRAINT marketplace_refund_item_tender_exact CHECK(
  (allocation_start IS NULL AND discount_minor IS NULL AND tax_minor IS NULL AND freight_minor IS NULL AND cash_minor IS NULL AND bonus_minor IS NULL AND credit_minor IS NULL)
  OR (allocation_start IS NOT NULL AND discount_minor IS NOT NULL AND tax_minor IS NOT NULL AND freight_minor IS NOT NULL
      AND cash_minor IS NOT NULL AND bonus_minor IS NOT NULL AND credit_minor IS NOT NULL
      AND allocation_start>=0 AND discount_minor>=0 AND tax_minor>=0 AND freight_minor>=0 AND cash_minor>=0 AND bonus_minor>=0 AND credit_minor>=0
      AND buyer_portion_minor=gross_merchandise_minor-discount_minor+tax_minor+freight_minor
      AND buyer_portion_minor=cash_minor+bonus_minor+credit_minor)
 );
-- NULL-safe guard, immutable exact unit prefix allocation under order lock.
CREATE FUNCTION validate_marketplace_exact_refund_item() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE b marketplace_order_item_refund_basis%ROWTYPE;
 prior BIGINT; start_n NUMERIC; end_n NUMERIC; q NUMERIC;
 sd NUMERIC; ed NUMERIC; st NUMERIC; et NUMERIC; sf NUMERIC; ef NUMERIC;
 sv NUMERIC; ev NUMERIC; sb NUMERIC; eb NUMERIC; sc NUMERIC; ec NUMERIC; v NUMERIC;
BEGIN
 SELECT * INTO b FROM marketplace_order_item_refund_basis WHERE order_item_id=NEW.order_item_id;
 IF NOT FOUND THEN
  IF NEW.allocation_start IS NOT NULL OR NEW.discount_minor IS NOT NULL OR NEW.tax_minor IS NOT NULL OR NEW.freight_minor IS NOT NULL OR NEW.cash_minor IS NOT NULL OR NEW.bonus_minor IS NOT NULL OR NEW.credit_minor IS NOT NULL THEN RAISE EXCEPTION 'Original refund basis missing' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 IF NEW.allocation_start IS NULL OR NEW.discount_minor IS NULL OR NEW.tax_minor IS NULL OR NEW.freight_minor IS NULL
  OR NEW.cash_minor IS NULL OR NEW.bonus_minor IS NULL OR NEW.credit_minor IS NULL THEN
  RAISE EXCEPTION 'Reviewed line refund requires exact original tender evidence' USING ERRCODE='23514'; END IF;
 PERFORM 1 FROM marketplace_orders WHERE id=b.order_id FOR UPDATE;
 SELECT COALESCE(SUM(a.quantity),0) INTO prior FROM marketplace_refund_item_allocations a
 JOIN marketplace_transaction_refunds r ON r.id=a.refund_id WHERE a.order_item_id=b.order_item_id AND r.status IN ('pending','succeeded','failed');
 IF NEW.allocation_start<>prior OR prior+NEW.quantity>b.quantity THEN RAISE EXCEPTION 'Refund units overlap or exceed basis' USING ERRCODE='23514'; END IF;
 q=b.quantity;start_n=prior;end_n=prior+NEW.quantity;
 sd=floor(b.discount_minor::numeric*start_n/q);ed=floor(b.discount_minor::numeric*end_n/q);
 st=floor(b.tax_minor::numeric*start_n/q);et=floor(b.tax_minor::numeric*end_n/q);
 sf=floor(b.freight_minor::numeric*start_n/q);ef=floor(b.freight_minor::numeric*end_n/q);
 sv=b.gross_minor::numeric*start_n/q-sd+st+sf;ev=b.gross_minor::numeric*end_n/q-ed+et+ef;
 v=b.cash_minor+b.bonus_minor+b.credit_minor;
 sb=CASE WHEN v=0 THEN 0 ELSE floor(b.bonus_minor::numeric*sv/v) END;
 eb=CASE WHEN v=0 THEN 0 ELSE floor(b.bonus_minor::numeric*ev/v) END;
 sc=CASE WHEN v=b.bonus_minor THEN 0 ELSE floor(b.credit_minor::numeric*(sv-sb)/(v-b.bonus_minor)) END;
 ec=CASE WHEN v=b.bonus_minor THEN 0 ELSE floor(b.credit_minor::numeric*(ev-eb)/(v-b.bonus_minor)) END;
 IF NEW.gross_merchandise_minor<>b.gross_minor::numeric*NEW.quantity/q
    OR NEW.discount_minor<>ed-sd OR NEW.tax_minor<>et-st OR NEW.freight_minor<>ef-sf
    OR NEW.bonus_minor<>eb-sb OR NEW.credit_minor<>ec-sc OR NEW.cash_minor<>(ev-sv)-(eb-sb)-(ec-sc)
 THEN RAISE EXCEPTION 'Refund does not match original unit allocation' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER marketplace_exact_refund_item_guard BEFORE INSERT ON marketplace_refund_item_allocations
 FOR EACH ROW EXECUTE FUNCTION validate_marketplace_exact_refund_item();
CREATE FUNCTION marketplace_wallet_refund_link_required() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.settlement_kind='wallet' AND NOT EXISTS(SELECT 1 FROM marketplace_return_refund_links l
   WHERE l.refund_id=NEW.id AND l.order_id=NEW.order_id AND l.cash_minor=0 AND l.bonus_minor+l.credit_minor>0
     AND NEW.amount_cents=0 AND NEW.provider_refund_id IS NULL)
 THEN RAISE EXCEPTION 'Wallet-only refund requires exact physical return tender link' USING ERRCODE='23514'; END IF;
 RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER marketplace_wallet_refund_link_guard AFTER INSERT OR UPDATE ON marketplace_transaction_refunds
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION marketplace_wallet_refund_link_required();
COMMIT;
