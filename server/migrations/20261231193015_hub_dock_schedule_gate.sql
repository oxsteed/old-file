-- Additive activation-candidate schema; no grants, login, seed, money or feature activation.
-- Retains the reviewed staged constraint and transition definitions verbatim (outer transactions removed).

-- Source: server/staging/dock-yard/scheduling.sql
-- STAGED Dock & Yard Phase 1, after WMS. No runner entry or runtime grants.
-- Provisioning is separate from schedule setup. A grant has one immutable
-- identity, including its custody, operator tenant and physical warehouse.
CREATE TABLE dock_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  custody_id uuid NOT NULL, warehouse_id integer NOT NULL,
  FOREIGN KEY(custody_id,warehouse_id) REFERENCES wms_custodies(id,warehouse_id),
  user_id uuid NOT NULL REFERENCES users(id),
  mode text NOT NULL CHECK(mode IN ('operator','carrier')),
  carrier_business_id integer REFERENCES businesses(id),
  can_setup boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT false,
  CHECK ((mode='carrier')=(carrier_business_id IS NOT NULL)),
  CHECK (NOT can_setup OR mode='operator'),
  UNIQUE(id,custody_id,warehouse_id), UNIQUE(id,user_id)
);
CREATE UNIQUE INDEX dock_staff_once ON dock_grants(user_id,custody_id) WHERE mode='operator';
CREATE UNIQUE INDEX dock_carrier_once ON dock_grants(user_id,custody_id,carrier_business_id) WHERE mode='carrier';
CREATE TRIGGER dock_fixed_grant BEFORE UPDATE OF id,custody_id,warehouse_id,user_id,mode,carrier_business_id
  OR DELETE OR TRUNCATE ON dock_grants FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();

-- Publishing changes a physical facility's shared resource plan for every
-- custody at that warehouse. A custody configuration grant alone is not
-- facility authority. Explicit separate provisioner-only entitlement,
-- default false, bound to the immutable exact operator grant and actor.
CREATE TABLE dock_facility_plan_grants (
  grant_id uuid PRIMARY KEY,
  custody_id uuid NOT NULL,
  warehouse_id integer NOT NULL,
  actor_id uuid NOT NULL,
  active boolean NOT NULL DEFAULT false,
  FOREIGN KEY(grant_id,custody_id,warehouse_id) REFERENCES dock_grants(id,custody_id,warehouse_id),
  FOREIGN KEY(grant_id,actor_id) REFERENCES dock_grants(id,user_id)
);
CREATE FUNCTION dock_facility_plan_grant_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM dock_grants g WHERE g.id=NEW.grant_id AND g.mode='operator') THEN
    RAISE EXCEPTION 'facility publication requires operator' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER dock_facility_plan_operator BEFORE INSERT ON dock_facility_plan_grants
  FOR EACH ROW EXECUTE FUNCTION dock_facility_plan_grant_guard();
CREATE TRIGGER dock_facility_plan_identity BEFORE UPDATE OF grant_id,custody_id,warehouse_id,actor_id
  OR DELETE OR TRUNCATE ON dock_facility_plan_grants FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();
REVOKE ALL ON dock_facility_plan_grants FROM PUBLIC;

-- An inbound request is disclosed to a carrier only by an explicit
-- assignment. It never consumes capacity by itself.
CREATE TABLE dock_invitations (
  window_id uuid PRIMARY KEY REFERENCES wms_inbound_windows(id),
  grant_id uuid NOT NULL REFERENCES dock_grants(id),
  active boolean NOT NULL DEFAULT false,
  UNIQUE(window_id,grant_id)
);
CREATE FUNCTION dock_check_invitation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM dock_grants g JOIN wms_inbound_windows w ON w.custody_id=g.custody_id
    WHERE g.id=NEW.grant_id AND g.mode='carrier' AND w.id=NEW.window_id) THEN
    RAISE EXCEPTION 'invalid invitation' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER dock_match_window BEFORE INSERT ON dock_invitations FOR EACH ROW EXECUTE FUNCTION dock_check_invitation();
CREATE TRIGGER dock_fixed_invitation BEFORE UPDATE OF window_id,grant_id OR DELETE OR TRUNCATE ON dock_invitations
  FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();

CREATE TABLE dock_commands (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  grant_id uuid NOT NULL, actor_id uuid NOT NULL,
  FOREIGN KEY(grant_id,actor_id) REFERENCES dock_grants(id,user_id),
  request_id uuid NOT NULL, fingerprint bytea NOT NULL CHECK(octet_length(fingerprint)=32),
  action text NOT NULL CHECK(action IN ('publish','book','cancel','reschedule','reassign')),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(grant_id,request_id)
);
-- A single physical resource pool for all customers at the warehouse.
CREATE TABLE dock_facilities (
  warehouse_id integer PRIMARY KEY REFERENCES warehouses(id),
  zone text NOT NULL CHECK(zone='UTC' OR zone ~ '^[A-Za-z_]+(/[A-Za-z0-9_+-]+){1,2}$'),
  setup_id uuid NOT NULL UNIQUE REFERENCES dock_commands(id)
);
CREATE TABLE dock_plans (
  id uuid PRIMARY KEY REFERENCES dock_commands(id),
  warehouse_id integer NOT NULL REFERENCES dock_facilities,
  revision integer NOT NULL CHECK(revision>0),
  first_day date NOT NULL, until_day date NOT NULL,
  max_loads integer NOT NULL CHECK(max_loads BETWEEN 1 AND 32),
  labor integer NOT NULL CHECK(labor BETWEEN 1 AND 500),
  CHECK(until_day-first_day BETWEEN 1 AND 366),
  UNIQUE(warehouse_id,revision), UNIQUE(id,warehouse_id)
);
CREATE TABLE dock_hours (
  plan_id uuid REFERENCES dock_plans,
  weekday smallint NOT NULL CHECK(weekday BETWEEN 1 AND 7),
  opens smallint NOT NULL CHECK(opens>=0 AND opens%15=0),
  closes smallint NOT NULL CHECK(closes<=1440 AND closes%15=0 AND closes>opens),
  PRIMARY KEY(plan_id,weekday)
);
CREATE TABLE dock_doors (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  warehouse_id integer NOT NULL REFERENCES dock_facilities,
  code wms_code NOT NULL, UNIQUE(warehouse_id,code), UNIQUE(id,warehouse_id)
);
CREATE DOMAIN dock_capabilities AS text[] CHECK(cardinality(VALUE) BETWEEN 1 AND 5
  AND VALUE <@ ARRAY['ambient','chilled','frozen','liftgate','oversize']::text[]);
