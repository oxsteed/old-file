-- Additive activation-candidate schema; no grants, login, seed, money or feature activation.
-- Retains the reviewed staged constraint and transition definitions verbatim (outer transactions removed).

-- Source: server/staging/wms/assembly-bom.sql
-- STAGED only, after the WMS and capacity contracts. No grants, seeds, or
-- stock movements. This is a versioned bill-of-materials approval boundary.
CREATE TABLE wms_assembly_grants (
  custody_id uuid NOT NULL REFERENCES wms_custodies(id),
  user_id uuid NOT NULL REFERENCES users(id),
  actor_mode text NOT NULL CHECK(actor_mode IN ('merchant','operator')),
  can_draft_bom boolean NOT NULL DEFAULT false,
  can_approve_bom boolean NOT NULL DEFAULT false,
  PRIMARY KEY(custody_id,user_id,actor_mode),
  CHECK(NOT can_approve_bom OR actor_mode='operator')
);
CREATE FUNCTION wms_lock_assembly_bom(site uuid,actor uuid,region text,mode text,action text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF mode='merchant' THEN
    IF action<>'draft' OR NOT wms_lock_portal(site,actor,region) THEN RETURN false; END IF;
  ELSIF mode='operator' THEN
    IF NOT wms_lock_scope(actor,region,site) THEN RETURN false; END IF;
  ELSE RETURN false;
  END IF;
  PERFORM 1 FROM wms_assembly_grants
    WHERE custody_id=site AND user_id=actor AND actor_mode=mode
      AND CASE action WHEN 'draft' THEN can_draft_bom WHEN 'approve' THEN can_approve_bom ELSE false END
    FOR SHARE;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION wms_lock_assembly_bom(uuid,uuid,text,text,text) FROM PUBLIC;

-- Merchant catalog ownership and activity are live checks, not assumed from a
-- historic SKU registration. This narrow function never reads contact data.
CREATE FUNCTION wms_lock_assembly_sku(site uuid,sku_id_arg uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE owner_business integer; variant uuid;
BEGIN
  SELECT cl.business_id,i.variant_id INTO owner_business,variant
    FROM wms_skus s JOIN wms_items i ON i.id=s.item_id
    JOIN wms_custodies c ON c.id=s.custody_id AND c.active
    JOIN wms_clients cl ON cl.id=c.client_id AND cl.active AND cl.owner_kind='merchant'
    WHERE s.id=sku_id_arg AND s.custody_id=site;
  IF owner_business IS NULL OR variant IS NULL THEN RETURN false; END IF;
  RETURN wms_lock_variant(owner_business,variant);
END $$;
REVOKE ALL ON FUNCTION wms_lock_assembly_sku(uuid,uuid) FROM PUBLIC;

CREATE TABLE wms_assembly_bom_drafts (
  id uuid PRIMARY KEY,
  custody_id uuid NOT NULL,
  output_sku_id uuid NOT NULL,
  output_units_per_batch bigint NOT NULL CHECK(output_units_per_batch>0),
  authored_by uuid NOT NULL REFERENCES users(id),
  actor_mode text NOT NULL CHECK(actor_mode IN ('merchant','operator')),
  country text NOT NULL CHECK(country ~ '^[A-Z]{2}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(output_sku_id,custody_id) REFERENCES wms_skus(id,custody_id),
  UNIQUE(id,custody_id)
);
CREATE TABLE wms_assembly_bom_components (
  draft_id uuid NOT NULL,custody_id uuid NOT NULL,
  component_sku_id uuid NOT NULL,
  units_per_batch bigint NOT NULL CHECK(units_per_batch>0),
  PRIMARY KEY(draft_id,component_sku_id),
  FOREIGN KEY(draft_id,custody_id) REFERENCES wms_assembly_bom_drafts(id,custody_id),
  FOREIGN KEY(component_sku_id,custody_id) REFERENCES wms_skus(id,custody_id)
);
CREATE TABLE wms_assembly_bom_checks (
  draft_id uuid NOT NULL,custody_id uuid NOT NULL,
  check_code text NOT NULL CHECK(check_code ~ '^[a-z][a-z0-9_]{0,47}$'),
  PRIMARY KEY(draft_id,check_code),
  FOREIGN KEY(draft_id,custody_id) REFERENCES wms_assembly_bom_drafts(id,custody_id)
);
CREATE TABLE wms_assembly_bom_approvals (
  draft_id uuid PRIMARY KEY,custody_id uuid NOT NULL,
  approved_by uuid NOT NULL REFERENCES users(id),
  version integer NOT NULL CHECK(version>0),
  approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(draft_id,custody_id) REFERENCES wms_assembly_bom_drafts(id,custody_id)
);
CREATE FUNCTION wms_guard_assembly_draft() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF NOT wms_lock_assembly_bom(NEW.custody_id,NEW.authored_by,NEW.country,NEW.actor_mode,'draft')
  THEN RAISE EXCEPTION 'assembly scope' USING ERRCODE='23514'; END IF;
  IF NOT wms_lock_assembly_sku(NEW.custody_id,NEW.output_sku_id) THEN RAISE EXCEPTION 'inactive output SKU' USING ERRCODE='23514'; END IF;
  NEW.created_at:=clock_timestamp();
  RETURN NEW;
END $$;
CREATE FUNCTION wms_guard_assembly_bom_child() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE d wms_assembly_bom_drafts%ROWTYPE;
BEGIN
  SELECT * INTO STRICT d FROM wms_assembly_bom_drafts WHERE id=NEW.draft_id AND custody_id=NEW.custody_id;
  IF NOT wms_lock_assembly_bom(d.custody_id,d.authored_by,d.country,d.actor_mode,'draft')
  THEN RAISE EXCEPTION 'assembly scope' USING ERRCODE='23514'; END IF;
  -- New statement snapshot AFTER waiting for the custody lock. Combining the
  -- lock and EXISTS in one expression can admit a late child after approval.
  IF EXISTS(SELECT 1 FROM wms_assembly_bom_approvals WHERE draft_id=d.id)
  THEN RAISE EXCEPTION 'assembly draft sealed' USING ERRCODE='23514'; END IF;
  IF TG_TABLE_NAME='wms_assembly_bom_components' THEN
    IF NEW.component_sku_id=d.output_sku_id OR NOT wms_lock_assembly_sku(d.custody_id,NEW.component_sku_id) THEN RAISE EXCEPTION 'circular BOM' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE FUNCTION wms_guard_assembly_bom_approval() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE d wms_assembly_bom_drafts%ROWTYPE;
BEGIN
  SELECT * INTO STRICT d FROM wms_assembly_bom_drafts WHERE id=NEW.draft_id AND custody_id=NEW.custody_id;
  IF d.authored_by=NEW.approved_by
    OR NOT wms_lock_assembly_bom(d.custody_id,d.authored_by,d.country,d.actor_mode,'draft')
    OR NOT wms_lock_assembly_bom(d.custody_id,NEW.approved_by,d.country,'operator','approve')
  THEN RAISE EXCEPTION 'assembly approval denied' USING ERRCODE='23514'; END IF;
  IF NEW.version<>(SELECT coalesce(max(a.version),0)+1 FROM wms_assembly_bom_approvals a
      JOIN wms_assembly_bom_drafts prior_draft ON prior_draft.id=a.draft_id
      WHERE prior_draft.custody_id=d.custody_id AND prior_draft.output_sku_id=d.output_sku_id)
    OR NOT EXISTS(SELECT 1 FROM wms_assembly_bom_components WHERE draft_id=d.id)
    OR NOT EXISTS(SELECT 1 FROM wms_assembly_bom_checks WHERE draft_id=d.id)
  THEN RAISE EXCEPTION 'assembly approval denied' USING ERRCODE='23514'; END IF;
  IF NOT wms_lock_assembly_sku(d.custody_id,d.output_sku_id) OR EXISTS(SELECT 1 FROM wms_assembly_bom_components
    WHERE draft_id=d.id AND NOT wms_lock_assembly_sku(d.custody_id,component_sku_id))
  THEN RAISE EXCEPTION 'inactive BOM SKU' USING ERRCODE='23514'; END IF;
  -- Conservative DAG: any previously approved version may still be in use.
  -- UNION (not UNION ALL) terminates even if historical data has a cycle.
  IF EXISTS(WITH RECURSIVE edges AS (
    SELECT bd.output_sku_id AS output,bc.component_sku_id AS component
      FROM wms_assembly_bom_components bc JOIN wms_assembly_bom_drafts bd ON bd.id=bc.draft_id
      JOIN wms_assembly_bom_approvals ba ON ba.draft_id=bd.id WHERE bd.custody_id=d.custody_id
    UNION SELECT d.output_sku_id,component_sku_id FROM wms_assembly_bom_components WHERE draft_id=d.id
  ), reachable(sku) AS (
    SELECT component FROM edges WHERE output=d.output_sku_id
    UNION SELECT e.component FROM edges e JOIN reachable r ON r.sku=e.output
  ) SELECT 1 FROM reachable WHERE sku=d.output_sku_id)
  THEN RAISE EXCEPTION 'circular BOM lineage' USING ERRCODE='23514'; END IF;
  NEW.approved_at:=clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER wms_assembly_draft_guard BEFORE INSERT ON wms_assembly_bom_drafts FOR EACH ROW EXECUTE FUNCTION wms_guard_assembly_draft();
CREATE TRIGGER wms_assembly_components_guard BEFORE INSERT ON wms_assembly_bom_components FOR EACH ROW EXECUTE FUNCTION wms_guard_assembly_bom_child();
CREATE TRIGGER wms_assembly_checks_guard BEFORE INSERT ON wms_assembly_bom_checks FOR EACH ROW EXECUTE FUNCTION wms_guard_assembly_bom_child();
CREATE TRIGGER wms_assembly_approval_guard BEFORE INSERT ON wms_assembly_bom_approvals FOR EACH ROW EXECUTE FUNCTION wms_guard_assembly_bom_approval();
DO $$ DECLARE tbl text; routine regprocedure; BEGIN
  FOREACH tbl IN ARRAY ARRAY['wms_assembly_bom_drafts','wms_assembly_bom_components','wms_assembly_bom_checks','wms_assembly_bom_approvals']
  LOOP EXECUTE format('CREATE TRIGGER immutable_assembly_bom BEFORE UPDATE OR DELETE OR TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable()',tbl); END LOOP;
  FOREACH routine IN ARRAY ARRAY['wms_guard_assembly_draft()','wms_guard_assembly_bom_child()','wms_guard_assembly_bom_approval()']::regprocedure[]
  LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',routine); END LOOP;
END $$;

-- Source: server/staging/wms/assembly-plan.sql
-- STAGED ONLY: durable proposal, NOT a stock reservation, issue, assembly
-- output, QA release, or billing event. No database grants or mounted routes.
-- Apply after capacity contracts and assembly-bom.sql in a disposable DB.
ALTER TABLE wms_assembly_grants ADD COLUMN can_plan_batch boolean NOT NULL DEFAULT false;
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
        WHEN 'plan' THEN can_plan_batch ELSE false END FOR SHARE;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION wms_lock_assembly_bom(uuid,uuid,text,text,text) FROM PUBLIC;

ALTER TABLE wms_capacity_reservations ADD UNIQUE(id,custody_id);
CREATE TABLE wms_assembly_plans (
  id uuid PRIMARY KEY,
  custody_id uuid NOT NULL,
  bom_draft_id uuid NOT NULL,
  workstation_reservation_id uuid NOT NULL,
  batch_count bigint NOT NULL CHECK(batch_count>0),
  output_units bigint NOT NULL CHECK(output_units>0),
  actor_id uuid NOT NULL REFERENCES users(id),
  country text NOT NULL CHECK(country ~ '^[A-Z]{2}$'),
  request_digest bytea NOT NULL CHECK(octet_length(request_digest)=32),
  fingerprint bytea NOT NULL CHECK(octet_length(fingerprint)=32),
  planned_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(bom_draft_id,custody_id) REFERENCES wms_assembly_bom_drafts(id,custody_id),
  FOREIGN KEY(bom_draft_id) REFERENCES wms_assembly_bom_approvals(draft_id),
  FOREIGN KEY(workstation_reservation_id,custody_id) REFERENCES wms_capacity_reservations(id,custody_id),
  UNIQUE(custody_id,request_digest),UNIQUE(id,custody_id)
);
CREATE TABLE wms_assembly_plan_inputs (
  plan_id uuid NOT NULL,custody_id uuid NOT NULL,
  line_id uuid NOT NULL,lpn_id uuid NOT NULL,sku_id uuid NOT NULL,
  position_event uuid NOT NULL REFERENCES wms_movements(id),
  units bigint NOT NULL CHECK(units>0),
  PRIMARY KEY(plan_id,line_id),
  FOREIGN KEY(plan_id,custody_id) REFERENCES wms_assembly_plans(id,custody_id),
  FOREIGN KEY(line_id,lpn_id,custody_id) REFERENCES wms_receipt_lines(id,lpn_id,custody_id),
  FOREIGN KEY(sku_id,custody_id) REFERENCES wms_skus(id,custody_id)
);
CREATE TABLE wms_assembly_plan_seals (
  plan_id uuid PRIMARY KEY,custody_id uuid NOT NULL,
  sealed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(plan_id,custody_id) REFERENCES wms_assembly_plans(id,custody_id),
  UNIQUE(plan_id,custody_id)
);
ALTER TABLE wms_assembly_plans ADD FOREIGN KEY(id,custody_id)
  REFERENCES wms_assembly_plan_seals(plan_id,custody_id) DEFERRABLE INITIALLY DEFERRED;

CREATE FUNCTION wms_check_assembly_plan_header() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE recipe wms_assembly_bom_drafts%ROWTYPE;
BEGIN
  IF NOT wms_lock_assembly_bom(NEW.custody_id,NEW.actor_id,NEW.country,'merchant','plan')
  THEN RAISE EXCEPTION 'assembly planning authority' USING ERRCODE='23514'; END IF;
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
CREATE FUNCTION wms_check_assembly_plan_input() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE plan wms_assembly_plans%ROWTYPE;
BEGIN
  SELECT * INTO STRICT plan FROM wms_assembly_plans WHERE id=NEW.plan_id AND custody_id=NEW.custody_id;
  IF NOT wms_lock_assembly_bom(plan.custody_id,plan.actor_id,plan.country,'merchant','plan')
  THEN RAISE EXCEPTION 'assembly planning authority' USING ERRCODE='23514'; END IF;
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
CREATE FUNCTION wms_check_assembly_plan_seal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE plan wms_assembly_plans%ROWTYPE;
BEGIN
  SELECT * INTO STRICT plan FROM wms_assembly_plans WHERE id=NEW.plan_id AND custody_id=NEW.custody_id;
  IF NOT wms_lock_assembly_bom(plan.custody_id,plan.actor_id,plan.country,'merchant','plan')
  THEN RAISE EXCEPTION 'assembly planning authority' USING ERRCODE='23514'; END IF;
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
CREATE TRIGGER wms_assembly_plan_guard BEFORE INSERT ON wms_assembly_plans FOR EACH ROW EXECUTE FUNCTION wms_check_assembly_plan_header();
CREATE TRIGGER wms_assembly_input_guard BEFORE INSERT ON wms_assembly_plan_inputs FOR EACH ROW EXECUTE FUNCTION wms_check_assembly_plan_input();
CREATE TRIGGER wms_assembly_plan_seal_guard BEFORE INSERT ON wms_assembly_plan_seals FOR EACH ROW EXECUTE FUNCTION wms_check_assembly_plan_seal();
DO $$ DECLARE tbl text;fn regprocedure;BEGIN
  FOREACH tbl IN ARRAY ARRAY['wms_assembly_plans','wms_assembly_plan_inputs','wms_assembly_plan_seals']
  LOOP EXECUTE format('CREATE TRIGGER immutable_assembly_plan BEFORE UPDATE OR DELETE OR TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable()',tbl);END LOOP;
  FOREACH fn IN ARRAY ARRAY['wms_check_assembly_plan_header()','wms_check_assembly_plan_input()','wms_check_assembly_plan_seal()']::regprocedure[]
  LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',fn);END LOOP;
END $$;
