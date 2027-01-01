-- STAGED ONLY: read projection, no active migration, no inventory/finance/
-- notification mutation and no recall closure authority.
BEGIN;
CREATE FUNCTION public.hub_recall_impact(site uuid,actor uuid,sku uuid,lot_code text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER VOLATILE SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE
  scope record; src record; bal record; n integer; ledger record; task_totals record;
  rowdata record; result_orders jsonb:='[]'; seen_wms uuid[]:='{}'; seen_hub uuid[]:='{}';
  blockers text[]:='{}'; physical_hold boolean:=false; custody_review boolean:=false;
  open_impact boolean:=false; parcel_proof boolean; custody_label text; snapshot_at timestamptz;
BEGIN
  -- Exact existing operator LOGIN plus narrowly reviewed assignment. The
  -- canonical lock serializes WMS receipt/movement/allocation and revocation.
  -- No new raw DB SELECT grant to the app and no direct contact capability.
  IF session_user<>'oxsteed_hub_operator' OR site IS NULL OR actor IS NULL OR sku IS NULL
     OR lot_code IS NULL OR lot_code!~'^[A-Z0-9][A-Z0-9._/-]{0,39}$'
     OR current_setting('transaction_isolation')<>'read committed'
     OR NOT public.hub_ops_lock_site(site,actor,'operator')
     OR NOT EXISTS(SELECT 1 FROM public.wms_assignments WHERE custody_id=site AND user_id=actor AND can_review)
  THEN RAISE EXCEPTION 'Recall scope unavailable' USING ERRCODE='42501'; END IF;
  SELECT c.tenant_id,c.client_id,c.warehouse_id,cl.business_id INTO STRICT scope
    FROM public.wms_custodies c JOIN public.wms_clients cl ON cl.id=c.client_id AND cl.active AND cl.owner_kind='merchant'
    WHERE c.id=site AND c.active;
  IF NOT EXISTS(SELECT 1 FROM public.wms_custody_items i WHERE i.custody_id=site AND i.id=sku AND i.track_lot AND NOT i.track_serial)
  THEN RAISE EXCEPTION 'Recall scope unavailable' USING ERRCODE='42501'; END IF;

  -- Bounded one exact homogeneous finished output line; no merging lots
  -- across release plans, receipt types, LPNs, serials or other custody.
  SELECT count(*)::int INTO n FROM (SELECT 1 FROM public.wms_receipt_lines r
    WHERE r.custody_id=site AND r.sku_id=sku AND r.lot::text=lot_code LIMIT 2)x;
  IF n<>1 THEN RAISE EXCEPTION 'Recall lot evidence ambiguous or unavailable' USING ERRCODE='23514'; END IF;
  SELECT r.id AS line_id,r.lpn_id,r.assembly_plan_id AS plan_id,r.book_delta,r.operation_id,released.seq AS release_seq
    INTO STRICT src FROM public.wms_receipt_lines r
    JOIN public.wms_lpns l ON l.id=r.lpn_id AND l.custody_id=r.custody_id AND l.receipt_kind='assembly_output'
      AND l.assembly_plan_id=r.assembly_plan_id AND l.receipt_id=r.operation_id
    JOIN public.wms_assembly_outputs a ON a.plan_id=r.assembly_plan_id AND a.custody_id=r.custody_id AND a.lpn_id=r.lpn_id AND a.operation_id=r.operation_id
    JOIN public.wms_movements made ON made.id=a.operation_id AND made.custody_id=r.custody_id AND made.lpn_id=r.lpn_id AND made.kind='assembly_output'
    JOIN public.wms_assembly_quality_seals seal ON seal.plan_id=a.plan_id AND seal.custody_id=a.custody_id AND seal.passed
    JOIN public.wms_assembly_quality_releases q ON q.plan_id=a.plan_id AND q.custody_id=a.custody_id AND q.lpn_id=a.lpn_id
    JOIN public.wms_movements released ON released.id=q.operation_id AND released.custody_id=q.custody_id AND released.lpn_id=q.lpn_id AND released.kind='assembly_qa_release'
    WHERE r.custody_id=site AND r.sku_id=sku AND r.lot::text=lot_code AND r.kind='assembly_output' AND r.serial IS NULL
      AND r.tenant_id=scope.tenant_id AND r.client_id=scope.client_id AND r.warehouse_id=scope.warehouse_id AND made.seq<released.seq;
  IF NOT FOUND OR EXISTS(SELECT 1 FROM public.wms_receipt_lines other WHERE other.lpn_id=src.lpn_id AND other.custody_id=site AND other.id<>src.line_id)
  THEN RAISE EXCEPTION 'Recall origin unavailable' USING ERRCODE='23514'; END IF;
  SELECT b.on_hand,b.reserved,b.picked,b.available,b.bucket,m.kind AS position_kind
   INTO STRICT bal FROM public.wms_line_balances b JOIN public.wms_movements m ON m.id=b.position_event AND m.custody_id=b.custody_id AND m.lpn_id=b.lpn_id
   WHERE b.line_id=src.line_id AND b.custody_id=site AND b.lpn_id=src.lpn_id AND b.sku_id=sku AND b.lot::text=lot_code;
  IF NOT FOUND OR bal.on_hand<0 OR bal.reserved<0 OR bal.picked<0 OR bal.picked>bal.reserved OR bal.reserved>bal.on_hand
     OR bal.available<0 OR bal.available+bal.reserved>bal.on_hand
  THEN RAISE EXCEPTION 'Recall inventory unavailable' USING ERRCODE='23514'; END IF;
  SELECT coalesce(sum(book_delta),0) total,
    coalesce(-sum(book_delta) FILTER(WHERE kind='ship'),0) shipped,
    count(*) FILTER(WHERE kind='assembly_output' AND book_delta=src.book_delta) made,
    count(*) FILTER(WHERE kind='assembly_output') made_rows,
    count(*) FILTER(WHERE kind NOT IN('assembly_output','ship') AND book_delta<>0) other_changes
    INTO ledger FROM public.wms_inventory_ledger WHERE custody_id=site AND line_id=src.line_id AND lpn_id=src.lpn_id;
  IF ledger.total<>bal.on_hand OR ledger.made<>1 OR ledger.made_rows<>1 OR ledger.shipped<0 OR ledger.shipped>src.book_delta
  THEN RAISE EXCEPTION 'Recall ledger unavailable' USING ERRCODE='23514'; END IF;
  IF ledger.other_changes>0 THEN blockers:=array_append(blockers,'downstream_or_adjusted_lineage_review'); END IF;

  -- Immutable allocation evidence, including released/cancelled historical
  -- tasks. An exact reserve, one lifecycle event per kind, and same
  -- source/custody/order line/command identities are required before totals.
  SELECT count(*)::int INTO n FROM (SELECT 1 FROM public.wms_pick_tasks t WHERE t.receipt_line=src.line_id LIMIT 101)x;
  IF n>100 THEN RAISE EXCEPTION 'Recall scope exceeds bounded review' USING ERRCODE='23514'; END IF;
  IF EXISTS(
    SELECT 1 FROM public.wms_pick_tasks t
    LEFT JOIN public.wms_out_lines d ON d.id=t.order_line AND d.order_id=t.order_id AND d.custody_id=t.custody_id
    LEFT JOIN public.wms_out_status o ON o.id=t.order_id AND o.custody_id=t.custody_id
    LEFT JOIN public.wms_movements r ON r.id=t.id AND r.task_id=t.id AND r.kind='reserve'
      AND r.custody_id=t.custody_id AND r.lpn_id=t.lpn_id AND r.dispatch_line=t.receipt_line AND r.line_id=t.receipt_line
      AND r.command_id=t.wave_id AND r.reserve_delta>0 AND r.reserve_delta<=d.units
    LEFT JOIN public.wms_movements u ON u.task_id=t.id AND u.kind='unreserve'
    LEFT JOIN public.wms_movements p ON p.task_id=t.id AND p.kind='pick'
    LEFT JOIN public.wms_movements pack ON pack.task_id=t.id AND pack.kind='pack'
    LEFT JOIN public.wms_movements stage ON stage.task_id=t.id AND stage.kind='stage'
    LEFT JOIN public.wms_movements ship ON ship.task_id=t.id AND ship.kind='ship'
    WHERE t.receipt_line=src.line_id AND (
      t.custody_id<>site OR t.lpn_id<>src.lpn_id OR d.id IS NULL OR d.sku_id<>sku OR (d.lot IS NOT NULL AND d.lot::text<>lot_code)
      OR d.serial IS NOT NULL OR o.id IS NULL OR r.id IS NULL OR r.seq<=src.release_seq
      OR EXISTS(SELECT 1 FROM public.wms_movements m WHERE m.task_id=t.id AND
        (m.custody_id<>site OR m.lpn_id<>src.lpn_id OR m.dispatch_line IS DISTINCT FROM src.line_id
         OR m.kind NOT IN('reserve','unreserve','pick','pack','stage','ship')))
      OR EXISTS(SELECT 1 FROM public.wms_movements m WHERE m.task_id=t.id GROUP BY m.kind HAVING count(*)>1)
      OR (u.id IS NOT NULL AND (u.reservation_id IS DISTINCT FROM t.id OR u.reserve_delta<>-r.reserve_delta OR u.line_id IS DISTINCT FROM src.line_id))
      OR (pack.id IS NOT NULL AND p.id IS NULL) OR (stage.id IS NOT NULL AND pack.id IS NULL)
      OR (ship.id IS NOT NULL AND (stage.id IS NULL OR u.id IS NULL OR ship.seq<=r.seq OR ship.ship_units<>r.reserve_delta OR o.state<>'shipped'
         OR NOT EXISTS(SELECT 1 FROM public.wms_out_steps s WHERE s.order_id=t.order_id AND s.custody_id=site AND s.phase='shipped' AND s.command_id=ship.command_id)))
      OR (o.state='shipped' AND ship.id IS NULL)
      OR (o.state='cancelled' AND (u.id IS NULL OR p.id IS NOT NULL OR ship.id IS NOT NULL))
      OR (u.id IS NOT NULL AND ship.id IS NULL AND o.state<>'cancelled')
    )
  ) THEN RAISE EXCEPTION 'Recall allocation evidence unavailable' USING ERRCODE='23514'; END IF;
  IF EXISTS(SELECT 1 FROM public.wms_pick_tasks t JOIN public.wms_out_lines d ON d.id=t.order_line AND d.order_id=t.order_id AND d.custody_id=t.custody_id
     JOIN public.wms_movements r ON r.id=t.id AND r.kind='reserve' WHERE t.receipt_line=src.line_id AND t.custody_id=site
     GROUP BY d.id,d.units HAVING sum(r.reserve_delta)>d.units) THEN RAISE EXCEPTION 'Recall allocation quantity unavailable' USING ERRCODE='23514'; END IF;
  SELECT coalesce(sum(r.reserve_delta) FILTER(WHERE u.id IS NULL),0) active,
    coalesce(sum(r.reserve_delta) FILTER(WHERE u.id IS NULL AND p.id IS NOT NULL),0) picked,
    coalesce(sum(ship.ship_units),0) shipped INTO task_totals
  FROM public.wms_pick_tasks t JOIN public.wms_movements r ON r.id=t.id AND r.kind='reserve'
  LEFT JOIN public.wms_movements u ON u.task_id=t.id AND u.kind='unreserve'
  LEFT JOIN public.wms_movements p ON p.task_id=t.id AND p.kind='pick'
  LEFT JOIN public.wms_movements ship ON ship.task_id=t.id AND ship.kind='ship'
  WHERE t.receipt_line=src.line_id AND t.custody_id=site;
  IF task_totals.shipped<>ledger.shipped OR task_totals.active>bal.reserved OR task_totals.picked<>bal.picked
  THEN RAISE EXCEPTION 'Recall quantity evidence unavailable' USING ERRCODE='23514'; END IF;
  IF task_totals.active<>bal.reserved THEN blockers:=array_append(blockers,'unbound_stock_reservation'); END IF;

  -- All mutable Hub/parcel/custody states are read by one SQL statement
  -- snapshot after the custody lock. Do not lock parcels in reverse of the
  -- established shipment→order path. No point-in-time claim of closure.
  snapshot_at:=clock_timestamp();
  FOR rowdata IN
    WITH task_usage AS(
      SELECT t.order_id,coalesce(sum(r.reserve_delta),0) allocated,
        coalesce(sum(r.reserve_delta) FILTER(WHERE u.id IS NULL),0) active,
        coalesce(sum(r.reserve_delta) FILTER(WHERE u.id IS NULL AND p.id IS NOT NULL),0) picked,
        coalesce(sum(ship.ship_units),0) shipped
      FROM public.wms_pick_tasks t JOIN public.wms_movements r ON r.id=t.id AND r.kind='reserve'
      LEFT JOIN public.wms_movements u ON u.task_id=t.id AND u.kind='unreserve'
      LEFT JOIN public.wms_movements p ON p.task_id=t.id AND p.kind='pick'
      LEFT JOIN public.wms_movements ship ON ship.task_id=t.id AND ship.kind='ship'
      WHERE t.receipt_line=src.line_id AND t.custody_id=site GROUP BY t.order_id
    ), declared AS(
      SELECT DISTINCT d.order_id FROM public.wms_out_lines d
      WHERE d.custody_id=site AND d.sku_id=sku AND d.lot::text=lot_code
    ), lot_hub AS(
      SELECT o.id,o.wms_order_id FROM public.hub_marketplace_orders o
      JOIN public.hub_marketplace_listings l ON l.marketplace_product_id=o.marketplace_product_id
      WHERE l.custody_id=site AND l.plan_id=src.plan_id AND l.lot=lot_code
    ), candidate_wms AS(
      SELECT order_id id FROM task_usage UNION SELECT order_id FROM declared UNION SELECT wms_order_id FROM lot_hub WHERE wms_order_id IS NOT NULL
    ), pairs AS(
      SELECT w.id wms_id,o.id hub_id FROM candidate_wms w LEFT JOIN public.hub_marketplace_orders o ON o.wms_order_id=w.id
      UNION ALL SELECT h.wms_order_id,h.id FROM lot_hub h WHERE NOT EXISTS(SELECT 1 FROM candidate_wms w WHERE w.id=h.wms_order_id)
    )
    SELECT p.wms_id,p.hub_id,w.custody_id wms_scope,w.state wms_state, w.line_count,
      coalesce(t.allocated,0) allocated,coalesce(t.active,0) active,coalesce(t.picked,0) picked,coalesce(t.shipped,0) shipped,
      EXISTS(SELECT 1 FROM declared d WHERE d.order_id=p.wms_id) declared_lot,
      h.order_id hold_id, o.state hub_state,o.quantity,
      (o.id IS NOT NULL AND o.custody_id=site AND o.seller_business_id=scope.business_id AND o.currency_code='HTG'
       AND o.marketplace_product_id=l.marketplace_product_id AND o.offer_id=l.offer_id
       AND l.custody_id=site AND l.plan_id=src.plan_id AND l.lot=lot_code
       AND bind.business_product_id=l.business_product_id AND bind.custody_id=site AND bind.sku_id=sku) AS hub_bound,
      (h.order_id IS NOT NULL AND h.custody_id=site AND h.order_id=p.wms_id AND h.request_id=o.id
       AND h.business_product_id=l.business_product_id AND h.sku_id=sku AND h.lot::text=lot_code AND h.serial IS NULL
       AND h.offer_id=o.offer_id AND h.variant_id=bind.variant_id AND h.units=o.quantity AND w.line_count=1
       AND (SELECT count(*) FROM public.wms_out_lines d WHERE d.order_id=p.wms_id AND d.custody_id=site)=1
       AND (SELECT count(*) FROM public.wms_out_lines d WHERE d.order_id=p.wms_id AND d.custody_id=site
          AND d.sku_id=sku AND d.lot::text=lot_code AND d.serial IS NULL AND d.units=o.quantity)=1) AS hold_bound,
      o.shipment_id,s.status parcel_status,o.return_shipment_id,
      (s.id IS NOT NULL AND reverse_ref.id=s.id AND s.hub_marketplace_order_id=o.id
       AND s.sender_user_id=merchant.user_id AND s.recipient_user_id=o.buyer_user_id
       AND s.origin_station_id=origin.origin_station_id AND s.dest_station_id=o.station_id
       AND s.service_type='station_station' AND s.currency='HTG' AND s.payment_mode='credit_escrow') AS parcel_bound,
      (s.driver_user_id IS NOT NULL AND s.driver_user_id NOT IN(s.sender_user_id,s.recipient_user_id)) driver_bound,
      s.arrived_dest_at IS NOT NULL arrived,s.delivered_at IS NOT NULL delivered,
      chain.n,chain.valid,reverse_ref.id reverse_id,
      (w.package_code IS NOT NULL AND o.package_code=w.package_code) package_bound
    FROM pairs p
    LEFT JOIN public.wms_out_status w ON w.id=p.wms_id
    LEFT JOIN task_usage t ON t.order_id=p.wms_id
    LEFT JOIN public.wms_commerce_order_holds h ON h.order_id=p.wms_id
    LEFT JOIN public.hub_marketplace_orders o ON o.id=p.hub_id
    LEFT JOIN public.hub_marketplace_listings l ON l.marketplace_product_id=o.marketplace_product_id
    LEFT JOIN public.wms_commerce_bindings bind ON bind.business_product_id=l.business_product_id
    LEFT JOIN public.hub_commerce_sites origin ON origin.custody_id=o.custody_id
    LEFT JOIN public.businesses merchant ON merchant.id=o.seller_business_id
    LEFT JOIN public.logistics_shipments s ON s.id=o.shipment_id
    LEFT JOIN public.logistics_shipments reverse_ref ON reverse_ref.hub_marketplace_order_id=o.id
    LEFT JOIN LATERAL(
      SELECT count(*)::int n,coalesce(bool_and(CASE k.i
        WHEN 1 THEN k.event_type='intake' AND k.station_id=s.origin_station_id AND k.actor_user_id IS NOT NULL AND k.actor_user_id IS DISTINCT FROM s.driver_user_id
        WHEN 2 THEN k.event_type='driver_accepted' AND k.station_id=s.origin_station_id AND k.actor_user_id=s.driver_user_id
        WHEN 3 THEN k.event_type='dispatched' AND k.station_id=s.origin_station_id AND k.actor_user_id=s.driver_user_id
        WHEN 4 THEN k.event_type='handoff_pending' AND k.station_id=s.dest_station_id AND k.actor_user_id=s.driver_user_id
        WHEN 5 THEN k.event_type='arrived_dest' AND k.station_id=s.dest_station_id AND k.actor_user_id IS NOT NULL AND k.actor_user_id IS DISTINCT FROM s.driver_user_id
        WHEN 6 THEN k.event_type='delivered' AND k.station_id=s.dest_station_id AND k.actor_user_id IS NOT NULL AND k.actor_user_id IS DISTINCT FROM s.driver_user_id
        ELSE false END IS TRUE),true) valid
      FROM (SELECT e.event_type,e.station_id,e.actor_user_id,row_number() OVER(ORDER BY e.created_at,e.id) i
        FROM public.logistics_custody_events e WHERE e.shipment_id=s.id
        AND e.event_type IN('intake','driver_accepted','dispatched','handoff_pending','arrived_dest','delivered')
        ORDER BY e.created_at,e.id LIMIT 7) k
    ) chain ON true
    ORDER BY p.wms_id NULLS LAST,p.hub_id LIMIT 101
  LOOP
    IF jsonb_array_length(result_orders)>=100 OR
      (rowdata.wms_id IS NOT NULL AND rowdata.wms_id=ANY(seen_wms)) OR
      (rowdata.hub_id IS NOT NULL AND rowdata.hub_id=ANY(seen_hub))
    THEN RAISE EXCEPTION 'Recall order scope ambiguous or unavailable' USING ERRCODE='23514'; END IF;
    IF rowdata.wms_id IS NOT NULL THEN
      seen_wms:=array_append(seen_wms,rowdata.wms_id);
      IF rowdata.wms_scope IS DISTINCT FROM site OR rowdata.wms_state NOT IN('new','allocated','picking','picked','packed','staged','shipped','cancelled')
         OR (rowdata.allocated=0 AND NOT rowdata.declared_lot)
      THEN RAISE EXCEPTION 'Recall order scope unavailable' USING ERRCODE='23514'; END IF;
      IF rowdata.wms_state NOT IN('shipped','cancelled') THEN open_impact:=true; END IF;
    END IF;
    IF rowdata.hub_id IS NOT NULL THEN
      seen_hub:=array_append(seen_hub,rowdata.hub_id);
      IF rowdata.hub_bound IS DISTINCT FROM true OR rowdata.quantity IS NULL OR rowdata.quantity<=0
         OR rowdata.hub_state NOT IN('requested','allocated','funds_held','picking','picked','packed','staged','shipped','at_station','collected','cancelled','return_requested','return_received','refunded')
         OR (rowdata.wms_id IS NULL AND (rowdata.hub_state NOT IN('requested','cancelled') OR rowdata.shipment_id IS NOT NULL))
         OR (rowdata.wms_id IS NOT NULL AND rowdata.hold_bound IS DISTINCT FROM true)
         OR (rowdata.wms_state='shipped' AND (rowdata.shipped<>rowdata.quantity OR rowdata.shipment_id IS NULL OR rowdata.package_bound IS DISTINCT FROM true))
         OR (rowdata.hub_state IN('shipped','at_station','collected','return_requested','return_received','refunded') AND rowdata.wms_state IS DISTINCT FROM 'shipped')
         OR (rowdata.wms_state='shipped' AND rowdata.hub_state NOT IN('shipped','at_station','collected','return_requested','return_received','refunded'))
         OR (rowdata.shipment_id IS NOT NULL AND rowdata.parcel_bound IS DISTINCT FROM true)
         OR (rowdata.shipment_id IS NULL AND rowdata.reverse_id IS NOT NULL)
      THEN RAISE EXCEPTION 'Recall commercial evidence unavailable' USING ERRCODE='23514'; END IF;
      IF rowdata.hub_state NOT IN('cancelled','collected','refunded','return_received') THEN open_impact:=true; END IF;
    ELSIF rowdata.hold_id IS NOT NULL THEN
      RAISE EXCEPTION 'Recall commercial evidence unavailable' USING ERRCODE='23514';
    END IF;
    IF rowdata.hub_id IS NULL AND rowdata.shipped>0 THEN custody_review:=true; END IF;
    IF rowdata.return_shipment_id IS NOT NULL THEN custody_review:=true; END IF;
    custody_label:=CASE WHEN rowdata.shipment_id IS NULL AND rowdata.shipped>0 THEN 'no_parcel_link'
      WHEN rowdata.shipment_id IS NULL THEN 'not_applicable' ELSE 'review_required' END;
    IF rowdata.shipment_id IS NOT NULL THEN
      parcel_proof:=(rowdata.valid AND (
        (rowdata.parcel_status='created' AND rowdata.n=0)
        OR (rowdata.parcel_status='dropped_off' AND rowdata.n IN(1,2) AND (rowdata.n=1 OR rowdata.driver_bound))
        OR (rowdata.parcel_status='in_transit' AND rowdata.n IN(3,4) AND rowdata.driver_bound)
        OR (rowdata.parcel_status='at_dest_station' AND rowdata.n=5 AND rowdata.driver_bound AND rowdata.arrived)
        OR (rowdata.parcel_status='delivered' AND rowdata.n=6 AND rowdata.driver_bound AND rowdata.arrived AND rowdata.delivered)
      ) AND (
        (rowdata.hub_state IN('collected','return_requested','return_received','refunded') AND rowdata.parcel_status='delivered')
        OR (rowdata.hub_state='at_station' AND rowdata.parcel_status='at_dest_station')
        OR (rowdata.hub_state='shipped' AND rowdata.parcel_status IN('created','dropped_off','in_transit','at_dest_station'))
        OR (rowdata.hub_state NOT IN('shipped','at_station','collected','return_requested','return_received','refunded') AND rowdata.parcel_status='created')
      )) IS TRUE;
      IF parcel_proof THEN custody_label:='verified_prefix'; ELSE custody_review:=true; END IF;
    END IF;
    -- No buyer, merchant, staff, driver, contact, address, tracking,
    -- package code, parcel PIN, money, or actual event notes in projection.
    result_orders:=result_orders||jsonb_build_array(jsonb_build_object(
      'wmsOrderId',rowdata.wms_id,'hubOrderId',rowdata.hub_id,'wmsState',rowdata.wms_state,'hubState',rowdata.hub_state,
      'allocatedUnits',rowdata.allocated::text,'activeReservedUnits',rowdata.active::text,'pickedUnits',rowdata.picked::text,
      'shippedUnits',rowdata.shipped::text,'declaredLotCandidate',rowdata.declared_lot,
      'shipmentId',rowdata.shipment_id,'parcelState',rowdata.parcel_status,
      'custodyEvidence',custody_label,'custodyEventCount',CASE WHEN rowdata.shipment_id IS NOT NULL THEN rowdata.n END,
      'returnReviewRequired',rowdata.return_shipment_id IS NOT NULL));
  END LOOP;
  physical_hold:=bal.on_hand>0 AND bal.bucket='quarantine' AND bal.position_kind IN('hold','putaway') AND bal.reserved=0 AND bal.available=0;
  IF bal.on_hand>0 AND NOT physical_hold THEN blockers:=array_append(blockers,'stock_not_physically_held'); END IF;
  IF bal.reserved>0 OR open_impact THEN blockers:=array_append(blockers,'open_order_or_reservation'); END IF;
  IF custody_review THEN blockers:=array_append(blockers,'custody_or_return_review'); END IF;
  IF ledger.shipped>0 THEN blockers:=array_append(blockers,'external_exposure_contact_review'); END IF;
  -- An observed quarantine position or zero on-hand is not a recall-specific
  -- action. No notification capability, acknowledgments or closure claim.
  RETURN jsonb_build_object('asOf',snapshot_at,'custodyId',site,'skuId',sku,'lot',lot_code,'planId',src.plan_id,
    'inventory',jsonb_build_object('producedUnits',src.book_delta::text,'onHandUnits',bal.on_hand::text,
      'reservedUnits',bal.reserved::text,'availableUnits',bal.available::text,'shippedUnits',ledger.shipped::text,'bucket',bal.bucket,
      'otherBookChanges',ledger.other_changes,'untracedDeltaUnits',(src.book_delta::numeric-ledger.shipped-bal.on_hand)::text),
    'orders',result_orders,'physicalHoldObserved',physical_hold,
    'contactReviewRequired',ledger.shipped>0 OR ledger.other_changes>0,'contactAuthorized',false,'closureAllowed',false,
    'blockers',to_jsonb(array_append(blockers,'independent_recall_closure_required')));
EXCEPTION WHEN no_data_found OR too_many_rows THEN
 RAISE EXCEPTION 'Recall evidence unavailable' USING ERRCODE='23514';
END $$;
REVOKE ALL ON FUNCTION public.hub_recall_impact(uuid,uuid,uuid,text) FROM PUBLIC;

-- Current assignment can_review is read after the actual hub_ops_lock_site
-- -> wms_lock_scope FOR SHARE assignment lock. No new raw lock-only update
-- grant or separate callable review helper; owner receives SELECT only.

-- Dedicated no-login read projection owner; never grant operational roles
-- table access to the sensitive internal party/custody checks.
CREATE ROLE oxsteed_hub_recall_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
GRANT USAGE,CREATE ON SCHEMA public TO oxsteed_hub_recall_owner;
GRANT SELECT(custody_id,user_id,can_review) ON public.wms_assignments TO oxsteed_hub_recall_owner;
GRANT SELECT(id,tenant_id,client_id,warehouse_id,active) ON public.wms_custodies TO oxsteed_hub_recall_owner;
GRANT SELECT(id,business_id,owner_kind,active) ON public.wms_clients TO oxsteed_hub_recall_owner;
GRANT SELECT(id,custody_id,track_lot,track_serial) ON public.wms_custody_items TO oxsteed_hub_recall_owner;
GRANT SELECT(id,custody_id,sku_id,lpn_id,lot,serial,assembly_plan_id,book_delta,operation_id,kind,tenant_id,client_id,warehouse_id) ON public.wms_receipt_lines TO oxsteed_hub_recall_owner;
GRANT SELECT(id,custody_id,receipt_kind,assembly_plan_id,receipt_id) ON public.wms_lpns TO oxsteed_hub_recall_owner;
GRANT SELECT(plan_id,custody_id,lpn_id,operation_id) ON public.wms_assembly_outputs,public.wms_assembly_quality_releases TO oxsteed_hub_recall_owner;
GRANT SELECT(plan_id,custody_id,passed) ON public.wms_assembly_quality_seals TO oxsteed_hub_recall_owner;
GRANT SELECT(id,seq,custody_id,lpn_id,kind,task_id,dispatch_line,line_id,command_id,reserve_delta,reservation_id,ship_units) ON public.wms_movements TO oxsteed_hub_recall_owner;
GRANT SELECT(line_id,custody_id,lpn_id,sku_id,lot,on_hand,reserved,picked,available,bucket,position_event) ON public.wms_line_balances TO oxsteed_hub_recall_owner;
GRANT SELECT(custody_id,line_id,lpn_id,kind,book_delta) ON public.wms_inventory_ledger TO oxsteed_hub_recall_owner;
GRANT SELECT(id,custody_id,wave_id,order_id,order_line,receipt_line,lpn_id) ON public.wms_pick_tasks TO oxsteed_hub_recall_owner;
GRANT SELECT(id,custody_id,order_id,sku_id,units,lot,serial) ON public.wms_out_lines TO oxsteed_hub_recall_owner;
GRANT SELECT(id,custody_id,state,line_count,package_code) ON public.wms_out_status TO oxsteed_hub_recall_owner;
GRANT SELECT(order_id,custody_id,phase,command_id) ON public.wms_out_steps TO oxsteed_hub_recall_owner;
GRANT SELECT(order_id,custody_id,request_id,business_product_id,sku_id,variant_id,lot,serial,offer_id,units) ON public.wms_commerce_order_holds TO oxsteed_hub_recall_owner;
GRANT SELECT(id,wms_order_id,custody_id,seller_business_id,buyer_user_id,currency_code,marketplace_product_id,offer_id,quantity,state,shipment_id,return_shipment_id,station_id,package_code) ON public.hub_marketplace_orders TO oxsteed_hub_recall_owner;
GRANT SELECT(marketplace_product_id,custody_id,business_product_id,offer_id,plan_id,lot) ON public.hub_marketplace_listings TO oxsteed_hub_recall_owner;
GRANT SELECT(business_product_id,custody_id,sku_id,variant_id) ON public.wms_commerce_bindings TO oxsteed_hub_recall_owner;
GRANT SELECT(custody_id,origin_station_id) ON public.hub_commerce_sites TO oxsteed_hub_recall_owner;
GRANT SELECT(id,user_id) ON public.businesses TO oxsteed_hub_recall_owner;
GRANT SELECT(id,hub_marketplace_order_id,sender_user_id,recipient_user_id,origin_station_id,dest_station_id,service_type,currency,payment_mode,status,driver_user_id,arrived_dest_at,delivered_at) ON public.logistics_shipments TO oxsteed_hub_recall_owner;
GRANT SELECT(id,shipment_id,event_type,station_id,actor_user_id,created_at) ON public.logistics_custody_events TO oxsteed_hub_recall_owner;
GRANT EXECUTE ON FUNCTION public.hub_ops_lock_site(uuid,uuid,text) TO oxsteed_hub_recall_owner;
ALTER FUNCTION public.hub_recall_impact(uuid,uuid,uuid,text) OWNER TO oxsteed_hub_recall_owner;
REVOKE CREATE ON SCHEMA public FROM oxsteed_hub_recall_owner;
COMMIT;
