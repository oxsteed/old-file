-- STAGED ONLY. No migration runner, runtime grant, actual object writes or
-- cleanup eligibility. An independent proof receipt preserves both object
-- identities even after a parent cascade until an approved retention policy.
CREATE TABLE public.business_launch_attachment_shadow_ownership (
  shadow_key text PRIMARY KEY CHECK(shadow_key ~ '^private/encrypted-business-launch-attachments/[0-9a-f]{64}[.]enc$'),
  attachment_id uuid NOT NULL,
  request_id uuid NOT NULL,
  source_key text NOT NULL CHECK(source_key ~ '^business-launch/private/[0-9a-f-]{36}/[0-9a-f]{32}([.][a-z0-9]{1,12})?$'),
  state text NOT NULL DEFAULT 'reserved' CHECK(state IN ('reserved','attached','retention_pending')),
  reserved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK(source_key LIKE 'business-launch/private/'||request_id::text||'/%'),
  UNIQUE(shadow_key,attachment_id,request_id,source_key)
);
CREATE TABLE public.business_launch_attachment_envelopes (
  attachment_id uuid PRIMARY KEY REFERENCES public.business_launch_attachments(id) ON DELETE CASCADE,
  request_id uuid NOT NULL,
  source_key text NOT NULL,
  encrypted_storage_key text NOT NULL UNIQUE,
  encrypted_payload_format text NOT NULL CHECK(encrypted_payload_format='business-launch-attachment-v2'),
  encrypted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(encrypted_storage_key,attachment_id,request_id,source_key)
    REFERENCES public.business_launch_attachment_shadow_ownership(shadow_key,attachment_id,request_id,source_key)
);
REVOKE ALL ON public.business_launch_attachment_shadow_ownership,public.business_launch_attachment_envelopes FROM PUBLIC;
CREATE FUNCTION public.claim_business_launch_attachment_shadow()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  PERFORM 1 FROM public.business_launch_attachments a
    WHERE a.id=NEW.attachment_id AND a.request_id=NEW.request_id AND a.storage_key=NEW.source_key
      AND a.deleted_at IS NULL FOR SHARE OF a;
  IF NOT FOUND THEN RAISE EXCEPTION 'Attachment scope unavailable' USING ERRCODE='23514'; END IF;
  UPDATE public.business_launch_attachment_shadow_ownership SET state='attached'
    WHERE shadow_key=NEW.encrypted_storage_key AND attachment_id=NEW.attachment_id
      AND request_id=NEW.request_id AND source_key=NEW.source_key AND state='reserved';
  IF NOT FOUND THEN RAISE EXCEPTION 'Attachment reservation unavailable' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.claim_business_launch_attachment_shadow() FROM PUBLIC;
CREATE TRIGGER business_launch_attachment_shadow_claim BEFORE INSERT ON public.business_launch_attachment_envelopes
FOR EACH ROW EXECUTE FUNCTION public.claim_business_launch_attachment_shadow();

CREATE FUNCTION public.retire_business_launch_attachment_shadow()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  UPDATE public.business_launch_attachment_shadow_ownership SET state='retention_pending'
    WHERE shadow_key=OLD.encrypted_storage_key AND attachment_id=OLD.attachment_id AND state='attached';
  RETURN OLD;
END $$;
REVOKE ALL ON FUNCTION public.retire_business_launch_attachment_shadow() FROM PUBLIC;
CREATE TRIGGER business_launch_attachment_shadow_retire AFTER DELETE ON public.business_launch_attachment_envelopes
FOR EACH ROW EXECUTE FUNCTION public.retire_business_launch_attachment_shadow();

CREATE FUNCTION public.invalidate_business_launch_attachment_shadow()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
  IF NEW.deleted_at IS NOT NULL OR NEW.id IS DISTINCT FROM OLD.id
    OR NEW.request_id IS DISTINCT FROM OLD.request_id OR NEW.uploaded_by IS DISTINCT FROM OLD.uploaded_by
    OR convert_to(NEW.storage_key,'UTF8') IS DISTINCT FROM convert_to(OLD.storage_key,'UTF8')
    OR convert_to(NEW.original_name,'UTF8') IS DISTINCT FROM convert_to(OLD.original_name,'UTF8')
    OR NEW.content_type IS DISTINCT FROM OLD.content_type OR NEW.size_bytes IS DISTINCT FROM OLD.size_bytes
    OR NEW.sha256 IS DISTINCT FROM OLD.sha256 THEN
    DELETE FROM public.business_launch_attachment_envelopes WHERE attachment_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.invalidate_business_launch_attachment_shadow() FROM PUBLIC;
CREATE TRIGGER business_launch_attachment_shadow_invalidate BEFORE UPDATE OF id,request_id,uploaded_by,storage_key,original_name,content_type,size_bytes,sha256,deleted_at
ON public.business_launch_attachments FOR EACH ROW EXECUTE FUNCTION public.invalidate_business_launch_attachment_shadow();
