-- Proof-only private copy of retained acceptance IP. No writer/read
-- migration, legal/audit/consent schema repair, or activation is included.
CREATE TABLE IF NOT EXISTS public.legal_acceptance_ip_private (
  acceptance_id UUID PRIMARY KEY REFERENCES public.user_legal_acceptances(id) ON DELETE CASCADE,
  ip_address_encrypted TEXT NOT NULL
);
REVOKE ALL ON TABLE public.legal_acceptance_ip_private FROM PUBLIC;
CREATE OR REPLACE FUNCTION public.invalidate_legal_acceptance_ip_private()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.user_legal_acceptances'::regclass OR TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'invalid legal acceptance IP shadow context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.document_id IS DISTINCT FROM OLD.document_id
    OR NEW.document_type::text COLLATE "C" IS DISTINCT FROM OLD.document_type::text COLLATE "C"
    OR NEW.version_number IS DISTINCT FROM OLD.version_number
    OR NEW.accepted_at IS DISTINCT FROM OLD.accepted_at
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.signature_timestamp IS DISTINCT FROM OLD.signature_timestamp
    OR NEW.signature_first_name::text COLLATE "C" IS DISTINCT FROM OLD.signature_first_name::text COLLATE "C"
    OR NEW.signature_last_name::text COLLATE "C" IS DISTINCT FROM OLD.signature_last_name::text COLLATE "C"
    OR NEW.first_name::text COLLATE "C" IS DISTINCT FROM OLD.first_name::text COLLATE "C"
    OR NEW.last_name::text COLLATE "C" IS DISTINCT FROM OLD.last_name::text COLLATE "C"
    OR NEW.user_agent::text COLLATE "C" IS DISTINCT FROM OLD.user_agent::text COLLATE "C"
    OR NEW.ip_address::text COLLATE "C" IS DISTINCT FROM OLD.ip_address::text COLLATE "C" THEN
    DELETE FROM public.legal_acceptance_ip_private WHERE acceptance_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.invalidate_legal_acceptance_ip_private() FROM PUBLIC;
DROP TRIGGER IF EXISTS trg_legal_acceptance_ip_private_invalidate ON public.user_legal_acceptances;
-- Do not attach a trigger that would break legacy 162-only shapes when
-- this proof is OFF. Such variants have no complete binding and proof
-- refuses them; do not add or invent missing evidence columns.
DO $$
BEGIN
  IF (SELECT COUNT(*) FROM pg_attribute WHERE attrelid='public.user_legal_acceptances'::regclass
    AND NOT attisdropped AND (
      (attname IN ('id','user_id','document_id') AND atttypid='uuid'::regtype)
      OR (attname='version_number' AND atttypid='integer'::regtype)
      OR (attname IN ('accepted_at','created_at','signature_timestamp')
          AND atttypid IN ('timestamp without time zone'::regtype,'timestamp with time zone'::regtype))
      OR (attname IN ('document_type','signature_first_name','signature_last_name','first_name','last_name','user_agent','ip_address')
          AND atttypid IN ('text'::regtype,'character varying'::regtype))
    ))=14 THEN
    CREATE TRIGGER trg_legal_acceptance_ip_private_invalidate
    AFTER UPDATE ON public.user_legal_acceptances FOR EACH ROW
    EXECUTE FUNCTION public.invalidate_legal_acceptance_ip_private();
  END IF;
END $$;
