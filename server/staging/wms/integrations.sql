-- STAGED ONLY after client-billing.sql. No grants, seeds, live registrations,
-- transport, webhook worker, inventory changes or migration runner entry.
BEGIN;

-- A provisioner binds a connection to ONE current merchant owner and site.
-- Rotating a credential never changes this identity or resets replay history.
CREATE TABLE wms_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  custody_id uuid NOT NULL REFERENCES wms_custodies(id),
  owner_id uuid NOT NULL REFERENCES users(id),
  country text NOT NULL CHECK(country ~ '^[A-Z]{2}$'),
  provider text NOT NULL CHECK(provider IN ('shopify','erp','x12')),
  partner text NOT NULL,
  receiver text,
  active boolean NOT NULL DEFAULT false,
  inbound boolean NOT NULL DEFAULT false,
  outbound boolean NOT NULL DEFAULT false,
  outbound_since timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK (CASE provider
    WHEN 'shopify' THEN partner ~ '^[a-z0-9][a-z0-9-]{0,62}[.]myshopify[.]com$' AND receiver IS NULL
    WHEN 'erp' THEN partner ~ '^[A-Z0-9][A-Z0-9._/-]{0,39}$' AND receiver IS NULL
    WHEN 'x12' THEN partner ~ '^[A-Z0-9][A-Z0-9._/-]{0,14}$' AND receiver IS NOT NULL
      AND receiver ~ '^[A-Z0-9][A-Z0-9._/-]{0,14}$' AND receiver<>partner AND NOT outbound END),
  UNIQUE(id,custody_id,provider)
);
CREATE UNIQUE INDEX wms_shop_account ON wms_connections(partner) WHERE provider='shopify';
CREATE UNIQUE INDEX wms_x12_endpoint ON wms_connections(partner,receiver) WHERE provider='x12';
CREATE UNIQUE INDEX wms_erp_endpoint ON wms_connections(custody_id,partner) WHERE provider='erp';
CREATE TRIGGER wms_fixed_connection BEFORE UPDATE OF id,custody_id,owner_id,country,provider,partner,receiver,created_at
  OR DELETE OR TRUNCATE ON wms_connections FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();

-- Outbound permission starts prospectively. Resuming an explicitly paused
-- connection must not backfill events captured during suspension.
CREATE FUNCTION wms_export_cutoff() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT NEW.active OR NOT NEW.outbound THEN NEW.outbound_since:=NULL;
  ELSIF TG_OP='INSERT' OR OLD.outbound_since IS NULL THEN NEW.outbound_since:=clock_timestamp();
  ELSE NEW.outbound_since:=OLD.outbound_since;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER wms_start_exports BEFORE INSERT OR UPDATE ON wms_connections
  FOR EACH ROW EXECUTE FUNCTION wms_export_cutoff();

-- Operational codes only. Bind a signed Shopify variant to just one site.
-- No guessing from mutable product labels, storefront SKUs or customer text.
CREATE TABLE wms_connection_items (
  connection_id uuid NOT NULL, custody_id uuid NOT NULL, provider text NOT NULL,
  external_item wms_code NOT NULL, sku_id uuid NOT NULL,
  CHECK(provider<>'shopify' OR external_item::text ~ '^[1-9][0-9]{0,18}$'),
  FOREIGN KEY(connection_id,custody_id,provider) REFERENCES wms_connections(id,custody_id,provider),
  FOREIGN KEY(sku_id,custody_id) REFERENCES wms_skus(id,custody_id),
  PRIMARY KEY(connection_id,external_item), UNIQUE(connection_id,sku_id),
  UNIQUE(connection_id,custody_id,external_item,sku_id)
);
CREATE UNIQUE INDEX wms_shop_variant_binding ON wms_connection_items(external_item) WHERE provider='shopify';

