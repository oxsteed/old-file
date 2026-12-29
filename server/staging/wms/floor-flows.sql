-- STAGED PHASE 2 ONLY. Apply after physical-custody.sql in a disposable
-- cluster. No migration timestamp, permissions granted, seeds or integrations.
BEGIN;
ALTER TABLE wms_assignments
  ADD COLUMN can_adjust boolean NOT NULL DEFAULT false,
  ADD COLUMN can_review boolean NOT NULL DEFAULT false,
  ADD COLUMN can_configure boolean NOT NULL DEFAULT false;
ALTER TABLE wms_operations DROP CONSTRAINT wms_operations_kind_check,
  ADD CONSTRAINT wms_operations_kind_check CHECK (kind IN
    ('zone','bin','sku','receive','putaway','transfer','reserve','unreserve','pick','adjust','ship',
     'asn','reconcile','policy','inspect','hold','release','count','observe','cancel_count')),
  ADD UNIQUE (id,custody_id);
ALTER TABLE wms_zones ADD UNIQUE (id,custody_id);
ALTER TABLE wms_policies
  ADD COLUMN operation_id uuid UNIQUE,
  ADD FOREIGN KEY (operation_id,custody_id) REFERENCES wms_operations(id,custody_id),
  ADD COLUMN directed boolean NOT NULL DEFAULT false,
  ADD COLUMN stock_zone uuid,
  ADD FOREIGN KEY (stock_zone,custody_id) REFERENCES wms_zones(id,custody_id),
  ADD COLUMN require_lot boolean NOT NULL DEFAULT false,
  ADD COLUMN minimum_days integer CHECK (minimum_days BETWEEN 0 AND 3650),
  ADD COLUMN min_c numeric,
  ADD COLUMN max_c numeric,
  ADD CHECK ((min_c IS NULL AND max_c IS NULL) OR (cold_chain AND min_c IS NOT NULL
    AND max_c IS NOT NULL AND min_c BETWEEN -100 AND max_c AND max_c<=100));
ALTER TABLE wms_bins
  ADD COLUMN min_c numeric,
  ADD COLUMN max_c numeric,
  ADD CHECK ((min_c IS NULL AND max_c IS NULL) OR (cold_chain AND min_c IS NOT NULL
    AND max_c IS NOT NULL AND min_c BETWEEN -100 AND max_c AND max_c<=100));

-- An ASN is a physical expectation. Received quantity always comes from
-- immutable receipt lines, independently of later write-offs and counts.
CREATE TABLE wms_asns (
  id uuid PRIMARY KEY, custody_id uuid NOT NULL, code wms_code NOT NULL,
  FOREIGN KEY (id,custody_id) REFERENCES wms_operations(id,custody_id),
  UNIQUE (custody_id,code), UNIQUE (id,custody_id)
);
CREATE TABLE wms_asn_lines (
  asn_id uuid NOT NULL, custody_id uuid NOT NULL, sku_id uuid NOT NULL,
  expected bigint NOT NULL CHECK (expected>0),
  extra bigint NOT NULL CHECK (extra>=0), lot wms_code, expires_on date,
  CHECK (expected::numeric+extra<=9223372036854775807),
  PRIMARY KEY (asn_id,sku_id),
  FOREIGN KEY (asn_id,custody_id) REFERENCES wms_asns(id,custody_id),
  FOREIGN KEY (sku_id,custody_id) REFERENCES wms_skus(id,custody_id)
);
ALTER TABLE wms_lpns ADD COLUMN asn_id uuid,
  ADD FOREIGN KEY (asn_id,custody_id) REFERENCES wms_asns(id,custody_id);
CREATE INDEX wms_asn_containers ON wms_lpns(custody_id,asn_id) WHERE asn_id IS NOT NULL;
CREATE TABLE wms_reconciliations (
  id uuid PRIMARY KEY, custody_id uuid NOT NULL, asn_id uuid NOT NULL UNIQUE,
  outcome text NOT NULL CHECK (outcome IN ('exact','short','over','mixed')),
  FOREIGN KEY (id,custody_id) REFERENCES wms_operations(id,custody_id),
  FOREIGN KEY (asn_id,custody_id) REFERENCES wms_asns(id,custody_id)
);
CREATE VIEW wms_asn_status AS
  SELECT a.*,coalesce(r.received,0) received
  FROM wms_asn_lines a CROSS JOIN LATERAL (
    SELECT sum(l.book_delta) received FROM wms_lpns p
    JOIN wms_receipt_lines l ON l.lpn_id=p.id AND l.custody_id=p.custody_id
    WHERE p.custody_id=a.custody_id AND p.asn_id=a.asn_id AND l.sku_id=a.sku_id
  ) r;

