-- Source-only synthetic incident evidence rehearsal. Companion to U03,
-- NOT a migration, real role grant, actual upload, legal clearance or
-- operational safety/disposal authorization. No raw object name or payload.
CREATE ROLE site_incident_evidence_owner NOLOGIN NOSUPERUSER NOBYPASSRLS NOINHERIT NOCREATEDB NOCREATEROLE NOREPLICATION;
CREATE SCHEMA site_incident_evidence AUTHORIZATION site_incident_evidence_owner;
REVOKE ALL ON SCHEMA site_incident_evidence FROM PUBLIC;
GRANT USAGE ON SCHEMA site_incident TO site_incident_evidence_owner;
GRANT SELECT(id,country) ON site_incident.sites TO site_incident_evidence_owner;
GRANT SELECT(id,site_id,service,upstream_scope,binding_revision,incident_revision) ON site_incident.scopes TO site_incident_evidence_owner;
GRANT SELECT(scope_id,revision,action,binding_revision,binding_digest,created_at) ON site_incident.events TO site_incident_evidence_owner;
GRANT SELECT(actor,scope_id,can_pause,can_review,active,expires_at) ON site_incident.authority TO site_incident_evidence_owner;
GRANT SELECT(scope_id,kind,source_id,state,units) ON site_incident.held_sources TO site_incident_evidence_owner;
-- PostgreSQL row locks require UPDATE privilege on at least one column.
-- NOLOGIN owner only; fixed functions below never update upstream.
GRANT UPDATE(id) ON site_incident.sites,site_incident.scopes TO site_incident_evidence_owner;
GRANT UPDATE(active) ON site_incident.authority TO site_incident_evidence_owner;
GRANT UPDATE(state) ON site_incident.held_sources TO site_incident_evidence_owner;
GRANT EXECUTE ON FUNCTION site_incident.digest_binding(uuid) TO site_incident_evidence_owner;
SET ROLE site_incident_evidence_owner;
SET search_path=site_incident_evidence,pg_catalog,pg_temp;
-- Trusted fixture owner inserts grants, approved policy and receipt rows.
-- A real service needs independently verified upstream private-object custody,
-- legal policy and real role mapping. Caller claims cannot create these.
CREATE TABLE grants(actor name NOT NULL,scope_id uuid NOT NULL,can_link boolean NOT NULL,can_read boolean NOT NULL,can_hold boolean NOT NULL,
 active boolean NOT NULL,expires_at timestamptz NOT NULL,PRIMARY KEY(actor,scope_id));
CREATE TABLE retention_policy(scope_id uuid NOT NULL,version integer NOT NULL CHECK(version>0),minimum_retain_until timestamptz NOT NULL,
 approved boolean NOT NULL,PRIMARY KEY(scope_id,version));
CREATE TABLE private_receipts(id uuid PRIMARY KEY,scope_id uuid NOT NULL,pause_revision integer NOT NULL,private_object_ref uuid NOT NULL UNIQUE,
 kind text NOT NULL CHECK(kind IN('site_inspection','custody_reconciliation','temperature_exception','damage_observation')),
 binding_revision integer NOT NULL,binding_digest text NOT NULL CHECK(binding_digest~'^[a-f0-9]{64}$'),
 policy_version integer NOT NULL,recorded_at timestamptz NOT NULL,retain_until timestamptz NOT NULL,
 private_attested boolean NOT NULL,held_kind text,held_source_id uuid,held_state text,held_units bigint,
 CHECK((kind='site_inspection' AND held_kind IS NULL AND held_source_id IS NULL AND held_state IS NULL AND held_units IS NULL)
 OR(kind<>'site_inspection' AND held_kind IN('parcel','appointment','stock','order_hold') AND held_kind IS NOT NULL AND held_source_id IS NOT NULL AND held_state IN('held','reserved','in_custody','disputed','checked_in') AND held_state IS NOT NULL AND held_units IS NOT NULL AND held_units>=0)),
 FOREIGN KEY(scope_id,policy_version) REFERENCES retention_policy(scope_id,version));
