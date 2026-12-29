-- Private test principals and policies only. No grants in the application.
CREATE ROLE fx_spare LOGIN IN ROLE depot_fixture NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE fx_notice LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE fx_assist LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE fx_movement_runtime LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
GRANT fx_origin,fx_dest,fx_driver,fx_spare,fx_recipient,fx_sender,fx_notice,fx_assist,fx_foreign TO fx_movement_runtime;
SET ROLE depot_fixture_owner;
GRANT SELECT(service_type,exception_from_status,has_landmark) ON logistics_shipments TO depot_fixture;
GRANT USAGE ON SCHEMA movement_proof TO depot_fixture,fx_notice,fx_assist;
GRANT SELECT ON fixture_scope,fixture_identity TO fx_notice,fx_assist;
GRANT SELECT(id,sender_user_id,recipient_user_id) ON logistics_shipments TO fx_notice;
GRANT SELECT(id,shipment_id,event_type,created_at) ON logistics_custody_events TO fx_notice;
GRANT SELECT ON fixture_support TO fx_assist;
GRANT SELECT ON logistics_driver_profiles,delivery_jobs,delivery_job_stops,delivery_phone_relays,
 fixture_routes,fixture_offers,fixture_last_mile,fixture_receipts,fixture_checks TO depot_fixture;
GRANT SELECT ON fixture_opt_in TO fx_notice;
GRANT SELECT ON movement_proof.steps TO fx_origin,fx_dest,fx_driver,fx_spare,fx_recipient;
GRANT SELECT ON movement_proof.notices,movement_proof.assistance TO fx_notice;
GRANT SELECT ON movement_proof.assistance TO fx_assist;
DO $$
DECLARE rel regclass;
BEGIN
 FOREACH rel IN ARRAY ARRAY['fixture_routes'::regclass,'fixture_offers'::regclass,
   'fixture_last_mile'::regclass,'fixture_receipts'::regclass,'fixture_opt_in'::regclass,
   'fixture_support'::regclass,'fixture_checks'::regclass,'movement_proof.steps'::regclass,
   'movement_proof.notices'::regclass,'movement_proof.assistance'::regclass] LOOP
   EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY',rel);
   EXECUTE format('CREATE POLICY visible ON %s FOR SELECT USING(shipment_id IN
    (SELECT shipment_id FROM fixture_scope))',rel);
 END LOOP;
END $$;
ALTER TABLE delivery_jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE delivery_job_stops ENABLE ROW LEVEL SECURITY;
ALTER TABLE delivery_phone_relays ENABLE ROW LEVEL SECURITY;
CREATE POLICY bound ON delivery_jobs FOR SELECT USING(id IN (SELECT job_id FROM fixture_last_mile));
CREATE POLICY bound ON delivery_job_stops FOR SELECT USING(id IN (SELECT stop_id FROM fixture_last_mile));
CREATE POLICY bound ON delivery_phone_relays FOR SELECT USING(id IN (SELECT relay_id FROM fixture_last_mile));
ALTER TABLE logistics_driver_profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY driver_scope ON logistics_driver_profiles FOR SELECT USING(user_id IN (SELECT driver_id FROM fixture_offers));
-- Actual caller logins have read-only RLS scope; only the trusted synthetic
-- dispatcher can append after locked application checks.
CREATE FUNCTION fixture_movement_lock() RETURNS void LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF session_user<>'fx_movement_runtime' OR inet_server_addr() IS NOT NULL THEN
   RAISE EXCEPTION 'synthetic dispatcher required' USING ERRCODE='42501';
 END IF;
 LOCK TABLE credit_stations,logistics_shipments,logistics_custody_events,fixture_identity,
   fixture_scope,fixture_manifests,fixture_pieces,fixture_routes,fixture_offers,fixture_opt_in,
   logistics_driver_profiles,fixture_receipts,fixture_last_mile,delivery_jobs,delivery_job_stops,
   delivery_phone_relays,fixture_checks IN SHARE MODE;
END $$;
REVOKE ALL ON FUNCTION fixture_movement_lock() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fixture_movement_lock() TO fx_movement_runtime;

