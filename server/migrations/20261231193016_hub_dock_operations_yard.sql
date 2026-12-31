-- Additive activation-candidate schema; no grants, login, seed, money or feature activation.
-- Retains the reviewed staged constraint and transition definitions verbatim (outer transactions removed).

-- Source: server/staging/dock-yard/operations.sql
-- STAGED Phase 3 staff-attested dock operations, after gate.sql.
-- No migration runner, production grant, launch flag or mounted endpoint.

-- Gate arrival permission alone is not operational door permission.
ALTER TABLE dock_gate_grants ADD COLUMN can_operate boolean NOT NULL DEFAULT false;
-- Exact identity references without duplicating scheduled times in the ledger.
ALTER TABLE dock_arrivals ADD UNIQUE(id,appointment_id,placement_id,custody_id,warehouse_id);
ALTER TABLE dock_events ADD UNIQUE(id,appointment_id,warehouse_id,door_id);

CREATE TABLE dock_operational_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  grant_id uuid NOT NULL REFERENCES dock_gate_grants(grant_id),
  actor_id uuid NOT NULL,
  request_id uuid NOT NULL,
  arrival_id uuid NOT NULL,
  appointment_id uuid NOT NULL,
  placement_id uuid NOT NULL,
  custody_id uuid NOT NULL,
  warehouse_id integer NOT NULL,
  door_id bigint NOT NULL,
  previous_id uuid UNIQUE,
  stage text NOT NULL CHECK(stage IN ('door_assigned','at_door','in_progress','completed','departed')),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(recorded_at)),
  CHECK((previous_id IS NULL)=(stage='door_assigned')),
  FOREIGN KEY(grant_id,actor_id) REFERENCES dock_grants(id,user_id),
  FOREIGN KEY(grant_id,custody_id,warehouse_id) REFERENCES dock_grants(id,custody_id,warehouse_id),
  FOREIGN KEY(arrival_id,appointment_id,placement_id,custody_id,warehouse_id)
    REFERENCES dock_arrivals(id,appointment_id,placement_id,custody_id,warehouse_id),
  FOREIGN KEY(placement_id,appointment_id,warehouse_id,door_id)
    REFERENCES dock_events(id,appointment_id,warehouse_id,door_id),
  FOREIGN KEY(door_id,warehouse_id) REFERENCES dock_doors(id,warehouse_id),
  UNIQUE(id,arrival_id,door_id),
  FOREIGN KEY(previous_id,arrival_id,door_id) REFERENCES dock_operational_events(id,arrival_id,door_id),
  UNIQUE(grant_id,request_id),
  UNIQUE(arrival_id,stage)
);
CREATE INDEX dock_operational_assigned_door ON dock_operational_events(door_id,arrival_id) WHERE stage='door_assigned';
CREATE TRIGGER dock_operational_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON dock_operational_events
  FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();

-- Mutable projection, derived from the immutable door-assigned event and
-- released only by observed departure, not by booking time or completion.
-- The primary key independently prevents two active claims on one door
-- across all custody assignments at the physical warehouse.
CREATE TABLE dock_door_claims (
  door_id bigint PRIMARY KEY,
  arrival_id uuid NOT NULL UNIQUE,
  assignment_id uuid NOT NULL UNIQUE,
  warehouse_id integer NOT NULL,
  FOREIGN KEY(assignment_id,arrival_id,door_id) REFERENCES dock_operational_events(id,arrival_id,door_id),
  FOREIGN KEY(door_id,warehouse_id) REFERENCES dock_doors(id,warehouse_id)
);

