-- Disposable source proof only. Never an active migration.
-- Durable reservations have no FK to a deletable agreement or user.
CREATE SCHEMA work_agreement_document_stage;
REVOKE ALL ON SCHEMA work_agreement_document_stage FROM PUBLIC;
CREATE TABLE work_agreement_document_stage.reservations (
 document_id uuid PRIMARY KEY,
 operation_id uuid NOT NULL UNIQUE,
 version integer NOT NULL CHECK(version=1),
 agreement_id uuid NOT NULL,
 helper_id uuid NOT NULL,
 customer_id uuid NOT NULL,
 uploader_id uuid NOT NULL,
 source_key text NOT NULL UNIQUE CHECK(source_key ~ '^private/work-agreements/documents/[a-f0-9]{32}\.pdf$'),
 source_size bigint NOT NULL CHECK(source_size BETWEEN 1 AND 10485760),
 source_sha256 text NOT NULL CHECK(source_sha256 ~ '^[a-f0-9]{64}$'),
 file_name text NOT NULL CHECK(char_length(file_name) BETWEEN 1 AND 255),
 content_type text NOT NULL CHECK(content_type='application/pdf'),
 state text NOT NULL DEFAULT 'reserved' CHECK(state IN ('reserved','committed')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 committed_at timestamptz,
 CHECK(helper_id<>customer_id AND uploader_id IN(helper_id,customer_id)),
 CHECK((state='committed')=(committed_at IS NOT NULL))
);
REVOKE ALL ON TABLE work_agreement_document_stage.reservations FROM PUBLIC;
CREATE FUNCTION work_agreement_document_stage.current_parties(p_agreement uuid,p_actor uuid)
RETURNS public.work_agreements LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE a public.work_agreements%ROWTYPE;
BEGIN
 -- Current bilateral actor, no implicit administrator override.
 PERFORM 1 FROM public.users WHERE id=p_actor AND is_active IS TRUE AND deleted_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'actor inactive'; END IF;
 SELECT * INTO STRICT a FROM public.work_agreements WHERE id=p_agreement FOR SHARE;
 IF a.helper_id=a.customer_id OR p_actor NOT IN(a.helper_id,a.customer_id) THEN RAISE EXCEPTION 'not current party'; END IF;
 RETURN a;
END $$;
REVOKE ALL ON FUNCTION work_agreement_document_stage.current_parties(uuid,uuid) FROM PUBLIC;
CREATE FUNCTION work_agreement_document_stage.reserve_upload(
 p_document uuid,p_operation uuid,p_version integer,p_agreement uuid,p_actor uuid,p_source text,p_size bigint,p_sha text,p_name text,p_type text
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE a public.work_agreements%ROWTYPE;
BEGIN
 a:=work_agreement_document_stage.current_parties(p_agreement,p_actor);
 IF EXISTS(SELECT 1 FROM public.work_agreement_documents WHERE id=p_document OR storage_key=p_source) THEN RAISE EXCEPTION 'existing source not adoptable'; END IF;
 INSERT INTO work_agreement_document_stage.reservations(document_id,operation_id,version,agreement_id,helper_id,customer_id,uploader_id,source_key,source_size,source_sha256,file_name,content_type)
 VALUES(p_document,p_operation,p_version,p_agreement,a.helper_id,a.customer_id,p_actor,p_source,p_size,p_sha,p_name,p_type);
END $$;
REVOKE ALL ON FUNCTION work_agreement_document_stage.reserve_upload(uuid,uuid,integer,uuid,uuid,text,bigint,text,text,text) FROM PUBLIC;
CREATE FUNCTION work_agreement_document_stage.commit_upload(
 p_document uuid,p_operation uuid,p_version integer,p_agreement uuid,p_actor uuid,p_source text,p_size bigint,p_sha text
) RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,pg_temp AS $$
DECLARE r work_agreement_document_stage.reservations%ROWTYPE; a public.work_agreements%ROWTYPE;
BEGIN
 SELECT * INTO STRICT r FROM work_agreement_document_stage.reservations WHERE document_id=p_document FOR UPDATE;
 IF r.state<>'reserved' OR ROW(r.operation_id,r.version,r.agreement_id,r.uploader_id,r.source_key,r.source_size,r.source_sha256)
 IS DISTINCT FROM ROW(p_operation,p_version,p_agreement,p_actor,p_source,p_size,p_sha) THEN RAISE EXCEPTION 'intent mismatch'; END IF;
 a:=work_agreement_document_stage.current_parties(p_agreement,p_actor);
 IF ROW(a.helper_id,a.customer_id) IS DISTINCT FROM ROW(r.helper_id,r.customer_id) THEN RAISE EXCEPTION 'party changed'; END IF;
 -- No adoption of arbitrary old rows. This lock is only the disposable
 -- proof's insert boundary, not a durable fence against later old writers.
 LOCK TABLE public.work_agreement_documents IN SHARE ROW EXCLUSIVE MODE;
 IF EXISTS(SELECT 1 FROM public.work_agreement_documents WHERE id=p_document OR storage_key=p_source) THEN RAISE EXCEPTION 'source already linked'; END IF;
 INSERT INTO public.work_agreement_documents(id,agreement_id,file_url,storage_key,content_type,file_name,uploaded_by)
 VALUES(p_document,p_agreement,NULL,r.source_key,r.content_type,r.file_name,r.uploader_id);
 UPDATE work_agreement_document_stage.reservations SET state='committed',committed_at=clock_timestamp() WHERE document_id=p_document;
END $$;
REVOKE ALL ON FUNCTION work_agreement_document_stage.commit_upload(uuid,uuid,integer,uuid,uuid,text,bigint,text) FROM PUBLIC;
