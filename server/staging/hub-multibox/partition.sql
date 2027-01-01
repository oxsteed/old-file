-- REHEARSAL ONLY. These synthetic projections are NOT replacement production
-- orders, inventory, shipment or payment tables. No runtime role or migration.
CREATE SCHEMA mb;
REVOKE ALL ON SCHEMA mb FROM PUBLIC;
CREATE TABLE mb.actor_scope(actor name PRIMARY KEY, custody uuid NOT NULL);
CREATE TABLE mb.orders(id uuid PRIMARY KEY,custody uuid NOT NULL,buyer uuid NOT NULL,seller uuid NOT NULL,
 origin uuid NOT NULL,destination uuid NOT NULL,quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 10000),
 state text NOT NULL,held_minor bigint NOT NULL,total_minor bigint NOT NULL CHECK(total_minor>0),
 hold_active boolean NOT NULL DEFAULT true,hold_expires_at timestamptz NOT NULL DEFAULT (clock_timestamp()+interval '15 minutes'),
 CHECK (origin<>destination AND buyer<>seller));
CREATE TABLE mb.tasks(id uuid PRIMARY KEY,order_id uuid NOT NULL REFERENCES mb.orders,
 custody uuid NOT NULL,quantity integer NOT NULL CHECK(quantity BETWEEN 1 AND 10000),
 qa_released boolean NOT NULL,damaged boolean NOT NULL,packed_units integer NOT NULL CHECK(packed_units>=0));
CREATE TABLE mb.plans(order_id uuid PRIMARY KEY REFERENCES mb.orders,partition jsonb NOT NULL);
CREATE TABLE mb.boxes(id uuid PRIMARY KEY,order_id uuid NOT NULL REFERENCES mb.plans,units integer NOT NULL CHECK(units>0));
CREATE TABLE mb.box_tasks(box_id uuid NOT NULL REFERENCES mb.boxes,task_id uuid NOT NULL REFERENCES mb.tasks,
 units integer NOT NULL CHECK(units>0),PRIMARY KEY(box_id,task_id));
-- A projected authoritative shipment, not a second parcel/escrow registry.
CREATE TABLE mb.shipments(id uuid PRIMARY KEY,box_id uuid NOT NULL UNIQUE REFERENCES mb.boxes,
 order_id uuid NOT NULL,custody uuid NOT NULL,buyer uuid NOT NULL,seller uuid NOT NULL,origin uuid NOT NULL,destination uuid NOT NULL,
 state text NOT NULL,driver uuid,destination_clerk uuid,pin_proof_id uuid UNIQUE,
 shipping_paid bigint NOT NULL,shipping_hold_minor bigint NOT NULL,shipping_released_minor bigint NOT NULL,shipping_refund_minor bigint NOT NULL,
 shipping_minor bigint NOT NULL CHECK(shipping_minor>0),damaged boolean NOT NULL DEFAULT false,
 return_pending boolean NOT NULL DEFAULT false);
CREATE TABLE mb.events(shipment_id uuid NOT NULL REFERENCES mb.shipments,seq integer NOT NULL,
 kind text NOT NULL,station uuid,actor uuid,PRIMARY KEY(shipment_id,seq));
