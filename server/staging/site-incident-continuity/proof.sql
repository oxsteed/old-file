-- REHEARSAL ONLY: synthetic authoritative projections, no live migration,
-- operational permission, physical safety judgment or money/stock writer.
CREATE SCHEMA site_incident;
REVOKE ALL ON SCHEMA site_incident FROM PUBLIC;
CREATE TABLE site_incident.sites(id uuid PRIMARY KEY,country char(2) NOT NULL,registry_complete boolean NOT NULL,sitewide_hold boolean NOT NULL DEFAULT false);
CREATE TABLE site_incident.scopes(id uuid PRIMARY KEY,site_id uuid NOT NULL REFERENCES site_incident.sites,
 service text NOT NULL CHECK(service IN ('cash_in','cash_out','food_booking','parcel_intake','parcel_pickup','dock_booking','hub_booking','wms_movement')),
 upstream_scope uuid NOT NULL,binding_revision integer NOT NULL CHECK(binding_revision>0),
 incident_revision integer NOT NULL DEFAULT 0 CHECK(incident_revision>=0),paused boolean NOT NULL DEFAULT false,
 UNIQUE(site_id,service,upstream_scope));
CREATE TABLE site_incident.authority(actor name NOT NULL,scope_id uuid NOT NULL REFERENCES site_incident.scopes,
 can_pause boolean NOT NULL,can_review boolean NOT NULL,can_reopen boolean NOT NULL,can_admit boolean NOT NULL,
 active boolean NOT NULL,expires_at timestamptz NOT NULL,PRIMARY KEY(actor,scope_id));
CREATE TABLE site_incident.evacuation_authority(actor name NOT NULL,site_id uuid NOT NULL REFERENCES site_incident.sites,active boolean NOT NULL,expires_at timestamptz NOT NULL,PRIMARY KEY(actor,site_id));
-- Synthetic projections of actual immutable custody / calendar / order/hold
-- facts. Only the fixture owner can write these; the incident adapter cannot.
CREATE TABLE site_incident.held_sources(scope_id uuid NOT NULL REFERENCES site_incident.scopes,kind text NOT NULL
 CHECK(kind IN ('parcel','appointment','stock','order_hold','financial_hold')),source_id uuid NOT NULL,
 state text NOT NULL CHECK(state IN ('held','reserved','in_custody','disputed','checked_in')),
 units bigint NOT NULL CHECK(units>=0),PRIMARY KEY(scope_id,kind,source_id));
