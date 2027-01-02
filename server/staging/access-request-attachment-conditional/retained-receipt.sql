-- Detached source-only receipt custody proof. Never an active migration.
CREATE SCHEMA access_upload_receipt_stage;
REVOKE ALL ON SCHEMA access_upload_receipt_stage FROM PUBLIC;
CREATE TABLE access_upload_receipt_stage.receipts(
 -- Durable receipts outlive the canonical row only through the explicit
 -- detached tombstone/fence below; no cascade, adoption or delete authority.
 attachment_id bigint NOT NULL,
 request_id bigint NOT NULL,uploaded_by uuid NOT NULL,
 kind text NOT NULL CHECK(kind IN('source','shadow')),
 storage_key text NOT NULL UNIQUE,profile_hash text NOT NULL CHECK(profile_hash ~ '^[a-f0-9]{64}$'),
 write_id uuid NOT NULL UNIQUE,sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'),
 size_bytes bigint NOT NULL CHECK(size_bytes BETWEEN 1 AND 18645452),content_type text NOT NULL,
 etag text NOT NULL CHECK(length(etag) BETWEEN 3 AND 130 AND etag ~ '^"[^"]+"$'),
 version_id text CHECK(version_id IS NULL OR length(version_id) BETWEEN 1 AND 1024),
 PRIMARY KEY(attachment_id,kind)
);
-- Owner-only fixture evidence of current global capability for the assigned
-- reviewer. Actual reviewer resolver must still run before AND after read.
CREATE TABLE access_upload_receipt_stage.reviewer_fixture(
 actor uuid NOT NULL REFERENCES public.users, capability text NOT NULL,allowed boolean NOT NULL,
 PRIMARY KEY(actor,capability));
CREATE FUNCTION access_upload_receipt_stage.guard(wanted name) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF current_database()<>'access_receipt_fixture' OR inet_server_addr() IS NOT NULL OR session_user<>wanted
 THEN RAISE EXCEPTION 'conditional receipt custody refused' USING ERRCODE='42501'; END IF;
END $$;
CREATE FUNCTION access_upload_receipt_stage.store(att bigint,request bigint,applicant uuid,k text,proof jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE a public.access_request_attachments%ROWTYPE;
BEGIN
 PERFORM access_upload_receipt_stage.guard('access_receipt_writer');
 IF k NOT IN('source','shadow') OR proof IS NULL OR jsonb_typeof(proof)<>'object'
  OR NOT (proof ?& ARRAY['key','profileHash','writeId','sha256','size','contentType','etag','version'])
  OR (SELECT count(*) FROM jsonb_object_keys(proof))<>8 THEN RETURN false; END IF;
 SELECT x.* INTO a FROM public.access_request_attachments x JOIN public.access_requests r
   ON r.id=x.request_id AND r.applicant_id=x.uploaded_by
 WHERE x.id=att AND x.request_id=request AND x.uploaded_by=applicant
  AND r.status IN('draft','needs_information') FOR UPDATE OF x,r;
 IF NOT FOUND OR EXISTS(SELECT 1 FROM access_upload_receipt_stage.detached d WHERE d.attachment_id=att) OR (k='source' AND (proof->>'key' IS DISTINCT FROM a.storage_key
      OR (proof->>'key') !~ ('^access-requests/'||request::text||'/[a-f0-9]{32}(\.[a-z0-9]{1,8})?$')
      OR (proof->>'size')::bigint<>a.size_bytes OR proof->>'contentType' IS DISTINCT FROM a.mime_type))
 OR (k='shadow' AND (proof->>'key' IS DISTINCT FROM a.encrypted_storage_key
      OR (proof->>'key') !~ '^private/encrypted-access-request-attachments/[a-f0-9]{64}\.enc$'
      OR a.encrypted_payload_format IS DISTINCT FROM 'access-request-attachment-v2' OR a.encrypted_at IS NULL
      OR proof->>'contentType' IS DISTINCT FROM 'application/octet-stream'))
 THEN RETURN false; END IF;
 -- Only a fresh independent exclusive reservation at infinity can admit a
 -- receipt. A historical pointer, expired/other queue row or signed URL
 -- never becomes custody evidence.
 PERFORM 1 FROM public.storage_deletion_queue q WHERE q.storage_key=proof->>'key'
  AND q.reason='access-request-attachment-conditional-unverified'
  AND q.not_before='infinity'::timestamptz AND q.deleted_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 INSERT INTO access_upload_receipt_stage.receipts(attachment_id,request_id,uploaded_by,kind,storage_key,profile_hash,write_id,sha256,size_bytes,content_type,etag,version_id)
 VALUES(att,request,applicant,k,proof->>'key',proof->>'profileHash',(proof->>'writeId')::uuid,proof->>'sha256',
 (proof->>'size')::bigint,proof->>'contentType',proof->>'etag',proof->>'version') ON CONFLICT DO NOTHING;
 RETURN FOUND;
END $$;
-- Initial canonical transaction must commit both receipts and exact finite
-- promoted reservation reasons together. Later queue safe cleanup of a
-- still-referenced row is independent; no deletion/adoption here.
CREATE FUNCTION access_upload_receipt_stage.complete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.access_request_attachments a
 JOIN access_upload_receipt_stage.receipts s ON s.attachment_id=a.id AND s.kind='source' AND s.storage_key=a.storage_key
 JOIN access_upload_receipt_stage.receipts e ON e.attachment_id=a.id AND e.kind='shadow' AND e.storage_key=a.encrypted_storage_key
   AND e.profile_hash=s.profile_hash AND e.request_id=s.request_id AND e.uploaded_by=s.uploaded_by
 JOIN public.storage_deletion_queue qs ON qs.storage_key=s.storage_key AND qs.reason='access-request-attachment-upload'
   AND qs.deleted_at IS NULL AND isfinite(qs.not_before) AND qs.not_before>clock_timestamp()
 JOIN public.storage_deletion_queue qe ON qe.storage_key=e.storage_key AND qe.reason='access-request-attachment-shadow'
   AND qe.deleted_at IS NULL AND isfinite(qe.not_before) AND qe.not_before>clock_timestamp()
 WHERE a.id=NEW.attachment_id AND a.request_id=s.request_id AND a.uploaded_by=s.uploaded_by
 AND a.size_bytes=s.size_bytes AND a.mime_type=s.content_type AND e.content_type='application/octet-stream'
 AND a.encrypted_payload_format='access-request-attachment-v2' AND a.encrypted_at IS NOT NULL)
 THEN RAISE EXCEPTION 'incomplete conditional receipt custody' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER complete AFTER INSERT ON access_upload_receipt_stage.receipts DEFERRABLE INITIALLY DEFERRED
 FOR EACH ROW EXECUTE FUNCTION access_upload_receipt_stage.complete();
