-- Additive source-disabled candidate generation; no provider, status or original BI/DEK change.

CREATE TABLE IF NOT EXISTS public.background_candidate_successor_indexes (
  background_check_id INTEGER PRIMARY KEY REFERENCES public.background_checks(id) ON DELETE CASCADE
    DEFERRABLE INITIALLY DEFERRED,
  owner_user_id UUID NOT NULL,
  generation_id TEXT NOT NULL CHECK (
    generation_id ~ '^bi-[a-z0-9]([a-z0-9-]{0,59}[a-z0-9])?$'
    AND generation_id NOT IN ('bi-legacy','bi-legacy-unversioned')
  ),
  checkr_candidate_id_blind_index TEXT NOT NULL CHECK (checkr_candidate_id_blind_index ~ '^[a-f0-9]{64}$')
);
REVOKE ALL ON TABLE public.background_candidate_successor_indexes FROM PUBLIC;
-- Preserve original globally unique exact opaque provider-ID scope per generation.
CREATE UNIQUE INDEX IF NOT EXISTS idx_background_candidate_successor_generation
  ON public.background_candidate_successor_indexes(generation_id,checkr_candidate_id_blind_index);

CREATE OR REPLACE FUNCTION public.guard_background_candidate_successor()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.background_candidate_successor_indexes'::regclass
    OR TG_WHEN <> 'BEFORE' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid background candidate successor guard context';
  END IF;
  PERFORM 1 FROM public.background_checks b
    WHERE b.id=NEW.background_check_id AND b.user_id=NEW.owner_user_id
      AND b.checkr_candidate_id_encrypted IS NOT NULL AND b.checkr_candidate_id_blind_index IS NOT NULL AND b.checkr_candidate_id_present IS TRUE AND b.checkr_candidate_id IS NOT NULL
      AND EXISTS (SELECT 1 FROM public.users u WHERE u.id=b.user_id)
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Background candidate successor source unavailable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_background_candidate_successor_guard ON public.background_candidate_successor_indexes;
CREATE TRIGGER trg_background_candidate_successor_guard
  BEFORE INSERT OR UPDATE ON public.background_candidate_successor_indexes
  FOR EACH ROW EXECUTE FUNCTION public.guard_background_candidate_successor();

-- Owner continuity, erasure, legacy metadata sweep and canonical edits
-- invalidate in the same transaction. No change to source or grant policy.
CREATE OR REPLACE FUNCTION public.invalidate_background_candidate_successor()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.background_checks'::regclass
    OR TG_OP <> 'UPDATE' OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid background candidate successor invalidation context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.checkr_candidate_id IS DISTINCT FROM OLD.checkr_candidate_id
    OR NEW.checkr_candidate_id_encrypted IS DISTINCT FROM OLD.checkr_candidate_id_encrypted
    OR NEW.checkr_candidate_id_blind_index IS DISTINCT FROM OLD.checkr_candidate_id_blind_index
    OR NEW.checkr_candidate_id_present IS DISTINCT FROM OLD.checkr_candidate_id_present THEN
    DELETE FROM public.background_candidate_successor_indexes WHERE background_check_id=OLD.id OR background_check_id=NEW.id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_background_candidate_successor_invalidate ON public.background_checks;
CREATE TRIGGER trg_background_candidate_successor_invalidate
  AFTER UPDATE ON public.background_checks FOR EACH ROW EXECUTE FUNCTION public.invalidate_background_candidate_successor();
REVOKE ALL ON FUNCTION public.invalidate_background_candidate_successor() FROM PUBLIC;

COMMENT ON TABLE public.background_candidate_successor_indexes IS
 'Source-disabled candidate successor HMAC proof sidecar; no status, provider eligibility or runtime lookup change.';