-- The starting snapshot, physical observation and review are independent
-- records. An approved variance is itself an append-only adjustment.
CREATE TABLE wms_counts (
  id uuid PRIMARY KEY, custody_id uuid NOT NULL, lpn_id uuid NOT NULL, line_id uuid NOT NULL,
  position_event uuid NOT NULL REFERENCES wms_movements(id),
  expected bigint NOT NULL CHECK (expected>=0),
  FOREIGN KEY (id,custody_id) REFERENCES wms_operations(id,custody_id),
  FOREIGN KEY (line_id,lpn_id,custody_id) REFERENCES wms_receipt_lines(id,lpn_id,custody_id),
  UNIQUE (id,custody_id), UNIQUE(id,line_id,lpn_id,custody_id)
);
CREATE INDEX wms_count_container ON wms_counts(custody_id,lpn_id);
CREATE TABLE wms_observations (
  id uuid PRIMARY KEY, custody_id uuid NOT NULL, count_id uuid NOT NULL UNIQUE,
  observed bigint NOT NULL CHECK(observed>=0),
  FOREIGN KEY (id,custody_id) REFERENCES wms_operations(id,custody_id),
  FOREIGN KEY (count_id,custody_id) REFERENCES wms_counts(id,custody_id)
);
CREATE TABLE wms_count_cancellations (
  id uuid PRIMARY KEY, custody_id uuid NOT NULL, count_id uuid NOT NULL UNIQUE,
  reason text NOT NULL CHECK (reason IN ('recount','interrupted')),
  FOREIGN KEY (id,custody_id) REFERENCES wms_operations(id,custody_id),
  FOREIGN KEY (count_id,custody_id) REFERENCES wms_counts(id,custody_id)
);
ALTER TABLE wms_movements DROP CONSTRAINT wms_movements_kind_check,
  ADD CONSTRAINT wms_movements_kind_check CHECK (kind IN
    ('receive','putaway','transfer','reserve','unreserve','pick','adjust','ship','inspect','hold','release')),
  ADD COLUMN temperature_c numeric CHECK (temperature_c BETWEEN -100 AND 100),
  ADD COLUMN adjustment_line uuid,
  ADD COLUMN adjustment_delta bigint,
  ADD COLUMN count_id uuid UNIQUE,
  ADD FOREIGN KEY (adjustment_line,lpn_id,custody_id) REFERENCES wms_receipt_lines(id,lpn_id,custody_id),
  ADD FOREIGN KEY (count_id,adjustment_line,lpn_id,custody_id) REFERENCES wms_counts(id,line_id,lpn_id,custody_id),
  ADD CHECK ((kind='adjust')=(adjustment_line IS NOT NULL)),
  ADD CHECK ((kind='adjust')=(adjustment_delta IS NOT NULL)),
  ADD CHECK (adjustment_delta<>0),
  ADD CHECK (count_id IS NULL OR kind='adjust');
CREATE INDEX wms_line_corrections ON wms_movements(adjustment_line) WHERE adjustment_line IS NOT NULL;
CREATE VIEW wms_count_status AS
  SELECT c.*,o.observed,o.id AS observation_id,op.actor_id AS observer_id,
    CASE WHEN x.id IS NOT NULL THEN 'cancelled'
      WHEN a.id IS NOT NULL THEN 'posted'
      WHEN o.observed IS NULL THEN 'counting'
      WHEN o.observed=c.expected THEN 'matched'
      ELSE 'variance' END AS status,
    coalesce(a.id,x.id) AS review_id
  FROM wms_counts c LEFT JOIN wms_observations o ON o.count_id=c.id
  LEFT JOIN wms_operations op ON op.id=o.id
  LEFT JOIN wms_count_cancellations x ON x.count_id=c.id
  LEFT JOIN wms_movements a ON a.count_id=c.id;

