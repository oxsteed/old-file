-- Additive activation-candidate schema; no grants, login, seed, money or feature activation.
-- Retains the reviewed staged constraint and transition definitions verbatim (outer transactions removed).

-- Source: server/staging/wms/assembly-issue.sql
-- STAGED ONLY: canonical ledger component issue. An issued component
-- leaves the WMS book balance with a manufacturing-specific movement and
-- outbox event. No adjustment, fake shipment or billing event. No grants.
ALTER TABLE wms_assembly_grants ADD COLUMN can_issue_batch boolean NOT NULL DEFAULT false,
  ADD CHECK(NOT can_issue_batch OR actor_mode='operator');
CREATE OR REPLACE FUNCTION wms_lock_assembly_bom(site uuid,actor uuid,region text,mode text,action text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF mode='merchant' THEN
    IF action NOT IN ('draft','plan') OR NOT wms_lock_portal(site,actor,region) THEN RETURN false; END IF;
  ELSIF mode='operator' THEN
    IF action='plan' OR NOT wms_lock_scope(actor,region,site) THEN RETURN false; END IF;
  ELSE RETURN false;
  END IF;
  PERFORM 1 FROM wms_assembly_grants
    WHERE custody_id=site AND user_id=actor AND actor_mode=mode
      AND CASE action WHEN 'draft' THEN can_draft_bom WHEN 'approve' THEN can_approve_bom
        WHEN 'plan' THEN can_plan_batch WHEN 'issue' THEN can_issue_batch ELSE false END FOR SHARE;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION wms_lock_assembly_bom(uuid,uuid,text,text,text) FROM PUBLIC;
CREATE TABLE wms_assembly_issues (
  plan_id uuid PRIMARY KEY,custody_id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES users(id),
  issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(plan_id,custody_id) REFERENCES wms_assembly_plan_seals(plan_id,custody_id),
  UNIQUE(plan_id,custody_id)
);
CREATE TABLE wms_assembly_issue_seals (
  plan_id uuid PRIMARY KEY,custody_id uuid NOT NULL,
  sealed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(plan_id,custody_id) REFERENCES wms_assembly_issues(plan_id,custody_id),
  UNIQUE(plan_id,custody_id)
);
ALTER TABLE wms_assembly_issues ADD FOREIGN KEY(plan_id,custody_id)
 REFERENCES wms_assembly_issue_seals(plan_id,custody_id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE wms_operations DROP CONSTRAINT wms_operations_kind_check,
  ADD CONSTRAINT wms_operations_kind_check CHECK (kind IN
    ('zone','bin','sku','receive','putaway','transfer','reserve','unreserve','pick','adjust','ship',
     'asn','reconcile','policy','inspect','hold','release','count','observe','cancel_count',
     'out_import','out_wave','out_pick','out_pack','out_stage','out_ship','out_cancel','pack','stage','assembly_issue'));

ALTER TABLE wms_movements DROP CONSTRAINT wms_movements_kind_check,
  ADD CONSTRAINT wms_movements_kind_check CHECK (kind IN
    ('receive','putaway','transfer','reserve','unreserve','pick','adjust','ship','inspect','hold','release','pack','stage','assembly_issue'));
ALTER TABLE wms_movements
  ADD COLUMN assembly_plan_id uuid,ADD COLUMN assembly_line_id uuid,ADD COLUMN assembly_units bigint,
  ADD FOREIGN KEY(assembly_plan_id,custody_id) REFERENCES wms_assembly_issues(plan_id,custody_id),
  ADD FOREIGN KEY(assembly_plan_id,assembly_line_id) REFERENCES wms_assembly_plan_inputs(plan_id,line_id),
  ADD FOREIGN KEY(assembly_line_id,lpn_id,custody_id) REFERENCES wms_receipt_lines(id,lpn_id,custody_id),
  ADD CHECK ((kind='assembly_issue')=(assembly_plan_id IS NOT NULL)
    AND (kind='assembly_issue')=(assembly_line_id IS NOT NULL)
    AND (kind='assembly_issue')=(assembly_units IS NOT NULL)
    AND (assembly_units IS NULL OR assembly_units>0));
CREATE UNIQUE INDEX wms_assembly_issue_once ON wms_movements(assembly_plan_id,assembly_line_id) WHERE kind='assembly_issue';
CREATE OR REPLACE VIEW wms_lpn_positions AS
  SELECT DISTINCT ON (custody_id,lpn_id) custody_id,lpn_id,
    CASE WHEN kind='ship' THEN source_bin ELSE destination_bin END AS bin_id,id AS position_event
    FROM wms_movements WHERE kind IN ('receive','putaway','transfer','hold','release','inspect','adjust','ship','assembly_issue')
    ORDER BY custody_id,lpn_id,seq DESC;
CREATE OR REPLACE VIEW wms_inventory_ledger AS
  SELECT m.id,m.seq,m.custody_id,m.lpn_id,m.kind,m.source_bin,m.destination_bin,m.reason,
    o.created_at,o.actor_id,o.receipt_ref,l.id AS line_id,l.sku_id,l.lot,l.serial,l.expires_on,
    CASE WHEN m.kind='receive' THEN l.book_delta WHEN m.kind='ship' THEN -m.ship_units WHEN m.kind='assembly_issue' THEN -m.assembly_units
      ELSE coalesce(m.adjustment_delta,0) END AS book_delta,
    m.reserve_delta,m.temperature_c,m.count_id,m.task_id,m.command_id
  FROM wms_movements m JOIN wms_operations o ON o.id=m.id
  JOIN wms_receipt_lines l ON l.lpn_id=m.lpn_id AND l.custody_id=m.custody_id
    AND (coalesce(m.line_id,m.adjustment_line,m.dispatch_line,m.assembly_line_id) IS NULL
      OR coalesce(m.line_id,m.adjustment_line,m.dispatch_line,m.assembly_line_id)=l.id);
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
      -coalesce((SELECT sum(m.assembly_units) FROM wms_movements m WHERE m.assembly_line_id=l.id AND m.kind='assembly_issue'),0))::bigint AS on_hand) q;