CREATE TABLE site_incident.commands(request_id uuid PRIMARY KEY,actor name NOT NULL,site_id uuid NOT NULL REFERENCES site_incident.sites,
 intent jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE site_incident.events(scope_id uuid NOT NULL REFERENCES site_incident.scopes,revision integer NOT NULL,
 request_id uuid NOT NULL REFERENCES site_incident.commands,action text NOT NULL CHECK(action IN ('pause','reopen')),
 reason text CHECK(reason IN ('storm','fire','outage','evacuation')),evidence_id uuid,actor name NOT NULL,
 binding_revision integer NOT NULL,binding_digest text NOT NULL,held_digest text NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(scope_id,revision),CHECK((action='pause' AND reason IS NOT NULL AND evidence_id IS NULL)
 OR (action='reopen' AND reason IS NULL AND evidence_id IS NOT NULL)));
-- This trusted synthetic owner projection STANDS IN for independently
-- authenticated inspection/continuity evidence. The operator cannot insert
-- it, nor can a caller boolean prove safety. No actual physical evidence.
CREATE TABLE site_incident.inspections(id uuid PRIMARY KEY,scope_id uuid NOT NULL REFERENCES site_incident.scopes,
 pause_revision integer NOT NULL,binding_revision integer NOT NULL,binding_digest text NOT NULL,reviewer name NOT NULL,
 observed_at timestamptz NOT NULL,expires_at timestamptz NOT NULL,
 physical_reference_sha256 text NOT NULL CHECK(physical_reference_sha256 ~ '^[0-9a-f]{64}$'),
 held_digest text NOT NULL CHECK(held_digest ~ '^[0-9a-f]{64}$'),custody_accounted boolean NOT NULL,safety_review_complete boolean NOT NULL,
 FOREIGN KEY(scope_id,pause_revision) REFERENCES site_incident.events(scope_id,revision));
CREATE TABLE site_incident.admission_checks(request_id uuid PRIMARY KEY REFERENCES site_incident.commands,
 scope_id uuid NOT NULL REFERENCES site_incident.scopes,revision integer NOT NULL,
 outcome text NOT NULL CHECK(outcome IN ('paused','eligible_for_existing_authority')));
CREATE FUNCTION site_incident.immutable() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,site_incident,pg_temp AS $$
BEGIN RAISE EXCEPTION 'incident evidence immutable' USING ERRCODE='23514'; END $$;
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['commands','events','inspections','admission_checks'] LOOP
 EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON site_incident.%I FOR EACH STATEMENT EXECUTE FUNCTION site_incident.immutable()',t);
END LOOP; END $$;
CREATE FUNCTION site_incident.digest_held(s uuid) RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog,site_incident,pg_temp AS $$
 SELECT encode(sha256(convert_to(coalesce(jsonb_agg(jsonb_build_array(kind,source_id,state,units) ORDER BY kind,source_id),'[]'::jsonb)::text,'UTF8')),'hex')
 FROM site_incident.held_sources WHERE scope_id=s
$$;
CREATE FUNCTION site_incident.digest_binding(s uuid) RETURNS text LANGUAGE sql STABLE SET search_path=pg_catalog,site_incident,pg_temp AS $$
 SELECT encode(sha256(convert_to(jsonb_build_array(site_id,service,upstream_scope,binding_revision)::text,'UTF8')),'hex')
 FROM site_incident.scopes WHERE id=s
$$;
-- All fixture writers lock physical site first and exact service rows next.
-- This serializes incident revision with any new-admission evidence.
-- A real implementation must integrate the SAME lock into each canonical
-- reservation transaction, not perform a detached preflight query.
CREATE FUNCTION site_incident.pause_services(p_site uuid,p_request uuid,p_reason text,p_all boolean,p_scopes jsonb) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,site_incident,pg_temp AS $$
DECLARE site site_incident.sites%ROWTYPE; k uuid; wanted integer; s site_incident.scopes%ROWTYPE;
 intent jsonb; old site_incident.commands%ROWTYPE; e jsonb;
BEGIN
 SELECT * INTO STRICT site FROM site_incident.sites WHERE id=p_site FOR UPDATE;
 IF p_reason NOT IN ('storm','fire','outage','evacuation') OR p_all IS NULL OR p_reason IS NULL OR
   jsonb_typeof(p_scopes) IS DISTINCT FROM 'array' OR jsonb_array_length(p_scopes) NOT BETWEEN 1 AND 100
 THEN RAISE EXCEPTION 'invalid incident' USING ERRCODE='23514'; END IF;
 FOR e IN SELECT value FROM jsonb_array_elements(p_scopes) LOOP
  IF jsonb_typeof(e) IS DISTINCT FROM 'object' OR NOT e ?& array['scopeId','expectedRevision'] OR (SELECT count(*) FROM jsonb_object_keys(e))<>2
   OR jsonb_typeof(e->'scopeId') IS DISTINCT FROM 'string' OR (e->>'scopeId') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
   OR jsonb_typeof(e->'expectedRevision') IS DISTINCT FROM 'number' OR (e->>'expectedRevision') !~ '^(0|[1-9][0-9]{0,9})$'
  THEN RAISE EXCEPTION 'invalid scope revision' USING ERRCODE='23514'; END IF;
 END LOOP;
 IF (SELECT count(DISTINCT x->>'scopeId') FROM jsonb_array_elements(p_scopes) x)<>jsonb_array_length(p_scopes)
 THEN RAISE EXCEPTION 'duplicate scope' USING ERRCODE='23514'; END IF;
 IF p_reason='evacuation' AND NOT p_all THEN RAISE EXCEPTION 'evacuation must explicitly bind complete site' USING ERRCODE='23514'; END IF;
 IF p_all THEN
  IF NOT site.registry_complete OR (SELECT count(*) FROM site_incident.scopes WHERE site_id=p_site)<>jsonb_array_length(p_scopes)
   OR NOT EXISTS(SELECT 1 FROM site_incident.evacuation_authority WHERE actor=session_user AND site_id=p_site AND active AND expires_at>clock_timestamp() FOR SHARE)
  THEN RAISE EXCEPTION 'incomplete whole-site authority' USING ERRCODE='23514'; END IF;
 END IF;
 intent=jsonb_build_object('action','pause','reason',p_reason,'all',p_all,'scopes',
  (SELECT jsonb_agg(x ORDER BY x->>'scopeId') FROM jsonb_array_elements(p_scopes) x));
 -- Exact current scope and grants before any replay acknowledgement.
 FOR e IN SELECT value FROM jsonb_array_elements(intent->'scopes') LOOP
  k=(e->>'scopeId')::uuid;
  PERFORM 1 FROM site_incident.scopes WHERE id=k AND site_id=p_site FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM site_incident.authority WHERE actor=session_user AND scope_id=k AND can_pause AND active AND expires_at>clock_timestamp() FOR SHARE)
  THEN RAISE EXCEPTION 'scope denied' USING ERRCODE='42501'; END IF;
 END LOOP;
 SELECT * INTO old FROM site_incident.commands WHERE request_id=p_request;
 IF FOUND THEN
  IF old.actor=session_user AND old.site_id=p_site AND old.intent=intent THEN RETURN 'historical_pause_only'; END IF;
  RAISE EXCEPTION 'incident conflict' USING ERRCODE='23514';
 END IF;
 INSERT INTO site_incident.commands(request_id,actor,site_id,intent) VALUES(p_request,session_user,p_site,intent);
 IF p_all THEN UPDATE site_incident.sites SET sitewide_hold=true WHERE id=p_site; END IF;
 -- This synthetic table-wide share lock verifies a stable projection while
 -- snapshotting evidence. Do NOT copy this lock into production tables.
 LOCK TABLE site_incident.held_sources IN SHARE MODE;
 FOR e IN SELECT value FROM jsonb_array_elements(intent->'scopes') LOOP
  wanted=(e->>'expectedRevision')::integer;k=(e->>'scopeId')::uuid;
  SELECT * INTO STRICT s FROM site_incident.scopes WHERE id=k AND site_id=p_site;
  IF s.incident_revision<>wanted OR wanted>=2147483646
  THEN RAISE EXCEPTION 'stale incident revision' USING ERRCODE='23514'; END IF;
  UPDATE site_incident.scopes SET paused=true,incident_revision=wanted+1 WHERE id=k;
  INSERT INTO site_incident.events(scope_id,revision,request_id,action,reason,actor,binding_revision,binding_digest,held_digest)
  VALUES(k,wanted+1,p_request,'pause',p_reason,session_user,s.binding_revision,site_incident.digest_binding(k),site_incident.digest_held(k));
 END LOOP;
 -- No bookings, parcels, stock, holds, ledgers, notifications or finance changes.
 RETURN 'paused';