CREATE TABLE dock_resources (
  plan_id uuid, door_id bigint, warehouse_id integer NOT NULL, capabilities dock_capabilities NOT NULL,
  FOREIGN KEY(plan_id,warehouse_id) REFERENCES dock_plans(id,warehouse_id),
  FOREIGN KEY(door_id,warehouse_id) REFERENCES dock_doors(id,warehouse_id),
  PRIMARY KEY(plan_id,door_id)
);
CREATE TABLE dock_templates (
  plan_id uuid REFERENCES dock_plans, code wms_code,
  flow text NOT NULL CHECK(flow IN ('inbound','outbound')),
  needs dock_capabilities NOT NULL,
  minutes smallint NOT NULL CHECK(minutes BETWEEN 15 AND 720 AND minutes%15=0),
  workers smallint NOT NULL CHECK(workers BETWEEN 1 AND 500),
  lead_minutes integer NOT NULL CHECK(lead_minutes BETWEEN 0 AND 43200),
  PRIMARY KEY(plan_id,code)
);
CREATE TABLE dock_blackouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), plan_id uuid NOT NULL REFERENCES dock_plans, door_id bigint,
  FOREIGN KEY(plan_id,door_id) REFERENCES dock_resources(plan_id,door_id),
  starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL,
  CHECK(isfinite(starts_at) AND isfinite(ends_at) AND starts_at<ends_at)
);
-- Immutable events contain the full resulting placement. The active table
-- below is a replaceable projection, written only by dock_execute.
CREATE TABLE dock_events (
  id uuid PRIMARY KEY REFERENCES dock_commands(id),
  appointment_id uuid NOT NULL, previous_id uuid UNIQUE,
  carrier_id uuid NOT NULL, custody_id uuid NOT NULL, warehouse_id integer NOT NULL,
  FOREIGN KEY(carrier_id,custody_id,warehouse_id) REFERENCES dock_grants(id,custody_id,warehouse_id),
  window_id uuid, FOREIGN KEY(window_id,carrier_id) REFERENCES dock_invitations(window_id,grant_id),
  plan_id uuid NOT NULL, template wms_code NOT NULL, door_id bigint NOT NULL,
  FOREIGN KEY(plan_id,warehouse_id) REFERENCES dock_plans(id,warehouse_id),
  FOREIGN KEY(plan_id,template) REFERENCES dock_templates(plan_id,code),
  FOREIGN KEY(plan_id,door_id) REFERENCES dock_resources(plan_id,door_id),
  starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL, cancelled boolean NOT NULL,
  CHECK(starts_at<ends_at AND isfinite(starts_at) AND isfinite(ends_at)),
  CHECK((previous_id IS NULL)=(appointment_id=id)),
  UNIQUE(id,appointment_id,carrier_id),
  FOREIGN KEY(previous_id,appointment_id,carrier_id) REFERENCES dock_events(id,appointment_id,carrier_id),
  UNIQUE(id,appointment_id,warehouse_id,door_id,starts_at,ends_at)
);
CREATE TABLE dock_active (
  appointment_id uuid PRIMARY KEY, event_id uuid NOT NULL UNIQUE,
  warehouse_id integer NOT NULL, door_id bigint NOT NULL,
  starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL, window_id uuid UNIQUE,
  FOREIGN KEY(event_id,appointment_id,warehouse_id,door_id,starts_at,ends_at)
    REFERENCES dock_events(id,appointment_id,warehouse_id,door_id,starts_at,ends_at),
  -- Discrete one-door range avoids an extension requirement for equality.
  EXCLUDE USING gist (int8range(door_id,door_id,'[]') WITH &&,tstzrange(starts_at,ends_at,'[)') WITH &&)
);
CREATE INDEX dock_active_site ON dock_active(warehouse_id,starts_at,ends_at);

CREATE VIEW dock_scopes AS
  SELECT g.id,g.mode,g.user_id,g.custody_id,g.warehouse_id,w.code AS warehouse,w.country::text AS country,
    (g.can_setup AND a.can_configure IS TRUE AND EXISTS(SELECT 1 FROM dock_facility_plan_grants fg
      WHERE fg.grant_id=g.id AND fg.custody_id=g.custody_id AND fg.warehouse_id=g.warehouse_id
        AND fg.actor_id=g.user_id AND fg.active)) AS setup, f.zone, g.carrier_business_id,
    op.business_name AS operator_name, cb.business_name AS carrier_name, mb.business_name AS client_name
  FROM dock_grants g JOIN users u ON u.id=g.user_id AND u.is_active AND u.deleted_at IS NULL
  JOIN wms_custodies c ON c.id=g.custody_id AND c.warehouse_id=g.warehouse_id AND c.active
  JOIN wms_tenants t ON t.id=c.tenant_id AND t.active
  JOIN businesses op ON op.id=t.operator_business_id AND op.is_active AND op.deleted_at IS NULL
  JOIN wms_clients cl ON cl.id=c.client_id AND cl.tenant_id=t.id AND cl.active
  JOIN warehouses w ON w.id=c.warehouse_id AND w.is_active AND upper(trim(u.country))=w.country::text
  LEFT JOIN dock_facilities f ON f.warehouse_id=w.id
  LEFT JOIN businesses mb ON mb.id=cl.business_id AND mb.is_active AND mb.deleted_at IS NULL
  LEFT JOIN businesses cb ON cb.id=g.carrier_business_id AND cb.user_id=u.id AND cb.is_active AND cb.deleted_at IS NULL
  LEFT JOIN wms_assignments a ON a.user_id=u.id AND a.custody_id=c.id
  WHERE g.active AND (cl.owner_kind='oxsteed' OR mb.id IS NOT NULL)
    AND ((g.mode='operator' AND a.user_id IS NOT NULL) OR (g.mode='carrier' AND cb.id IS NOT NULL));

