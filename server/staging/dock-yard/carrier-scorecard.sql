-- STAGED aggregate observation evidence, after scheduling/gate/operations/yard.
-- No runtime mount, writer, migration or provider. This is not an on-time score.
BEGIN;
ALTER TABLE dock_gate_grants ADD COLUMN can_read_scorecard boolean NOT NULL DEFAULT false;
CREATE INDEX dock_arrivals_scorecard_cohort ON dock_arrivals(custody_id,warehouse_id,carrier_id,recorded_at,id);

CREATE FUNCTION dock_carrier_scorecard(actor uuid,region text,access_id uuid,partner uuid,
  from_day date,until_day date) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE s dock_scopes%ROWTYPE; a dock_arrivals%ROWTYPE; booked dock_events%ROWTYPE;
  assigned timestamptz; reached timestamptz; started timestamptz; finished timestamptz; departed timestamptz;
  observations integer:=0; door_count integer:=0; completion_count integer:=0; departure_count integer:=0;
  dwell_total numeric:=0; service_total numeric:=0; n integer; observed_as_of timestamptz:=statement_timestamp();
BEGIN
  -- Stable, read-only transaction requirement. No locks requiring write
  -- permission, direct data access or stale multi-query snapshot.
  IF current_setting('transaction_read_only')<>'on' OR current_setting('transaction_isolation')<>'repeatable read'
    OR from_day IS NULL OR until_day IS NULL OR NOT isfinite(from_day) OR NOT isfinite(until_day)
    OR from_day>=until_day OR until_day-from_day>31
    OR until_day>(observed_as_of AT TIME ZONE 'UTC')::date+1 THEN
    RAISE EXCEPTION 'invalid evidence window' USING ERRCODE='23514';
  END IF;
  s:=dock_scope_for(actor,region,'operator',access_id);
  IF NOT EXISTS(SELECT 1 FROM dock_gate_grants g WHERE g.grant_id=access_id AND g.active AND g.can_read_scorecard)
    OR NOT EXISTS(SELECT 1 FROM dock_scopes g WHERE g.id=partner AND g.mode='carrier' AND g.custody_id=s.custody_id
      AND g.warehouse_id=s.warehouse_id) THEN
    RAISE EXCEPTION 'unavailable scope' USING ERRCODE='23514',CONSTRAINT='dock_denied';
  END IF;

  -- Cohort by actual staff-attested arrival UTC date, not bookings.
  -- Cap work deterministically; refuse oversized cohorts rather than
  -- returning partial counts. No individual rows/IDs/PII in the result.
  FOR a IN SELECT e.* FROM dock_arrivals e
    WHERE e.carrier_id=partner AND e.custody_id=s.custody_id AND e.warehouse_id=s.warehouse_id
      AND e.recorded_at>=from_day::timestamp AT TIME ZONE 'UTC'
      AND e.recorded_at<until_day::timestamp AT TIME ZONE 'UTC'
    ORDER BY e.recorded_at,e.id LIMIT 2001
  LOOP
    observations:=observations+1;
    IF observations>2000 THEN RAISE EXCEPTION 'evidence window exceeds bounded cohort' USING ERRCODE='23514'; END IF;
    booked:=dock_current(s,a.appointment_id);
    IF booked.id IS DISTINCT FROM a.placement_id OR booked.carrier_id IS DISTINCT FROM partner OR booked.cancelled
      OR a.recorded_at>observed_as_of THEN
      RAISE EXCEPTION 'evidence lineage unavailable' USING ERRCODE='23514';
    END IF;
    SELECT count(*)::int,
      max(e.recorded_at) FILTER(WHERE e.stage='door_assigned'),max(e.recorded_at) FILTER(WHERE e.stage='at_door'),
      max(e.recorded_at) FILTER(WHERE e.stage='in_progress'),max(e.recorded_at) FILTER(WHERE e.stage='completed'),
      max(e.recorded_at) FILTER(WHERE e.stage='departed')
      INTO n,assigned,reached,started,finished,departed
      FROM dock_operational_events e WHERE e.arrival_id=a.id AND e.appointment_id=a.appointment_id
        AND e.placement_id=a.placement_id AND e.custody_id=s.custody_id AND e.warehouse_id=s.warehouse_id
        AND e.door_id=booked.door_id;
    -- Fail closed on missing lineage/stages, clock regression or an
    -- inconsistent actual claim. A non-departure is absence of evidence,
    -- never presence, overdue status, detention or performance failure.
    IF n<>(SELECT count(*) FROM dock_operational_events e WHERE e.arrival_id=a.id)
      OR (n>0 AND assigned IS NULL) OR (assigned IS NOT NULL AND (assigned<a.recorded_at OR assigned>observed_as_of))
      OR (reached IS NOT NULL AND (assigned IS NULL OR reached<assigned OR reached>observed_as_of))
      OR (started IS NOT NULL AND (reached IS NULL OR started<reached OR started>observed_as_of))
      OR (finished IS NOT NULL AND (started IS NULL OR finished<started OR finished>observed_as_of))
      OR (departed IS NOT NULL AND (finished IS NULL OR departed<finished OR departed>observed_as_of)) THEN
      RAISE EXCEPTION 'evidence chain unavailable' USING ERRCODE='23514';
    END IF;
    IF assigned IS NOT NULL THEN
      PERFORM dock_assert_yard_clearance(a.id);
      IF (departed IS NULL AND NOT EXISTS(SELECT 1 FROM dock_door_claims c
        JOIN dock_operational_events e ON e.id=c.assignment_id AND e.arrival_id=c.arrival_id
          AND e.door_id=c.door_id AND e.stage='door_assigned'
        WHERE c.arrival_id=a.id AND c.door_id=booked.door_id AND c.warehouse_id=s.warehouse_id))
        OR (departed IS NOT NULL AND EXISTS(SELECT 1 FROM dock_door_claims c WHERE c.arrival_id=a.id)) THEN
        RAISE EXCEPTION 'door evidence projection unavailable' USING ERRCODE='23514';
      END IF;
    ELSIF EXISTS(SELECT 1 FROM dock_door_claims c WHERE c.arrival_id=a.id) THEN
      RAISE EXCEPTION 'door evidence projection unavailable' USING ERRCODE='23514';
    END IF;
    IF reached IS NOT NULL THEN door_count:=door_count+1; END IF;
    IF finished IS NOT NULL THEN
      completion_count:=completion_count+1;
      service_total:=service_total+extract(epoch FROM finished-started);
    END IF;
    IF departed IS NOT NULL THEN
      departure_count:=departure_count+1;
      dwell_total:=dwell_total+extract(epoch FROM departed-a.recorded_at);
    END IF;
  END LOOP;
  RETURN jsonb_build_object('evidence','staff_attested','cohort','observed_arrival_utc',
    'fromDay',from_day,'untilDayExclusive',until_day,'asOf',observed_as_of,
    'observedArrivals',observations,'observedAtDoor',door_count,'observedServiceCompleted',completion_count,
    'observedDepartures',departure_count,'withoutDepartureObservation',observations-departure_count,
    'dwellObservationCount',departure_count,'dwellTotalSeconds',CASE WHEN departure_count>0 THEN dwell_total::text END,
    'serviceObservationCount',completion_count,'serviceTotalSeconds',CASE WHEN completion_count>0 THEN service_total::text END,
    'onTime',NULL,'noShow',NULL,'detention',NULL);
END $$;
ALTER FUNCTION dock_carrier_scorecard(uuid,text,uuid,uuid,date,date) SET search_path TO pg_catalog,public,pg_temp;
ALTER FUNCTION dock_carrier_scorecard(uuid,text,uuid,uuid,date,date) SET timezone TO 'UTC';
REVOKE ALL ON FUNCTION dock_carrier_scorecard(uuid,text,uuid,uuid,date,date) FROM PUBLIC;
ALTER FUNCTION dock_carrier_scorecard(uuid,text,uuid,uuid,date,date) SECURITY DEFINER;
COMMIT;
