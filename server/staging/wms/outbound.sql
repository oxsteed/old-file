-- STAGED ONLY. After physical-custody.sql and floor-flows.sql. No grants,
-- seeds, migration slot, queue publication or commercial-order linkage.
BEGIN;
ALTER TABLE wms_bins DROP CONSTRAINT wms_bins_bucket_check,
  ADD CONSTRAINT wms_bins_bucket_check CHECK (bucket IN ('receiving','stock','quarantine','staging'));
ALTER TABLE wms_operations DROP CONSTRAINT wms_operations_kind_check,
  ADD CONSTRAINT wms_operations_kind_check CHECK (kind IN
    ('zone','bin','sku','receive','putaway','transfer','reserve','unreserve','pick','adjust','ship',
     'asn','reconcile','policy','inspect','hold','release','count','observe','cancel_count',
     'out_import','out_wave','out_pick','out_pack','out_stage','out_ship','out_cancel','pack','stage'));

-- No assignment is implicitly privileged. Revoking it removes its narrower
-- privileges. The existing wms_lock_scope runs first on every write.
CREATE TABLE wms_dispatch_grants (
  custody_id uuid NOT NULL, user_id uuid NOT NULL,
  can_plan boolean NOT NULL DEFAULT false,
  can_pick boolean NOT NULL DEFAULT false,
  can_ship boolean NOT NULL DEFAULT false,
  PRIMARY KEY(custody_id,user_id),
  FOREIGN KEY(custody_id,user_id) REFERENCES wms_assignments(custody_id,user_id) ON DELETE CASCADE
);
CREATE FUNCTION wms_lock_dispatch(scope_id uuid, operator_id uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  PERFORM 1 FROM wms_dispatch_grants WHERE custody_id=$1 AND user_id=$2 FOR SHARE;
  RETURN FOUND;
END $$;

CREATE TABLE wms_out_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), custody_id uuid NOT NULL,
  import_id uuid NOT NULL, code wms_code NOT NULL, policy_version integer NOT NULL,
  line_count smallint NOT NULL CHECK(line_count BETWEEN 1 AND 50),
  FOREIGN KEY(import_id,custody_id) REFERENCES wms_operations(id,custody_id),
  FOREIGN KEY(custody_id,policy_version) REFERENCES wms_policies(custody_id,version),
  UNIQUE(custody_id,code), UNIQUE(id,custody_id)
);
CREATE TABLE wms_out_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), custody_id uuid NOT NULL,
  order_id uuid NOT NULL, sku_id uuid NOT NULL, units bigint NOT NULL CHECK(units>0),
  lot wms_code, serial wms_code, CHECK(serial IS NULL OR units=1),
  FOREIGN KEY(order_id,custody_id) REFERENCES wms_out_orders(id,custody_id),
  FOREIGN KEY(sku_id,custody_id) REFERENCES wms_skus(id,custody_id),
  UNIQUE(id,order_id,custody_id)
);
CREATE UNIQUE INDEX wms_out_identity ON wms_out_lines(order_id,sku_id,coalesce(lot::text,''),coalesce(serial::text,''));
CREATE UNIQUE INDEX wms_out_serial ON wms_out_lines(order_id,serial) WHERE serial IS NOT NULL;
CREATE TABLE wms_waves (
  id uuid PRIMARY KEY, custody_id uuid NOT NULL, code wms_code NOT NULL,
  FOREIGN KEY(id,custody_id) REFERENCES wms_operations(id,custody_id),
  UNIQUE(custody_id,code), UNIQUE(id,custody_id)
);
CREATE TABLE wms_out_steps (
  order_id uuid NOT NULL, custody_id uuid NOT NULL, command_id uuid NOT NULL,
  phase text NOT NULL CHECK(phase IN ('allocated','packed','staged','shipped','cancelled')),
  package_code wms_code, stage_bin uuid, reason text,
  CHECK ((phase='packed')=(package_code IS NOT NULL)),
  CHECK ((phase='staged')=(stage_bin IS NOT NULL)),
  CHECK ((phase='cancelled')=(reason IS NOT NULL)),
  CHECK (reason IN ('duplicate','withdrawn','shortage')),
  PRIMARY KEY(order_id,phase), UNIQUE(custody_id,package_code),
  FOREIGN KEY(order_id,custody_id) REFERENCES wms_out_orders(id,custody_id),
  FOREIGN KEY(command_id,custody_id) REFERENCES wms_operations(id,custody_id),
  FOREIGN KEY(stage_bin,custody_id) REFERENCES wms_bins(id,custody_id)
);
-- Each task identifies exactly one canonical reserve event. Its quantity,
-- source LPN and trace identifiers come from the ledger and receipt line.
CREATE TABLE wms_pick_tasks (
  id uuid PRIMARY KEY, custody_id uuid NOT NULL, wave_id uuid NOT NULL,
  order_id uuid NOT NULL, order_line uuid NOT NULL,
  receipt_line uuid NOT NULL, lpn_id uuid NOT NULL, bin_id uuid NOT NULL,
  reserve_kind text GENERATED ALWAYS AS ('reserve'::text) STORED,
  FOREIGN KEY(wave_id,custody_id) REFERENCES wms_waves(id,custody_id),
  FOREIGN KEY(order_line,order_id,custody_id) REFERENCES wms_out_lines(id,order_id,custody_id),
  FOREIGN KEY(receipt_line,lpn_id,custody_id) REFERENCES wms_receipt_lines(id,lpn_id,custody_id),
  FOREIGN KEY(bin_id,custody_id) REFERENCES wms_bins(id,custody_id),
  FOREIGN KEY(id,custody_id,lpn_id,reserve_kind) REFERENCES wms_movements(id,custody_id,lpn_id,kind)
    DEFERRABLE INITIALLY DEFERRED,
  UNIQUE(id,custody_id,lpn_id,receipt_line), UNIQUE(order_line,receipt_line)
);
CREATE INDEX wms_wave_path ON wms_pick_tasks(custody_id,wave_id,bin_id);
CREATE INDEX wms_tasks_by_order ON wms_pick_tasks(custody_id,order_id);
CREATE INDEX wms_tasks_by_line ON wms_pick_tasks(receipt_line);
ALTER TABLE wms_movements DROP CONSTRAINT wms_movements_kind_check,
  ADD CONSTRAINT wms_movements_kind_check CHECK (kind IN
    ('receive','putaway','transfer','reserve','unreserve','pick','adjust','ship','inspect','hold','release','pack','stage')),
  ADD COLUMN task_id uuid, ADD COLUMN command_id uuid, ADD COLUMN dispatch_line uuid,
  ADD COLUMN ship_units bigint,
  ADD FOREIGN KEY(command_id,custody_id) REFERENCES wms_operations(id,custody_id),
  ADD FOREIGN KEY(task_id,custody_id,lpn_id,dispatch_line)
    REFERENCES wms_pick_tasks(id,custody_id,lpn_id,receipt_line),
  ADD CHECK ((task_id IS NULL)=(command_id IS NULL) AND (task_id IS NULL)=(dispatch_line IS NULL)),
  ADD CHECK (CASE WHEN kind IN ('reserve','unreserve') THEN task_id IS NULL OR line_id=dispatch_line
    WHEN kind IN ('pick','pack','stage','ship') THEN task_id IS NOT NULL ELSE task_id IS NULL END),
  ADD CHECK ((kind='ship')=(ship_units IS NOT NULL) AND (ship_units IS NULL OR ship_units>0));
