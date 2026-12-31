-- Independent physical disposition of failed manufactured output. No
-- ordinary-adjustment bypass, new inventory, partner payment or activation.
ALTER TABLE wms_assembly_grants ADD COLUMN can_approve_disposition boolean NOT NULL DEFAULT false,
 ADD COLUMN can_execute_disposition boolean NOT NULL DEFAULT false,
 ADD COLUMN can_recheck_disposition boolean NOT NULL DEFAULT false,
 ADD CHECK(actor_mode='operator' OR NOT(can_approve_disposition OR can_execute_disposition OR can_recheck_disposition));
ALTER TABLE hub_ops_quality_dispositions ADD UNIQUE(id,custody_id,plan_id);
CREATE TABLE hub_quality_disposition_decisions (
 request_id uuid PRIMARY KEY,custody_id uuid NOT NULL,plan_id uuid NOT NULL,
 actor_id uuid NOT NULL REFERENCES users(id),command_id uuid NOT NULL UNIQUE,
 position_event uuid NOT NULL REFERENCES wms_movements(id),quantity bigint NOT NULL CHECK(quantity>0),
 decision text NOT NULL CHECK(decision IN('approve','reject')),decided_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(request_id,custody_id,plan_id) REFERENCES hub_ops_quality_dispositions(id,custody_id,plan_id),
 UNIQUE(request_id,custody_id,plan_id)
);
CREATE TABLE hub_quality_disposition_executions (
 request_id uuid PRIMARY KEY,custody_id uuid NOT NULL,plan_id uuid NOT NULL,lpn_id uuid NOT NULL,
 actor_id uuid NOT NULL REFERENCES users(id),command_id uuid NOT NULL UNIQUE,
 kind text NOT NULL CHECK(kind IN('assembly_qa_dispose','assembly_qa_rework')),
 position_event uuid NOT NULL UNIQUE REFERENCES wms_movements(id),operation_id uuid NOT NULL UNIQUE,
 quantity bigint NOT NULL CHECK(quantity>0),executed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(request_id,custody_id,plan_id) REFERENCES hub_quality_disposition_decisions(request_id,custody_id,plan_id),
 FOREIGN KEY(lpn_id,custody_id) REFERENCES wms_lpns(id,custody_id),
 FOREIGN KEY(operation_id,custody_id,lpn_id,kind) REFERENCES wms_movements(id,custody_id,lpn_id,kind) DEFERRABLE INITIALLY DEFERRED,
 UNIQUE(request_id,custody_id,plan_id),UNIQUE(request_id,custody_id,lpn_id,operation_id),UNIQUE(plan_id,kind)
);
CREATE TABLE hub_quality_disposition_lines (
 request_id uuid NOT NULL,custody_id uuid NOT NULL,lpn_id uuid NOT NULL,operation_id uuid NOT NULL,
 line_id uuid NOT NULL,units bigint NOT NULL CHECK(units>0),
 PRIMARY KEY(request_id,line_id),UNIQUE(operation_id,line_id),
 FOREIGN KEY(request_id,custody_id,lpn_id,operation_id) REFERENCES hub_quality_disposition_executions(request_id,custody_id,lpn_id,operation_id),
 FOREIGN KEY(line_id,lpn_id,custody_id) REFERENCES wms_receipt_lines(id,lpn_id,custody_id)
);
CREATE TABLE hub_quality_disposition_rechecks (
 request_id uuid PRIMARY KEY,custody_id uuid NOT NULL,plan_id uuid NOT NULL,
 actor_id uuid NOT NULL REFERENCES users(id),command_id uuid NOT NULL UNIQUE,
 position_event uuid NOT NULL REFERENCES wms_movements(id),
 passed boolean NOT NULL,reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(request_id,custody_id,plan_id) REFERENCES hub_quality_disposition_executions(request_id,custody_id,plan_id)
);
CREATE TABLE hub_quality_disposition_recheck_lines (
 request_id uuid NOT NULL REFERENCES hub_quality_disposition_rechecks(request_id),bom_draft_id uuid NOT NULL,
 check_code text NOT NULL,passed boolean NOT NULL,PRIMARY KEY(request_id,check_code),
 FOREIGN KEY(bom_draft_id,check_code) REFERENCES wms_assembly_bom_checks(draft_id,check_code)
);
DO $$ DECLARE tbl text; BEGIN
 FOREACH tbl IN ARRAY ARRAY['hub_quality_disposition_decisions','hub_quality_disposition_executions','hub_quality_disposition_lines','hub_quality_disposition_rechecks','hub_quality_disposition_recheck_lines']
 LOOP EXECUTE format('CREATE TRIGGER hub_quality_disposition_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable()',tbl); END LOOP;