-- With no staged yard package there is no yard state; the yard package
-- replaces this internal hook inside its own schema transaction. It is
-- revoked from PUBLIC and is never an application entry point.
CREATE FUNCTION dock_assert_yard_clearance(arrival uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  RETURN;
END $$;

CREATE FUNCTION dock_operational_event_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE arrival_time timestamptz; prior dock_operational_events%ROWTYPE; required_stage text;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION 'fresh snapshot required' USING ERRCODE='23514';
  END IF;
  -- Same warehouse lock as scheduling and gate arrival; the projection's
  -- unique key is an additional fence, not an alternative to that lock.
  PERFORM pg_advisory_xact_lock(840761,NEW.warehouse_id);
  PERFORM dock_assert_yard_clearance(NEW.arrival_id);
  SELECT a.recorded_at INTO arrival_time FROM dock_arrivals a WHERE a.id=NEW.arrival_id;
  IF NOT FOUND OR NEW.recorded_at<arrival_time THEN
    RAISE EXCEPTION 'missing arrival or clock regression' USING ERRCODE='23514';
  END IF;
  IF NEW.previous_id IS NULL THEN
    IF NEW.stage<>'door_assigned' THEN
      RAISE EXCEPTION 'explicit door assignment required' USING ERRCODE='23514';
    END IF;
    -- Reconcile against the authoritative ledger even if a claim projection
    -- has been lost. A missing projection must never free an occupied door.
    IF EXISTS (SELECT 1 FROM dock_operational_events e WHERE e.door_id=NEW.door_id AND e.stage='door_assigned'
      AND NOT EXISTS (SELECT 1 FROM dock_operational_events d WHERE d.arrival_id=e.arrival_id AND d.stage='departed')) THEN
      RAISE EXCEPTION 'actual door already assigned' USING ERRCODE='23505';
    END IF;
  ELSE
    SELECT e.* INTO prior FROM dock_operational_events e
      WHERE e.id=NEW.previous_id AND e.arrival_id=NEW.arrival_id AND e.door_id=NEW.door_id;
    required_stage:=CASE prior.stage WHEN 'door_assigned' THEN 'at_door' WHEN 'at_door' THEN 'in_progress'
      WHEN 'in_progress' THEN 'completed' WHEN 'completed' THEN 'departed' END;
    IF NOT FOUND OR NEW.stage IS DISTINCT FROM required_stage OR NEW.recorded_at<prior.recorded_at THEN
      RAISE EXCEPTION 'operational transition changed or clock regression' USING ERRCODE='23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM dock_door_claims c JOIN dock_operational_events a ON a.id=c.assignment_id
      AND a.arrival_id=c.arrival_id AND a.door_id=c.door_id AND a.stage='door_assigned'
      WHERE c.arrival_id=NEW.arrival_id AND c.door_id=NEW.door_id AND c.warehouse_id=NEW.warehouse_id) THEN
      RAISE EXCEPTION 'missing actual door claim' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER dock_operational_guard BEFORE INSERT ON dock_operational_events
  FOR EACH ROW EXECUTE FUNCTION dock_operational_event_guard();

CREATE FUNCTION dock_operational_claim_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.stage='door_assigned' THEN
    INSERT INTO dock_door_claims(door_id,arrival_id,assignment_id,warehouse_id)
      VALUES(NEW.door_id,NEW.arrival_id,NEW.id,NEW.warehouse_id);
  ELSIF NEW.stage='departed' THEN
    DELETE FROM dock_door_claims WHERE arrival_id=NEW.arrival_id AND door_id=NEW.door_id AND warehouse_id=NEW.warehouse_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'missing actual door claim' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER dock_operational_projection AFTER INSERT ON dock_operational_events
  FOR EACH ROW EXECUTE FUNCTION dock_operational_claim_update();

CREATE FUNCTION dock_ops_leaf(arrival uuid) RETURNS dock_operational_events LANGUAGE sql STABLE AS $$
  SELECT e.* FROM dock_operational_events e WHERE e.arrival_id=arrival
    AND NOT EXISTS (SELECT 1 FROM dock_operational_events n WHERE n.previous_id=e.id)
$$;

CREATE FUNCTION dock_record_operation(actor uuid,region text,side text,access_id uuid,request_key uuid,
  appt uuid,arrival uuid,expected uuid,op_name text,observed_door text)
RETURNS TABLE(event_id uuid,booking_id uuid,arrival_event uuid,booked_placement uuid,stage text,
  door text,recorded_at timestamptz,replay boolean)
