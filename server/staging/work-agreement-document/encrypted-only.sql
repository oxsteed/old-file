-- Detached new-document-only receipt; no active migration. Canonical source
-- row refers only to encrypted namespace, never an original plaintext object.
CREATE SCHEMA work_agreement_encrypted_only;
REVOKE ALL ON SCHEMA work_agreement_encrypted_only FROM PUBLIC;
CREATE TABLE work_agreement_encrypted_only.receipts(
 document_id uuid PRIMARY KEY, operation_id uuid NOT NULL UNIQUE, agreement_id uuid NOT NULL,
 uploader_id uuid NOT NULL, helper_id uuid NOT NULL, customer_id uuid NOT NULL,
 shadow_key text NOT NULL UNIQUE CHECK(shadow_key ~ '^private/encrypted-work-agreement-documents/[a-f0-9]{64}\.enc$'),
 file_name text NOT NULL CHECK(length(file_name) BETWEEN 1 AND 255),
 raw_size integer NOT NULL CHECK(raw_size BETWEEN 1 AND 10485760),
 envelope_size integer NOT NULL CHECK(envelope_size BETWEEN 1 AND 25000000),
 envelope_sha256 text NOT NULL CHECK(envelope_sha256 ~ '^[a-f0-9]{64}$'),
 state text NOT NULL DEFAULT 'reserved' CHECK(state IN ('reserved','committed')),
 CHECK(helper_id<>customer_id AND uploader_id IN(helper_id,customer_id))
);
REVOKE ALL ON work_agreement_encrypted_only.receipts FROM PUBLIC;
CREATE FUNCTION work_agreement_encrypted_only.reserve(p_document uuid,p_operation uuid,p_agreement uuid,p_actor uuid,p_key text,p_name text,p_raw integer,p_size integer,p_sha text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE a public.work_agreements%ROWTYPE; r work_agreement_encrypted_only.receipts%ROWTYPE;
BEGIN
 SELECT * INTO a FROM public.work_agreements WHERE id=p_agreement AND p_actor IN(helper_id,customer_id) FOR SHARE;
 IF NOT FOUND OR a.helper_id=a.customer_id OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=p_actor AND is_active IS TRUE AND deleted_at IS NULL)
 OR EXISTS(SELECT 1 FROM public.work_agreement_documents WHERE id=p_document OR storage_key=p_key) THEN RAISE EXCEPTION 'document unavailable'; END IF;
 INSERT INTO work_agreement_encrypted_only.receipts(document_id,operation_id,agreement_id,uploader_id,helper_id,customer_id,shadow_key,file_name,raw_size,envelope_size,envelope_sha256)
 VALUES(p_document,p_operation,p_agreement,p_actor,a.helper_id,a.customer_id,p_key,p_name,p_raw,p_size,p_sha) RETURNING * INTO r;
 RETURN to_jsonb(r);