CREATE FUNCTION dock_scope_for(actor uuid,region text,side text,access_id uuid) RETURNS dock_scopes
LANGUAGE plpgsql AS $$
DECLARE s dock_scopes%ROWTYPE;
BEGIN
  SELECT * INTO s FROM dock_scopes WHERE id=access_id AND user_id=actor AND mode=side AND country=region;
  IF NOT FOUND THEN RAISE EXCEPTION 'unavailable scope' USING ERRCODE='23514',CONSTRAINT='dock_denied'; END IF;
  RETURN s;
END $$;

CREATE FUNCTION dock_lock(actor uuid,region text,side text,access_id uuid) RETURNS dock_scopes
LANGUAGE plpgsql AS $$
DECLARE s dock_scopes%ROWTYPE;
BEGIN
  s:=dock_scope_for(actor,region,side,access_id);
  -- Stable warehouse lock, covering every custody and every door including initial setup.
  PERFORM pg_advisory_xact_lock(840761,s.warehouse_id);
  PERFORM 1 FROM wms_custodies c JOIN wms_tenants t ON t.id=c.tenant_id
    JOIN wms_clients cl ON cl.id=c.client_id JOIN warehouses w ON w.id=c.warehouse_id
    JOIN businesses b ON b.id=t.operator_business_id WHERE c.id=s.custody_id
    FOR UPDATE OF c FOR SHARE OF t,cl,w,b;
  PERFORM 1 FROM businesses b JOIN wms_clients cl ON cl.business_id=b.id
    JOIN wms_custodies c ON c.client_id=cl.id WHERE c.id=s.custody_id FOR SHARE OF b;
  PERFORM 1 FROM dock_grants g JOIN users u ON u.id=g.user_id WHERE g.id=access_id FOR SHARE OF g,u;
  IF side='operator' THEN
    PERFORM 1 FROM wms_assignments WHERE user_id=actor AND custody_id=s.custody_id FOR SHARE;
  ELSE
    PERFORM 1 FROM businesses WHERE id=s.carrier_business_id FOR SHARE;
  END IF;
  RETURN dock_scope_for(actor,region,side,access_id);
END $$;

CREATE FUNCTION dock_plan(site integer,local_day date) RETURNS dock_plans LANGUAGE sql STABLE AS $$
  SELECT p FROM dock_plans p WHERE p.warehouse_id=site AND p.first_day<=local_day AND local_day<p.until_day
    ORDER BY p.revision DESC LIMIT 1
$$;

CREATE VIEW dock_open_intents AS
  SELECT i.grant_id,w.id,w.custody_id,w.starts_at,w.ends_at,a.code
  FROM dock_invitations i JOIN wms_inbound_windows w ON w.id=i.window_id
  JOIN wms_asns a ON a.id=w.asn_id AND a.custody_id=w.custody_id
  JOIN wms_portal_scopes p ON p.id=w.custody_id AND p.owner_id=w.actor_id AND p.can_request
  WHERE i.active AND NOT EXISTS (SELECT 1 FROM wms_lpns l WHERE l.asn_id=a.id AND l.custody_id=a.custody_id)
    AND NOT EXISTS (SELECT 1 FROM wms_reconciliations r WHERE r.asn_id=a.id AND r.custody_id=a.custody_id);

CREATE FUNCTION dock_current(s dock_scopes,appt uuid) RETURNS dock_events LANGUAGE plpgsql AS $$
DECLARE prior dock_events%ROWTYPE;
BEGIN
  SELECT e.* INTO prior FROM dock_active a JOIN dock_events e ON e.id=a.event_id
    WHERE a.appointment_id=appt AND e.custody_id=s.custody_id AND e.warehouse_id=s.warehouse_id
      AND (s.mode='operator' OR e.carrier_id=s.id);
  IF NOT FOUND THEN RAISE EXCEPTION 'unavailable appointment' USING ERRCODE='23514',CONSTRAINT='dock_denied'; END IF;
  RETURN prior;
END $$;

-- Only generate actual instants. A gap cannot be booked, both repeated
-- wall times have their own UTC start, and a load cannot straddle an
-- offset change. Duration, lead and blackout checks use elapsed time.
CREATE FUNCTION dock_slots(s dock_scopes,local_day date,load_code text,appt uuid,intent uuid)
RETURNS TABLE(plan_id uuid,door_id bigint,door text,starts_at timestamptz,ends_at timestamptz,
  wall text,utc_offset integer) LANGUAGE plpgsql AS $$
DECLARE p dock_plans%ROWTYPE; kind dock_templates%ROWTYPE; prior dock_events%ROWTYPE;
  earliest timestamptz; latest timestamptz:='infinity'; partner uuid:=s.id;
  anchor timestamptz:=local_day::timestamp AT TIME ZONE 'UTC';