END $$;
ALTER TABLE wms_operations DROP CONSTRAINT wms_operations_kind_check,
  ADD CONSTRAINT wms_operations_kind_check CHECK (kind IN
    ('zone','bin','sku','receive','putaway','transfer','reserve','unreserve','pick','adjust','ship',
     'asn','reconcile','policy','inspect','hold','release','count','observe','cancel_count',
     'out_import','out_wave','out_pick','out_pack','out_stage','out_ship','out_cancel','pack','stage','assembly_issue','assembly_output','assembly_qa_release','assembly_qa_dispose','assembly_qa_rework'));

ALTER TABLE wms_movements DROP CONSTRAINT wms_movements_kind_check,
  ADD CONSTRAINT wms_movements_kind_check CHECK (kind IN
    ('receive','putaway','transfer','reserve','unreserve','pick','adjust','ship','inspect','hold','release','pack','stage','assembly_issue','assembly_output','assembly_qa_release','assembly_qa_dispose','assembly_qa_rework'));
CREATE OR REPLACE VIEW wms_lpn_positions AS
  SELECT DISTINCT ON (custody_id,lpn_id) custody_id,lpn_id,
    CASE WHEN kind='ship' THEN source_bin ELSE destination_bin END AS bin_id,id AS position_event
    FROM wms_movements WHERE kind IN ('receive','putaway','transfer','hold','release','inspect','adjust','ship','assembly_issue','assembly_output','assembly_qa_release','assembly_qa_dispose','assembly_qa_rework')
    ORDER BY custody_id,lpn_id,seq DESC;
CREATE OR REPLACE VIEW wms_inventory_ledger AS
  SELECT m.id,m.seq,m.custody_id,m.lpn_id,m.kind,m.source_bin,m.destination_bin,m.reason,
    o.created_at,o.actor_id,o.receipt_ref,l.id AS line_id,l.sku_id,l.lot,l.serial,l.expires_on,
    CASE WHEN m.kind IN ('receive','assembly_output') THEN l.book_delta WHEN m.kind='ship' THEN -m.ship_units WHEN m.kind='assembly_issue' THEN -m.assembly_units WHEN m.kind='assembly_qa_dispose' THEN -coalesce(disposition.units,0)
      ELSE coalesce(m.adjustment_delta,0) END AS book_delta,
    m.reserve_delta,m.temperature_c,m.count_id,m.task_id,m.command_id
  FROM wms_movements m JOIN wms_operations o ON o.id=m.id
  JOIN wms_receipt_lines l ON l.lpn_id=m.lpn_id AND l.custody_id=m.custody_id
    AND (coalesce(m.line_id,m.adjustment_line,m.dispatch_line,m.assembly_line_id) IS NULL
      OR coalesce(m.line_id,m.adjustment_line,m.dispatch_line,m.assembly_line_id)=l.id)
  LEFT JOIN hub_quality_disposition_lines disposition ON disposition.operation_id=m.id AND disposition.line_id=l.id;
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
      -coalesce((SELECT sum(d.units) FROM hub_quality_disposition_lines d JOIN wms_movements m ON m.id=d.operation_id AND m.kind='assembly_qa_dispose' WHERE d.line_id=l.id),0))::bigint AS on_hand) q;


CREATE OR REPLACE FUNCTION wms_block_unreviewed_output() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF NEW.kind NOT IN ('assembly_output','assembly_qa_release','assembly_qa_dispose','assembly_qa_rework')
    AND EXISTS(SELECT 1 FROM wms_lpns l WHERE l.id=NEW.lpn_id AND l.custody_id=NEW.custody_id AND l.receipt_kind='assembly_output'
      AND NOT EXISTS(SELECT 1 FROM wms_assembly_quality_releases r JOIN wms_movements m ON m.id=r.operation_id
        AND m.kind='assembly_qa_release' AND m.custody_id=r.custody_id AND m.lpn_id=r.lpn_id
        WHERE r.plan_id=l.assembly_plan_id AND r.lpn_id=l.id))
  THEN RAISE EXCEPTION 'manufactured lot awaiting independent QA' USING ERRCODE='23514';END IF;
  -- An existing QA release proves the original manufactured output only.
  -- Do not add sellable quantity through a generic found/cycle-count delta:
  -- even a separately approved positive variance is not new manufacturing
  -- provenance or product quality evidence. Negative corrections still
  -- pass through all ordinary floor guards, including reservation bounds.
  IF NEW.kind='adjust' AND NEW.adjustment_delta>0
    AND EXISTS(SELECT 1 FROM wms_lpns l WHERE l.id=NEW.lpn_id AND l.custody_id=NEW.custody_id
      AND l.receipt_kind='assembly_output')
  THEN RAISE EXCEPTION 'positive manufactured adjustment requires independent QA provenance' USING ERRCODE='23514';END IF;
  RETURN NEW;
