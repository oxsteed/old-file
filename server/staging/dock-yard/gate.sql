-- STAGED Phase 3 gate arrival evidence, after scheduling.sql.
-- No migration-runner entry, production mount, login or runtime grant.
BEGIN;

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
COMMIT;