BEGIN
  IF s.zone IS NULL THEN RETURN; END IF;
  p:=dock_plan(s.warehouse_id,local_day);
  SELECT t.* INTO kind FROM dock_templates t WHERE t.plan_id=p.id AND t.code=load_code;
  IF NOT FOUND THEN RETURN; END IF;
  earliest:=clock_timestamp()+make_interval(mins=>kind.lead_minutes);
  IF appt IS NOT NULL THEN
    prior:=dock_current(s,appt);
    IF prior.starts_at<=clock_timestamp() OR prior.template<>load_code OR prior.window_id IS DISTINCT FROM intent
       OR NOT EXISTS (SELECT 1 FROM dock_templates t WHERE t.plan_id=prior.plan_id AND t.code=prior.template
                       AND t.flow=kind.flow) THEN RETURN; END IF;
    partner:=prior.carrier_id;
    IF NOT EXISTS (SELECT 1 FROM dock_scopes g WHERE g.id=partner AND g.mode='carrier'
      AND g.custody_id=s.custody_id) THEN RETURN; END IF;
  ELSIF s.mode<>'carrier' THEN RETURN;
  END IF;
  IF intent IS NOT NULL THEN
    IF kind.flow<>'inbound' THEN RETURN; END IF;
    SELECT greatest(earliest,w.starts_at),w.ends_at INTO earliest,latest
      FROM dock_open_intents w WHERE w.id=intent AND w.grant_id=partner AND w.custody_id=s.custody_id
        AND NOT EXISTS (SELECT 1 FROM dock_active a WHERE a.window_id=intent AND a.appointment_id IS DISTINCT FROM appt);
    IF NOT FOUND THEN RETURN; END IF;
  END IF;
  RETURN QUERY
    WITH times AS MATERIALIZED (
      SELECT x AS t,x+make_interval(mins=>kind.minutes) AS finish,x AT TIME ZONE s.zone AS local_start
      FROM generate_series(anchor-interval '15 hours',anchor+interval '39 hours',interval '15 minutes') x
      WHERE x>=earliest AND x+make_interval(mins=>kind.minutes)<=latest
        AND (s.mode<>'operator' OR x=prior.starts_at)
    ), permitted AS MATERIALIZED (
      SELECT t.* FROM times t JOIN dock_hours h ON h.plan_id=p.id AND h.weekday=extract(isodow FROM local_day)
      WHERE t.local_start::date=local_day
        AND t.local_start>=local_day::timestamp+make_interval(mins=>h.opens)
        AND t.local_start+make_interval(mins=>kind.minutes)<=local_day::timestamp+make_interval(mins=>h.closes)
        AND t.finish AT TIME ZONE s.zone=t.local_start+make_interval(mins=>kind.minutes)
    ), occupied AS MATERIALIZED (
      SELECT a.door_id,a.starts_at,a.ends_at,k.workers FROM dock_active a
      JOIN dock_events e ON e.id=a.event_id JOIN dock_templates k ON k.plan_id=e.plan_id AND k.code=e.template
      WHERE a.warehouse_id=s.warehouse_id AND a.appointment_id IS DISTINCT FROM appt
        AND a.ends_at>anchor-interval '15 hours' AND a.starts_at<anchor+interval '39 hours'
    ), feasible AS MATERIALIZED (
      -- Check the peak, not the sum of every booking touching a long load.
      SELECT v.* FROM permitted v WHERE NOT EXISTS (
        SELECT 1 FROM generate_series(v.t,v.finish-interval '15 minutes',interval '15 minutes') point
        LEFT JOIN occupied o ON o.starts_at<=point AND point<o.ends_at
        GROUP BY point HAVING count(o.door_id)>=p.max_loads OR coalesce(sum(o.workers),0)+kind.workers>p.labor
      )
    )
    SELECT p.id,d.id,d.code::text,v.t,v.finish,to_char(v.local_start,'HH24:MI'),
      (extract(epoch FROM (v.local_start-(v.t AT TIME ZONE 'UTC')))/60)::integer
    FROM feasible v CROSS JOIN dock_resources r JOIN dock_doors d ON d.id=r.door_id
    WHERE r.plan_id=p.id AND r.capabilities @> kind.needs
      AND (NOT (kind.needs && ARRAY['chilled','frozen']) OR EXISTS
        (SELECT 1 FROM warehouses w WHERE w.id=s.warehouse_id AND w.is_cold_storage))
      AND (appt IS NULL OR d.id<>prior.door_id OR v.t<>prior.starts_at)
      AND NOT EXISTS (SELECT 1 FROM occupied o WHERE o.door_id=d.id AND o.starts_at<v.finish AND v.t<o.ends_at)
      AND NOT EXISTS (SELECT 1 FROM dock_blackouts b WHERE b.plan_id=p.id
        AND (b.door_id IS NULL OR b.door_id=d.id) AND b.starts_at<v.finish AND v.t<b.ends_at)
    ORDER BY v.t,d.code;
END $$;