CREATE FUNCTION access_upload_receipt_stage.immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$ BEGIN RAISE EXCEPTION 'immutable conditional receipt'; END $$;
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON access_upload_receipt_stage.receipts
 FOR EACH STATEMENT EXECUTE FUNCTION access_upload_receipt_stage.immutable();
CREATE FUNCTION access_upload_receipt_stage.read_shadow(att bigint,request bigint,p_actor uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE p jsonb;
BEGIN
 PERFORM access_upload_receipt_stage.guard('access_receipt_reader');
 -- Narrow assigned active admin fixture plus explicit capability. Existing
 -- runtime resolver remains mandatory, no expanded super/admin/guest scope.
 SELECT jsonb_build_object('key',e.storage_key,'profileHash',e.profile_hash,'writeId',e.write_id,'sha256',e.sha256,
  'size',e.size_bytes,'contentType',e.content_type,'etag',e.etag,'version',e.version_id) INTO p
 FROM public.access_request_attachments a JOIN public.access_requests r ON r.id=a.request_id AND r.applicant_id=a.uploaded_by
 JOIN public.users u ON u.id=r.assigned_reviewer_id AND u.id=p_actor AND u.is_active AND u.deleted_at IS NULL AND u.role='admin'
 JOIN access_upload_receipt_stage.reviewer_fixture g ON g.actor=u.id AND g.capability=r.capability AND g.allowed
 JOIN access_upload_receipt_stage.receipts e ON e.attachment_id=a.id AND e.request_id=r.id AND e.uploaded_by=a.uploaded_by
  AND e.kind='shadow' AND e.storage_key=a.encrypted_storage_key
 JOIN access_upload_receipt_stage.receipts s ON s.attachment_id=a.id AND s.request_id=r.id AND s.uploaded_by=a.uploaded_by
  AND s.kind='source' AND s.storage_key=a.storage_key AND s.profile_hash=e.profile_hash
  AND s.size_bytes=a.size_bytes AND s.content_type=a.mime_type AND e.content_type='application/octet-stream'
 WHERE a.id=att AND r.id=request AND NOT EXISTS(SELECT 1 FROM access_upload_receipt_stage.detached d WHERE d.attachment_id=a.id) AND r.applicant_id<>p_actor AND a.encrypted_payload_format='access-request-attachment-v2' AND a.encrypted_at IS NOT NULL;
 RETURN p;
END $$;
-- Explicit owner detach preserves historical object custody; no release of
-- retention holds, cleanup worker or provider deletion is authorized here.
CREATE TABLE access_upload_receipt_stage.detached(
 attachment_id bigint PRIMARY KEY,request_id bigint NOT NULL,uploaded_by uuid NOT NULL,
 source_key text NOT NULL,shadow_key text NOT NULL,profile_hash text NOT NULL,
 detached_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 source_kind text GENERATED ALWAYS AS ('source'::text) STORED,
 shadow_kind text GENERATED ALWAYS AS ('shadow'::text) STORED,
 FOREIGN KEY(attachment_id,source_kind) REFERENCES access_upload_receipt_stage.receipts(attachment_id,kind),
 FOREIGN KEY(attachment_id,shadow_kind) REFERENCES access_upload_receipt_stage.receipts(attachment_id,kind),
 CHECK(source_key<>shadow_key));
CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON access_upload_receipt_stage.detached
 FOR EACH STATEMENT EXECUTE FUNCTION access_upload_receipt_stage.immutable();
-- Retained detached objects are not uncertain originals or ordinary finite
-- cleanup rows. No release path before actual retention policy is approved.
CREATE FUNCTION access_upload_receipt_stage.protect_detached_hold() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF TG_OP='TRUNCATE' THEN
  IF EXISTS(SELECT 1 FROM public.storage_deletion_queue WHERE reason='access-request-attachment-retained-detached')
  THEN RAISE EXCEPTION 'retained receipt hold protected' USING ERRCODE='23514'; END IF;
  RETURN NULL;
 END IF;
 IF OLD.reason='access-request-attachment-retained-detached'
 THEN RAISE EXCEPTION 'retained receipt hold protected' USING ERRCODE='23514'; END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;RETURN NEW;
END $$;
CREATE TRIGGER protect_receipt_retention BEFORE UPDATE OR DELETE ON public.storage_deletion_queue
 FOR EACH ROW EXECUTE FUNCTION access_upload_receipt_stage.protect_detached_hold();
CREATE TRIGGER protect_receipt_retention_truncate BEFORE TRUNCATE ON public.storage_deletion_queue
 FOR EACH STATEMENT EXECUTE FUNCTION access_upload_receipt_stage.protect_detached_hold();
CREATE FUNCTION access_upload_receipt_stage.delete_fence() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 -- Existing row without staged receipts is legacy and unaffected by this
 -- detached proof; it is not an invitation to adopt historical storage.
 IF EXISTS(SELECT 1 FROM access_upload_receipt_stage.receipts r WHERE r.attachment_id=OLD.id)
  AND NOT EXISTS(SELECT 1 FROM access_upload_receipt_stage.detached d
   JOIN public.storage_deletion_queue qs ON qs.storage_key=d.source_key
   JOIN public.storage_deletion_queue qe ON qe.storage_key=d.shadow_key
   WHERE d.attachment_id=OLD.id AND d.request_id=OLD.request_id AND d.uploaded_by=OLD.uploaded_by
    AND d.source_key=OLD.storage_key AND d.shadow_key=OLD.encrypted_storage_key
    AND qs.reason='access-request-attachment-retained-detached' AND qe.reason='access-request-attachment-retained-detached'
    AND qs.not_before='infinity'::timestamptz AND qe.not_before='infinity'::timestamptz
    AND qs.deleted_at IS NULL AND qe.deleted_at IS NULL)
 THEN RAISE EXCEPTION 'retained receipt detach required' USING ERRCODE='23514'; END IF;
 RETURN OLD;
END $$;
CREATE TRIGGER receipt_detach_fence BEFORE DELETE ON public.access_request_attachments
 FOR EACH ROW EXECUTE FUNCTION access_upload_receipt_stage.delete_fence();
CREATE FUNCTION access_upload_receipt_stage.prepare_detach(att bigint,request bigint,applicant uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE a public.access_request_attachments%ROWTYPE; src access_upload_receipt_stage.receipts%ROWTYPE; enc access_upload_receipt_stage.receipts%ROWTYPE; k text;
BEGIN
 PERFORM access_upload_receipt_stage.guard('access_receipt_writer');
 -- Same current applicant, editable parent and exact row, no reviewer,
 -- foreign or closed-case detach. Actual mounted resolver and decision
 -- audit/version checks still required in production.
 SELECT x.* INTO a FROM public.access_request_attachments x JOIN public.access_requests r
 ON r.id=x.request_id AND r.applicant_id=x.uploaded_by
 JOIN public.users u ON u.id=r.applicant_id AND u.is_active AND u.deleted_at IS NULL
 WHERE x.id=att AND x.request_id=request AND x.uploaded_by=applicant AND r.status IN('draft','needs_information')
 FOR UPDATE OF x,r FOR SHARE OF u;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO src FROM access_upload_receipt_stage.receipts p WHERE p.attachment_id=a.id AND p.kind='source'
  AND p.request_id=a.request_id AND p.uploaded_by=a.uploaded_by AND p.storage_key=a.storage_key
  AND p.size_bytes=a.size_bytes AND p.content_type=a.mime_type;
 IF NOT FOUND THEN RETURN false; END IF;
 SELECT * INTO enc FROM access_upload_receipt_stage.receipts p WHERE p.attachment_id=a.id AND p.kind='shadow'
  AND p.request_id=a.request_id AND p.uploaded_by=a.uploaded_by AND p.storage_key=a.encrypted_storage_key
  AND p.profile_hash=src.profile_hash AND p.content_type='application/octet-stream';
 IF NOT FOUND OR a.encrypted_payload_format IS DISTINCT FROM 'access-request-attachment-v2' OR a.encrypted_at IS NULL THEN RETURN false; END IF;
 -- Lock exact existing queue references, if any. Finite admitted staging
 -- reasons may transition only to indefinite retained hold. A missing
 -- queue row (worker removed reference) may be created. Never overwrite
 -- uncertainty, other retention, foreign or already-deleted ownership.
 FOR k IN SELECT unnest(ARRAY[src.storage_key,enc.storage_key]) ORDER BY 1 LOOP
  INSERT INTO public.storage_deletion_queue(storage_key,reason,not_before)
  VALUES(k,'access-request-attachment-retained-detached','infinity'::timestamptz)
  ON CONFLICT(storage_key) DO UPDATE SET reason=EXCLUDED.reason,not_before=EXCLUDED.not_before
   WHERE storage_deletion_queue.deleted_at IS NULL AND isfinite(storage_deletion_queue.not_before)
    AND ((k=src.storage_key AND storage_deletion_queue.reason='access-request-attachment-upload')
      OR (k=enc.storage_key AND storage_deletion_queue.reason='access-request-attachment-shadow'));
  IF NOT FOUND THEN RAISE EXCEPTION 'retained receipt hold refused' USING ERRCODE='23514'; END IF;
 END LOOP;
 INSERT INTO access_upload_receipt_stage.detached(attachment_id,request_id,uploaded_by,source_key,shadow_key,profile_hash)
 VALUES(a.id,a.request_id,a.uploaded_by,src.storage_key,enc.storage_key,src.profile_hash);
 -- Preparation alone cannot mutate the canonical attachment. The current
 -- trusted service must perform its ordinary authorized metadata delete,
 -- review decision audit/evidence revision in this very transaction.
 RETURN true;
END $$;
CREATE FUNCTION access_upload_receipt_stage.detach_complete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF EXISTS(SELECT 1 FROM public.access_request_attachments a WHERE a.id=NEW.attachment_id)
  OR NOT EXISTS(SELECT 1 FROM public.storage_deletion_queue q WHERE q.storage_key=NEW.source_key
   AND q.reason='access-request-attachment-retained-detached' AND q.not_before='infinity'::timestamptz AND q.deleted_at IS NULL)
  OR NOT EXISTS(SELECT 1 FROM public.storage_deletion_queue q WHERE q.storage_key=NEW.shadow_key
   AND q.reason='access-request-attachment-retained-detached' AND q.not_before='infinity'::timestamptz AND q.deleted_at IS NULL)
 THEN RAISE EXCEPTION 'incomplete retained receipt detach' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE CONSTRAINT TRIGGER detach_complete AFTER INSERT ON access_upload_receipt_stage.detached
 DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION access_upload_receipt_stage.detach_complete();
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA access_upload_receipt_stage FROM PUBLIC;
GRANT USAGE ON SCHEMA access_upload_receipt_stage TO access_receipt_writer,access_receipt_reader;
GRANT EXECUTE ON FUNCTION access_upload_receipt_stage.store(bigint,bigint,uuid,text,jsonb),access_upload_receipt_stage.prepare_detach(bigint,bigint,uuid) TO access_receipt_writer;
GRANT EXECUTE ON FUNCTION access_upload_receipt_stage.read_shadow(bigint,bigint,uuid) TO access_receipt_reader;
