-- STAGED PHASE 4 ONLY. Apply after outbound.sql and the pricing registry.
-- No rates, assignments, worker activation, invoices or payment hooks.
BEGIN;

-- Ownership follows businesses.user_id. An explicit site grant can only
-- narrow access. Neither warehouse staff nor admins inherit client access.
CREATE TABLE wms_portal_grants (
  custody_id uuid REFERENCES wms_custodies(id),
  user_id uuid REFERENCES users(id),
  can_request boolean NOT NULL DEFAULT false,
  can_read_charges boolean NOT NULL DEFAULT false,
  PRIMARY KEY (custody_id,user_id)
);
CREATE TABLE wms_rate_reviewers (
  custody_id uuid REFERENCES wms_custodies(id),
  user_id uuid REFERENCES users(id),
  can_draft boolean NOT NULL DEFAULT false,
  can_approve boolean NOT NULL DEFAULT false,
  PRIMARY KEY (custody_id,user_id)
);
CREATE VIEW wms_merchant_scopes AS
  SELECT c.id,c.tenant_id,c.client_id,c.warehouse_id,b.user_id AS owner_id,
    b.business_name,op.business_name AS operator_name,w.code AS warehouse_code,
    w.name AS warehouse_name,w.country::text AS country
  FROM wms_custodies c JOIN wms_clients cl ON cl.id=c.client_id AND cl.tenant_id=c.tenant_id
  JOIN businesses b ON b.id=cl.business_id AND b.is_active AND b.deleted_at IS NULL
  JOIN wms_tenants t ON t.id=c.tenant_id AND t.active
  JOIN businesses op ON op.id=t.operator_business_id AND op.is_active AND op.deleted_at IS NULL
  JOIN warehouses w ON w.id=c.warehouse_id AND w.is_active
  WHERE c.active AND cl.active AND cl.owner_kind='merchant';
CREATE VIEW wms_portal_scopes AS
  SELECT m.*,g.can_request,g.can_read_charges FROM wms_merchant_scopes m
  JOIN wms_portal_grants g ON g.custody_id=m.id AND g.user_id=m.owner_id
  JOIN users u ON u.id=g.user_id AND u.is_active AND u.deleted_at IS NULL
    AND upper(trim(u.country))=m.country;

-- Same custody lock as floor and outbound. Do not grant the runtime
-- UPDATE on businesses, users, warehouses or provisioner-owned data.
CREATE FUNCTION wms_lock_merchant(site uuid) RETURNS text LANGUAGE plpgsql AS $$
DECLARE region text;
BEGIN
  SELECT w.country::text INTO region FROM wms_custodies c
    JOIN wms_clients cl ON cl.id=c.client_id AND cl.tenant_id=c.tenant_id
    JOIN businesses b ON b.id=cl.business_id AND b.is_active AND b.deleted_at IS NULL
    JOIN wms_tenants t ON t.id=c.tenant_id AND t.active
    JOIN businesses op ON op.id=t.operator_business_id AND op.is_active AND op.deleted_at IS NULL
    JOIN warehouses w ON w.id=c.warehouse_id AND w.is_active
    WHERE c.id=site AND c.active AND cl.active AND cl.owner_kind='merchant'
    FOR UPDATE OF c FOR SHARE OF cl,b,t,op,w;
  IF region IS NULL OR region !~ '^[A-Z]{2}$' THEN
    RAISE EXCEPTION 'unavailable client' USING ERRCODE='23514',CONSTRAINT='wms_client_denied';
  END IF;
  RETURN region;
END $$;

CREATE FUNCTION wms_lock_portal(site uuid,actor uuid,region text) RETURNS boolean LANGUAGE plpgsql AS $$
BEGIN
  IF wms_lock_merchant(site) IS DISTINCT FROM region THEN RETURN false; END IF;
  PERFORM 1 FROM wms_portal_scopes s JOIN wms_portal_grants g ON g.custody_id=s.id AND g.user_id=s.owner_id
    JOIN users u ON u.id=g.user_id
    WHERE s.id=site AND s.owner_id=actor AND s.country=region AND s.can_request
    FOR SHARE OF g,u;
  RETURN FOUND;
END $$;