-- Effective-dated replacement is safe only if it leaves existing commitments
-- untouched. Operators can publish a different non-overlapping date range.
CREATE FUNCTION dock_publish(s dock_scopes,cmd uuid,body jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE site integer:=s.warehouse_id; tz text:=body->>'zone';
  first_day date:=(body->>'first')::date; end_day date:=(body->>'until')::date;
  rev integer; row_data jsonb; resource bigint; cold boolean;
BEGIN
  IF s.setup IS NOT TRUE OR s.mode<>'operator' THEN
    RAISE EXCEPTION 'configuration denied' USING ERRCODE='23514',CONSTRAINT='dock_denied';
  END IF;
  SELECT coalesce(max(revision),0) INTO rev FROM dock_plans WHERE warehouse_id=site;
  IF rev IS DISTINCT FROM (body->>'revision')::integer OR (s.zone IS NOT NULL AND s.zone<>tz)
     OR NOT EXISTS (SELECT 1 FROM pg_timezone_names WHERE name=tz)
     OR end_day<=(clock_timestamp() AT TIME ZONE tz)::date
     OR EXISTS (SELECT 1 FROM dock_active a WHERE a.warehouse_id=site AND a.ends_at>clock_timestamp()
       AND (a.starts_at AT TIME ZONE tz)::date>=first_day AND (a.starts_at AT TIME ZONE tz)::date<end_day)
  THEN RAISE EXCEPTION 'invalid or occupied plan' USING ERRCODE='23514'; END IF;
  INSERT INTO dock_facilities VALUES(site,tz,cmd) ON CONFLICT DO NOTHING;
  INSERT INTO dock_plans VALUES(cmd,site,rev+1,first_day,end_day,(body->>'concurrent')::int,(body->>'labor')::int);
  SELECT is_cold_storage INTO cold FROM warehouses WHERE id=site;
  FOR row_data IN SELECT * FROM jsonb_array_elements(body->'doors') LOOP
    INSERT INTO dock_doors(warehouse_id,code) VALUES(site,row_data->>'code') ON CONFLICT DO NOTHING;
    SELECT id INTO STRICT resource FROM dock_doors WHERE warehouse_id=site AND code=row_data->>'code';
    IF cold IS NOT TRUE AND (row_data->'capabilities') ?| ARRAY['frozen','chilled'] THEN
      RAISE EXCEPTION 'cold storage unavailable' USING ERRCODE='23514';
    END IF;
    INSERT INTO dock_resources VALUES(cmd,resource,site,ARRAY(SELECT jsonb_array_elements_text(row_data->'capabilities')));
  END LOOP;
  INSERT INTO dock_hours SELECT cmd,h.weekday,h.opens,h.closes
    FROM jsonb_to_recordset(body->'hours') AS h(weekday int,opens int,closes int);
  INSERT INTO dock_templates SELECT cmd,t.code,t.flow,t.needs,t.minutes,t.workers,t.lead
    FROM jsonb_to_recordset(body->'loads') AS t(code text,flow text,needs text[],minutes int,workers int,lead int);
  IF NOT EXISTS (SELECT 1 FROM dock_templates WHERE plan_id=cmd)
     OR NOT EXISTS (SELECT 1 FROM dock_hours WHERE plan_id=cmd)
     OR (body->>'concurrent')::int>(SELECT count(*) FROM dock_resources WHERE plan_id=cmd)
     OR EXISTS (SELECT 1 FROM dock_templates t WHERE t.plan_id=cmd AND (t.workers>(body->>'labor')::int
       OR NOT EXISTS (SELECT 1 FROM dock_hours h WHERE h.plan_id=cmd AND h.closes-h.opens>=t.minutes)
       OR NOT EXISTS (SELECT 1 FROM dock_resources r WHERE r.plan_id=cmd AND r.capabilities @> t.needs)))
  THEN RAISE EXCEPTION 'unschedulable load' USING ERRCODE='23514'; END IF;
  FOR row_data IN SELECT * FROM jsonb_array_elements(body->'blackouts') LOOP
    IF ((row_data->>'start')::timestamptz AT TIME ZONE tz)::date<first_day
       OR (((row_data->>'end')::timestamptz-interval '1 microsecond') AT TIME ZONE tz)::date>=end_day THEN
      RAISE EXCEPTION 'closure outside plan' USING ERRCODE='23514';
    END IF;
    resource:=NULL;
    IF row_data->>'door' IS NOT NULL THEN
      SELECT id INTO resource FROM dock_doors WHERE warehouse_id=site AND code=row_data->>'door';
      IF NOT FOUND THEN RAISE EXCEPTION 'unknown door' USING ERRCODE='23514'; END IF;
    END IF;
    INSERT INTO dock_blackouts(plan_id,door_id,starts_at,ends_at)
      VALUES(cmd,resource,(row_data->>'start')::timestamptz,(row_data->>'end')::timestamptz);
  END LOOP;
END $$;

CREATE FUNCTION dock_execute(actor uuid,region text,side text,access_id uuid,body jsonb)
RETURNS TABLE(event_id uuid,booking_id uuid,replay boolean) LANGUAGE plpgsql AS $$
DECLARE s dock_scopes%ROWTYPE; cmd uuid; action_name text:=body->>'kind'; appt uuid;
  request_key uuid:=(body->>'requestId')::uuid; prior dock_events%ROWTYPE; partner uuid;
  digest bytea:=sha256(convert_to(body::text,'UTF8')); original bytea; intent uuid; selected record;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION 'fresh snapshot required' USING ERRCODE='23514';
  END IF;
  s:=dock_lock(actor,region,side,access_id);
  IF action_name='publish' THEN
    -- Only a physical-plan publish (including exact replay) needs the
    -- facility-wide entitlement. The existing warehouse lock serializes
    -- all physical plans; SHARE prevents provisioner revocation from
    -- racing this authorization. Gate and ordinary booking/operations
    -- do not acquire this separate publication row.
    PERFORM 1 FROM dock_facility_plan_grants fg WHERE fg.grant_id=access_id
      AND fg.custody_id=s.custody_id AND fg.warehouse_id=s.warehouse_id
      AND fg.actor_id=actor AND fg.active FOR SHARE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'facility publication denied' USING ERRCODE='23514',CONSTRAINT='dock_denied';
    END IF;
    s:=dock_scope_for(actor,region,side,access_id);
  END IF;
  IF (action_name='publish' AND NOT s.setup) OR (action_name IN ('book','reschedule') AND side<>'carrier')
    OR (action_name='reassign' AND side<>'operator') THEN
    RAISE EXCEPTION 'action denied' USING ERRCODE='23514',CONSTRAINT='dock_denied';
  END IF;
  SELECT c.id,c.fingerprint INTO cmd,original FROM dock_commands c WHERE c.grant_id=access_id AND c.request_id=request_key;
  IF FOUND THEN
    IF digest<>original THEN RAISE EXCEPTION 'request changed' USING ERRCODE='23505'; END IF;
    SELECT e.appointment_id INTO appt FROM dock_events e WHERE e.id=cmd;
    RETURN QUERY SELECT cmd,appt,true;
    RETURN;
  END IF;
  INSERT INTO dock_commands(grant_id,actor_id,request_id,fingerprint,action)
    VALUES(access_id,actor,request_key,digest,action_name) RETURNING id INTO cmd;
  IF action_name='publish' THEN
    PERFORM dock_publish(s,cmd,body);
  ELSE
    IF action_name='book' THEN
      appt:=cmd;
      partner:=access_id;
      intent:=(body->>'windowId')::uuid;
    ELSE
      appt:=(body->>'appointmentId')::uuid;
      prior:=dock_current(s,appt);
      IF prior.id IS DISTINCT FROM (body->>'expected')::uuid OR prior.starts_at<=clock_timestamp() THEN
        RAISE EXCEPTION 'appointment changed or started' USING ERRCODE='23514';
      END IF;
      intent:=prior.window_id;
      partner:=prior.carrier_id;
    END IF;
    IF action_name='cancel' THEN
      INSERT INTO dock_events VALUES(cmd,appt,prior.id,partner,s.custody_id,s.warehouse_id,intent,
        prior.plan_id,prior.template,prior.door_id,prior.starts_at,prior.ends_at,true);
    ELSE
      IF action_name='reassign' THEN
        PERFORM 1 FROM dock_grants g JOIN users u ON u.id=g.user_id
          JOIN businesses b ON b.id=g.carrier_business_id WHERE g.id=partner FOR SHARE OF g,u,b;
      END IF;
      IF intent IS NOT NULL THEN
        PERFORM 1 FROM dock_invitations WHERE window_id=intent FOR SHARE;
        PERFORM 1 FROM wms_inbound_windows w JOIN wms_portal_grants g ON g.custody_id=w.custody_id
          AND g.user_id=w.actor_id JOIN users u ON u.id=g.user_id WHERE w.id=intent FOR SHARE OF g,u;
      END IF;
      SELECT * INTO selected FROM dock_slots(s,(body->>'day')::date,body->>'load',
        CASE WHEN action_name='book' THEN NULL ELSE appt END,intent) v
        WHERE v.plan_id=(body->>'planId')::uuid AND v.door=body->>'door' AND v.starts_at=(body->>'start')::timestamptz;
      IF NOT FOUND THEN RAISE EXCEPTION 'unavailable slot' USING ERRCODE='23514'; END IF;
      INSERT INTO dock_events VALUES(cmd,appt,prior.id,partner,s.custody_id,s.warehouse_id,intent,
        selected.plan_id,body->>'load',selected.door_id,selected.starts_at,selected.ends_at,false);
    END IF;
    DELETE FROM dock_active WHERE appointment_id=appt;
    INSERT INTO dock_active(appointment_id,event_id,warehouse_id,door_id,starts_at,ends_at,window_id)
      SELECT appointment_id,id,warehouse_id,door_id,starts_at,ends_at,window_id
      FROM dock_events WHERE id=cmd AND NOT cancelled;
  END IF;
  RETURN QUERY SELECT cmd,appt,false;
END $$;

CREATE FUNCTION dock_list(actor uuid,region text,side text)
RETURNS TABLE(id uuid,warehouse text,zone text,setup boolean,operator_name text,client_name text,carrier_name text)
LANGUAGE sql STABLE AS $$
  SELECT s.id,s.warehouse::text,s.zone,s.setup,s.operator_name::text,s.client_name::text,s.carrier_name::text
  FROM dock_scopes s WHERE s.user_id=actor AND s.country=region AND s.mode=side ORDER BY s.warehouse,s.id
$$;

CREATE FUNCTION dock_board(actor uuid,region text,side text,access_id uuid,local_day date)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s dock_scopes%ROWTYPE; p dock_plans%ROWTYPE;
BEGIN
  s:=dock_scope_for(actor,region,side,access_id);
  p:=dock_plan(s.warehouse_id,local_day);
  RETURN jsonb_build_object('id',s.id,'day',local_day,'zone',s.zone,'setup',s.setup,'planId',p.id,
    'revision',(SELECT coalesce(max(revision),0) FROM dock_plans WHERE warehouse_id=s.warehouse_id),
    'doors',coalesce((SELECT jsonb_agg(d.code ORDER BY d.code) FROM dock_resources r JOIN dock_doors d ON d.id=r.door_id
      WHERE r.plan_id=p.id),'[]'::jsonb),
    'loads',coalesce((SELECT jsonb_agg(jsonb_build_object('code',code,'minutes',minutes,'flow',flow,'lead',lead_minutes)
      ORDER BY code) FROM dock_templates WHERE plan_id=p.id),'[]'::jsonb),
    'appointments',coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id',e.appointment_id,'expected',e.id,'door',d.code,'load',e.template,'windowId',e.window_id,
      'carrier',b.business_name,'start',e.starts_at,'end',e.ends_at,'future',e.starts_at>clock_timestamp()) ORDER BY e.starts_at,d.code)
      FROM dock_active a JOIN dock_events e ON e.id=a.event_id JOIN dock_doors d ON d.id=e.door_id
      JOIN dock_grants g ON g.id=e.carrier_id JOIN businesses b ON b.id=g.carrier_business_id
      WHERE a.warehouse_id=s.warehouse_id AND e.custody_id=s.custody_id AND (side='operator' OR e.carrier_id=s.id)
        AND (e.starts_at AT TIME ZONE s.zone)::date=local_day),'[]'::jsonb),
    'intents',coalesce((SELECT jsonb_agg(jsonb_build_object('id',w.id,'code',w.code,'start',w.starts_at,'end',w.ends_at)
        ORDER BY w.starts_at) FROM dock_open_intents w WHERE w.grant_id=s.id AND w.custody_id=s.custody_id
        AND w.ends_at>clock_timestamp() AND (w.starts_at AT TIME ZONE s.zone)::date<=local_day
        AND (w.ends_at AT TIME ZONE s.zone)::date>=local_day
        AND NOT EXISTS (SELECT 1 FROM dock_active a WHERE a.window_id=w.id)),'[]'::jsonb),
    'configuration',CASE WHEN s.setup AND p.id IS NOT NULL THEN jsonb_build_object(
      'zone',s.zone,'first',p.first_day,'until',p.until_day,'concurrent',p.max_loads,'labor',p.labor,
      'doors',(SELECT jsonb_agg(jsonb_build_object('code',d.code,'capabilities',r.capabilities) ORDER BY d.code)
        FROM dock_resources r JOIN dock_doors d ON d.id=r.door_id WHERE r.plan_id=p.id),
      'hours',(SELECT jsonb_agg(jsonb_build_object('weekday',h.weekday,'opens',h.opens,'closes',h.closes)
        ORDER BY h.weekday) FROM dock_hours h WHERE h.plan_id=p.id),
      'loads',(SELECT jsonb_agg(jsonb_build_object('code',t.code,'flow',t.flow,'needs',t.needs,'minutes',t.minutes,
        'workers',t.workers,'lead',t.lead_minutes) ORDER BY t.code) FROM dock_templates t WHERE t.plan_id=p.id),
      'blackouts',coalesce((SELECT jsonb_agg(jsonb_build_object('door',d.code,'start',b.starts_at,'end',b.ends_at)
        ORDER BY b.starts_at,b.id) FROM dock_blackouts b LEFT JOIN dock_doors d ON d.id=b.door_id WHERE b.plan_id=p.id),'[]'::jsonb)
    ) END);
