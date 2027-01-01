-- W12 bounded staged proof only. Do not run in an application database.
-- No WMS inventory, movement, order, shipment, tender or billing writes.
BEGIN;
-- This artifact is deliberately fixture-installable only; a real
-- migration/provisioning artifact requires separate review and redesign.
DO $$ BEGIN
 IF session_user<>'synthetic' OR current_database()<>'postgres' OR inet_server_addr() IS NOT NULL
    OR current_setting('server_version_num')::int NOT BETWEEN 160000 AND 169999
 THEN RAISE EXCEPTION 'disposable PG16 socket fixture required'; END IF;
END $$;
CREATE ROLE oxsteed_crossdock_proof_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS;
CREATE SCHEMA crossdock_proof AUTHORIZATION oxsteed_crossdock_proof_owner;
REVOKE ALL ON SCHEMA crossdock_proof FROM PUBLIC;
-- This no-login definer uses existing exact Dock lock and read contracts.
-- Lock-only UPDATE columns are not granted to any caller.
GRANT USAGE ON SCHEMA public TO oxsteed_crossdock_proof_owner;
GRANT EXECUTE ON FUNCTION public.dock_lock(uuid,text,text,uuid),public.dock_scope_for(uuid,text,text,uuid),public.hub_ops_lock_site(uuid,uuid,text) TO oxsteed_crossdock_proof_owner;
GRANT SELECT ON public.dock_scopes,public.dock_arrivals,public.dock_events,public.dock_active,public.dock_templates,public.dock_operational_events,public.dock_door_claims,public.dock_yard_claims TO oxsteed_crossdock_proof_owner;
GRANT SELECT(id,tenant_id,client_id,warehouse_id),UPDATE(id) ON public.wms_custodies TO oxsteed_crossdock_proof_owner;
GRANT SELECT(id,operator_business_id),UPDATE(id) ON public.wms_tenants TO oxsteed_crossdock_proof_owner;
GRANT SELECT(id,business_id),UPDATE(id) ON public.wms_clients TO oxsteed_crossdock_proof_owner;
GRANT SELECT(id),UPDATE(id) ON public.warehouses TO oxsteed_crossdock_proof_owner;
GRANT SELECT(id),UPDATE(id) ON public.businesses TO oxsteed_crossdock_proof_owner;
GRANT SELECT(id,user_id,carrier_business_id),UPDATE(id) ON public.dock_grants TO oxsteed_crossdock_proof_owner;
GRANT SELECT(id,is_active,deleted_at,is_banned,is_restricted,is_suspended),UPDATE(id) ON public.users TO oxsteed_crossdock_proof_owner;
GRANT SELECT(grant_id,active,can_operate),UPDATE(grant_id) ON public.dock_gate_grants TO oxsteed_crossdock_proof_owner;
GRANT SELECT(user_id,custody_id),UPDATE(custody_id) ON public.wms_assignments TO oxsteed_crossdock_proof_owner;
GRANT SELECT(custody_id,enabled,approved_at),UPDATE(custody_id) ON public.hub_ops_sites TO oxsteed_crossdock_proof_owner;
SET LOCAL ROLE oxsteed_crossdock_proof_owner;
-- Enrollment and principal bindings are provisioner-only fixture premises.
-- No implicit admission from a booking, facility or caller-supplied actor.
CREATE TABLE crossdock_proof.enrollments(site uuid PRIMARY KEY,active boolean NOT NULL DEFAULT false);
CREATE TABLE crossdock_proof.principals(login name PRIMARY KEY,actor uuid NOT NULL,grant_id uuid NOT NULL,mode text NOT NULL CHECK(mode IN ('operator','carrier')),site uuid NOT NULL);
CREATE TABLE crossdock_proof.plans(id uuid PRIMARY KEY,site uuid NOT NULL,warehouse integer NOT NULL,inbound uuid NOT NULL UNIQUE,
 inbound_placement uuid NOT NULL,operator uuid NOT NULL,manifest jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE crossdock_proof.pieces(seal uuid PRIMARY KEY,plan uuid NOT NULL REFERENCES crossdock_proof.plans,
 outbound uuid NOT NULL,outbound_placement uuid NOT NULL,carrier_grant uuid NOT NULL);
CREATE TABLE crossdock_proof.events(request_id uuid PRIMARY KEY,seal uuid NOT NULL REFERENCES crossdock_proof.pieces,
 stage text NOT NULL CHECK(stage IN ('offered','accepted','exception')),actor uuid NOT NULL,grant_id uuid NOT NULL,
 arrival_id uuid NOT NULL,reason text,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),UNIQUE(seal,stage),
 CHECK((stage='exception' AND reason IS NOT NULL AND reason IN ('damaged','missing','seal_broken')) OR (stage<>'exception' AND reason IS NULL)));