CREATE UNIQUE INDEX wms_task_once ON wms_movements(task_id,kind) WHERE task_id IS NOT NULL;
CREATE INDEX wms_out_book ON wms_movements(dispatch_line) WHERE kind='ship';

-- The source LPN stays in its original bin during split fulfillment. The
-- shipment advances its stale-scan token. Only the shipped portion leaves book.
CREATE OR REPLACE VIEW wms_lpn_positions AS
  SELECT DISTINCT ON (custody_id,lpn_id) custody_id,lpn_id,
    CASE WHEN kind='ship' THEN source_bin ELSE destination_bin END AS bin_id,id AS position_event
    FROM wms_movements WHERE kind IN ('receive','putaway','transfer','hold','release','inspect','adjust','ship')
    ORDER BY custody_id,lpn_id,seq DESC;
CREATE OR REPLACE VIEW wms_inventory_ledger AS
  SELECT m.id,m.seq,m.custody_id,m.lpn_id,m.kind,m.source_bin,m.destination_bin,m.reason,
    o.created_at,o.actor_id,o.receipt_ref,l.id AS line_id,l.sku_id,l.lot,l.serial,l.expires_on,
    CASE WHEN m.kind='receive' THEN l.book_delta WHEN m.kind='ship' THEN -m.ship_units
      ELSE coalesce(m.adjustment_delta,0) END AS book_delta,
    m.reserve_delta,m.temperature_c,m.count_id,m.task_id,m.command_id
  FROM wms_movements m JOIN wms_operations o ON o.id=m.id
  JOIN wms_receipt_lines l ON l.lpn_id=m.lpn_id AND l.custody_id=m.custody_id
    AND (coalesce(m.line_id,m.adjustment_line,m.dispatch_line) IS NULL
      OR coalesce(m.line_id,m.adjustment_line,m.dispatch_line)=l.id);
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
      -coalesce((SELECT sum(m.ship_units) FROM wms_movements m WHERE m.dispatch_line=l.id AND m.kind='ship'),0))::bigint AS on_hand) q;

