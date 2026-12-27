-- Additive source-disabled vehicle plate candidate generation. Existing
-- driver admission, ops scope, owner-bound plate envelope and old index
-- are untouched. Ownerless fleet rows with no plate need no candidate.
CREATE TABLE IF NOT EXISTS public.vehicle_plate_successor_indexes (
  vehicle_id BIGINT PRIMARY KEY REFERENCES public.delivery_vehicles(id) ON DELETE CASCADE
    DEFERRABLE INITIALLY DEFERRED,
  owner_user_id UUID NOT NULL,
  generation_id TEXT NOT NULL CHECK (
    generation_id ~ '^bi-[a-z0-9]([a-z0-9-]{0,59}[a-z0-9])?$'
    AND generation_id NOT IN ('bi-legacy','bi-legacy-unversioned')
  ),
  plate_blind_index TEXT NOT NULL CHECK (plate_blind_index ~ '^[a-f0-9]{64}$')
);
REVOKE ALL ON TABLE public.vehicle_plate_successor_indexes FROM PUBLIC;
-- Existing plate BI is nonunique, and the candidate is not a vehicle
-- dedupe, driver admission, fleet ownership or eligibility policy.
CREATE INDEX IF NOT EXISTS idx_vehicle_plate_successor_generation
  ON public.vehicle_plate_successor_indexes(generation_id,plate_blind_index);

CREATE OR REPLACE FUNCTION public.guard_vehicle_plate_successor()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.vehicle_plate_successor_indexes'::regclass
    OR TG_WHEN <> 'BEFORE' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid vehicle plate successor guard context';
  END IF;
  PERFORM 1 FROM public.delivery_vehicles v
    WHERE v.id=NEW.vehicle_id AND v.owner_user_id=NEW.owner_user_id
      AND v.plate_encrypted IS NOT NULL AND v.plate_blind_index IS NOT NULL AND v.plate_last4 IS NOT NULL
      AND EXISTS (SELECT 1 FROM public.users u WHERE u.id=v.owner_user_id)
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Vehicle plate successor source unavailable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_vehicle_plate_successor_guard ON public.vehicle_plate_successor_indexes;
CREATE TRIGGER trg_vehicle_plate_successor_guard
  BEFORE INSERT OR UPDATE ON public.vehicle_plate_successor_indexes
  FOR EACH ROW EXECUTE FUNCTION public.guard_vehicle_plate_successor();

-- Include existing known mirror surface/label and active status; future
-- owner evidence is invalidated when either changes. Never rewrite a
-- label, reconstruct a plate, change driver access or replay a source write.
CREATE OR REPLACE FUNCTION public.invalidate_vehicle_plate_successor()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.delivery_vehicles'::regclass
    OR TG_OP <> 'UPDATE' OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid vehicle plate successor invalidation context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.owner_user_id IS DISTINCT FROM OLD.owner_user_id
    OR NEW.plate IS DISTINCT FROM OLD.plate
    OR NEW.plate_encrypted IS DISTINCT FROM OLD.plate_encrypted
    OR NEW.plate_blind_index IS DISTINCT FROM OLD.plate_blind_index
    OR NEW.plate_last4 IS DISTINCT FROM OLD.plate_last4
    OR NEW.label IS DISTINCT FROM OLD.label
    OR NEW.active IS DISTINCT FROM OLD.active THEN
    DELETE FROM public.vehicle_plate_successor_indexes WHERE vehicle_id=OLD.id OR vehicle_id=NEW.id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_vehicle_plate_successor_invalidate ON public.delivery_vehicles;
CREATE TRIGGER trg_vehicle_plate_successor_invalidate
  AFTER UPDATE ON public.delivery_vehicles FOR EACH ROW EXECUTE FUNCTION public.invalidate_vehicle_plate_successor();
REVOKE ALL ON FUNCTION public.invalidate_vehicle_plate_successor() FROM PUBLIC;

COMMENT ON TABLE public.vehicle_plate_successor_indexes IS
 'Inactive owner-bound vehicle plate successor HMAC; no fleet lookup or driver eligibility change.';