CREATE FUNCTION crossdock_proof.immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'immutable crossdock proof' USING ERRCODE='23514'; END $$;
CREATE TRIGGER plan_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON crossdock_proof.plans FOR EACH STATEMENT EXECUTE FUNCTION crossdock_proof.immutable();
CREATE TRIGGER piece_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON crossdock_proof.pieces FOR EACH STATEMENT EXECUTE FUNCTION crossdock_proof.immutable();
CREATE TRIGGER event_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON crossdock_proof.events FOR EACH STATEMENT EXECUTE FUNCTION crossdock_proof.immutable();
CREATE FUNCTION crossdock_proof.deny() RETURNS void LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'crossdock custody refused' USING ERRCODE='23514'; END $$;
CREATE FUNCTION crossdock_proof.authority(p_site uuid,p_mode text) RETURNS crossdock_proof.principals
LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE p crossdock_proof.principals; s public.dock_scopes;
BEGIN
 IF current_setting('transaction_isolation')<>'read committed' THEN PERFORM crossdock_proof.deny(); END IF;
 SELECT * INTO p FROM crossdock_proof.principals WHERE login=session_user AND site=p_site AND mode=p_mode FOR SHARE;
 IF NOT FOUND THEN PERFORM crossdock_proof.deny(); END IF;
 -- Exact existing lock takes warehouse advisory lock before custody row.
 s:=public.dock_lock(p.actor,'HT',p_mode,p.grant_id);
 IF s.custody_id IS DISTINCT FROM p_site THEN PERFORM crossdock_proof.deny(); END IF;
 IF p_mode='operator' THEN
   IF NOT public.hub_ops_lock_site(p_site,p.actor,'operator') THEN PERFORM crossdock_proof.deny(); END IF;
   PERFORM 1 FROM public.dock_gate_grants WHERE grant_id=p.grant_id AND active AND can_operate FOR SHARE;
   IF NOT FOUND THEN PERFORM crossdock_proof.deny(); END IF;
 END IF;
 PERFORM 1 FROM crossdock_proof.enrollments WHERE site=p_site AND active FOR SHARE;
 IF NOT FOUND THEN PERFORM crossdock_proof.deny(); END IF;
 PERFORM 1 FROM public.hub_ops_sites WHERE custody_id=p_site AND enabled AND approved_at IS NOT NULL FOR SHARE;
 IF NOT FOUND THEN PERFORM crossdock_proof.deny(); END IF;
 PERFORM 1 FROM public.users WHERE id=p.actor AND is_active AND deleted_at IS NULL
   AND NOT coalesce(is_banned,false) AND NOT coalesce(is_restricted,false) AND NOT coalesce(is_suspended,false) FOR SHARE;
 IF NOT FOUND THEN PERFORM crossdock_proof.deny(); END IF;
 RETURN p;
END $$;
-- An appointment with a window is warehouse ASN stock intake, not this
-- crossdock slice. The exact active placement and booked direction bind.
CREATE FUNCTION crossdock_proof.booking(p_site uuid,p_appointment uuid,p_placement uuid,p_flow text)
RETURNS public.dock_events LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE e public.dock_events;
BEGIN
 SELECT d.* INTO e FROM public.dock_events d JOIN public.dock_active a
  ON a.appointment_id=d.appointment_id AND a.event_id=d.id AND a.warehouse_id=d.warehouse_id
 JOIN public.dock_templates t ON t.plan_id=d.plan_id AND t.code=d.template AND t.flow=p_flow
 JOIN public.dock_scopes c ON c.id=d.carrier_id AND c.mode='carrier' AND c.custody_id=d.custody_id AND c.warehouse_id=d.warehouse_id AND c.country='HT'
 WHERE d.custody_id=p_site AND d.appointment_id=p_appointment AND d.id=p_placement AND NOT d.cancelled
 AND d.window_id IS NULL AND a.window_id IS NULL;
 IF NOT FOUND THEN PERFORM crossdock_proof.deny(); END IF;
 -- Revalidate actual carrier principal under the existing grant/user/business locks.
 PERFORM 1 FROM public.dock_grants g JOIN public.users u ON u.id=g.user_id
   JOIN public.businesses b ON b.id=g.carrier_business_id WHERE g.id=e.carrier_id
   AND u.is_active AND u.deleted_at IS NULL AND NOT coalesce(u.is_banned,false)
   AND NOT coalesce(u.is_restricted,false) AND NOT coalesce(u.is_suspended,false) FOR SHARE OF g,u,b;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM public.dock_scopes WHERE id=e.carrier_id AND custody_id=p_site AND mode='carrier') THEN PERFORM crossdock_proof.deny(); END IF;
 RETURN e;