CREATE VIEW wms_out_status AS
  SELECT o.*,a.command_id wave_id,w.code wave_code,p.package_code,s.stage_bin,
    CASE WHEN x.order_id IS NOT NULL THEN 'cancelled'
      WHEN h.order_id IS NOT NULL THEN 'shipped'
      WHEN s.order_id IS NOT NULL THEN 'staged'
      WHEN p.order_id IS NOT NULL THEN 'packed'
      WHEN a.order_id IS NULL THEN 'new'
      WHEN z.picked=0 THEN 'allocated'
      WHEN z.picked=z.tasks THEN 'picked'
      ELSE 'picking' END AS state
  FROM wms_out_orders o
  LEFT JOIN wms_out_steps a ON a.order_id=o.id AND a.phase='allocated'
  LEFT JOIN wms_waves w ON w.id=a.command_id
  LEFT JOIN wms_out_steps p ON p.order_id=o.id AND p.phase='packed'
  LEFT JOIN wms_out_steps s ON s.order_id=o.id AND s.phase='staged'
  LEFT JOIN wms_out_steps h ON h.order_id=o.id AND h.phase='shipped'
  LEFT JOIN wms_out_steps x ON x.order_id=o.id AND x.phase='cancelled'
  CROSS JOIN LATERAL (SELECT count(*) tasks,count(pick.id) picked FROM wms_pick_tasks t
    LEFT JOIN wms_movements pick ON pick.task_id=t.id AND pick.kind='pick'
    WHERE t.order_id=o.id AND t.custody_id=o.custody_id) z;

CREATE VIEW wms_next_pick AS
  SELECT DISTINCT ON (t.custody_id,t.wave_id) t.*,m.reserve_delta units,
    o.code order_code, l.code lpn, i.barcode,i.base_uom,r.lot,r.serial,r.expires_on,
    concat_ws('|',b.zone_code,b.aisle,b.rack,b.level_code,b.code) AS path,p.min_c,p.max_c
  FROM wms_pick_tasks t
  JOIN wms_movements m ON m.id=t.id
  JOIN wms_out_orders o ON o.id=t.order_id
  JOIN wms_lpns l ON l.id=t.lpn_id
  JOIN wms_policies p ON p.custody_id=l.custody_id AND p.version=l.policy_version
  JOIN wms_receipt_lines r ON r.id=t.receipt_line
  JOIN wms_custody_items i ON i.id=r.sku_id
  JOIN wms_bins b ON b.id=t.bin_id
  WHERE NOT EXISTS (SELECT 1 FROM wms_movements done WHERE done.task_id=t.id AND done.kind IN ('pick','unreserve'))
  ORDER BY t.custody_id,t.wave_id,b.zone_code,b.aisle,b.rack,b.level_code,b.code,l.code,i.barcode,o.code,t.id;

