-- W09 source-only rehearsal. Canonical checkout currently has no named
-- Station fulfillment mode. These private fixture contracts are not migrations,
-- real price policy, authenticated guest proof, tender or physical custody.
CREATE TABLE credit_stations (
 id uuid PRIMARY KEY, owner_user_id uuid NOT NULL REFERENCES users(id),
 country_code char(2) NOT NULL,name text NOT NULL,status text NOT NULL
);
CREATE TABLE wms_station_seller_eligibility (
 station_id uuid NOT NULL REFERENCES credit_stations,custody_id uuid NOT NULL,
 tenant_id uuid NOT NULL,client_id uuid NOT NULL,warehouse_id integer NOT NULL,
 merchant_business_id integer NOT NULL REFERENCES businesses(id),
 active boolean NOT NULL,valid_until timestamptz NOT NULL,
 PRIMARY KEY(station_id,custody_id,merchant_business_id),
 FOREIGN KEY(custody_id,tenant_id,client_id,warehouse_id) REFERENCES wms_custodies(id,tenant_id,client_id,warehouse_id)
);
-- Exactly one synthetic approved quote per checkout intent. All fees are
-- explicitly zero solely for this restricted fixture; no live HTG/card approval.
CREATE TABLE wms_station_quote_intents (
 id uuid PRIMARY KEY,intent_id uuid NOT NULL UNIQUE REFERENCES wms_checkout_line_intents,
 station_id uuid NOT NULL REFERENCES credit_stations,station_public_name text NOT NULL CHECK(length(trim(station_public_name))>0),
 station_country char(2) NOT NULL CHECK(station_country='HT'),revision integer NOT NULL CHECK(revision>0),
 mode text NOT NULL CHECK(mode='station_pickup'),currency char(3) NOT NULL,
 item_minor bigint NOT NULL CHECK(item_minor>0),tax_minor bigint NOT NULL CHECK(tax_minor=0),
 shipping_minor bigint NOT NULL CHECK(shipping_minor=0),station_fee_minor bigint NOT NULL CHECK(station_fee_minor=0),
 total_minor bigint NOT NULL CHECK(total_minor=item_minor+tax_minor+shipping_minor+station_fee_minor),
 tender text NOT NULL CHECK(tender='card'),authority text NOT NULL CHECK(authority='synthetic_rehearsal_only'),
 issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),valid_until timestamptz NOT NULL CHECK(valid_until>issued_at),
 UNIQUE(id,intent_id,station_id)
);
-- Owner-only disposable identity/consent fixture. No phone, PIN, address,
-- provider token, or caller-supplied proof boolean. A real authorized identity
-- source for a guest without a personal device remains absent.
CREATE TABLE wms_station_buyer_attestations (
 id uuid PRIMARY KEY,intent_id uuid NOT NULL REFERENCES wms_checkout_line_intents,
 station_id uuid NOT NULL REFERENCES credit_stations,buyer_id uuid NOT NULL REFERENCES users(id),
 kind text NOT NULL CHECK(kind='assisted_no_phone_identity_review'),
 authority text NOT NULL CHECK(authority='synthetic_rehearsal_only'),
 consented_at timestamptz NOT NULL,valid_until timestamptz NOT NULL CHECK(valid_until>consented_at),
 revoked boolean NOT NULL DEFAULT false,
 UNIQUE(id,intent_id,station_id,buyer_id)
);
CREATE TABLE wms_station_selected_promises (
 intent_id uuid PRIMARY KEY REFERENCES wms_checkout_line_intents,
 request_id uuid NOT NULL UNIQUE,station_id uuid NOT NULL REFERENCES credit_stations,
 quote_id uuid NOT NULL UNIQUE,attestation_id uuid NOT NULL UNIQUE,buyer_id uuid NOT NULL,
 selected_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(quote_id,intent_id,station_id) REFERENCES wms_station_quote_intents(id,intent_id,station_id),
 FOREIGN KEY(attestation_id,intent_id,station_id,buyer_id)
   REFERENCES wms_station_buyer_attestations(id,intent_id,station_id,buyer_id),
 UNIQUE(intent_id,request_id,station_id)
);
CREATE TABLE wms_station_confirmed_promises (
 intent_id uuid PRIMARY KEY REFERENCES wms_checkout_bound_items,
 request_id uuid NOT NULL UNIQUE,station_id uuid NOT NULL,
 reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(intent_id,request_id,station_id) REFERENCES wms_station_selected_promises(intent_id,request_id,station_id)
);
DO $$DECLARE tbl text;BEGIN
 FOREACH tbl IN ARRAY ARRAY['wms_station_quote_intents','wms_station_selected_promises','wms_station_confirmed_promises']
 LOOP EXECUTE format('CREATE TRIGGER immutable_station_proof BEFORE UPDATE OR DELETE OR TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable()',tbl); END LOOP;
