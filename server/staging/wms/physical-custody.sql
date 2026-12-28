-- STAGED ONLY. Outside server/migrations. Coordinate timestamp and data
-- classification before promotion. No grants, seeds, money or orders.
BEGIN;
CREATE TABLE wms_tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  operator_business_id integer NOT NULL UNIQUE REFERENCES businesses(id),
  active boolean NOT NULL DEFAULT true
);
CREATE TABLE wms_clients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES wms_tenants(id),
  owner_kind text NOT NULL CHECK (owner_kind IN ('oxsteed','merchant')),
  business_id integer REFERENCES businesses(id),
  active boolean NOT NULL DEFAULT true,
  CHECK ((owner_kind='merchant')=(business_id IS NOT NULL)),
  UNIQUE (tenant_id,business_id), UNIQUE (tenant_id,id)
);
CREATE UNIQUE INDEX wms_one_house_owner ON wms_clients(tenant_id) WHERE business_id IS NULL;
-- A custody is an immutable intersection, never just an operator or site ID.
CREATE TABLE wms_custodies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  client_id uuid NOT NULL,
  warehouse_id integer NOT NULL REFERENCES warehouses(id),
  active boolean NOT NULL DEFAULT true,
  FOREIGN KEY (tenant_id,client_id) REFERENCES wms_clients(tenant_id,id),
  UNIQUE (warehouse_id,client_id), UNIQUE (id,warehouse_id),
  UNIQUE (id,tenant_id,client_id,warehouse_id)
);
CREATE TABLE wms_assignments (
  custody_id uuid NOT NULL REFERENCES wms_custodies(id),
  user_id uuid NOT NULL REFERENCES users(id),
  PRIMARY KEY (custody_id,user_id)
);
CREATE INDEX wms_operator_scopes ON wms_assignments(user_id);

-- Reserved versioned workflow contract. Execution beyond inspection is
-- disabled. No expression language, dynamic SQL or commercial terms.
CREATE TABLE wms_policies (
  custody_id uuid NOT NULL REFERENCES wms_custodies(id),
  version integer NOT NULL CHECK (version>0),
  contract_version integer NOT NULL DEFAULT 1 CHECK (contract_version=1),
  strategy text NOT NULL CHECK (strategy IN ('FIFO','FEFO','LIFO','exact_lot')),
  cold_chain boolean NOT NULL,
  fast_pick boolean NOT NULL,
  PRIMARY KEY (custody_id,version)
);

CREATE DOMAIN wms_code AS varchar(40) CHECK (VALUE ~ '^[A-Z0-9][A-Z0-9._/-]*$');
CREATE TABLE wms_zones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  custody_id uuid NOT NULL REFERENCES wms_custodies(id),
  code wms_code NOT NULL,
  UNIQUE (custody_id,code), UNIQUE (id,custody_id,code)
);
-- Each leaf stores a complete path. Shared prefixes are the aisle / rack /
-- level hierarchy, without inventing rows for empty racks.
CREATE TABLE wms_bins (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  warehouse_id integer NOT NULL,
  custody_id uuid NOT NULL,
  zone_id uuid NOT NULL,
  zone_code wms_code NOT NULL,
  aisle wms_code NOT NULL, rack wms_code NOT NULL, level_code wms_code NOT NULL,
  code wms_code NOT NULL,
  bucket text NOT NULL CHECK (bucket IN ('receiving','stock','quarantine')),
  cold_chain boolean NOT NULL, fast_pick boolean NOT NULL,
  FOREIGN KEY (zone_id,custody_id,zone_code) REFERENCES wms_zones(id,custody_id,code),
  FOREIGN KEY (custody_id,warehouse_id) REFERENCES wms_custodies(id,warehouse_id),
  UNIQUE (warehouse_id,zone_code,aisle,rack,level_code,code),
  UNIQUE (id,custody_id)
);

CREATE FUNCTION wms_check_cold_bin() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM warehouses WHERE id=NEW.warehouse_id AND is_active AND is_cold_storage FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'cold storage unavailable' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER wms_cold_bin BEFORE INSERT ON wms_bins FOR EACH ROW WHEN (NEW.cold_chain)
  EXECUTE FUNCTION wms_check_cold_bin();