LANGUAGE plpgsql AS $$
DECLARE s dock_scopes%ROWTYPE; booked dock_events%ROWTYPE; evidence dock_arrivals%ROWTYPE;
  last_event dock_operational_events%ROWTYPE; original dock_operational_events%ROWTYPE;
  actual_door text;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION 'fresh snapshot required' USING ERRCODE='23514';
  END IF;
  IF side IS DISTINCT FROM 'operator' THEN
    RAISE EXCEPTION 'unavailable scope' USING ERRCODE='23514',CONSTRAINT='dock_denied';
  END IF;
  s:=dock_lock(actor,region,side,access_id);
  PERFORM 1 FROM dock_gate_grants g WHERE g.grant_id=access_id AND g.active AND g.can_operate FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'unavailable scope' USING ERRCODE='23514',CONSTRAINT='dock_denied';
  END IF;

  SELECT e.* INTO original FROM dock_operational_events e WHERE e.grant_id=access_id AND e.request_id=request_key;
  IF FOUND THEN
    SELECT d.code::text INTO STRICT actual_door FROM dock_doors d WHERE d.id=original.door_id AND d.warehouse_id=s.warehouse_id;
    IF original.appointment_id IS DISTINCT FROM appt OR original.arrival_id IS DISTINCT FROM arrival
      OR coalesce(original.previous_id,original.arrival_id) IS DISTINCT FROM expected
      OR original.stage IS DISTINCT FROM op_name OR actual_door IS DISTINCT FROM observed_door THEN
      RAISE EXCEPTION 'request changed' USING ERRCODE='23505';
    END IF;
    RETURN QUERY SELECT original.id,original.appointment_id,original.arrival_id,original.placement_id,
      original.stage,actual_door,original.recorded_at,true;
    RETURN;
  END IF;

  booked:=dock_current(s,appt);
  SELECT a.* INTO evidence FROM dock_arrivals a WHERE a.id=arrival AND a.appointment_id=booked.appointment_id
    AND a.placement_id=booked.id AND a.custody_id=s.custody_id AND a.warehouse_id=s.warehouse_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'unavailable arrival' USING ERRCODE='23514',CONSTRAINT='dock_denied';
  END IF;
  SELECT d.code::text INTO STRICT actual_door FROM dock_doors d WHERE d.id=booked.door_id AND d.warehouse_id=s.warehouse_id;
  -- An explicit operator assignment must match the immutable booked door.
  -- If a different physical door or yard spot is needed, no safe reassign
  -- or yard workflow is available yet; fail closed.
  IF actual_door IS DISTINCT FROM observed_door THEN
    RAISE EXCEPTION 'unverified physical door' USING ERRCODE='23514';
  END IF;
  last_event:=dock_ops_leaf(evidence.id);
  IF coalesce(last_event.id,evidence.id) IS DISTINCT FROM expected THEN
    RAISE EXCEPTION 'operational event changed' USING ERRCODE='23514';
  END IF;
  -- The insert trigger verifies the stage, time order and active claim;
  -- the after-insert trigger maintains the single actual door reservation.
  INSERT INTO dock_operational_events(grant_id,actor_id,request_id,arrival_id,appointment_id,placement_id,
    custody_id,warehouse_id,door_id,previous_id,stage,recorded_at)
    VALUES(access_id,actor,request_key,evidence.id,booked.appointment_id,booked.id,s.custody_id,s.warehouse_id,
      booked.door_id,last_event.id,op_name,clock_timestamp()) RETURNING * INTO original;
  RETURN QUERY SELECT original.id,original.appointment_id,original.arrival_id,original.placement_id,
    original.stage,actual_door,original.recorded_at,false;
END $$;

CREATE FUNCTION dock_operation_summary(actor uuid,region text,side text,access_id uuid,appt uuid)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s dock_scopes%ROWTYPE; booked dock_events%ROWTYPE; evidence dock_arrivals%ROWTYPE;
  leaf dock_operational_events%ROWTYPE; door_code text; assigned timestamptz; at_door timestamptz;
  started timestamptz; finished timestamptz; departed timestamptz;
