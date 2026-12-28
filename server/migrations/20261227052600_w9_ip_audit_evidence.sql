-- Additive retained W9 IP evidence shadow; never rewrite, hash or normalize
-- historical values. New application W9 records retain the existing hashed IP.
CREATE TABLE IF NOT EXISTS public.w9_ip_audit_private (
  w9_record_id INTEGER PRIMARY KEY REFERENCES public.w9_records(id) ON DELETE CASCADE,
  ip_address_encrypted TEXT NOT NULL
);
REVOKE ALL ON TABLE public.w9_ip_audit_private FROM PUBLIC;

-- Any mutation of source evidence or its authenticated binding invalidates
-- only the shadow, including changes made by triggers on the original row.
CREATE OR REPLACE FUNCTION public.invalidate_w9_ip_audit_private()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.w9_records'::regclass OR TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'invalid W9 IP audit trigger context';
  END IF;
  IF NEW.ip_address::text COLLATE "C" IS DISTINCT FROM OLD.ip_address::text COLLATE "C"
     OR NEW.user_id IS DISTINCT FROM OLD.user_id
     OR NEW.id IS DISTINCT FROM OLD.id
     OR NEW.year_applicable IS DISTINCT FROM OLD.year_applicable
     OR NEW.signed_at IS DISTINCT FROM OLD.signed_at
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    DELETE FROM public.w9_ip_audit_private WHERE w9_record_id = OLD.id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.invalidate_w9_ip_audit_private() FROM PUBLIC;
DROP TRIGGER IF EXISTS trg_w9_ip_audit_private_invalidate ON public.w9_records;
CREATE TRIGGER trg_w9_ip_audit_private_invalidate
AFTER UPDATE ON public.w9_records
FOR EACH ROW EXECUTE FUNCTION public.invalidate_w9_ip_audit_private();