-- One immutable handling profile per operator/client SKU across sites. A
-- separate local registration limits use to a specific warehouse custody.
CREATE TABLE wms_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL, client_id uuid NOT NULL,
  FOREIGN KEY (tenant_id,client_id) REFERENCES wms_clients(tenant_id,id),
  variant_id uuid REFERENCES business_product_variants(id),
  -- Merchant alias is generated from the catalog variant UUID, not copied
  -- from its unclassified, arbitrary legacy SKU. House codes are operational.
  sku varchar(100) NOT NULL CHECK (sku ~ '^[A-Z0-9][A-Z0-9._/-]*$'),
  CHECK (variant_id IS NULL OR sku='V-'||upper(variant_id::text)),
  barcode varchar(80) NOT NULL CHECK (barcode ~ '^[A-Z0-9][A-Z0-9._/-]*$'),
  length_mm integer NOT NULL CHECK(length_mm>0),
  width_mm integer NOT NULL CHECK(width_mm>0),
  height_mm integer NOT NULL CHECK(height_mm>0),
  weight_g integer NOT NULL CHECK(weight_g>0),
  base_uom wms_code NOT NULL,
  track_lot boolean NOT NULL, track_serial boolean NOT NULL, track_expiry boolean NOT NULL,
  CHECK (NOT track_serial OR base_uom='EA'),
  UNIQUE (tenant_id,client_id,variant_id), UNIQUE (tenant_id,client_id,barcode),
  UNIQUE (tenant_id,client_id,sku), UNIQUE (id,tenant_id,client_id)
);
CREATE FUNCTION wms_verify_variant() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE owner_id integer;
BEGIN
  SELECT business_id INTO STRICT owner_id FROM wms_clients
    WHERE id=NEW.client_id AND tenant_id=NEW.tenant_id;
  IF owner_id IS NULL THEN
    IF NEW.variant_id IS NOT NULL THEN RAISE EXCEPTION 'invalid house SKU' USING ERRCODE='23514'; END IF;
  ELSE
    PERFORM 1 FROM business_product_variants v JOIN business_products p ON p.id=v.product_id
      WHERE v.id=NEW.variant_id AND p.business_id=owner_id AND p.is_active
        AND p.deleted_at IS NULL FOR SHARE OF p,v;
    IF NOT FOUND THEN RAISE EXCEPTION 'invalid merchant SKU' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER wms_sku_owner BEFORE INSERT ON wms_items FOR EACH ROW EXECUTE FUNCTION wms_verify_variant();
CREATE TABLE wms_uoms (
  tenant_id uuid NOT NULL, client_id uuid NOT NULL, item_id uuid NOT NULL, code wms_code NOT NULL,
  numerator integer NOT NULL CHECK(numerator>0), denominator integer NOT NULL CHECK(denominator>0),
  FOREIGN KEY (item_id,tenant_id,client_id) REFERENCES wms_items(id,tenant_id,client_id),
  PRIMARY KEY (item_id,tenant_id,client_id,code)
);
ALTER TABLE wms_items ADD CONSTRAINT wms_base_exists FOREIGN KEY (id,tenant_id,client_id,base_uom)
  REFERENCES wms_uoms(item_id,tenant_id,client_id,code) DEFERRABLE INITIALLY DEFERRED;
CREATE TABLE wms_skus (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  custody_id uuid NOT NULL, tenant_id uuid NOT NULL, client_id uuid NOT NULL, warehouse_id integer NOT NULL,
  item_id uuid NOT NULL,
  FOREIGN KEY (custody_id,tenant_id,client_id,warehouse_id)
    REFERENCES wms_custodies(id,tenant_id,client_id,warehouse_id),
  FOREIGN KEY (item_id,tenant_id,client_id) REFERENCES wms_items(id,tenant_id,client_id),
  UNIQUE (custody_id,item_id), UNIQUE (id,custody_id)
);
CREATE VIEW wms_custody_items AS
  SELECT s.id,s.custody_id,s.item_id,i.variant_id,i.sku,i.barcode,i.length_mm,i.width_mm,i.height_mm,
    i.weight_g,i.base_uom,i.track_lot,i.track_serial,i.track_expiry
  FROM wms_skus s JOIN wms_items i ON i.id=s.item_id;