END $$;

CREATE FUNCTION dock_availability(actor uuid,region text,side text,access_id uuid,local_day date,
  load_code text,appt uuid,intent uuid) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s dock_scopes%ROWTYPE;
BEGIN
  s:=dock_scope_for(actor,region,side,access_id);
  RETURN jsonb_build_object('id',access_id,'day',local_day,'zone',s.zone,'load',load_code,
    'slots',coalesce((SELECT jsonb_agg(jsonb_build_object('planId',v.plan_id,'door',v.door,
      'start',v.starts_at,'end',v.ends_at,'wall',v.wall,'offset',v.utc_offset) ORDER BY v.starts_at,v.door)
      FROM dock_slots(s,local_day,load_code,appt,intent) v),'[]'::jsonb));
END $$;

DO $$
DECLARE tbl text; routine regprocedure; sch text:=current_schema();
BEGIN
  FOREACH tbl IN ARRAY ARRAY['dock_commands','dock_events','dock_facilities','dock_plans','dock_hours',
    'dock_resources','dock_doors','dock_templates','dock_blackouts']
  LOOP
    EXECUTE format('CREATE TRIGGER dock_history BEFORE UPDATE OR DELETE OR TRUNCATE ON %I
      FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable()',tbl);
  END LOOP;
  FOREACH routine IN ARRAY ARRAY['dock_facility_plan_grant_guard()','dock_scope_for(uuid,text,text,uuid)','dock_lock(uuid,text,text,uuid)',
    'dock_plan(integer,date)','dock_current(dock_scopes,uuid)','dock_slots(dock_scopes,date,text,uuid,uuid)',
    'dock_publish(dock_scopes,uuid,jsonb)','dock_execute(uuid,text,text,uuid,jsonb)','dock_list(uuid,text,text)',
    'dock_board(uuid,text,text,uuid,date)','dock_availability(uuid,text,text,uuid,date,text,uuid,uuid)']::regprocedure[]
  LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path TO pg_catalog,%I,pg_temp',routine,sch);
    EXECUTE format('ALTER FUNCTION %s SET timezone TO %L',routine,'UTC');
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',routine);
  END LOOP;
END $$;
ALTER FUNCTION dock_list(uuid,text,text) SECURITY DEFINER;
ALTER FUNCTION dock_board(uuid,text,text,uuid,date) SECURITY DEFINER;
ALTER FUNCTION dock_availability(uuid,text,text,uuid,date,text,uuid,uuid) SECURITY DEFINER;
ALTER FUNCTION dock_execute(uuid,text,text,uuid,jsonb) SECURITY DEFINER;

-- Source: server/staging/dock-yard/gate.sql
-- STAGED Phase 3 gate arrival evidence, after scheduling.sql.
-- No migration-runner entry, production mount, login or runtime grant.

-- Explicit gate entitlement layered over the existing operator grant and
-- live WMS assignment. No carrier, admin or inferred driver access.
CREATE TABLE dock_gate_grants (
  grant_id uuid PRIMARY KEY REFERENCES dock_grants(id),
  active boolean NOT NULL DEFAULT false
);
CREATE FUNCTION dock_gate_grant_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM dock_grants WHERE id=NEW.grant_id AND mode='operator') THEN
    RAISE EXCEPTION 'gate entitlement requires operator' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER dock_gate_operator_only BEFORE INSERT ON dock_gate_grants
  FOR EACH ROW EXECUTE FUNCTION dock_gate_grant_guard();