-- A position event doubles as the stale-scan token. Adjustments advance the
-- token at the same bin. Reservations retain the original position semantics.
CREATE OR REPLACE VIEW wms_lpn_positions AS
  SELECT DISTINCT ON (custody_id,lpn_id) custody_id,lpn_id,destination_bin AS bin_id,id AS position_event
    FROM wms_movements WHERE kind IN ('receive','putaway','transfer','hold','release','inspect','adjust')
    ORDER BY custody_id,lpn_id,seq DESC;
CREATE OR REPLACE VIEW wms_inventory_ledger AS
  SELECT m.id,m.seq,m.custody_id,m.lpn_id,m.kind,m.source_bin,m.destination_bin,m.reason,
    o.created_at,o.actor_id,o.receipt_ref,l.id AS line_id,l.sku_id,l.lot,l.serial,l.expires_on,
    CASE WHEN m.kind='receive' THEN l.book_delta ELSE coalesce(m.adjustment_delta,0) END AS book_delta,
    m.reserve_delta,m.temperature_c,m.count_id
  FROM wms_movements m JOIN wms_operations o ON o.id=m.id
  JOIN wms_receipt_lines l ON l.lpn_id=m.lpn_id AND l.custody_id=m.custody_id
    AND (coalesce(m.line_id,m.adjustment_line) IS NULL OR coalesce(m.line_id,m.adjustment_line)=l.id);

CREATE OR REPLACE VIEW wms_line_balances AS
  SELECT l.custody_id,l.lpn_id,l.id AS line_id,l.sku_id,l.lot,l.serial,l.expires_on,
    p.bin_id,p.position_event,b.bucket,q.on_hand,r.reserved,
    CASE WHEN b.bucket='stock' AND (NOT policy.cold_chain OR w.is_cold_storage)
      AND (l.expires_on IS NULL OR l.expires_on>(current_timestamp AT TIME ZONE 'UTC')::date)
      AND NOT EXISTS (SELECT 1 FROM wms_count_status c WHERE c.lpn_id=l.lpn_id
        AND c.custody_id=l.custody_id AND c.status IN ('counting','variance'))
      THEN q.on_hand-r.reserved ELSE 0 END AS available
    FROM wms_receipt_lines l JOIN wms_lpn_positions p USING(custody_id,lpn_id)
    JOIN wms_bins b ON b.id=p.bin_id AND b.custody_id=l.custody_id
    JOIN warehouses w ON w.id=b.warehouse_id
    JOIN wms_lpns container ON container.id=l.lpn_id
    JOIN wms_policies policy ON policy.custody_id=l.custody_id AND policy.version=container.policy_version
    CROSS JOIN LATERAL (SELECT coalesce(sum(m.reserve_delta),0) AS reserved
      FROM wms_movements m WHERE m.line_id=l.id) r
    CROSS JOIN LATERAL (SELECT (l.book_delta+coalesce(sum(m.adjustment_delta),0))::bigint AS on_hand
      FROM wms_movements m WHERE m.adjustment_line=l.id) q;

-- Use precisely the same ordered candidate set for suggestions and submission.
-- A temperature band's full range must be supported by the destination.
CREATE FUNCTION wms_destinations(scope_id uuid,label_id uuid,use_type text,direct boolean)
RETURNS TABLE(bin_id uuid) LANGUAGE sql STABLE AS $$
  SELECT b.id FROM wms_lpns l JOIN wms_policies p
    ON p.custody_id=l.custody_id AND p.version=l.policy_version
  JOIN wms_bins b ON b.custody_id=l.custody_id AND b.bucket=use_type
  JOIN warehouses w ON w.id=b.warehouse_id AND w.is_active
  WHERE l.custody_id=scope_id AND l.id=label_id
    AND (NOT p.cold_chain OR (b.cold_chain AND w.is_cold_storage))
    AND (p.min_c IS NULL OR (b.min_c<=p.min_c AND b.max_c>=p.max_c))
    AND (use_type<>'stock' OR (
      (p.stock_zone IS NULL OR b.zone_id=p.stock_zone)
      AND NOT EXISTS (SELECT 1 FROM wms_receipt_lines r WHERE r.lpn_id=l.id AND (
        (p.require_lot AND r.lot IS NULL) OR (p.minimum_days IS NOT NULL AND r.expires_on IS NULL)
        OR r.expires_on<(current_timestamp AT TIME ZONE 'UTC')::date+greatest(p.minimum_days,1)))
      AND (l.asn_id IS NULL OR EXISTS (SELECT 1 FROM wms_reconciliations x WHERE x.asn_id=l.asn_id))
    ))
  ORDER BY (p.fast_pick AND b.fast_pick) DESC,
    b.zone_code,b.aisle,b.rack,b.level_code,b.code,b.id
  LIMIT CASE WHEN direct THEN 1 END