BEGIN
  IF side IS DISTINCT FROM 'operator' THEN
    RAISE EXCEPTION 'unavailable scope' USING ERRCODE='23514',CONSTRAINT='dock_denied';
  END IF;
  s:=dock_scope_for(actor,region,side,access_id);
  IF NOT EXISTS (SELECT 1 FROM dock_gate_grants g WHERE g.grant_id=access_id AND g.active AND g.can_operate) THEN
    RAISE EXCEPTION 'unavailable scope' USING ERRCODE='23514',CONSTRAINT='dock_denied';
  END IF;
  booked:=dock_current(s,appt);
  SELECT a.* INTO evidence FROM dock_arrivals a WHERE a.appointment_id=booked.appointment_id;
  IF evidence.id IS NOT NULL THEN
    IF evidence.placement_id IS DISTINCT FROM booked.id OR evidence.custody_id IS DISTINCT FROM s.custody_id
      OR evidence.warehouse_id IS DISTINCT FROM s.warehouse_id THEN
      RAISE EXCEPTION 'arrival placement projection mismatch' USING ERRCODE='23514';
    END IF;
    leaf:=dock_ops_leaf(evidence.id);
    IF leaf.id IS NOT NULL THEN PERFORM dock_assert_yard_clearance(evidence.id); END IF;
    SELECT max(e.recorded_at) FILTER (WHERE e.stage='door_assigned'),
      max(e.recorded_at) FILTER (WHERE e.stage='at_door'),max(e.recorded_at) FILTER (WHERE e.stage='in_progress'),
      max(e.recorded_at) FILTER (WHERE e.stage='completed'),max(e.recorded_at) FILTER (WHERE e.stage='departed')
      INTO assigned,at_door,started,finished,departed FROM dock_operational_events e WHERE e.arrival_id=evidence.id;
    IF assigned IS NOT NULL THEN
      SELECT d.code::text INTO STRICT door_code FROM dock_doors d WHERE d.id=booked.door_id AND d.warehouse_id=s.warehouse_id;
      IF (departed IS NULL AND NOT EXISTS (SELECT 1 FROM dock_door_claims c
        JOIN dock_operational_events a ON a.id=c.assignment_id AND a.arrival_id=c.arrival_id AND a.door_id=c.door_id
          AND a.stage='door_assigned'
        WHERE c.arrival_id=evidence.id AND c.door_id=booked.door_id AND c.warehouse_id=s.warehouse_id))
        OR (departed IS NOT NULL AND EXISTS (SELECT 1 FROM dock_door_claims c WHERE c.arrival_id=evidence.id)) THEN
        RAISE EXCEPTION 'actual door projection mismatch' USING ERRCODE='23514';
      END IF;
    END IF;
  END IF;
  RETURN jsonb_build_object('id',s.id,'appointmentId',booked.appointment_id,'placementId',booked.id,
    'arrivalId',evidence.id,'expected',coalesce(leaf.id,evidence.id),
    'state',coalesce(leaf.stage,CASE WHEN evidence.id IS NULL THEN 'scheduled' ELSE 'arrived' END),
    'evidence',CASE WHEN evidence.id IS NOT NULL THEN 'staff_attested' END,
    'scheduledStart',booked.starts_at,'scheduledEnd',booked.ends_at,'assignedDoor',door_code,
    'arrivalRecordedAt',evidence.recorded_at,'doorAssignedAt',assigned,'atDoorAt',at_door,
    'serviceStartedAt',started,'completedAt',finished,'departedAt',departed,
    -- Numeric text preserves exact elapsed seconds without floating rounding.
    -- No dwell estimate before departure, no invented on-time threshold.
    'arrivalOffsetSeconds',CASE WHEN evidence.id IS NOT NULL THEN extract(epoch FROM (evidence.recorded_at-booked.starts_at))::text END,
    'dwellSeconds',CASE WHEN departed IS NOT NULL THEN extract(epoch FROM (departed-evidence.recorded_at))::text END,
    'serviceSeconds',CASE WHEN finished IS NOT NULL THEN extract(epoch FROM (finished-started))::text END,
    'onTime',NULL::boolean,'asOf',clock_timestamp());
END $$;

DO $$
DECLARE routine regprocedure; sch text:=current_schema();
BEGIN
  FOREACH routine IN ARRAY ARRAY['dock_assert_yard_clearance(uuid)','dock_operational_event_guard()','dock_operational_claim_update()','dock_ops_leaf(uuid)',
    'dock_record_operation(uuid,text,text,uuid,uuid,uuid,uuid,uuid,text,text)',
    'dock_operation_summary(uuid,text,text,uuid,uuid)']::regprocedure[]
  LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path TO pg_catalog,%I,pg_temp',routine,sch);
    EXECUTE format('ALTER FUNCTION %s SET timezone TO %L',routine,'UTC');
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',routine);
  END LOOP;
END $$;
ALTER FUNCTION dock_record_operation(uuid,text,text,uuid,uuid,uuid,uuid,uuid,text,text) SECURITY DEFINER;
ALTER FUNCTION dock_operation_summary(uuid,text,text,uuid,uuid) SECURITY DEFINER;