CREATE TRIGGER dock_gate_identity BEFORE UPDATE OF grant_id OR DELETE OR TRUNCATE ON dock_gate_grants
  FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();

-- A staff-attested observation, not a driver identification or a door
-- occupancy record. The composite references prove the exact booked
-- placement, logistics custody, physical facility, carrier and gate actor.
CREATE TABLE dock_arrivals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  grant_id uuid NOT NULL REFERENCES dock_gate_grants(grant_id),
  actor_id uuid NOT NULL,
  request_id uuid NOT NULL,
  appointment_id uuid NOT NULL UNIQUE,
  placement_id uuid NOT NULL,
  carrier_id uuid NOT NULL,
  custody_id uuid NOT NULL,
  warehouse_id integer NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(recorded_at)),
  CHECK(grant_id<>carrier_id),
  FOREIGN KEY(grant_id,actor_id) REFERENCES dock_grants(id,user_id),
  FOREIGN KEY(grant_id,custody_id,warehouse_id) REFERENCES dock_grants(id,custody_id,warehouse_id),
  FOREIGN KEY(carrier_id,custody_id,warehouse_id) REFERENCES dock_grants(id,custody_id,warehouse_id),
  FOREIGN KEY(placement_id,appointment_id,carrier_id) REFERENCES dock_events(id,appointment_id,carrier_id),
  UNIQUE(grant_id,request_id)
);
CREATE TRIGGER dock_arrival_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON dock_arrivals
  FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();