END $$;
CREATE FUNCTION site_incident.reopen_service(p_scope uuid,p_request uuid,p_revision integer,p_inspection uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,site_incident,pg_temp AS $$
DECLARE s site_incident.scopes%ROWTYPE; p site_incident.events%ROWTYPE; i site_incident.inspections%ROWTYPE;
 site uuid; wide boolean; intent jsonb; old site_incident.commands%ROWTYPE; fresh_digest text; fresh_binding text;
BEGIN
 SELECT site_id INTO STRICT site FROM site_incident.scopes WHERE id=p_scope;
 SELECT sitewide_hold INTO STRICT wide FROM site_incident.sites WHERE id=site FOR UPDATE;
 SELECT * INTO STRICT s FROM site_incident.scopes WHERE id=p_scope AND site_id=site FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM site_incident.authority WHERE actor=session_user AND scope_id=p_scope AND active AND can_reopen AND expires_at>clock_timestamp() FOR SHARE)
 THEN RAISE EXCEPTION 'scope denied' USING ERRCODE='42501'; END IF;
 intent=jsonb_build_object('action','reopen','scopeId',p_scope,'revision',p_revision,'inspectionId',p_inspection);
 SELECT * INTO old FROM site_incident.commands WHERE request_id=p_request;
 IF FOUND THEN
  IF old.actor=session_user AND old.site_id=site AND old.intent=intent THEN RETURN 'historical_reopen_only'; END IF;
  RAISE EXCEPTION 'incident conflict' USING ERRCODE='23514';
 END IF;
 IF wide THEN RAISE EXCEPTION 'independent sitewide clearance required' USING ERRCODE='23514'; END IF;
 IF NOT s.paused OR p_revision IS NULL OR s.incident_revision<>p_revision OR p_revision>=2147483646
 THEN RAISE EXCEPTION 'stale pause' USING ERRCODE='23514'; END IF;
 SELECT * INTO STRICT p FROM site_incident.events WHERE scope_id=p_scope AND revision=p_revision AND action='pause';
 SELECT * INTO STRICT i FROM site_incident.inspections WHERE id=p_inspection AND scope_id=p_scope AND pause_revision=p_revision FOR SHARE;
 fresh_binding=site_incident.digest_binding(p_scope);
 -- Pause actor, independent reviewer and reopening actor must be distinct.
 -- Current reviewer/reopener grants are required; historical pause remains
 -- authoritative until explicitly cleared, even if pauser lost access.
 IF p.actor=session_user OR i.reviewer=session_user OR i.reviewer=p.actor OR p.binding_revision<>s.binding_revision OR p.binding_digest<>fresh_binding
   OR i.binding_revision<>s.binding_revision OR i.binding_digest<>fresh_binding OR i.observed_at<p.created_at OR i.observed_at>clock_timestamp()
   OR i.expires_at<=clock_timestamp() OR i.expires_at<=i.observed_at OR i.expires_at-i.observed_at>interval '10 minutes'
   OR NOT i.custody_accounted OR NOT i.safety_review_complete
   OR NOT EXISTS(SELECT 1 FROM site_incident.authority WHERE actor=i.reviewer AND scope_id=p_scope AND active AND can_review AND expires_at>clock_timestamp() FOR SHARE)
 THEN RAISE EXCEPTION 'reopening evidence unavailable' USING ERRCODE='23514'; END IF;
 LOCK TABLE site_incident.held_sources IN SHARE MODE;
 fresh_digest=site_incident.digest_held(p_scope);
 IF fresh_digest<>i.held_digest THEN RAISE EXCEPTION 'custody evidence changed' USING ERRCODE='23514'; END IF;
 INSERT INTO site_incident.commands(request_id,actor,site_id,intent) VALUES(p_request,session_user,site,intent);
 UPDATE site_incident.scopes SET paused=false,incident_revision=p_revision+1 WHERE id=p_scope;
 INSERT INTO site_incident.events(scope_id,revision,request_id,action,evidence_id,actor,binding_revision,binding_digest,held_digest)
 VALUES(p_scope,p_revision+1,p_request,'reopen',p_inspection,session_user,s.binding_revision,fresh_binding,fresh_digest);
 -- Clears only synthetic incident overlay, never declares physical site safe
 -- or stock/parcel/booking/payment available. Canonical authority is separate.
 RETURN 'incident_pause_cleared';
