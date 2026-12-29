-- STAGED, disposable future-checkout rehearsal, NOT a migration. A trusted
-- future checkout writer and rail attestor are represented by synthetic
-- owner-seeded records; neither is implemented in the production checkout.
-- An inactive, non-orderable fixture product token is not a marketplace listing.
CREATE TABLE wms_checkout_line_intents (
  id uuid PRIMARY KEY,checkout_request_id uuid NOT NULL UNIQUE,
  marketplace_order_id bigint NOT NULL REFERENCES marketplace_orders(id),
  marketplace_suborder_id bigint NOT NULL REFERENCES marketplace_suborders(id),
  marketplace_order_item_id bigint NOT NULL UNIQUE REFERENCES marketplace_order_items(id),
  buyer_id uuid NOT NULL REFERENCES users(id),merchant_business_id integer NOT NULL REFERENCES businesses(id),
  merchant_owner_id uuid NOT NULL REFERENCES users(id),marketplace_product_id uuid NOT NULL REFERENCES marketplace_products(id),
  business_product_id uuid NOT NULL REFERENCES wms_commerce_bindings(business_product_id),
  variant_id uuid NOT NULL REFERENCES business_product_variants(id),sku_id uuid NOT NULL,
  tenant_id uuid NOT NULL,client_id uuid NOT NULL,custody_id uuid NOT NULL,warehouse_id integer NOT NULL,
  offer_id uuid NOT NULL REFERENCES wms_commerce_offers(id),offer_revision integer NOT NULL CHECK(offer_revision>0),
  hold_order_id uuid NOT NULL UNIQUE REFERENCES wms_commerce_order_holds(order_id),
  hold_request_id uuid NOT NULL,hold_fingerprint bytea NOT NULL CHECK(octet_length(hold_fingerprint)=32),
  quantity bigint NOT NULL CHECK(quantity>0),lot wms_code,serial wms_code,
  currency char(3) NOT NULL REFERENCES currency_minor_units(currency_code),
  minor_exponent smallint NOT NULL CHECK(minor_exponent BETWEEN 0 AND 3),
  unit_minor bigint NOT NULL CHECK(unit_minor>0),line_minor bigint NOT NULL CHECK(line_minor>0),
  accepted_total_minor bigint NOT NULL CHECK(accepted_total_minor>0),
  tender_allocation_id uuid NOT NULL UNIQUE,
  CHECK(line_minor::numeric=quantity::numeric*unit_minor::numeric),
  -- MVP: single exact item and seller, no shipping, tax, discount or mixed tender.
  CHECK(accepted_total_minor=line_minor),
  CHECK(serial IS NULL OR quantity=1),
  FOREIGN KEY(custody_id,tenant_id,client_id,warehouse_id) REFERENCES wms_custodies(id,tenant_id,client_id,warehouse_id),
  FOREIGN KEY(sku_id,custody_id) REFERENCES wms_skus(id,custody_id),
  UNIQUE(id,checkout_request_id,marketplace_order_id,marketplace_order_item_id,hold_order_id,tender_allocation_id)
);
-- The future authoritative rail capture must write its own immutable proof,
-- not let the caller claim a paid boolean. This fixture-only marker cannot
-- represent real provider evidence and is not granted to the bind role.
CREATE TABLE wms_checkout_tender_attestations (
  allocation_id uuid PRIMARY KEY REFERENCES wms_checkout_line_intents(tender_allocation_id),
  transaction_id bigint NOT NULL UNIQUE REFERENCES marketplace_transactions(id),
  order_id bigint NOT NULL REFERENCES marketplace_orders(id),
  buyer_id uuid NOT NULL REFERENCES users(id),currency char(3) NOT NULL REFERENCES currency_minor_units(currency_code),
  amount_minor bigint NOT NULL CHECK(amount_minor>0),
  evidence_digest bytea NOT NULL UNIQUE CHECK(octet_length(evidence_digest)=32),
  authority text NOT NULL CHECK(authority='synthetic_rehearsal_only'),
  UNIQUE(allocation_id,transaction_id)
);
CREATE TABLE wms_checkout_bound_items (
  intent_id uuid PRIMARY KEY,checkout_request_id uuid NOT NULL UNIQUE,
  order_id bigint NOT NULL REFERENCES marketplace_orders(id),
  order_item_id bigint NOT NULL UNIQUE REFERENCES marketplace_order_items(id),
  hold_order_id uuid NOT NULL UNIQUE REFERENCES wms_commerce_order_holds(order_id),
  tender_allocation_id uuid NOT NULL UNIQUE,transaction_id bigint NOT NULL UNIQUE,
  bound_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(intent_id,checkout_request_id,order_id,order_item_id,hold_order_id,tender_allocation_id)
    REFERENCES wms_checkout_line_intents(id,checkout_request_id,marketplace_order_id,marketplace_order_item_id,hold_order_id,tender_allocation_id),
  FOREIGN KEY(tender_allocation_id,transaction_id) REFERENCES wms_checkout_tender_attestations(allocation_id,transaction_id)
);
DO $$DECLARE tbl text;BEGIN
  FOREACH tbl IN ARRAY ARRAY['wms_checkout_line_intents','wms_checkout_tender_attestations','wms_checkout_bound_items']
    LOOP EXECUTE format('CREATE TRIGGER immutable_checkout_proof BEFORE UPDATE OR DELETE OR TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable()',tbl); END LOOP;