-- Scheduling commands already acquire the same physical warehouse lock
-- as gate recording. Once an arrival has committed, never overwrite its
-- placement by cancellation, reschedule or reassignment, even if early.
-- Operational corrections require a separately reviewed append-only flow.
CREATE FUNCTION dock_arrived_booking_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM dock_arrivals WHERE appointment_id=NEW.appointment_id) THEN
    RAISE EXCEPTION 'arrival already recorded' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER dock_preserve_arrived_booking BEFORE INSERT ON dock_events
  FOR EACH ROW WHEN (NEW.previous_id IS NOT NULL) EXECUTE FUNCTION dock_arrived_booking_guard();

CREATE FUNCTION dock_record_arrival(actor uuid,region text,side text,access_id uuid,
  request_key uuid,appt uuid,expected uuid)
RETURNS TABLE(event_id uuid,booking_id uuid,booked_placement uuid,recorded_at timestamptz,replay boolean)
LANGUAGE plpgsql AS $$
DECLARE s dock_scopes%ROWTYPE; prior dock_events%ROWTYPE; found_arrival dock_arrivals%ROWTYPE;
  observed timestamptz;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION 'fresh snapshot required' USING ERRCODE='23514';
  END IF;
  IF side<>'operator' OR side IS NULL THEN
    RAISE EXCEPTION 'unavailable scope' USING ERRCODE='23514',CONSTRAINT='dock_denied';
  END IF;
  s:=dock_lock(actor,region,side,access_id);
  PERFORM 1 FROM dock_gate_grants g WHERE g.grant_id=access_id AND g.active FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'unavailable scope' USING ERRCODE='23514',CONSTRAINT='dock_denied';
  END IF;

  -- Replay returns only the original acknowledgement to its still-authorized
  -- gate grant. A different appointment or placement is a conflict.
  SELECT a.* INTO found_arrival FROM dock_arrivals a WHERE a.grant_id=access_id AND a.request_id=request_key;
  IF FOUND THEN
    IF found_arrival.appointment_id IS DISTINCT FROM appt OR found_arrival.placement_id IS DISTINCT FROM expected THEN
      RAISE EXCEPTION 'request changed' USING ERRCODE='23505';
    END IF;
    RETURN QUERY SELECT found_arrival.id,found_arrival.appointment_id,found_arrival.placement_id,found_arrival.recorded_at,true;
    RETURN;
  END IF;

  prior:=dock_current(s,appt);
  IF prior.id IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'appointment changed' USING ERRCODE='23514';
  END IF;

  -- Recheck the booked carrier partnership under row locks. A reservation
  -- by itself does not identify or authenticate a driver at the gate.
  PERFORM 1 FROM dock_grants g JOIN users u ON u.id=g.user_id
    JOIN businesses b ON b.id=g.carrier_business_id WHERE g.id=prior.carrier_id FOR SHARE OF g,u,b;
  IF NOT EXISTS (SELECT 1 FROM dock_scopes g WHERE g.id=prior.carrier_id AND g.mode='carrier'
    AND g.custody_id=s.custody_id AND g.warehouse_id=s.warehouse_id) THEN
    RAISE EXCEPTION 'unavailable appointment' USING ERRCODE='23514',CONSTRAINT='dock_denied';
  END IF;

  -- Do not realize a future day's appointment or backdate historical
  -- arrival. Early and late arrivals on the booked local day can be
  -- attested accurately, without inventing a lateness policy.
  observed:=clock_timestamp();
  IF s.zone IS NULL OR (observed AT TIME ZONE s.zone)::date<>(prior.starts_at AT TIME ZONE s.zone)::date THEN
    RAISE EXCEPTION 'appointment outside today' USING ERRCODE='23514';
  END IF;

  INSERT INTO dock_arrivals(grant_id,actor_id,request_id,appointment_id,placement_id,carrier_id,custody_id,warehouse_id,recorded_at)
    VALUES(access_id,actor,request_key,prior.appointment_id,prior.id,prior.carrier_id,s.custody_id,s.warehouse_id,observed)
    RETURNING * INTO found_arrival;
  RETURN QUERY SELECT found_arrival.id,found_arrival.appointment_id,found_arrival.placement_id,found_arrival.recorded_at,false;
END $$;

DO $$
DECLARE routine regprocedure; sch text:=current_schema();
BEGIN
  FOREACH routine IN ARRAY ARRAY['dock_gate_grant_guard()','dock_arrived_booking_guard()',
    'dock_record_arrival(uuid,text,text,uuid,uuid,uuid,uuid)']::regprocedure[]
  LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path TO pg_catalog,%I,pg_temp',routine,sch);
    EXECUTE format('ALTER FUNCTION %s SET timezone TO %L',routine,'UTC');
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',routine);
  END LOOP;
END $$;
ALTER FUNCTION dock_record_arrival(uuid,text,text,uuid,uuid,uuid,uuid) SECURITY DEFINER;
