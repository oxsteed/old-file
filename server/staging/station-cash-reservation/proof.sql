-- C05 native evidence ONLY. Refuses outside disposable database/local socket.
-- The fixture authoring role stands in for absent actual independent physical
-- count and authorized pre-handoff entitlement writers. No receipt/dispense,
-- payment, digital inventory, fee calculation or operational registration.
CREATE SCHEMA cash_reservation_fixture;
REVOKE ALL ON SCHEMA cash_reservation_fixture FROM PUBLIC;
SET search_path=cash_reservation_fixture,pg_catalog;
CREATE TABLE scope (
 id uuid PRIMARY KEY,station_id uuid NOT NULL REFERENCES public.credit_stations,
 drawer_id uuid NOT NULL UNIQUE,currency_code char(3) NOT NULL CHECK(currency_code ~ '^[A-Z]{3}$'),
 count_proof uuid NOT NULL UNIQUE, count_by uuid NOT NULL REFERENCES public.users,
 supervisor_id uuid NOT NULL REFERENCES public.users, reviewer_id uuid NOT NULL REFERENCES public.users,
 expiry_login name NOT NULL,reviewer_login name NOT NULL,
 valid_until timestamptz NOT NULL,
 UNIQUE(station_id,currency_code),CHECK(count_by<>supervisor_id AND reviewer_id<>supervisor_id AND reviewer_id<>count_by AND expiry_login<>reviewer_login)
);
CREATE TABLE notes (
 scope_id uuid NOT NULL REFERENCES scope,
 denomination_minor bigint NOT NULL CHECK(denomination_minor>0),
 note_count integer NOT NULL CHECK(note_count BETWEEN 0 AND 1000000),
 PRIMARY KEY(scope_id,denomination_minor)
);
CREATE TABLE count_seal(scope_id uuid PRIMARY KEY REFERENCES scope, sealed_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE claim (
 id uuid PRIMARY KEY,scope_id uuid NOT NULL REFERENCES scope,
 reservation_id uuid NOT NULL UNIQUE REFERENCES public.credit_station_reservations,
 session_id uuid NOT NULL UNIQUE REFERENCES public.credit_station_sessions,
 customer_id uuid NOT NULL REFERENCES public.users,claim_login name NOT NULL,
 gross_minor bigint NOT NULL CHECK(gross_minor>0),cash_minor bigint NOT NULL CHECK(cash_minor>0 AND cash_minor<=gross_minor),
 currency_code char(3) NOT NULL,authorization_proof uuid NOT NULL UNIQUE,
 authorized_by uuid NOT NULL REFERENCES public.users,expires_at timestamptz NOT NULL,
 CHECK(customer_id<>authorized_by),UNIQUE(id,scope_id)
);
CREATE TABLE revoked(claim_id uuid PRIMARY KEY REFERENCES claim, revoked_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE TABLE hold (
 id uuid PRIMARY KEY,claim_id uuid NOT NULL UNIQUE,scope_id uuid NOT NULL,request_id uuid NOT NULL UNIQUE,
 manifest jsonb NOT NULL,expires_at timestamptz NOT NULL,held_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(claim_id,scope_id) REFERENCES claim(id,scope_id),UNIQUE(id,scope_id)
);
CREATE TABLE hold_notes (
 hold_id uuid NOT NULL,scope_id uuid NOT NULL,denomination_minor bigint NOT NULL,note_count integer NOT NULL CHECK(note_count>0),
 PRIMARY KEY(hold_id,denomination_minor),
 FOREIGN KEY(hold_id,scope_id) REFERENCES hold(id,scope_id),
 FOREIGN KEY(scope_id,denomination_minor) REFERENCES notes(scope_id,denomination_minor)
);
-- Synthetic possible handoff marker is never a dispense. An expired hold
-- with this unresolved fact must remain allocated, never auto-free notes.
CREATE TABLE uncertain (
 hold_id uuid PRIMARY KEY REFERENCES hold, evidence_id uuid NOT NULL UNIQUE,
 observed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE no_handoff (
 hold_id uuid PRIMARY KEY REFERENCES uncertain(hold_id), evidence_id uuid NOT NULL UNIQUE,
 verified_by uuid NOT NULL REFERENCES public.users,manifest jsonb NOT NULL,
 verified_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE released (
 hold_id uuid PRIMARY KEY REFERENCES hold,request_id uuid NOT NULL UNIQUE,
 release_login name NOT NULL,reason text NOT NULL CHECK(reason IN('expired_unstarted','cancelled_unstarted','recovered_no_handoff')),
 released_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE FUNCTION immutable() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,cash_reservation_fixture,pg_temp AS $$BEGIN RAISE EXCEPTION 'immutable fixture evidence' USING ERRCODE='23514'; END$$;
DO $$DECLARE t text;BEGIN FOREACH t IN ARRAY ARRAY['scope','notes','count_seal','claim','revoked','hold','hold_notes','uncertain','no_handoff','released']
 LOOP EXECUTE format('CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON cash_reservation_fixture.%I FOR EACH STATEMENT EXECUTE FUNCTION cash_reservation_fixture.immutable()',t); END LOOP; END$$;
CREATE FUNCTION seal_notes() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,cash_reservation_fixture,pg_temp AS $$BEGIN
 PERFORM 1 FROM scope WHERE id=NEW.scope_id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM count_seal WHERE scope_id=NEW.scope_id) THEN RAISE EXCEPTION 'sealed count' USING ERRCODE='23514'; END IF; RETURN NEW;
END$$;
CREATE TRIGGER seal_notes BEFORE INSERT ON notes FOR EACH ROW EXECUTE FUNCTION seal_notes();
CREATE FUNCTION claim_revocation_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,cash_reservation_fixture,pg_temp AS $$
BEGIN
 PERFORM 1 FROM scope s JOIN claim c ON c.scope_id=s.id WHERE c.id=NEW.claim_id FOR UPDATE OF s;
 RETURN NEW;
END$$;
CREATE TRIGGER claim_revocation_guard BEFORE INSERT ON revoked FOR EACH ROW EXECUTE FUNCTION claim_revocation_guard();
CREATE FUNCTION count_seal_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,cash_reservation_fixture,pg_temp AS $$
BEGIN
 PERFORM 1 FROM scope WHERE id=NEW.scope_id FOR UPDATE;
 IF NOT EXISTS(SELECT 1 FROM notes WHERE scope_id=NEW.scope_id) THEN RAISE EXCEPTION 'empty count' USING ERRCODE='23514'; END IF; RETURN NEW;
END$$;
CREATE TRIGGER count_seal_guard BEFORE INSERT ON count_seal FOR EACH ROW EXECUTE FUNCTION count_seal_guard();
CREATE FUNCTION fixture_only() RETURNS void LANGUAGE plpgsql SET search_path=pg_catalog,cash_reservation_fixture,pg_temp AS $$BEGIN
 IF current_database()<>'station_cash_reservation_fixture' OR inet_client_addr() IS NOT NULL OR current_setting('transaction_isolation')<>'read committed'
 THEN RAISE EXCEPTION 'fixture only' USING ERRCODE='42501'; END IF;
END$$;
-- Every state-changing action takes the SAME drawer row lock. READ COMMITTED
-- is required: a stale RR snapshot after waiting cannot allocate a second hold.
CREATE FUNCTION locked_scope(p_scope uuid) RETURNS scope LANGUAGE plpgsql SET search_path=pg_catalog,cash_reservation_fixture,pg_temp AS $$
DECLARE s scope%ROWTYPE;
BEGIN
 PERFORM fixture_only();
 SELECT * INTO s FROM scope WHERE id=p_scope FOR UPDATE;
 IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM count_seal WHERE scope_id=p_scope) THEN RAISE EXCEPTION 'count scope unavailable' USING ERRCODE='42501'; END IF;
 RETURN s;
END$$;
CREATE FUNCTION manifest_normalized(p_manifest jsonb) RETURNS jsonb LANGUAGE plpgsql SET search_path=pg_catalog,cash_reservation_fixture,pg_temp AS $$
DECLARE v jsonb; normalized jsonb; fields integer;
BEGIN
 IF jsonb_typeof(p_manifest) IS DISTINCT FROM 'array' OR jsonb_array_length(p_manifest) NOT BETWEEN 1 AND 32 THEN RAISE EXCEPTION 'invalid notes' USING ERRCODE='23514'; END IF;
 FOR v IN SELECT value FROM jsonb_array_elements(p_manifest) LOOP
  IF jsonb_typeof(v) IS DISTINCT FROM 'object' OR NOT(v ? 'denominationMinor' AND v ? 'noteCount') OR (v-'denominationMinor'-'noteCount')<>'{}'::jsonb
   OR jsonb_typeof(v->'denominationMinor') IS DISTINCT FROM 'string' OR jsonb_typeof(v->'noteCount') IS DISTINCT FROM 'string'
   OR v->>'denominationMinor' !~ '^[1-9][0-9]{0,18}$' OR v->>'noteCount' !~ '^[1-9][0-9]{0,6}$'
   OR (v->>'denominationMinor')::numeric>9223372036854775807 OR (v->>'noteCount')::numeric>1000000
  THEN RAISE EXCEPTION 'invalid notes' USING ERRCODE='23514'; END IF;
 END LOOP;
 SELECT jsonb_agg(jsonb_build_object('denominationMinor',x->>'denominationMinor','noteCount',x->>'noteCount') ORDER BY (x->>'denominationMinor')::bigint),
   count(DISTINCT x->>'denominationMinor') INTO normalized,fields FROM jsonb_array_elements(p_manifest)x;
 IF fields<>jsonb_array_length(p_manifest) THEN RAISE EXCEPTION 'duplicate denomination' USING ERRCODE='23514'; END IF;
 RETURN normalized;
END$$;
CREATE FUNCTION hold_state(h hold) RETURNS text LANGUAGE sql VOLATILE SET search_path=pg_catalog,cash_reservation_fixture,pg_temp AS $$
 SELECT coalesce((SELECT reason FROM released WHERE hold_id=h.id),
  CASE WHEN EXISTS(SELECT 1 FROM uncertain WHERE hold_id=h.id) THEN 'held_uncertain'
  WHEN h.expires_at<=clock_timestamp() THEN 'held_expiry_due' ELSE 'held' END)
$$;
CREATE FUNCTION reserve(p_claim uuid,p_request uuid,p_manifest jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cash_reservation_fixture,pg_temp AS $$
DECLARE c claim%ROWTYPE;s scope%ROWTYPE;h hold%ROWTYPE;norm jsonb;amount numeric;until_at timestamptz;
BEGIN
 PERFORM fixture_only();SELECT * INTO c FROM claim WHERE id=p_claim;
 IF NOT FOUND OR c.claim_login<>session_user THEN RAISE EXCEPTION 'claim scope' USING ERRCODE='42501'; END IF;
 s:=locked_scope(c.scope_id);norm:=manifest_normalized(p_manifest);
 SELECT * INTO h FROM hold WHERE claim_id=p_claim;
 IF FOUND THEN
  IF h.request_id<>p_request OR h.manifest IS DISTINCT FROM norm THEN RAISE EXCEPTION 'changed claim replay' USING ERRCODE='23514'; END IF;
  RETURN jsonb_build_object('state',hold_state(h),'replayed',true,'physical_authority',false,'financial_authority',false);
 END IF;
 IF EXISTS(SELECT 1 FROM revoked WHERE claim_id=c.id) THEN RAISE EXCEPTION 'claim revoked' USING ERRCODE='23514'; END IF;
 SELECT least(c.expires_at,s.valid_until,r.expires_at,x.expires_at) INTO until_at
 FROM public.credit_station_reservations r JOIN public.credit_station_sessions x ON x.id=c.session_id
 JOIN public.credit_stations st ON st.id=s.station_id
 JOIN public.users u ON u.id=c.customer_id
 WHERE r.id=c.reservation_id AND r.station_id=s.station_id AND x.station_id=s.station_id
 AND r.customer_user_id=c.customer_id AND x.customer_user_id=c.customer_id AND c.customer_id<>st.owner_user_id
 AND c.currency_code=s.currency_code AND r.currency_code=s.currency_code AND x.currency_code=s.currency_code
 AND r.kind='cash_out' AND x.kind='cash_out' AND r.status='active' AND x.status='open' AND x.transaction_id IS NULL
 AND r.amount_minor=c.gross_minor AND x.amount_minor=c.gross_minor
 AND st.status='active' AND st.cash_out_available AND u.is_active AND u.deleted_at IS NULL AND c.authorized_by<>c.customer_id
 FOR SHARE OF r,x,st,u;
 IF NOT FOUND OR until_at<=clock_timestamp() THEN RAISE EXCEPTION 'claim authority unavailable' USING ERRCODE='23514'; END IF;
 SELECT sum((v->>'denominationMinor')::numeric*(v->>'noteCount')::numeric) INTO amount FROM jsonb_array_elements(norm)v;
 IF amount IS DISTINCT FROM c.cash_minor::numeric THEN RAISE EXCEPTION 'exact authorized net cash required' USING ERRCODE='23514'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(norm)v
   LEFT JOIN notes n ON n.scope_id=s.id AND n.denomination_minor=(v->>'denominationMinor')::bigint
   WHERE n.scope_id IS NULL OR (v->>'noteCount')::numeric > n.note_count::numeric-coalesce((SELECT sum(hn.note_count)::numeric FROM hold_notes hn JOIN hold active_hold ON active_hold.id=hn.hold_id
       WHERE hn.scope_id=s.id AND hn.denomination_minor=n.denomination_minor AND NOT EXISTS(SELECT 1 FROM released z WHERE z.hold_id=active_hold.id)),0))
 THEN RAISE EXCEPTION 'physical denomination capacity unavailable' USING ERRCODE='23514'; END IF;
 INSERT INTO hold(id,claim_id,scope_id,request_id,manifest,expires_at) VALUES(gen_random_uuid(),p_claim,s.id,p_request,norm,until_at) RETURNING * INTO h;
 INSERT INTO hold_notes(hold_id,scope_id,denomination_minor,note_count) SELECT h.id,s.id,(v->>'denominationMinor')::bigint,(v->>'noteCount')::int FROM jsonb_array_elements(norm)v;
 RETURN jsonb_build_object('state','held','replayed',false,'physical_authority',false,'financial_authority',false);
END$$;
CREATE FUNCTION release_hold(p_claim uuid,p_request uuid,p_action text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,cash_reservation_fixture,pg_temp AS $$
DECLARE c claim%ROWTYPE;s scope%ROWTYPE;h hold%ROWTYPE;old released%ROWTYPE;why text;uncertain_at timestamptz;
BEGIN
 PERFORM fixture_only();SELECT * INTO c FROM claim WHERE id=p_claim;
 IF NOT FOUND THEN RAISE EXCEPTION 'claim scope' USING ERRCODE='42501'; END IF;
 SELECT * INTO s FROM scope WHERE id=c.scope_id;
 IF NOT FOUND OR NOT (CASE p_action WHEN 'cancel' THEN c.claim_login=session_user WHEN 'expire' THEN s.expiry_login=session_user WHEN 'recover' THEN s.reviewer_login=session_user ELSE false END)
 THEN RAISE EXCEPTION 'release scope' USING ERRCODE='42501'; END IF;
 s:=locked_scope(c.scope_id);SELECT * INTO h FROM hold WHERE claim_id=p_claim;
 IF NOT FOUND THEN RAISE EXCEPTION 'hold unavailable' USING ERRCODE='23514'; END IF;
 why:=CASE p_action WHEN 'cancel' THEN 'cancelled_unstarted' WHEN 'expire' THEN 'expired_unstarted' ELSE 'recovered_no_handoff' END;
 SELECT * INTO old FROM released WHERE hold_id=h.id;
 IF FOUND THEN
  IF (old.request_id,old.release_login,old.reason) IS DISTINCT FROM (p_request,session_user::name,why) THEN RAISE EXCEPTION 'changed release replay' USING ERRCODE='23514'; END IF;
  RETURN jsonb_build_object('state',why,'replayed',true,'physical_authority',false,'financial_authority',false);
 END IF;
 IF p_action<>'cancel' AND h.expires_at>clock_timestamp() THEN RAISE EXCEPTION 'hold not expired' USING ERRCODE='23514'; END IF;
 SELECT observed_at INTO uncertain_at FROM uncertain WHERE hold_id=h.id;
 IF p_action='recover' THEN
  IF uncertain_at IS NULL OR NOT EXISTS(SELECT 1 FROM no_handoff n WHERE n.hold_id=h.id AND n.verified_by=s.reviewer_id
    AND n.verified_by<>c.customer_id AND n.verified_by<>c.authorized_by AND n.verified_at>=uncertain_at AND n.verified_at<=clock_timestamp()
    AND n.manifest=h.manifest) THEN RAISE EXCEPTION 'independent no-handoff evidence required' USING ERRCODE='23514'; END IF;
 ELSIF uncertain_at IS NOT NULL THEN RAISE EXCEPTION 'possible handoff unresolved' USING ERRCODE='23514';
 END IF;
 INSERT INTO released(hold_id,request_id,release_login,reason) VALUES(h.id,p_request,session_user,why);
 RETURN jsonb_build_object('state',why,'replayed',false,'physical_authority',false,'financial_authority',false);
END$$;
-- An uncertainty marker inserted after a release must never resurrect a
-- previously released allocation. The fixture writer takes the same lock.
CREATE FUNCTION uncertainty_guard() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,cash_reservation_fixture,pg_temp AS $$
DECLARE h hold%ROWTYPE;
BEGIN
 SELECT * INTO STRICT h FROM hold WHERE id=NEW.hold_id;
 PERFORM 1 FROM scope WHERE id=h.scope_id FOR UPDATE;
 IF EXISTS(SELECT 1 FROM released WHERE hold_id=h.id) THEN RAISE EXCEPTION 'hold already released' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END$$;
CREATE TRIGGER uncertainty_guard BEFORE INSERT ON uncertain FOR EACH ROW EXECUTE FUNCTION uncertainty_guard();
REVOKE ALL ON ALL TABLES IN SCHEMA cash_reservation_fixture FROM PUBLIC;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA cash_reservation_fixture FROM PUBLIC;
GRANT USAGE ON SCHEMA cash_reservation_fixture TO cash_claim_a,cash_claim_b,cash_claim_foreign,cash_expiry,cash_reviewer;
GRANT EXECUTE ON FUNCTION reserve(uuid,uuid,jsonb),release_hold(uuid,uuid,text) TO cash_claim_a,cash_claim_b,cash_claim_foreign;
GRANT EXECUTE ON FUNCTION release_hold(uuid,uuid,text) TO cash_expiry,cash_reviewer;
RESET search_path;