CREATE TABLE wms_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  custody_id uuid NOT NULL REFERENCES wms_custodies(id),
  actor_id uuid NOT NULL REFERENCES users(id),
  request_id uuid NOT NULL,
  fingerprint bytea NOT NULL CHECK (octet_length(fingerprint)=32),
  kind text NOT NULL CHECK (kind IN ('zone','bin','sku','receive','putaway','transfer','reserve','unreserve','pick','adjust','ship')),
  receipt_ref wms_code,
  CHECK ((kind='receive')=(receipt_ref IS NOT NULL)),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (custody_id,request_id), UNIQUE (custody_id,receipt_ref),
  UNIQUE (id,custody_id,kind)
);
CREATE TABLE wms_lpns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  custody_id uuid NOT NULL,
  policy_version integer NOT NULL,
  receipt_id uuid NOT NULL,
  receipt_kind text GENERATED ALWAYS AS ('receive'::text) STORED,
  code wms_code NOT NULL UNIQUE,
  container text NOT NULL CHECK (container IN ('pallet','tote','carton')),
  FOREIGN KEY (custody_id,policy_version) REFERENCES wms_policies(custody_id,version),
  UNIQUE (id,custody_id)
);

CREATE INDEX wms_container_page ON wms_lpns(custody_id,(code::text COLLATE "C"));

-- Seal receipt lines by appending the movement header last. The deferred
-- foreign key prevents orphan lines and the insert trigger prevents late ones.
CREATE TABLE wms_receipt_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  custody_id uuid NOT NULL, tenant_id uuid NOT NULL, client_id uuid NOT NULL, warehouse_id integer NOT NULL,
  lpn_id uuid NOT NULL, operation_id uuid NOT NULL,
  kind text GENERATED ALWAYS AS ('receive'::text) STORED,
  sku_id uuid NOT NULL, uom wms_code NOT NULL,
  entered_quantity text NOT NULL CHECK (entered_quantity ~ '^(0|[1-9][0-9]{0,18})([.][0-9]{1,6})?$'),
  book_delta bigint NOT NULL CHECK (book_delta>0),
  lot wms_code, serial wms_code, expires_on date,
  FOREIGN KEY (custody_id,tenant_id,client_id,warehouse_id)
    REFERENCES wms_custodies(id,tenant_id,client_id,warehouse_id),
  FOREIGN KEY (lpn_id,custody_id) REFERENCES wms_lpns(id,custody_id),
  FOREIGN KEY (sku_id,custody_id) REFERENCES wms_skus(id,custody_id),
  UNIQUE (tenant_id,client_id,serial),
  UNIQUE (id,lpn_id,custody_id)
);
CREATE UNIQUE INDEX wms_distinct_line ON wms_receipt_lines(operation_id,sku_id,
  coalesce(lot::text,''),coalesce(serial::text,''),coalesce(expires_on,'infinity'::date));
CREATE INDEX wms_container_lines ON wms_receipt_lines(custody_id,lpn_id);

CREATE TABLE wms_movements (
  id uuid PRIMARY KEY,
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  custody_id uuid NOT NULL, lpn_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('receive','putaway','transfer','reserve','unreserve','pick','adjust','ship')),
  source_bin uuid, destination_bin uuid NOT NULL,
  reason text NOT NULL,
  line_id uuid, reserve_delta bigint NOT NULL DEFAULT 0,
  reservation_id uuid UNIQUE REFERENCES wms_movements(id),
  FOREIGN KEY (id,custody_id,kind) REFERENCES wms_operations(id,custody_id,kind),
  FOREIGN KEY (lpn_id,custody_id) REFERENCES wms_lpns(id,custody_id),
  FOREIGN KEY (source_bin,custody_id) REFERENCES wms_bins(id,custody_id),
  FOREIGN KEY (destination_bin,custody_id) REFERENCES wms_bins(id,custody_id),
  FOREIGN KEY (line_id,lpn_id,custody_id) REFERENCES wms_receipt_lines(id,lpn_id,custody_id),
  UNIQUE (id,custody_id,lpn_id,kind),
  CHECK ((kind='receive')=(source_bin IS NULL)),
  CHECK ((kind IN ('reserve','unreserve'))=(line_id IS NOT NULL)),
  CHECK ((kind='unreserve')=(reservation_id IS NOT NULL)),
  CHECK (CASE kind WHEN 'reserve' THEN reserve_delta>0 WHEN 'unreserve' THEN reserve_delta<0 ELSE reserve_delta=0 END)
);
-- A container cannot commit without the receiving event that establishes
-- its first position. The event must name that same container and custody.
ALTER TABLE wms_lpns ADD CONSTRAINT wms_first_position
  FOREIGN KEY (receipt_id,custody_id,id,receipt_kind) REFERENCES wms_movements(id,custody_id,lpn_id,kind)
  DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE wms_receipt_lines ADD CONSTRAINT wms_sealed_receipt
  FOREIGN KEY (operation_id,custody_id,lpn_id,kind) REFERENCES wms_movements(id,custody_id,lpn_id,kind)
  DEFERRABLE INITIALLY DEFERRED;
