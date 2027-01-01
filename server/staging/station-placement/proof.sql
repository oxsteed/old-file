-- Detached L09 fixture only. No runtime schema, grants, real ads or money.
CREATE EXTENSION IF NOT EXISTS btree_gist;
CREATE SCHEMA station_placement_proof;
REVOKE ALL ON SCHEMA station_placement_proof FROM PUBLIC;
CREATE TABLE station_placement_proof.principals(
 login name PRIMARY KEY, actor uuid NOT NULL REFERENCES public.users,
 link_id uuid NOT NULL REFERENCES staffed_station.links,
 kind text NOT NULL CHECK(kind IN('device','observer','reviewer')),
 device_id bigint REFERENCES public.restaurant_devices,
 CHECK((kind='device')=(device_id IS NOT NULL)));
-- Trusted owner fixture is the missing commercial entitlement source;
-- explicitly approved exact content/slot/site/device only, zero money.
-- No implicit sale, price, checkout, delivery guarantee or impression count.
CREATE TABLE station_placement_proof.placements(
 id uuid PRIMARY KEY,link_id uuid NOT NULL REFERENCES staffed_station.links,
 sponsor_business int NOT NULL REFERENCES public.businesses,
 sponsor_actor uuid NOT NULL REFERENCES public.users,
 approved_by uuid NOT NULL REFERENCES public.users,
 device_id bigint NOT NULL REFERENCES public.restaurant_devices,
 source_device_id bigint NOT NULL REFERENCES public.restaurant_app_devices,
 generation text NOT NULL CHECK(generation ~ '^[a-f0-9]{64}$'),
 content_digest text NOT NULL CHECK(content_digest ~ '^[a-f0-9]{64}$'),
 slot tstzrange NOT NULL CHECK(NOT isempty(slot) AND lower_inc(slot) AND NOT upper_inc(slot)
  AND NOT lower_inf(slot) AND NOT upper_inf(slot) AND isfinite(lower(slot)) AND isfinite(upper(slot))),
 sponsor_consent boolean NOT NULL,site_consent boolean NOT NULL,revoked boolean NOT NULL DEFAULT false,
 CHECK(sponsor_actor<>approved_by), EXCLUDE USING gist(device_id WITH =,slot WITH &&));
CREATE FUNCTION station_placement_proof.placement_revoke_only() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF TG_OP<>'UPDATE' OR OLD.revoked OR NOT NEW.revoked
  OR to_jsonb(NEW)-'revoked' IS DISTINCT FROM to_jsonb(OLD)-'revoked'
 THEN RAISE EXCEPTION 'immutable synthetic entitlement'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER revoke_only BEFORE UPDATE OR DELETE ON station_placement_proof.placements
 FOR EACH ROW EXECUTE FUNCTION station_placement_proof.placement_revoke_only();
