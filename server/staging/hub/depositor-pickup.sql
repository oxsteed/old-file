-- STAGED ONLY. No active migration, grant, fee, retail order or payment.
-- Whole unchanged inspected storage pallet only. Mixed/adjusted/damaged or
-- sales/manufacturing-linked stock requires independent policy and disposition.
CREATE TABLE hub_depositor_pickup_grants (
 custody_id uuid NOT NULL REFERENCES wms_custodies(id),
 user_id uuid NOT NULL REFERENCES users(id),
 can_release boolean NOT NULL DEFAULT false,
 PRIMARY KEY(custody_id,user_id)
);
CREATE TABLE hub_depositor_pickup_requests (
 id uuid PRIMARY KEY, custody_id uuid NOT NULL, lpn_id uuid NOT NULL,
 pallet_id uuid NOT NULL, depositor_id uuid NOT NULL REFERENCES users(id),
 position_event uuid NOT NULL REFERENCES wms_movements(id), manifest jsonb NOT NULL,
 purpose text GENERATED ALWAYS AS ('storage_only_return'::text) STORED,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(lpn_id,custody_id) REFERENCES wms_lpns(id,custody_id),
 FOREIGN KEY(pallet_id,custody_id) REFERENCES wms_capacity_reservations(id,custody_id),
 UNIQUE(id,custody_id,lpn_id)
);
CREATE TABLE hub_depositor_pickup_cancellations (
 request_id uuid PRIMARY KEY REFERENCES hub_depositor_pickup_requests(id),
 depositor_id uuid NOT NULL REFERENCES users(id),
 cancelled_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE hub_depositor_pickup_executions (
 request_id uuid PRIMARY KEY, custody_id uuid NOT NULL, lpn_id uuid NOT NULL UNIQUE,
 actor_id uuid NOT NULL REFERENCES users(id), command_id uuid NOT NULL UNIQUE,
 operation_id uuid NOT NULL UNIQUE,
 kind text GENERATED ALWAYS AS ('depositor_pickup'::text) STORED,
 executed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(request_id,custody_id,lpn_id) REFERENCES hub_depositor_pickup_requests(id,custody_id,lpn_id),
 FOREIGN KEY(operation_id,custody_id,lpn_id,kind) REFERENCES wms_movements(id,custody_id,lpn_id,kind) DEFERRABLE INITIALLY DEFERRED,
 UNIQUE(operation_id,custody_id,lpn_id)
);
CREATE TABLE hub_depositor_pickup_lines (
 operation_id uuid NOT NULL, custody_id uuid NOT NULL,lpn_id uuid NOT NULL,
 line_id uuid NOT NULL,units bigint NOT NULL CHECK(units>0),
 PRIMARY KEY(operation_id,line_id),
 FOREIGN KEY(operation_id,custody_id,lpn_id) REFERENCES hub_depositor_pickup_executions(operation_id,custody_id,lpn_id),
 FOREIGN KEY(line_id,lpn_id,custody_id) REFERENCES wms_receipt_lines(id,lpn_id,custody_id)
);
DO $$ DECLARE rel text; BEGIN
 FOREACH rel IN ARRAY ARRAY['hub_depositor_pickup_requests','hub_depositor_pickup_cancellations','hub_depositor_pickup_executions','hub_depositor_pickup_lines']
 LOOP EXECUTE format('CREATE TRIGGER hub_depositor_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable()',rel); END LOOP;
END $$;
ALTER TABLE wms_operations DROP CONSTRAINT wms_operations_kind_check,
  ADD CONSTRAINT wms_operations_kind_check CHECK (kind IN
    ('zone','bin','sku','receive','putaway','transfer','reserve','unreserve','pick','adjust','ship',
     'asn','reconcile','policy','inspect','hold','release','count','observe','cancel_count',
     'out_import','out_wave','out_pick','out_pack','out_stage','out_ship','out_cancel','pack','stage','assembly_issue','assembly_output','assembly_qa_release','assembly_qa_dispose','assembly_qa_rework','depositor_pickup'));

ALTER TABLE wms_movements DROP CONSTRAINT wms_movements_kind_check,
  ADD CONSTRAINT wms_movements_kind_check CHECK (kind IN
    ('receive','putaway','transfer','reserve','unreserve','pick','adjust','ship','inspect','hold','release','pack','stage','assembly_issue','assembly_output','assembly_qa_release','assembly_qa_dispose','assembly_qa_rework','depositor_pickup'));
CREATE OR REPLACE VIEW wms_lpn_positions AS
  SELECT DISTINCT ON (custody_id,lpn_id) custody_id,lpn_id,
    CASE WHEN kind='ship' THEN source_bin ELSE destination_bin END AS bin_id,id AS position_event
    FROM wms_movements WHERE kind IN ('receive','putaway','transfer','hold','release','inspect','adjust','ship','assembly_issue','assembly_output','assembly_qa_release','assembly_qa_dispose','assembly_qa_rework','depositor_pickup')
    ORDER BY custody_id,lpn_id,seq DESC;
CREATE OR REPLACE VIEW wms_inventory_ledger AS
  SELECT m.id,m.seq,m.custody_id,m.lpn_id,m.kind,m.source_bin,m.destination_bin,m.reason,
    o.created_at,o.actor_id,o.receipt_ref,l.id AS line_id,l.sku_id,l.lot,l.serial,l.expires_on,
    CASE WHEN m.kind IN ('receive','assembly_output') THEN l.book_delta WHEN m.kind='ship' THEN -m.ship_units WHEN m.kind='assembly_issue' THEN -m.assembly_units WHEN m.kind='assembly_qa_dispose' THEN -coalesce(disposition.units,0) WHEN m.kind='depositor_pickup' THEN -coalesce(pickup.units,0)
      ELSE coalesce(m.adjustment_delta,0) END AS book_delta,
    m.reserve_delta,m.temperature_c,m.count_id,m.task_id,m.command_id
  FROM wms_movements m JOIN wms_operations o ON o.id=m.id
  JOIN wms_receipt_lines l ON l.lpn_id=m.lpn_id AND l.custody_id=m.custody_id
    AND (coalesce(m.line_id,m.adjustment_line,m.dispatch_line,m.assembly_line_id) IS NULL
      OR coalesce(m.line_id,m.adjustment_line,m.dispatch_line,m.assembly_line_id)=l.id)
  LEFT JOIN hub_quality_disposition_lines disposition ON disposition.operation_id=m.id AND disposition.line_id=l.id
  LEFT JOIN hub_depositor_pickup_lines pickup ON pickup.operation_id=m.id AND pickup.line_id=l.id;
CREATE OR REPLACE VIEW wms_line_balances AS
  SELECT l.custody_id,l.lpn_id,l.id AS line_id,l.sku_id,l.lot,l.serial,l.expires_on,
    p.bin_id,p.position_event,b.bucket,q.on_hand,r.reserved,
    CASE WHEN b.bucket='stock' AND (NOT policy.cold_chain OR w.is_cold_storage)
      AND (l.expires_on IS NULL OR l.expires_on>(current_timestamp AT TIME ZONE 'UTC')::date)
      AND NOT EXISTS (SELECT 1 FROM wms_count_status c WHERE c.lpn_id=l.lpn_id
        AND c.custody_id=l.custody_id AND c.status IN ('counting','variance'))
      THEN q.on_hand-r.reserved ELSE 0 END AS available,
    r.picked,(q.on_hand-r.picked) AS at_bin
    FROM wms_receipt_lines l JOIN wms_lpn_positions p USING(custody_id,lpn_id)
    JOIN wms_bins b ON b.id=p.bin_id AND b.custody_id=l.custody_id
    JOIN warehouses w ON w.id=b.warehouse_id
    JOIN wms_lpns container ON container.id=l.lpn_id
    JOIN wms_policies policy ON policy.custody_id=l.custody_id AND policy.version=container.policy_version
    CROSS JOIN LATERAL (SELECT coalesce(sum(m.reserve_delta),0) AS reserved,
      coalesce(sum(m.reserve_delta) FILTER(WHERE EXISTS (SELECT 1 FROM wms_movements k
        WHERE k.task_id=m.task_id AND k.kind='pick')),0) AS picked
      FROM wms_movements m WHERE m.line_id=l.id) r
    CROSS JOIN LATERAL (SELECT (l.book_delta
      +coalesce((SELECT sum(m.adjustment_delta) FROM wms_movements m WHERE m.adjustment_line=l.id),0)
      -coalesce((SELECT sum(m.ship_units) FROM wms_movements m WHERE m.dispatch_line=l.id AND m.kind='ship'),0)
      -coalesce((SELECT sum(m.assembly_units) FROM wms_movements m WHERE m.assembly_line_id=l.id AND m.kind='assembly_issue'),0)
      -coalesce((SELECT sum(d.units) FROM hub_quality_disposition_lines d JOIN wms_movements m ON m.id=d.operation_id AND m.kind='assembly_qa_dispose' WHERE d.line_id=l.id),0)
      -coalesce((SELECT sum(d.units) FROM hub_depositor_pickup_lines d JOIN wms_movements m ON m.id=d.operation_id AND m.kind='depositor_pickup' WHERE d.line_id=l.id),0))::bigint AS on_hand) q;

DROP TRIGGER wms_check_movement ON wms_movements;
CREATE TRIGGER wms_check_movement BEFORE INSERT ON wms_movements FOR EACH ROW
 WHEN(NEW.kind NOT IN ('inspect','hold','release','adjust','pick','pack','stage','ship','assembly_issue','assembly_output','assembly_qa_release','assembly_qa_dispose','assembly_qa_rework','depositor_pickup'))
 EXECUTE FUNCTION wms_guard_movement();

CREATE FUNCTION hub_depositor_pickup_site(p_site uuid,p_actor uuid,p_mode text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT hub_ops_lock_site(p_site,p_actor,p_mode) THEN RETURN false; END IF;
 PERFORM 1 FROM users WHERE id=p_actor AND is_active AND deleted_at IS NULL AND pseudonymized_at IS NULL AND deletion_finalized_at IS NULL FOR SHARE;
 RETURN FOUND;
EXCEPTION WHEN check_violation THEN RETURN false;
END $$;
REVOKE ALL ON FUNCTION hub_depositor_pickup_site(uuid,uuid,text) FROM PUBLIC;
-- Internal scope check, caller holds canonical custody lock before any read.
-- Require actual intake/rental/owner and the same receipt quantity evidence.
CREATE FUNCTION hub_depositor_pickup_manifest(p_site uuid,p_owner uuid,p_pallet uuid,p_lpn uuid,p_position uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE result jsonb;
BEGIN
 IF NOT hub_depositor_pickup_site(p_site,p_owner,'merchant') THEN RETURN NULL; END IF;
 PERFORM 1 FROM hub_ops_intakes h
 JOIN wms_lpns l ON l.id=h.lpn_id AND l.custody_id=h.custody_id
 JOIN wms_policies policy ON policy.custody_id=l.custody_id AND policy.version=l.policy_version
 AND NOT policy.cold_chain AND policy.min_c IS NULL AND policy.max_c IS NULL
 JOIN wms_capacity_reservations r ON r.id=h.pallet_id AND r.custody_id=h.custody_id
 JOIN wms_merchant_scopes s ON s.id=h.custody_id AND s.owner_id=p_owner
 JOIN hub_ops_rental_funding f ON f.reservation_id=r.id AND f.custody_id=r.custody_id
 AND f.payer_user_id=r.actor_id AND f.amount_minor=r.price_minor AND f.currency_code=r.currency AND f.state='paid'
 JOIN wms_reconciliations a ON a.asn_id=l.asn_id AND a.custody_id=h.custody_id AND a.outcome IN ('exact','short')
 JOIN wms_lpn_positions pos ON pos.lpn_id=l.id AND pos.custody_id=l.custody_id AND pos.position_event=p_position
 JOIN wms_bins b ON b.id=pos.bin_id AND b.custody_id=pos.custody_id AND b.bucket='stock'
 WHERE h.custody_id=p_site AND h.lpn_id=p_lpn AND h.pallet_id=p_pallet AND l.receipt_kind='receive'
 AND r.actor_id=p_owner AND r.resource_kind='pallet' AND r.status='occupied' AND r.currency='HTG'
 AND r.starts_at<=clock_timestamp() AND clock_timestamp()<r.ends_at
 AND r.tenant_id=s.tenant_id AND r.client_id=s.client_id AND r.warehouse_id=s.warehouse_id
 AND NOT EXISTS(SELECT 1 FROM wms_asn_status x WHERE x.asn_id=l.asn_id AND x.custody_id=l.custody_id AND x.received>x.expected)
 AND EXISTS(SELECT 1 FROM wms_movements m WHERE m.custody_id=p_site AND m.lpn_id=p_lpn AND m.kind='putaway' AND m.reason='passed')
 -- No prior damage/adjustment/order/assembly or other inventory disposition.
 AND NOT EXISTS(SELECT 1 FROM wms_movements m WHERE m.custody_id=p_site AND m.lpn_id=p_lpn AND m.kind NOT IN('receive','inspect','putaway','transfer'))
 AND NOT EXISTS(SELECT 1 FROM wms_count_status c WHERE c.custody_id=p_site AND c.lpn_id=p_lpn AND c.status IN('counting','variance'))
 AND NOT EXISTS(SELECT 1 FROM wms_pick_tasks t WHERE t.custody_id=p_site AND t.lpn_id=p_lpn)
 AND NOT EXISTS(SELECT 1 FROM wms_receipt_lines i JOIN wms_commerce_bindings c ON c.custody_id=i.custody_id AND c.sku_id=i.sku_id WHERE i.custody_id=p_site AND i.lpn_id=p_lpn)
 FOR UPDATE OF r;
 IF NOT FOUND THEN RETURN NULL; END IF;
 SELECT jsonb_agg(jsonb_build_object('lineId',b.line_id,'units',b.on_hand::text) ORDER BY b.line_id)
 INTO result FROM wms_line_balances b WHERE b.custody_id=p_site AND b.lpn_id=p_lpn
 HAVING count(*) BETWEEN 1 AND 50 AND bool_and(b.on_hand>0 AND b.reserved=0 AND b.picked=0 AND b.available=b.on_hand AND b.bucket='stock');
 RETURN result;
END $$;
CREATE FUNCTION hub_depositor_pickup_request(p_site uuid,p_owner uuid,p_pallet uuid,p_lpn uuid,p_position uuid,p_request uuid,p_manifest jsonb,p_storage_only boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE existing hub_depositor_pickup_requests%ROWTYPE; actual jsonb;
BEGIN
 IF NOT hub_depositor_pickup_site(p_site,p_owner,'merchant') THEN RAISE EXCEPTION 'scope' USING ERRCODE='42501'; END IF;
 IF p_storage_only IS DISTINCT FROM true THEN RAISE EXCEPTION 'storage-only attestation required' USING ERRCODE='23514'; END IF;
 SELECT * INTO existing FROM hub_depositor_pickup_requests WHERE id=p_request;
 IF FOUND THEN
  IF (existing.custody_id,existing.depositor_id,existing.pallet_id,existing.lpn_id,existing.position_event,existing.manifest)
   IS DISTINCT FROM (p_site,p_owner,p_pallet,p_lpn,p_position,p_manifest) THEN RAISE EXCEPTION 'changed request' USING ERRCODE='23514'; END IF;
  RETURN jsonb_build_object('id',p_request,'replayed',true,'state',CASE WHEN EXISTS(SELECT 1 FROM hub_depositor_pickup_executions WHERE request_id=p_request) THEN 'picked_up' WHEN EXISTS(SELECT 1 FROM hub_depositor_pickup_cancellations WHERE request_id=p_request) THEN 'cancelled' ELSE 'requested' END);
 END IF;
 actual:=hub_depositor_pickup_manifest(p_site,p_owner,p_pallet,p_lpn,p_position);
 IF actual IS NULL OR p_manifest IS DISTINCT FROM actual THEN RAISE EXCEPTION 'changed inventory' USING ERRCODE='23514'; END IF;
 INSERT INTO hub_depositor_pickup_requests(id,custody_id,lpn_id,pallet_id,depositor_id,position_event,manifest) VALUES(p_request,p_site,p_lpn,p_pallet,p_owner,p_position,actual);
 RETURN jsonb_build_object('id',p_request,'replayed',false,'state','requested');
END $$;
CREATE FUNCTION hub_depositor_pickup_cancel(p_site uuid,p_owner uuid,p_request uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE affected integer;
BEGIN
 IF NOT hub_depositor_pickup_site(p_site,p_owner,'merchant') OR NOT EXISTS(SELECT 1 FROM hub_depositor_pickup_requests WHERE id=p_request AND custody_id=p_site AND depositor_id=p_owner) THEN RAISE EXCEPTION 'scope' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM hub_depositor_pickup_executions WHERE request_id=p_request) THEN RAISE EXCEPTION 'already picked up' USING ERRCODE='23514'; END IF;
 INSERT INTO hub_depositor_pickup_cancellations(request_id,depositor_id) VALUES(p_request,p_owner) ON CONFLICT DO NOTHING;
 GET DIAGNOSTICS affected=ROW_COUNT;
 RETURN jsonb_build_object('id',p_request,'replayed',affected=0,'state','cancelled');
END $$;
CREATE FUNCTION hub_depositor_pickup_operator(p_site uuid,p_actor uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT hub_depositor_pickup_site(p_site,p_actor,'operator') THEN RETURN false; END IF;
 PERFORM 1 FROM hub_depositor_pickup_grants g JOIN wms_assignments a USING(custody_id,user_id)
 WHERE g.custody_id=p_site AND g.user_id=p_actor AND g.can_release AND a.can_review FOR SHARE OF g,a;
 RETURN FOUND;
END $$;
CREATE FUNCTION hub_depositor_pickup_execute(p_site uuid,p_actor uuid,p_request uuid,p_command uuid,p_position uuid,p_manifest jsonb,p_attested boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE r hub_depositor_pickup_requests%ROWTYPE; e hub_depositor_pickup_executions%ROWTYPE; op uuid:=gen_random_uuid(); bin uuid;
BEGIN
 IF NOT hub_depositor_pickup_operator(p_site,p_actor) THEN RAISE EXCEPTION 'scope' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM hub_depositor_pickup_requests WHERE id=p_request AND custody_id=p_site;
 IF NOT FOUND OR r.depositor_id=p_actor OR p_attested IS DISTINCT FROM true OR r.manifest IS DISTINCT FROM p_manifest OR r.position_event IS DISTINCT FROM p_position OR NOT hub_depositor_pickup_site(p_site,r.depositor_id,'merchant')
 THEN RAISE EXCEPTION 'unverified owner or manifest' USING ERRCODE='23514'; END IF;
 SELECT * INTO e FROM hub_depositor_pickup_executions WHERE request_id=p_request;
 IF FOUND THEN
  IF e.actor_id<>p_actor OR e.command_id<>p_command THEN RAISE EXCEPTION 'changed replay' USING ERRCODE='23514'; END IF;
  RETURN jsonb_build_object('id',p_request,'operationId',e.operation_id,'state','picked_up','replayed',true);
 END IF;
 IF EXISTS(SELECT 1 FROM hub_depositor_pickup_cancellations WHERE request_id=p_request)
 OR hub_depositor_pickup_manifest(p_site,r.depositor_id,r.pallet_id,r.lpn_id,p_position) IS DISTINCT FROM p_manifest
 THEN RAISE EXCEPTION 'changed custody' USING ERRCODE='23514'; END IF;
 SELECT bin_id INTO STRICT bin FROM wms_lpn_positions WHERE custody_id=p_site AND lpn_id=r.lpn_id AND position_event=p_position;
 INSERT INTO hub_depositor_pickup_executions(request_id,custody_id,lpn_id,actor_id,command_id,operation_id) VALUES(p_request,p_site,r.lpn_id,p_actor,p_command,op);
 INSERT INTO hub_depositor_pickup_lines(operation_id,custody_id,lpn_id,line_id,units)
 SELECT op,p_site,r.lpn_id,(v->>'lineId')::uuid,(v->>'units')::bigint FROM jsonb_array_elements(p_manifest) x(v);
 INSERT INTO wms_operations(id,custody_id,actor_id,request_id,fingerprint,kind) VALUES(op,p_site,p_actor,p_command,sha256(convert_to(p_manifest::text,'UTF8')),'depositor_pickup');
 INSERT INTO wms_movements(id,custody_id,lpn_id,kind,source_bin,destination_bin,reason) VALUES(op,p_site,r.lpn_id,'depositor_pickup',bin,bin,'depositor_pickup');
 RETURN jsonb_build_object('id',p_request,'operationId',op,'state','picked_up','replayed',false);
END $$;
-- Guard direct low-level writes and subsequent resurrection of returned LPN.
CREATE FUNCTION hub_depositor_pickup_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE e hub_depositor_pickup_executions%ROWTYPE; r hub_depositor_pickup_requests%ROWTYPE;
BEGIN
 -- Same custody lock before checking terminal release, including legacy movers.
 PERFORM 1 FROM wms_custodies WHERE id=NEW.custody_id AND active FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'inactive custody' USING ERRCODE='23514'; END IF;
 IF NEW.kind<>'depositor_pickup' THEN
  IF EXISTS(SELECT 1 FROM hub_depositor_pickup_executions x WHERE x.lpn_id=NEW.lpn_id) THEN RAISE EXCEPTION 'returned LPN' USING ERRCODE='23514'; END IF;
  RETURN NEW;
 END IF;
 SELECT * INTO e FROM hub_depositor_pickup_executions WHERE operation_id=NEW.id AND custody_id=NEW.custody_id AND lpn_id=NEW.lpn_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'pickup evidence required' USING ERRCODE='23514'; END IF;
 SELECT * INTO STRICT r FROM hub_depositor_pickup_requests WHERE id=e.request_id;
 IF NOT hub_depositor_pickup_operator(e.custody_id,e.actor_id) OR r.depositor_id=e.actor_id
 OR EXISTS(SELECT 1 FROM hub_depositor_pickup_cancellations WHERE request_id=r.id)
 OR hub_depositor_pickup_manifest(e.custody_id,r.depositor_id,r.pallet_id,r.lpn_id,r.position_event) IS DISTINCT FROM r.manifest
 OR (SELECT jsonb_agg(jsonb_build_object('lineId',line_id,'units',units::text) ORDER BY line_id) FROM hub_depositor_pickup_lines WHERE operation_id=e.operation_id) IS DISTINCT FROM r.manifest
 OR NOT EXISTS(SELECT 1 FROM wms_operations o WHERE o.id=NEW.id AND o.actor_id=e.actor_id AND o.request_id=e.command_id AND o.kind=NEW.kind)
 OR NEW.reason<>NEW.kind OR NEW.source_bin IS DISTINCT FROM NEW.destination_bin
 OR NEW.line_id IS NOT NULL OR NEW.adjustment_line IS NOT NULL OR NEW.assembly_line_id IS NOT NULL OR NEW.dispatch_line IS NOT NULL OR NEW.task_id IS NOT NULL
 THEN RAISE EXCEPTION 'invalid pickup evidence' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hub_depositor_pickup_guard BEFORE INSERT ON wms_movements FOR EACH ROW EXECUTE FUNCTION hub_depositor_pickup_guard();
CREATE FUNCTION hub_depositor_pickup_operation_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM hub_depositor_pickup_executions e WHERE e.operation_id=NEW.id AND e.custody_id=NEW.custody_id AND e.actor_id=NEW.actor_id AND e.command_id=NEW.request_id)
 THEN RAISE EXCEPTION 'pickup evidence required' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hub_depositor_pickup_operation_guard BEFORE INSERT ON wms_operations FOR EACH ROW WHEN(NEW.kind='depositor_pickup') EXECUTE FUNCTION hub_depositor_pickup_operation_guard();
REVOKE ALL ON FUNCTION hub_depositor_pickup_manifest(uuid,uuid,uuid,uuid,uuid),
 hub_depositor_pickup_request(uuid,uuid,uuid,uuid,uuid,uuid,jsonb,boolean),
 hub_depositor_pickup_cancel(uuid,uuid,uuid),
 hub_depositor_pickup_operator(uuid,uuid),
 hub_depositor_pickup_execute(uuid,uuid,uuid,uuid,uuid,jsonb,boolean),
 hub_depositor_pickup_guard(),hub_depositor_pickup_operation_guard() FROM PUBLIC;