-- Fixed lock order follows the custody ledger. Recheck ownership, country,
-- portal assignment and connection revocation, including for exact replays.
CREATE FUNCTION wms_lock_connection(link uuid, channel text, direction text)
RETURNS wms_connections LANGUAGE plpgsql AS $$
DECLARE c wms_connections%ROWTYPE; site uuid; region text;
BEGIN
  SELECT custody_id INTO site FROM wms_connections WHERE id=link AND provider=channel;
  IF NOT FOUND THEN RAISE EXCEPTION 'unavailable connection' USING ERRCODE='23514',CONSTRAINT='wms_connection_denied'; END IF;
  region:=wms_lock_merchant(site);
  SELECT b.* INTO c FROM wms_connections b
    JOIN wms_portal_scopes p ON p.id=b.custody_id AND p.owner_id=b.owner_id AND p.country=b.country
    JOIN wms_portal_grants g ON g.custody_id=b.custody_id AND g.user_id=b.owner_id
    JOIN users u ON u.id=g.user_id
    WHERE b.id=link AND b.provider=channel AND b.country=region AND b.active
      AND u.is_active AND u.deleted_at IS NULL AND upper(trim(u.country))=region
      AND CASE direction WHEN 'inbound' THEN b.inbound WHEN 'outbound' THEN b.outbound ELSE false END
    FOR SHARE OF b,g,u;
  IF NOT FOUND THEN RAISE EXCEPTION 'unavailable connection' USING ERRCODE='23514',CONSTRAINT='wms_connection_denied'; END IF;
  RETURN c;
END $$;

-- The accepted document and its lines are the append-only review queue.
-- Store a digest, never a request body, customer profile or commercial terms.
CREATE TABLE wms_integration_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), connection_id uuid NOT NULL,
  custody_id uuid NOT NULL, provider text NOT NULL, schema_version smallint NOT NULL DEFAULT 1 CHECK(schema_version=1),
  kind text NOT NULL, reference wms_code NOT NULL, related wms_code,
  interchange text, group_control text, transaction_control text,
  body_digest text NOT NULL CHECK(body_digest ~ '^[0-9a-f]{64}$'),
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(connection_id,custody_id,provider) REFERENCES wms_connections(id,custody_id,provider),
  CHECK ((provider='shopify' AND kind='orders/create') OR (provider='erp' AND kind IN ('order.created','asn.created'))
    OR (provider='x12' AND kind IN ('850','856','940','945'))),
  CHECK ((kind IN ('856','945'))=(related IS NOT NULL)),
  CHECK ((provider='x12')=(interchange IS NOT NULL) AND (provider='x12')=(group_control IS NOT NULL)
    AND (provider='x12')=(transaction_control IS NOT NULL)),
  CHECK(interchange ~ '^[0-9]{9}$' AND group_control ~ '^[0-9]{1,9}$' AND transaction_control ~ '^[0-9]{4,9}$'),
  UNIQUE(connection_id,interchange), UNIQUE(connection_id,kind,reference),
  UNIQUE(connection_id,body_digest), UNIQUE(id,connection_id,custody_id)
);
CREATE TABLE wms_integration_lines (
  document_id uuid NOT NULL, connection_id uuid NOT NULL, custody_id uuid NOT NULL,
  line_no smallint NOT NULL CHECK(line_no BETWEEN 1 AND 50),
  external_item wms_code NOT NULL, sku_id uuid NOT NULL,
  base_uom wms_code NOT NULL, quantity bigint NOT NULL CHECK(quantity>0),
  FOREIGN KEY(document_id,connection_id,custody_id) REFERENCES wms_integration_documents(id,connection_id,custody_id),
  FOREIGN KEY(connection_id,custody_id,external_item,sku_id)
    REFERENCES wms_connection_items(connection_id,custody_id,external_item,sku_id),
  PRIMARY KEY(document_id,line_no), UNIQUE(document_id,sku_id)
);
-- A sender may retry the same signed document under another transport ID.
-- Reserve every accepted ID against changed-content replay.
CREATE TABLE wms_integration_receipts (
  document_id uuid NOT NULL, connection_id uuid NOT NULL, custody_id uuid NOT NULL,
  delivery_id text NOT NULL CHECK(delivery_id ~ '^[A-Za-z0-9_-]{1,100}$'),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(document_id,connection_id,custody_id) REFERENCES wms_integration_documents(id,connection_id,custody_id),
  PRIMARY KEY(connection_id,delivery_id)
);