CREATE UNIQUE INDEX wms_single_receipt ON wms_movements(lpn_id) WHERE kind='receive';
CREATE INDEX wms_position_lookup ON wms_movements(custody_id,lpn_id,seq DESC);
CREATE INDEX wms_history ON wms_movements(custody_id,seq DESC);
CREATE INDEX wms_hold_lookup ON wms_movements(line_id) WHERE line_id IS NOT NULL;

-- Transactional, rebuildable projections. A pallet move changes only the
-- position. Inventory is the sum of receipt deltas, never of container scans.
CREATE VIEW wms_lpn_positions AS
  SELECT DISTINCT ON (custody_id,lpn_id) custody_id,lpn_id,destination_bin AS bin_id,id AS position_event
    FROM wms_movements WHERE kind IN ('receive','putaway','transfer')
    ORDER BY custody_id,lpn_id,seq DESC;

CREATE VIEW wms_line_balances AS
  SELECT l.custody_id,l.lpn_id,l.id AS line_id,l.sku_id,l.lot,l.serial,l.expires_on,
    p.bin_id,p.position_event,b.bucket,l.book_delta AS on_hand,r.reserved,
    CASE WHEN b.bucket='stock' AND (NOT policy.cold_chain OR w.is_cold_storage)
      AND (l.expires_on IS NULL OR l.expires_on>(current_timestamp AT TIME ZONE 'UTC')::date)
      THEN l.book_delta-r.reserved ELSE 0 END AS available
    FROM wms_receipt_lines l JOIN wms_lpn_positions p USING(custody_id,lpn_id)
    JOIN wms_bins b ON b.id=p.bin_id AND b.custody_id=l.custody_id
    JOIN warehouses w ON w.id=b.warehouse_id
    JOIN wms_lpns container ON container.id=l.lpn_id
    JOIN wms_policies policy ON policy.custody_id=l.custody_id AND policy.version=container.policy_version
    CROSS JOIN LATERAL (SELECT coalesce(sum(m.reserve_delta),0) AS reserved
      FROM wms_movements m WHERE m.line_id=l.id) r;

CREATE VIEW wms_inventory_ledger AS
  SELECT m.id,m.seq,m.custody_id,m.lpn_id,m.kind,m.source_bin,m.destination_bin,m.reason,
    o.created_at,o.actor_id,o.receipt_ref,l.id AS line_id,l.sku_id,l.lot,l.serial,l.expires_on,
    CASE WHEN m.kind='receive' THEN l.book_delta ELSE 0 END AS book_delta,m.reserve_delta
  FROM wms_movements m JOIN wms_operations o ON o.id=m.id
  JOIN wms_receipt_lines l ON l.lpn_id=m.lpn_id AND l.custody_id=m.custody_id
    AND (m.line_id IS NULL OR m.line_id=l.id);

-- Identifiers only. Dispatch state and retries belong to future consumers.
CREATE TABLE wms_outbox (
  event_id uuid PRIMARY KEY REFERENCES wms_movements(id),
  custody_id uuid NOT NULL, tenant_id uuid NOT NULL, client_id uuid NOT NULL, warehouse_id integer NOT NULL,
  event_type text NOT NULL, schema_version integer NOT NULL CHECK(schema_version=1),
  occurred_at timestamptz NOT NULL,
  FOREIGN KEY (custody_id,tenant_id,client_id,warehouse_id)
    REFERENCES wms_custodies(id,tenant_id,client_id,warehouse_id)
);

