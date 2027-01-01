-- W13 bounded rehearsal artifact, never an active migration.
BEGIN;
DO $$ BEGIN
 IF session_user<>'synthetic' OR current_database()<>'postgres' OR inet_server_addr() IS NOT NULL
 OR current_setting('server_version_num')::int NOT BETWEEN 160000 AND 169999
 THEN RAISE EXCEPTION 'disposable PG16 socket fixture required'; END IF;
END $$;
CREATE ROLE oxsteed_return_evidence_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
CREATE SCHEMA return_evidence AUTHORIZATION oxsteed_return_evidence_owner;
REVOKE ALL ON SCHEMA return_evidence FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO oxsteed_return_evidence_owner;
GRANT EXECUTE ON FUNCTION public.hub_ops_lock_site(uuid,uuid,text) TO oxsteed_return_evidence_owner;
GRANT SELECT(user_id,custody_id,can_review),UPDATE(custody_id) ON public.wms_assignments TO oxsteed_return_evidence_owner;
GRANT SELECT(id,role,is_active,deleted_at,is_banned,is_restricted,is_suspended),UPDATE(id) ON public.users TO oxsteed_return_evidence_owner;
GRANT SELECT(id,user_id),UPDATE(id) ON public.businesses TO oxsteed_return_evidence_owner;
GRANT SELECT(custody_id,origin_station_id,enabled,approved_at),UPDATE(custody_id) ON public.hub_commerce_sites TO oxsteed_return_evidence_owner;
GRANT SELECT(id,owner_user_id),UPDATE(id) ON public.credit_stations TO oxsteed_return_evidence_owner;
GRANT SELECT(id,custody_id,buyer_user_id,seller_business_id,marketplace_product_id,offer_id,station_id,quantity,unit_minor,tax_minor,total_minor,shipping_minor,currency_code,state,wms_order_id,shipment_id,return_shipment_id,canonical_marketplace_order_id,package_code),UPDATE(id) ON public.hub_marketplace_orders TO oxsteed_return_evidence_owner;
GRANT SELECT(order_id,buyer_user_id,reason_code,state,reviewed_by,reviewed_at,refund_approved_by),UPDATE(order_id) ON public.hub_marketplace_disputes TO oxsteed_return_evidence_owner;
GRANT SELECT(id,hub_marketplace_order_id,customer_id,status,payment_method,currency_code,fulfillment_method,shipping_cents,subtotal_cents,tax_cents,total_cents),UPDATE(id) ON public.marketplace_orders TO oxsteed_return_evidence_owner;
GRANT SELECT(order_id,product_id,quantity,unit_price_cents,total_price_cents) ON public.marketplace_order_items TO oxsteed_return_evidence_owner;
GRANT SELECT(id,hub_marketplace_order_id,hub_marketplace_return_order_id,sender_user_id,recipient_user_id,origin_station_id,dest_station_id,status,service_type,payment_mode,escrow_state,currency,declared_value_minor,sender_paid_minor,total_minor,delivered_at,arrived_dest_at,pending_handoff,driver_user_id),UPDATE(id) ON public.logistics_shipments TO oxsteed_return_evidence_owner;
GRANT SELECT(id,shipment_id,event_type,actor_user_id,station_id,created_at),UPDATE(id) ON public.logistics_custody_events TO oxsteed_return_evidence_owner;
GRANT SELECT(id,tenant_id,client_id,warehouse_id) ON public.wms_custodies TO oxsteed_return_evidence_owner;
GRANT SELECT(marketplace_product_id,custody_id,business_product_id,offer_id,plan_id,lot) ON public.hub_marketplace_listings TO oxsteed_return_evidence_owner;
GRANT SELECT(order_id,custody_id,business_product_id,variant_id,sku_id,offer_id,request_id,units,lot,serial) ON public.wms_commerce_order_holds TO oxsteed_return_evidence_owner;
GRANT SELECT(business_product_id,custody_id,sku_id,variant_id) ON public.wms_commerce_bindings TO oxsteed_return_evidence_owner;
GRANT SELECT(id,custody_id,state,package_code,line_count) ON public.wms_out_status TO oxsteed_return_evidence_owner;
GRANT SELECT(id,custody_id,order_id,sku_id,units,lot,serial) ON public.wms_out_lines TO oxsteed_return_evidence_owner;
GRANT SELECT(order_id,custody_id,command_id,phase) ON public.wms_out_steps TO oxsteed_return_evidence_owner;
GRANT SELECT(id,order_id,custody_id,actor_id,action,fingerprint) ON public.hub_marketplace_dispatch_permits TO oxsteed_return_evidence_owner;
GRANT SELECT(id,custody_id,actor_id,kind,fingerprint) ON public.wms_operations TO oxsteed_return_evidence_owner;
GRANT SELECT(plan_id,custody_id,lpn_id,operation_id) ON public.wms_assembly_quality_releases TO oxsteed_return_evidence_owner;
GRANT SELECT(id,custody_id,order_id,order_line,receipt_line,lpn_id) ON public.wms_pick_tasks TO oxsteed_return_evidence_owner;
GRANT SELECT(id,custody_id,tenant_id,client_id,warehouse_id,lpn_id,sku_id,lot,serial,expires_on,assembly_plan_id) ON public.wms_receipt_lines TO oxsteed_return_evidence_owner;
GRANT SELECT(id,custody_id,lpn_id,kind,line_id,reserve_delta,task_id,command_id,dispatch_line,ship_units) ON public.wms_movements TO oxsteed_return_evidence_owner;
SET LOCAL ROLE oxsteed_return_evidence_owner;
CREATE TABLE return_evidence.principals(login name PRIMARY KEY,actor uuid NOT NULL,site uuid NOT NULL,mode text NOT NULL CHECK(mode IN ('inspect','review')));
CREATE TABLE return_evidence.enrollments(site uuid PRIMARY KEY,active boolean NOT NULL DEFAULT false);
CREATE TABLE return_evidence.inspections(order_id uuid PRIMARY KEY,request_id uuid UNIQUE NOT NULL,site uuid NOT NULL,
 return_shipment uuid UNIQUE NOT NULL,actor uuid NOT NULL,source jsonb NOT NULL,manifest jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE return_evidence.reviews(order_id uuid PRIMARY KEY REFERENCES return_evidence.inspections,
 request_id uuid UNIQUE NOT NULL,actor uuid NOT NULL,decision text NOT NULL CHECK(decision IN ('hold_all','candidate_review')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE FUNCTION return_evidence.deny() RETURNS void LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'return evidence refused' USING ERRCODE='23514'; END $$;
CREATE FUNCTION return_evidence.immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM return_evidence.deny(); RETURN NULL; END $$;
CREATE TRIGGER immutable_inspection BEFORE UPDATE OR DELETE OR TRUNCATE ON return_evidence.inspections FOR EACH STATEMENT EXECUTE FUNCTION return_evidence.immutable();
CREATE TRIGGER immutable_review BEFORE UPDATE OR DELETE OR TRUNCATE ON return_evidence.reviews FOR EACH STATEMENT EXECUTE FUNCTION return_evidence.immutable();
CREATE FUNCTION return_evidence.authority(p_site uuid,p_mode text) RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a uuid;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN PERFORM return_evidence.deny(); END IF;
 SELECT actor INTO a FROM return_evidence.principals WHERE login=session_user AND site=p_site AND mode=p_mode FOR SHARE;
 IF NOT FOUND OR NOT public.hub_ops_lock_site(p_site,a,'operator') THEN PERFORM return_evidence.deny(); END IF;
 PERFORM 1 FROM return_evidence.enrollments WHERE site=p_site AND active FOR SHARE;
 IF NOT FOUND THEN PERFORM return_evidence.deny(); END IF;
 PERFORM 1 FROM public.wms_assignments WHERE custody_id=p_site AND user_id=a AND (p_mode<>'review' OR can_review) FOR SHARE;
 IF NOT FOUND THEN PERFORM return_evidence.deny(); END IF;
 RETURN a;
END $$;
-- Exact canonical six-event physical custody chain, not a delivered status
-- alone. Current station owner must equal final receipt actor in this
-- bounded cohort; transferred historic facility ownership requires review.
CREATE FUNCTION return_evidence.delivered(p_ship uuid,p_driver uuid,p_origin uuid,p_dest uuid,p_clerk uuid) RETURNS boolean
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE kinds text[]; stations uuid[]; actors uuid[];
BEGIN
 PERFORM 1 FROM public.logistics_custody_events WHERE shipment_id=p_ship
   AND event_type IN ('intake','driver_accepted','dispatched','handoff_pending','arrived_dest','delivered') FOR SHARE;
 SELECT array_agg(event_type ORDER BY created_at,id),array_agg(station_id ORDER BY created_at,id),array_agg(actor_user_id ORDER BY created_at,id)
 INTO kinds,stations,actors FROM public.logistics_custody_events WHERE shipment_id=p_ship
   AND event_type IN ('intake','driver_accepted','dispatched','handoff_pending','arrived_dest','delivered');
 RETURN coalesce(kinds=ARRAY['intake','driver_accepted','dispatched','handoff_pending','arrived_dest','delivered']
   AND stations=ARRAY[p_origin,p_origin,p_origin,p_dest,p_dest,p_dest] AND cardinality(actors)=6
   AND array_position(actors,NULL) IS NULL AND actors[2]=p_driver AND actors[4]=p_driver
   AND actors[1]<>p_driver AND actors[3]<>p_driver AND actors[5]<>p_driver AND actors[6]=p_clerk AND p_clerk<>p_driver,false);
END $$;
CREATE FUNCTION return_evidence.provenance(p_site uuid,p_order uuid,p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE source jsonb; pieces jsonb; expected int; original uuid; rev uuid; driver1 uuid; driver2 uuid; origin uuid; dest uuid; clerk1 uuid; clerk2 uuid; worder uuid; shipcmd uuid; lpn uuid; plan uuid; sku uuid; v_lot text; v_serial text; lineuuid uuid; total bigint; cnt int; tc int;
BEGIN
 -- Mutable authority links and parcel status remain locked for this evidence transaction.
 SELECT o.quantity,o.shipment_id,o.return_shipment_id,f.driver_user_id,r.driver_user_id,s.origin_station_id,o.station_id,
 dst.owner_user_id,src.owner_user_id,h.order_id,st.command_id,qa.lpn_id,qa.plan_id,h.sku_id,h.lot::text,h.serial::text,ol.id,
 jsonb_build_object('order',o.id,'return',r.id,'forward',f.id,'buyer',o.buyer_user_id,'seller',b.user_id,'reviewer',d.reviewed_by,'driverForward',f.driver_user_id,'driverReturn',r.driver_user_id,'reason',d.reason_code,'packed',w.package_code,'market',m.id,'shipCommand',st.command_id,'qaRelease',qa.operation_id)
 INTO STRICT expected,original,rev,driver1,driver2,origin,dest,clerk1,clerk2,worder,shipcmd,lpn,plan,sku,v_lot,v_serial,lineuuid,source
 FROM public.hub_marketplace_orders o
 JOIN public.hub_commerce_sites s ON s.custody_id=o.custody_id AND s.enabled AND s.approved_at IS NOT NULL
 JOIN public.businesses b ON b.id=o.seller_business_id
 JOIN public.credit_stations src ON src.id=s.origin_station_id
 JOIN public.credit_stations dst ON dst.id=o.station_id
 JOIN public.hub_marketplace_disputes d ON d.order_id=o.id AND d.buyer_user_id=o.buyer_user_id AND d.reviewed_by IS NOT NULL AND d.reviewed_at IS NOT NULL
 JOIN public.marketplace_orders m ON m.id=o.canonical_marketplace_order_id AND m.hub_marketplace_order_id=o.id AND m.customer_id=o.buyer_user_id
   AND m.payment_method='hub_credit_hold' AND m.currency_code='HTG' AND m.fulfillment_method='pickup' AND m.shipping_cents=0
   AND m.subtotal_cents=o.unit_minor*o.quantity AND m.tax_cents=o.tax_minor AND m.total_cents=o.total_minor
 JOIN public.logistics_shipments f ON f.id=o.shipment_id AND f.hub_marketplace_order_id=o.id AND f.hub_marketplace_return_order_id IS NULL
   AND f.sender_user_id=b.user_id AND f.recipient_user_id=o.buyer_user_id AND f.origin_station_id=s.origin_station_id AND f.dest_station_id=o.station_id
 JOIN public.logistics_shipments r ON r.id=o.return_shipment_id AND r.hub_marketplace_return_order_id=o.id AND r.hub_marketplace_order_id IS NULL
   AND r.sender_user_id=o.buyer_user_id AND r.recipient_user_id=b.user_id AND r.origin_station_id=o.station_id AND r.dest_station_id=s.origin_station_id
 JOIN public.hub_marketplace_listings l ON l.marketplace_product_id=o.marketplace_product_id AND l.offer_id=o.offer_id AND l.custody_id=o.custody_id
 JOIN public.wms_commerce_order_holds h ON h.order_id=o.wms_order_id AND h.custody_id=o.custody_id AND h.request_id=o.id
   AND h.offer_id=o.offer_id AND h.units=o.quantity AND h.business_product_id=l.business_product_id AND h.lot=l.lot
 JOIN public.wms_commerce_bindings cb ON cb.business_product_id=h.business_product_id AND cb.custody_id=h.custody_id AND cb.sku_id=h.sku_id AND cb.variant_id=h.variant_id
 JOIN public.wms_out_status w ON w.id=h.order_id AND w.custody_id=o.custody_id AND w.state='shipped' AND w.package_code=o.package_code AND w.line_count=1
 JOIN public.wms_out_lines ol ON ol.order_id=w.id AND ol.custody_id=w.custody_id AND ol.sku_id=h.sku_id AND ol.lot IS NOT DISTINCT FROM h.lot AND ol.serial IS NOT DISTINCT FROM h.serial AND ol.units=h.units
 JOIN public.wms_out_steps st ON st.order_id=w.id AND st.custody_id=w.custody_id AND st.phase='shipped'
 JOIN public.hub_marketplace_dispatch_permits permit ON permit.id=st.command_id AND permit.order_id=o.id AND permit.custody_id=o.custody_id AND permit.action='ship'
 JOIN public.wms_operations op ON op.id=st.command_id AND op.custody_id=o.custody_id AND op.actor_id=permit.actor_id AND op.fingerprint=permit.fingerprint AND op.kind='out_ship'
 JOIN public.wms_assembly_quality_releases qa ON qa.plan_id=l.plan_id AND qa.custody_id=o.custody_id
 WHERE o.id=p_order AND o.custody_id=p_site AND o.currency_code='HTG' AND o.shipping_minor=0 AND o.quantity>0
 AND ((o.state='return_received' AND d.state='return_authorized' AND m.status='completed' AND d.refund_approved_by IS NULL)
   OR (o.state='refunded' AND d.state='refunded' AND m.status='refunded' AND d.refund_approved_by IS NOT NULL AND d.refund_approved_by<>d.reviewed_by))
 AND d.reviewed_by NOT IN(o.buyer_user_id,b.user_id) AND p_actor NOT IN(o.buyer_user_id,b.user_id,d.reviewed_by,f.driver_user_id,r.driver_user_id)
 AND f.id<>r.id AND f.driver_user_id NOT IN(o.buyer_user_id,b.user_id) AND r.driver_user_id NOT IN(o.buyer_user_id,b.user_id)
 AND f.status='delivered' AND r.status='delivered' AND f.pending_handoff IS NULL AND r.pending_handoff IS NULL
 AND f.delivered_at IS NOT NULL AND r.delivered_at>=f.delivered_at AND f.arrived_dest_at IS NOT NULL AND r.arrived_dest_at IS NOT NULL
 AND f.payment_mode='credit_escrow' AND r.payment_mode='credit_escrow' AND f.service_type='station_station' AND r.service_type='station_station'
 AND f.escrow_state='released' AND r.escrow_state='released' AND f.currency='HTG' AND r.currency='HTG'
 AND f.declared_value_minor=o.total_minor AND r.declared_value_minor=o.total_minor AND f.sender_paid_minor=f.total_minor AND r.sender_paid_minor=r.total_minor AND f.total_minor>0 AND r.total_minor>0
 AND (SELECT count(*)=1 FROM public.wms_out_lines z WHERE z.order_id=w.id AND z.custody_id=w.custody_id)
 AND (SELECT count(*)=1 AND bool_and(i.product_id=o.marketplace_product_id AND i.quantity=o.quantity AND i.unit_price_cents=o.unit_minor AND i.total_price_cents=m.subtotal_cents)
   FROM public.marketplace_order_items i WHERE i.order_id=m.id)
 FOR SHARE OF o,s,b,src,dst,d,m,f,r;
 IF NOT FOUND OR NOT return_evidence.delivered(original,driver1,origin,dest,clerk1) OR NOT return_evidence.delivered(rev,driver2,dest,origin,clerk2) THEN PERFORM return_evidence.deny(); END IF;
 -- Use immutable original allocation/reserve and shipped quantity, not
 -- current inventory, refund totals, package label or a caller's SKU.
 SELECT count(*)::int,coalesce(sum(mv.ship_units),0)::bigint,
  jsonb_agg(jsonb_build_object('task',t.id,'line',rr.id,'ship',mv.id,'reserve',res.id,'sku',rr.sku_id,'lpn',rr.lpn_id,
    'plan',rr.assembly_plan_id,'lot',rr.lot,'serial',rr.serial,'expiry',rr.expires_on,'units',mv.ship_units) ORDER BY t.id)
 INTO cnt,total,pieces
 FROM public.wms_pick_tasks t
 JOIN public.wms_custodies c ON c.id=t.custody_id
 JOIN public.wms_receipt_lines rr ON rr.id=t.receipt_line AND rr.custody_id=p_site AND rr.lpn_id=t.lpn_id AND rr.lpn_id=lpn
   AND rr.sku_id=sku AND rr.lot::text IS NOT DISTINCT FROM v_lot AND rr.serial::text IS NOT DISTINCT FROM v_serial AND rr.assembly_plan_id=plan
   AND rr.tenant_id=c.tenant_id AND rr.client_id=c.client_id AND rr.warehouse_id=c.warehouse_id
 JOIN public.wms_movements res ON res.id=t.id AND res.kind='reserve' AND res.custody_id=p_site AND res.lpn_id=t.lpn_id AND res.line_id=rr.id
 JOIN public.wms_movements mv ON mv.task_id=t.id AND mv.kind='ship' AND mv.custody_id=p_site AND mv.command_id=shipcmd
   AND mv.dispatch_line=rr.id AND mv.lpn_id=rr.lpn_id AND mv.ship_units=res.reserve_delta AND mv.ship_units>0
 WHERE t.order_id=worder AND t.custody_id=p_site AND t.order_line=lineuuid;
 SELECT count(*)::int INTO tc FROM public.wms_pick_tasks t WHERE t.order_id=worder AND t.custody_id=p_site;
 IF cnt<1 OR cnt<>tc OR total<>expected OR cnt<>(SELECT count(DISTINCT j->>'task') FROM jsonb_array_elements(pieces) j)
 OR cnt<>(SELECT count(DISTINCT j->>'ship') FROM jsonb_array_elements(pieces) j)
 OR cnt<>(SELECT count(*) FROM public.wms_movements z WHERE z.command_id=shipcmd AND z.custody_id=p_site AND z.kind='ship') THEN PERFORM return_evidence.deny(); END IF;
 RETURN source||jsonb_build_object('allocations',pieces);
EXCEPTION WHEN NO_DATA_FOUND OR TOO_MANY_ROWS THEN PERFORM return_evidence.deny(); RETURN NULL;
END $$;
-- The requested manifest must account for every original shipped task.
-- Candidate units require an attested exact original lot/serial, but that
-- is not individual identity or sellable stock authority for bulk items.
CREATE FUNCTION return_evidence.validate_manifest(p_source jsonb,p_manifest jsonb) RETURNS jsonb
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE x jsonb; item jsonb; canonical jsonb; n bigint; good bigint; bad bigint; missing bigint;
BEGIN
 IF jsonb_typeof(p_manifest) IS DISTINCT FROM 'array' OR jsonb_array_length(p_manifest)<>jsonb_array_length(p_source->'allocations')
 OR jsonb_array_length(p_manifest) NOT BETWEEN 1 AND 10000 THEN PERFORM return_evidence.deny(); END IF;
 FOR x IN SELECT value FROM jsonb_array_elements(p_manifest) LOOP
  IF jsonb_typeof(x) IS DISTINCT FROM 'object' OR NOT(x ?& ARRAY['task','candidate','quarantine','missing','candidateLot','candidateSerial'])
   OR (SELECT count(*) FROM jsonb_object_keys(x))<>6 OR jsonb_typeof(x->'task')<>'string'
   OR EXISTS(SELECT 1 FROM jsonb_each(x) j WHERE j.key IN ('candidate','quarantine','missing')
     AND (jsonb_typeof(j.value)<>'number' OR j.value#>>'{}' !~ '^(0|[1-9][0-9]{0,4})$'))
  THEN PERFORM return_evidence.deny(); END IF;
  SELECT a.value INTO item FROM jsonb_array_elements(p_source->'allocations') a WHERE a.value->>'task'=x->>'task';
  IF NOT FOUND THEN PERFORM return_evidence.deny(); END IF;
  n:=(item->>'units')::bigint; good:=(x->>'candidate')::bigint; bad:=(x->>'quarantine')::bigint; missing:=(x->>'missing')::bigint;
  IF good+bad+missing<>n THEN PERFORM return_evidence.deny(); END IF;
  IF good>0 THEN
   IF p_source->>'reason'='wrong_item' OR item->>'lot' IS NULL OR x->'candidateLot' IS DISTINCT FROM item->'lot'
     OR x->'candidateSerial' IS DISTINCT FROM item->'serial' OR jsonb_typeof(x->'candidateLot')<>'string'
   THEN PERFORM return_evidence.deny(); END IF;
  ELSIF x->'candidateLot' IS DISTINCT FROM 'null'::jsonb OR x->'candidateSerial' IS DISTINCT FROM 'null'::jsonb THEN PERFORM return_evidence.deny(); END IF;
 END LOOP;
 IF (SELECT count(DISTINCT a.value->>'task') FROM jsonb_array_elements(p_manifest) a)<>jsonb_array_length(p_manifest) THEN PERFORM return_evidence.deny(); END IF;
 SELECT jsonb_agg(a.value ORDER BY a.value->>'task') INTO canonical FROM jsonb_array_elements(p_manifest) a;
 RETURN canonical;
END $$;
CREATE FUNCTION return_evidence.inspect(p_site uuid,p_order uuid,p_request uuid,p_manifest jsonb,p_attested boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a uuid; source jsonb; canonical jsonb; old return_evidence.inspections;
BEGIN
 a:=return_evidence.authority(p_site,'inspect');
 IF p_request IS NULL OR p_attested IS DISTINCT FROM true THEN PERFORM return_evidence.deny(); END IF;
 source:=return_evidence.provenance(p_site,p_order,a);
 canonical:=return_evidence.validate_manifest(source,p_manifest);
 SELECT * INTO old FROM return_evidence.inspections WHERE order_id=p_order OR request_id=p_request;
 IF FOUND THEN
  IF old.order_id<>p_order OR old.site<>p_site OR old.actor<>a OR old.request_id<>p_request OR old.source<>source OR old.manifest<>canonical
   THEN PERFORM return_evidence.deny(); END IF;
  RETURN jsonb_build_object('recorded',true,'replayed',true,'inventoryAuthority',false,'settlementAuthority',false);
 END IF;
 INSERT INTO return_evidence.inspections(order_id,request_id,site,return_shipment,actor,source,manifest)
 VALUES(p_order,p_request,p_site,(source->>'return')::uuid,a,source,canonical);
 RETURN jsonb_build_object('recorded',true,'replayed',false,'inventoryAuthority',false,'settlementAuthority',false);
END $$;
CREATE FUNCTION return_evidence.review(p_site uuid,p_order uuid,p_request uuid,p_decision text,p_attested boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE a uuid; source jsonb; i return_evidence.inspections; old return_evidence.reviews; good bigint;
BEGIN
 a:=return_evidence.authority(p_site,'review');
 IF p_request IS NULL OR p_attested IS DISTINCT FROM true OR p_decision IS NULL OR p_decision NOT IN ('hold_all','candidate_review') THEN PERFORM return_evidence.deny(); END IF;
 SELECT * INTO i FROM return_evidence.inspections WHERE order_id=p_order AND site=p_site;
 IF NOT FOUND OR i.actor=a THEN PERFORM return_evidence.deny(); END IF;
 source:=return_evidence.provenance(p_site,p_order,a);
 IF source<>i.source THEN PERFORM return_evidence.deny(); END IF;
 SELECT coalesce(sum((j.value->>'candidate')::bigint),0) INTO good FROM jsonb_array_elements(i.manifest) j;
 IF p_decision='candidate_review' AND good=0 THEN PERFORM return_evidence.deny(); END IF;
 SELECT * INTO old FROM return_evidence.reviews WHERE order_id=p_order OR request_id=p_request;
 IF FOUND THEN
  IF old.order_id<>p_order OR old.request_id<>p_request OR old.actor<>a OR old.decision<>p_decision THEN PERFORM return_evidence.deny(); END IF;
  RETURN jsonb_build_object('reviewed',true,'replayed',true,'inventoryAuthority',false,'settlementAuthority',false);
 END IF;
 INSERT INTO return_evidence.reviews(order_id,request_id,actor,decision) VALUES(p_order,p_request,a,p_decision);
 RETURN jsonb_build_object('reviewed',true,'replayed',false,'inventoryAuthority',false,'settlementAuthority',false);
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA return_evidence FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA return_evidence FROM PUBLIC;
RESET ROLE;
COMMIT;