CREATE FUNCTION wms_stage_inbound(link uuid, channel text, delivery text, digest_hex text, category text,
  ref text, related_ref text, sender text, recipient text, isa text, gs text, st text,
  products text[], amounts bigint[], measures text[])
RETURNS TABLE(document_id uuid,replay boolean) LANGUAGE plpgsql AS $$
DECLARE c wms_connections%ROWTYPE; prior uuid; doc uuid; is_retry boolean;
  merchant integer; i integer; product_id uuid; variant uuid;
BEGIN
  c:=wms_lock_connection(link,channel,'inbound');
  IF (channel<>'erp' AND sender IS DISTINCT FROM c.partner) OR recipient IS DISTINCT FROM c.receiver THEN
    RAISE EXCEPTION 'unavailable connection' USING ERRCODE='23514',CONSTRAINT='wms_connection_denied';
  END IF;
  SELECT r.document_id INTO prior FROM wms_integration_receipts r WHERE r.connection_id=link AND r.delivery_id=delivery;
  SELECT d.id INTO doc FROM wms_integration_documents d WHERE d.connection_id=link AND d.body_digest=digest_hex
    AND d.kind=category AND d.reference=ref;
  IF prior IS NOT NULL AND prior IS DISTINCT FROM doc THEN
    RAISE EXCEPTION 'conflicting delivery' USING ERRCODE='23505';
  END IF;
  is_retry:=doc IS NOT NULL;
  IF NOT is_retry THEN
    IF coalesce(cardinality(products),0) NOT BETWEEN 1 AND 50 OR array_ndims(products)<>1
      OR array_dims(products) IS DISTINCT FROM array_dims(measures)
      OR array_dims(products) IS DISTINCT FROM array_dims(amounts) OR array_lower(products,1)<>1 THEN
      RAISE EXCEPTION 'invalid lines' USING ERRCODE='23514';
    END IF;
    INSERT INTO wms_integration_documents(connection_id,custody_id,provider,kind,reference,related,
      interchange,group_control,transaction_control,body_digest)
      VALUES(link,c.custody_id,channel,category,ref,related_ref,isa,gs,st,digest_hex) RETURNING id INTO doc;
    SELECT cl.business_id INTO STRICT merchant FROM wms_custodies s JOIN wms_clients cl ON cl.id=s.client_id
      WHERE s.id=c.custody_id;
    FOR i IN 1..cardinality(products) LOOP
      SELECT s.id,s.variant_id INTO product_id,variant FROM wms_connection_items m
        JOIN wms_custody_items s ON s.id=m.sku_id AND s.custody_id=m.custody_id
        WHERE m.connection_id=link AND m.custody_id=c.custody_id AND m.external_item=products[i]
          AND s.base_uom=measures[i] AND (channel<>'shopify' OR s.base_uom='EA');
      IF NOT FOUND OR NOT wms_lock_variant(merchant,variant) THEN
        RAISE EXCEPTION 'unmapped item or unit' USING ERRCODE='23514';
      END IF;
      INSERT INTO wms_integration_lines(document_id,connection_id,custody_id,line_no,external_item,sku_id,base_uom,quantity)
        VALUES(doc,link,c.custody_id,i,products[i],product_id,measures[i],amounts[i]);
    END LOOP;
  END IF;
  IF prior IS NULL THEN
    INSERT INTO wms_integration_receipts(document_id,connection_id,custody_id,delivery_id)
      VALUES(doc,link,c.custody_id,delivery);
  END IF;
  RETURN QUERY SELECT doc,is_retry;