-- The normal floor trigger still verifies the warehouse assignment, frozen
-- count and current physical position. Only the existing foundation trigger
-- skips this new kind; its replacement below has an exact issue guard.
DROP TRIGGER wms_check_movement ON wms_movements;
CREATE TRIGGER wms_check_movement BEFORE INSERT ON wms_movements FOR EACH ROW
  WHEN (NEW.kind NOT IN ('inspect','hold','release','adjust','pick','pack','stage','ship','assembly_issue'))
  EXECUTE FUNCTION wms_guard_movement();

CREATE FUNCTION wms_check_assembly_issue_header() RETURNS trigger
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
  IF EXISTS(SELECT 1 FROM wms_assembly_plan_inputs i WHERE i.plan_id=plan.id
    AND (NOT wms_lock_assembly_sku(i.custody_id,i.sku_id) OR NOT EXISTS(
      SELECT 1 FROM wms_out_stock s WHERE s.custody_id=i.custody_id AND s.line_id=i.line_id
      AND s.lpn_id=i.lpn_id AND s.sku_id=i.sku_id AND s.position_event=i.position_event
      AND s.available>=i.units AND NOT s.cold_chain AND s.min_c IS NULL)))
  THEN RAISE EXCEPTION 'assembly input changed' USING ERRCODE='23514',CONSTRAINT='wms_available'; END IF;
  NEW.issued_at:=clock_timestamp();
  RETURN NEW;
END $$;
CREATE FUNCTION wms_check_assembly_issue_movement() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE issue wms_assembly_issues%ROWTYPE; plan wms_assembly_plans%ROWTYPE;
BEGIN
  SELECT * INTO STRICT issue FROM wms_assembly_issues WHERE plan_id=NEW.assembly_plan_id AND custody_id=NEW.custody_id;
  SELECT * INTO STRICT plan FROM wms_assembly_plans WHERE id=issue.plan_id AND custody_id=issue.custody_id;
  IF NOT wms_lock_assembly_bom(plan.custody_id,issue.actor_id,plan.country,'operator','issue')
  THEN RAISE EXCEPTION 'assembly issue authority' USING ERRCODE='23514'; END IF;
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
CREATE FUNCTION wms_check_assembly_issue_seal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE plan wms_assembly_plans%ROWTYPE; issue wms_assembly_issues%ROWTYPE;
BEGIN
  SELECT * INTO STRICT plan FROM wms_assembly_plans WHERE id=NEW.plan_id AND custody_id=NEW.custody_id;
  SELECT * INTO STRICT issue FROM wms_assembly_issues WHERE plan_id=NEW.plan_id AND custody_id=NEW.custody_id;
  IF NOT wms_lock_assembly_bom(plan.custody_id,issue.actor_id,plan.country,'operator','issue')
  THEN RAISE EXCEPTION 'assembly issue authority' USING ERRCODE='23514'; END IF;
  IF EXISTS(SELECT 1 FROM wms_assembly_plan_inputs i WHERE plan_id=plan.id AND NOT EXISTS(
    SELECT 1 FROM wms_movements m WHERE m.assembly_plan_id=i.plan_id AND m.assembly_line_id=i.line_id
      AND m.custody_id=i.custody_id AND m.assembly_units=i.units AND m.kind='assembly_issue'))
  THEN RAISE EXCEPTION 'incomplete assembly issue' USING ERRCODE='23514'; END IF;
  NEW.sealed_at:=clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER wms_assembly_issue_header_guard BEFORE INSERT ON wms_assembly_issues FOR EACH ROW EXECUTE FUNCTION wms_check_assembly_issue_header();
CREATE TRIGGER wms_assembly_issue_movement_guard BEFORE INSERT ON wms_movements FOR EACH ROW WHEN (NEW.kind='assembly_issue') EXECUTE FUNCTION wms_check_assembly_issue_movement();
CREATE TRIGGER wms_assembly_issue_seal_guard BEFORE INSERT ON wms_assembly_issue_seals FOR EACH ROW EXECUTE FUNCTION wms_check_assembly_issue_seal();
DO $$ DECLARE tbl text;fn regprocedure;BEGIN
  FOREACH tbl IN ARRAY ARRAY['wms_assembly_issues','wms_assembly_issue_seals'] LOOP
    EXECUTE format('CREATE TRIGGER immutable_assembly_issue BEFORE UPDATE OR DELETE OR TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable()',tbl);END LOOP;
  FOREACH fn IN ARRAY ARRAY['wms_check_assembly_issue_header()','wms_check_assembly_issue_movement()','wms_check_assembly_issue_seal()']::regprocedure[]
  LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',fn);END LOOP;
END $$;