-- Eligibility is checked again at execution, even for already-held units.
-- The service also locks the current merchant variant before dispatch.
CREATE VIEW wms_out_stock AS
  SELECT b.*,received.seq AS received_seq,pol.min_c,pol.max_c,pol.cold_chain,loc.fast_pick,loc.zone_id
  FROM wms_line_balances b JOIN wms_lpns l ON l.id=b.lpn_id
  JOIN wms_movements received ON received.id=l.receipt_id
  JOIN wms_policies pol ON pol.custody_id=l.custody_id AND pol.version=l.policy_version
  JOIN wms_bins loc ON loc.id=b.bin_id JOIN warehouses w ON w.id=loc.warehouse_id
  WHERE b.bucket='stock' AND w.is_active
    AND (NOT pol.cold_chain OR (w.is_cold_storage AND loc.cold_chain))
    AND (pol.min_c IS NULL OR (loc.min_c<=pol.min_c AND loc.max_c>=pol.max_c))
    AND (pol.stock_zone IS NULL OR loc.zone_id=pol.stock_zone)
    AND (NOT pol.require_lot OR b.lot IS NOT NULL)
    AND (pol.minimum_days IS NULL OR b.expires_on IS NOT NULL)
    AND (b.expires_on IS NULL OR b.expires_on>=(current_timestamp AT TIME ZONE 'UTC')::date+greatest(pol.minimum_days,1))
    AND NOT EXISTS (SELECT 1 FROM wms_count_status c WHERE c.custody_id=b.custody_id
      AND c.lpn_id=b.lpn_id AND c.status IN ('counting','variance'));

-- Apply the order's pinned restrictions as well as the original receipt's.
-- A less restrictive receipt cannot retroactively prove colder handling.
CREATE VIEW wms_dispatch_candidates AS
  SELECT s.*,p.version AS dispatch_policy FROM wms_out_stock s
  JOIN wms_policies p ON p.custody_id=s.custody_id
  WHERE (NOT p.cold_chain OR s.cold_chain)
    AND (p.min_c IS NULL OR (s.min_c>=p.min_c AND s.max_c<=p.max_c))
    AND (p.stock_zone IS NULL OR s.zone_id=p.stock_zone)
    AND (NOT p.require_lot OR s.lot IS NOT NULL)
    AND (p.minimum_days IS NULL OR s.expires_on>=(current_timestamp AT TIME ZONE 'UTC')::date+greatest(p.minimum_days,1));

-- Phase 1 still validates reserve and unreserve. Phase 2 checks assignment,
-- source, current position, frozen counts and physical history for every row.
DROP TRIGGER wms_check_movement ON wms_movements;
CREATE TRIGGER wms_check_movement BEFORE INSERT ON wms_movements FOR EACH ROW
  WHEN (NEW.kind NOT IN ('inspect','hold','release','adjust','pick','pack','stage','ship'))
  EXECUTE FUNCTION wms_guard_movement();

CREATE FUNCTION wms_dispatch_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  task wms_pick_tasks%ROWTYPE;
  stock wms_dispatch_candidates%ROWTYPE;
  command text;
  reserved bigint;
  action text;
  stage uuid;