$$;

-- Keep the foundation guard for its original movement types. New kinds pass
-- the floor guard below, which also layers extra checks over existing kinds.
DROP TRIGGER wms_check_movement ON wms_movements;
CREATE TRIGGER wms_check_movement BEFORE INSERT ON wms_movements FOR EACH ROW
  WHEN (NEW.kind NOT IN ('inspect','hold','release','adjust'))
  EXECUTE FUNCTION wms_guard_movement();

CREATE FUNCTION wms_check_floor() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  policy wms_policies%ROWTYPE;
  access_row wms_assignments%ROWTYPE;
  owner_asn uuid;
  previous uuid;
  prior text;
  target text;
  frozen wms_count_status%ROWTYPE;
  balance wms_line_balances%ROWTYPE;
  last_inspector uuid;
  destination_ok boolean;
BEGIN
  PERFORM 1 FROM wms_custodies WHERE id=NEW.custody_id AND active FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'inactive' USING ERRCODE='23514'; END IF;
  SELECT a.* INTO access_row FROM wms_operations o JOIN wms_assignments a
    ON a.custody_id=o.custody_id AND a.user_id=o.actor_id
    WHERE o.id=NEW.id AND o.custody_id=NEW.custody_id FOR SHARE OF a;
  IF NOT FOUND THEN RAISE EXCEPTION 'assignment required' USING ERRCODE='23514'; END IF;
  SELECT p.* INTO STRICT policy FROM wms_lpns l JOIN wms_policies p
    ON p.custody_id=l.custody_id AND p.version=l.policy_version
    WHERE l.id=NEW.lpn_id AND l.custody_id=NEW.custody_id;
  SELECT bin_id,b.bucket INTO previous,prior FROM wms_lpn_positions pos JOIN wms_bins b ON b.id=pos.bin_id
    WHERE pos.custody_id=NEW.custody_id AND pos.lpn_id=NEW.lpn_id;
  IF previous IS DISTINCT FROM NEW.source_bin THEN RAISE EXCEPTION 'stale' USING ERRCODE='23514'; END IF;
  SELECT bucket INTO target FROM wms_bins WHERE custody_id=NEW.custody_id AND id=NEW.destination_bin;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid destination' USING ERRCODE='23514'; END IF;
  SELECT * INTO frozen FROM wms_count_status WHERE custody_id=NEW.custody_id AND lpn_id=NEW.lpn_id
    AND status IN ('counting','variance');
  IF FOUND AND frozen.id IS DISTINCT FROM NEW.count_id THEN
    RAISE EXCEPTION 'count in progress' USING ERRCODE='23514',CONSTRAINT='wms_frozen';
  END IF;

  IF NEW.kind='receive' THEN
    IF EXISTS (SELECT 1 FROM wms_receipt_lines r WHERE r.lpn_id=NEW.lpn_id
      AND ((policy.require_lot AND r.lot IS NULL) OR (policy.minimum_days IS NOT NULL AND r.expires_on IS NULL))) THEN
      RAISE EXCEPTION 'missing tracking' USING ERRCODE='23514',CONSTRAINT='wms_tracking';
    END IF;
    SELECT asn_id INTO owner_asn FROM wms_lpns WHERE id=NEW.lpn_id;
    IF owner_asn IS NOT NULL AND (
      EXISTS (SELECT 1 FROM wms_reconciliations WHERE asn_id=owner_asn)
      OR EXISTS (SELECT 1 FROM wms_receipt_lines r WHERE r.lpn_id=NEW.lpn_id AND NOT EXISTS (
        SELECT 1 FROM wms_asn_lines a WHERE a.asn_id=owner_asn AND a.custody_id=r.custody_id
          AND a.sku_id=r.sku_id AND (a.lot IS NULL OR a.lot=r.lot)
          AND (a.expires_on IS NULL OR a.expires_on=r.expires_on)))
      OR EXISTS (SELECT 1 FROM wms_asn_status WHERE asn_id=owner_asn AND received>expected+extra)
    ) THEN RAISE EXCEPTION 'ASN mismatch' USING ERRCODE='23514',CONSTRAINT='wms_asn'; END IF;
  END IF;
  IF NEW.kind IN ('receive','putaway','transfer','hold','release','inspect') THEN
    SELECT EXISTS(SELECT 1 FROM wms_destinations(NEW.custody_id,NEW.lpn_id,target,
      policy.directed AND NEW.kind='putaway' AND target='stock') WHERE bin_id=NEW.destination_bin)
      INTO destination_ok;
    IF NOT destination_ok THEN RAISE EXCEPTION 'placement refused' USING ERRCODE='23514',CONSTRAINT='wms_destination'; END IF;
    IF policy.min_c IS NOT NULL AND (NEW.temperature_c IS NULL OR
        (target<>'quarantine' AND NEW.temperature_c NOT BETWEEN policy.min_c AND policy.max_c)) THEN
      RAISE EXCEPTION 'temperature' USING ERRCODE='23514',CONSTRAINT='wms_temperature';
    END IF;
  END IF;
  IF NEW.kind='inspect' THEN
    IF EXISTS (SELECT 1 FROM wms_receipt_lines r WHERE r.lpn_id=NEW.lpn_id AND
      r.expires_on<(current_timestamp AT TIME ZONE 'UTC')::date+greatest(policy.minimum_days,1)) THEN
      RAISE EXCEPTION 'insufficient shelf life' USING ERRCODE='23514',CONSTRAINT='wms_expired';
    END IF;
    IF prior<>'receiving' OR previous<>NEW.destination_bin OR NEW.reason<>'passed'
      OR (SELECT kind FROM wms_movements WHERE id=(SELECT position_event FROM wms_lpn_positions
        WHERE custody_id=NEW.custody_id AND lpn_id=NEW.lpn_id))='inspect' THEN
      RAISE EXCEPTION 'invalid inspection' USING ERRCODE='23514'; END IF;
  ELSIF NEW.kind='hold' THEN
    IF prior NOT IN ('receiving','stock') OR target<>'quarantine' OR NEW.reason NOT IN ('review','damaged','expired','temperature')
      OR EXISTS (SELECT 1 FROM wms_line_balances WHERE lpn_id=NEW.lpn_id AND reserved>0) THEN
      RAISE EXCEPTION 'invalid hold' USING ERRCODE='23514'; END IF;
  ELSIF NEW.kind='release' THEN
    SELECT o.actor_id INTO last_inspector FROM wms_movements m JOIN wms_operations o ON o.id=m.id
      WHERE m.lpn_id=NEW.lpn_id AND m.kind IN ('hold','putaway') ORDER BY m.seq DESC LIMIT 1;
    IF prior<>'quarantine' OR target<>'receiving' OR NEW.reason<>'cleared' OR NOT access_row.can_review
       OR last_inspector IS NULL OR last_inspector=access_row.user_id THEN
      RAISE EXCEPTION 'independent review required' USING ERRCODE='23514',CONSTRAINT='wms_review';
    END IF;
  ELSIF NEW.kind='adjust' THEN
    SELECT * INTO balance FROM wms_line_balances WHERE line_id=NEW.adjustment_line
      AND custody_id=NEW.custody_id AND lpn_id=NEW.lpn_id;
    IF NOT FOUND OR previous<>NEW.destination_bin
      OR balance.on_hand::numeric+NEW.adjustment_delta NOT BETWEEN balance.reserved AND 9223372036854775807
      OR (balance.serial IS NOT NULL AND balance.on_hand::numeric+NEW.adjustment_delta>1) THEN
      RAISE EXCEPTION 'invalid adjustment' USING ERRCODE='23514',CONSTRAINT='wms_available';
    END IF;
    IF NEW.count_id IS NULL THEN
      IF NOT access_row.can_adjust OR NOT ((NEW.adjustment_delta>0 AND NEW.reason='found')
          OR (NEW.adjustment_delta<0 AND NEW.reason IN ('loss','damage'))) THEN
        RAISE EXCEPTION 'invalid reason or privilege' USING ERRCODE='23514';
      END IF;
    ELSIF NOT access_row.can_review OR frozen.id IS DISTINCT FROM NEW.count_id OR frozen.status<>'variance'
      OR frozen.observer_id=access_row.user_id OR NEW.reason<>'cycle_count'
      OR frozen.expected<>balance.on_hand OR frozen.observed-frozen.expected<>NEW.adjustment_delta THEN
      RAISE EXCEPTION 'invalid variance approval' USING ERRCODE='23514',CONSTRAINT='wms_review';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER wms_floor_guard BEFORE INSERT ON wms_movements FOR EACH ROW EXECUTE FUNCTION wms_check_floor();