CREATE TABLE wms_inbound_windows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  custody_id uuid NOT NULL,asn_id uuid NOT NULL,actor_id uuid NOT NULL REFERENCES users(id),
  request_id uuid NOT NULL, starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (isfinite(starts_at) AND isfinite(ends_at) AND starts_at>requested_at AND ends_at>starts_at),
  FOREIGN KEY (asn_id,custody_id) REFERENCES wms_asns(id,custody_id),
  UNIQUE (custody_id,request_id), UNIQUE (custody_id,asn_id)
);
CREATE FUNCTION wms_check_window() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT wms_lock_portal(NEW.custody_id,NEW.actor_id,wms_lock_merchant(NEW.custody_id)) THEN
    RAISE EXCEPTION 'unavailable client' USING ERRCODE='23514',CONSTRAINT='wms_client_denied';
  END IF;
  NEW.requested_at:=clock_timestamp();
  IF EXISTS (SELECT 1 FROM wms_reconciliations WHERE asn_id=NEW.asn_id)
    OR EXISTS (SELECT 1 FROM wms_lpns WHERE asn_id=NEW.asn_id)
    OR NOT EXISTS (SELECT 1 FROM wms_asn_lines WHERE asn_id=NEW.asn_id AND custody_id=NEW.custody_id)
  THEN RAISE EXCEPTION 'notice no longer pending' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER wms_guard_window BEFORE INSERT ON wms_inbound_windows
  FOR EACH ROW EXECUTE FUNCTION wms_check_window();

CREATE FUNCTION wms_lock_rate_review(site uuid,actor uuid,action text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE region text;
BEGIN
  region:=wms_lock_merchant(site);
  PERFORM 1 FROM wms_rate_reviewers g JOIN users u ON g.user_id=u.id
    WHERE g.custody_id=site AND u.id=actor AND u.is_active AND u.deleted_at IS NULL
      AND u.role='super_admin' AND u.totp_enabled
      AND CASE action WHEN 'draft' THEN g.can_draft WHEN 'approve' THEN g.can_approve
        WHEN 'review' THEN g.can_draft OR g.can_approve ELSE false END
    FOR SHARE OF g,u;
  IF NOT FOUND THEN RAISE EXCEPTION 'invalid reviewer' USING ERRCODE='23514',CONSTRAINT='wms_client_denied'; END IF;
  RETURN region;
END $$;

-- Terms are complete, explicit unit rates in one native currency. No
-- implicit waiver, FX conversion or inherited logistics percentage.
CREATE TABLE wms_rate_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  custody_id uuid NOT NULL REFERENCES wms_custodies(id),
  request_id uuid NOT NULL, created_by uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  country text NOT NULL CHECK(country ~ '^[A-Z]{2}$'),
  currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'),
  decimals smallint NOT NULL CHECK(decimals IN (0,2,3)),
  valid_from date NOT NULL, valid_until date NOT NULL,
  CHECK(isfinite(valid_from) AND isfinite(valid_until) AND valid_from<valid_until),
  receive_lpn bigint NOT NULL CHECK(receive_lpn>=0),
  putaway_lpn bigint NOT NULL CHECK(putaway_lpn>=0),
  pick_unit bigint NOT NULL CHECK(pick_unit>=0),
  pack_order bigint NOT NULL CHECK(pack_order>=0),
  ship_order bigint NOT NULL CHECK(ship_order>=0),
  on_hand_lpn_day bigint NOT NULL CHECK(on_hand_lpn_day>=0),
  UNIQUE(custody_id,request_id), UNIQUE(id,custody_id)
);
CREATE TABLE wms_rate_cards (
  draft_id uuid PRIMARY KEY, custody_id uuid NOT NULL,
  version integer NOT NULL CHECK(version>0),
  approval_id uuid NOT NULL, approved_by uuid NOT NULL REFERENCES users(id),
  approved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  pricing_rule_id bigint NOT NULL REFERENCES pricing_rules(id),
  pricing_rule_version integer NOT NULL CHECK(pricing_rule_version>0),
  registry_version integer NOT NULL CHECK(registry_version>0),
  FOREIGN KEY(draft_id,custody_id) REFERENCES wms_rate_drafts(id,custody_id),
  UNIQUE(custody_id,approval_id), UNIQUE(custody_id,version), UNIQUE(draft_id,custody_id)
);
CREATE VIEW wms_approved_rates AS
  SELECT d.*,a.version,a.approved_by,a.approved_at,a.pricing_rule_id,a.pricing_rule_version,a.registry_version
  FROM wms_rate_cards a JOIN wms_rate_drafts d ON a.draft_id=d.id AND a.custody_id=d.custody_id;