BEGIN
  IF NEW.kind='adjust' AND (EXISTS (
      SELECT 1 FROM wms_pick_tasks t WHERE t.receipt_line=NEW.adjustment_line
        AND NOT EXISTS (SELECT 1 FROM wms_movements u WHERE u.reservation_id=t.id))
    OR EXISTS (SELECT 1 FROM wms_movements m JOIN wms_receipt_lines r ON r.id=m.dispatch_line
      WHERE m.kind='ship' AND m.dispatch_line=NEW.adjustment_line AND r.serial IS NOT NULL)) THEN
    RAISE EXCEPTION 'dispatch commitment' USING ERRCODE='23514';
  END IF;
  IF NEW.task_id IS NULL THEN
    IF NEW.kind='reserve' AND EXISTS (SELECT 1 FROM wms_pick_tasks WHERE id=NEW.id) THEN
      RAISE EXCEPTION 'missing dispatch task' USING ERRCODE='23514';
    END IF;
    IF NEW.kind='unreserve' AND EXISTS (SELECT 1 FROM wms_pick_tasks WHERE id=NEW.reservation_id) THEN
      RAISE EXCEPTION 'managed reservation' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO task FROM wms_pick_tasks WHERE id=NEW.task_id AND custody_id=NEW.custody_id;
  IF NOT FOUND OR task.bin_id<>NEW.source_bin OR task.receipt_line<>NEW.dispatch_line
      OR task.lpn_id<>NEW.lpn_id OR NEW.reason<>NEW.kind THEN
    RAISE EXCEPTION 'invalid task' USING ERRCODE='23514';
  END IF;
  SELECT parent.kind INTO command FROM wms_operations parent JOIN wms_operations child
    ON child.custody_id=parent.custody_id AND child.actor_id=parent.actor_id AND child.id=NEW.id
    JOIN wms_dispatch_grants g ON g.custody_id=parent.custody_id AND g.user_id=parent.actor_id
    WHERE parent.id=NEW.command_id AND parent.custody_id=NEW.custody_id AND
      CASE WHEN parent.kind IN ('out_wave','out_cancel') THEN g.can_plan
        WHEN parent.kind='out_ship' THEN g.can_ship ELSE g.can_pick END FOR SHARE OF g;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid grant' USING ERRCODE='23514'; END IF;
  IF NEW.kind='unreserve' THEN
    IF NEW.reservation_id<>task.id OR command NOT IN ('out_cancel','out_ship') OR NOT EXISTS (
      SELECT 1 FROM wms_out_steps s WHERE s.order_id=task.order_id AND s.command_id=NEW.command_id
        AND s.phase=CASE WHEN command='out_cancel' THEN 'cancelled' ELSE 'shipped' END) THEN
      RAISE EXCEPTION 'release denied' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  SELECT * INTO stock FROM wms_dispatch_candidates WHERE custody_id=NEW.custody_id AND line_id=task.receipt_line
    AND dispatch_policy=(SELECT policy_version FROM wms_out_orders WHERE id=task.order_id);
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM wms_out_lines l JOIN wms_out_orders o ON o.id=l.order_id
      JOIN wms_policies p ON p.custody_id=o.custody_id AND p.version=o.policy_version
    WHERE l.id=task.order_line AND l.sku_id=stock.sku_id
      AND (l.lot IS NULL OR l.lot=stock.lot) AND (l.serial IS NULL OR l.serial=stock.serial)
      AND (p.strategy<>'exact_lot' OR l.lot IS NOT NULL)) THEN
    RAISE EXCEPTION 'ineligible stock' USING ERRCODE='23514',CONSTRAINT='wms_available';
  END IF;
  IF NEW.kind='reserve' THEN
    IF command<>'out_wave' OR NEW.id<>task.id OR task.wave_id<>NEW.command_id
      OR NEW.reserve_delta+(SELECT coalesce(sum(m.reserve_delta),0) FROM wms_pick_tasks t
        JOIN wms_movements m ON m.id=t.id WHERE t.order_line=task.order_line)
        >(SELECT units FROM wms_out_lines WHERE id=task.order_line)
      OR NOT EXISTS (
      SELECT 1 FROM wms_out_steps s WHERE s.order_id=task.order_id AND s.phase='allocated' AND s.command_id=task.wave_id) THEN
      RAISE EXCEPTION 'reserve outside wave' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  SELECT reserve_delta INTO reserved FROM wms_movements WHERE id=task.id AND task_id=task.id AND kind='reserve';
  IF NOT FOUND OR command<>('out_'||NEW.kind) OR reserved>stock.on_hand THEN
    RAISE EXCEPTION 'invalid dispatch event' USING ERRCODE='23514';
  END IF;
  IF stock.min_c IS NOT NULL AND (NEW.temperature_c IS NULL OR NEW.temperature_c NOT BETWEEN stock.min_c AND stock.max_c) THEN
    RAISE EXCEPTION 'temperature outside range' USING ERRCODE='23514',CONSTRAINT='wms_temperature';
  END IF;
  IF NEW.kind='pick' THEN
    IF NEW.destination_bin<>task.bin_id OR NOT EXISTS (
      SELECT 1 FROM wms_next_pick n WHERE n.wave_id=task.wave_id AND n.custody_id=NEW.custody_id AND n.id=task.id) THEN
      RAISE EXCEPTION 'wrong pick sequence' USING ERRCODE='23514';
    END IF;
  ELSE
    action:=CASE NEW.kind WHEN 'pack' THEN 'packed' WHEN 'stage' THEN 'staged' WHEN 'ship' THEN 'shipped' END;
    IF NOT EXISTS (SELECT 1 FROM wms_out_steps s WHERE s.order_id=task.order_id AND s.command_id=NEW.command_id AND s.phase=action)
       OR NOT EXISTS (SELECT 1 FROM wms_movements m WHERE m.task_id=task.id AND m.kind=
         CASE NEW.kind WHEN 'pack' THEN 'pick' WHEN 'stage' THEN 'pack' ELSE 'stage' END) THEN
      RAISE EXCEPTION 'incomplete dispatch' USING ERRCODE='23514';
    END IF;
    IF NEW.kind='ship' AND (NEW.ship_units<>reserved OR NEW.ship_units>stock.available OR NOT EXISTS
      (SELECT 1 FROM wms_movements m WHERE m.task_id=task.id AND m.kind='unreserve' AND m.command_id=NEW.command_id)) THEN
      RAISE EXCEPTION 'shipment mismatch' USING ERRCODE='23514';
    END IF;
    IF NEW.kind='pack' THEN
      IF NEW.destination_bin<>task.bin_id THEN RAISE EXCEPTION 'invalid pack bin' USING ERRCODE='23514'; END IF;
    ELSE
      SELECT b.id INTO stage FROM wms_out_steps s JOIN wms_bins b ON b.id=s.stage_bin
        WHERE s.order_id=task.order_id AND s.phase='staged' AND b.bucket='staging'
          AND (NOT stock.cold_chain OR b.cold_chain)
          AND (stock.min_c IS NULL OR (b.min_c<=stock.min_c AND b.max_c>=stock.max_c));
      IF stage IS DISTINCT FROM NEW.destination_bin THEN
        RAISE EXCEPTION 'invalid staging lane' USING ERRCODE='23514';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER wms_out_guard BEFORE INSERT ON wms_movements FOR EACH ROW EXECUTE FUNCTION wms_dispatch_guard();

