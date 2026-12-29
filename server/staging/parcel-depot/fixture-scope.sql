-- Synthetic PostgreSQL principals, grants and policies for this harness alone.
-- Never deploy. Each session is reduced to a distinct non-owner role.
CREATE ROLE depot_fixture NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE fx_depot_runtime LOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['fx_origin','fx_dest','fx_sender','fx_recipient','fx_driver',
                             'fx_disposer','fx_other','fx_foreign'] LOOP
    EXECUTE format('CREATE ROLE %I LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS IN ROLE depot_fixture',r);
    EXECUTE format('GRANT %I TO fx_depot_runtime',r);
  END LOOP;
END $$;
SET ROLE depot_fixture_owner;
ALTER TABLE fixture_identity ENABLE ROW LEVEL SECURITY;
CREATE POLICY self ON fixture_identity FOR SELECT USING(principal=current_user);
ALTER TABLE fixture_scope ENABLE ROW LEVEL SECURITY;
CREATE POLICY own_scope ON fixture_scope FOR SELECT USING(principal=current_user);
ALTER TABLE logistics_shipments ENABLE ROW LEVEL SECURITY;
CREATE POLICY visible ON logistics_shipments FOR SELECT USING(id IN (SELECT shipment_id FROM fixture_scope));
DO $$
DECLARE rel regclass;
BEGIN
  FOREACH rel IN ARRAY ARRAY['logistics_custody_events'::regclass,'fixture_quotes'::regclass,
    'fixture_manifests'::regclass,'fixture_pieces'::regclass,'fixture_signatures'::regclass,
    'depot_proof.observations'::regclass] LOOP
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY',rel);
    EXECUTE format('CREATE POLICY visible ON %s FOR SELECT USING(shipment_id IN
      (SELECT shipment_id FROM fixture_scope))',rel);
  END LOOP;
END $$;
-- Actor login roles are read-only. The trusted synthetic dispatcher must
-- validate under that actor's RLS within the same locked transaction and then
-- reset to its own login to call the narrow append function below.
CREATE FUNCTION fixture_lock_sources() RETURNS void LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF session_user<>'fx_depot_runtime' OR inet_server_addr() IS NOT NULL THEN
    RAISE EXCEPTION 'synthetic dispatcher required' USING ERRCODE='42501';
  END IF;
  LOCK TABLE credit_stations,logistics_shipments,logistics_custody_events,
    fixture_identity,fixture_scope,fixture_quotes,fixture_positions,fixture_manifests,
    fixture_pieces,fixture_signatures IN SHARE MODE;
END $$;
REVOKE ALL ON FUNCTION fixture_lock_sources() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fixture_lock_sources() TO fx_depot_runtime;

CREATE FUNCTION fixture_append_observation(principal name,ship uuid,request uuid,previous uuid,track text,
 piece uuid,action text,actor uuid,device uuid,station uuid,anchor uuid,pos uuid,expiry timestamptz,details jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF session_user<>'fx_depot_runtime' OR inet_server_addr() IS NOT NULL
    OR NOT EXISTS(SELECT 1 FROM fixture_identity i JOIN fixture_scope s ON s.principal=i.principal
      WHERE i.principal=fixture_append_observation.principal AND i.person=actor AND i.device=fixture_append_observation.device
       AND i.until_at>clock_timestamp() AND (i.site IS NULL OR i.site=station) AND s.shipment_id=ship)
    OR NOT EXISTS(SELECT 1 FROM logistics_custody_events c WHERE c.id=anchor AND c.shipment_id=ship)
    OR NOT (CASE principal
      WHEN 'fx_origin' THEN action IN ('inspect','propose','refuse','receive','inspect_return')
      WHEN 'fx_dest' THEN action IN ('reserve','missing','scan','correct','authorize','depart')
      WHEN 'fx_sender' THEN action IN ('consent','cancel','reroute_consent','sender_ack')
      WHEN 'fx_recipient' THEN action IN ('choose','decline')
      WHEN 'fx_driver' THEN action IN ('present','carry')
      WHEN 'fx_disposer' THEN action='disposition_ack'
      ELSE false END) THEN
    RAISE EXCEPTION 'synthetic append scope refused' USING ERRCODE='42501';
  END IF;
  INSERT INTO depot_proof.observations(shipment_id,request_id,previous_id,lane,piece_id,kind,actor_id,device_id,
    station_id,anchor_id,position_id,expires_at,evidence)
    VALUES(ship,request,previous,track,piece,action,actor,device,station,anchor,pos,expiry,details);
END $$;
REVOKE ALL ON FUNCTION fixture_append_observation(name,uuid,uuid,uuid,text,uuid,text,uuid,uuid,uuid,uuid,uuid,timestamptz,jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fixture_append_observation(name,uuid,uuid,uuid,text,uuid,text,uuid,uuid,uuid,uuid,uuid,timestamptz,jsonb)
 TO fx_depot_runtime;

-- Cross-scope capacity is a boolean. A restricted caller cannot enumerate
-- another party's shipment IDs to decide if the position is already held.
CREATE FUNCTION fixture_occupied(slot uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog AS $$
  SELECT EXISTS (SELECT 1 FROM depot_proof.observations h
    WHERE h.position_id=slot AND h.expires_at>clock_timestamp()
      AND NOT EXISTS(SELECT 1 FROM depot_proof.observations x
        WHERE x.shipment_id=h.shipment_id AND x.previous_id=h.request_id
          AND x.lane='inbound' AND x.kind IN ('cancel','refuse')))
$$;
REVOKE ALL ON FUNCTION fixture_occupied(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fixture_occupied(uuid) TO depot_fixture;
GRANT USAGE ON SCHEMA depot_proof TO depot_fixture;
GRANT SELECT(id,origin_station_id,dest_station_id,sender_user_id,recipient_user_id,driver_user_id,status,
 pending_handoff,pending_handoff_by,pending_handoff_at,payment_mode,currency,total_minor,sender_paid_minor,
 recipient_fee_minor,escrow_state,contents_category,declared_value_minor,insurance_minor,weight_grams,
 actual_weight_grams,prohibited_attested,cold_chain) ON logistics_shipments TO depot_fixture;
GRANT SELECT ON credit_stations,logistics_custody_events,fixture_identity,
  fixture_scope,fixture_quotes,fixture_positions,fixture_manifests,fixture_pieces,fixture_signatures,
  depot_proof.observations TO depot_fixture;
RESET ROLE;
