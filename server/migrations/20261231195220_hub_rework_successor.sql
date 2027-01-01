-- One-to-one requalification of previously independently reworked, checked
-- and quarantined manufactured stock. No change to ordinary BOM eligibility,
-- old failed seal, external settlement, or production activation.
ALTER TABLE wms_assembly_grants ADD COLUMN can_plan_rework_successor boolean NOT NULL DEFAULT false,
 ADD COLUMN can_execute_rework_successor boolean NOT NULL DEFAULT false,
 ADD CHECK(actor_mode='merchant' OR NOT can_plan_rework_successor),
 ADD CHECK(actor_mode='operator' OR NOT can_execute_rework_successor);
CREATE TABLE hub_quality_rework_plans (
 successor_plan_id uuid PRIMARY KEY,custody_id uuid NOT NULL,source_plan_id uuid NOT NULL,
 source_request_id uuid NOT NULL,source_lpn_id uuid NOT NULL,source_line_id uuid NOT NULL,
 source_position_event uuid NOT NULL REFERENCES wms_movements(id),quantity bigint NOT NULL CHECK(quantity>0),
 actor_id uuid NOT NULL REFERENCES users(id),command_id uuid NOT NULL UNIQUE,
 workstation_reservation_id uuid NOT NULL,job_id uuid REFERENCES jobs(id) ON DELETE RESTRICT,helper_id uuid REFERENCES users(id) ON DELETE RESTRICT,
 planned_at timestamptz NOT NULL DEFAULT clock_timestamp(),CHECK((job_id IS NULL)=(helper_id IS NULL)),
 FOREIGN KEY(successor_plan_id,custody_id) REFERENCES wms_assembly_plans(id,custody_id) DEFERRABLE INITIALLY DEFERRED,
 FOREIGN KEY(source_plan_id,custody_id) REFERENCES wms_assembly_plans(id,custody_id),
 FOREIGN KEY(source_request_id,custody_id,source_plan_id) REFERENCES hub_quality_disposition_executions(request_id,custody_id,plan_id),
 FOREIGN KEY(source_line_id,source_lpn_id,custody_id) REFERENCES wms_receipt_lines(id,lpn_id,custody_id),
 FOREIGN KEY(workstation_reservation_id,custody_id) REFERENCES wms_capacity_reservations(id,custody_id),
 UNIQUE(successor_plan_id,custody_id),UNIQUE(successor_plan_id,custody_id,source_plan_id),CHECK(successor_plan_id<>source_plan_id)
);
CREATE TABLE hub_quality_rework_executions (
 successor_plan_id uuid PRIMARY KEY,custody_id uuid NOT NULL,source_plan_id uuid NOT NULL UNIQUE,actor_id uuid NOT NULL REFERENCES users(id),command_id uuid NOT NULL UNIQUE,
 source_operation_id uuid NOT NULL UNIQUE REFERENCES wms_movements(id) DEFERRABLE INITIALLY DEFERRED,
 output_operation_id uuid NOT NULL UNIQUE REFERENCES wms_movements(id) DEFERRABLE INITIALLY DEFERRED,
 output_lpn_id uuid NOT NULL UNIQUE,quarantine_bin_id uuid NOT NULL,quantity bigint NOT NULL CHECK(quantity>0),
 executed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(successor_plan_id,custody_id,source_plan_id) REFERENCES hub_quality_rework_plans(successor_plan_id,custody_id,source_plan_id),
 FOREIGN KEY(output_lpn_id,custody_id) REFERENCES wms_lpns(id,custody_id) DEFERRABLE INITIALLY DEFERRED,
 FOREIGN KEY(quarantine_bin_id,custody_id) REFERENCES wms_bins(id,custody_id),
 CHECK(source_operation_id<>output_operation_id)
);
CREATE TABLE hub_quality_rework_plan_cancellations (
 successor_plan_id uuid PRIMARY KEY,custody_id uuid NOT NULL,actor_id uuid NOT NULL REFERENCES users(id),
 command_id uuid NOT NULL UNIQUE,cancelled_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(successor_plan_id,custody_id) REFERENCES hub_quality_rework_plans(successor_plan_id,custody_id)
);
CREATE TRIGGER hub_rework_cancel_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON hub_quality_rework_plan_cancellations FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();
CREATE TRIGGER hub_rework_plan_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON hub_quality_rework_plans FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();
CREATE TRIGGER hub_rework_execution_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON hub_quality_rework_executions FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();

