-- Additive activation-candidate schema; no grants, login, seed, money or feature activation.
-- Retains the reviewed staged constraint and transition definitions verbatim (outer transactions removed).

-- Source: server/staging/wms/assembly-output.sql
-- STAGED ONLY: registered manufacturing output is a new canonical LPN
-- with explicit assembly origin, not a supplier ASN or inbound receipt.
-- It begins in quarantine. No stock availability, QA approval or charges.
ALTER TABLE wms_assembly_grants ADD COLUMN can_record_output boolean NOT NULL DEFAULT false,
  ADD CHECK(NOT can_record_output OR actor_mode='operator');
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
        WHEN 'plan' THEN can_plan_batch WHEN 'issue' THEN can_issue_batch
        WHEN 'output' THEN can_record_output ELSE false END FOR SHARE;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION wms_lock_assembly_bom(uuid,uuid,text,text,text) FROM PUBLIC;
CREATE TABLE wms_assembly_outputs (
  plan_id uuid PRIMARY KEY,custody_id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES users(id),lpn_id uuid NOT NULL UNIQUE,
  operation_id uuid NOT NULL UNIQUE,
  fingerprint bytea NOT NULL CHECK(octet_length(fingerprint)=32),
  kind text GENERATED ALWAYS AS ('assembly_output'::text) STORED,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(plan_id,custody_id) REFERENCES wms_assembly_issue_seals(plan_id,custody_id),
  FOREIGN KEY(lpn_id,custody_id) REFERENCES wms_lpns(id,custody_id) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY(operation_id,custody_id,kind) REFERENCES wms_operations(id,custody_id,kind) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY(operation_id,custody_id,lpn_id,kind) REFERENCES wms_movements(id,custody_id,lpn_id,kind) DEFERRABLE INITIALLY DEFERRED,
  UNIQUE(plan_id,custody_id)
);
-- Retain the existing receipt foreign keys and historical values. Removing
-- a stored constant generation expression preserves the existing values;
-- default 'receive' preserves old callers. New assembly origins are explicit.
ALTER TABLE wms_lpns ALTER COLUMN receipt_kind DROP EXPRESSION,
  ALTER COLUMN receipt_kind SET DEFAULT 'receive', ALTER COLUMN receipt_kind SET NOT NULL,
  ADD COLUMN assembly_plan_id uuid,
  ADD FOREIGN KEY(assembly_plan_id,custody_id) REFERENCES wms_assembly_outputs(plan_id,custody_id),
  ADD CHECK((receipt_kind='receive' AND assembly_plan_id IS NULL) OR
    (receipt_kind='assembly_output' AND assembly_plan_id IS NOT NULL AND asn_id IS NULL));
ALTER TABLE wms_receipt_lines ALTER COLUMN kind DROP EXPRESSION,
  ALTER COLUMN kind SET DEFAULT 'receive',ALTER COLUMN kind SET NOT NULL,
  ADD COLUMN assembly_plan_id uuid,
  ADD FOREIGN KEY(assembly_plan_id,custody_id) REFERENCES wms_assembly_outputs(plan_id,custody_id),
  ADD CHECK((kind='receive' AND assembly_plan_id IS NULL) OR (kind='assembly_output' AND assembly_plan_id IS NOT NULL));
ALTER TABLE wms_operations DROP CONSTRAINT wms_operations_kind_check,
  ADD CONSTRAINT wms_operations_kind_check CHECK (kind IN
    ('zone','bin','sku','receive','putaway','transfer','reserve','unreserve','pick','adjust','ship',
     'asn','reconcile','policy','inspect','hold','release','count','observe','cancel_count',
     'out_import','out_wave','out_pick','out_pack','out_stage','out_ship','out_cancel','pack','stage','assembly_issue','assembly_output'));

ALTER TABLE wms_movements DROP CONSTRAINT wms_movements_kind_check,
  ADD CONSTRAINT wms_movements_kind_check CHECK (kind IN
    ('receive','putaway','transfer','reserve','unreserve','pick','adjust','ship','inspect','hold','release','pack','stage','assembly_issue','assembly_output'));