CREATE TABLE station_placement_proof.device_reports(
 id uuid PRIMARY KEY,placement_id uuid NOT NULL UNIQUE REFERENCES station_placement_proof.placements,
 actor uuid NOT NULL,device_id bigint NOT NULL,source_device_id bigint NOT NULL,generation text NOT NULL,
 content_digest text NOT NULL,recorded_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE station_placement_proof.observations(
 id uuid PRIMARY KEY,placement_id uuid NOT NULL UNIQUE REFERENCES station_placement_proof.placements,
 actor uuid NOT NULL,kind text NOT NULL CHECK(kind IN('display_observed','display_missing_observed')),
 device_report uuid UNIQUE REFERENCES station_placement_proof.device_reports,
 observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 CHECK((kind='display_observed')=(device_report IS NOT NULL)));
CREATE TABLE station_placement_proof.miss_reviews(
 id uuid PRIMARY KEY,placement_id uuid NOT NULL UNIQUE REFERENCES station_placement_proof.placements,
 observation_id uuid NOT NULL UNIQUE REFERENCES station_placement_proof.observations,
 actor uuid NOT NULL,decision text NOT NULL CHECK(decision IN('miss_evidence_confirmed','miss_evidence_rejected')),
 reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE FUNCTION station_placement_proof.immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$ BEGIN RAISE EXCEPTION 'immutable synthetic evidence'; END $$;
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON station_placement_proof.device_reports FOR EACH STATEMENT EXECUTE FUNCTION station_placement_proof.immutable();
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON station_placement_proof.observations FOR EACH STATEMENT EXECUTE FUNCTION station_placement_proof.immutable();
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON station_placement_proof.miss_reviews FOR EACH STATEMENT EXECUTE FUNCTION station_placement_proof.immutable();
CREATE FUNCTION station_placement_proof.guard(wanted text) RETURNS station_placement_proof.principals
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE p station_placement_proof.principals%ROWTYPE;
BEGIN
 IF current_database()<>'station_placement_fixture' OR inet_server_addr() IS NOT NULL
  OR current_setting('transaction_isolation')<>'read committed'
  OR session_user NOT IN('placement_device','placement_wrong_device','placement_observer','placement_foreign_observer','placement_reviewer','placement_conflict_reviewer')
 THEN RAISE EXCEPTION 'synthetic placement scope refused' USING ERRCODE='42501'; END IF;
 SELECT x.* INTO p FROM station_placement_proof.principals x JOIN public.users u ON u.id=x.actor
 JOIN staffed_station.links l ON l.id=x.link_id
 JOIN public.credit_stations s ON s.id=l.station_id AND upper(trim(u.country))=s.country_code
 WHERE x.login=session_user AND x.kind=wanted AND u.is_active AND u.deleted_at IS NULL
  AND NOT coalesce(u.is_restricted,false) AND NOT(coalesce(u.is_suspended,false) AND (u.suspended_until IS NULL OR u.suspended_until>clock_timestamp()))
 FOR SHARE OF x,u,l,s;
 IF NOT FOUND THEN RAISE EXCEPTION 'synthetic placement scope refused' USING ERRCODE='42501'; END IF;
 RETURN p;
END $$;
-- Exact finite current site association and operator ownership; the
-- staged staffed_station link is not present in production.
CREATE FUNCTION station_placement_proof.site(link uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE owner_id uuid;
BEGIN
 SELECT l.owner_id INTO owner_id FROM staffed_station.links l
 JOIN public.le_facilities f ON f.id=l.facility_id AND f.kind='service_center' AND f.status='open' AND NOT f.emergency_mode
 JOIN public.le_towns t ON t.id=f.town_id AND t.status='active'
 JOIN public.le_operators o ON o.id=f.operator_id AND o.town_id=t.id AND o.status='active' AND o.credential_status='verified'
  AND o.credential_expires_at>clock_timestamp() AND o.user_id=l.owner_id
 JOIN public.businesses b ON b.id=l.business_id AND b.user_id=l.owner_id AND b.is_active AND b.deleted_at IS NULL
 JOIN public.users u ON u.id=l.owner_id AND u.is_active AND u.deleted_at IS NULL AND upper(trim(u.country))=t.country_code
  AND NOT coalesce(u.is_restricted,false) AND NOT(coalesce(u.is_suspended,false) AND (u.suspended_until IS NULL OR u.suspended_until>clock_timestamp()))
 JOIN public.credit_stations s ON s.id=l.station_id AND s.owner_user_id=l.owner_id AND s.country_code=t.country_code AND s.status='active'
 JOIN public.restaurant_locations loc ON loc.id=l.location_id AND loc.address_country=s.country_code AND loc.status='active'
 JOIN public.food_restaurants r ON r.id=loc.restaurant_id AND r.business_id=l.business_id AND r.status='active'
 WHERE l.id=link AND l.effective @> clock_timestamp()
 FOR SHARE OF l,f,t,o,b,u,s,loc,r;
 IF NOT FOUND THEN RAISE EXCEPTION 'synthetic placement site refused' USING ERRCODE='42501'; END IF;
 RETURN owner_id;
END $$;
CREATE FUNCTION station_placement_proof.entitlement(placement uuid,link uuid,want_current_slot boolean)
RETURNS station_placement_proof.placements LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE e station_placement_proof.placements%ROWTYPE; owner_id uuid;
BEGIN
 -- Serialize all evidence for a placement; site/actor/device facts are
 -- separately locked at use. No client-supplied timestamp or placement edit.
 SELECT p.* INTO e FROM station_placement_proof.placements p
 JOIN public.businesses b ON b.id=p.sponsor_business AND b.user_id=p.sponsor_actor AND b.is_active AND b.deleted_at IS NULL
 JOIN public.users sponsor ON sponsor.id=p.sponsor_actor AND sponsor.is_active AND sponsor.deleted_at IS NULL
 JOIN public.users approver ON approver.id=p.approved_by AND approver.is_active AND approver.deleted_at IS NULL
 WHERE p.id=placement AND p.link_id=link AND p.sponsor_consent AND p.site_consent AND NOT p.revoked
 FOR UPDATE OF p FOR SHARE OF b,sponsor,approver;
 IF NOT FOUND THEN RAISE EXCEPTION 'synthetic placement entitlement refused' USING ERRCODE='42501'; END IF;
 owner_id:=station_placement_proof.site(link);
 IF e.approved_by=owner_id OR NOT EXISTS(SELECT 1 FROM staffed_station.links l WHERE l.id=link AND l.effective @> e.slot)
  OR (want_current_slot AND NOT (e.slot @> clock_timestamp()))
  OR (NOT want_current_slot AND upper(e.slot)>clock_timestamp())
 THEN RAISE EXCEPTION 'synthetic placement entitlement refused' USING ERRCODE='42501'; END IF;
 RETURN e;
END $$;
-- Exact existing managed display registry, not pos/kitchen/kiosk, raw TV
-- pairing or manual hub row. A heartbeat is only availability evidence.
CREATE FUNCTION station_placement_proof.device_current(e station_placement_proof.placements,require_online boolean)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 PERFORM 1 FROM staffed_station.links l JOIN public.restaurant_locations loc ON loc.id=l.location_id
 JOIN public.restaurant_devices d ON d.restaurant_id=loc.restaurant_id AND d.location_id=loc.id
 JOIN public.restaurant_app_devices a ON a.id=d.source_app_device_id AND a.restaurant_id=d.restaurant_id AND a.location_id=d.location_id
 WHERE l.id=e.link_id AND d.id=e.device_id AND d.device_role='display' AND d.pairing_source='app_device'
  AND d.source_key='app_device:'||a.id::text AND a.id=e.source_device_id AND a.app_key='display'
  AND a.device_token_hash ~ '^[a-f0-9]{64}$'
  AND encode(sha256(convert_to(a.device_token_hash,'UTF8')),'hex')=e.generation
  AND (NOT require_online OR (d.status='active' AND a.status='paired' AND isfinite(a.device_token_expires_at)
    AND a.device_token_expires_at>clock_timestamp() AND upper(e.slot)<=a.device_token_expires_at
    AND d.last_seen_at<=clock_timestamp() AND a.last_seen_at<=clock_timestamp()
    AND d.last_seen_at>clock_timestamp()-interval '90 seconds' AND a.last_seen_at>clock_timestamp()-interval '90 seconds'))
 FOR SHARE OF l,loc,d,a;
 RETURN FOUND;
END $$;
CREATE FUNCTION station_placement_proof.record_render(placement uuid,request uuid,digest text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE p station_placement_proof.principals%ROWTYPE; e station_placement_proof.placements%ROWTYPE;
BEGIN
 p:=station_placement_proof.guard('device');e:=station_placement_proof.entitlement(placement,p.link_id,true);
 IF p.device_id<>e.device_id OR digest IS DISTINCT FROM e.content_digest OR NOT station_placement_proof.device_current(e,true) THEN RETURN false; END IF;
 -- Device assertion alone is NOT observed physical display or billable.
 INSERT INTO station_placement_proof.device_reports VALUES(request,e.id,p.actor,e.device_id,e.source_device_id,e.generation,digest,clock_timestamp())
 ON CONFLICT DO NOTHING;
 RETURN FOUND;
END $$;
CREATE FUNCTION station_placement_proof.observe(placement uuid,request uuid,kind text,report uuid) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE p station_placement_proof.principals%ROWTYPE; e station_placement_proof.placements%ROWTYPE; owner_id uuid;
BEGIN
 p:=station_placement_proof.guard('observer');e:=station_placement_proof.entitlement(placement,p.link_id,true);
 owner_id:=station_placement_proof.site(p.link_id);
 IF p.actor IN(e.sponsor_actor,e.approved_by,owner_id) OR kind NOT IN('display_observed','display_missing_observed')
    OR EXISTS(SELECT 1 FROM station_placement_proof.principals d WHERE d.kind='device' AND d.link_id=e.link_id AND d.device_id=e.device_id AND d.actor=p.actor)
    OR NOT station_placement_proof.device_current(e,kind='display_observed')
 THEN RETURN false; END IF;
 IF kind='display_observed' THEN
  IF NOT EXISTS(SELECT 1 FROM station_placement_proof.device_reports r WHERE r.id=report AND r.placement_id=e.id
    AND r.actor<>p.actor AND r.device_id=e.device_id AND r.source_device_id=e.source_device_id
    AND r.generation=e.generation AND r.content_digest=e.content_digest
    AND e.slot @> r.recorded_at AND r.recorded_at<=clock_timestamp() AND r.recorded_at>clock_timestamp()-interval '1 minute')
   THEN RETURN false; END IF;
 ELSIF report IS NOT NULL THEN RETURN false; END IF;
 -- Negative is an explicit contemporary independent physical observation,
 -- never inferred from no heartbeat/no receipt. One sample only.
 INSERT INTO station_placement_proof.observations VALUES(request,e.id,p.actor,kind,report,clock_timestamp()) ON CONFLICT DO NOTHING;
 RETURN FOUND;
END $$;
CREATE FUNCTION station_placement_proof.review_miss(placement uuid,request uuid,observation uuid,confirmed boolean) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE p station_placement_proof.principals%ROWTYPE;e station_placement_proof.placements%ROWTYPE;v station_placement_proof.observations%ROWTYPE;owner_id uuid;
BEGIN
 p:=station_placement_proof.guard('reviewer');e:=station_placement_proof.entitlement(placement,p.link_id,false);
 owner_id:=station_placement_proof.site(p.link_id);
 SELECT * INTO v FROM station_placement_proof.observations o WHERE o.id=observation AND o.placement_id=e.id
  AND o.kind='display_missing_observed' AND e.slot @> o.observed_at;
 IF NOT FOUND OR confirmed IS NULL OR p.actor IN(e.sponsor_actor,e.approved_by,owner_id,v.actor)
  OR EXISTS(SELECT 1 FROM station_placement_proof.principals d WHERE d.kind='device' AND d.link_id=e.link_id AND d.device_id=e.device_id AND d.actor=p.actor)
  OR EXISTS(SELECT 1 FROM station_placement_proof.device_reports r WHERE r.placement_id=e.id AND r.actor=p.actor)
 THEN RETURN false; END IF;
 -- A reviewed observed miss is NOT a make-good credit or payment.
 INSERT INTO station_placement_proof.miss_reviews VALUES(request,e.id,v.id,p.actor,
  CASE WHEN confirmed THEN 'miss_evidence_confirmed' ELSE 'miss_evidence_rejected' END,clock_timestamp()) ON CONFLICT DO NOTHING;
 RETURN FOUND;
END $$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA station_placement_proof FROM PUBLIC;
GRANT USAGE ON SCHEMA station_placement_proof TO placement_device,placement_wrong_device,placement_observer,placement_foreign_observer,placement_reviewer,placement_conflict_reviewer;
GRANT EXECUTE ON FUNCTION station_placement_proof.record_render(uuid,uuid,text) TO placement_device,placement_wrong_device;
GRANT EXECUTE ON FUNCTION station_placement_proof.observe(uuid,uuid,text,uuid) TO placement_observer,placement_foreign_observer;
GRANT EXECUTE ON FUNCTION station_placement_proof.review_miss(uuid,uuid,uuid,boolean) TO placement_reviewer,placement_conflict_reviewer;