CREATE FUNCTION wms_guard_rate() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE terms wms_rate_drafts%ROWTYPE; region text; anchor bigint;
BEGIN
  IF TG_TABLE_NAME='wms_rate_drafts' THEN
    NEW.created_at:=clock_timestamp();
    IF wms_lock_rate_review(NEW.custody_id,NEW.created_by,'draft')<>NEW.country
      OR NEW.valid_from<=(clock_timestamp() AT TIME ZONE 'UTC')::date THEN
      RAISE EXCEPTION 'invalid draft' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END IF;
  region:=wms_lock_rate_review(NEW.custody_id,NEW.approved_by,'approve');
  SELECT * INTO STRICT terms FROM wms_rate_drafts WHERE id=NEW.draft_id AND custody_id=NEW.custody_id;
  PERFORM wms_lock_rate_review(NEW.custody_id,terms.created_by,'draft');
  NEW.approved_at:=clock_timestamp();
  IF terms.created_by=NEW.approved_by OR terms.country<>region
    OR terms.valid_from<=(NEW.approved_at AT TIME ZONE 'UTC')::date
    OR NEW.version<>(SELECT coalesce(max(version),0)+1 FROM wms_rate_cards WHERE custody_id=NEW.custody_id)
    OR EXISTS (SELECT 1 FROM wms_approved_rates r WHERE r.custody_id=NEW.custody_id
      AND r.valid_from<terms.valid_until AND terms.valid_from<r.valid_until)
  THEN RAISE EXCEPTION 'invalid rate activation' USING ERRCODE='23514'; END IF;
  -- Mirror pricingRegistry.findRule at the contract's effective start.
  -- Preserve the registry reference without applying a landed-cost fee.
  SELECT p.id INTO anchor FROM pricing_rules p
    WHERE p.channel='logistics' AND p.status IN ('active','superseded')
      AND (p.country IS NULL OR p.country=region) AND (p.currency IS NULL OR p.currency=terms.currency)
      AND p.effective_from<=terms.valid_from::timestamp AT TIME ZONE 'UTC'
      AND (p.effective_to IS NULL OR p.effective_to>terms.valid_from::timestamp AT TIME ZONE 'UTC')
    ORDER BY (p.country IS NOT NULL) DESC,(p.currency IS NOT NULL) DESC,p.version DESC,p.id DESC
    LIMIT 1 FOR SHARE;
  IF anchor IS DISTINCT FROM NEW.pricing_rule_id OR NOT EXISTS (
    SELECT 1 FROM pricing_rules WHERE id=anchor AND version=NEW.pricing_rule_version
  ) THEN RAISE EXCEPTION 'stale registry anchor' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER wms_check_rate_draft BEFORE INSERT ON wms_rate_drafts FOR EACH ROW EXECUTE FUNCTION wms_guard_rate();
CREATE TRIGGER wms_check_rate_approval BEFORE INSERT ON wms_rate_cards FOR EACH ROW EXECUTE FUNCTION wms_guard_rate();

-- The outbox is immutable. A priced source is its own consumption receipt.
-- Reserve/release/QA are not billing meters. Pack and ship emit one child
-- per task. Only the first child of each command owns the order-level fee.
CREATE INDEX wms_billing_command ON wms_movements(custody_id,command_id,kind,seq)
  WHERE kind IN ('pack','ship');
CREATE INDEX wms_billing_events ON wms_outbox(custody_id,occurred_at,event_id);
CREATE VIEW wms_charge_sources AS
  SELECT e.custody_id,e.event_id,e.occurred_at,
    CASE m.kind WHEN 'receive' THEN 'receive_lpn' WHEN 'putaway' THEN 'putaway_lpn'
      WHEN 'pick' THEN 'pick_unit' WHEN 'pack' THEN 'pack_order' WHEN 'ship' THEN 'ship_order' END AS meter,
    CASE WHEN m.kind='pick' THEN r.reserve_delta ELSE 1::bigint END AS quantity
  FROM wms_outbox e JOIN wms_movements m ON m.id=e.event_id AND m.custody_id=e.custody_id
  JOIN wms_merchant_scopes s ON s.id=e.custody_id AND s.tenant_id=e.tenant_id
    AND s.client_id=e.client_id AND s.warehouse_id=e.warehouse_id
  JOIN wms_bins b ON b.id=m.destination_bin AND b.custody_id=e.custody_id
  LEFT JOIN wms_movements r ON r.id=m.task_id AND r.kind='reserve' AND r.custody_id=m.custody_id
  WHERE e.schema_version=1 AND e.event_type='wms.inventory.'||m.kind||'.v1'
    AND (m.kind IN ('receive','pick') OR (m.kind='putaway' AND b.bucket='stock')
      OR (m.kind IN ('pack','ship') AND NOT EXISTS (
        SELECT 1 FROM wms_movements prev WHERE prev.custody_id=m.custody_id
          AND prev.command_id=m.command_id AND prev.kind=m.kind AND prev.seq<m.seq)));