-- Replace only the original receipt/source checks, which were unnamed.
DO $$ DECLARE old_name text; n integer; BEGIN
  SELECT min(conname),count(*) INTO old_name,n FROM pg_constraint WHERE conrelid='wms_operations'::regclass
    AND contype='c' AND pg_get_constraintdef(oid) LIKE '%kind%receive%receipt_ref IS NOT NULL%';
  IF n<>1 THEN RAISE EXCEPTION 'unknown operation receipt constraint';END IF;
  EXECUTE format('ALTER TABLE wms_operations DROP CONSTRAINT %I',old_name);
  SELECT min(conname),count(*) INTO old_name,n FROM pg_constraint WHERE conrelid='wms_movements'::regclass
    AND contype='c' AND pg_get_constraintdef(oid) LIKE '%kind%receive%source_bin IS NULL%';
  IF n<>1 THEN RAISE EXCEPTION 'unknown movement source constraint';END IF;
  EXECUTE format('ALTER TABLE wms_movements DROP CONSTRAINT %I',old_name);
END $$;
ALTER TABLE wms_operations ADD CHECK ((kind IN ('receive','assembly_output'))=(receipt_ref IS NOT NULL));
ALTER TABLE wms_movements ADD CHECK ((kind IN ('receive','assembly_output'))=(source_bin IS NULL));
CREATE OR REPLACE VIEW wms_lpn_positions AS
  SELECT DISTINCT ON (custody_id,lpn_id) custody_id,lpn_id,
    CASE WHEN kind='ship' THEN source_bin ELSE destination_bin END AS bin_id,id AS position_event
    FROM wms_movements WHERE kind IN ('receive','putaway','transfer','hold','release','inspect','adjust','ship','assembly_issue','assembly_output')
    ORDER BY custody_id,lpn_id,seq DESC;
CREATE OR REPLACE VIEW wms_inventory_ledger AS
  SELECT m.id,m.seq,m.custody_id,m.lpn_id,m.kind,m.source_bin,m.destination_bin,m.reason,
    o.created_at,o.actor_id,o.receipt_ref,l.id AS line_id,l.sku_id,l.lot,l.serial,l.expires_on,
    CASE WHEN m.kind IN ('receive','assembly_output') THEN l.book_delta WHEN m.kind='ship' THEN -m.ship_units WHEN m.kind='assembly_issue' THEN -m.assembly_units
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


DROP TRIGGER wms_check_movement ON wms_movements;
CREATE TRIGGER wms_check_movement BEFORE INSERT ON wms_movements FOR EACH ROW
  WHEN (NEW.kind NOT IN ('inspect','hold','release','adjust','pick','pack','stage','ship','assembly_issue','assembly_output'))
  EXECUTE FUNCTION wms_guard_movement();
CREATE FUNCTION wms_check_assembly_output_header() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE plan wms_assembly_plans%ROWTYPE;sku uuid;
BEGIN
  SELECT * INTO STRICT plan FROM wms_assembly_plans WHERE id=NEW.plan_id AND custody_id=NEW.custody_id;
  IF NOT wms_lock_assembly_bom(plan.custody_id,NEW.actor_id,plan.country,'operator','output')
    OR NOT wms_lock_assembly_bom(plan.custody_id,plan.actor_id,plan.country,'merchant','plan')
  THEN RAISE EXCEPTION 'assembly output authority' USING ERRCODE='23514'; END IF;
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
CREATE FUNCTION wms_check_assembly_output_lpn() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF NEW.receipt_kind='assembly_output' AND NOT EXISTS(
    SELECT 1 FROM wms_assembly_outputs o WHERE o.plan_id=NEW.assembly_plan_id AND o.custody_id=NEW.custody_id AND o.lpn_id=NEW.id AND o.operation_id=NEW.receipt_id)
  THEN RAISE EXCEPTION 'assembly output LPN mismatch' USING ERRCODE='23514';END IF;
  RETURN NEW;