CREATE FUNCTION mb.immutable() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,mb,pg_temp AS $$
BEGIN RAISE EXCEPTION 'sealed manifest immutable' USING ERRCODE='23514'; END $$;
CREATE TRIGGER plan_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON mb.plans FOR EACH STATEMENT EXECUTE FUNCTION mb.immutable();
CREATE TRIGGER box_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON mb.boxes FOR EACH STATEMENT EXECUTE FUNCTION mb.immutable();
CREATE TRIGGER box_task_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON mb.box_tasks FOR EACH STATEMENT EXECUTE FUNCTION mb.immutable();
-- This candidate seals the WHOLE partition atomically after exact funded,
-- QA-released, packed quantities. It does NOT reserve, pack, ship, deliver,
-- transfer custody, mint a PIN, capture money, issue a refund or adjust stock.
CREATE FUNCTION mb.seal_partition(p_order uuid,p_partition jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,mb,pg_temp AS $$
DECLARE o mb.orders%ROWTYPE; b jsonb; entry jsonb; bid uuid; units integer; total integer;
 canonical jsonb; prior jsonb; n integer; checked integer; expected integer;
BEGIN
 SELECT * INTO STRICT o FROM mb.orders WHERE id=p_order AND custody=(SELECT custody FROM mb.actor_scope WHERE actor=session_user) FOR UPDATE;
 IF o.state<>'packed' OR o.held_minor<>o.total_minor OR NOT o.hold_active OR o.hold_expires_at<=clock_timestamp()
   OR jsonb_typeof(p_partition) IS DISTINCT FROM 'array'
   OR jsonb_array_length(p_partition) NOT BETWEEN 1 AND 50
 THEN RAISE EXCEPTION 'partition ineligible' USING ERRCODE='23514'; END IF;
 -- Bound each nested array before any cast/aggregate.
 FOR b IN SELECT value FROM jsonb_array_elements(p_partition) LOOP
  IF jsonb_typeof(b) IS DISTINCT FROM 'object' OR NOT b ?& array['boxId','entries']
     OR (SELECT count(*) FROM jsonb_object_keys(b))<>2
     OR jsonb_typeof(b->'boxId') IS DISTINCT FROM 'string'
     OR (b->>'boxId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR jsonb_typeof(b->'entries') IS DISTINCT FROM 'array'
     OR jsonb_array_length(b->'entries') NOT BETWEEN 1 AND 100
  THEN RAISE EXCEPTION 'invalid box' USING ERRCODE='23514'; END IF;
  FOR entry IN SELECT value FROM jsonb_array_elements(b->'entries') LOOP
   IF jsonb_typeof(entry) IS DISTINCT FROM 'object' OR NOT entry ?& array['taskId','units']
     OR (SELECT count(*) FROM jsonb_object_keys(entry))<>2
     OR jsonb_typeof(entry->'taskId') IS DISTINCT FROM 'string'
     OR (entry->>'taskId') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR jsonb_typeof(entry->'units') IS DISTINCT FROM 'number'
     OR (entry->>'units') !~ '^[1-9][0-9]{0,4}$' OR (entry->>'units')::integer>10000
   THEN RAISE EXCEPTION 'invalid units' USING ERRCODE='23514'; END IF;
  END LOOP;
 END LOOP;
 -- A reordered exact retry is accepted, a divergent retry never modifies
 -- the sealed order. Lock every actual projected task after the order.
 PERFORM 1 FROM mb.tasks WHERE order_id=p_order ORDER BY id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM mb.tasks WHERE order_id=p_order AND (custody<>o.custody OR NOT qa_released OR damaged OR packed_units<>quantity))
 THEN RAISE EXCEPTION 'task not packed/QA released' USING ERRCODE='23514'; END IF;
 SELECT count(*),coalesce(sum(quantity),0) INTO checked,expected FROM mb.tasks WHERE order_id=p_order;
 IF checked<1 OR expected<>o.quantity THEN RAISE EXCEPTION 'task total mismatch' USING ERRCODE='23514'; END IF;
 WITH proposed AS (
  SELECT (b0->>'boxId')::uuid box_id,(e0->>'taskId')::uuid task_id,(e0->>'units')::integer qty
   FROM jsonb_array_elements(p_partition) b0 CROSS JOIN LATERAL jsonb_array_elements(b0->'entries') e0
 ), task_sums AS (SELECT task_id,sum(qty) qty FROM proposed GROUP BY task_id)
 SELECT count(*),coalesce(sum(t.qty),0) INTO n,total FROM task_sums t
 JOIN mb.tasks ft ON ft.id=t.task_id AND ft.order_id=p_order AND ft.custody=o.custody AND ft.quantity=t.qty;
 IF n<>checked OR total<>o.quantity THEN RAISE EXCEPTION 'task partition mismatch' USING ERRCODE='23514'; END IF;
 IF EXISTS(
  SELECT 1 FROM jsonb_array_elements(p_partition) b0 CROSS JOIN LATERAL jsonb_array_elements(b0->'entries') e0
  LEFT JOIN mb.tasks ft ON ft.id=(e0->>'taskId')::uuid AND ft.order_id=p_order AND ft.custody=o.custody WHERE ft.id IS NULL)
 OR (SELECT count(DISTINCT b0->>'boxId') FROM jsonb_array_elements(p_partition) b0)<>jsonb_array_length(p_partition)
 OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_partition) b0 WHERE
    (SELECT count(DISTINCT e0->>'taskId') FROM jsonb_array_elements(b0->'entries') e0)<>jsonb_array_length(b0->'entries'))
 THEN RAISE EXCEPTION 'foreign or duplicate allocation' USING ERRCODE='23514'; END IF;
 SELECT jsonb_agg(jsonb_build_object('boxId',b0->>'boxId','entries',
   (SELECT jsonb_agg(e0 ORDER BY e0->>'taskId') FROM jsonb_array_elements(b0->'entries') e0)) ORDER BY b0->>'boxId')
 INTO canonical FROM jsonb_array_elements(p_partition) b0;
 SELECT partition INTO prior FROM mb.plans WHERE order_id=p_order;
 IF FOUND THEN
  IF prior=canonical THEN RETURN 'replayed'; END IF;
  RAISE EXCEPTION 'partition conflict' USING ERRCODE='23514';
 END IF;
 INSERT INTO mb.plans VALUES(p_order,canonical);
 FOR b IN SELECT value FROM jsonb_array_elements(canonical) LOOP
  bid=(b->>'boxId')::uuid;
  SELECT sum((e0->>'units')::integer) INTO units FROM jsonb_array_elements(b->'entries') e0;
  INSERT INTO mb.boxes VALUES(bid,p_order,units);
  FOR entry IN SELECT value FROM jsonb_array_elements(b->'entries') LOOP
   INSERT INTO mb.box_tasks VALUES(bid,(entry->>'taskId')::uuid,(entry->>'units')::integer);
  END LOOP;
 END LOOP;
 RETURN 'sealed';