CREATE FUNCTION fixture_append_step(principal name,ship uuid,request uuid,previous uuid,actor uuid,device uuid,
 anchor uuid,operation text,offer uuid,driver uuid,vehicle bigint,manifest uuid,starts timestamptz,ends timestamptz,
 command_data jsonb,proof_refs jsonb) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF session_user<>'fx_movement_runtime' OR inet_server_addr() IS NOT NULL
   OR NOT EXISTS(SELECT 1 FROM fixture_identity i JOIN fixture_scope f ON f.principal=i.principal
    WHERE i.principal=fixture_append_step.principal AND f.shipment_id=ship AND i.person=actor AND i.device=fixture_append_step.device AND i.until_at>clock_timestamp())
   OR NOT EXISTS(SELECT 1 FROM logistics_custody_events e WHERE e.id=anchor AND e.shipment_id=ship)
   OR NOT EXISTS(SELECT 1 FROM fixture_offers o JOIN fixture_routes r ON r.shipment_id=o.shipment_id
    WHERE o.id=offer AND o.shipment_id=ship AND o.driver_id=driver AND o.vehicle_id=vehicle
     AND r.manifest_id=manifest AND r.starts_at=starts AND r.ends_at=ends)
   OR NOT (CASE principal WHEN 'fx_origin' THEN operation IN ('departure','station_review')
       WHEN 'fx_dest' THEN operation IN ('arrival','departure','station_review')
       WHEN 'fx_recipient' THEN operation='recipient_review'
       ELSE principal IN ('fx_driver','fx_spare') AND actor=driver AND operation IN ('accept','withdraw','safe_stop','abort') END) THEN
   RAISE EXCEPTION 'synthetic movement append scope refused' USING ERRCODE='42501';
 END IF;
 INSERT INTO movement_proof.steps(shipment_id,request_id,previous_id,actor_id,device_id,anchor_id,action,
  offer_id,driver_id,vehicle_id,manifest_id,time_window,command,refs)
 VALUES(ship,request,previous,actor,device,anchor,operation,offer,driver,vehicle,manifest,tstzrange(starts,ends,'[)'),command_data,proof_refs);