END $$;

-- Shopify/ERP outbound contract v1 publishes signed book deltas only.
-- Each shipment is represented once, even when it consumed several picks.
-- Use existing WMS outbox rows. No trigger on the warehouse write path.
CREATE VIEW wms_integration_sources AS
  SELECT e.event_id,e.custody_id,e.occurred_at,m.kind,m.command_id,
    CASE WHEN m.kind='ship' THEN o.code::text WHEN m.kind='receive' THEN op.receipt_ref::text END AS reference
  FROM wms_outbox e JOIN wms_movements m ON m.id=e.event_id AND m.custody_id=e.custody_id
  JOIN wms_operations op ON op.id=m.id AND op.custody_id=m.custody_id
  LEFT JOIN wms_pick_tasks t ON t.id=m.task_id AND t.custody_id=e.custody_id
  LEFT JOIN wms_out_orders o ON o.id=t.order_id AND o.custody_id=e.custody_id
  WHERE e.schema_version=1 AND e.event_type='wms.inventory.'||m.kind||'.v1'
    AND (m.kind IN ('receive','adjust') OR (m.kind='ship' AND o.id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM wms_movements prev WHERE prev.custody_id=m.custody_id
        AND prev.kind=m.kind AND prev.command_id=m.command_id AND prev.seq<m.seq)));

CREATE TABLE wms_integration_exports (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id uuid NOT NULL, custody_id uuid NOT NULL, provider text NOT NULL CHECK(provider IN ('shopify','erp')),
  source_id uuid NOT NULL REFERENCES wms_outbox(event_id),
  seq bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  schema_version smallint NOT NULL DEFAULT 1 CHECK(schema_version=1),
  prepared_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(connection_id,custody_id,provider) REFERENCES wms_connections(id,custody_id,provider),
  FOREIGN KEY(source_id,custody_id) REFERENCES wms_operations(id,custody_id),
  UNIQUE(connection_id,source_id)
);

CREATE INDEX wms_export_order ON wms_integration_exports(connection_id,seq);

-- Durable recovery after a committed prepare and lost response. No delivery
-- state or subscription cursor is advanced by this read.
CREATE FUNCTION wms_prepared_exports(link uuid,channel text,after_id uuid)
RETURNS TABLE(delivery_id uuid,source_id uuid) LANGUAGE plpgsql AS $$
DECLARE c wms_connections%ROWTYPE; boundary bigint:=0;
BEGIN
  c:=wms_lock_connection(link,channel,'outbound');
  IF after_id IS NOT NULL THEN
    SELECT e.seq INTO boundary FROM wms_integration_exports e WHERE e.id=after_id AND e.connection_id=link;
    IF NOT FOUND THEN RAISE EXCEPTION 'unknown cursor' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN QUERY SELECT e.id,e.source_id FROM wms_integration_exports e
    JOIN wms_outbox o ON o.event_id=e.source_id AND o.custody_id=c.custody_id
    WHERE e.connection_id=link AND e.seq>boundary AND o.occurred_at>=c.outbound_since
    ORDER BY e.seq LIMIT 26;
END $$;

CREATE FUNCTION wms_pending_exports(link uuid,channel text,cursor_id uuid)
RETURNS TABLE(source_id uuid) LANGUAGE plpgsql AS $$
DECLARE c wms_connections%ROWTYPE;
BEGIN
  c:=wms_lock_connection(link,channel,'outbound');
  RETURN QUERY SELECT s.event_id FROM wms_integration_sources s
    WHERE s.custody_id=c.custody_id AND s.occurred_at>=c.outbound_since
      AND (cursor_id IS NULL OR s.event_id>cursor_id)
      AND NOT EXISTS (SELECT 1 FROM wms_integration_exports e WHERE e.connection_id=link AND e.source_id=s.event_id)
    ORDER BY s.event_id LIMIT 26;
END $$;