END $$;

-- Trusted synthetic checkout-to-hold binding only. The restricted login
-- cannot create either source authority, modify the bound row, or move stock.
CREATE FUNCTION wms_rehearse_checkout_bind(intent uuid,request_key uuid,buyer uuid,order_item bigint,hold_id uuid)
RETURNS TABLE(recorded_intent uuid,replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE i wms_checkout_line_intents%ROWTYPE; h wms_commerce_order_holds%ROWTYPE;
        proof wms_checkout_tender_attestations%ROWTYPE; ord marketplace_orders%ROWTYPE;
        status text; allocated bigint; prior wms_checkout_bound_items%ROWTYPE; merchant_region text;
BEGIN
  IF session_user<>'proof_checkout_writer' OR inet_server_addr() IS NOT NULL THEN
    RAISE EXCEPTION 'rehearsal-only binding' USING ERRCODE='42501';
  END IF;
  SELECT * INTO i FROM wms_checkout_line_intents x WHERE x.id=intent
    AND x.checkout_request_id=request_key AND x.buyer_id=buyer
    AND x.marketplace_order_item_id=order_item AND x.hold_order_id=hold_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'checkout scope invalid' USING ERRCODE='23514'; END IF;
  -- Parent first, then existing custody lock used by reservation/cancellation.
  -- A reviewed global production lock order is still required before promotion.
  SELECT * INTO ord FROM marketplace_orders o WHERE o.id=i.marketplace_order_id
    AND o.customer_id=i.buyer_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'checkout order invalid' USING ERRCODE='23514'; END IF;
  merchant_region:=wms_lock_merchant(i.custody_id);
  IF NOT EXISTS(SELECT 1 FROM wms_custodies c JOIN wms_clients cl ON cl.id=c.client_id
    WHERE c.id=i.custody_id AND c.tenant_id=i.tenant_id AND c.client_id=i.client_id AND c.warehouse_id=i.warehouse_id
      AND cl.business_id=i.merchant_business_id)
    OR NOT wms_lock_portal(i.custody_id,i.merchant_owner_id,merchant_region) THEN
    RAISE EXCEPTION 'checkout custody invalid' USING ERRCODE='23514';
  END IF;
  PERFORM 1 FROM wms_commerce_grants g WHERE g.custody_id=i.custody_id AND g.user_id=i.merchant_owner_id AND g.can_bind FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'checkout merchant grant invalid' USING ERRCODE='23514'; END IF;
  PERFORM 1 FROM country_packs p JOIN currency_minor_units m ON m.currency_code=p.currency_code
    WHERE p.code=merchant_region AND p.currency_code=i.currency AND m.exponent=i.minor_exponent
      AND p.status IN ('active','coming_soon') FOR SHARE OF p,m;
  IF NOT FOUND THEN RAISE EXCEPTION 'checkout native denomination invalid' USING ERRCODE='23514'; END IF;
  SELECT * INTO STRICT h FROM wms_commerce_order_holds x WHERE x.order_id=i.hold_order_id AND x.custody_id=i.custody_id;
  IF (h.business_product_id,h.variant_id,h.sku_id,h.offer_id,h.request_id,h.fingerprint,h.units,h.lot,h.serial)
       IS DISTINCT FROM (i.business_product_id,i.variant_id,i.sku_id,i.offer_id,i.hold_request_id,i.hold_fingerprint,i.quantity,i.lot,i.serial)
    OR NOT EXISTS(SELECT 1 FROM wms_commerce_bindings b JOIN wms_commerce_offers f ON f.business_product_id=b.business_product_id
      WHERE b.business_product_id=i.business_product_id AND b.variant_id=i.variant_id AND b.sku_id=i.sku_id
       AND b.custody_id=i.custody_id AND b.country=merchant_region
       AND f.id=i.offer_id AND f.revision=i.offer_revision AND f.actor_id=i.merchant_owner_id
       AND f.currency=i.currency AND f.decimals=i.minor_exponent AND f.unit_minor=i.unit_minor)
    OR NOT wms_lock_variant(i.merchant_business_id,i.variant_id) THEN
    RAISE EXCEPTION 'checkout hold identity invalid' USING ERRCODE='23514';
  END IF;
  -- This fixture token is deliberately not publishable/orderable through
  -- legacy checkout. A future catalog writer must supply the real source.
  PERFORM 1 FROM marketplace_order_items l JOIN marketplace_suborders s ON s.id=l.suborder_id
    JOIN marketplace_products p ON p.id=l.product_id
    JOIN businesses b ON b.id=s.seller_business_id AND b.user_id=s.seller_owner_id AND b.is_active AND b.deleted_at IS NULL
    JOIN users u ON u.id=i.buyer_id AND u.is_active AND u.deleted_at IS NULL
    WHERE l.id=i.marketplace_order_item_id AND l.order_id=ord.id AND s.id=i.marketplace_suborder_id AND s.order_id=ord.id
      AND s.seller_business_id=i.merchant_business_id AND s.seller_owner_id=i.merchant_owner_id
      AND l.product_id=i.marketplace_product_id AND p.source='wms_checkout_rehearsal'
      AND p.source_business_id=i.merchant_business_id AND p.business_product_id IS NULL AND p.is_active=false AND p.is_available=false
      AND p.is_digital=false AND p.quantity_available=0 AND p.reserved_quantity=0 AND p.currency=i.currency
      AND l.quantity=i.quantity AND l.unit_price_cents=i.unit_minor AND l.total_price_cents=i.line_minor AND l.fulfilled_quantity=0
      AND ord.status='paid' AND s.status='paid' AND ord.currency_code=i.currency AND s.currency_code=i.currency
      AND ord.subtotal_cents=i.line_minor AND ord.total_cents=i.accepted_total_minor
      AND s.subtotal_cents=i.line_minor AND s.total_cents=i.accepted_total_minor
      AND ord.tax_cents=0 AND ord.shipping_cents=0 AND ord.discount_cents=0 AND s.tax_cents=0 AND s.shipping_cents=0 AND s.discount_cents=0
      AND ord.payment_method='card' AND ord.bonus_paid_minor=0 AND ord.credit_paid_minor=0
      AND s.bonus_paid_minor=0 AND s.credit_paid_minor=0 AND s.manual_paid_minor=0
      AND NOT EXISTS(SELECT 1 FROM marketplace_suborders z WHERE z.order_id=ord.id AND z.id<>s.id)
      AND NOT EXISTS(SELECT 1 FROM marketplace_order_items z WHERE z.order_id=ord.id AND z.id<>l.id)
      AND NOT EXISTS(SELECT 1 FROM marketplace_stock_reservations z WHERE z.order_id=ord.id)
      AND NOT EXISTS(SELECT 1 FROM marketplace_credit_allocations z WHERE z.order_id=ord.id)
      AND NOT EXISTS(SELECT 1 FROM marketplace_manual_payments z WHERE z.order_id=ord.id)
      AND NOT EXISTS(SELECT 1 FROM order_return_requests z WHERE z.order_id=ord.id AND z.status NOT IN ('declined','cancelled'))
    FOR UPDATE OF l,s,p FOR SHARE OF b,u;
  IF NOT FOUND THEN RAISE EXCEPTION 'checkout lineage invalid' USING ERRCODE='23514'; END IF;
  SELECT * INTO proof FROM wms_checkout_tender_attestations p WHERE p.allocation_id=i.tender_allocation_id
    AND p.order_id=ord.id AND p.buyer_id=i.buyer_id AND p.currency=i.currency
    AND p.amount_minor=i.accepted_total_minor AND p.authority='synthetic_rehearsal_only';
  IF NOT FOUND THEN RAISE EXCEPTION 'synthetic rail authority missing' USING ERRCODE='23514'; END IF;
  PERFORM 1 FROM marketplace_transactions t WHERE t.id=proof.transaction_id AND t.order_id=ord.id
    AND t.status='succeeded' AND t.completed_at IS NOT NULL AND upper(t.currency)=i.currency AND t.amount_cents=proof.amount_minor
    AND t.refunded_amount_cents=0 AND t.payment_intent_id ~ '^pi_[A-Za-z0-9]+$'
    AND NOT coalesce(t.metadata ? 'externalDisputeIds',false)
    AND NOT EXISTS(SELECT 1 FROM marketplace_transactions z WHERE z.order_id=ord.id AND z.id<>t.id)
    AND NOT EXISTS(SELECT 1 FROM marketplace_transaction_refunds z WHERE z.order_id=ord.id OR z.transaction_id=t.id)
    AND NOT EXISTS(SELECT 1 FROM stripe_chargebacks z WHERE z.stripe_payment_intent_id=t.payment_intent_id)
    FOR UPDATE OF t;
  IF NOT FOUND THEN RAISE EXCEPTION 'synthetic tender invalid' USING ERRCODE='23514'; END IF;
  -- No stock insertion: require the exact already-reserved, QA-proven units.
  SELECT s.state INTO status FROM wms_out_status s WHERE s.id=h.order_id AND s.custody_id=i.custody_id;
  SELECT coalesce(sum(m.reserve_delta),0) INTO allocated FROM wms_pick_tasks t JOIN wms_movements m ON m.id=t.id
    JOIN wms_receipt_lines r ON r.id=t.receipt_line AND r.custody_id=t.custody_id
    JOIN wms_assembly_outputs x ON x.lpn_id=r.lpn_id AND x.custody_id=r.custody_id
    JOIN wms_assembly_quality_releases q ON q.plan_id=x.plan_id
    WHERE t.order_id=h.order_id AND t.custody_id=i.custody_id AND m.kind='reserve' AND r.sku_id=i.sku_id
      AND (i.lot IS NULL OR i.lot=r.lot) AND (i.serial IS NULL OR i.serial=r.serial)
      AND NOT EXISTS(SELECT 1 FROM wms_movements z WHERE z.reservation_id=m.id AND z.kind='unreserve');
  IF status IS DISTINCT FROM 'allocated' OR allocated<>i.quantity
    OR NOT EXISTS(SELECT 1 FROM wms_out_lines l WHERE l.order_id=h.order_id AND l.custody_id=i.custody_id
      AND l.sku_id=i.sku_id AND l.units=i.quantity AND l.lot IS NOT DISTINCT FROM i.lot AND l.serial IS NOT DISTINCT FROM i.serial) THEN
    RAISE EXCEPTION 'checkout allocation invalid' USING ERRCODE='23514';
  END IF;
  SELECT * INTO prior FROM wms_checkout_bound_items b WHERE b.intent_id=i.id;
  IF FOUND THEN RETURN QUERY SELECT i.id,true; RETURN; END IF;
  INSERT INTO wms_checkout_bound_items(intent_id,checkout_request_id,order_id,order_item_id,hold_order_id,tender_allocation_id,transaction_id)
    VALUES(i.id,i.checkout_request_id,i.marketplace_order_id,i.marketplace_order_item_id,i.hold_order_id,i.tender_allocation_id,proof.transaction_id);
  RETURN QUERY SELECT i.id,false;
END $$;
REVOKE ALL ON FUNCTION wms_rehearse_checkout_bind(uuid,uuid,uuid,bigint,uuid) FROM PUBLIC;