END $$;

-- This exact existing synthetic writer login is trusted to pass authenticated
-- context, not a general SQL end-user role. All decisions are checked against
-- source records, not caller-provided currency/fee/identity or paid flags.
CREATE FUNCTION wms_rehearse_station_promise(intent uuid,request_key uuid,actor_buyer uuid,merchant integer,
 order_item bigint,hold_id uuid,site uuid,quote_key uuid,identity_key uuid,mode text,phase text)
RETURNS TABLE(reviewed_intent uuid,station_id uuid,replayed boolean,synthetic_rehearsal boolean,
 verified_funding boolean,payment_authorized boolean,dispatch_authorized boolean,pickup_authorized boolean,settlement_authorized boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE i wms_checkout_line_intents%ROWTYPE; q wms_station_quote_intents%ROWTYPE;
 ord marketplace_orders%ROWTYPE; sel wms_station_selected_promises%ROWTYPE;
 identity wms_station_buyer_attestations%ROWTYPE; h wms_commerce_order_holds%ROWTYPE;
 prior wms_station_confirmed_promises%ROWTYPE; payment_time timestamptz; region text; allocated bigint;
BEGIN
 IF session_user<>'proof_checkout_writer' OR inet_server_addr() IS NOT NULL
  OR current_setting('wms_station_rehearsal.socket_path',true) IS NULL
  OR current_setting('wms_station_rehearsal.socket_path',true)!~'^/tmp/oxsteed-wms-assembly\.[A-Za-z0-9]{8}$'
  OR current_setting('transaction_isolation')<>'read committed' THEN
  RAISE EXCEPTION 'synthetic station writer required' USING ERRCODE='42501';
 END IF;
 IF mode IS DISTINCT FROM 'station_pickup' OR phase IS NULL OR phase NOT IN ('select','review') THEN
  RAISE EXCEPTION 'unsupported fulfillment mode' USING ERRCODE='23514';
 END IF;
 -- Coarse fixture source locks fence mutable evidence and phantom refund/extra
 -- child/transaction inserts. Never deploy this global lock strategy.
 LOCK TABLE credit_stations,wms_station_seller_eligibility,wms_station_quote_intents,
   wms_station_buyer_attestations,marketplace_orders,marketplace_suborders,marketplace_order_items,
   marketplace_products,marketplace_transactions,marketplace_transaction_refunds,
   marketplace_credit_allocations,marketplace_manual_payments,marketplace_stock_reservations,
   stripe_chargebacks,order_return_requests IN SHARE MODE;
 SELECT * INTO i FROM wms_checkout_line_intents x WHERE x.id=intent AND x.checkout_request_id=request_key
  AND x.buyer_id=actor_buyer AND x.merchant_business_id=merchant AND x.marketplace_order_item_id=order_item AND x.hold_order_id=hold_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'station checkout identity invalid' USING ERRCODE='23514'; END IF;
 SELECT * INTO ord FROM marketplace_orders o WHERE o.id=i.marketplace_order_id AND o.customer_id=i.buyer_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'station order invalid' USING ERRCODE='23514'; END IF;
 region:=wms_lock_merchant(i.custody_id);
 IF region IS DISTINCT FROM 'HT' OR i.currency IS DISTINCT FROM 'HTG'
   OR NOT EXISTS(SELECT 1 FROM credit_stations s JOIN wms_station_seller_eligibility e ON e.station_id=s.id
    JOIN wms_custodies c ON c.id=e.custody_id AND c.active
    JOIN warehouses w ON w.id=c.warehouse_id AND w.is_active AND w.country='HT'
    JOIN wms_clients cl ON cl.id=c.client_id AND cl.active
    WHERE s.id=site AND s.status='active' AND s.country_code='HT' AND length(trim(s.name))>0
     AND e.active AND e.valid_until>clock_timestamp() AND e.custody_id=i.custody_id
     AND e.tenant_id=i.tenant_id AND e.client_id=i.client_id AND e.warehouse_id=i.warehouse_id
     AND e.merchant_business_id=i.merchant_business_id AND cl.business_id=i.merchant_business_id)
   OR NOT wms_lock_portal(i.custody_id,i.merchant_owner_id,region) THEN
  RAISE EXCEPTION 'station eligibility invalid' USING ERRCODE='23514';
 END IF;
 PERFORM 1 FROM country_packs p JOIN currency_minor_units u ON u.currency_code=p.currency_code
  WHERE p.code=region AND p.currency_code=i.currency AND u.exponent=i.minor_exponent
    AND p.status IN ('active','coming_soon') FOR SHARE OF p,u;
 IF NOT FOUND THEN RAISE EXCEPTION 'station native denomination invalid' USING ERRCODE='23514'; END IF;
 SELECT * INTO q FROM wms_station_quote_intents z WHERE z.id=quote_key AND z.intent_id=i.id AND z.station_id=site;
 SELECT * INTO identity FROM wms_station_buyer_attestations a WHERE a.id=identity_key AND a.intent_id=i.id
  AND a.buyer_id=i.buyer_id AND a.station_id=site;
 IF q.id IS NULL OR identity.id IS NULL OR q.mode IS DISTINCT FROM mode OR q.currency IS DISTINCT FROM i.currency
   OR NOT EXISTS(SELECT 1 FROM credit_stations st WHERE st.id=site AND st.name=q.station_public_name AND st.country_code=q.station_country)
   OR q.item_minor IS DISTINCT FROM i.line_minor OR q.total_minor IS DISTINCT FROM i.accepted_total_minor
   OR q.issued_at>clock_timestamp() OR q.valid_until<=clock_timestamp() OR identity.consented_at>clock_timestamp()
   OR identity.valid_until<=clock_timestamp() OR identity.revoked
   OR ord.payment_method IS DISTINCT FROM q.tender OR ord.currency_code IS DISTINCT FROM q.currency
   OR ord.total_cents IS DISTINCT FROM q.total_minor OR ord.subtotal_cents IS DISTINCT FROM q.item_minor
   OR ord.tax_cents<>q.tax_minor OR ord.shipping_cents<>q.shipping_minor OR ord.discount_cents<>0
   OR ord.bonus_paid_minor<>0 OR ord.credit_paid_minor<>0
 THEN RAISE EXCEPTION 'station terms or identity proof invalid' USING ERRCODE='23514'; END IF;
 SELECT * INTO h FROM wms_commerce_order_holds x WHERE x.order_id=i.hold_order_id AND x.custody_id=i.custody_id;
 IF NOT FOUND OR (h.business_product_id,h.variant_id,h.sku_id,h.offer_id,h.request_id,h.fingerprint,h.units,h.lot,h.serial)
  IS DISTINCT FROM (i.business_product_id,i.variant_id,i.sku_id,i.offer_id,i.hold_request_id,i.hold_fingerprint,i.quantity,i.lot,i.serial)
  OR NOT EXISTS(SELECT 1 FROM wms_out_status w WHERE w.id=h.order_id AND w.custody_id=i.custody_id AND w.state='allocated')
 THEN RAISE EXCEPTION 'station hold invalid' USING ERRCODE='23514'; END IF;
 PERFORM 1 FROM wms_commerce_grants g WHERE g.custody_id=i.custody_id AND g.user_id=i.merchant_owner_id AND g.can_bind FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'station seller grant invalid' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM wms_commerce_bindings b JOIN wms_commerce_offers f ON f.business_product_id=b.business_product_id
   WHERE b.business_product_id=i.business_product_id AND b.variant_id=i.variant_id AND b.sku_id=i.sku_id AND b.custody_id=i.custody_id
    AND b.country=region AND f.id=i.offer_id AND f.revision=i.offer_revision AND f.actor_id=i.merchant_owner_id
    AND f.currency=i.currency AND f.decimals=i.minor_exponent AND f.unit_minor=i.unit_minor)
  OR NOT wms_lock_variant(i.merchant_business_id,i.variant_id) THEN
   RAISE EXCEPTION 'station accepted offer invalid' USING ERRCODE='23514'; END IF;
 SELECT coalesce(sum(m.reserve_delta),0) INTO allocated FROM wms_pick_tasks t JOIN wms_movements m ON m.id=t.id
   JOIN wms_receipt_lines r ON r.id=t.receipt_line AND r.custody_id=t.custody_id
   JOIN wms_assembly_outputs x ON x.lpn_id=r.lpn_id AND x.custody_id=r.custody_id
   JOIN wms_assembly_quality_releases qr ON qr.plan_id=x.plan_id
   WHERE t.order_id=h.order_id AND t.custody_id=i.custody_id AND m.kind='reserve' AND r.sku_id=i.sku_id
    AND (i.lot IS NULL OR i.lot=r.lot) AND (i.serial IS NULL OR i.serial=r.serial)
    AND NOT EXISTS(SELECT 1 FROM wms_movements z WHERE z.reservation_id=m.id AND z.kind='unreserve');
 IF allocated<>i.quantity OR NOT EXISTS(SELECT 1 FROM wms_out_lines l WHERE l.order_id=h.order_id AND l.custody_id=i.custody_id
   AND l.sku_id=i.sku_id AND l.units=i.quantity AND l.lot IS NOT DISTINCT FROM i.lot AND l.serial IS NOT DISTINCT FROM i.serial) THEN
  RAISE EXCEPTION 'station reserved QA quantity invalid' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM marketplace_order_items l JOIN marketplace_suborders s ON s.id=l.suborder_id
   JOIN marketplace_products p ON p.id=l.product_id
   JOIN businesses b ON b.id=s.seller_business_id AND b.user_id=s.seller_owner_id AND b.is_active AND b.deleted_at IS NULL
   JOIN users u ON u.id=i.buyer_id AND u.is_active AND u.deleted_at IS NULL
   WHERE l.id=i.marketplace_order_item_id AND l.order_id=ord.id AND s.id=i.marketplace_suborder_id AND s.order_id=ord.id
    AND s.seller_business_id=i.merchant_business_id AND s.seller_owner_id=i.merchant_owner_id
    AND l.product_id=i.marketplace_product_id AND p.source='wms_checkout_rehearsal'
    AND p.source_business_id=i.merchant_business_id AND p.business_product_id IS NULL AND p.is_active=false AND p.is_available=false
    AND p.is_digital=false AND p.quantity_available=0 AND p.reserved_quantity=0 AND p.currency=i.currency
    AND l.quantity=i.quantity AND l.unit_price_cents=i.unit_minor AND l.total_price_cents=i.line_minor AND l.fulfilled_quantity=0
    AND s.status=ord.status AND s.currency_code=i.currency AND s.subtotal_cents=i.line_minor AND s.total_cents=i.accepted_total_minor
    AND s.tax_cents=0 AND s.shipping_cents=0 AND s.discount_cents=0 AND s.bonus_paid_minor=0 AND s.credit_paid_minor=0 AND s.manual_paid_minor=0)
  OR EXISTS(SELECT 1 FROM marketplace_suborders z WHERE z.order_id=ord.id AND z.id<>i.marketplace_suborder_id)
  OR EXISTS(SELECT 1 FROM marketplace_order_items z WHERE z.order_id=ord.id AND z.id<>i.marketplace_order_item_id)
  OR EXISTS(SELECT 1 FROM marketplace_stock_reservations z WHERE z.order_id=ord.id)
  OR EXISTS(SELECT 1 FROM marketplace_credit_allocations z WHERE z.order_id=ord.id)
  OR EXISTS(SELECT 1 FROM marketplace_manual_payments z WHERE z.order_id=ord.id)
  OR EXISTS(SELECT 1 FROM order_return_requests z WHERE z.order_id=ord.id AND z.status NOT IN ('declined','cancelled'))
 THEN RAISE EXCEPTION 'station seller/item lineage invalid' USING ERRCODE='23514'; END IF;
 SELECT * INTO sel FROM wms_station_selected_promises z WHERE z.intent_id=i.id;
 IF sel.intent_id IS NOT NULL AND (sel.request_id,sel.station_id,sel.quote_id,sel.attestation_id,sel.buyer_id)
   IS DISTINCT FROM (request_key,site,quote_key,identity_key,actor_buyer) THEN
  RAISE EXCEPTION 'changed station selection' USING ERRCODE='23514'; END IF;
 IF phase='select' THEN
  IF ord.status IS DISTINCT FROM 'pending' OR EXISTS(SELECT 1 FROM marketplace_transactions z WHERE z.order_id=ord.id)
    OR EXISTS(SELECT 1 FROM wms_checkout_tender_attestations z WHERE z.allocation_id=i.tender_allocation_id)
    OR EXISTS(SELECT 1 FROM wms_checkout_bound_items z WHERE z.intent_id=i.id) THEN
   RAISE EXCEPTION 'station selection must precede tender' USING ERRCODE='23514'; END IF;
  IF sel.intent_id IS NOT NULL THEN RETURN QUERY SELECT i.id,site,true,true,false,false,false,false,false; RETURN; END IF;
  INSERT INTO wms_station_selected_promises(intent_id,request_id,station_id,quote_id,attestation_id,buyer_id)
   VALUES(i.id,request_key,site,quote_key,identity_key,actor_buyer);
  RETURN QUERY SELECT i.id,site,false,true,false,false,false,false,false; RETURN;
 END IF;
 IF sel.intent_id IS NULL OR ord.status IS DISTINCT FROM 'paid'
    OR q.issued_at>sel.selected_at OR identity.consented_at>sel.selected_at THEN
  RAISE EXCEPTION 'pre-tender selection missing' USING ERRCODE='23514'; END IF;
 SELECT t.completed_at INTO payment_time FROM marketplace_transactions t JOIN wms_checkout_tender_attestations a ON a.transaction_id=t.id
  WHERE t.order_id=ord.id AND a.allocation_id=i.tender_allocation_id;
 IF payment_time IS NULL OR payment_time<=sel.selected_at THEN
  RAISE EXCEPTION 'tender did not follow station selection' USING ERRCODE='23514'; END IF;
 -- Invoke the existing actual immutable binding operation, no new stock ledger
 -- or payment authority. Its scoped exact paid/tender/QA/hold checks remain mandatory.
 PERFORM * FROM wms_rehearse_checkout_bind(i.id,request_key,actor_buyer,order_item,hold_id);
 SELECT * INTO prior FROM wms_station_confirmed_promises z WHERE z.intent_id=i.id;
 IF prior.intent_id IS NOT NULL THEN RETURN QUERY SELECT i.id,site,true,true,false,false,false,false,false; RETURN; END IF;
 INSERT INTO wms_station_confirmed_promises(intent_id,request_id,station_id) VALUES(i.id,request_key,site);
 RETURN QUERY SELECT i.id,site,false,true,false,false,false,false,false;
END $$;
REVOKE ALL ON FUNCTION wms_rehearse_station_promise(uuid,uuid,uuid,integer,bigint,uuid,uuid,uuid,uuid,text,text) FROM PUBLIC;