CREATE FUNCTION wms_validate_line() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM wms_custodies WHERE id=NEW.custody_id AND active FOR UPDATE;
  IF NOT FOUND OR EXISTS (SELECT 1 FROM wms_movements WHERE id=NEW.operation_id) THEN
    RAISE EXCEPTION 'sealed receipt' USING ERRCODE='23514';
  END IF;
  PERFORM 1 FROM wms_custody_items s JOIN wms_uoms u ON u.item_id=s.item_id
    WHERE s.id=NEW.sku_id AND s.custody_id=NEW.custody_id AND u.code=NEW.uom
      AND (u.code<>s.base_uom OR (u.numerator=1 AND u.denominator=1))
      AND NEW.entered_quantity::numeric*u.numerator=NEW.book_delta::numeric*u.denominator
      AND s.track_lot=(NEW.lot IS NOT NULL)
      AND s.track_serial=(NEW.serial IS NOT NULL)
      AND s.track_expiry=(NEW.expires_on IS NOT NULL)
      AND (NOT s.track_serial OR NEW.book_delta=1);
  IF NOT FOUND THEN RAISE EXCEPTION 'tracking policy or conversion' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER wms_line_guard BEFORE INSERT ON wms_receipt_lines FOR EACH ROW EXECUTE FUNCTION wms_validate_line();

CREATE FUNCTION wms_guard_movement() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  previous uuid;
  prior text;
  target text;
  cold boolean;
  needs_cold boolean;
BEGIN
  PERFORM 1 FROM wms_custodies WHERE id=NEW.custody_id AND active FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'inactive' USING ERRCODE='23514'; END IF;
  SELECT p.cold_chain INTO needs_cold FROM wms_lpns l JOIN wms_policies p
    ON p.custody_id=l.custody_id AND p.version=l.policy_version
    WHERE l.id=NEW.lpn_id AND l.custody_id=NEW.custody_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'unknown LPN' USING ERRCODE='23514'; END IF;
  SELECT b.bucket,b.cold_chain AND w.is_cold_storage IS TRUE INTO target,cold
    FROM wms_bins b JOIN warehouses w ON w.id=b.warehouse_id
    WHERE b.id=NEW.destination_bin AND b.custody_id=NEW.custody_id AND w.is_active FOR SHARE OF w;
  IF NOT FOUND OR (needs_cold AND NOT cold AND NEW.kind<>'unreserve') THEN RAISE EXCEPTION 'invalid bin' USING ERRCODE='23514'; END IF;
  SELECT p.bin_id,b.bucket INTO previous,prior FROM wms_lpn_positions p JOIN wms_bins b ON b.id=p.bin_id
    WHERE p.lpn_id=NEW.lpn_id AND p.custody_id=NEW.custody_id;
  IF previous IS DISTINCT FROM NEW.source_bin THEN RAISE EXCEPTION 'position changed' USING ERRCODE='23514'; END IF;

  IF NEW.kind='receive' THEN
    -- Check after the custody lock. A new policy could have committed while
    -- the caller waited for its authorization statement to acquire the lock.
    IF EXISTS (SELECT 1 FROM wms_lpns l JOIN wms_policies p ON p.custody_id=l.custody_id
      WHERE l.id=NEW.lpn_id AND p.version>l.policy_version) THEN
      RAISE EXCEPTION 'stale policy' USING ERRCODE='23514', CONSTRAINT='wms_stale_policy';
    END IF;
    IF target<>'receiving' OR NEW.reason<>'inbound' OR NOT EXISTS
      (SELECT 1 FROM wms_receipt_lines WHERE operation_id=NEW.id AND lpn_id=NEW.lpn_id) THEN
      RAISE EXCEPTION 'receipt requires a staged, nonempty container' USING ERRCODE='23514';
    END IF;
  ELSIF NEW.kind='putaway' THEN
    IF prior<>'receiving' OR NOT ((target='stock' AND NEW.reason='passed')
      OR (target='quarantine' AND NEW.reason IN ('damaged','expired','review'))) THEN
      RAISE EXCEPTION 'inspection required' USING ERRCODE='23514';
    END IF;
    IF target='stock' AND EXISTS (SELECT 1 FROM wms_receipt_lines
      WHERE lpn_id=NEW.lpn_id AND expires_on<=(current_timestamp AT TIME ZONE 'UTC')::date) THEN
      RAISE EXCEPTION 'expired' USING ERRCODE='23514', CONSTRAINT='wms_expired';
    END IF;
  ELSIF NEW.kind='transfer' THEN
    IF prior<>target OR previous=NEW.destination_bin OR NEW.reason<>'relocation' OR EXISTS
      (SELECT 1 FROM wms_line_balances WHERE lpn_id=NEW.lpn_id AND reserved>0) THEN
      RAISE EXCEPTION 'unsafe transfer' USING ERRCODE='23514';
    END IF;
  ELSIF NEW.kind IN ('reserve','unreserve') THEN
    IF previous<>NEW.destination_bin OR target<>'stock' OR NEW.reason<>NEW.kind THEN
      RAISE EXCEPTION 'invalid hold' USING ERRCODE='23514';
    END IF;
    IF NEW.kind='reserve' THEN
      PERFORM 1 FROM wms_line_balances WHERE line_id=NEW.line_id AND lpn_id=NEW.lpn_id
        AND custody_id=NEW.custody_id AND available>=NEW.reserve_delta;
      IF NOT FOUND THEN RAISE EXCEPTION 'insufficient' USING ERRCODE='23514', CONSTRAINT='wms_available'; END IF;
    ELSE
      PERFORM 1 FROM wms_movements WHERE id=NEW.reservation_id AND kind='reserve'
        AND custody_id=NEW.custody_id AND line_id=NEW.line_id AND reserve_delta=-NEW.reserve_delta;
      IF NOT FOUND THEN RAISE EXCEPTION 'invalid cancellation' USING ERRCODE='23514'; END IF;
    END IF;
  ELSE
    -- Reserved types cannot dispatch, ship or adjust before subsequent phases.
    RAISE EXCEPTION 'movement unavailable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER wms_check_movement BEFORE INSERT ON wms_movements FOR EACH ROW EXECUTE FUNCTION wms_guard_movement();