-- Source: server/staging/dock-yard/yard-staging.sql
-- STAGED staff-attested yard spot staging, after operations.sql.
-- No provisioning, migration runner, driver credentials or production mount.

ALTER TABLE dock_gate_grants ADD COLUMN can_stage_yard boolean NOT NULL DEFAULT false;

-- Provisioner-controlled physical single-capacity spots. A code describes
-- a facility resource, never a vehicle, seal, driver or merchant.
CREATE TABLE dock_yard_spots (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  warehouse_id integer NOT NULL REFERENCES dock_facilities(warehouse_id),
  code wms_code NOT NULL,
  active boolean NOT NULL DEFAULT false,
  UNIQUE(warehouse_id,code),UNIQUE(id,warehouse_id)
);
CREATE TRIGGER dock_yard_spot_identity BEFORE UPDATE OF id,warehouse_id,code OR DELETE OR TRUNCATE ON dock_yard_spots
  FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();

CREATE TABLE dock_yard_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  grant_id uuid NOT NULL REFERENCES dock_gate_grants(grant_id),
  actor_id uuid NOT NULL,
  request_id uuid NOT NULL,
  arrival_id uuid NOT NULL,
  appointment_id uuid NOT NULL,
  placement_id uuid NOT NULL,
  custody_id uuid NOT NULL,
  warehouse_id integer NOT NULL,
  spot_id uuid NOT NULL,
  previous_id uuid UNIQUE,
  stage text NOT NULL CHECK(stage IN ('spot_assigned','parked','spot_cleared')),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp() CHECK(isfinite(recorded_at)),
  CHECK((previous_id IS NULL)=(stage='spot_assigned')),
  FOREIGN KEY(grant_id,actor_id) REFERENCES dock_grants(id,user_id),
  FOREIGN KEY(grant_id,custody_id,warehouse_id) REFERENCES dock_grants(id,custody_id,warehouse_id),
  FOREIGN KEY(arrival_id,appointment_id,placement_id,custody_id,warehouse_id)
    REFERENCES dock_arrivals(id,appointment_id,placement_id,custody_id,warehouse_id),
  FOREIGN KEY(spot_id,warehouse_id) REFERENCES dock_yard_spots(id,warehouse_id),
  UNIQUE(id,arrival_id,spot_id),
  FOREIGN KEY(previous_id,arrival_id,spot_id) REFERENCES dock_yard_events(id,arrival_id,spot_id),
  UNIQUE(grant_id,request_id),UNIQUE(arrival_id,stage)
);
CREATE INDEX dock_yard_assigned_spot ON dock_yard_events(spot_id,arrival_id) WHERE stage='spot_assigned';
CREATE TRIGGER dock_yard_history BEFORE UPDATE OR DELETE OR TRUNCATE ON dock_yard_events
  FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();

-- Actual physical spot claim, not a booking or assumed parked observation.
CREATE TABLE dock_yard_claims (
  spot_id uuid PRIMARY KEY,
  arrival_id uuid NOT NULL UNIQUE,
  assignment_id uuid NOT NULL UNIQUE,
  warehouse_id integer NOT NULL,
  FOREIGN KEY(assignment_id,arrival_id,spot_id) REFERENCES dock_yard_events(id,arrival_id,spot_id),
  FOREIGN KEY(spot_id,warehouse_id) REFERENCES dock_yard_spots(id,warehouse_id)
);

-- Replace the internal operation-side hook atomically with this stage.
-- No door operation can start while an assigned yard spot has not been
-- observed clear, even if its mutable claim projection has been lost.
CREATE OR REPLACE FUNCTION dock_assert_yard_clearance(arrival uuid) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM dock_yard_events e WHERE e.arrival_id=arrival
      AND NOT EXISTS (SELECT 1 FROM dock_yard_events c WHERE c.arrival_id=arrival AND c.stage='spot_cleared'))
    OR EXISTS (SELECT 1 FROM dock_yard_claims c WHERE c.arrival_id=arrival) THEN
    RAISE EXCEPTION 'yard spot not observed clear' USING ERRCODE='23514';
  END IF;
END $$;