END $$;
CREATE FUNCTION wms_check_assembly_output_line() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE source wms_lpns%ROWTYPE; target_sku uuid;
BEGIN
  SELECT * INTO STRICT source FROM wms_lpns WHERE id=NEW.lpn_id AND custody_id=NEW.custody_id;
  IF source.receipt_kind IS DISTINCT FROM NEW.kind OR source.assembly_plan_id IS DISTINCT FROM NEW.assembly_plan_id
    OR source.receipt_id<>NEW.operation_id THEN RAISE EXCEPTION 'output origin mismatch' USING ERRCODE='23514';END IF;
  IF NEW.kind='assembly_output' THEN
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
CREATE FUNCTION wms_check_assembly_output_movement() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE output wms_assembly_outputs%ROWTYPE;plan wms_assembly_plans%ROWTYPE;policy wms_policies%ROWTYPE;
BEGIN
  SELECT * INTO STRICT output FROM wms_assembly_outputs WHERE operation_id=NEW.id AND lpn_id=NEW.lpn_id AND custody_id=NEW.custody_id;
  SELECT * INTO STRICT plan FROM wms_assembly_plans WHERE id=output.plan_id AND custody_id=output.custody_id;
  IF NOT wms_lock_assembly_bom(plan.custody_id,output.actor_id,plan.country,'operator','output')
  THEN RAISE EXCEPTION 'assembly output authority' USING ERRCODE='23514';END IF;
  SELECT pol.* INTO STRICT policy FROM wms_lpns l JOIN wms_policies pol ON pol.custody_id=l.custody_id AND pol.version=l.policy_version
    WHERE l.id=NEW.lpn_id AND l.custody_id=NEW.custody_id AND l.receipt_kind='assembly_output' AND l.assembly_plan_id=plan.id;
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
-- Until the separate independent QA release command is implemented, the
-- manufacturing LPN cannot leave quarantine via ordinary floor commands.
CREATE FUNCTION wms_block_unreviewed_output() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF NEW.kind<>'assembly_output' AND EXISTS(SELECT 1 FROM wms_lpns WHERE id=NEW.lpn_id
    AND custody_id=NEW.custody_id AND receipt_kind='assembly_output')
  THEN RAISE EXCEPTION 'manufactured lot awaiting independent QA' USING ERRCODE='23514';END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER wms_assembly_output_header_guard BEFORE INSERT ON wms_assembly_outputs FOR EACH ROW EXECUTE FUNCTION wms_check_assembly_output_header();
CREATE TRIGGER wms_assembly_output_lpn_guard BEFORE INSERT ON wms_lpns FOR EACH ROW EXECUTE FUNCTION wms_check_assembly_output_lpn();
CREATE TRIGGER wms_assembly_output_line_guard BEFORE INSERT ON wms_receipt_lines FOR EACH ROW EXECUTE FUNCTION wms_check_assembly_output_line();
CREATE TRIGGER wms_assembly_output_movement_guard BEFORE INSERT ON wms_movements FOR EACH ROW WHEN(NEW.kind='assembly_output') EXECUTE FUNCTION wms_check_assembly_output_movement();
CREATE TRIGGER wms_assembly_output_quarantine_guard BEFORE INSERT ON wms_movements FOR EACH ROW EXECUTE FUNCTION wms_block_unreviewed_output();
CREATE TRIGGER immutable_assembly_output BEFORE UPDATE OR DELETE OR TRUNCATE ON wms_assembly_outputs FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();
DO $$ DECLARE fn regprocedure;BEGIN
  FOREACH fn IN ARRAY ARRAY['wms_check_assembly_output_header()','wms_check_assembly_output_lpn()','wms_check_assembly_output_line()','wms_check_assembly_output_movement()','wms_block_unreviewed_output()']::regprocedure[]
  LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',fn);END LOOP;
END $$;