END $$;

-- Only a diagnostic snapshot. Even all_collected does NOT authorize capture,
-- shipment settlement, earnings, stock sale or restock. A later independently
-- reviewed writer must lock canonical rows and commit once in the existing
-- wallet/marketplace/parcel transaction; no business authority is created here.
CREATE FUNCTION mb.reconcile_partition(p_order uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,mb,pg_temp AS $$
DECLARE o mb.orders%ROWTYPE; boxes integer; units integer; delivered integer; delivered_units integer; blocked integer;
BEGIN
 SELECT * INTO STRICT o FROM mb.orders WHERE id=p_order AND custody=(SELECT custody FROM mb.actor_scope WHERE actor=session_user);
 IF NOT EXISTS(SELECT 1 FROM mb.plans WHERE order_id=p_order) THEN RAISE EXCEPTION 'no manifest' USING ERRCODE='23514'; END IF;
 -- All current task bindings/quantities/QA remain exact. A later damage or
 -- revocation cannot become affirmative evidence merely because a plan exists.
 IF EXISTS(SELECT 1 FROM mb.tasks t WHERE t.order_id=p_order AND
   (t.custody<>o.custody OR NOT t.qa_released OR t.damaged OR t.packed_units<>t.quantity
    OR t.quantity IS DISTINCT FROM (SELECT sum(bt.units)::integer FROM mb.box_tasks bt JOIN mb.boxes b ON b.id=bt.box_id WHERE b.order_id=p_order AND bt.task_id=t.id)))
 OR EXISTS(SELECT 1 FROM mb.box_tasks bt JOIN mb.boxes b ON b.id=bt.box_id JOIN mb.tasks t ON t.id=bt.task_id WHERE b.order_id=p_order AND (t.order_id<>p_order OR t.custody<>o.custody))
 THEN RAISE EXCEPTION 'partition evidence drift' USING ERRCODE='23514'; END IF;
 WITH observed AS (
 SELECT b.id,b.units,s.id sid,
  (s.id IS NOT NULL AND s.order_id=o.id AND s.custody=o.custody AND s.buyer=o.buyer AND s.seller=o.seller
    AND s.origin=o.origin AND s.destination=o.destination AND NOT s.damaged AND NOT s.return_pending
    AND s.shipping_paid=s.shipping_minor AND s.shipping_hold_minor=s.shipping_minor AND s.shipping_refund_minor=0
    AND (CASE WHEN s.state='delivered' THEN s.shipping_released_minor=s.shipping_minor AND s.pin_proof_id IS NOT NULL
         ELSE s.shipping_released_minor=0 AND s.pin_proof_id IS NULL END)
    AND s.driver IS NOT NULL AND s.driver NOT IN (o.buyer,o.seller) AND s.destination_clerk IS NOT NULL
    AND s.destination_clerk NOT IN (o.buyer,s.driver)) AS bound,
  s.state,
  (SELECT count(*)=6 AND bool_and(
    CASE e.seq WHEN 1 THEN e.kind='intake' AND e.station=o.origin AND e.actor<>s.driver
    WHEN 2 THEN e.kind='driver_accepted' AND e.station=o.origin AND e.actor=s.driver
    WHEN 3 THEN e.kind='dispatched' AND e.station=o.origin AND e.actor<>s.driver
    WHEN 4 THEN e.kind='handoff_pending' AND e.station=o.destination AND e.actor=s.driver
    WHEN 5 THEN e.kind='arrived_dest' AND e.station=o.destination AND e.actor=s.destination_clerk
    WHEN 6 THEN e.kind='delivered' AND e.station=o.destination AND e.actor=s.destination_clerk
    ELSE false END IS TRUE)
  FROM mb.events e WHERE e.shipment_id=s.id) AS exact_receipt
 FROM mb.boxes b LEFT JOIN mb.shipments s ON s.box_id=b.id WHERE b.order_id=p_order
 )
 SELECT count(*),sum(observed.units),count(*) FILTER(WHERE bound AND state='delivered' AND exact_receipt),
 coalesce(sum(observed.units) FILTER(WHERE bound AND state='delivered' AND exact_receipt),0),
 count(*) FILTER(WHERE sid IS NOT NULL AND (bound IS NOT TRUE OR state IN ('returned','cancelled','damaged') OR (state='delivered' AND exact_receipt IS NOT TRUE)))
 INTO boxes,units,delivered,delivered_units,blocked FROM observed;
 IF boxes<1 OR units<>o.quantity OR EXISTS(
   SELECT 1 FROM mb.boxes b WHERE b.order_id=p_order AND b.units IS DISTINCT FROM
   (SELECT sum(bt.units)::integer FROM mb.box_tasks bt WHERE bt.box_id=b.id))
 OR EXISTS(SELECT 1 FROM mb.shipments s JOIN mb.boxes b ON b.id=s.box_id WHERE s.order_id=p_order AND b.order_id<>p_order)
 THEN RAISE EXCEPTION 'manifest total or shipment binding drift' USING ERRCODE='23514'; END IF;
 RETURN jsonb_build_object('boxes',boxes,'units',units,'collectedBoxes',delivered,'collectedUnits',delivered_units,
   'blockedBoxes',blocked,'allCollected',blocked=0 AND delivered=boxes AND delivered_units=o.quantity AND o.held_minor=o.total_minor AND o.hold_active AND o.hold_expires_at>statement_timestamp() AND o.state IN ('shipped','at_station'),
   'captureAuthorized',false,'restockAuthorized',false);
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA mb FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA mb FROM PUBLIC;