CREATE FUNCTION dock_yard_event_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE arrival_time timestamptz; prior dock_yard_events%ROWTYPE; next_stage text;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION 'fresh snapshot required' USING ERRCODE='23514';
  END IF;
  PERFORM pg_advisory_xact_lock(840761,NEW.warehouse_id);
  SELECT a.recorded_at INTO arrival_time FROM dock_arrivals a WHERE a.id=NEW.arrival_id;
  IF NOT FOUND OR NEW.recorded_at<arrival_time THEN
    RAISE EXCEPTION 'missing arrival or clock regression' USING ERRCODE='23514';
  END IF;
  -- Once a load has entered the explicit door-execution chain there is
  -- no safe yard reassignment or repeated visit in this contract.
  IF EXISTS (SELECT 1 FROM dock_operational_events e WHERE e.arrival_id=NEW.arrival_id)
    OR EXISTS (SELECT 1 FROM dock_door_claims c WHERE c.arrival_id=NEW.arrival_id) THEN
    RAISE EXCEPTION 'door operation already observed' USING ERRCODE='23514';
  END IF;
  IF NEW.previous_id IS NULL THEN
    IF NEW.stage<>'spot_assigned' THEN
      RAISE EXCEPTION 'explicit yard spot assignment required' USING ERRCODE='23514';
    END IF;
    PERFORM 1 FROM dock_yard_spots s WHERE s.id=NEW.spot_id AND s.warehouse_id=NEW.warehouse_id AND s.active FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'unavailable yard spot' USING ERRCODE='23514'; END IF;
    IF EXISTS (SELECT 1 FROM dock_yard_events e WHERE e.spot_id=NEW.spot_id AND e.stage='spot_assigned'
      AND NOT EXISTS (SELECT 1 FROM dock_yard_events c WHERE c.arrival_id=e.arrival_id AND c.stage='spot_cleared')) THEN
      RAISE EXCEPTION 'yard spot already assigned' USING ERRCODE='23505';
    END IF;
  ELSE
    SELECT e.* INTO prior FROM dock_yard_events e
      WHERE e.id=NEW.previous_id AND e.arrival_id=NEW.arrival_id AND e.spot_id=NEW.spot_id;
    next_stage:=CASE prior.stage WHEN 'spot_assigned' THEN 'parked' WHEN 'parked' THEN 'spot_cleared' END;
    IF NOT FOUND OR NEW.stage IS DISTINCT FROM next_stage OR NEW.recorded_at<prior.recorded_at THEN
      RAISE EXCEPTION 'yard transition changed or clock regression' USING ERRCODE='23514';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM dock_yard_claims c JOIN dock_yard_events a ON a.id=c.assignment_id
      AND a.arrival_id=c.arrival_id AND a.spot_id=c.spot_id AND a.stage='spot_assigned'
      WHERE c.arrival_id=NEW.arrival_id AND c.spot_id=NEW.spot_id AND c.warehouse_id=NEW.warehouse_id) THEN
      RAISE EXCEPTION 'missing yard spot claim' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER dock_yard_guard BEFORE INSERT ON dock_yard_events
  FOR EACH ROW EXECUTE FUNCTION dock_yard_event_guard();

CREATE FUNCTION dock_yard_claim_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.stage='spot_assigned' THEN
    INSERT INTO dock_yard_claims(spot_id,arrival_id,assignment_id,warehouse_id)
      VALUES(NEW.spot_id,NEW.arrival_id,NEW.id,NEW.warehouse_id);
  ELSIF NEW.stage='spot_cleared' THEN
    DELETE FROM dock_yard_claims WHERE spot_id=NEW.spot_id AND arrival_id=NEW.arrival_id AND warehouse_id=NEW.warehouse_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'missing yard spot claim' USING ERRCODE='23514'; END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER dock_yard_projection AFTER INSERT ON dock_yard_events
  FOR EACH ROW EXECUTE FUNCTION dock_yard_claim_update();

CREATE FUNCTION dock_yard_leaf(arrival uuid) RETURNS dock_yard_events LANGUAGE sql STABLE AS $$
  SELECT e.* FROM dock_yard_events e WHERE e.arrival_id=arrival
    AND NOT EXISTS (SELECT 1 FROM dock_yard_events n WHERE n.previous_id=e.id)
$$;

CREATE FUNCTION dock_record_yard(actor uuid,region text,side text,access_id uuid,request_key uuid,
  appt uuid,arrival uuid,expected uuid,stage_name text,observed_spot text)
RETURNS TABLE(event_id uuid,booking_id uuid,arrival_event uuid,booked_placement uuid,stage text,
  spot text,recorded_at timestamptz,replay boolean)
