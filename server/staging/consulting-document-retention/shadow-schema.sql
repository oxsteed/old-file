-- Disposable shadow intent/commit proof only, never active migrations.
-- The trusted fixture adapter performs actual conditional put, authenticated
-- readback and commits its receipt; database checks exact metadata/identity.
-- SQL itself cannot verify provider or AEAD bytes. No runtime role grants.
CREATE TABLE consulting_document_retention_stage.shadow_intents (
 intent_id uuid PRIMARY KEY,
 version integer NOT NULL CHECK(version=1),
 source_key text NOT NULL UNIQUE REFERENCES consulting_document_retention_stage.reservations(storage_key),
 document_id uuid NOT NULL UNIQUE,
 session_id bigint NOT NULL,
 deliverable_id bigint NOT NULL,
 actor_id uuid NOT NULL,
 shadow_key text NOT NULL UNIQUE CHECK(shadow_key ~ '^private/encrypted-consulting-deliverable-documents/[a-f0-9]{64}\.enc$'),
 source_sha256 text NOT NULL CHECK(source_sha256 ~ '^[a-f0-9]{64}$'),
 source_size bigint NOT NULL CHECK(source_size BETWEEN 1 AND 10485760),
 original_name text NOT NULL,
 content_type text NOT NULL,
 aad_sha256 text NOT NULL CHECK(aad_sha256 ~ '^[a-f0-9]{64}$'),
 state text NOT NULL DEFAULT 'reserved' CHECK(state IN ('reserved','committed')),
 object_sha256 text CHECK(object_sha256 ~ '^[a-f0-9]{64}$'),
 object_size bigint CHECK(object_size BETWEEN 1 AND 18646000),
 key_id text CHECK(key_id ~ '^[a-z][a-z0-9-]{1,63}$' AND key_id NOT LIKE '%bootstrap%'),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 committed_at timestamptz,
 CHECK ((state='reserved' AND object_sha256 IS NULL AND object_size IS NULL AND key_id IS NULL AND committed_at IS NULL)
     OR (state='committed' AND object_sha256 IS NOT NULL AND object_size IS NOT NULL AND key_id IS NOT NULL AND committed_at IS NOT NULL))
);
REVOKE ALL ON TABLE consulting_document_retention_stage.shadow_intents FROM PUBLIC;
CREATE FUNCTION consulting_document_retention_stage.assert_shadow_source(
 p_source text,p_document uuid,p_actor uuid
) RETURNS consulting_document_retention_stage.reservations
LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE r consulting_document_retention_stage.reservations%ROWTYPE; d record;
BEGIN
 SELECT * INTO STRICT r FROM consulting_document_retention_stage.reservations WHERE storage_key=p_source AND document_id=p_document AND actor_id=p_actor FOR UPDATE;
 IF r.state<>'committed' THEN RAISE EXCEPTION 'source uncommitted'; END IF;
 PERFORM consulting_document_retention_stage.assert_scope(r.session_id,r.deliverable_id,p_actor,r.visibility);
 SELECT id,deliverable_id,uploaded_by,storage_key,sha256,size_bytes,visibility,deleted_at,expires_at INTO STRICT d
 FROM public.consulting_deliverable_documents WHERE id=p_document FOR UPDATE;
 IF d.deleted_at IS NOT NULL OR (d.expires_at IS NOT NULL AND d.expires_at<=clock_timestamp()) OR
    ROW(d.deliverable_id,d.uploaded_by,d.storage_key,d.sha256::text,d.size_bytes,d.visibility)
    IS DISTINCT FROM ROW(r.deliverable_id,r.actor_id,r.storage_key,r.expected_sha256,r.expected_size,r.visibility) THEN
  RAISE EXCEPTION 'source drift';
 END IF;
 RETURN r;
END $$;
REVOKE ALL ON FUNCTION consulting_document_retention_stage.assert_shadow_source(text,uuid,uuid) FROM PUBLIC;
CREATE FUNCTION consulting_document_retention_stage.reserve_shadow(
 p_intent uuid,p_version integer,p_source text,p_document uuid,p_actor uuid,p_shadow text,p_aad text,p_name text,p_mime text
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE r consulting_document_retention_stage.reservations%ROWTYPE; d record;
BEGIN
 r:=consulting_document_retention_stage.assert_shadow_source(p_source,p_document,p_actor);
 SELECT original_name,content_type INTO STRICT d FROM public.consulting_deliverable_documents WHERE id=p_document;
 IF ROW(d.original_name::text,d.content_type::text) IS DISTINCT FROM ROW(p_name,p_mime) THEN RAISE EXCEPTION 'source metadata drift'; END IF;
 INSERT INTO consulting_document_retention_stage.shadow_intents(intent_id,version,source_key,document_id,session_id,deliverable_id,actor_id,shadow_key,source_sha256,source_size,original_name,content_type,aad_sha256)
 VALUES(p_intent,p_version,p_source,p_document,r.session_id,r.deliverable_id,p_actor,p_shadow,r.expected_sha256,r.expected_size,p_name,p_mime,p_aad);
END $$;
REVOKE ALL ON FUNCTION consulting_document_retention_stage.reserve_shadow(uuid,integer,text,uuid,uuid,text,text,text,text) FROM PUBLIC;
CREATE FUNCTION consulting_document_retention_stage.commit_shadow(
 p_intent uuid,p_version integer,p_source text,p_document uuid,p_actor uuid,p_shadow text,p_aad text,p_sha text,p_size bigint,p_key text
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE r consulting_document_retention_stage.reservations%ROWTYPE; s consulting_document_retention_stage.shadow_intents%ROWTYPE; d record;
BEGIN
 -- Consistent original reservation -> parent/actor/document -> shadow lock.
 r:=consulting_document_retention_stage.assert_shadow_source(p_source,p_document,p_actor);
 SELECT * INTO STRICT s FROM consulting_document_retention_stage.shadow_intents WHERE intent_id=p_intent FOR UPDATE;
 SELECT original_name,content_type INTO STRICT d FROM public.consulting_deliverable_documents WHERE id=p_document;
 IF s.state<>'reserved' OR
    ROW(s.version,s.source_key,s.document_id,s.actor_id,s.shadow_key,s.aad_sha256,s.session_id,s.deliverable_id,s.source_sha256,s.source_size,s.original_name,s.content_type)
    IS DISTINCT FROM ROW(p_version,p_source,p_document,p_actor,p_shadow,p_aad,r.session_id,r.deliverable_id,r.expected_sha256,r.expected_size,d.original_name::text,d.content_type::text)
 THEN RAISE EXCEPTION 'shadow intent mismatch'; END IF;
 UPDATE consulting_document_retention_stage.shadow_intents SET state='committed',object_sha256=p_sha,object_size=p_size,key_id=p_key,committed_at=clock_timestamp() WHERE intent_id=p_intent;
END $$;
REVOKE ALL ON FUNCTION consulting_document_retention_stage.commit_shadow(uuid,integer,text,uuid,uuid,text,text,text,bigint,text) FROM PUBLIC;