CREATE FUNCTION hub_rework_authority(p_site uuid,p_actor uuid,p_mode text,p_action text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT hub_ops_lock_site(p_site,p_actor,p_mode) THEN RETURN false; END IF;
 PERFORM 1 FROM wms_assembly_grants g WHERE g.custody_id=p_site AND g.user_id=p_actor AND g.actor_mode=p_mode
 AND CASE p_action WHEN 'plan' THEN g.can_plan_rework_successor AND g.can_plan_batch
 WHEN 'execute' THEN g.can_execute_rework_successor AND g.can_issue_batch AND g.can_record_output
 ELSE false END FOR SHARE;
 RETURN FOUND;
END $$;
-- Whole lot only. No serial migration, shelf-life extension, additional
-- material, mixed output or quantity/yield changes. Original checklist
-- remains sealed failed; preceding physical rework and fresh pass required.
CREATE FUNCTION hub_rework_source(p_site uuid,p_request uuid)
RETURNS TABLE(source_plan_id uuid,source_lpn_id uuid,source_line_id uuid,source_position_event uuid,
 quantity bigint,source_lot text,source_sku_id uuid,source_uom text,source_expiry date,bom_draft_id uuid,batch_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT p.id,o.lpn_id,l.line_id,pos.position_event,l.on_hand,l.lot::text,l.sku_id,line.uom::text,l.expires_on,p.bom_draft_id,p.batch_count
 FROM hub_quality_disposition_executions e
 JOIN hub_quality_disposition_decisions d ON d.request_id=e.request_id AND d.decision='approve'
 JOIN hub_quality_disposition_rechecks rc ON rc.request_id=e.request_id AND rc.passed AND rc.position_event=e.operation_id
 JOIN hub_ops_quality_dispositions req ON req.id=e.request_id AND req.custody_id=e.custody_id AND req.plan_id=e.plan_id
 JOIN wms_assembly_plans p ON p.id=e.plan_id AND p.custody_id=e.custody_id
 JOIN wms_assembly_outputs o ON o.plan_id=p.id AND o.custody_id=p.custody_id AND o.lpn_id=e.lpn_id
 JOIN wms_assembly_quality_seals seal ON seal.plan_id=p.id AND seal.custody_id=p.custody_id AND NOT seal.passed
 JOIN wms_lpn_positions pos ON pos.lpn_id=o.lpn_id AND pos.custody_id=o.custody_id AND pos.position_event=e.operation_id
 JOIN wms_bins b ON b.id=pos.bin_id AND b.custody_id=pos.custody_id AND b.bucket='quarantine'
 JOIN wms_line_balances l ON l.lpn_id=o.lpn_id AND l.custody_id=o.custody_id
 JOIN wms_receipt_lines line ON line.id=l.line_id AND line.custody_id=l.custody_id AND line.lpn_id=l.lpn_id
 JOIN wms_custody_items sku ON sku.id=l.sku_id AND sku.custody_id=l.custody_id
 JOIN wms_lpns container ON container.id=o.lpn_id AND container.custody_id=o.custody_id
 JOIN wms_policies pol ON pol.custody_id=container.custody_id AND pol.version=container.policy_version
 WHERE e.request_id=p_request AND e.custody_id=p_site AND e.kind='assembly_qa_rework'
 AND l.on_hand=e.quantity AND e.quantity=p.output_units AND l.on_hand=line.book_delta
 AND l.reserved=0 AND l.picked=0 AND l.lot IS NOT NULL AND l.serial IS NULL AND sku.track_lot AND NOT sku.track_serial
 AND line.uom=sku.base_uom AND NOT pol.cold_chain AND pol.min_c IS NULL
 AND (l.expires_on IS NULL OR l.expires_on>(clock_timestamp() AT TIME ZONE 'UTC')::date)
 AND (SELECT count(*) FROM wms_receipt_lines x WHERE x.lpn_id=o.lpn_id AND x.custody_id=o.custody_id)=1
 AND NOT EXISTS(SELECT 1 FROM wms_assembly_quality_releases x WHERE x.plan_id=p.id)
 AND NOT EXISTS(SELECT 1 FROM hub_quality_disposition_executions x WHERE x.plan_id=p.id AND x.kind='assembly_qa_dispose')
 AND NOT EXISTS(SELECT 1 FROM hub_ops_quality_dispositions h WHERE h.plan_id=p.id AND h.custody_id=p.custody_id AND h.disposition='hold' AND h.created_at>req.created_at)
 AND NOT EXISTS(SELECT 1 FROM wms_count_status c WHERE c.custody_id=p.custody_id AND c.lpn_id=o.lpn_id AND c.status IN('counting','variance'))
 AND EXISTS(SELECT 1 FROM hub_quality_disposition_lines x WHERE x.request_id=p_request AND x.line_id=l.line_id AND x.units=l.on_hand);
$$;

CREATE FUNCTION hub_rework_plan(p_site uuid,p_actor uuid,p_request uuid,p_command uuid,p_workstation uuid,p_job uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE src record; prior hub_quality_rework_plans%ROWTYPE; new_id uuid:=gen_random_uuid(); worker uuid;
BEGIN
 IF NOT hub_rework_authority(p_site,p_actor,'merchant','plan') THEN RAISE EXCEPTION 'rework plan authority required' USING ERRCODE='42501'; END IF;
 SELECT * INTO prior FROM hub_quality_rework_plans WHERE command_id=p_command;
 IF FOUND THEN
  IF prior.custody_id=p_site AND prior.actor_id=p_actor AND prior.source_request_id=p_request AND prior.workstation_reservation_id=p_workstation AND prior.job_id IS NOT DISTINCT FROM p_job
   THEN RETURN jsonb_build_object('id',prior.successor_plan_id,'state','planned','replayed',true); END IF;
  RAISE EXCEPTION 'source already planned' USING ERRCODE='23514';
 END IF;
 SELECT * INTO src FROM hub_rework_source(p_site,p_request);
 IF NOT FOUND OR EXISTS(SELECT 1 FROM hub_quality_rework_plans h WHERE h.source_plan_id=src.source_plan_id AND NOT EXISTS(SELECT 1 FROM hub_quality_rework_plan_cancellations c WHERE c.successor_plan_id=h.successor_plan_id))
 OR NOT EXISTS(SELECT 1 FROM wms_assembly_plans p WHERE p.id=src.source_plan_id AND p.actor_id=p_actor AND p.custody_id=p_site) THEN RAISE EXCEPTION 'source not eligible' USING ERRCODE='23514'; END IF;
 IF NOT EXISTS(SELECT 1 FROM wms_capacity_reservations r WHERE r.id=p_workstation AND r.custody_id=p_site AND r.actor_id=p_actor AND r.resource_kind='workstation'
 AND r.status='occupied' AND r.starts_at<=clock_timestamp() AND clock_timestamp()<r.ends_at) THEN RAISE EXCEPTION 'active occupied workstation required' USING ERRCODE='23514'; END IF;
 -- Pin an independently hired, in-progress merchant job, if provided.
 -- Final conversion rechecks the exact worker and claims job_id in the
 -- canonical UNIQUE batch-job ledger; no second labor cost can be attributed.
 IF p_job IS NOT NULL THEN
  worker:=hub_ops_job_assignment(p_site,p_job,p_actor,p_actor,'merchant');
  IF worker IS NULL OR EXISTS(SELECT 1 FROM hub_ops_batch_jobs b WHERE b.job_id=p_job)
   OR EXISTS(SELECT 1 FROM hub_quality_rework_plans h WHERE h.job_id=p_job AND NOT EXISTS(SELECT 1 FROM hub_quality_rework_plan_cancellations c WHERE c.successor_plan_id=h.successor_plan_id))
  THEN RAISE EXCEPTION 'rework job assignment unavailable' USING ERRCODE='23514'; END IF;
 END IF;
 INSERT INTO hub_quality_rework_plans(successor_plan_id,custody_id,source_plan_id,source_request_id,source_lpn_id,source_line_id,source_position_event,quantity,actor_id,command_id,workstation_reservation_id,job_id,helper_id)
 VALUES(new_id,p_site,src.source_plan_id,p_request,src.source_lpn_id,src.source_line_id,src.source_position_event,src.quantity,p_actor,p_command,p_workstation,p_job,worker);
 INSERT INTO wms_assembly_plans(id,custody_id,bom_draft_id,workstation_reservation_id,batch_count,output_units,actor_id,country,request_digest,fingerprint)
 VALUES(new_id,p_site,src.bom_draft_id,p_workstation,src.batch_count,src.quantity,p_actor,'HT',sha256(convert_to('rework|'||p_command::text,'UTF8')),sha256(convert_to(p_request::text||'|'||p_workstation::text||'|'||coalesce(p_job::text,''),'UTF8')));
 INSERT INTO wms_assembly_plan_inputs(plan_id,custody_id,line_id,lpn_id,sku_id,position_event,units)
 VALUES(new_id,p_site,src.source_line_id,src.source_lpn_id,src.source_sku_id,src.source_position_event,src.quantity);
 INSERT INTO wms_assembly_plan_seals(plan_id,custody_id) VALUES(new_id,p_site);
 RETURN jsonb_build_object('id',new_id,'state','planned','replayed',false);
END $$;

-- Ordinary guards are preserved verbatim except the explicit linked successor branches.
CREATE OR REPLACE FUNCTION wms_check_assembly_plan_header() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE recipe wms_assembly_bom_drafts%ROWTYPE;
BEGIN
  IF NOT wms_lock_assembly_bom(NEW.custody_id,NEW.actor_id,NEW.country,'merchant','plan')
  THEN RAISE EXCEPTION 'assembly planning authority' USING ERRCODE='23514'; END IF;
  IF EXISTS(SELECT 1 FROM hub_quality_rework_plans h WHERE h.successor_plan_id=NEW.id) AND NOT EXISTS(
    SELECT 1 FROM hub_quality_rework_plans h JOIN LATERAL hub_rework_source(NEW.custody_id,h.source_request_id) s ON true
    WHERE h.successor_plan_id=NEW.id AND h.custody_id=NEW.custody_id AND h.actor_id=NEW.actor_id AND h.workstation_reservation_id=NEW.workstation_reservation_id
      AND h.source_plan_id=s.source_plan_id AND s.bom_draft_id=NEW.bom_draft_id AND s.batch_count=NEW.batch_count AND s.quantity=NEW.output_units AND h.quantity=s.quantity
      AND hub_rework_authority(NEW.custody_id,NEW.actor_id,'merchant','plan'))
  THEN RAISE EXCEPTION 'rework plan provenance required' USING ERRCODE='23514'; END IF;
  SELECT d.* INTO STRICT recipe FROM wms_assembly_bom_drafts d
    JOIN wms_assembly_bom_approvals a ON a.draft_id=d.id
    WHERE d.id=NEW.bom_draft_id AND d.custody_id=NEW.custody_id
      AND NOT EXISTS (SELECT 1 FROM wms_assembly_bom_approvals later
        JOIN wms_assembly_bom_drafts other ON other.id=later.draft_id
        WHERE other.custody_id=d.custody_id AND other.output_sku_id=d.output_sku_id AND later.version>a.version);
  IF NEW.batch_count::numeric*recipe.output_units_per_batch<>NEW.output_units
    OR NOT wms_lock_assembly_sku(NEW.custody_id,recipe.output_sku_id)
  THEN RAISE EXCEPTION 'invalid BOM output' USING ERRCODE='23514'; END IF;
  PERFORM 1 FROM wms_capacity_reservations r JOIN wms_capacity_entitlements e
    ON e.resource_id=r.resource_id AND e.custody_id=r.custody_id
    JOIN wms_capacity_resources cr ON cr.id=r.resource_id AND cr.tenant_id=r.tenant_id AND cr.warehouse_id=r.warehouse_id
    WHERE r.id=NEW.workstation_reservation_id AND r.custody_id=NEW.custody_id
      AND r.actor_id=NEW.actor_id AND r.resource_kind='workstation' AND cr.active AND e.active AND e.can_reserve
      AND r.status IN ('confirmed','occupied') AND r.ends_at>clock_timestamp()
    FOR SHARE OF r,e,cr;
  IF NOT FOUND THEN RAISE EXCEPTION 'workstation commitment unavailable' USING ERRCODE='23514'; END IF;
  NEW.planned_at:=clock_timestamp();
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION wms_check_assembly_plan_input() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE plan wms_assembly_plans%ROWTYPE;
BEGIN
  SELECT * INTO STRICT plan FROM wms_assembly_plans WHERE id=NEW.plan_id AND custody_id=NEW.custody_id;
  IF NOT wms_lock_assembly_bom(plan.custody_id,plan.actor_id,plan.country,'merchant','plan')
  THEN RAISE EXCEPTION 'assembly planning authority' USING ERRCODE='23514'; END IF;
  IF EXISTS(SELECT 1 FROM hub_quality_rework_plans h WHERE h.successor_plan_id=plan.id) THEN
    IF EXISTS(SELECT 1 FROM wms_assembly_plan_seals WHERE plan_id=plan.id)
      OR NOT EXISTS(SELECT 1 FROM hub_quality_rework_plans h JOIN LATERAL hub_rework_source(plan.custody_id,h.source_request_id) s ON true
        WHERE h.successor_plan_id=plan.id AND h.custody_id=NEW.custody_id AND s.source_line_id=NEW.line_id AND h.source_line_id=NEW.line_id
        AND s.source_lpn_id=NEW.lpn_id AND h.source_lpn_id=NEW.lpn_id AND s.source_sku_id=NEW.sku_id AND s.source_position_event=NEW.position_event
        AND h.source_position_event=NEW.position_event AND s.quantity=NEW.units AND h.quantity=NEW.units AND wms_lock_assembly_sku(NEW.custody_id,NEW.sku_id))
    THEN RAISE EXCEPTION 'rework input lineage mismatch' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END IF;
  IF EXISTS(SELECT 1 FROM wms_assembly_plan_seals WHERE plan_id=plan.id)
    OR NOT EXISTS(SELECT 1 FROM wms_assembly_bom_components WHERE draft_id=plan.bom_draft_id AND component_sku_id=NEW.sku_id)
  THEN RAISE EXCEPTION 'invalid or sealed assembly inputs' USING ERRCODE='23514'; END IF;
  IF NOT wms_lock_assembly_sku(NEW.custody_id,NEW.sku_id) OR NOT EXISTS(
    SELECT 1 FROM wms_out_stock WHERE custody_id=NEW.custody_id AND lpn_id=NEW.lpn_id
      AND line_id=NEW.line_id AND sku_id=NEW.sku_id AND position_event=NEW.position_event
      AND available>=NEW.units AND (serial IS NULL OR NEW.units=1))
  THEN RAISE EXCEPTION 'assembly component unavailable' USING ERRCODE='23514',CONSTRAINT='wms_available'; END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION wms_check_assembly_plan_seal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE plan wms_assembly_plans%ROWTYPE;
BEGIN
  SELECT * INTO STRICT plan FROM wms_assembly_plans WHERE id=NEW.plan_id AND custody_id=NEW.custody_id;
  IF NOT wms_lock_assembly_bom(plan.custody_id,plan.actor_id,plan.country,'merchant','plan')
  THEN RAISE EXCEPTION 'assembly planning authority' USING ERRCODE='23514'; END IF;
  IF EXISTS(SELECT 1 FROM hub_quality_rework_plans h WHERE h.successor_plan_id=plan.id) THEN
    IF (SELECT count(*) FROM wms_assembly_plan_inputs WHERE plan_id=plan.id)<>1 OR NOT EXISTS(
      SELECT 1 FROM hub_quality_rework_plans h JOIN LATERAL hub_rework_source(plan.custody_id,h.source_request_id) s ON true
      JOIN wms_assembly_plan_inputs i ON i.plan_id=h.successor_plan_id AND i.custody_id=h.custody_id
      WHERE h.successor_plan_id=plan.id AND i.line_id=s.source_line_id AND i.units=s.quantity AND i.position_event=s.source_position_event)
    THEN RAISE EXCEPTION 'rework source conservation required' USING ERRCODE='23514'; END IF;
    NEW.sealed_at:=clock_timestamp();RETURN NEW;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM wms_assembly_plan_inputs WHERE plan_id=plan.id)
    OR EXISTS(SELECT 1 FROM wms_assembly_bom_components c WHERE c.draft_id=plan.bom_draft_id
      AND c.units_per_batch::numeric*plan.batch_count IS DISTINCT FROM
        (SELECT sum(i.units) FROM wms_assembly_plan_inputs i WHERE i.plan_id=plan.id AND i.sku_id=c.component_sku_id))
    OR EXISTS(SELECT 1 FROM wms_assembly_plan_inputs i WHERE i.plan_id=plan.id
      AND NOT EXISTS(SELECT 1 FROM wms_assembly_bom_components c WHERE c.draft_id=plan.bom_draft_id AND c.component_sku_id=i.sku_id))
  THEN RAISE EXCEPTION 'assembly BOM quantities must match exactly' USING ERRCODE='23514'; END IF;
  NEW.sealed_at:=clock_timestamp();
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION wms_check_assembly_issue_header() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE plan wms_assembly_plans%ROWTYPE;
BEGIN
  SELECT * INTO STRICT plan FROM wms_assembly_plans WHERE id=NEW.plan_id AND custody_id=NEW.custody_id;
  IF NOT wms_lock_assembly_bom(plan.custody_id,NEW.actor_id,plan.country,'operator','issue')
    OR NOT wms_lock_assembly_bom(plan.custody_id,plan.actor_id,plan.country,'merchant','plan')
  THEN RAISE EXCEPTION 'assembly issue authority' USING ERRCODE='23514'; END IF;
  PERFORM 1 FROM wms_capacity_reservations r JOIN wms_capacity_entitlements e ON e.resource_id=r.resource_id AND e.custody_id=r.custody_id
    JOIN wms_capacity_resources cr ON cr.id=r.resource_id AND cr.tenant_id=r.tenant_id AND cr.warehouse_id=r.warehouse_id
    WHERE r.id=plan.workstation_reservation_id AND r.custody_id=plan.custody_id
      AND r.actor_id=plan.actor_id AND r.resource_kind='workstation' AND r.status='occupied'
      AND r.starts_at<=clock_timestamp() AND clock_timestamp()<r.ends_at AND e.active AND e.can_reserve AND cr.active
    FOR SHARE OF r,e,cr;
  IF NOT FOUND THEN RAISE EXCEPTION 'active occupied workstation required' USING ERRCODE='23514'; END IF;
  -- A new recipe version or inactive output requires a fresh proposal.
  IF NOT EXISTS(SELECT 1 FROM wms_assembly_bom_drafts d JOIN wms_assembly_bom_approvals a ON a.draft_id=d.id
    WHERE d.id=plan.bom_draft_id AND wms_lock_assembly_sku(d.custody_id,d.output_sku_id)
      AND NOT EXISTS(SELECT 1 FROM wms_assembly_bom_approvals later JOIN wms_assembly_bom_drafts other ON other.id=later.draft_id
        WHERE other.custody_id=d.custody_id AND other.output_sku_id=d.output_sku_id AND later.version>a.version))
  THEN RAISE EXCEPTION 'assembly recipe changed' USING ERRCODE='23514'; END IF;
  -- Recheck every pinned line under custody lock before issuing ANY line.
  -- This initial implementation refuses cold-chain production without an
  -- explicit temperature-evidence contract.
  IF EXISTS(SELECT 1 FROM hub_quality_rework_plans h WHERE h.successor_plan_id=plan.id) THEN
    IF NOT EXISTS(SELECT 1 FROM hub_quality_rework_plans h JOIN hub_quality_rework_executions e ON e.successor_plan_id=h.successor_plan_id AND e.custody_id=h.custody_id
      JOIN LATERAL hub_rework_source(plan.custody_id,h.source_request_id) s ON true
      WHERE h.successor_plan_id=plan.id AND h.custody_id=plan.custody_id AND e.actor_id=NEW.actor_id AND e.quantity=h.quantity
      AND h.source_line_id=s.source_line_id AND h.source_position_event=s.source_position_event AND s.quantity=h.quantity
      AND hub_rework_authority(plan.custody_id,NEW.actor_id,'operator','execute'))
    THEN RAISE EXCEPTION 'rework atomic execution required' USING ERRCODE='23514'; END IF;
    NEW.issued_at:=clock_timestamp();RETURN NEW;
  END IF;
  IF EXISTS(SELECT 1 FROM wms_assembly_plan_inputs i WHERE i.plan_id=plan.id
    AND (NOT wms_lock_assembly_sku(i.custody_id,i.sku_id) OR NOT EXISTS(
      SELECT 1 FROM wms_out_stock s WHERE s.custody_id=i.custody_id AND s.line_id=i.line_id
      AND s.lpn_id=i.lpn_id AND s.sku_id=i.sku_id AND s.position_event=i.position_event
      AND s.available>=i.units AND NOT s.cold_chain AND s.min_c IS NULL)))
  THEN RAISE EXCEPTION 'assembly input changed' USING ERRCODE='23514',CONSTRAINT='wms_available'; END IF;
  NEW.issued_at:=clock_timestamp();
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION wms_check_assembly_issue_movement() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE issue wms_assembly_issues%ROWTYPE; plan wms_assembly_plans%ROWTYPE;
BEGIN
  SELECT * INTO STRICT issue FROM wms_assembly_issues WHERE plan_id=NEW.assembly_plan_id AND custody_id=NEW.custody_id;
  SELECT * INTO STRICT plan FROM wms_assembly_plans WHERE id=issue.plan_id AND custody_id=issue.custody_id;
  IF NOT wms_lock_assembly_bom(plan.custody_id,issue.actor_id,plan.country,'operator','issue')
  THEN RAISE EXCEPTION 'assembly issue authority' USING ERRCODE='23514'; END IF;
  IF EXISTS(SELECT 1 FROM hub_quality_rework_plans h WHERE h.successor_plan_id=plan.id) THEN
    IF EXISTS(SELECT 1 FROM wms_assembly_issue_seals WHERE plan_id=plan.id)
      OR NEW.reason<>'assembly_component' OR NEW.source_bin IS DISTINCT FROM NEW.destination_bin
      OR NOT EXISTS(SELECT 1 FROM hub_quality_rework_plans h JOIN hub_quality_rework_executions e ON e.successor_plan_id=h.successor_plan_id AND e.custody_id=h.custody_id
         JOIN LATERAL hub_rework_source(plan.custody_id,h.source_request_id) s ON true
         JOIN wms_line_balances l ON l.line_id=s.source_line_id AND l.custody_id=h.custody_id
         JOIN wms_operations o ON o.id=NEW.id AND o.custody_id=h.custody_id
         WHERE h.successor_plan_id=plan.id AND e.actor_id=issue.actor_id AND e.source_operation_id=NEW.id AND o.actor_id=issue.actor_id AND o.kind='assembly_issue'
           AND NEW.assembly_line_id=h.source_line_id AND NEW.lpn_id=h.source_lpn_id AND NEW.assembly_units=h.quantity
           AND l.bin_id=NEW.source_bin AND l.bucket='quarantine' AND l.on_hand=h.quantity AND l.reserved=0 AND l.picked=0
           AND l.position_event=h.source_position_event AND hub_rework_authority(plan.custody_id,issue.actor_id,'operator','execute'))
    THEN RAISE EXCEPTION 'rework issue mismatch' USING ERRCODE='23514'; END IF;
    RETURN NEW;
  END IF;
  IF EXISTS(SELECT 1 FROM wms_assembly_issue_seals WHERE plan_id=issue.plan_id)
    OR NEW.reason<>'assembly_component' OR NEW.source_bin IS DISTINCT FROM NEW.destination_bin
    OR NOT EXISTS(SELECT 1 FROM wms_operations o WHERE o.id=NEW.id AND o.custody_id=issue.custody_id
      AND o.actor_id=issue.actor_id AND o.kind='assembly_issue')
    OR NOT EXISTS(SELECT 1 FROM wms_assembly_plan_inputs i JOIN wms_out_stock s
      ON s.custody_id=i.custody_id AND s.line_id=i.line_id AND s.lpn_id=i.lpn_id AND s.sku_id=i.sku_id
      WHERE i.plan_id=issue.plan_id AND i.line_id=NEW.assembly_line_id AND i.lpn_id=NEW.lpn_id
        AND i.units=NEW.assembly_units AND s.bin_id=NEW.source_bin AND s.available>=NEW.assembly_units
        AND NOT s.cold_chain AND s.min_c IS NULL AND wms_lock_assembly_sku(i.custody_id,i.sku_id)
        AND (s.position_event=i.position_event OR EXISTS(SELECT 1 FROM wms_movements m
          WHERE m.id=s.position_event AND m.assembly_plan_id=issue.plan_id AND m.kind='assembly_issue')))
  THEN RAISE EXCEPTION 'assembly issue mismatch' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION wms_check_assembly_output_header() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE plan wms_assembly_plans%ROWTYPE;sku uuid;
BEGIN
  SELECT * INTO STRICT plan FROM wms_assembly_plans WHERE id=NEW.plan_id AND custody_id=NEW.custody_id;
  IF NOT wms_lock_assembly_bom(plan.custody_id,NEW.actor_id,plan.country,'operator','output')
    OR NOT wms_lock_assembly_bom(plan.custody_id,plan.actor_id,plan.country,'merchant','plan')
  THEN RAISE EXCEPTION 'assembly output authority' USING ERRCODE='23514'; END IF;
  IF EXISTS(SELECT 1 FROM hub_quality_rework_plans h WHERE h.successor_plan_id=plan.id) AND NOT EXISTS(
    SELECT 1 FROM hub_quality_rework_plans h JOIN hub_quality_rework_executions e ON e.successor_plan_id=h.successor_plan_id AND e.custody_id=h.custody_id
    JOIN wms_movements m ON m.id=e.source_operation_id AND m.kind='assembly_issue' AND m.custody_id=h.custody_id AND m.assembly_plan_id=plan.id
    WHERE h.successor_plan_id=plan.id AND e.actor_id=NEW.actor_id AND e.output_lpn_id=NEW.lpn_id AND e.output_operation_id=NEW.operation_id
    AND m.assembly_line_id=h.source_line_id AND m.assembly_units=h.quantity AND e.quantity=h.quantity
    AND NOT EXISTS(SELECT 1 FROM wms_line_balances l WHERE l.lpn_id=h.source_lpn_id AND l.custody_id=h.custody_id AND l.on_hand<>0)
    AND hub_rework_authority(plan.custody_id,NEW.actor_id,'operator','execute'))
  THEN RAISE EXCEPTION 'rework source consumption required' USING ERRCODE='23514'; END IF;
  SELECT output_sku_id INTO STRICT sku FROM wms_assembly_bom_drafts WHERE id=plan.bom_draft_id;
  IF NOT wms_lock_assembly_sku(plan.custody_id,sku) THEN RAISE EXCEPTION 'inactive output' USING ERRCODE='23514';END IF;
  PERFORM 1 FROM wms_capacity_reservations r JOIN wms_capacity_entitlements e ON e.resource_id=r.resource_id AND e.custody_id=r.custody_id
    JOIN wms_capacity_resources cr ON cr.id=r.resource_id AND cr.tenant_id=r.tenant_id AND cr.warehouse_id=r.warehouse_id
    WHERE r.id=plan.workstation_reservation_id AND r.custody_id=plan.custody_id AND r.actor_id=plan.actor_id
    AND r.resource_kind='workstation' AND r.status='occupied' AND r.starts_at<=clock_timestamp() AND clock_timestamp()<r.ends_at
    AND e.active AND e.can_reserve AND cr.active FOR SHARE OF r,e,cr;
  IF NOT FOUND THEN RAISE EXCEPTION 'workstation commitment unavailable' USING ERRCODE='23514';END IF;
  NEW.recorded_at:=clock_timestamp();
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION wms_check_assembly_output_line() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE source wms_lpns%ROWTYPE; target_sku uuid;
BEGIN
  SELECT * INTO STRICT source FROM wms_lpns WHERE id=NEW.lpn_id AND custody_id=NEW.custody_id;
  IF source.receipt_kind IS DISTINCT FROM NEW.kind OR source.assembly_plan_id IS DISTINCT FROM NEW.assembly_plan_id
    OR source.receipt_id<>NEW.operation_id THEN RAISE EXCEPTION 'output origin mismatch' USING ERRCODE='23514';END IF;
  IF NEW.kind='assembly_output' THEN
    IF EXISTS(SELECT 1 FROM hub_quality_rework_plans h WHERE h.successor_plan_id=NEW.assembly_plan_id) AND NOT EXISTS(
      SELECT 1 FROM hub_quality_rework_plans h JOIN hub_quality_rework_executions e ON e.successor_plan_id=h.successor_plan_id AND e.custody_id=h.custody_id
      JOIN wms_receipt_lines source_line ON source_line.id=h.source_line_id AND source_line.custody_id=h.custody_id AND source_line.lpn_id=h.source_lpn_id
      WHERE h.successor_plan_id=NEW.assembly_plan_id AND NEW.lpn_id=e.output_lpn_id AND NEW.operation_id=e.output_operation_id
      AND NEW.sku_id=source_line.sku_id AND NEW.uom=source_line.uom AND NEW.book_delta=h.quantity AND NEW.serial IS NULL
      AND NEW.expires_on IS NOT DISTINCT FROM source_line.expires_on AND NEW.lot::text='RW-'||upper(h.successor_plan_id::text))
    THEN RAISE EXCEPTION 'rework successor SKU lot expiry or quantity mismatch' USING ERRCODE='23514'; END IF;
    SELECT d.output_sku_id INTO STRICT target_sku FROM wms_assembly_plans p JOIN wms_assembly_bom_drafts d ON d.id=p.bom_draft_id
      WHERE p.id=NEW.assembly_plan_id AND p.custody_id=NEW.custody_id;
    IF target_sku<>NEW.sku_id OR NEW.lot IS NULL OR NOT wms_lock_assembly_sku(NEW.custody_id,target_sku)
      OR EXISTS(SELECT 1 FROM wms_receipt_lines old_line JOIN wms_assembly_plan_inputs i ON i.line_id=old_line.id
        WHERE i.plan_id=NEW.assembly_plan_id AND old_line.expires_on IS NOT NULL
          AND (NEW.expires_on IS NULL OR NEW.expires_on>old_line.expires_on))
    THEN RAISE EXCEPTION 'assembly output SKU mismatch' USING ERRCODE='23514';END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION wms_check_assembly_output_movement() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE output wms_assembly_outputs%ROWTYPE;plan wms_assembly_plans%ROWTYPE;policy wms_policies%ROWTYPE;
BEGIN
  SELECT * INTO STRICT output FROM wms_assembly_outputs WHERE operation_id=NEW.id AND lpn_id=NEW.lpn_id AND custody_id=NEW.custody_id;
  SELECT * INTO STRICT plan FROM wms_assembly_plans WHERE id=output.plan_id AND custody_id=output.custody_id;
  IF NOT wms_lock_assembly_bom(plan.custody_id,output.actor_id,plan.country,'operator','output')
  THEN RAISE EXCEPTION 'assembly output authority' USING ERRCODE='23514';END IF;
  SELECT pol.* INTO STRICT policy FROM wms_lpns l JOIN wms_policies pol ON pol.custody_id=l.custody_id AND pol.version=l.policy_version
    WHERE l.id=NEW.lpn_id AND l.custody_id=NEW.custody_id AND l.receipt_kind='assembly_output' AND l.assembly_plan_id=plan.id;
  IF EXISTS(SELECT 1 FROM hub_quality_rework_plans h WHERE h.successor_plan_id=plan.id) AND NOT EXISTS(
    SELECT 1 FROM hub_quality_rework_plans h JOIN hub_quality_rework_executions e ON e.successor_plan_id=h.successor_plan_id AND e.custody_id=h.custody_id
    WHERE h.successor_plan_id=plan.id AND e.output_operation_id=NEW.id AND e.output_lpn_id=NEW.lpn_id AND e.quarantine_bin_id=NEW.destination_bin
    AND (SELECT count(*) FROM wms_receipt_lines WHERE operation_id=NEW.id)=1)
  THEN RAISE EXCEPTION 'rework atomic output mismatch' USING ERRCODE='23514'; END IF;
  IF NEW.reason<>'assembly_quarantine' OR NEW.source_bin IS NOT NULL OR policy.cold_chain OR policy.min_c IS NOT NULL
    OR EXISTS(SELECT 1 FROM wms_policies p WHERE p.custody_id=plan.custody_id AND p.version>policy.version)
    OR NOT EXISTS(SELECT 1 FROM wms_operations o WHERE o.id=NEW.id AND o.custody_id=output.custody_id
      AND o.kind='assembly_output' AND o.actor_id=output.actor_id)
    OR NOT EXISTS(SELECT 1 FROM wms_destinations(NEW.custody_id,NEW.lpn_id,'quarantine',false) WHERE bin_id=NEW.destination_bin)
    OR (SELECT count(DISTINCT lot) FROM wms_receipt_lines WHERE operation_id=NEW.id)<>1
    OR plan.output_units IS DISTINCT FROM (SELECT sum(book_delta)::bigint FROM wms_receipt_lines
      WHERE operation_id=NEW.id AND lpn_id=NEW.lpn_id AND assembly_plan_id=plan.id AND kind='assembly_output')
  THEN RAISE EXCEPTION 'assembly output cannot enter quarantine' USING ERRCODE='23514';END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION wms_block_unreviewed_output() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF NEW.kind='assembly_issue' AND EXISTS(
    SELECT 1 FROM hub_quality_rework_plans h JOIN hub_quality_rework_executions e ON e.successor_plan_id=h.successor_plan_id AND e.custody_id=h.custody_id
    WHERE h.successor_plan_id=NEW.assembly_plan_id AND h.custody_id=NEW.custody_id AND h.source_lpn_id=NEW.lpn_id AND h.source_line_id=NEW.assembly_line_id
    AND h.quantity=NEW.assembly_units AND e.source_operation_id=NEW.id) THEN RETURN NEW; END IF;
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
CREATE OR REPLACE FUNCTION wms_check_assembly_quality_header() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE plan wms_assembly_plans%ROWTYPE; output wms_assembly_outputs%ROWTYPE;
BEGIN
  SELECT * INTO STRICT plan FROM wms_assembly_plans WHERE id=NEW.plan_id AND custody_id=NEW.custody_id;
  SELECT * INTO STRICT output FROM wms_assembly_outputs WHERE plan_id=plan.id AND custody_id=plan.custody_id;
  IF NOT wms_lock_assembly_bom(plan.custody_id,NEW.reviewer_id,plan.country,'operator','quality')
    OR NEW.reviewer_id IN (plan.actor_id,output.actor_id)
    OR EXISTS(SELECT 1 FROM wms_assembly_issues WHERE plan_id=plan.id AND actor_id=NEW.reviewer_id)
  THEN RAISE EXCEPTION 'independent quality authority required' USING ERRCODE='23514';END IF;
  IF EXISTS(SELECT 1 FROM hub_quality_rework_plans h JOIN hub_quality_rework_executions x ON x.successor_plan_id=h.successor_plan_id
    JOIN hub_quality_disposition_executions e ON e.request_id=h.source_request_id
    JOIN hub_quality_disposition_rechecks rc ON rc.request_id=e.request_id
    WHERE h.successor_plan_id=plan.id AND NEW.reviewer_id IN(e.actor_id,rc.actor_id,x.actor_id,h.helper_id))
    OR EXISTS(SELECT 1 FROM hub_quality_rework_plans h WHERE h.successor_plan_id=plan.id AND NOT hub_quality_independent(h.source_plan_id,NEW.reviewer_id))
  THEN RAISE EXCEPTION 'independent successor QA required' USING ERRCODE='23514'; END IF;
  IF NOT EXISTS(SELECT 1 FROM wms_lpn_positions p JOIN wms_bins b ON b.id=p.bin_id AND b.custody_id=p.custody_id
    WHERE p.lpn_id=output.lpn_id AND p.custody_id=plan.custody_id AND b.bucket='quarantine' AND p.position_event=output.operation_id)
  THEN RAISE EXCEPTION 'output no longer at QA position' USING ERRCODE='23514';END IF;
  NEW.reviewed_at:=clock_timestamp();
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION wms_check_assembly_quality_release_header() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE plan wms_assembly_plans%ROWTYPE; output wms_assembly_outputs%ROWTYPE; policy wms_policies%ROWTYPE;
BEGIN
  SELECT * INTO STRICT plan FROM wms_assembly_plans WHERE id=NEW.plan_id AND custody_id=NEW.custody_id;
  SELECT * INTO STRICT output FROM wms_assembly_outputs WHERE plan_id=plan.id AND custody_id=plan.custody_id AND lpn_id=NEW.lpn_id;
  IF NOT wms_lock_assembly_bom(plan.custody_id,NEW.actor_id,plan.country,'operator','release')
  THEN RAISE EXCEPTION 'quality release authority required' USING ERRCODE='23514';END IF;
  IF EXISTS(SELECT 1 FROM hub_quality_rework_plans h JOIN hub_quality_rework_executions x ON x.successor_plan_id=h.successor_plan_id
    JOIN hub_quality_disposition_executions e ON e.request_id=h.source_request_id
    JOIN wms_assembly_quality_reviews r ON r.plan_id=h.successor_plan_id
    WHERE h.successor_plan_id=plan.id AND NEW.actor_id IN(plan.actor_id,e.actor_id,x.actor_id,r.reviewer_id,h.helper_id))
    OR EXISTS(SELECT 1 FROM hub_quality_rework_plans h WHERE h.successor_plan_id=plan.id AND NOT hub_quality_independent(h.source_plan_id,NEW.actor_id))
  THEN RAISE EXCEPTION 'independent successor release authority required' USING ERRCODE='23514'; END IF;
  IF NOT EXISTS(SELECT 1 FROM wms_assembly_quality_seals WHERE plan_id=plan.id AND custody_id=plan.custody_id AND passed)
  THEN RAISE EXCEPTION 'output quality not passed' USING ERRCODE='23514';END IF;
  SELECT pol.* INTO STRICT policy FROM wms_lpns l JOIN wms_policies pol ON pol.custody_id=l.custody_id AND pol.version=l.policy_version
    WHERE l.id=output.lpn_id AND l.custody_id=plan.custody_id;
  IF policy.cold_chain OR policy.min_c IS NOT NULL
    OR NOT EXISTS(SELECT 1 FROM wms_lpn_positions p JOIN wms_bins b ON b.id=p.bin_id AND b.custody_id=p.custody_id
      WHERE p.lpn_id=output.lpn_id AND p.custody_id=plan.custody_id AND b.bucket='quarantine'
        AND p.position_event=NEW.position_event AND p.position_event=output.operation_id)
    OR NOT EXISTS(SELECT 1 FROM wms_destinations(plan.custody_id,output.lpn_id,'stock',policy.directed) WHERE bin_id=NEW.destination_bin)
    OR plan.output_units IS DISTINCT FROM (SELECT sum(on_hand)::bigint FROM wms_line_balances WHERE lpn_id=output.lpn_id AND custody_id=plan.custody_id)
    OR EXISTS(SELECT 1 FROM wms_line_balances l WHERE l.lpn_id=output.lpn_id AND (l.reserved<>0 OR l.picked<>0 OR NOT wms_lock_assembly_sku(l.custody_id,l.sku_id)))
  THEN RAISE EXCEPTION 'output quality release position or eligibility changed' USING ERRCODE='23514';END IF;
  NEW.released_at:=clock_timestamp();
  RETURN NEW;
END $$;

-- Cancellation is append-only, available only before any physical conversion.
-- It releases the proposal identity, not the paid workstation or source stock.
CREATE FUNCTION hub_rework_cancel(p_site uuid,p_actor uuid,p_successor uuid,p_command uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE h hub_quality_rework_plans%ROWTYPE; old hub_quality_rework_plan_cancellations%ROWTYPE;
BEGIN
 IF NOT hub_ops_lock_site(p_site,p_actor,'merchant') THEN RAISE EXCEPTION 'rework scope required' USING ERRCODE='42501'; END IF;
 SELECT * INTO h FROM hub_quality_rework_plans WHERE successor_plan_id=p_successor AND custody_id=p_site AND actor_id=p_actor;
 IF NOT FOUND OR EXISTS(SELECT 1 FROM hub_quality_rework_executions e WHERE e.successor_plan_id=p_successor) THEN RAISE EXCEPTION 'rework no longer cancellable' USING ERRCODE='23514'; END IF;
 SELECT * INTO old FROM hub_quality_rework_plan_cancellations WHERE successor_plan_id=p_successor;
 IF FOUND THEN IF old.command_id=p_command AND old.actor_id=p_actor THEN RETURN jsonb_build_object('id',p_successor,'state','cancelled','replayed',true); END IF; RAISE EXCEPTION 'rework already cancelled' USING ERRCODE='23514'; END IF;
 INSERT INTO hub_quality_rework_plan_cancellations(successor_plan_id,custody_id,actor_id,command_id) VALUES(p_successor,p_site,p_actor,p_command);
 RETURN jsonb_build_object('id',p_successor,'state','cancelled','replayed',false);
END $$;

-- Source debit and successor creation happen in one transaction. A crash
-- rolls both back. No generic issue/output API can create this lineage.
CREATE FUNCTION hub_rework_execute(p_site uuid,p_actor uuid,p_successor uuid,p_command uuid,p_quantity bigint,p_bin uuid,p_attested boolean) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE h hub_quality_rework_plans%ROWTYPE; old hub_quality_rework_executions%ROWTYPE; src record;
 source_bin uuid; out_lpn uuid:=gen_random_uuid(); debit_op uuid:=gen_random_uuid(); credit_op uuid:=gen_random_uuid(); policy_version integer; custody wms_custodies%ROWTYPE;
 label text; new_lot text; fingerprint bytea;
BEGIN
 IF NOT hub_rework_authority(p_site,p_actor,'operator','execute') THEN RAISE EXCEPTION 'rework conversion authority required' USING ERRCODE='42501'; END IF;
 IF p_attested IS DISTINCT FROM true THEN RAISE EXCEPTION 'physical attestation required' USING ERRCODE='23514'; END IF;
 SELECT * INTO h FROM hub_quality_rework_plans WHERE successor_plan_id=p_successor AND custody_id=p_site;
 IF NOT FOUND THEN RAISE EXCEPTION 'rework plan unavailable' USING ERRCODE='23514'; END IF;
 SELECT * INTO old FROM hub_quality_rework_executions WHERE successor_plan_id=p_successor;
 IF FOUND THEN
  IF old.actor_id=p_actor AND old.command_id=p_command AND old.quantity=p_quantity AND old.quarantine_bin_id=p_bin THEN
    RETURN jsonb_build_object('id',p_successor,'state',CASE
      WHEN EXISTS(SELECT 1 FROM wms_assembly_quality_releases WHERE plan_id=p_successor AND custody_id=p_site) THEN 'released'
      WHEN EXISTS(SELECT 1 FROM wms_assembly_quality_seals WHERE plan_id=p_successor AND custody_id=p_site AND passed) THEN 'passed'
      WHEN EXISTS(SELECT 1 FROM wms_assembly_quality_seals WHERE plan_id=p_successor AND custody_id=p_site AND NOT passed) THEN 'failed'
      ELSE 'quarantined' END,'lot','RW-'||upper(p_successor::text),'replayed',true);
  END IF;
  RAISE EXCEPTION 'rework already executed' USING ERRCODE='23514';
 END IF;
 IF EXISTS(SELECT 1 FROM hub_quality_rework_plan_cancellations c WHERE c.successor_plan_id=p_successor)
 OR h.actor_id=p_actor OR NOT hub_quality_independent(h.source_plan_id,p_actor)
 OR EXISTS(SELECT 1 FROM hub_quality_disposition_decisions d JOIN hub_quality_disposition_rechecks r ON r.request_id=d.request_id WHERE d.request_id=h.source_request_id AND p_actor IN(d.actor_id,r.actor_id))
 OR NOT hub_rework_authority(p_site,h.actor_id,'merchant','plan')
 THEN RAISE EXCEPTION 'rework independent execution required' USING ERRCODE='23514'; END IF;
 IF h.job_id IS NOT NULL AND (hub_ops_job_assignment(p_site,h.job_id,h.actor_id,p_actor,'operator') IS DISTINCT FROM h.helper_id
  OR EXISTS(SELECT 1 FROM hub_ops_batch_jobs b WHERE b.job_id=h.job_id))
 THEN RAISE EXCEPTION 'rework job assignment changed' USING ERRCODE='23514'; END IF;
 SELECT * INTO src FROM hub_rework_source(p_site,h.source_request_id);
 IF NOT FOUND OR src.source_line_id<>h.source_line_id OR src.source_position_event<>h.source_position_event OR src.quantity<>h.quantity OR p_quantity<>h.quantity
 OR EXISTS(SELECT 1 FROM hub_quality_rework_executions e WHERE e.source_plan_id=h.source_plan_id)
 OR NOT EXISTS(SELECT 1 FROM wms_bins b WHERE b.custody_id=p_site AND b.id=p_bin AND b.bucket='quarantine')
 THEN RAISE EXCEPTION 'exact rework lot changed' USING ERRCODE='23514'; END IF;
 SELECT bin_id INTO STRICT source_bin FROM wms_lpn_positions WHERE custody_id=p_site AND lpn_id=h.source_lpn_id AND position_event=h.source_position_event;
 SELECT * INTO STRICT custody FROM wms_custodies WHERE id=p_site AND active;
 SELECT max(version) INTO policy_version FROM wms_policies WHERE custody_id=p_site;
 label:='MFG-'||upper(out_lpn::text);new_lot:='RW-'||upper(p_successor::text);
 IF EXISTS(SELECT 1 FROM wms_receipt_lines l WHERE l.custody_id=p_site AND l.sku_id=src.source_sku_id AND l.lot=new_lot)
 THEN RAISE EXCEPTION 'successor lot label already exists' USING ERRCODE='23514'; END IF;
 fingerprint:=sha256(convert_to(p_successor::text||'|'||p_command::text||'|'||p_quantity::text||'|'||p_bin::text,'UTF8'));
 INSERT INTO hub_quality_rework_executions(successor_plan_id,custody_id,source_plan_id,actor_id,command_id,source_operation_id,output_operation_id,output_lpn_id,quarantine_bin_id,quantity)
 VALUES(p_successor,p_site,h.source_plan_id,p_actor,p_command,debit_op,credit_op,out_lpn,p_bin,h.quantity);
 INSERT INTO wms_assembly_issues(plan_id,custody_id,actor_id) VALUES(p_successor,p_site,p_actor);
 INSERT INTO wms_operations(id,custody_id,actor_id,request_id,fingerprint,kind) VALUES(debit_op,p_site,p_actor,gen_random_uuid(),fingerprint,'assembly_issue');
 INSERT INTO wms_movements(id,custody_id,lpn_id,kind,source_bin,destination_bin,reason,assembly_plan_id,assembly_line_id,assembly_units)
 VALUES(debit_op,p_site,h.source_lpn_id,'assembly_issue',source_bin,source_bin,'assembly_component',p_successor,h.source_line_id,h.quantity);
 INSERT INTO wms_assembly_issue_seals(plan_id,custody_id) VALUES(p_successor,p_site);
 INSERT INTO wms_assembly_outputs(plan_id,custody_id,actor_id,lpn_id,operation_id,fingerprint) VALUES(p_successor,p_site,p_actor,out_lpn,credit_op,fingerprint);
 INSERT INTO wms_operations(id,custody_id,actor_id,request_id,fingerprint,kind,receipt_ref) VALUES(credit_op,p_site,p_actor,gen_random_uuid(),fingerprint,'assembly_output',label);
 INSERT INTO wms_lpns(id,custody_id,policy_version,receipt_id,receipt_kind,code,container,assembly_plan_id)
 VALUES(out_lpn,p_site,policy_version,credit_op,'assembly_output',label,'carton',p_successor);
 INSERT INTO wms_receipt_lines(custody_id,tenant_id,client_id,warehouse_id,lpn_id,operation_id,kind,sku_id,uom,entered_quantity,book_delta,lot,serial,expires_on,assembly_plan_id)
 VALUES(p_site,custody.tenant_id,custody.client_id,custody.warehouse_id,out_lpn,credit_op,'assembly_output',src.source_sku_id,src.source_uom,h.quantity::text,h.quantity,new_lot,NULL,src.source_expiry,p_successor);
 INSERT INTO wms_movements(id,custody_id,lpn_id,kind,destination_bin,reason) VALUES(credit_op,p_site,out_lpn,'assembly_output',p_bin,'assembly_quarantine');
 INSERT INTO hub_ops_batch_jobs(custody_id,plan_id,job_id,helper_id) VALUES(p_site,p_successor,h.job_id,h.helper_id);
 RETURN jsonb_build_object('id',p_successor,'state','quarantined','lot',new_lot,'replayed',false);
END $$;

-- Both actors see only scoped source and successor operational IDs. No
-- financial or private job data. Merchant does not receive physical bin IDs.
CREATE FUNCTION hub_rework_list(p_site uuid,p_actor uuid,p_mode text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE may_plan boolean;may_execute boolean;sources jsonb; slots jsonb; bins jsonb; jobs jsonb;
BEGIN
 IF NOT hub_ops_lock_site(p_site,p_actor,p_mode) THEN RAISE EXCEPTION 'rework scope required' USING ERRCODE='42501'; END IF;
 may_plan:=hub_rework_authority(p_site,p_actor,p_mode,'plan');may_execute:=hub_rework_authority(p_site,p_actor,p_mode,'execute');
 SELECT coalesce(jsonb_agg(x.obj ORDER BY x.ts DESC),'[]'::jsonb) INTO sources FROM (
 SELECT e.executed_at ts,jsonb_build_object('requestId',e.request_id,'sourcePlanId',e.plan_id,'sourceLot',source_line.lot,'quantity',e.quantity::text,
   'successorPlanId',h.successor_plan_id,'successorLot',CASE WHEN h.successor_plan_id IS NOT NULL THEN 'RW-'||upper(h.successor_plan_id::text) END,
   'state',CASE WHEN x.successor_plan_id IS NOT NULL THEN CASE WHEN rel.plan_id IS NOT NULL THEN 'released' WHEN seal.passed THEN 'passed' WHEN NOT seal.passed THEN 'failed' ELSE 'quarantined' END
    WHEN h.successor_plan_id IS NOT NULL AND (s.source_plan_id IS NULL OR
      (h.job_id IS NOT NULL AND (hub_ops_job_assignment(p_site,h.job_id,h.actor_id,p_actor,p_mode) IS DISTINCT FROM h.helper_id
        OR EXISTS(SELECT 1 FROM hub_ops_batch_jobs b WHERE b.job_id=h.job_id))))
      THEN 'changed' WHEN h.successor_plan_id IS NOT NULL THEN 'planned'
    WHEN s.source_plan_id IS NOT NULL THEN 'eligible' ELSE 'changed' END,
   'hasJob',h.job_id IS NOT NULL,
   'canPlan',coalesce(may_plan AND p.actor_id=p_actor AND h.successor_plan_id IS NULL AND s.source_plan_id IS NOT NULL,false),
   'canCancel',coalesce(p_mode='merchant' AND p.actor_id=p_actor AND h.successor_plan_id IS NOT NULL AND x.successor_plan_id IS NULL,false),
   'canExecute',coalesce(may_execute AND h.actor_id<>p_actor AND hub_quality_independent(e.plan_id,p_actor) AND d.actor_id<>p_actor AND rc.actor_id<>p_actor
     AND h.successor_plan_id IS NOT NULL AND x.successor_plan_id IS NULL AND s.source_plan_id IS NOT NULL
     AND r.status='occupied' AND r.starts_at<=clock_timestamp() AND clock_timestamp()<r.ends_at
     AND (h.job_id IS NULL OR (hub_ops_job_assignment(p_site,h.job_id,h.actor_id,p_actor,'operator')=h.helper_id
        AND NOT EXISTS(SELECT 1 FROM hub_ops_batch_jobs b WHERE b.job_id=h.job_id))),false)) obj
 FROM hub_quality_disposition_executions e JOIN hub_quality_disposition_rechecks rc ON rc.request_id=e.request_id AND rc.passed
 JOIN hub_quality_disposition_decisions d ON d.request_id=e.request_id JOIN wms_assembly_plans p ON p.id=e.plan_id AND p.custody_id=e.custody_id
 JOIN wms_receipt_lines source_line ON source_line.lpn_id=e.lpn_id AND source_line.custody_id=e.custody_id
 LEFT JOIN LATERAL hub_rework_source(p_site,e.request_id) s ON true
 LEFT JOIN hub_quality_rework_plans h ON h.source_request_id=e.request_id AND NOT EXISTS(SELECT 1 FROM hub_quality_rework_plan_cancellations c WHERE c.successor_plan_id=h.successor_plan_id)
 LEFT JOIN hub_quality_rework_executions x ON x.successor_plan_id=h.successor_plan_id
 LEFT JOIN wms_capacity_reservations r ON r.id=h.workstation_reservation_id
 LEFT JOIN wms_assembly_quality_seals seal ON seal.plan_id=h.successor_plan_id
 LEFT JOIN wms_assembly_quality_releases rel ON rel.plan_id=h.successor_plan_id
 WHERE e.custody_id=p_site AND e.kind='assembly_qa_rework' AND (p_mode='operator' OR p.actor_id=p_actor)
 AND (SELECT count(*) FROM wms_receipt_lines l WHERE l.lpn_id=e.lpn_id AND l.custody_id=e.custody_id)=1
 ORDER BY e.executed_at DESC LIMIT 100
 ) x;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'startsAt',starts_at,'endsAt',ends_at) ORDER BY starts_at),'[]'::jsonb) INTO slots
 FROM wms_capacity_reservations WHERE p_mode='merchant' AND custody_id=p_site AND actor_id=p_actor AND resource_kind='workstation' AND status='occupied' AND starts_at<=clock_timestamp() AND clock_timestamp()<ends_at;
 SELECT coalesce(jsonb_agg(jsonb_build_object('id',id,'code',code) ORDER BY code),'[]'::jsonb) INTO bins FROM wms_bins WHERE p_mode='operator' AND custody_id=p_site AND bucket='quarantine';
 SELECT '[]'::jsonb INTO jobs;
 IF may_plan THEN
  SELECT coalesce(jsonb_agg(jsonb_build_object('id',j.id,'title',j.title) ORDER BY j.id),'[]'::jsonb) INTO jobs
  FROM hub_ops_jobs(p_site,p_actor) j WHERE NOT EXISTS(SELECT 1 FROM hub_ops_batch_jobs b WHERE b.job_id=j.id)
   AND NOT EXISTS(SELECT 1 FROM hub_quality_rework_plans h WHERE h.job_id=j.id
      AND NOT EXISTS(SELECT 1 FROM hub_quality_rework_plan_cancellations c WHERE c.successor_plan_id=h.successor_plan_id));
 END IF;
 RETURN jsonb_build_object('sources',sources,'workstations',slots,'bins',bins,'jobs',jobs);
END $$;

DO $$ DECLARE f regprocedure; BEGIN
 FOREACH f IN ARRAY ARRAY['hub_rework_authority(uuid,uuid,text,text)','hub_rework_source(uuid,uuid)','hub_rework_plan(uuid,uuid,uuid,uuid,uuid,uuid)',
 'hub_rework_cancel(uuid,uuid,uuid,uuid)','hub_rework_execute(uuid,uuid,uuid,uuid,bigint,uuid,boolean)','hub_rework_list(uuid,uuid,text)']::regprocedure[]
 LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',f); END LOOP;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='oxsteed_hub_merchant') THEN GRANT EXECUTE ON FUNCTION hub_rework_plan(uuid,uuid,uuid,uuid,uuid,uuid),hub_rework_cancel(uuid,uuid,uuid,uuid),hub_rework_list(uuid,uuid,text) TO oxsteed_hub_merchant; END IF;
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname='oxsteed_hub_operator') THEN GRANT EXECUTE ON FUNCTION hub_rework_execute(uuid,uuid,uuid,uuid,bigint,uuid,boolean),hub_rework_list(uuid,uuid,text) TO oxsteed_hub_operator; END IF;
END $$;