-- Prepare an immutable pointer to the source, never an assertion that any
-- remote system accepted a delivery. Reassemble on retry from sealed rows.
CREATE FUNCTION wms_prepare_export(link uuid,channel text,source uuid)
RETURNS TABLE(delivery_id uuid,kind text,occurred_at timestamptz,reference text,
  item text,uom text,book_delta text) LANGUAGE plpgsql AS $$
DECLARE c wms_connections%ROWTYPE; evt wms_integration_sources%ROWTYPE;
  delivery uuid; line record; merchant integer;
BEGIN
  c:=wms_lock_connection(link,channel,'outbound');
  SELECT s.* INTO evt FROM wms_integration_sources s
    WHERE s.custody_id=c.custody_id AND s.event_id=source AND s.occurred_at>=c.outbound_since;
  IF NOT FOUND THEN RAISE EXCEPTION 'unavailable event' USING ERRCODE='23514'; END IF;
  SELECT e.id INTO delivery FROM wms_integration_exports e WHERE e.connection_id=link AND e.source_id=source;
  IF NOT FOUND THEN
    INSERT INTO wms_integration_exports(connection_id,custody_id,provider,source_id)
      VALUES(link,c.custody_id,channel,source) RETURNING id INTO delivery;
  END IF;
  SELECT cl.business_id INTO STRICT merchant FROM wms_custodies s JOIN wms_clients cl ON cl.id=s.client_id
    WHERE s.id=c.custody_id;
  FOR line IN
    SELECT x.external_item::text AS product,sku.variant_id,sku.base_uom::text AS measure,sum(l.book_delta)::text AS delta
    FROM wms_inventory_ledger l JOIN wms_custody_items sku ON sku.custody_id=l.custody_id AND sku.id=l.sku_id
    LEFT JOIN wms_connection_items x ON x.connection_id=link AND x.custody_id=l.custody_id AND x.sku_id=l.sku_id
    WHERE l.custody_id=c.custody_id AND l.kind=evt.kind
      AND (l.id=source OR (evt.kind='ship' AND l.command_id=evt.command_id))
    GROUP BY x.external_item,sku.variant_id,sku.base_uom ORDER BY x.external_item::text COLLATE "C"
  LOOP
    IF line.product IS NULL OR (channel='shopify' AND line.measure<>'EA')
       OR NOT wms_lock_variant(merchant,line.variant_id) THEN
      RAISE EXCEPTION 'unmapped event' USING ERRCODE='23514';
    END IF;
    RETURN QUERY SELECT delivery,evt.kind,evt.occurred_at,evt.reference,line.product,line.measure,line.delta;
  END LOOP;
  IF NOT FOUND THEN RAISE EXCEPTION 'empty event' USING ERRCODE='23514'; END IF;
END $$;

DO $$
DECLARE tbl text; routine regprocedure; sch text:=current_schema();
BEGIN
  FOREACH tbl IN ARRAY ARRAY['wms_connection_items','wms_integration_documents','wms_integration_lines',
    'wms_integration_receipts','wms_integration_exports']
  LOOP
    EXECUTE format('CREATE TRIGGER wms_immutable_history BEFORE UPDATE OR DELETE OR TRUNCATE ON %I
      FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable()',tbl);
  END LOOP;
  FOREACH routine IN ARRAY ARRAY['wms_lock_connection(uuid,text,text)',
    'wms_stage_inbound(uuid,text,text,text,text,text,text,text,text,text,text,text,text[],bigint[],text[])',
    'wms_prepared_exports(uuid,text,uuid)','wms_pending_exports(uuid,text,uuid)','wms_prepare_export(uuid,text,uuid)']::regprocedure[]
  LOOP
    EXECUTE format('ALTER FUNCTION %s SECURITY DEFINER',routine);
    EXECUTE format('ALTER FUNCTION %s SET search_path TO pg_catalog,%I,pg_temp',routine,sch);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',routine);
  END LOOP;
END $$;
COMMIT;