CREATE FUNCTION wms_enqueue() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO wms_outbox(event_id,custody_id,tenant_id,client_id,warehouse_id,event_type,schema_version,occurred_at)
    SELECT NEW.id,c.id,c.tenant_id,c.client_id,c.warehouse_id,'wms.inventory.'||NEW.kind||'.v1',1,o.created_at
    FROM wms_custodies c JOIN wms_operations o ON o.custody_id=c.id
    WHERE o.id=NEW.id AND c.id=NEW.custody_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'missing operation' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER wms_event AFTER INSERT ON wms_movements FOR EACH ROW EXECUTE FUNCTION wms_enqueue();

CREATE FUNCTION wms_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'immutable custody record' USING ERRCODE='55000';
END $$;
DO $$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['wms_receipt_lines','wms_movements','wms_operations','wms_lpns',
    'wms_outbox','wms_items','wms_skus','wms_uoms','wms_policies','wms_zones','wms_bins']
  LOOP
    EXECUTE format('CREATE TRIGGER wms_immutable_history BEFORE UPDATE OR DELETE OR TRUNCATE ON %I
      FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable()',tbl);
  END LOOP;
END $$;
CREATE TRIGGER wms_owner_history BEFORE UPDATE OF warehouse_id,client_id,tenant_id,id ON wms_custodies FOR EACH ROW EXECUTE FUNCTION wms_immutable();
CREATE TRIGGER wms_client_history BEFORE UPDATE OF business_id,owner_kind,tenant_id,id ON wms_clients FOR EACH ROW EXECUTE FUNCTION wms_immutable();
CREATE TRIGGER wms_tenant_history BEFORE UPDATE OF operator_business_id,id ON wms_tenants FOR EACH ROW EXECUTE FUNCTION wms_immutable();
COMMIT;