CREATE FUNCTION wms_check_dispatch_step() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  state_before text;
  command text;
BEGIN
  PERFORM 1 FROM wms_custodies WHERE id=NEW.custody_id AND active FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'inactive custody' USING ERRCODE='23514'; END IF;
  SELECT state INTO state_before FROM wms_out_status WHERE id=NEW.order_id AND custody_id=NEW.custody_id;
  SELECT o.kind INTO command FROM wms_operations o JOIN wms_dispatch_grants g
    ON g.user_id=o.actor_id AND g.custody_id=o.custody_id
    WHERE o.id=NEW.command_id AND o.custody_id=NEW.custody_id
    AND CASE NEW.phase WHEN 'shipped' THEN g.can_ship WHEN 'packed' THEN g.can_pick
      WHEN 'staged' THEN g.can_pick ELSE g.can_plan END FOR SHARE OF g;
  IF NOT FOUND OR state_before IS NULL OR NOT (CASE NEW.phase
    WHEN 'allocated' THEN state_before='new' AND command='out_wave'
    WHEN 'cancelled' THEN state_before IN ('new','allocated') AND command='out_cancel'
    WHEN 'packed' THEN state_before='picked' AND command='out_pack'
    WHEN 'staged' THEN state_before='packed' AND command='out_stage'
    WHEN 'shipped' THEN state_before='staged' AND command='out_ship'
    ELSE false END) THEN RAISE EXCEPTION 'invalid order transition' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER wms_validate_step BEFORE INSERT ON wms_out_steps FOR EACH ROW EXECUTE FUNCTION wms_check_dispatch_step();