END $$;
DROP TRIGGER wms_check_movement ON wms_movements;
CREATE TRIGGER wms_check_movement BEFORE INSERT ON wms_movements FOR EACH ROW
  WHEN(NEW.kind NOT IN ('inspect','hold','release','adjust','pick','pack','stage','ship','assembly_issue','assembly_output','assembly_qa_release','assembly_qa_dispose','assembly_qa_rework'))
  EXECUTE FUNCTION wms_guard_movement();
REVOKE ALL ON FUNCTION wms_block_unreviewed_output() FROM PUBLIC;

-- All role and inventory checks execute under the same canonical custody
-- lock. New permissions are independently provisioned, default denied.
CREATE FUNCTION hub_quality_disposition_authority(p_site uuid,p_actor uuid,p_action text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT hub_ops_lock_site(p_site,p_actor,'operator') THEN RETURN false; END IF;
 PERFORM 1 FROM wms_assembly_grants g JOIN wms_assignments a ON a.custody_id=g.custody_id AND a.user_id=g.user_id
 WHERE g.custody_id=p_site AND g.user_id=p_actor AND g.actor_mode='operator' AND a.can_review
 AND CASE p_action WHEN 'approve' THEN g.can_approve_disposition WHEN 'execute' THEN g.can_execute_disposition WHEN 'recheck' THEN g.can_recheck_disposition ELSE false END
 FOR SHARE OF g,a;
 RETURN FOUND;
END $$;
CREATE FUNCTION hub_quality_independent(p_plan uuid,p_actor uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT 1 FROM wms_assembly_plans p JOIN wms_assembly_outputs o ON o.plan_id=p.id
 JOIN wms_assembly_issues i ON i.plan_id=p.id JOIN wms_assembly_quality_reviews q ON q.plan_id=p.id
 WHERE p.id=p_plan AND p_actor NOT IN(p.actor_id,o.actor_id,i.actor_id,q.reviewer_id));
$$;
CREATE FUNCTION hub_quality_lot(p_site uuid,p_request uuid)
RETURNS TABLE(plan_id uuid,lpn_id uuid,position_event uuid,bin_id uuid,quantity bigint,requestor uuid,kind text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT p.id,o.lpn_id,pos.position_event,pos.bin_id,p.output_units,r.actor_id,
   CASE r.disposition WHEN 'disposal_requested' THEN 'assembly_qa_dispose' ELSE 'assembly_qa_rework' END
 FROM hub_ops_quality_dispositions r JOIN wms_assembly_plans p ON p.id=r.plan_id AND p.custody_id=r.custody_id
 JOIN wms_assembly_outputs o ON o.plan_id=p.id AND o.custody_id=p.custody_id
 JOIN wms_assembly_quality_seals q ON q.plan_id=p.id AND q.custody_id=p.custody_id AND NOT q.passed
 JOIN wms_lpn_positions pos ON pos.lpn_id=o.lpn_id AND pos.custody_id=p.custody_id
 JOIN wms_bins b ON b.id=pos.bin_id AND b.custody_id=pos.custody_id AND b.bucket='quarantine'
 WHERE r.id=p_request AND r.custody_id=p_site AND r.disposition IN('disposal_requested','rework_requested')
 AND NOT EXISTS(SELECT 1 FROM hub_ops_quality_dispositions h WHERE h.custody_id=r.custody_id AND h.plan_id=r.plan_id AND h.disposition='hold' AND h.created_at>r.created_at)
 AND NOT EXISTS(SELECT 1 FROM wms_assembly_quality_releases x WHERE x.plan_id=p.id)
 AND NOT EXISTS(SELECT 1 FROM hub_quality_disposition_executions e WHERE e.plan_id=p.id AND e.kind=CASE r.disposition WHEN 'disposal_requested' THEN 'assembly_qa_dispose' ELSE 'assembly_qa_rework' END)
 AND NOT EXISTS(SELECT 1 FROM hub_quality_disposition_executions e WHERE e.plan_id=p.id AND e.kind='assembly_qa_dispose')
 AND p.output_units=(SELECT sum(l.on_hand) FROM wms_line_balances l WHERE l.lpn_id=o.lpn_id AND l.custody_id=p.custody_id)
 AND NOT EXISTS(SELECT 1 FROM wms_line_balances l WHERE l.lpn_id=o.lpn_id AND l.custody_id=p.custody_id AND (l.on_hand<=0 OR l.reserved<>0 OR l.picked<>0 OR l.bucket<>'quarantine'))
 AND NOT EXISTS(SELECT 1 FROM wms_count_status c WHERE c.lpn_id=o.lpn_id AND c.custody_id=p.custody_id AND c.status IN('counting','variance'));
$$;
-- Unique, immutable decision. Exact retry by same actor and body only.
CREATE FUNCTION hub_quality_disposition_decide(p_site uuid,p_actor uuid,p_request uuid,p_command uuid,p_position uuid,p_decision text,p_quantity bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE lot record; old hub_quality_disposition_decisions%ROWTYPE;
BEGIN
 IF NOT hub_quality_disposition_authority(p_site,p_actor,'approve') THEN RAISE EXCEPTION 'disposition authority required' USING ERRCODE='42501'; END IF;
 SELECT * INTO old FROM hub_quality_disposition_decisions WHERE request_id=p_request;
 IF FOUND THEN
  IF old.custody_id=p_site AND old.actor_id=p_actor AND old.command_id=p_command AND old.position_event=p_position AND old.decision=p_decision AND old.quantity=p_quantity THEN RETURN jsonb_build_object('id',p_request,'state',CASE p_decision WHEN 'approve' THEN 'approved' ELSE 'rejected' END,'replayed',true); END IF;
  RAISE EXCEPTION 'decision changed' USING ERRCODE='23514';
 END IF;
 SELECT * INTO lot FROM hub_quality_lot(p_site,p_request);
 IF NOT FOUND OR p_actor=lot.requestor OR NOT hub_quality_independent(lot.plan_id,p_actor) OR p_position<>lot.position_event OR p_quantity<>lot.quantity OR p_decision NOT IN('approve','reject') THEN
  RAISE EXCEPTION 'disposition evidence changed' USING ERRCODE='23514';
 END IF;
 INSERT INTO hub_quality_disposition_decisions(request_id,custody_id,plan_id,actor_id,command_id,position_event,quantity,decision)
 VALUES(p_request,p_site,lot.plan_id,p_actor,p_command,p_position,p_quantity,p_decision);
 RETURN jsonb_build_object('id',p_request,'state',CASE p_decision WHEN 'approve' THEN 'approved' ELSE 'rejected' END,'replayed',false);
END $$;

-- New movement kinds are usable ONLY through validated append-only execution
-- evidence. A direct operation/movement insert cannot fabricate disposition.
CREATE FUNCTION hub_quality_disposition_movement_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE e hub_quality_disposition_executions%ROWTYPE; d hub_quality_disposition_decisions%ROWTYPE; lot record;
BEGIN
 SELECT * INTO e FROM hub_quality_disposition_executions WHERE operation_id=NEW.id AND custody_id=NEW.custody_id AND lpn_id=NEW.lpn_id AND kind=NEW.kind;
 IF NOT FOUND THEN RAISE EXCEPTION 'disposition execution evidence required' USING ERRCODE='23514'; END IF;
 SELECT * INTO STRICT d FROM hub_quality_disposition_decisions WHERE request_id=e.request_id;
 -- Execution is inserted before the movement; validate the original failed
 -- lot, position and exact extant line balances rather than trusting it.
 IF d.decision<>'approve' OR d.actor_id=e.actor_id OR d.quantity<>e.quantity OR d.position_event<>e.position_event
 OR NOT hub_quality_disposition_authority(e.custody_id,e.actor_id,'execute')
 OR NOT hub_quality_independent(e.plan_id,e.actor_id)
 OR EXISTS(SELECT 1 FROM hub_ops_quality_dispositions r WHERE r.id=e.request_id AND r.actor_id=e.actor_id)
 OR NOT EXISTS(SELECT 1 FROM wms_assembly_outputs o JOIN wms_assembly_quality_seals q ON q.plan_id=o.plan_id AND q.custody_id=o.custody_id
  JOIN wms_lpn_positions p ON p.lpn_id=o.lpn_id AND p.custody_id=o.custody_id
  JOIN wms_bins b ON b.id=p.bin_id AND b.custody_id=p.custody_id
  WHERE o.plan_id=e.plan_id AND o.custody_id=e.custody_id AND o.lpn_id=e.lpn_id AND NOT q.passed AND b.bucket='quarantine'
  AND p.position_event=e.position_event AND p.bin_id=NEW.source_bin AND p.bin_id=NEW.destination_bin)
 OR EXISTS(SELECT 1 FROM hub_ops_quality_dispositions r JOIN hub_ops_quality_dispositions h ON h.custody_id=r.custody_id AND h.plan_id=r.plan_id AND h.disposition='hold' AND h.created_at>r.created_at WHERE r.id=e.request_id)
 OR EXISTS(SELECT 1 FROM wms_assembly_quality_releases r WHERE r.plan_id=e.plan_id)
 OR EXISTS(SELECT 1 FROM wms_count_status c WHERE c.custody_id=e.custody_id AND c.lpn_id=e.lpn_id AND c.status IN('counting','variance'))
 OR NOT EXISTS(SELECT 1 FROM wms_operations o WHERE o.id=NEW.id AND o.custody_id=e.custody_id AND o.actor_id=e.actor_id AND o.kind=e.kind AND o.request_id=e.command_id)
 OR NEW.reason<>e.kind OR NEW.line_id IS NOT NULL OR NEW.adjustment_line IS NOT NULL OR NEW.assembly_line_id IS NOT NULL OR NEW.dispatch_line IS NOT NULL OR NEW.task_id IS NOT NULL
 OR e.quantity IS DISTINCT FROM (SELECT sum(l.units)::bigint FROM hub_quality_disposition_lines l WHERE l.request_id=e.request_id)
 OR EXISTS(SELECT 1 FROM wms_line_balances l WHERE l.custody_id=e.custody_id AND l.lpn_id=e.lpn_id AND (l.on_hand<=0 OR l.reserved<>0 OR l.picked<>0 OR NOT EXISTS(SELECT 1 FROM hub_quality_disposition_lines x WHERE x.request_id=e.request_id AND x.line_id=l.line_id AND x.units=l.on_hand)))
 THEN RAISE EXCEPTION 'disposition inventory or authority changed' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hub_quality_disposition_move_guard BEFORE INSERT ON wms_movements FOR EACH ROW
 WHEN(NEW.kind IN('assembly_qa_dispose','assembly_qa_rework')) EXECUTE FUNCTION hub_quality_disposition_movement_guard();

CREATE FUNCTION hub_quality_disposition_execute(p_site uuid,p_actor uuid,p_request uuid,p_command uuid,p_position uuid,p_lines jsonb,p_attested boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE lot record; d hub_quality_disposition_decisions%ROWTYPE; old hub_quality_disposition_executions%ROWTYPE; op uuid:=gen_random_uuid(); normalized jsonb;
BEGIN
 IF NOT hub_quality_disposition_authority(p_site,p_actor,'execute') THEN RAISE EXCEPTION 'disposition authority required' USING ERRCODE='42501'; END IF;
 IF p_attested IS DISTINCT FROM true OR jsonb_typeof(p_lines)<>'array' OR jsonb_array_length(p_lines) NOT BETWEEN 1 AND 100
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_lines) x(v) WHERE jsonb_typeof(v)<>'object' OR NOT(v ? 'lineId' AND v ? 'units') OR (v-'lineId'-'units')<>'{}'::jsonb OR jsonb_typeof(v->'units')<>'string' OR v->>'units' !~ '^[1-9][0-9]{0,18}$')
 THEN RAISE EXCEPTION 'exact physical attestation required' USING ERRCODE='23514'; END IF;
 SELECT jsonb_agg(jsonb_build_object('lineId',(v->>'lineId')::uuid,'units',(v->>'units')::bigint::text) ORDER BY (v->>'lineId')::uuid) INTO normalized FROM jsonb_array_elements(p_lines) x(v);
 SELECT * INTO old FROM hub_quality_disposition_executions WHERE request_id=p_request;
 IF FOUND THEN
  IF old.custody_id=p_site AND old.actor_id=p_actor AND old.command_id=p_command AND old.position_event=p_position
  AND normalized=(SELECT jsonb_agg(jsonb_build_object('lineId',line_id,'units',units::text) ORDER BY line_id) FROM hub_quality_disposition_lines WHERE request_id=p_request)
  THEN RETURN jsonb_build_object('id',p_request,'state',CASE old.kind WHEN 'assembly_qa_dispose' THEN 'disposed' ELSE 'reworked' END,'replayed',true); END IF;
  RAISE EXCEPTION 'disposition already executed' USING ERRCODE='23514';
 END IF;
 SELECT * INTO d FROM hub_quality_disposition_decisions WHERE request_id=p_request AND custody_id=p_site AND decision='approve';
 IF NOT FOUND THEN RAISE EXCEPTION 'independent approval required' USING ERRCODE='23514'; END IF;
 SELECT * INTO lot FROM hub_quality_lot(p_site,p_request);
 IF NOT FOUND OR p_actor IN(lot.requestor,d.actor_id) OR NOT hub_quality_independent(lot.plan_id,p_actor) OR p_position<>lot.position_event OR d.position_event<>p_position OR d.quantity<>lot.quantity
 OR normalized IS DISTINCT FROM (SELECT jsonb_agg(jsonb_build_object('lineId',line_id,'units',on_hand::text) ORDER BY line_id) FROM wms_line_balances WHERE custody_id=p_site AND lpn_id=lot.lpn_id)
 THEN RAISE EXCEPTION 'physical lot or authority changed' USING ERRCODE='23514'; END IF;
 INSERT INTO hub_quality_disposition_executions(request_id,custody_id,plan_id,lpn_id,actor_id,command_id,kind,position_event,operation_id,quantity)
 VALUES(p_request,p_site,lot.plan_id,lot.lpn_id,p_actor,p_command,lot.kind,p_position,op,lot.quantity);
 INSERT INTO hub_quality_disposition_lines(request_id,custody_id,lpn_id,operation_id,line_id,units)
 SELECT p_request,p_site,lot.lpn_id,op,(v->>'lineId')::uuid,(v->>'units')::bigint FROM jsonb_array_elements(normalized) x(v);
 INSERT INTO wms_operations(id,custody_id,actor_id,request_id,fingerprint,kind)
 VALUES(op,p_site,p_actor,p_command,sha256(convert_to(normalized::text,'UTF8')),lot.kind);
 INSERT INTO wms_movements(id,custody_id,lpn_id,kind,source_bin,destination_bin,reason)
 VALUES(op,p_site,lot.lpn_id,lot.kind,lot.bin_id,lot.bin_id,lot.kind);
 RETURN jsonb_build_object('id',p_request,'state',CASE lot.kind WHEN 'assembly_qa_dispose' THEN 'disposed' ELSE 'reworked' END,'replayed',false);
END $$;

CREATE FUNCTION hub_quality_disposition_operation_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM hub_quality_disposition_executions e WHERE e.operation_id=NEW.id AND e.custody_id=NEW.custody_id AND e.kind=NEW.kind AND e.actor_id=NEW.actor_id AND e.command_id=NEW.request_id)
 THEN RAISE EXCEPTION 'disposition operation evidence required' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hub_quality_disposition_operation_guard BEFORE INSERT ON wms_operations FOR EACH ROW
 WHEN(NEW.kind IN('assembly_qa_dispose','assembly_qa_rework')) EXECUTE FUNCTION hub_quality_disposition_operation_guard();

-- A fresh independently witnessed checklist records rework evidence. It does
-- not mutate the original failed seal, create a releasable lot, or authorize
-- catalogue publication. A later independent disposal is possible, but no
-- rework keeps stock saleable through ordinary release.
CREATE FUNCTION hub_quality_disposition_recheck(p_site uuid,p_actor uuid,p_request uuid,p_command uuid,p_position uuid,p_checks jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE e hub_quality_disposition_executions%ROWTYPE; d hub_quality_disposition_decisions%ROWTYPE;
 old hub_quality_disposition_rechecks%ROWTYPE; draft uuid; normalized jsonb; pass boolean;
BEGIN
 IF NOT hub_quality_disposition_authority(p_site,p_actor,'recheck') THEN RAISE EXCEPTION 'recheck authority required' USING ERRCODE='42501'; END IF;
 IF jsonb_typeof(p_checks)<>'array' OR jsonb_array_length(p_checks) NOT BETWEEN 1 AND 50
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_checks) x(v) WHERE jsonb_typeof(v)<>'object' OR NOT(v ? 'checkCode' AND v ? 'passed') OR (v-'checkCode'-'passed')<>'{}'::jsonb OR jsonb_typeof(v->'checkCode')<>'string' OR jsonb_typeof(v->'passed')<>'boolean')
 THEN RAISE EXCEPTION 'complete checklist required' USING ERRCODE='23514'; END IF;
 SELECT jsonb_agg(jsonb_build_object('checkCode',v->>'checkCode','passed',(v->>'passed')::boolean) ORDER BY v->>'checkCode'),bool_and((v->>'passed')::boolean) INTO normalized,pass FROM jsonb_array_elements(p_checks) x(v);
 SELECT * INTO old FROM hub_quality_disposition_rechecks WHERE request_id=p_request;
 IF FOUND THEN
  IF old.custody_id=p_site AND old.actor_id=p_actor AND old.command_id=p_command AND old.position_event=p_position
    AND normalized=(SELECT jsonb_agg(jsonb_build_object('checkCode',check_code,'passed',passed) ORDER BY check_code) FROM hub_quality_disposition_recheck_lines WHERE request_id=p_request)
  THEN RETURN jsonb_build_object('id',p_request,'state',CASE old.passed WHEN true THEN 'rechecked_passed_quarantined' ELSE 'rechecked_failed' END,'replayed',true); END IF;
  RAISE EXCEPTION 'recheck already recorded' USING ERRCODE='23514';
 END IF;
 SELECT * INTO e FROM hub_quality_disposition_executions WHERE request_id=p_request AND custody_id=p_site AND kind='assembly_qa_rework';
 IF NOT FOUND THEN RAISE EXCEPTION 'rework evidence required' USING ERRCODE='23514'; END IF;
 SELECT * INTO STRICT d FROM hub_quality_disposition_decisions WHERE request_id=p_request;
 SELECT bom_draft_id INTO STRICT draft FROM wms_assembly_plans WHERE id=e.plan_id AND custody_id=p_site;
 IF p_actor IN(e.actor_id,d.actor_id) OR NOT hub_quality_independent(e.plan_id,p_actor)
 OR EXISTS(SELECT 1 FROM hub_ops_quality_dispositions r WHERE r.id=p_request AND r.actor_id=p_actor)
 OR p_position<>e.operation_id
 OR NOT EXISTS(SELECT 1 FROM wms_lpn_positions p JOIN wms_bins b ON b.id=p.bin_id AND b.custody_id=p.custody_id WHERE p.custody_id=p_site AND p.lpn_id=e.lpn_id AND p.position_event=p_position AND b.bucket='quarantine')
 OR e.quantity IS DISTINCT FROM (SELECT sum(on_hand)::bigint FROM wms_line_balances WHERE custody_id=p_site AND lpn_id=e.lpn_id)
 OR EXISTS(SELECT 1 FROM wms_line_balances l WHERE l.custody_id=p_site AND l.lpn_id=e.lpn_id AND (l.on_hand<=0 OR l.reserved<>0 OR l.picked<>0))
 OR (SELECT jsonb_agg(v->>'checkCode' ORDER BY v->>'checkCode') FROM jsonb_array_elements(normalized)x(v)) IS DISTINCT FROM (SELECT jsonb_agg(check_code ORDER BY check_code) FROM wms_assembly_bom_checks WHERE draft_id=draft)
 THEN RAISE EXCEPTION 'recheck scope, evidence or checklist changed' USING ERRCODE='23514'; END IF;
 INSERT INTO hub_quality_disposition_rechecks(request_id,custody_id,plan_id,actor_id,command_id,position_event,passed) VALUES(p_request,p_site,e.plan_id,p_actor,p_command,p_position,pass);
 INSERT INTO hub_quality_disposition_recheck_lines(request_id,bom_draft_id,check_code,passed)
 SELECT p_request,draft,v->>'checkCode',(v->>'passed')::boolean FROM jsonb_array_elements(normalized)x(v);
 RETURN jsonb_build_object('id',p_request,'state',CASE pass WHEN true THEN 'rechecked_passed_quarantined' ELSE 'rechecked_failed' END,'replayed',false);