LANGUAGE plpgsql AS $$
DECLARE s dock_scopes%ROWTYPE; booked dock_events%ROWTYPE; evidence dock_arrivals%ROWTYPE;
  prior dock_yard_events%ROWTYPE; original dock_yard_events%ROWTYPE; physical_spot dock_yard_spots%ROWTYPE;
BEGIN
  IF current_setting('transaction_isolation')<>'read committed' THEN
    RAISE EXCEPTION 'fresh snapshot required' USING ERRCODE='23514';
  END IF;
  IF side IS DISTINCT FROM 'operator' THEN
    RAISE EXCEPTION 'unavailable scope' USING ERRCODE='23514',CONSTRAINT='dock_denied';
  END IF;
  s:=dock_lock(actor,region,side,access_id);
  PERFORM 1 FROM dock_gate_grants g WHERE g.grant_id=access_id AND g.active AND g.can_stage_yard FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'unavailable scope' USING ERRCODE='23514',CONSTRAINT='dock_denied';
  END IF;
  SELECT e.* INTO original FROM dock_yard_events e WHERE e.grant_id=access_id AND e.request_id=request_key;
  IF FOUND THEN
    SELECT * INTO STRICT physical_spot FROM dock_yard_spots y WHERE y.id=original.spot_id AND y.warehouse_id=s.warehouse_id;
    IF original.appointment_id IS DISTINCT FROM appt OR original.arrival_id IS DISTINCT FROM arrival
      OR coalesce(original.previous_id,original.arrival_id) IS DISTINCT FROM expected
      OR original.stage IS DISTINCT FROM stage_name OR physical_spot.code::text IS DISTINCT FROM observed_spot THEN
      RAISE EXCEPTION 'request changed' USING ERRCODE='23505';
    END IF;
    RETURN QUERY SELECT original.id,original.appointment_id,original.arrival_id,original.placement_id,
      original.stage,physical_spot.code::text,original.recorded_at,true;
    RETURN;
  END IF;
  booked:=dock_current(s,appt);
  SELECT a.* INTO evidence FROM dock_arrivals a WHERE a.id=arrival AND a.appointment_id=booked.appointment_id
    AND a.placement_id=booked.id AND a.custody_id=s.custody_id AND a.warehouse_id=s.warehouse_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'unavailable arrival' USING ERRCODE='23514',CONSTRAINT='dock_denied';
  END IF;
  SELECT y.* INTO physical_spot FROM dock_yard_spots y WHERE y.warehouse_id=s.warehouse_id AND y.code=observed_spot FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'unavailable yard spot' USING ERRCODE='23514'; END IF;
  prior:=dock_yard_leaf(evidence.id);
  IF coalesce(prior.id,evidence.id) IS DISTINCT FROM expected
    OR (prior.id IS NOT NULL AND prior.spot_id IS DISTINCT FROM physical_spot.id) THEN
    RAISE EXCEPTION 'yard event or spot changed' USING ERRCODE='23514';
  END IF;
  INSERT INTO dock_yard_events(grant_id,actor_id,request_id,arrival_id,appointment_id,placement_id,
    custody_id,warehouse_id,spot_id,previous_id,stage,recorded_at)
    VALUES(access_id,actor,request_key,evidence.id,booked.appointment_id,booked.id,s.custody_id,s.warehouse_id,
      physical_spot.id,prior.id,stage_name,clock_timestamp()) RETURNING * INTO original;
  RETURN QUERY SELECT original.id,original.appointment_id,original.arrival_id,original.placement_id,
    original.stage,physical_spot.code::text,original.recorded_at,false;
END $$;

CREATE FUNCTION dock_yard_summary(actor uuid,region text,side text,access_id uuid,appt uuid)
RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE s dock_scopes%ROWTYPE; booked dock_events%ROWTYPE; evidence dock_arrivals%ROWTYPE;
  leaf dock_yard_events%ROWTYPE; spot_code text; assigned timestamptz; parked_at timestamptz; cleared timestamptz;