END $$;
CREATE FUNCTION site_incident.new_admission_review(p_scope uuid,p_request uuid,p_revision integer) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,site_incident,pg_temp AS $$
DECLARE s site_incident.scopes%ROWTYPE; site uuid; wide boolean; intent jsonb; old site_incident.commands%ROWTYPE; result text;
BEGIN
 SELECT site_id INTO STRICT site FROM site_incident.scopes WHERE id=p_scope;
 SELECT sitewide_hold INTO STRICT wide FROM site_incident.sites WHERE id=site FOR UPDATE;
 SELECT * INTO STRICT s FROM site_incident.scopes WHERE id=p_scope AND site_id=site FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM site_incident.authority WHERE actor=session_user AND scope_id=p_scope AND active AND can_admit AND expires_at>clock_timestamp() FOR SHARE)
 THEN RAISE EXCEPTION 'scope denied' USING ERRCODE='42501'; END IF;
 intent=jsonb_build_object('action','admission_review','scopeId',p_scope,'revision',p_revision);
 SELECT * INTO old FROM site_incident.commands WHERE request_id=p_request;
 IF FOUND THEN
  IF old.actor=session_user AND old.site_id=site AND old.intent=intent THEN
   -- A replay acknowledges historical review only. It is NEVER fresh permission.
   RETURN 'historical_review_only';
  END IF;
  RAISE EXCEPTION 'incident conflict' USING ERRCODE='23514';
 END IF;
 IF s.incident_revision IS DISTINCT FROM p_revision THEN RAISE EXCEPTION 'stale review' USING ERRCODE='23514'; END IF;
 result=CASE WHEN s.paused OR wide THEN 'paused' ELSE 'eligible_for_existing_authority' END;
 INSERT INTO site_incident.commands(request_id,actor,site_id,intent) VALUES(p_request,session_user,site,intent);
 INSERT INTO site_incident.admission_checks VALUES(p_request,p_scope,p_revision,result);
 RETURN result;
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA site_incident FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA site_incident FROM PUBLIC;