CREATE TABLE links(id uuid PRIMARY KEY,scope_id uuid NOT NULL,pause_revision integer NOT NULL,receipt_id uuid NOT NULL UNIQUE REFERENCES private_receipts,
 binding_revision integer NOT NULL,binding_digest text NOT NULL,policy_version integer NOT NULL,retain_until timestamptz NOT NULL,
 linked_by name NOT NULL,linked_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE holds(scope_id uuid NOT NULL,pause_revision integer NOT NULL,request_id uuid NOT NULL UNIQUE,
 binding_revision integer NOT NULL,binding_digest text NOT NULL,held_by name NOT NULL,held_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(scope_id,pause_revision));
CREATE TABLE access_receipts(request_id uuid PRIMARY KEY,scope_id uuid NOT NULL,pause_revision integer NOT NULL,evidence_id uuid NOT NULL REFERENCES links,
 accessed_by name NOT NULL,binding_revision integer NOT NULL,binding_digest text NOT NULL,
 held_at_access boolean NOT NULL,retention_review_required boolean NOT NULL,accessed_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE FUNCTION immutable() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN RAISE EXCEPTION 'incident evidence is immutable' USING ERRCODE='23514'; END $$;
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['retention_policy','private_receipts','links','holds','access_receipts'] LOOP
 EXECUTE format('CREATE TRIGGER incident_evidence_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON site_incident_evidence.%I FOR EACH STATEMENT EXECUTE FUNCTION site_incident_evidence.immutable()',t);
 END LOOP;
END $$;
-- Trusted upstream inserts also take the canonical site/scope lock so
-- a policy supersession cannot race an access or evidence link. No
-- global/table lock or application-role grant is introduced.
CREATE FUNCTION lock_source_insert() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,site_incident_evidence,pg_temp AS $$
DECLARE site uuid;
BEGIN
 SELECT site_id INTO STRICT site FROM site_incident.scopes WHERE id=NEW.scope_id;
 PERFORM 1 FROM site_incident.sites WHERE id=site FOR UPDATE;
 PERFORM 1 FROM site_incident.scopes WHERE id=NEW.scope_id AND site_id=site FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'evidence scope unavailable' USING ERRCODE='42501'; END IF;
 IF TG_TABLE_NAME='retention_policy' THEN
  IF EXISTS(SELECT 1 FROM site_incident_evidence.retention_policy WHERE scope_id=NEW.scope_id AND version>=NEW.version)
  THEN RAISE EXCEPTION 'retention policy revision unavailable' USING ERRCODE='23514'; END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER retention_policy_lock BEFORE INSERT ON retention_policy FOR EACH ROW EXECUTE FUNCTION lock_source_insert();
CREATE TRIGGER private_receipt_lock BEFORE INSERT ON private_receipts FOR EACH ROW EXECUTE FUNCTION lock_source_insert();
-- Private helper: same site -> scope lock order as U03, then current
-- upstream actor and exact evidence role. Denials never include record IDs.
-- Explicit physical binding must still match exact historic incident.
CREATE FUNCTION authorize(p_site uuid,p_scope uuid,p_pause integer,p_mode text)
RETURNS TABLE(binding_revision integer,binding_digest text,incident_at timestamptz)
LANGUAGE plpgsql SET search_path=pg_catalog,site_incident_evidence,pg_temp AS $$
BEGIN
 PERFORM 1 FROM site_incident.sites WHERE id=p_site FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'evidence scope unavailable' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM site_incident.scopes WHERE id=p_scope AND site_id=p_site FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'evidence scope unavailable' USING ERRCODE='42501'; END IF;
 PERFORM 1 FROM site_incident.authority a JOIN site_incident_evidence.grants g
 ON g.scope_id=a.scope_id AND g.actor=a.actor
 WHERE a.scope_id=p_scope AND a.actor=session_user AND a.active AND g.active
 AND a.expires_at>clock_timestamp() AND g.expires_at>clock_timestamp()
 AND CASE p_mode WHEN 'link' THEN g.can_link AND (a.can_pause OR a.can_review)
 WHEN 'read' THEN g.can_read AND a.can_review WHEN 'hold' THEN g.can_hold AND a.can_review ELSE false END
 FOR SHARE OF a,g;
 IF NOT FOUND THEN RAISE EXCEPTION 'evidence scope unavailable' USING ERRCODE='42501'; END IF;
 RETURN QUERY SELECT s.binding_revision,site_incident.digest_binding(s.id),e.created_at
 FROM site_incident.scopes s JOIN site_incident.events e ON e.scope_id=s.id AND e.revision=p_pause
 WHERE s.id=p_scope AND s.site_id=p_site AND e.action='pause'
 AND s.incident_revision>=e.revision AND e.binding_revision=s.binding_revision
 AND e.binding_digest=site_incident.digest_binding(s.id);
 IF NOT FOUND THEN RAISE EXCEPTION 'evidence scope unavailable' USING ERRCODE='42501'; END IF;
END $$;
CREATE FUNCTION link_receipt(p_site uuid,p_scope uuid,p_pause integer,p_id uuid,p_receipt uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,site_incident_evidence,pg_temp AS $$
DECLARE a record; r private_receipts%ROWTYPE; p retention_policy%ROWTYPE; old links%ROWTYPE;
BEGIN
 SELECT * INTO STRICT a FROM site_incident_evidence.authorize(p_site,p_scope,p_pause,'link');
 SELECT * INTO r FROM site_incident_evidence.private_receipts WHERE id=p_receipt AND scope_id=p_scope AND pause_revision=p_pause;
 IF NOT FOUND OR NOT r.private_attested OR r.binding_revision<>a.binding_revision OR r.binding_digest<>a.binding_digest
  OR r.recorded_at<a.incident_at OR r.recorded_at>clock_timestamp()
 THEN RAISE EXCEPTION 'evidence receipt unavailable' USING ERRCODE='23514'; END IF;
 IF r.kind<>'site_inspection' THEN
  PERFORM 1 FROM site_incident.held_sources h WHERE h.scope_id=p_scope AND h.kind=r.held_kind AND h.source_id=r.held_source_id
  AND h.state=r.held_state AND h.units=r.held_units FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'custody evidence unavailable' USING ERRCODE='23514'; END IF;
 END IF;
 SELECT * INTO p FROM site_incident_evidence.retention_policy WHERE scope_id=p_scope ORDER BY version DESC LIMIT 1;
 IF NOT FOUND OR NOT p.approved OR p.version<>r.policy_version OR NOT isfinite(p.minimum_retain_until)
 OR NOT isfinite(r.retain_until) OR r.retain_until<p.minimum_retain_until OR r.retain_until<=clock_timestamp()
 THEN RAISE EXCEPTION 'retention policy unavailable' USING ERRCODE='23514'; END IF;
 SELECT * INTO old FROM site_incident_evidence.links WHERE id=p_id;
 IF FOUND THEN
  IF old.scope_id=p_scope AND old.pause_revision=p_pause AND old.receipt_id=p_receipt AND old.linked_by=session_user
   AND old.binding_revision=a.binding_revision AND old.binding_digest=a.binding_digest AND old.policy_version=p.version
   AND old.retain_until=r.retain_until THEN RETURN 'historical_link_only'; END IF;
  RAISE EXCEPTION 'evidence link conflict' USING ERRCODE='23514';
 END IF;
 IF EXISTS(SELECT 1 FROM site_incident_evidence.links WHERE receipt_id=p_receipt)
 THEN RAISE EXCEPTION 'evidence link conflict' USING ERRCODE='23514'; END IF;
 INSERT INTO site_incident_evidence.links(id,scope_id,pause_revision,receipt_id,binding_revision,binding_digest,policy_version,retain_until,linked_by)
 VALUES(p_id,p_scope,p_pause,p_receipt,a.binding_revision,a.binding_digest,p.version,r.retain_until,session_user);
 RETURN 'metadata_linked_only';
END $$;
-- A hold applies to this entire exact incident, including later linked
-- evidence. No hold-clear/delete/expiry function is provided.
CREATE FUNCTION place_hold(p_site uuid,p_scope uuid,p_pause integer,p_request uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,site_incident_evidence,pg_temp AS $$
DECLARE a record; old holds%ROWTYPE;
BEGIN
 SELECT * INTO STRICT a FROM site_incident_evidence.authorize(p_site,p_scope,p_pause,'hold');
 SELECT * INTO old FROM site_incident_evidence.holds WHERE scope_id=p_scope AND pause_revision=p_pause;
 IF FOUND THEN
  IF old.request_id=p_request AND old.held_by=session_user AND old.binding_revision=a.binding_revision AND old.binding_digest=a.binding_digest THEN RETURN 'historical_hold_only'; END IF;
  RAISE EXCEPTION 'evidence hold already recorded' USING ERRCODE='23514';
 END IF;
 INSERT INTO site_incident_evidence.holds(scope_id,pause_revision,request_id,binding_revision,binding_digest,held_by)
 VALUES(p_scope,p_pause,p_request,a.binding_revision,a.binding_digest,session_user);
 RETURN 'hold_recorded';
END $$;
CREATE FUNCTION metadata(p_site uuid,p_scope uuid,p_pause integer,p_evidence uuid,p_request uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,site_incident_evidence,pg_temp AS $$
DECLARE a record; l links%ROWTYPE; r private_receipts%ROWTYPE; p retention_policy%ROWTYPE; old access_receipts%ROWTYPE; held boolean; review boolean;
BEGIN
 SELECT * INTO STRICT a FROM site_incident_evidence.authorize(p_site,p_scope,p_pause,'read');
 SELECT * INTO l FROM site_incident_evidence.links WHERE id=p_evidence AND scope_id=p_scope AND pause_revision=p_pause
 AND binding_revision=a.binding_revision AND binding_digest=a.binding_digest;
 IF NOT FOUND THEN RAISE EXCEPTION 'evidence scope unavailable' USING ERRCODE='42501'; END IF;
 SELECT * INTO r FROM site_incident_evidence.private_receipts WHERE id=l.receipt_id AND scope_id=p_scope AND pause_revision=p_pause
 AND binding_revision=a.binding_revision AND binding_digest=a.binding_digest AND private_attested;
 IF NOT FOUND OR r.retain_until<>l.retain_until OR r.policy_version<>l.policy_version
 THEN RAISE EXCEPTION 'evidence receipt unavailable' USING ERRCODE='23514'; END IF;
 IF r.kind<>'site_inspection' THEN
  PERFORM 1 FROM site_incident.held_sources h WHERE h.scope_id=p_scope AND h.kind=r.held_kind AND h.source_id=r.held_source_id FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'custody evidence unavailable' USING ERRCODE='23514'; END IF;
 END IF;
 SELECT * INTO p FROM site_incident_evidence.retention_policy WHERE scope_id=p_scope ORDER BY version DESC LIMIT 1;
 IF NOT FOUND OR NOT p.approved OR p.version<>l.policy_version OR l.retain_until<p.minimum_retain_until
 THEN RAISE EXCEPTION 'retention review unavailable' USING ERRCODE='23514'; END IF;
 SELECT * INTO old FROM site_incident_evidence.access_receipts WHERE request_id=p_request;
 IF FOUND THEN
  IF old.accessed_by=session_user AND old.scope_id=p_scope AND old.pause_revision=p_pause AND old.evidence_id=p_evidence
  AND old.binding_revision=a.binding_revision AND old.binding_digest=a.binding_digest
  THEN RETURN jsonb_build_object('outcome','historical_access_only'); END IF;
  RAISE EXCEPTION 'evidence access conflict' USING ERRCODE='23514';
 END IF;
 held=EXISTS(SELECT 1 FROM site_incident_evidence.holds WHERE scope_id=p_scope AND pause_revision=p_pause);
 review=l.retain_until<=clock_timestamp();
 INSERT INTO site_incident_evidence.access_receipts(request_id,scope_id,pause_revision,evidence_id,accessed_by,binding_revision,binding_digest,held_at_access,retention_review_required)
 VALUES(p_request,p_scope,p_pause,p_evidence,session_user,a.binding_revision,a.binding_digest,held,review);
 -- Deliberately excludes raw receipt/reference/hash/actor/filename/notes.
 -- No access token, signed URL, object bytes or deletion eligibility.
 RETURN jsonb_build_object('outcome','metadata_only','evidenceId',l.id,'kind',r.kind,'minimumRetainUntil',l.retain_until,
 'holdRecorded',held,'retentionReviewRequired',review,'contentAuthorized',false,'deletionAuthorized',false);
END $$;
REVOKE ALL ON ALL TABLES IN SCHEMA site_incident_evidence FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA site_incident_evidence FROM PUBLIC;
RESET ROLE;
RESET search_path;