CREATE TABLE wms_storage_days (
  custody_id uuid REFERENCES wms_custodies(id), storage_day date,
  through_seq bigint NOT NULL CHECK(through_seq>=0),
  captured_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK(isfinite(storage_day) AND storage_day<(captured_at AT TIME ZONE 'UTC')::date),
  PRIMARY KEY (custody_id,storage_day)
);
CREATE TABLE wms_storage_contents (
  custody_id uuid NOT NULL, storage_day date NOT NULL, lpn_id uuid NOT NULL, line_id uuid NOT NULL,
  on_hand bigint NOT NULL CHECK(on_hand>0),
  PRIMARY KEY(custody_id,storage_day,lpn_id,line_id),
  FOREIGN KEY(custody_id,storage_day) REFERENCES wms_storage_days(custody_id,storage_day),
  FOREIGN KEY(line_id,lpn_id,custody_id) REFERENCES wms_receipt_lines(id,lpn_id,custody_id)
);
CREATE TABLE wms_unbilled (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  custody_id uuid NOT NULL, card_id uuid NOT NULL,
  event_id uuid REFERENCES wms_outbox(event_id), storage_day date,
  meter text NOT NULL CHECK(meter IN ('receive_lpn','putaway_lpn','pick_unit','pack_order','ship_order','on_hand_lpn_day')),
  quantity bigint NOT NULL CHECK(quantity>=0), unit_minor bigint NOT NULL CHECK(unit_minor>=0),
  amount_minor numeric(38,0) GENERATED ALWAYS AS (quantity::numeric*unit_minor::numeric) STORED,
  service_day date NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((event_id IS NULL)<>(storage_day IS NULL)),
  CHECK ((meter='on_hand_lpn_day')=(storage_day IS NOT NULL)),
  CHECK (storage_day IS NULL OR service_day=storage_day),
  CHECK (quantity>0 OR storage_day IS NOT NULL),
  FOREIGN KEY(card_id,custody_id) REFERENCES wms_rate_cards(draft_id,custody_id),
  FOREIGN KEY(event_id,custody_id) REFERENCES wms_operations(id,custody_id),
  FOREIGN KEY(custody_id,storage_day) REFERENCES wms_storage_days(custody_id,storage_day),
  UNIQUE(event_id), UNIQUE(custody_id,storage_day)
);
CREATE INDEX wms_client_charge_history ON wms_unbilled(custody_id,seq DESC);
CREATE VIEW wms_charge_history AS
  SELECT u.id,u.custody_id,u.seq,u.meter,u.quantity,u.service_day,u.unit_minor,u.amount_minor,
    r.country,r.currency,r.decimals,r.version,u.recorded_at,
    CASE WHEN m.kind IN ('pick','pack','ship') THEN o.code ELSE a.code END AS reference
  FROM wms_unbilled u JOIN wms_approved_rates r ON r.id=u.card_id AND r.custody_id=u.custody_id
  LEFT JOIN wms_movements m ON m.id=u.event_id AND m.custody_id=u.custody_id
  LEFT JOIN wms_pick_tasks t ON t.id=m.task_id AND t.custody_id=u.custody_id
  LEFT JOIN wms_out_orders o ON o.id=t.order_id AND o.custody_id=u.custody_id
  LEFT JOIN wms_lpns l ON l.id=m.lpn_id AND l.custody_id=u.custody_id
  LEFT JOIN wms_asns a ON a.id=l.asn_id AND a.custody_id=u.custody_id;

CREATE VIEW wms_pending_charges AS
  SELECT e.custody_id,e.event_id FROM wms_charge_sources e
  WHERE NOT EXISTS (SELECT 1 FROM wms_unbilled u WHERE u.event_id=e.event_id);

-- Consumer-only routine. Caller provides exactly one immutable source
-- identity and no amount, actor, currency, event payload or rate override.
CREATE FUNCTION wms_record_charge(site uuid,source_id uuid,closed_day date)
RETURNS TABLE(outcome text,charge_id uuid) LANGUAGE plpgsql AS $$
DECLARE
  region text;
  basis text;
  qty bigint;
  service_date date;
  cutoff timestamptz;
  ceiling_seq bigint;
  terms wms_approved_rates%ROWTYPE;
  price bigint;
  entry uuid;
