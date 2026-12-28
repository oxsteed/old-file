-- Additive, source-disabled business EIN generation sidecar. Do not
-- change business ownership, tax ID display or original BI/DEK.
CREATE TABLE IF NOT EXISTS public.business_ein_successor_indexes (
  business_id INTEGER PRIMARY KEY REFERENCES public.businesses(id) ON DELETE CASCADE
    DEFERRABLE INITIALLY DEFERRED,
  owner_user_id UUID NOT NULL,
  generation_id TEXT NOT NULL CHECK (
    generation_id ~ '^bi-[a-z0-9]([a-z0-9-]{0,59}[a-z0-9])?$'
    AND generation_id NOT IN ('bi-legacy','bi-legacy-unversioned')
  ),
  ein_blind_index TEXT NOT NULL CHECK (ein_blind_index ~ '^[a-f0-9]{64}$')
);
REVOKE ALL ON TABLE public.business_ein_successor_indexes FROM PUBLIC;
-- Original EIN index is deliberately nonunique. Do not create a new
-- eligibility, ownership, tax-ID or business uniqueness policy.
CREATE INDEX IF NOT EXISTS idx_business_ein_successor_generation
  ON public.business_ein_successor_indexes(generation_id,ein_blind_index);

CREATE OR REPLACE FUNCTION public.guard_business_ein_successor()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.business_ein_successor_indexes'::regclass
    OR TG_WHEN <> 'BEFORE' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid business EIN successor guard context';
  END IF;
  PERFORM 1 FROM public.businesses b
    WHERE b.id=NEW.business_id AND b.user_id=NEW.owner_user_id
      AND b.ein_encrypted IS NOT NULL AND b.ein_blind_index IS NOT NULL AND b.ein_last4 IS NOT NULL
      AND EXISTS (SELECT 1 FROM public.users u WHERE u.id=b.user_id)
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Business EIN successor source unavailable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_business_ein_successor_guard ON public.business_ein_successor_indexes;
CREATE TRIGGER trg_business_ein_successor_guard
  BEFORE INSERT OR UPDATE ON public.business_ein_successor_indexes
  FOR EACH ROW EXECUTE FUNCTION public.guard_business_ein_successor();

-- Owner continuity, erasure, legacy metadata sweep and canonical edits
-- invalidate in the same transaction. No change to source or grant policy.
CREATE OR REPLACE FUNCTION public.invalidate_business_ein_successor()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.businesses'::regclass
    OR TG_OP <> 'UPDATE' OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid business EIN successor invalidation context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.ein IS DISTINCT FROM OLD.ein
    OR NEW.ein_encrypted IS DISTINCT FROM OLD.ein_encrypted
    OR NEW.ein_blind_index IS DISTINCT FROM OLD.ein_blind_index
    OR NEW.ein_last4 IS DISTINCT FROM OLD.ein_last4
    OR NEW.is_active IS DISTINCT FROM OLD.is_active
    OR NEW.deleted_at IS DISTINCT FROM OLD.deleted_at THEN
    DELETE FROM public.business_ein_successor_indexes WHERE business_id=OLD.id OR business_id=NEW.id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_business_ein_successor_invalidate ON public.businesses;
CREATE TRIGGER trg_business_ein_successor_invalidate
  AFTER UPDATE ON public.businesses FOR EACH ROW EXECUTE FUNCTION public.invalidate_business_ein_successor();
REVOKE ALL ON FUNCTION public.invalidate_business_ein_successor() FROM PUBLIC;

COMMENT ON TABLE public.business_ein_successor_indexes IS
 'Source-disabled tax-ID successor HMAC proof sidecar; no business eligibility or runtime lookup change.';