BEGIN
  IF side IS DISTINCT FROM 'operator' THEN
    RAISE EXCEPTION 'unavailable scope' USING ERRCODE='23514',CONSTRAINT='dock_denied';
  END IF;
  s:=dock_scope_for(actor,region,side,access_id);
  IF NOT EXISTS (SELECT 1 FROM dock_gate_grants g WHERE g.grant_id=access_id AND g.active AND g.can_stage_yard) THEN
    RAISE EXCEPTION 'unavailable scope' USING ERRCODE='23514',CONSTRAINT='dock_denied';
  END IF;
  booked:=dock_current(s,appt);
  SELECT a.* INTO evidence FROM dock_arrivals a WHERE a.appointment_id=booked.appointment_id;
  IF evidence.id IS NOT NULL THEN
    IF evidence.placement_id IS DISTINCT FROM booked.id OR evidence.custody_id IS DISTINCT FROM s.custody_id
      OR evidence.warehouse_id IS DISTINCT FROM s.warehouse_id THEN
      RAISE EXCEPTION 'arrival placement projection mismatch' USING ERRCODE='23514';
    END IF;
    leaf:=dock_yard_leaf(evidence.id);
    SELECT max(e.recorded_at) FILTER (WHERE e.stage='spot_assigned'),max(e.recorded_at) FILTER (WHERE e.stage='parked'),
      max(e.recorded_at) FILTER (WHERE e.stage='spot_cleared')
      INTO assigned,parked_at,cleared FROM dock_yard_events e WHERE e.arrival_id=evidence.id;
    IF assigned IS NOT NULL THEN
      SELECT y.code::text INTO STRICT spot_code FROM dock_yard_spots y WHERE y.id=leaf.spot_id AND y.warehouse_id=s.warehouse_id;
      IF (cleared IS NULL AND NOT EXISTS (SELECT 1 FROM dock_yard_claims c
          JOIN dock_yard_events a ON a.id=c.assignment_id AND a.arrival_id=c.arrival_id AND a.spot_id=c.spot_id
            AND a.stage='spot_assigned'
          WHERE c.arrival_id=evidence.id AND c.spot_id=leaf.spot_id AND c.warehouse_id=s.warehouse_id))
        OR (cleared IS NOT NULL AND EXISTS (SELECT 1 FROM dock_yard_claims c WHERE c.arrival_id=evidence.id))
        OR (cleared IS NULL AND (EXISTS (SELECT 1 FROM dock_operational_events e WHERE e.arrival_id=evidence.id)
          OR EXISTS (SELECT 1 FROM dock_door_claims c WHERE c.arrival_id=evidence.id))) THEN
        RAISE EXCEPTION 'yard claim projection mismatch' USING ERRCODE='23514';
      END IF;
    END IF;
  END IF;
  RETURN jsonb_build_object('id',s.id,'appointmentId',booked.appointment_id,'placementId',booked.id,
    'arrivalId',evidence.id,'expected',coalesce(leaf.id,evidence.id),
    'state',coalesce(leaf.stage,CASE WHEN evidence.id IS NULL THEN 'scheduled' ELSE 'arrived' END),
    'evidence',CASE WHEN evidence.id IS NOT NULL THEN 'staff_attested' END,
    'spot',spot_code,'arrivalRecordedAt',evidence.recorded_at,'assignedAt',assigned,'parkedAt',parked_at,'clearedAt',cleared,
    'parkingSeconds',CASE WHEN cleared IS NOT NULL THEN extract(epoch FROM (cleared-parked_at))::text END,
    'asOf',clock_timestamp());
END $$;

DO $$
DECLARE routine regprocedure; sch text:=current_schema();
BEGIN
  FOREACH routine IN ARRAY ARRAY['dock_assert_yard_clearance(uuid)','dock_yard_event_guard()','dock_yard_claim_update()',
    'dock_yard_leaf(uuid)','dock_record_yard(uuid,text,text,uuid,uuid,uuid,uuid,uuid,text,text)',
    'dock_yard_summary(uuid,text,text,uuid,uuid)']::regprocedure[]
  LOOP
    EXECUTE format('ALTER FUNCTION %s SET search_path TO pg_catalog,%I,pg_temp',routine,sch);
    EXECUTE format('ALTER FUNCTION %s SET timezone TO %L',routine,'UTC');
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',routine);
  END LOOP;
END $$;
ALTER FUNCTION dock_record_yard(uuid,text,text,uuid,uuid,uuid,uuid,uuid,text,text) SECURITY DEFINER;
ALTER FUNCTION dock_yard_summary(uuid,text,text,uuid,uuid) SECURITY DEFINER;