BEGIN
  IF (source_id IS NULL)=(closed_day IS NULL) THEN RAISE EXCEPTION 'one source required' USING ERRCODE='23514'; END IF;
  region:=wms_lock_merchant(site);
  SELECT id INTO entry FROM wms_unbilled WHERE custody_id=site AND (event_id=source_id OR storage_day=closed_day);
  IF FOUND THEN RETURN QUERY SELECT 'replay'::text,entry; RETURN; END IF;
  IF source_id IS NOT NULL THEN
    SELECT meter,quantity,(occurred_at AT TIME ZONE 'UTC')::date INTO basis,qty,service_date
      FROM wms_charge_sources WHERE custody_id=site AND event_id=source_id AND occurred_at<=clock_timestamp();
    IF NOT FOUND OR qty IS NULL THEN
      RAISE EXCEPTION 'invalid or non-billable event' USING ERRCODE='23514';
    END IF;
  ELSE
    IF NOT isfinite(closed_day) OR closed_day>=(clock_timestamp() AT TIME ZONE 'UTC')::date THEN
      RAISE EXCEPTION 'storage day still open' USING ERRCODE='23514';
    END IF;
    service_date:=closed_day;
    basis:='on_hand_lpn_day';
    cutoff:=(closed_day+1)::timestamp AT TIME ZONE 'UTC';
    -- Capture even an empty day. Reconstruct from the committed book at
    -- that cutoff, never today's positions, availability or held counts.
    IF NOT EXISTS (SELECT 1 FROM wms_storage_days WHERE custody_id=site AND storage_day=closed_day) THEN
      SELECT coalesce(max(m.seq),0) INTO ceiling_seq FROM wms_movements m
        JOIN wms_operations o ON o.id=m.id WHERE m.custody_id=site AND o.created_at<cutoff;
      INSERT INTO wms_storage_days(custody_id,storage_day,through_seq) VALUES (site,closed_day,ceiling_seq);
      -- Keep different products and UOMs separate, even on a mixed pallet.
      INSERT INTO wms_storage_contents(custody_id,storage_day,lpn_id,line_id,on_hand)
        SELECT site,closed_day,lpn_id,line_id,sum(book_delta) FROM wms_inventory_ledger
        WHERE custody_id=site AND created_at<cutoff AND seq<=ceiling_seq
        GROUP BY lpn_id,line_id HAVING sum(book_delta)<>0;
    END IF;
    SELECT count(DISTINCT lpn_id) INTO qty FROM wms_storage_contents WHERE custody_id=site AND storage_day=closed_day;
  END IF;
  SELECT * INTO terms FROM wms_approved_rates
    WHERE custody_id=site AND country=region AND valid_from<=service_date AND service_date<valid_until;
  IF NOT FOUND THEN RETURN QUERY SELECT 'unpriced'::text,NULL::uuid; RETURN; END IF;
  price:=CASE basis WHEN 'receive_lpn' THEN terms.receive_lpn WHEN 'putaway_lpn' THEN terms.putaway_lpn
    WHEN 'pick_unit' THEN terms.pick_unit WHEN 'pack_order' THEN terms.pack_order
    WHEN 'ship_order' THEN terms.ship_order WHEN 'on_hand_lpn_day' THEN terms.on_hand_lpn_day END;
  INSERT INTO wms_unbilled(custody_id,card_id,event_id,storage_day,meter,quantity,unit_minor,service_day)
    VALUES (site,terms.id,source_id,closed_day,basis,qty,price,service_date) RETURNING id INTO entry;
  RETURN QUERY SELECT 'recorded'::text,entry;
END $$;

-- Each execution boundary receives only the routines it needs at integration.
-- Trusted owner, fixed lookup path, no implicit public execution.
DO $$
DECLARE tbl text; routine regprocedure; sch text:=current_schema();
BEGIN
  FOREACH tbl IN ARRAY ARRAY['wms_inbound_windows','wms_rate_drafts','wms_rate_cards',
    'wms_unbilled','wms_storage_days','wms_storage_contents']
  LOOP
    EXECUTE format('CREATE TRIGGER wms_immutable_history BEFORE UPDATE OR DELETE OR TRUNCATE ON %I
      FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable()',tbl);
  END LOOP;
  FOREACH routine IN ARRAY ARRAY['wms_lock_merchant(uuid)','wms_lock_portal(uuid,uuid,text)',
    'wms_check_window()','wms_lock_rate_review(uuid,uuid,text)','wms_guard_rate()',
    'wms_record_charge(uuid,uuid,date)']::regprocedure[]
  LOOP
    EXECUTE format('ALTER FUNCTION %s SECURITY DEFINER',routine);
    EXECUTE format('ALTER FUNCTION %s SET search_path TO pg_catalog,%I,pg_temp',routine,sch);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',routine);
  END LOOP;
END $$;
COMMIT;