END $$;

CREATE FUNCTION hub_quality_disposition_list(p_site uuid,p_actor uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE may_approve boolean; may_execute boolean; may_recheck boolean; output jsonb;
BEGIN
 IF NOT hub_ops_lock_site(p_site,p_actor,'operator') THEN RAISE EXCEPTION 'disposition scope required' USING ERRCODE='42501'; END IF;
 may_approve:=hub_quality_disposition_authority(p_site,p_actor,'approve');
 may_execute:=hub_quality_disposition_authority(p_site,p_actor,'execute');
 may_recheck:=hub_quality_disposition_authority(p_site,p_actor,'recheck');
 SELECT coalesce(jsonb_agg(x.obj ORDER BY x.created_at DESC),'[]'::jsonb) INTO output FROM (
 SELECT r.created_at,jsonb_build_object('id',r.id,'planId',r.plan_id,'lpnId',o.lpn_id,'positionEvent',pos.position_event,
 'kind',CASE r.disposition WHEN 'disposal_requested' THEN 'dispose' ELSE 'rework' END,
 'state',CASE WHEN rc.request_id IS NOT NULL THEN CASE rc.passed WHEN true THEN 'rechecked_passed_quarantined' ELSE 'rechecked_failed' END
 WHEN e.request_id IS NOT NULL THEN CASE e.kind WHEN 'assembly_qa_dispose' THEN 'disposed' ELSE 'reworked' END
 WHEN d.decision='reject' THEN 'rejected' WHEN d.decision='approve' AND lot.position_event=d.position_event THEN 'approved'
 WHEN lot.position_event IS NULL OR d.decision='approve' THEN 'changed' ELSE 'pending' END,
 'quantity',coalesce(e.quantity,d.quantity,lot.quantity,p.output_units)::text,
 'lines',coalesce(CASE WHEN e.request_id IS NOT NULL THEN (SELECT jsonb_agg(jsonb_build_object('lineId',ex.line_id,'lot',l.lot,'units',ex.units::text) ORDER BY ex.line_id) FROM hub_quality_disposition_lines ex JOIN wms_receipt_lines l ON l.id=ex.line_id AND l.custody_id=ex.custody_id WHERE ex.request_id=r.id)
 ELSE (SELECT jsonb_agg(jsonb_build_object('lineId',l.line_id,'lot',l.lot,'units',l.on_hand::text) ORDER BY l.line_id) FROM wms_line_balances l WHERE l.custody_id=r.custody_id AND l.lpn_id=o.lpn_id AND l.on_hand>0) END,'[]'::jsonb),
 'checks',(SELECT coalesce(jsonb_agg(check_code ORDER BY check_code),'[]'::jsonb) FROM wms_assembly_bom_checks WHERE draft_id=p.bom_draft_id),
 'canApprove',may_approve AND p_actor<>r.actor_id AND hub_quality_independent(p.id,p_actor) AND d.request_id IS NULL AND lot.position_event IS NOT NULL,
 'canReject',may_approve AND p_actor<>r.actor_id AND hub_quality_independent(p.id,p_actor) AND d.request_id IS NULL AND lot.position_event IS NOT NULL,
 'canExecute',coalesce(may_execute AND p_actor<>r.actor_id AND p_actor<>d.actor_id AND hub_quality_independent(p.id,p_actor) AND d.decision='approve' AND d.position_event=lot.position_event AND e.request_id IS NULL,false),
 'canRecheck',coalesce(may_recheck AND p_actor<>r.actor_id AND p_actor<>d.actor_id AND p_actor<>e.actor_id AND hub_quality_independent(p.id,p_actor) AND e.kind='assembly_qa_rework' AND pos.position_event=e.operation_id AND rc.request_id IS NULL,false)) obj
 FROM hub_ops_quality_dispositions r JOIN wms_assembly_plans p ON p.id=r.plan_id AND p.custody_id=r.custody_id
 JOIN wms_assembly_outputs o ON o.plan_id=p.id AND o.custody_id=p.custody_id
 JOIN wms_lpn_positions pos ON pos.lpn_id=o.lpn_id AND pos.custody_id=o.custody_id
 LEFT JOIN LATERAL hub_quality_lot(p_site,r.id) lot ON true
 LEFT JOIN hub_quality_disposition_decisions d ON d.request_id=r.id
 LEFT JOIN hub_quality_disposition_executions e ON e.request_id=r.id
 LEFT JOIN hub_quality_disposition_rechecks rc ON rc.request_id=r.id
 WHERE r.custody_id=p_site AND r.disposition IN('disposal_requested','rework_requested') ORDER BY r.created_at DESC LIMIT 100
 ) x;
 RETURN jsonb_build_object('requests',output);
END $$;
DO $$ DECLARE f regprocedure; BEGIN
 FOREACH f IN ARRAY ARRAY['hub_quality_disposition_authority(uuid,uuid,text)','hub_quality_independent(uuid,uuid)','hub_quality_lot(uuid,uuid)',
 'hub_quality_disposition_decide(uuid,uuid,uuid,uuid,uuid,text,bigint)','hub_quality_disposition_execute(uuid,uuid,uuid,uuid,uuid,jsonb,boolean)',
 'hub_quality_disposition_recheck(uuid,uuid,uuid,uuid,uuid,jsonb)','hub_quality_disposition_list(uuid,uuid)',
 'hub_quality_disposition_movement_guard()','hub_quality_disposition_operation_guard()']::regprocedure[]
 LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',f); END LOOP;
END $$;
-- Preserve existing deployed role ACL, including upgrade of existing
-- separately provisioned role. Fresh provisioning script grants same four
-- callable routines. No role is created, activated or given table access.
DO $$ BEGIN
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='oxsteed_hub_operator') THEN
 GRANT EXECUTE ON FUNCTION hub_quality_disposition_decide(uuid,uuid,uuid,uuid,uuid,text,bigint),hub_quality_disposition_execute(uuid,uuid,uuid,uuid,uuid,jsonb,boolean),hub_quality_disposition_recheck(uuid,uuid,uuid,uuid,uuid,jsonb),hub_quality_disposition_list(uuid,uuid) TO oxsteed_hub_operator;
 END IF;
