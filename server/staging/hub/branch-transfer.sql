-- STAGED W16, independent of W06/W03. No active migration, fee, order or grant.
CREATE TABLE hub_branch_transfer_grants (
 custody_id uuid NOT NULL REFERENCES wms_custodies(id),
 user_id uuid NOT NULL REFERENCES users(id),
 can_depart boolean NOT NULL DEFAULT false,
 can_receive boolean NOT NULL DEFAULT false,
 can_reconcile boolean NOT NULL DEFAULT false,
 PRIMARY KEY(custody_id,user_id)
);
CREATE TABLE hub_branch_transfer_plans (
 id uuid PRIMARY KEY, source_site uuid NOT NULL REFERENCES wms_custodies(id),
 destination_site uuid NOT NULL REFERENCES wms_custodies(id),
 owner_id uuid NOT NULL REFERENCES users(id), source_lpn uuid NOT NULL,
 source_line uuid NOT NULL, destination_sku uuid NOT NULL,
 item_id uuid NOT NULL REFERENCES wms_items(id), lot wms_code, expiry date,
 units bigint NOT NULL CHECK(units>0), starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK(source_site<>destination_site AND starts_at<ends_at),
 FOREIGN KEY(source_line,source_lpn,source_site) REFERENCES wms_receipt_lines(id,lpn_id,custody_id),
 FOREIGN KEY(destination_sku,destination_site) REFERENCES wms_skus(id,custody_id),
 UNIQUE(id,source_site,source_lpn,source_line),UNIQUE(id,destination_site)
);
CREATE TABLE hub_branch_transfer_departures (
 plan_id uuid PRIMARY KEY,source_site uuid NOT NULL,source_lpn uuid NOT NULL,source_line uuid NOT NULL,
 actor_id uuid NOT NULL REFERENCES users(id), command_id uuid NOT NULL UNIQUE,
 operation_id uuid NOT NULL UNIQUE, position_event uuid NOT NULL REFERENCES wms_movements(id),
 units bigint NOT NULL CHECK(units>0), kind text GENERATED ALWAYS AS ('branch_transfer_out'::text) STORED,
 departed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(plan_id,source_site,source_lpn,source_line) REFERENCES hub_branch_transfer_plans(id,source_site,source_lpn,source_line),
 FOREIGN KEY(operation_id,source_site,source_lpn,kind) REFERENCES wms_movements(id,custody_id,lpn_id,kind) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE hub_branch_transfer_receipts (
 command_id uuid PRIMARY KEY, plan_id uuid NOT NULL REFERENCES hub_branch_transfer_departures(plan_id),
 destination_site uuid NOT NULL,actor_id uuid NOT NULL REFERENCES users(id),
 operation_id uuid NOT NULL UNIQUE,lpn_id uuid NOT NULL UNIQUE, line_id uuid NOT NULL UNIQUE,
 bin_id uuid NOT NULL,policy_version integer NOT NULL,lpn_code wms_code NOT NULL,
 units bigint NOT NULL CHECK(units>0), kind text GENERATED ALWAYS AS ('branch_transfer_in'::text) STORED,
 received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(plan_id,destination_site) REFERENCES hub_branch_transfer_plans(id,destination_site),
 FOREIGN KEY(bin_id,destination_site) REFERENCES wms_bins(id,custody_id),
 FOREIGN KEY(operation_id,destination_site,lpn_id,kind) REFERENCES wms_movements(id,custody_id,lpn_id,kind) DEFERRABLE INITIALLY DEFERRED,
 FOREIGN KEY(line_id,lpn_id,destination_site) REFERENCES wms_receipt_lines(id,lpn_id,custody_id) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE hub_branch_transfer_shortages (
 plan_id uuid PRIMARY KEY REFERENCES hub_branch_transfer_departures(plan_id),
 command_id uuid NOT NULL UNIQUE,actor_id uuid NOT NULL REFERENCES users(id),
 units bigint NOT NULL CHECK(units>0), recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE hub_branch_transfer_cancellations (
 plan_id uuid PRIMARY KEY REFERENCES hub_branch_transfer_plans(id),
 owner_id uuid NOT NULL REFERENCES users(id), cancelled_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
DO $$ DECLARE r text; BEGIN
 FOREACH r IN ARRAY ARRAY['hub_branch_transfer_plans','hub_branch_transfer_departures','hub_branch_transfer_receipts','hub_branch_transfer_shortages','hub_branch_transfer_cancellations']
 LOOP EXECUTE format('CREATE TRIGGER branch_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable()',r); END LOOP;
END $$;
-- Preserve existing origin semantics; identify exact old constraints rather
-- than guessing generated constraint names. No migration runner entry.
DO $$ DECLARE spec record; old_name text; n integer; BEGIN
 FOR spec IN SELECT * FROM (VALUES
 ('wms_operations','%kind%receive%assembly_output%receipt_ref IS NOT NULL%'),
 ('wms_movements','%kind%receive%assembly_output%source_bin IS NULL%'),
 ('wms_lpns','%receipt_kind%receive%assembly_plan_id IS NULL%assembly_output%'),
 ('wms_receipt_lines','%kind%receive%assembly_plan_id IS NULL%assembly_output%')) x(rel,pattern)
 LOOP
  SELECT min(conname),count(*) INTO old_name,n FROM pg_constraint WHERE conrelid=spec.rel::regclass AND contype='c' AND pg_get_constraintdef(oid) LIKE spec.pattern;
  IF n<>1 THEN RAISE EXCEPTION 'unknown branch origin constraint %',spec.rel; END IF;
  EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I',spec.rel,old_name);
 END LOOP;
END $$;
ALTER TABLE wms_operations ADD CHECK ((kind IN ('receive','assembly_output','branch_transfer_in'))=(receipt_ref IS NOT NULL));
ALTER TABLE wms_movements ADD CHECK ((kind IN ('receive','assembly_output','branch_transfer_in'))=(source_bin IS NULL));
ALTER TABLE wms_lpns ADD CHECK((receipt_kind IN ('receive','branch_transfer_in') AND assembly_plan_id IS NULL AND (receipt_kind<>'branch_transfer_in' OR asn_id IS NULL)) OR (receipt_kind='assembly_output' AND assembly_plan_id IS NOT NULL AND asn_id IS NULL));
ALTER TABLE wms_receipt_lines ADD CHECK((kind IN ('receive','branch_transfer_in') AND assembly_plan_id IS NULL) OR (kind='assembly_output' AND assembly_plan_id IS NOT NULL));
ALTER TABLE wms_operations DROP CONSTRAINT wms_operations_kind_check,
  ADD CONSTRAINT wms_operations_kind_check CHECK (kind IN
    ('zone','bin','sku','receive','putaway','transfer','reserve','unreserve','pick','adjust','ship',
     'asn','reconcile','policy','inspect','hold','release','count','observe','cancel_count',
     'out_import','out_wave','out_pick','out_pack','out_stage','out_ship','out_cancel','pack','stage','assembly_issue','assembly_output','assembly_qa_release','assembly_qa_dispose','assembly_qa_rework','branch_transfer_out','branch_transfer_in'));

ALTER TABLE wms_movements DROP CONSTRAINT wms_movements_kind_check,
  ADD CONSTRAINT wms_movements_kind_check CHECK (kind IN
    ('receive','putaway','transfer','reserve','unreserve','pick','adjust','ship','inspect','hold','release','pack','stage','assembly_issue','assembly_output','assembly_qa_release','assembly_qa_dispose','assembly_qa_rework','branch_transfer_out','branch_transfer_in'));
CREATE OR REPLACE VIEW wms_lpn_positions AS
  SELECT DISTINCT ON (custody_id,lpn_id) custody_id,lpn_id,
    CASE WHEN kind='ship' THEN source_bin ELSE destination_bin END AS bin_id,id AS position_event
    FROM wms_movements WHERE kind IN ('receive','putaway','transfer','hold','release','inspect','adjust','ship','assembly_issue','assembly_output','assembly_qa_release','assembly_qa_dispose','assembly_qa_rework','branch_transfer_out','branch_transfer_in')
    ORDER BY custody_id,lpn_id,seq DESC;
CREATE OR REPLACE VIEW wms_inventory_ledger AS
  SELECT m.id,m.seq,m.custody_id,m.lpn_id,m.kind,m.source_bin,m.destination_bin,m.reason,
    o.created_at,o.actor_id,o.receipt_ref,l.id AS line_id,l.sku_id,l.lot,l.serial,l.expires_on,
    CASE WHEN m.kind IN ('receive','assembly_output','branch_transfer_in') THEN l.book_delta WHEN m.kind='ship' THEN -m.ship_units WHEN m.kind='assembly_issue' THEN -m.assembly_units WHEN m.kind='assembly_qa_dispose' THEN -coalesce(disposition.units,0) WHEN m.kind='branch_transfer_out' THEN -coalesce(branch.units,0)
      ELSE coalesce(m.adjustment_delta,0) END AS book_delta,
    m.reserve_delta,m.temperature_c,m.count_id,m.task_id,m.command_id
  FROM wms_movements m JOIN wms_operations o ON o.id=m.id
  JOIN wms_receipt_lines l ON l.lpn_id=m.lpn_id AND l.custody_id=m.custody_id
    AND (coalesce(m.line_id,m.adjustment_line,m.dispatch_line,m.assembly_line_id) IS NULL
      OR coalesce(m.line_id,m.adjustment_line,m.dispatch_line,m.assembly_line_id)=l.id)
  LEFT JOIN hub_quality_disposition_lines disposition ON disposition.operation_id=m.id AND disposition.line_id=l.id
  LEFT JOIN hub_branch_transfer_departures branch ON branch.operation_id=m.id AND branch.source_line=l.id
  WHERE m.kind<>'branch_transfer_out' OR branch.source_line=l.id;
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
      -coalesce((SELECT sum(d.units) FROM hub_branch_transfer_departures d JOIN wms_movements m ON m.id=d.operation_id AND m.kind='branch_transfer_out' WHERE d.source_line=l.id),0))::bigint AS on_hand) q;

DROP TRIGGER wms_check_movement ON wms_movements;
CREATE TRIGGER wms_check_movement BEFORE INSERT ON wms_movements FOR EACH ROW
 WHEN(NEW.kind NOT IN ('inspect','hold','release','adjust','pick','pack','stage','ship','assembly_issue','assembly_output','assembly_qa_release','assembly_qa_dispose','assembly_qa_rework','branch_transfer_out','branch_transfer_in'))
 EXECUTE FUNCTION wms_guard_movement();

-- All cross-branch transitions lock both existing canonical custody rows in
-- deterministic UUID order before role/stock checks (no caller-acquired locks).
CREATE FUNCTION hub_branch_pair(p_source uuid,p_destination uuid,p_owner uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE n integer;
BEGIN
 IF p_source=p_destination THEN RETURN false; END IF;
 PERFORM id FROM wms_custodies WHERE id IN(p_source,p_destination) AND active ORDER BY id FOR UPDATE;
 GET DIAGNOSTICS n=ROW_COUNT;
 IF n<>2 OR NOT hub_ops_lock_site(p_source,p_owner,'merchant') OR NOT hub_ops_lock_site(p_destination,p_owner,'merchant') THEN RETURN false; END IF;
 PERFORM 1 FROM users WHERE id=p_owner AND is_active AND deleted_at IS NULL AND pseudonymized_at IS NULL AND deletion_finalized_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 RETURN EXISTS(SELECT 1 FROM wms_merchant_scopes a JOIN wms_merchant_scopes b ON b.id=p_destination AND b.tenant_id=a.tenant_id AND b.client_id=a.client_id AND b.owner_id=a.owner_id AND b.warehouse_id<>a.warehouse_id AND b.country=a.country
 WHERE a.id=p_source AND a.owner_id=p_owner AND a.country='HT');
EXCEPTION WHEN check_violation THEN RETURN false;
END $$;
CREATE FUNCTION hub_branch_operator(p_site uuid,p_actor uuid,p_action text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT hub_ops_lock_site(p_site,p_actor,'operator') THEN RETURN false; END IF;
 PERFORM 1 FROM users WHERE id=p_actor AND is_active AND deleted_at IS NULL AND pseudonymized_at IS NULL AND deletion_finalized_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM 1 FROM hub_branch_transfer_grants g JOIN wms_assignments a USING(custody_id,user_id)
 WHERE g.custody_id=p_site AND g.user_id=p_actor
 AND CASE p_action WHEN 'depart' THEN g.can_depart WHEN 'receive' THEN g.can_receive WHEN 'reconcile' THEN g.can_reconcile AND a.can_review ELSE false END FOR SHARE OF g,a;
 RETURN FOUND;
EXCEPTION WHEN check_violation THEN RETURN false;
END $$;
-- Exact source line and destination item are the common master, never a name
-- or mutable storefront SKU. Current stage intentionally excludes serials,
-- cold chain, assembly, commerce-bound inventory and damage history.
CREATE FUNCTION hub_branch_source(p_source uuid,p_line uuid,p_destination uuid,p_sku uuid)
RETURNS TABLE(lpn_id uuid,item_id uuid,lot wms_code,expiry date,position_event uuid,bin_id uuid,available bigint)
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT l.lpn_id,s.item_id,l.lot,l.expires_on,b.position_event,b.bin_id,b.available::bigint
 FROM wms_receipt_lines l
 JOIN wms_custody_items s ON s.id=l.sku_id AND s.custody_id=l.custody_id AND NOT s.track_serial
 JOIN wms_custody_items d ON d.id=p_sku AND d.custody_id=p_destination AND d.item_id=s.item_id
 JOIN wms_lpns p ON p.id=l.lpn_id AND p.custody_id=l.custody_id AND p.receipt_kind='receive'
 JOIN wms_policies pol ON pol.custody_id=p.custody_id AND pol.version=p.policy_version AND NOT pol.cold_chain AND pol.min_c IS NULL AND pol.max_c IS NULL
 JOIN wms_line_balances b ON b.line_id=l.id AND b.custody_id=l.custody_id AND b.bucket='stock' AND b.reserved=0 AND b.picked=0 AND b.available>0
 WHERE l.custody_id=p_source AND l.id=p_line AND l.serial IS NULL
 AND NOT EXISTS(SELECT 1 FROM wms_commerce_bindings c WHERE (c.custody_id=p_source AND c.sku_id=s.id) OR (c.custody_id=p_destination AND c.sku_id=d.id))
 AND NOT EXISTS(SELECT 1 FROM wms_movements m WHERE m.custody_id=p_source AND m.lpn_id=l.lpn_id AND m.kind NOT IN ('receive','inspect','putaway','transfer','branch_transfer_out'))
 AND NOT EXISTS(SELECT 1 FROM wms_count_status c WHERE c.custody_id=p_source AND c.lpn_id=l.lpn_id AND c.status IN('counting','variance'))
$$;
CREATE FUNCTION hub_branch_plan(p_id uuid,p_source uuid,p_destination uuid,p_owner uuid,p_line uuid,p_sku uuid,p_units bigint,p_start timestamptz,p_end timestamptz)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE x record; old hub_branch_transfer_plans%ROWTYPE;
BEGIN
 IF NOT hub_branch_pair(p_source,p_destination,p_owner) THEN RAISE EXCEPTION 'scope' USING ERRCODE='42501'; END IF;
 SELECT * INTO old FROM hub_branch_transfer_plans WHERE id=p_id;
 IF FOUND THEN
  IF (old.source_site,old.destination_site,old.owner_id,old.source_line,old.destination_sku,old.units,old.starts_at,old.ends_at) IS DISTINCT FROM (p_source,p_destination,p_owner,p_line,p_sku,p_units,p_start,p_end)
  THEN RAISE EXCEPTION 'changed plan' USING ERRCODE='23514'; END IF;
  RETURN jsonb_build_object('id',p_id,'replayed',true,'reserved',false);
 END IF;
 SELECT * INTO x FROM hub_branch_source(p_source,p_line,p_destination,p_sku);
 IF NOT FOUND OR p_units IS NULL OR p_units<=0 OR p_units>x.available OR p_start IS NULL OR p_end IS NULL OR p_start>=p_end OR p_end<=clock_timestamp()
 THEN RAISE EXCEPTION 'invalid transfer plan' USING ERRCODE='23514'; END IF;
 INSERT INTO hub_branch_transfer_plans(id,source_site,destination_site,owner_id,source_lpn,source_line,destination_sku,item_id,lot,expiry,units,starts_at,ends_at)
 VALUES(p_id,p_source,p_destination,p_owner,x.lpn_id,p_line,p_sku,x.item_id,x.lot,x.expiry,p_units,p_start,p_end);
 -- A plan schedules a review, not a reservation or availability promise.
 RETURN jsonb_build_object('id',p_id,'replayed',false,'reserved',false);
END $$;
CREATE FUNCTION hub_branch_cancel(p_id uuid,p_owner uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE p hub_branch_transfer_plans%ROWTYPE; n integer;
BEGIN
 SELECT * INTO p FROM hub_branch_transfer_plans WHERE id=p_id;
 IF NOT FOUND OR p.owner_id<>p_owner OR NOT hub_branch_pair(p.source_site,p.destination_site,p.owner_id) THEN RAISE EXCEPTION 'scope' USING ERRCODE='42501'; END IF;
 IF EXISTS(SELECT 1 FROM hub_branch_transfer_departures WHERE plan_id=p_id) THEN RAISE EXCEPTION 'already departed' USING ERRCODE='23514'; END IF;
 INSERT INTO hub_branch_transfer_cancellations(plan_id,owner_id) VALUES(p_id,p_owner) ON CONFLICT DO NOTHING; GET DIAGNOSTICS n=ROW_COUNT;
 RETURN jsonb_build_object('id',p_id,'replayed',n=0,'state','cancelled');
END $$;
CREATE FUNCTION hub_branch_depart(p_id uuid,p_actor uuid,p_command uuid,p_position uuid,p_attested boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE p hub_branch_transfer_plans%ROWTYPE; old hub_branch_transfer_departures%ROWTYPE; x record; op uuid:=gen_random_uuid();
BEGIN
 SELECT * INTO p FROM hub_branch_transfer_plans WHERE id=p_id;
 IF NOT FOUND OR NOT hub_branch_pair(p.source_site,p.destination_site,p.owner_id) OR p_actor=p.owner_id OR NOT hub_branch_operator(p.source_site,p_actor,'depart') THEN RAISE EXCEPTION 'scope' USING ERRCODE='42501'; END IF;
 IF p_attested IS DISTINCT FROM true THEN RAISE EXCEPTION 'physical attestation required' USING ERRCODE='23514'; END IF;
 SELECT * INTO old FROM hub_branch_transfer_departures WHERE plan_id=p_id;
 IF FOUND THEN
  IF (old.actor_id,old.command_id,old.position_event) IS DISTINCT FROM (p_actor,p_command,p_position) THEN RAISE EXCEPTION 'changed replay' USING ERRCODE='23514'; END IF;
  RETURN jsonb_build_object('id',p_id,'operationId',old.operation_id,'replayed',true);
 END IF;
 SELECT * INTO x FROM hub_branch_source(p.source_site,p.source_line,p.destination_site,p.destination_sku);
 IF NOT FOUND OR p.starts_at>clock_timestamp() OR p.ends_at<=clock_timestamp() OR EXISTS(SELECT 1 FROM hub_branch_transfer_cancellations WHERE plan_id=p_id)
 OR (x.item_id,x.lot,x.expiry,x.position_event) IS DISTINCT FROM (p.item_id,p.lot,p.expiry,p_position) OR x.available<p.units
 THEN RAISE EXCEPTION 'departure changed' USING ERRCODE='23514'; END IF;
 INSERT INTO hub_branch_transfer_departures(plan_id,source_site,source_lpn,source_line,actor_id,command_id,operation_id,position_event,units)
 VALUES(p_id,p.source_site,p.source_lpn,p.source_line,p_actor,p_command,op,p_position,p.units);
 INSERT INTO wms_operations(id,custody_id,actor_id,request_id,fingerprint,kind) VALUES(op,p.source_site,p_actor,p_command,sha256(convert_to(p_id::text,'UTF8')),'branch_transfer_out');
 INSERT INTO wms_movements(id,custody_id,lpn_id,kind,source_bin,destination_bin,reason) VALUES(op,p.source_site,p.source_lpn,'branch_transfer_out',x.bin_id,x.bin_id,'branch_transfer_out');
 RETURN jsonb_build_object('id',p_id,'operationId',op,'replayed',false);
END $$;
CREATE FUNCTION hub_branch_receive(p_id uuid,p_actor uuid,p_command uuid,p_units bigint,p_bin uuid,p_lpn_code wms_code,p_attested boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE p hub_branch_transfer_plans%ROWTYPE; dep hub_branch_transfer_departures%ROWTYPE; old hub_branch_transfer_receipts%ROWTYPE;
 d wms_custody_items%ROWTYPE; c wms_custodies%ROWTYPE; pol wms_policies%ROWTYPE; outstanding bigint; op uuid:=gen_random_uuid(); lpn uuid:=gen_random_uuid(); line uuid:=gen_random_uuid();
BEGIN
 SELECT * INTO p FROM hub_branch_transfer_plans WHERE id=p_id;
 IF NOT FOUND OR NOT hub_branch_pair(p.source_site,p.destination_site,p.owner_id) OR p_actor=p.owner_id OR NOT hub_branch_operator(p.destination_site,p_actor,'receive') THEN RAISE EXCEPTION 'scope' USING ERRCODE='42501'; END IF;
 SELECT * INTO dep FROM hub_branch_transfer_departures WHERE plan_id=p_id;
 IF NOT FOUND OR dep.actor_id=p_actor OR p_attested IS DISTINCT FROM true THEN RAISE EXCEPTION 'independent receipt required' USING ERRCODE='23514'; END IF;
 SELECT * INTO old FROM hub_branch_transfer_receipts WHERE command_id=p_command;
 IF FOUND THEN
  IF (old.plan_id,old.actor_id,old.units,old.bin_id,old.lpn_code) IS DISTINCT FROM (p_id,p_actor,p_units,p_bin,p_lpn_code) THEN RAISE EXCEPTION 'changed receipt' USING ERRCODE='23514'; END IF;
  RETURN jsonb_build_object('id',p_id,'operationId',old.operation_id,'replayed',true,'available',false);
 END IF;
 SELECT dep.units-coalesce(sum(units),0) INTO outstanding FROM hub_branch_transfer_receipts WHERE plan_id=p_id;
 IF EXISTS(SELECT 1 FROM hub_branch_transfer_shortages WHERE plan_id=p_id) OR p_units IS NULL OR p_units<=0 OR p_units>outstanding THEN RAISE EXCEPTION 'receipt quantity' USING ERRCODE='23514'; END IF;
 SELECT * INTO STRICT c FROM wms_custodies WHERE id=p.destination_site;
 SELECT * INTO STRICT d FROM wms_custody_items WHERE custody_id=p.destination_site AND id=p.destination_sku;
 SELECT * INTO STRICT pol FROM wms_policies WHERE custody_id=p.destination_site ORDER BY version DESC LIMIT 1;
 IF d.item_id<>p.item_id OR d.track_serial OR pol.cold_chain OR pol.min_c IS NOT NULL OR pol.max_c IS NOT NULL
 OR EXISTS(SELECT 1 FROM wms_commerce_bindings b WHERE b.custody_id=p.destination_site AND b.sku_id=d.id)
 OR NOT EXISTS(SELECT 1 FROM wms_bins b WHERE b.id=p_bin AND b.custody_id=p.destination_site AND b.bucket='quarantine')
 THEN RAISE EXCEPTION 'receipt scope or policy' USING ERRCODE='23514'; END IF;
 INSERT INTO hub_branch_transfer_receipts(command_id,plan_id,destination_site,actor_id,operation_id,lpn_id,line_id,bin_id,policy_version,lpn_code,units)
 VALUES(p_command,p_id,p.destination_site,p_actor,op,lpn,line,p_bin,pol.version,p_lpn_code,p_units);
 INSERT INTO wms_operations(id,custody_id,actor_id,request_id,fingerprint,kind,receipt_ref) VALUES(op,p.destination_site,p_actor,p_command,sha256(convert_to(p_id::text,'UTF8')),'branch_transfer_in',p_lpn_code);
 INSERT INTO wms_lpns(id,custody_id,policy_version,receipt_id,receipt_kind,code,container) VALUES(lpn,p.destination_site,pol.version,op,'branch_transfer_in',p_lpn_code,'carton');
 INSERT INTO wms_receipt_lines(id,custody_id,tenant_id,client_id,warehouse_id,lpn_id,operation_id,kind,sku_id,uom,entered_quantity,book_delta,lot,expires_on)
 VALUES(line,p.destination_site,c.tenant_id,c.client_id,c.warehouse_id,lpn,op,'branch_transfer_in',d.id,d.base_uom,p_units::text,p_units,p.lot,p.expiry);
 INSERT INTO wms_movements(id,custody_id,lpn_id,kind,destination_bin,reason) VALUES(op,p.destination_site,lpn,'branch_transfer_in',p_bin,'branch_transfer_in');
 RETURN jsonb_build_object('id',p_id,'operationId',op,'replayed',false,'available',false);
END $$;
CREATE FUNCTION hub_branch_shortage(p_id uuid,p_actor uuid,p_command uuid,p_units bigint,p_attested boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE p hub_branch_transfer_plans%ROWTYPE; dep hub_branch_transfer_departures%ROWTYPE; old hub_branch_transfer_shortages%ROWTYPE; remaining bigint;
BEGIN
 SELECT * INTO p FROM hub_branch_transfer_plans WHERE id=p_id;
 IF NOT FOUND OR NOT hub_branch_pair(p.source_site,p.destination_site,p.owner_id) OR p_actor=p.owner_id OR NOT hub_branch_operator(p.destination_site,p_actor,'reconcile') THEN RAISE EXCEPTION 'scope' USING ERRCODE='42501'; END IF;
 SELECT * INTO dep FROM hub_branch_transfer_departures WHERE plan_id=p_id;
 IF NOT FOUND OR p_attested IS DISTINCT FROM true OR dep.actor_id=p_actor OR EXISTS(SELECT 1 FROM hub_branch_transfer_receipts WHERE plan_id=p_id AND actor_id=p_actor) THEN RAISE EXCEPTION 'independent shortage review' USING ERRCODE='23514'; END IF;
 SELECT * INTO old FROM hub_branch_transfer_shortages WHERE plan_id=p_id;
 IF FOUND THEN
  IF (old.actor_id,old.command_id,old.units) IS DISTINCT FROM (p_actor,p_command,p_units) THEN RAISE EXCEPTION 'changed shortage' USING ERRCODE='23514'; END IF;
  RETURN jsonb_build_object('id',p_id,'replayed',true,'state','unresolved_shortage');
 END IF;
 SELECT dep.units-coalesce(sum(units),0) INTO remaining FROM hub_branch_transfer_receipts WHERE plan_id=p_id;
 IF p_units IS NULL OR p_units<=0 OR p_units<>remaining THEN RAISE EXCEPTION 'shortage quantity' USING ERRCODE='23514'; END IF;
 INSERT INTO hub_branch_transfer_shortages(plan_id,command_id,actor_id,units) VALUES(p_id,p_command,p_actor,p_units);
 RETURN jsonb_build_object('id',p_id,'replayed',false,'state','unresolved_shortage');
END $$;
-- The raw legacy movement API cannot create forged branch movements or
-- release destination quarantine while independent branch inspection is absent.
CREATE FUNCTION hub_branch_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE dep hub_branch_transfer_departures%ROWTYPE; rec hub_branch_transfer_receipts%ROWTYPE; p hub_branch_transfer_plans%ROWTYPE; x record;
BEGIN
 -- Existing movers lock their own custody before the quarantine test.
 -- Branch entrypoints already acquired both in deterministic order.
 PERFORM 1 FROM wms_custodies WHERE id=NEW.custody_id AND active FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'inactive custody' USING ERRCODE='23514'; END IF;
 IF NEW.kind IN('branch_transfer_out','branch_transfer_in') AND (NEW.line_id IS NOT NULL OR NEW.adjustment_line IS NOT NULL OR NEW.assembly_line_id IS NOT NULL OR NEW.dispatch_line IS NOT NULL OR NEW.task_id IS NOT NULL OR NEW.count_id IS NOT NULL) THEN RAISE EXCEPTION 'ambiguous branch movement' USING ERRCODE='23514'; END IF;
 IF NEW.kind='branch_transfer_out' THEN
  SELECT * INTO dep FROM hub_branch_transfer_departures WHERE operation_id=NEW.id AND source_site=NEW.custody_id AND source_lpn=NEW.lpn_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'branch evidence' USING ERRCODE='23514'; END IF;
  SELECT * INTO STRICT p FROM hub_branch_transfer_plans WHERE id=dep.plan_id;
  IF NOT hub_branch_pair(p.source_site,p.destination_site,p.owner_id) OR NOT hub_branch_operator(p.source_site,dep.actor_id,'depart') THEN RAISE EXCEPTION 'branch scope' USING ERRCODE='23514'; END IF;
  SELECT * INTO x FROM hub_branch_source(p.source_site,p.source_line,p.destination_site,p.destination_sku);
  IF NOT FOUND OR (x.item_id,x.lot,x.expiry,x.position_event) IS DISTINCT FROM (p.item_id,p.lot,p.expiry,dep.position_event) OR x.available<dep.units OR dep.units<>p.units
  OR p.starts_at>clock_timestamp() OR p.ends_at<=clock_timestamp() OR EXISTS(SELECT 1 FROM hub_branch_transfer_cancellations WHERE plan_id=p.id) OR NEW.source_bin<>x.bin_id OR NEW.destination_bin<>x.bin_id OR NEW.reason<>NEW.kind
  OR NOT EXISTS(SELECT 1 FROM wms_operations WHERE id=NEW.id AND actor_id=dep.actor_id AND request_id=dep.command_id AND kind=NEW.kind)
  THEN RAISE EXCEPTION 'branch departure evidence' USING ERRCODE='23514'; END IF;
 ELSIF NEW.kind='branch_transfer_in' THEN
  SELECT * INTO rec FROM hub_branch_transfer_receipts WHERE operation_id=NEW.id AND destination_site=NEW.custody_id AND lpn_id=NEW.lpn_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'branch evidence' USING ERRCODE='23514'; END IF;
  SELECT * INTO STRICT p FROM hub_branch_transfer_plans WHERE id=rec.plan_id;
  SELECT * INTO STRICT dep FROM hub_branch_transfer_departures WHERE plan_id=p.id;
  IF NOT hub_branch_pair(p.source_site,p.destination_site,p.owner_id) OR NOT hub_branch_operator(p.destination_site,rec.actor_id,'receive')
   OR dep.actor_id=rec.actor_id OR rec.actor_id=p.owner_id
   OR EXISTS(SELECT 1 FROM hub_branch_transfer_shortages WHERE plan_id=p.id)
   OR dep.units<(SELECT sum(units) FROM hub_branch_transfer_receipts WHERE plan_id=p.id)
   OR NOT EXISTS(SELECT 1 FROM wms_bins WHERE id=rec.bin_id AND custody_id=p.destination_site AND bucket='quarantine')
   OR NEW.reason<>NEW.kind OR NEW.source_bin IS NOT NULL OR NEW.destination_bin<>rec.bin_id
   OR NOT EXISTS(SELECT 1 FROM wms_operations WHERE id=NEW.id AND actor_id=rec.actor_id AND request_id=rec.command_id AND kind=NEW.kind)
   OR NOT EXISTS(SELECT 1 FROM wms_receipt_lines l JOIN wms_lpns n ON n.id=l.lpn_id AND n.custody_id=l.custody_id
    WHERE l.id=rec.line_id AND l.operation_id=NEW.id AND l.sku_id=p.destination_sku AND l.book_delta=rec.units AND l.lot IS NOT DISTINCT FROM p.lot AND l.expires_on IS NOT DISTINCT FROM p.expiry AND l.serial IS NULL AND n.receipt_kind=NEW.kind AND n.code=rec.lpn_code AND n.policy_version=rec.policy_version)
   OR (SELECT count(*) FROM wms_receipt_lines WHERE operation_id=NEW.id)<>1
  THEN RAISE EXCEPTION 'branch inbound evidence' USING ERRCODE='23514'; END IF;
 ELSIF EXISTS(SELECT 1 FROM wms_lpns l WHERE l.id=NEW.lpn_id AND l.custody_id=NEW.custody_id AND l.receipt_kind='branch_transfer_in') THEN
  RAISE EXCEPTION 'branch receipt requires independent inspection policy' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hub_branch_guard BEFORE INSERT ON wms_movements FOR EACH ROW EXECUTE FUNCTION hub_branch_guard();
CREATE FUNCTION hub_branch_origin_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF TG_TABLE_NAME='wms_operations' THEN
  IF NEW.kind='branch_transfer_out' AND NOT EXISTS(SELECT 1 FROM hub_branch_transfer_departures d WHERE d.operation_id=NEW.id AND d.source_site=NEW.custody_id AND d.actor_id=NEW.actor_id AND d.command_id=NEW.request_id) THEN RAISE EXCEPTION 'branch operation evidence' USING ERRCODE='23514'; END IF;
  IF NEW.kind='branch_transfer_in' AND NOT EXISTS(SELECT 1 FROM hub_branch_transfer_receipts r WHERE r.operation_id=NEW.id AND r.destination_site=NEW.custody_id AND r.actor_id=NEW.actor_id AND r.command_id=NEW.request_id) THEN RAISE EXCEPTION 'branch operation evidence' USING ERRCODE='23514'; END IF;
 ELSIF TG_TABLE_NAME='wms_lpns' THEN
  IF NEW.receipt_kind='branch_transfer_in' AND NOT EXISTS(SELECT 1 FROM hub_branch_transfer_receipts r WHERE r.lpn_id=NEW.id AND r.destination_site=NEW.custody_id AND r.operation_id=NEW.receipt_id) THEN RAISE EXCEPTION 'branch LPN evidence' USING ERRCODE='23514'; END IF;
 ELSIF TG_TABLE_NAME='wms_receipt_lines' THEN
  IF NEW.kind='branch_transfer_in' AND NOT EXISTS(SELECT 1 FROM hub_branch_transfer_receipts r WHERE r.line_id=NEW.id AND r.destination_site=NEW.custody_id AND r.lpn_id=NEW.lpn_id AND r.operation_id=NEW.operation_id) THEN RAISE EXCEPTION 'branch line evidence' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hub_branch_op_guard BEFORE INSERT ON wms_operations FOR EACH ROW WHEN(NEW.kind IN('branch_transfer_in','branch_transfer_out')) EXECUTE FUNCTION hub_branch_origin_guard();
CREATE TRIGGER hub_branch_lpn_guard BEFORE INSERT ON wms_lpns FOR EACH ROW WHEN(NEW.receipt_kind='branch_transfer_in') EXECUTE FUNCTION hub_branch_origin_guard();
CREATE TRIGGER hub_branch_line_guard BEFORE INSERT ON wms_receipt_lines FOR EACH ROW WHEN(NEW.kind='branch_transfer_in') EXECUTE FUNCTION hub_branch_origin_guard();
REVOKE ALL ON FUNCTION hub_branch_pair(uuid,uuid,uuid),hub_branch_operator(uuid,uuid,text),hub_branch_source(uuid,uuid,uuid,uuid),
 hub_branch_plan(uuid,uuid,uuid,uuid,uuid,uuid,bigint,timestamptz,timestamptz),hub_branch_cancel(uuid,uuid),hub_branch_depart(uuid,uuid,uuid,uuid,boolean),hub_branch_receive(uuid,uuid,uuid,bigint,uuid,wms_code,boolean),hub_branch_shortage(uuid,uuid,uuid,bigint,boolean),hub_branch_guard(),hub_branch_origin_guard() FROM PUBLIC;

-- Unmounted aggregate planning/reconciliation projection; no role grant.
-- Shortage is a separately recorded unresolved difference, not stock.
CREATE VIEW hub_branch_transfer_status AS
 SELECT p.id,p.source_site,p.destination_site,p.units planned_units,
  coalesce(d.units,0) departed_units,coalesce(r.received_units,0) received_quarantine_units,
  CASE WHEN d.plan_id IS NOT NULL AND h.plan_id IS NULL THEN d.units-coalesce(r.received_units,0) ELSE 0 END in_transit_units,
  coalesce(h.units,0) unresolved_shortage_units,
  CASE WHEN c.plan_id IS NOT NULL THEN 'cancelled'
    WHEN d.plan_id IS NULL THEN 'planned_not_reserved'
    WHEN h.plan_id IS NOT NULL THEN 'unresolved_shortage'
    WHEN d.units=coalesce(r.received_units,0) THEN 'received_quarantine'
    ELSE 'in_transit' END AS state
 FROM hub_branch_transfer_plans p LEFT JOIN hub_branch_transfer_departures d ON d.plan_id=p.id
 LEFT JOIN hub_branch_transfer_cancellations c ON c.plan_id=p.id
 LEFT JOIN hub_branch_transfer_shortages h ON h.plan_id=p.id
 LEFT JOIN LATERAL(SELECT sum(units) received_units FROM hub_branch_transfer_receipts WHERE plan_id=p.id)r ON true;
REVOKE ALL ON hub_branch_transfer_status FROM PUBLIC;