END $$;
CREATE FUNCTION crossdock_proof.at_door(p_site uuid,p_appointment uuid,p_placement uuid,p_flow text)
RETURNS uuid LANGUAGE plpgsql SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE e public.dock_events; a uuid;
BEGIN
 e:=crossdock_proof.booking(p_site,p_appointment,p_placement,p_flow);
 SELECT r.id INTO a FROM public.dock_arrivals r
 JOIN public.dock_door_claims c ON c.arrival_id=r.id AND c.warehouse_id=r.warehouse_id AND c.door_id=e.door_id
 JOIN public.dock_operational_events o ON o.arrival_id=r.id AND o.stage='in_progress' AND o.placement_id=e.id AND o.custody_id=p_site
 WHERE r.appointment_id=e.appointment_id AND r.placement_id=e.id AND r.carrier_id=e.carrier_id
 AND r.custody_id=p_site AND r.warehouse_id=e.warehouse_id
 AND NOT EXISTS(SELECT 1 FROM public.dock_yard_claims y WHERE y.arrival_id=r.id)
 AND NOT EXISTS(SELECT 1 FROM public.dock_operational_events z WHERE z.arrival_id=r.id AND z.stage IN ('completed','departed'));
 IF NOT FOUND THEN PERFORM crossdock_proof.deny(); END IF;
 RETURN a;