END $$;
-- Existing request endpoint remains available but cannot create new action
-- requests for a released/disposed/non-quarantined lot. No legal hold
-- clearance is inferred from a descriptive keep-in-quarantine request.
CREATE FUNCTION hub_quality_disposition_request_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT hub_ops_lock_site(NEW.custody_id,NEW.actor_id,'operator')
 OR NOT wms_lock_assembly_bom(NEW.custody_id,NEW.actor_id,'HT','operator','quality')
 OR NOT EXISTS(SELECT 1 FROM wms_assembly_outputs o JOIN wms_assembly_quality_seals q ON q.plan_id=o.plan_id AND q.custody_id=o.custody_id
  JOIN wms_lpn_positions pos ON pos.lpn_id=o.lpn_id AND pos.custody_id=o.custody_id
  JOIN wms_bins b ON b.id=pos.bin_id AND b.custody_id=pos.custody_id
  WHERE o.plan_id=NEW.plan_id AND o.custody_id=NEW.custody_id AND NOT q.passed AND b.bucket='quarantine'
  AND EXISTS(SELECT 1 FROM wms_line_balances l WHERE l.custody_id=o.custody_id AND l.lpn_id=o.lpn_id AND l.on_hand>0))
 OR EXISTS(SELECT 1 FROM wms_assembly_quality_releases r WHERE r.custody_id=NEW.custody_id AND r.plan_id=NEW.plan_id)
 OR EXISTS(SELECT 1 FROM hub_quality_disposition_executions e WHERE e.custody_id=NEW.custody_id AND e.plan_id=NEW.plan_id
  AND (e.kind='assembly_qa_dispose' OR NEW.disposition='rework_requested' AND e.kind='assembly_qa_rework'))
 THEN RAISE EXCEPTION 'quality disposition request unavailable' USING ERRCODE='23514'; END IF;
 NEW.created_at:=clock_timestamp();
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION hub_quality_disposition_request_guard() FROM PUBLIC;
CREATE TRIGGER hub_quality_disposition_request_guard BEFORE INSERT ON hub_ops_quality_dispositions
 FOR EACH ROW EXECUTE FUNCTION hub_quality_disposition_request_guard();
