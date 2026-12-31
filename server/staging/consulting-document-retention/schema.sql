-- Source-only disposable proof. NOT an active migration or installed gateway.
-- A durable reservation never grants deletion authority, even if its parent
-- or committed document later disappears. No provider operation exists here.
CREATE SCHEMA consulting_document_retention_stage;
REVOKE ALL ON SCHEMA consulting_document_retention_stage FROM PUBLIC;
CREATE TABLE consulting_document_retention_stage.reservations (
  storage_key text PRIMARY KEY,
  session_id bigint NOT NULL CHECK(session_id>0),
  deliverable_id bigint NOT NULL CHECK(deliverable_id>0),
  actor_id uuid NOT NULL,
  document_id uuid NOT NULL UNIQUE,
  expected_sha256 text NOT NULL CHECK(expected_sha256 ~ '^[a-f0-9]{64}$'),
  expected_size bigint NOT NULL CHECK(expected_size BETWEEN 1 AND 10485760),
  visibility text NOT NULL CHECK(visibility IN ('shared','client_only','consultant_only','internal')),
  state text NOT NULL DEFAULT 'reserved' CHECK(state IN ('reserved','committed')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  committed_at timestamptz,
  CHECK ((state='committed')=(committed_at IS NOT NULL)),
  CHECK(storage_key ~ ('^consulting-deliverables/private/'||deliverable_id::text||'/[a-f0-9]{32}(\.[a-z0-9]{1,12})?$'))
);
REVOKE ALL ON TABLE consulting_document_retention_stage.reservations FROM PUBLIC;
-- Both phases independently revalidate the current actor. Actor role must
-- come from the current users row, not a request claim. Practice-specific
-- keys and participant writes are deliberately unsupported.
CREATE FUNCTION consulting_document_retention_stage.assert_scope(
 p_session bigint,p_deliverable bigint,p_actor uuid,p_visibility text
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE u record; s record; d record; allowed boolean;
BEGIN
 SELECT id,role::text AS role,is_active,deleted_at INTO STRICT u FROM public.users WHERE id=p_actor FOR SHARE;
 IF u.is_active IS DISTINCT FROM true OR u.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'scope refused'; END IF;
 SELECT id,user_id,consultant_assigned_id,status INTO STRICT s FROM public.consulting_sessions WHERE id=p_session FOR SHARE;
 SELECT id,session_id INTO STRICT d FROM public.consulting_deliverables WHERE id=p_deliverable AND session_id=p_session FOR SHARE;
 IF s.status='archived' OR s.status IS NULL THEN RAISE EXCEPTION 'scope refused'; END IF;
 allowed := CASE
  WHEN u.role IN ('admin','super_admin') THEN p_visibility IN ('shared','client_only','consultant_only','internal')
  WHEN s.user_id=p_actor THEN p_visibility IN ('shared','client_only')
  WHEN s.consultant_assigned_id=p_actor THEN p_visibility IN ('shared','consultant_only')
  ELSE false END;
 IF allowed IS DISTINCT FROM true THEN RAISE EXCEPTION 'scope refused'; END IF;
END $$;
REVOKE ALL ON FUNCTION consulting_document_retention_stage.assert_scope(bigint,bigint,uuid,text) FROM PUBLIC;
CREATE FUNCTION consulting_document_retention_stage.reserve_source(
 p_key text,p_session bigint,p_deliverable bigint,p_actor uuid,p_document uuid,p_sha text,p_size bigint,p_visibility text
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 PERFORM consulting_document_retention_stage.assert_scope(p_session,p_deliverable,p_actor,p_visibility);
 -- Independent committed intent precedes any future object put. Collision
 -- cannot replace either a pending or previously committed reservation.
 INSERT INTO consulting_document_retention_stage.reservations(storage_key,session_id,deliverable_id,actor_id,document_id,expected_sha256,expected_size,visibility)
 VALUES(p_key,p_session,p_deliverable,p_actor,p_document,p_sha,p_size,p_visibility);
END $$;
REVOKE ALL ON FUNCTION consulting_document_retention_stage.reserve_source(text,bigint,bigint,uuid,uuid,text,bigint,text) FROM PUBLIC;
-- Test-only proof of a metadata commit after an independently authorized
-- byte verification. SHA/size input is metadata ONLY, not byte attestation.
-- Real storage/scan/readback authority must be separately designed.
CREATE FUNCTION consulting_document_retention_stage.commit_metadata(
 p_key text,p_document uuid,p_actor uuid,p_name text,p_mime text
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE r record;
BEGIN
 SELECT * INTO STRICT r FROM consulting_document_retention_stage.reservations WHERE storage_key=p_key AND document_id=p_document AND actor_id=p_actor FOR UPDATE;
 IF r.state<>'reserved' THEN RAISE EXCEPTION 'already committed or unresolved'; END IF;
 PERFORM consulting_document_retention_stage.assert_scope(r.session_id,r.deliverable_id,p_actor,r.visibility);
 IF p_name IS NULL OR char_length(p_name) NOT BETWEEN 1 AND 255 OR p_mime IS NULL OR char_length(p_mime) NOT BETWEEN 1 AND 255 THEN RAISE EXCEPTION 'invalid metadata'; END IF;
 INSERT INTO public.consulting_deliverable_documents(id,deliverable_id,uploaded_by,storage_key,original_name,content_type,size_bytes,sha256,visibility)
 VALUES(r.document_id,r.deliverable_id,r.actor_id,r.storage_key,p_name,p_mime,r.expected_size,r.expected_sha256,r.visibility);
 UPDATE consulting_document_retention_stage.reservations SET state='committed',committed_at=clock_timestamp() WHERE storage_key=p_key;
END $$;
REVOKE ALL ON FUNCTION consulting_document_retention_stage.commit_metadata(text,uuid,uuid,text,text) FROM PUBLIC;