DO $$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['wms_asns','wms_asn_lines','wms_reconciliations','wms_counts','wms_observations','wms_count_cancellations']
  LOOP
    EXECUTE format('CREATE TRIGGER wms_immutable_history BEFORE UPDATE OR DELETE OR TRUNCATE ON %I
      FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable()',tbl);
  END LOOP;
END $$;

-- Restricted runtime rehearsal: separate app SELECT/INSERT from row-lock
-- authority. PostgreSQL FOR SHARE/UPDATE requires UPDATE privilege on a
-- locked relation. These narrow definer functions perform the exact existing
-- authorization/locking queries without granting UPDATE on users, businesses,
-- warehouse, assignment or custody tables to the command role.
CREATE FUNCTION wms_lock_scope(actor_id uuid, actor_country text, scope_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE owner_id integer;
BEGIN
  SELECT cl.business_id INTO owner_id
    FROM wms_assignments a
    JOIN wms_custodies c ON c.id=a.custody_id AND c.active
    JOIN wms_clients cl ON cl.id=c.client_id AND cl.active
    JOIN wms_tenants t ON t.id=c.tenant_id AND t.active
    JOIN businesses op ON op.id=t.operator_business_id AND op.is_active AND op.deleted_at IS NULL
    JOIN warehouses w ON w.id=c.warehouse_id AND w.is_active
    JOIN users u ON u.id=a.user_id AND u.is_active AND u.deleted_at IS NULL
    WHERE a.user_id=$1 AND w.country::text=$2 AND upper(trim(u.country))=$2
      AND c.id=$3
    FOR UPDATE OF c FOR SHARE OF a,w,u,cl,t,op;
  IF NOT FOUND THEN RETURN false; END IF;
  IF owner_id IS NOT NULL THEN
    PERFORM 1 FROM businesses WHERE id=owner_id AND is_active AND deleted_at IS NULL FOR SHARE;
    IF NOT FOUND THEN RETURN false; END IF;
  END IF;
  RETURN true;
END $$;
CREATE FUNCTION wms_lock_variant(owner_id integer, variant_id uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  PERFORM 1 FROM business_product_variants v JOIN business_products p ON p.id=v.product_id
    WHERE p.business_id=$1 AND v.id=$2 AND p.is_active AND p.deleted_at IS NULL
    FOR SHARE OF p,v;
  RETURN FOUND;
END $$;

-- The six existing narrow INSERT triggers lock rows / append the outbox as
-- their trusted migration owner. Their bodies and row checks are unchanged.
-- Harden function lookup even in a scratch schema, place pg_temp last, and
-- revoke direct/public execution before any runtime grant. Trigger execution
-- is attached only to the existing canonical WMS tables by the schema owner.
DO $wms_role$
DECLARE sch text:=current_schema(); fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY['wms_check_cold_bin','wms_verify_variant','wms_validate_line',
    'wms_guard_movement','wms_check_floor','wms_enqueue']
  LOOP
    EXECUTE format('ALTER FUNCTION %I.%I() SECURITY DEFINER',sch,fn);
    EXECUTE format('ALTER FUNCTION %I.%I() SET search_path TO pg_catalog,%I,pg_temp',sch,fn,sch);
    EXECUTE format('REVOKE ALL ON FUNCTION %I.%I() FROM PUBLIC',sch,fn);
  END LOOP;
  EXECUTE format('ALTER FUNCTION %I.wms_lock_scope(uuid,text,uuid) SET search_path TO pg_catalog,%I,pg_temp',sch,sch);
  EXECUTE format('ALTER FUNCTION %I.wms_lock_variant(integer,uuid) SET search_path TO pg_catalog,%I,pg_temp',sch,sch);
  EXECUTE format('REVOKE ALL ON FUNCTION %I.wms_lock_scope(uuid,text,uuid) FROM PUBLIC',sch);
  EXECUTE format('REVOKE ALL ON FUNCTION %I.wms_lock_variant(integer,uuid) FROM PUBLIC',sch);
END $wms_role$;
COMMIT;