-- Seal imported manifests at commit. The service inserts the header before
-- its lines. A later append must never change already accepted demand.
CREATE FUNCTION wms_validate_manifest() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE doc wms_out_orders%ROWTYPE;
BEGIN
  IF TG_TABLE_NAME='wms_out_orders' THEN
    doc:=NEW;
  ELSE
    SELECT * INTO STRICT doc FROM wms_out_orders WHERE id=NEW.order_id AND custody_id=NEW.custody_id;
  END IF;
  IF doc.line_count<>(SELECT count(*) FROM wms_out_lines WHERE order_id=doc.id)
    OR NOT EXISTS (SELECT 1 FROM wms_operations o JOIN wms_dispatch_grants g
      ON g.custody_id=o.custody_id AND g.user_id=o.actor_id
      WHERE o.id=doc.import_id AND o.custody_id=doc.custody_id AND o.kind='out_import' AND g.can_plan)
    THEN RAISE EXCEPTION 'incomplete or unauthorized manifest' USING ERRCODE='23514'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER wms_validate_order AFTER INSERT ON wms_out_orders
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION wms_validate_manifest();
CREATE CONSTRAINT TRIGGER wms_validate_demand AFTER INSERT ON wms_out_lines
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION wms_validate_manifest();

-- Reject partial waves and incomplete transitions even on a failed child insert.
CREATE FUNCTION wms_complete_step() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE event_kind text;
BEGIN
  IF NEW.phase='allocated' THEN
    -- A single package needs a common temperature range across all portions.
    IF EXISTS (SELECT 1 FROM wms_pick_tasks t JOIN wms_lpns l ON l.id=t.lpn_id
      JOIN wms_policies p ON p.custody_id=l.custody_id AND p.version=l.policy_version
      WHERE t.order_id=NEW.order_id HAVING max(p.min_c)>min(p.max_c)) THEN
      RAISE EXCEPTION 'incompatible temperature ranges' USING ERRCODE='23514',CONSTRAINT='wms_temperature';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM wms_out_lines WHERE order_id=NEW.order_id) OR EXISTS (
      SELECT 1 FROM wms_out_lines l LEFT JOIN wms_pick_tasks t ON t.order_line=l.id AND t.wave_id=NEW.command_id
      LEFT JOIN wms_movements m ON m.id=t.id AND m.task_id=t.id AND m.kind='reserve'
      WHERE l.order_id=NEW.order_id GROUP BY l.id,l.units HAVING coalesce(sum(m.reserve_delta),0)<>l.units
    ) THEN RAISE EXCEPTION 'incomplete allocation' USING ERRCODE='23514'; END IF;
  ELSE
    event_kind:=CASE NEW.phase WHEN 'cancelled' THEN 'unreserve' WHEN 'packed' THEN 'pack'
      WHEN 'staged' THEN 'stage' ELSE 'ship' END;
    IF EXISTS (SELECT 1 FROM wms_pick_tasks t WHERE t.order_id=NEW.order_id AND NOT EXISTS (
      SELECT 1 FROM wms_movements m WHERE m.task_id=t.id AND m.command_id=NEW.command_id AND m.kind=event_kind
    )) THEN RAISE EXCEPTION 'incomplete manifest' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER wms_complete_dispatch AFTER INSERT ON wms_out_steps
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION wms_complete_step();

DO $$
DECLARE tbl text; fn text; sch text:=current_schema();
BEGIN
  FOREACH tbl IN ARRAY ARRAY['wms_out_orders','wms_out_lines','wms_waves','wms_out_steps','wms_pick_tasks']
  LOOP
    EXECUTE format('CREATE TRIGGER wms_immutable_history BEFORE UPDATE OR DELETE OR TRUNCATE ON %I
      FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable()',tbl);
  END LOOP;
  FOREACH fn IN ARRAY ARRAY['wms_dispatch_guard','wms_check_dispatch_step','wms_complete_step','wms_validate_manifest']
  LOOP
    EXECUTE format('ALTER FUNCTION %I.%I() SECURITY DEFINER',sch,fn);
    EXECUTE format('ALTER FUNCTION %I.%I() SET search_path TO pg_catalog,%I,pg_temp',sch,fn,sch);
    EXECUTE format('REVOKE ALL ON FUNCTION %I.%I() FROM PUBLIC',sch,fn);
  END LOOP;
  EXECUTE format('ALTER FUNCTION %I.wms_lock_dispatch(uuid,uuid) SET search_path TO pg_catalog,%I,pg_temp',sch,sch);
  EXECUTE format('REVOKE ALL ON FUNCTION %I.wms_lock_dispatch(uuid,uuid) FROM PUBLIC',sch);
END $$;
COMMIT;