END $$;
-- Whole sealed pieces only. No opening, repacking or changing quantities.
-- Plan identifies all pieces and exact current outbound placements in one
-- immutable transaction. Existing WMS intake or retail order is not used.
CREATE FUNCTION crossdock_proof.seal_plan(p_site uuid,p_id uuid,p_inbound uuid,p_placement uuid,p_manifest jsonb,p_attested boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE p crossdock_proof.principals; i public.dock_events; o public.dock_events; x jsonb; prior crossdock_proof.plans; canonical jsonb; a uuid;
BEGIN
 p:=crossdock_proof.authority(p_site,'operator');
 IF p_id IS NULL OR p_attested IS DISTINCT FROM true OR jsonb_typeof(p_manifest) IS DISTINCT FROM 'array'
 OR jsonb_array_length(p_manifest) NOT BETWEEN 2 AND 100 THEN PERFORM crossdock_proof.deny(); END IF;
 FOR x IN SELECT value FROM jsonb_array_elements(p_manifest) LOOP
  IF jsonb_typeof(x) IS DISTINCT FROM 'object' OR NOT(x ?& ARRAY['seal','outbound','placement']) OR
    (SELECT count(*) FROM jsonb_object_keys(x))<>3 OR
    EXISTS(SELECT 1 FROM jsonb_each(x) j WHERE jsonb_typeof(j.value)<>'string' OR j.value#>>'{}' !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    THEN PERFORM crossdock_proof.deny(); END IF;
 END LOOP;
 IF (SELECT count(DISTINCT value->>'seal') FROM jsonb_array_elements(p_manifest))<>jsonb_array_length(p_manifest)
 OR (SELECT count(DISTINCT value->>'outbound') FROM jsonb_array_elements(p_manifest))<2 THEN PERFORM crossdock_proof.deny(); END IF;
 SELECT jsonb_agg(value ORDER BY value->>'seal') INTO canonical FROM jsonb_array_elements(p_manifest);
 SELECT * INTO prior FROM crossdock_proof.plans WHERE id=p_id;
 IF FOUND THEN
   IF prior.site<>p_site OR prior.operator<>p.actor OR prior.inbound<>p_inbound OR prior.inbound_placement<>p_placement OR prior.manifest<>canonical THEN PERFORM crossdock_proof.deny(); END IF;
   RETURN jsonb_build_object('sealed',true,'replayed',true);
 END IF;
 a:=crossdock_proof.at_door(p_site,p_inbound,p_placement,'inbound');
 i:=crossdock_proof.booking(p_site,p_inbound,p_placement,'inbound');
 INSERT INTO crossdock_proof.plans(id,site,warehouse,inbound,inbound_placement,operator,manifest)
 VALUES(p_id,p_site,i.warehouse_id,p_inbound,p_placement,p.actor,canonical);
 FOR x IN SELECT value FROM jsonb_array_elements(canonical) LOOP
  o:=crossdock_proof.booking(p_site,(x->>'outbound')::uuid,(x->>'placement')::uuid,'outbound');
  IF o.warehouse_id<>i.warehouse_id OR o.appointment_id=i.appointment_id OR o.starts_at<i.starts_at OR
    EXISTS(SELECT 1 FROM public.dock_arrivals r JOIN public.dock_operational_events t ON t.arrival_id=r.id
      WHERE r.appointment_id=o.appointment_id AND t.stage IN ('completed','departed')) THEN PERFORM crossdock_proof.deny(); END IF;
  INSERT INTO crossdock_proof.pieces VALUES((x->>'seal')::uuid,p_id,o.appointment_id,o.id,o.carrier_id);
 END LOOP;
 RETURN jsonb_build_object('sealed',true,'replayed',false);
END $$;
CREATE FUNCTION crossdock_proof.record(p_site uuid,p_plan uuid,p_seal uuid,p_request uuid,p_stage text,p_reason text,p_attested boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE p crossdock_proof.principals; piece crossdock_proof.pieces; plan crossdock_proof.plans; old crossdock_proof.events; offer crossdock_proof.events; a uuid;
BEGIN
 IF p_stage IS NULL OR p_stage NOT IN ('offered','accepted','exception') OR p_attested IS DISTINCT FROM true OR p_request IS NULL OR
   (p_stage='exception' AND (p_reason IS NULL OR p_reason NOT IN ('damaged','missing','seal_broken'))) OR (p_stage<>'exception' AND p_reason IS NOT NULL)
   THEN PERFORM crossdock_proof.deny(); END IF;
 p:=crossdock_proof.authority(p_site,CASE WHEN p_stage='accepted' THEN 'carrier' ELSE 'operator' END);
 SELECT * INTO plan FROM crossdock_proof.plans WHERE id=p_plan AND site=p_site;
 IF NOT FOUND THEN PERFORM crossdock_proof.deny(); END IF;
 SELECT u.* INTO piece FROM crossdock_proof.pieces u WHERE u.seal=p_seal AND u.plan=p_plan;
 IF NOT FOUND OR (p_stage='accepted' AND piece.carrier_grant<>p.grant_id) THEN PERFORM crossdock_proof.deny(); END IF;
 SELECT * INTO old FROM crossdock_proof.events WHERE request_id=p_request;
 IF FOUND THEN
  IF old.seal<>p_seal OR old.actor<>p.actor OR old.grant_id<>p.grant_id OR old.stage<>p_stage OR old.reason IS DISTINCT FROM p_reason THEN PERFORM crossdock_proof.deny(); END IF;
  RETURN jsonb_build_object('recorded',true,'replayed',true);
 END IF;
 IF EXISTS(SELECT 1 FROM crossdock_proof.events WHERE seal=p_seal AND stage IN ('exception','accepted',p_stage)) THEN PERFORM crossdock_proof.deny(); END IF;
 a:=crossdock_proof.at_door(p_site,piece.outbound,piece.outbound_placement,'outbound');
 IF p_stage='accepted' THEN
  SELECT * INTO offer FROM crossdock_proof.events WHERE seal=p_seal AND stage='offered';
  IF NOT FOUND OR offer.actor=p.actor OR offer.arrival_id<>a THEN PERFORM crossdock_proof.deny(); END IF;
 ELSE
  -- The outbound carrier must be a different person than the operator.
  IF EXISTS(SELECT 1 FROM public.dock_scopes WHERE id=piece.carrier_grant AND user_id=p.actor) THEN PERFORM crossdock_proof.deny(); END IF;
 END IF;
 INSERT INTO crossdock_proof.events(request_id,seal,stage,actor,grant_id,arrival_id,reason)
 VALUES(p_request,p_seal,p_stage,p.actor,p.grant_id,a,p_reason);
 RETURN jsonb_build_object('recorded',true,'replayed',false);
END $$;
-- A proof projection only. A handoff is not departure; a partial split or
-- explicit exception never becomes a complete consignment.
CREATE FUNCTION crossdock_proof.reconcile(p_site uuid,p_plan uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE p crossdock_proof.principals; total int; accepted int; departed int; exceptions int;
BEGIN
 p:=crossdock_proof.authority(p_site,'operator');
 IF NOT EXISTS(SELECT 1 FROM crossdock_proof.plans WHERE id=p_plan AND site=p_site) THEN PERFORM crossdock_proof.deny(); END IF;
 SELECT count(*)::int,count(a.request_id)::int,count(d.id)::int,count(ex.request_id)::int INTO total,accepted,departed,exceptions
 FROM crossdock_proof.pieces u
 LEFT JOIN crossdock_proof.events a ON a.seal=u.seal AND a.stage='accepted'
 LEFT JOIN crossdock_proof.events ex ON ex.seal=u.seal AND ex.stage='exception'
 LEFT JOIN public.dock_operational_events d ON d.arrival_id=a.arrival_id AND d.placement_id=u.outbound_placement AND d.custody_id=p_site AND d.stage='departed'
 WHERE u.plan=p_plan;
 RETURN jsonb_build_object('pieces',total,'accepted',accepted,'departed',departed,'exceptions',exceptions,
 'complete',total=departed AND exceptions=0,'inventoryAuthority',false,'settlementAuthority',false);
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA crossdock_proof FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA crossdock_proof FROM PUBLIC;
RESET ROLE;
COMMIT;