END $$;
REVOKE ALL ON FUNCTION fixture_append_step(name,uuid,uuid,uuid,uuid,uuid,uuid,text,uuid,uuid,bigint,uuid,timestamptz,timestamptz,jsonb,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fixture_append_step(name,uuid,uuid,uuid,uuid,uuid,uuid,text,uuid,uuid,bigint,uuid,timestamptz,timestamptz,jsonb,jsonb) TO fx_movement_runtime;

-- The notice writer appends only the event-specific template and exact
-- current synthetic verified/policy-approved channel tuple, or a null tuple.
CREATE FUNCTION fixture_project_notice(actor uuid,device uuid,ship uuid,evt uuid,party_name text,template_name text,
 loc text,chan text,rev uuid) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE expected text; person_id uuid;
BEGIN
 IF session_user<>'fx_movement_runtime' OR inet_server_addr() IS NOT NULL OR party_name NOT IN ('sender','recipient')
    OR NOT EXISTS(SELECT 1 FROM fixture_identity i JOIN fixture_scope f ON f.principal=i.principal
      WHERE i.principal='fx_notice' AND i.person=actor AND i.device=fixture_project_notice.device AND i.until_at>clock_timestamp() AND f.shipment_id=ship)
 THEN RAISE EXCEPTION 'synthetic notice scope refused' USING ERRCODE='42501'; END IF;
 SELECT CASE e.event_type WHEN 'created' THEN 'created' WHEN 'reweighed' THEN 'weight' WHEN 'sender_consent' THEN 'weight'
  WHEN 'dispatched' THEN 'transit' WHEN 'arrived_dest' THEN 'station' WHEN 'out_for_delivery' THEN 'delivery'
  WHEN 'exception' THEN 'review' WHEN 'returned' THEN 'review' WHEN 'delivered' THEN 'delivered' END,
  CASE party_name WHEN 'sender' THEN s.sender_user_id ELSE s.recipient_user_id END
 INTO expected,person_id FROM logistics_custody_events e JOIN logistics_shipments s ON s.id=e.shipment_id
  WHERE e.shipment_id=ship AND e.id=evt AND e.created_at<=clock_timestamp();
 IF expected IS NULL OR expected IS DISTINCT FROM template_name
   OR (chan IS NULL AND (loc IS NOT NULL OR rev IS NOT NULL))
   OR (chan IS NOT NULL AND NOT EXISTS(SELECT 1 FROM fixture_opt_in f WHERE f.shipment_id=ship AND f.party=party_name
     AND f.person=person_id AND f.allowed AND f.verified AND f.policy_allows AND f.locale=loc AND f.channel=chan AND f.revision=rev))
 THEN RAISE EXCEPTION 'synthetic notice evidence refused' USING ERRCODE='42501'; END IF;
 INSERT INTO movement_proof.notices(shipment_id,event_id,party,template,locale,channel,revision)
 VALUES(ship,evt,party_name,template_name,loc,chan,rev) ON CONFLICT DO NOTHING;
END $$;
REVOKE ALL ON FUNCTION fixture_project_notice(uuid,uuid,uuid,uuid,text,text,text,text,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fixture_project_notice(uuid,uuid,uuid,uuid,text,text,text,text,uuid) TO fx_movement_runtime;

CREATE FUNCTION fixture_assist_notice(actor uuid,device uuid,ship uuid,evt uuid,party_name text,why text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF session_user<>'fx_movement_runtime' OR inet_server_addr() IS NOT NULL
  OR NOT EXISTS(SELECT 1 FROM fixture_identity i JOIN fixture_scope f ON f.principal=i.principal
     WHERE i.principal='fx_notice' AND i.person=actor AND i.device=fixture_assist_notice.device AND i.until_at>clock_timestamp() AND f.shipment_id=ship)
  OR NOT EXISTS(SELECT 1 FROM movement_proof.notices n WHERE n.shipment_id=ship AND n.event_id=evt AND n.party=party_name)
 THEN RAISE EXCEPTION 'synthetic assistance scope refused' USING ERRCODE='42501'; END IF;
 INSERT INTO movement_proof.assistance(shipment_id,event_id,party,reason) VALUES(ship,evt,party_name,why) ON CONFLICT DO NOTHING;
END $$;
REVOKE ALL ON FUNCTION fixture_assist_notice(uuid,uuid,uuid,uuid,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fixture_assist_notice(uuid,uuid,uuid,uuid,text,text) TO fx_movement_runtime;

-- Do not expose competing shipments through the scheduling check.
CREATE FUNCTION fixture_busy(person uuid,vehicle bigint,span tstzrange,own_id uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
 SELECT EXISTS(SELECT 1 FROM movement_proof.steps x
   WHERE x.shipment_id<>own_id AND (x.driver_id=person OR x.vehicle_id=vehicle)
   AND x.action NOT IN ('withdraw','arrival')
   AND (x.action<>'accept' OR x.time_window && span)
   AND NOT EXISTS(SELECT 1 FROM movement_proof.steps n
     WHERE n.shipment_id=x.shipment_id AND n.previous_id=x.request_id))
$$;
REVOKE ALL ON FUNCTION fixture_busy(uuid,bigint,tstzrange,uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fixture_busy(uuid,bigint,tstzrange,uuid) TO fx_driver,fx_spare,fx_origin,fx_dest;

-- The assisted role can see only a scoped escalation and reason. No customer
-- or driver details, scan manifest, contact fields or raw operational history.
CREATE VIEW movement_proof.safety_tasks WITH (security_barrier=true) AS
 SELECT x.shipment_id,x.request_id,x.command->>'reason' AS reason
 FROM movement_proof.steps x JOIN fixture_scope f ON f.shipment_id=x.shipment_id
 WHERE x.action='safe_stop' AND f.principal=current_user AND current_user='fx_assist';
GRANT SELECT ON movement_proof.safety_tasks TO fx_assist;

RESET ROLE;
