-- Source-only observational bridge. The Station promise is synthetic and
-- cannot release the canonical hold. A real WMS package-to-Station receipt
-- link does not exist. No new write, stock ledger, shipment or earnings entry.
CREATE FUNCTION wms_inspect_station_handoff(p_intent uuid,p_scope uuid,p_station uuid,p_actor uuid)
RETURNS TABLE(checkpoint text,warehouse_phase text,issues text[],synthetic_rehearsal boolean,
 verified_funding boolean,dispatch_authorized boolean,station_receipt_verified boolean,
 pickup_authorized boolean,earnings_authorized boolean,settlement_authorized boolean)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE i wms_checkout_line_intents%ROWTYPE; sel wms_station_selected_promises%ROWTYPE;
  bound wms_checkout_bound_items%ROWTYPE; h wms_commerce_order_holds%ROWTYPE;
  phase text; allocated bigint; matched integer; blocked text[]:=ARRAY[
   'verified_rail_capture_missing','commercial_dispatch_disabled','order_specific_package_station_receipt_missing',
   'verified_recipient_pickup_missing','merchant_earnings_reconciliation_missing'];
BEGIN
 IF session_user<>'proof_station_handoff_reader' OR inet_server_addr() IS NOT NULL
  OR coalesce(current_setting('wms_station_rehearsal.socket_path',true),'')!~'^/tmp/oxsteed-wms-assembly\.[A-Za-z0-9]{8}$'
  OR current_setting('transaction_read_only')<>'on' OR current_setting('transaction_isolation')<>'repeatable read' THEN
  RAISE EXCEPTION 'synthetic read-only Station handoff reviewer required' USING ERRCODE='42501';
 END IF;
 -- Trusted fixture-service actor context only, not arbitrary end-user SQL.
 -- Deny wrong actor/tenant/site uniformly before exposing any order state.
 SELECT x.* INTO i FROM wms_checkout_line_intents x
  JOIN wms_custodies c ON c.id=x.custody_id AND c.tenant_id=x.tenant_id AND c.client_id=x.client_id AND c.warehouse_id=x.warehouse_id AND c.active
  JOIN wms_clients cl ON cl.id=c.client_id AND cl.tenant_id=c.tenant_id AND cl.owner_kind='merchant' AND cl.business_id=x.merchant_business_id AND cl.active
  JOIN wms_tenants t ON t.id=c.tenant_id AND t.active
  JOIN businesses op ON op.id=t.operator_business_id AND op.is_active AND op.deleted_at IS NULL
  JOIN warehouses w ON w.id=c.warehouse_id AND w.is_active AND w.country='HT'
  JOIN wms_assignments a ON a.custody_id=c.id AND a.user_id=p_actor
  JOIN users u ON u.id=a.user_id AND u.is_active AND u.deleted_at IS NULL AND upper(trim(u.country))='HT'
  JOIN wms_dispatch_grants g ON g.custody_id=c.id AND g.user_id=a.user_id AND g.can_plan AND g.can_pick AND g.can_ship
  JOIN wms_station_selected_promises st ON st.intent_id=x.id AND st.station_id=p_station
  WHERE x.id=p_intent AND x.custody_id=p_scope;
 IF NOT FOUND THEN RAISE EXCEPTION 'handoff review unavailable' USING ERRCODE='23514'; END IF;
 SELECT * INTO sel FROM wms_station_selected_promises x WHERE x.intent_id=i.id AND x.station_id=p_station;
 SELECT s.state INTO phase FROM wms_out_status s WHERE s.id=i.hold_order_id AND s.custody_id=i.custody_id;
 IF phase IS NULL THEN blocked:=array_append(blocked,'custody_hold_missing'); END IF;
 IF phase='cancelled' THEN blocked:=array_append(blocked,'hold_cancelled'); END IF;
 IF phase NOT IN ('allocated','cancelled') THEN blocked:=array_append(blocked,'unexpected_dispatch_phase'); END IF;
 SELECT b.* INTO bound FROM wms_checkout_bound_items b
  JOIN wms_station_confirmed_promises p ON p.intent_id=b.intent_id AND p.request_id=b.checkout_request_id AND p.station_id=p_station
  WHERE b.intent_id=i.id AND b.checkout_request_id=i.checkout_request_id AND b.order_id=i.marketplace_order_id
    AND b.order_item_id=i.marketplace_order_item_id AND b.hold_order_id=i.hold_order_id AND b.tender_allocation_id=i.tender_allocation_id;
 IF NOT FOUND THEN
  RETURN QUERY SELECT 'awaiting_confirmed_promise'::text,coalesce(phase,'unknown'),array_append(blocked,'immutable_review_missing'),
    true,false,false,false,false,false,false; RETURN;
 END IF;
 -- Scope and proof are immutable but current eligibility and order may have
 -- changed. This is a read-only snapshot, never a renewed authority.
 IF NOT EXISTS(SELECT 1 FROM credit_stations st
   JOIN wms_station_seller_eligibility e ON e.station_id=st.id
   JOIN wms_station_quote_intents q ON q.id=sel.quote_id AND q.intent_id=i.id AND q.station_id=st.id
   JOIN wms_station_buyer_attestations a ON a.id=sel.attestation_id AND a.buyer_id=i.buyer_id AND a.intent_id=i.id AND a.station_id=st.id
   JOIN wms_portal_scopes p ON p.id=i.custody_id AND p.owner_id=i.merchant_owner_id AND p.country='HT' AND p.can_request
   JOIN wms_commerce_grants cg ON cg.custody_id=i.custody_id AND cg.user_id=i.merchant_owner_id AND cg.can_bind
   JOIN wms_commerce_bindings cb ON cb.business_product_id=i.business_product_id AND cb.variant_id=i.variant_id
     AND cb.sku_id=i.sku_id AND cb.custody_id=i.custody_id AND cb.country='HT'
   JOIN wms_commerce_offers cf ON cf.id=i.offer_id AND cf.business_product_id=cb.business_product_id AND cf.revision=i.offer_revision
     AND cf.actor_id=i.merchant_owner_id AND cf.currency=i.currency AND cf.decimals=i.minor_exponent AND cf.unit_minor=i.unit_minor
   JOIN business_product_variants v ON v.id=i.variant_id AND v.product_id=i.business_product_id
   JOIN business_products bp ON bp.id=v.product_id AND bp.business_id=i.merchant_business_id AND bp.is_active AND bp.deleted_at IS NULL
   JOIN country_packs cp ON cp.code='HT' AND cp.currency_code=i.currency AND cp.status IN ('active','coming_soon')
   JOIN currency_minor_units mu ON mu.currency_code=cp.currency_code AND mu.exponent=i.minor_exponent
   WHERE st.id=p_station AND st.status='active' AND st.country_code='HT' AND st.name=q.station_public_name
     AND e.custody_id=i.custody_id AND e.tenant_id=i.tenant_id AND e.client_id=i.client_id AND e.warehouse_id=i.warehouse_id
     AND e.merchant_business_id=i.merchant_business_id AND e.active AND e.valid_until>statement_timestamp()
     AND q.mode='station_pickup' AND q.currency=i.currency AND q.item_minor=i.line_minor AND q.total_minor=i.accepted_total_minor
     AND q.issued_at<=sel.selected_at AND q.valid_until>statement_timestamp()
     AND a.authority='synthetic_rehearsal_only' AND a.consented_at<=sel.selected_at
     AND NOT a.revoked AND a.valid_until>statement_timestamp()) THEN
   blocked:=array_append(blocked,'station_or_identity_review_stale');
 END IF;
 IF NOT EXISTS(SELECT 1 FROM marketplace_orders o JOIN marketplace_suborders s ON s.order_id=o.id
   JOIN marketplace_order_items l ON l.order_id=o.id AND l.suborder_id=s.id
   JOIN marketplace_products p ON p.id=l.product_id
   JOIN businesses b ON b.id=s.seller_business_id AND b.user_id=s.seller_owner_id AND b.is_active AND b.deleted_at IS NULL
   JOIN users u ON u.id=o.customer_id AND u.is_active AND u.deleted_at IS NULL
   JOIN wms_checkout_tender_attestations a ON a.allocation_id=i.tender_allocation_id AND a.order_id=o.id
   JOIN marketplace_transactions t ON t.id=a.transaction_id AND t.order_id=o.id
   WHERE o.id=i.marketplace_order_id AND o.customer_id=i.buyer_id AND s.id=i.marketplace_suborder_id
     AND s.seller_business_id=i.merchant_business_id AND s.seller_owner_id=i.merchant_owner_id
     AND l.id=i.marketplace_order_item_id AND l.product_id=i.marketplace_product_id
     AND p.source='wms_checkout_rehearsal' AND p.source_business_id=i.merchant_business_id AND p.business_product_id IS NULL
     AND NOT p.is_active AND NOT p.is_available AND p.quantity_available=0 AND p.reserved_quantity=0 AND NOT p.is_digital AND p.currency=i.currency
     AND o.status='paid' AND s.status='paid' AND o.payment_method='card' AND o.currency_code=i.currency AND s.currency_code=i.currency
     AND o.total_cents=i.accepted_total_minor AND s.total_cents=i.accepted_total_minor
     AND o.subtotal_cents=i.line_minor AND s.subtotal_cents=i.line_minor
     AND o.tax_cents=0 AND o.shipping_cents=0 AND o.discount_cents=0 AND s.tax_cents=0 AND s.shipping_cents=0 AND s.discount_cents=0
     AND o.bonus_paid_minor=0 AND o.credit_paid_minor=0 AND s.bonus_paid_minor=0 AND s.credit_paid_minor=0 AND s.manual_paid_minor=0
     AND l.quantity=i.quantity AND l.unit_price_cents=i.unit_minor AND l.total_price_cents=i.line_minor AND l.fulfilled_quantity=0
     AND a.buyer_id=i.buyer_id AND a.currency=i.currency AND a.amount_minor=i.accepted_total_minor AND a.authority='synthetic_rehearsal_only'
     AND t.id=bound.transaction_id AND t.status='succeeded' AND t.completed_at>sel.selected_at AND upper(t.currency)=i.currency
     AND t.amount_cents=i.accepted_total_minor AND t.refunded_amount_cents=0 AND t.payment_intent_id ~ '^pi_[A-Za-z0-9]+$'
     AND NOT coalesce(t.metadata ? 'externalDisputeIds',false)
     AND NOT EXISTS(SELECT 1 FROM marketplace_suborders z WHERE z.order_id=o.id AND z.id<>s.id)
     AND NOT EXISTS(SELECT 1 FROM marketplace_order_items z WHERE z.order_id=o.id AND z.id<>l.id)
     AND NOT EXISTS(SELECT 1 FROM marketplace_transactions z WHERE z.order_id=o.id AND z.id<>t.id)
     AND NOT EXISTS(SELECT 1 FROM marketplace_transaction_refunds z WHERE z.order_id=o.id OR z.transaction_id=t.id)
     AND NOT EXISTS(SELECT 1 FROM stripe_chargebacks z WHERE z.stripe_payment_intent_id=t.payment_intent_id)
     AND NOT EXISTS(SELECT 1 FROM marketplace_stock_reservations z WHERE z.order_id=o.id)
     AND NOT EXISTS(SELECT 1 FROM marketplace_credit_allocations z WHERE z.order_id=o.id)
     AND NOT EXISTS(SELECT 1 FROM marketplace_manual_payments z WHERE z.order_id=o.id)
     AND NOT EXISTS(SELECT 1 FROM order_return_requests z WHERE z.order_id=o.id AND z.status NOT IN ('declined','cancelled'))) THEN
   blocked:=array_append(blocked,'order_or_tender_review_stale');
 END IF;
 SELECT * INTO h FROM wms_commerce_order_holds x WHERE x.order_id=i.hold_order_id AND x.custody_id=i.custody_id;
 SELECT count(*) INTO matched FROM wms_out_lines l WHERE l.order_id=i.hold_order_id AND l.custody_id=i.custody_id
   AND l.sku_id=i.sku_id AND l.units=i.quantity AND l.lot IS NOT DISTINCT FROM i.lot AND l.serial IS NOT DISTINCT FROM i.serial;
 SELECT coalesce(sum(m.reserve_delta),0) INTO allocated FROM wms_pick_tasks t
   JOIN wms_movements m ON m.id=t.id AND m.custody_id=t.custody_id AND m.kind='reserve'
   JOIN wms_receipt_lines r ON r.id=t.receipt_line AND r.custody_id=t.custody_id
   JOIN wms_assembly_outputs x ON x.lpn_id=r.lpn_id AND x.custody_id=r.custody_id
   JOIN wms_assembly_quality_releases qr ON qr.plan_id=x.plan_id
   WHERE t.order_id=i.hold_order_id AND t.custody_id=i.custody_id AND r.sku_id=i.sku_id
     AND (i.lot IS NULL OR r.lot=i.lot) AND (i.serial IS NULL OR r.serial=i.serial)
     AND NOT EXISTS(SELECT 1 FROM wms_movements z WHERE z.reservation_id=m.id AND z.kind='unreserve');
 IF h.order_id IS NULL OR (h.business_product_id,h.variant_id,h.sku_id,h.offer_id,h.request_id,h.fingerprint,h.units,h.lot,h.serial)
   IS DISTINCT FROM (i.business_product_id,i.variant_id,i.sku_id,i.offer_id,i.hold_request_id,i.hold_fingerprint,i.quantity,i.lot,i.serial)
   OR matched<>1 OR (SELECT count(*) FROM wms_out_lines l WHERE l.order_id=i.hold_order_id AND l.custody_id=i.custody_id)<>1
   OR allocated<>i.quantity OR phase IS DISTINCT FROM 'allocated' THEN
   blocked:=array_append(blocked,'reserved_qa_custody_unavailable');
 END IF;
 -- A genuine package and ship movement would require the currently closed
 -- dispatch guard to be separately replaced with proved real authority.
 -- Neither a different outbound shipment nor parcel tracking may stand in.
 IF EXISTS(SELECT 1 FROM wms_out_steps x WHERE x.order_id=i.hold_order_id AND x.custody_id=i.custody_id AND x.phase IN ('packed','staged','shipped'))
   OR EXISTS(SELECT 1 FROM wms_pick_tasks t JOIN wms_movements m ON m.task_id=t.id AND m.custody_id=t.custody_id
     WHERE t.order_id=i.hold_order_id AND t.custody_id=i.custody_id AND m.kind IN ('pick','pack','stage','ship')) THEN
   blocked:=array_append(blocked,'unexpected_physical_progress');
 END IF;
 RETURN QUERY SELECT CASE WHEN cardinality(blocked)=5 THEN 'reserved_review_only' ELSE 'blocked_review' END,
   coalesce(phase,'unknown'),blocked,true,false,false,false,false,false,false;
END $$;
REVOKE ALL ON FUNCTION wms_inspect_station_handoff(uuid,uuid,uuid,uuid) FROM PUBLIC;