END $$;
REVOKE ALL ON FUNCTION work_agreement_encrypted_only.reserve(uuid,uuid,uuid,uuid,text,text,integer,integer,text) FROM PUBLIC;
CREATE FUNCTION work_agreement_encrypted_only.commit(p_document uuid,p_operation uuid,p_actor uuid,p_sha text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE a public.work_agreements%ROWTYPE; r work_agreement_encrypted_only.receipts%ROWTYPE;
BEGIN
 SELECT * INTO r FROM work_agreement_encrypted_only.receipts WHERE document_id=p_document FOR UPDATE;
 IF NOT FOUND OR r.state<>'reserved' OR r.operation_id<>p_operation OR r.uploader_id<>p_actor OR r.envelope_sha256<>p_sha
 THEN RAISE EXCEPTION 'document unavailable'; END IF;
 SELECT * INTO a FROM public.work_agreements WHERE id=r.agreement_id FOR SHARE;
 IF NOT FOUND OR ROW(a.helper_id,a.customer_id) IS DISTINCT FROM ROW(r.helper_id,r.customer_id)
 OR NOT EXISTS(SELECT 1 FROM public.users WHERE id=p_actor AND is_active IS TRUE AND deleted_at IS NULL) THEN RAISE EXCEPTION 'document unavailable'; END IF;
 LOCK TABLE public.work_agreement_documents IN SHARE ROW EXCLUSIVE MODE;
 IF EXISTS(SELECT 1 FROM public.work_agreement_documents WHERE id=p_document OR storage_key=r.shadow_key) THEN RAISE EXCEPTION 'document unavailable'; END IF;
 INSERT INTO public.work_agreement_documents(id,agreement_id,file_url,storage_key,content_type,file_name,uploaded_by)
 VALUES(p_document,r.agreement_id,NULL,r.shadow_key,'application/pdf',r.file_name,p_actor);
 UPDATE work_agreement_encrypted_only.receipts SET state='committed' WHERE document_id=p_document RETURNING * INTO r;
 RETURN to_jsonb(r);
END $$;
REVOKE ALL ON FUNCTION work_agreement_encrypted_only.commit(uuid,uuid,uuid,text) FROM PUBLIC;
CREATE FUNCTION work_agreement_encrypted_only.current_parties(p_agreement uuid,p_actor uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT jsonb_build_object('agreement_id',a.id,'helper_id',a.helper_id,'customer_id',a.customer_id)
 FROM public.work_agreements a JOIN public.users u ON u.id=p_actor
 WHERE a.id=p_agreement AND p_actor IN(a.helper_id,a.customer_id) AND a.helper_id<>a.customer_id
 AND u.is_active IS TRUE AND u.deleted_at IS NULL
$$;
REVOKE ALL ON FUNCTION work_agreement_encrypted_only.current_parties(uuid,uuid) FROM PUBLIC;
CREATE FUNCTION work_agreement_encrypted_only.read_receipt(p_document uuid,p_agreement uuid,p_actor uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT to_jsonb(r) FROM work_agreement_encrypted_only.receipts r
 JOIN public.work_agreement_documents d ON d.id=r.document_id AND d.agreement_id=r.agreement_id AND d.uploaded_by=r.uploader_id
  AND d.storage_key=r.shadow_key AND d.file_url IS NULL AND d.content_type='application/pdf' AND d.file_name=r.file_name
 JOIN public.work_agreements a ON a.id=d.agreement_id AND a.helper_id=r.helper_id AND a.customer_id=r.customer_id
 JOIN public.users u ON u.id=p_actor
 WHERE r.document_id=p_document AND r.agreement_id=p_agreement AND r.state='committed'
 AND p_actor IN(a.helper_id,a.customer_id) AND u.is_active IS TRUE AND u.deleted_at IS NULL
$$;
REVOKE ALL ON FUNCTION work_agreement_encrypted_only.read_receipt(uuid,uuid,uuid) FROM PUBLIC;
-- Separate committed-state observation before any file creation. This
-- read capability is only for the trusted internal reservation verifier.
CREATE FUNCTION work_agreement_encrypted_only.read_reserved(p_document uuid,p_operation uuid,p_actor uuid)
RETURNS jsonb LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT to_jsonb(r) FROM work_agreement_encrypted_only.receipts r
 JOIN public.work_agreements a ON a.id=r.agreement_id AND a.helper_id=r.helper_id AND a.customer_id=r.customer_id
 JOIN public.users u ON u.id=p_actor
 WHERE r.document_id=p_document AND r.operation_id=p_operation AND r.uploader_id=p_actor AND r.state='reserved'
 AND p_actor IN(a.helper_id,a.customer_id) AND u.is_active IS TRUE AND u.deleted_at IS NULL
$$;
REVOKE ALL ON FUNCTION work_agreement_encrypted_only.read_reserved(uuid,uuid,uuid) FROM PUBLIC;
