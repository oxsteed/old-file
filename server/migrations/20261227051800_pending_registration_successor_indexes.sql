-- Additive, source-disabled pending-registration blind-index sidecar.
-- Draft source fields/old indexes/OTP/expiry/readers are unchanged.
-- Existing SELECT * contracts must not accidentally expose new HMACs.
CREATE TABLE IF NOT EXISTS public.pending_registration_successor_indexes (
  registration_id UUID PRIMARY KEY REFERENCES public.pending_registrations(id) ON DELETE CASCADE
    DEFERRABLE INITIALLY DEFERRED,
  generation_id TEXT NOT NULL CHECK (
    generation_id ~ '^bi-[a-z0-9]([a-z0-9-]{0,59}[a-z0-9])?$'
    AND generation_id NOT IN ('bi-legacy','bi-legacy-unversioned')
  ),
  email_blind_index TEXT NOT NULL CHECK (email_blind_index ~ '^[a-f0-9]{64}$'),
  phone_blind_index TEXT CHECK (phone_blind_index IS NULL OR phone_blind_index ~ '^[a-f0-9]{64}$')
);
REVOKE ALL ON TABLE public.pending_registration_successor_indexes FROM PUBLIC;

-- Existing UNIQUE(email) is exact plaintext uniqueness. HMAC normalization
-- can collapse historical distinct case/spacing forms. Do not introduce
-- normalized uniqueness or restrict shared phone numbers.
CREATE INDEX IF NOT EXISTS idx_pending_registration_successor_email
  ON public.pending_registration_successor_indexes(generation_id,email_blind_index);
CREATE INDEX IF NOT EXISTS idx_pending_registration_successor_phone
  ON public.pending_registration_successor_indexes(generation_id,phone_blind_index)
  WHERE phone_blind_index IS NOT NULL;

-- One derivative row per physical draft. No new retention period or
-- lifecycle authority: expiry/consumed rows can remain until their parent
-- is deleted, exactly as existing old HMACs do. The owner proof must
-- authenticate current root/source correspondence; this SQL guard checks
-- only parent/shape, not HMAC validity.
CREATE OR REPLACE FUNCTION public.guard_pending_registration_successor()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.pending_registration_successor_indexes'::regclass
     OR TG_WHEN <> 'BEFORE' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid pending registration successor guard context';
  END IF;
  PERFORM 1 FROM public.pending_registrations
    WHERE id=NEW.registration_id AND email_blind_index IS NOT NULL
    FOR SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pending registration successor source unavailable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_pending_registration_successor_guard ON public.pending_registration_successor_indexes;
CREATE TRIGGER trg_pending_registration_successor_guard
  BEFORE INSERT OR UPDATE ON public.pending_registration_successor_indexes
  FOR EACH ROW EXECUTE FUNCTION public.guard_pending_registration_successor();

-- Exact source or lookup-scope changes invalidate the derived sidecar
-- in the same transaction, even if a BEFORE trigger changed the row.
-- OTP/token rotation is independent of the contact-index generation and
-- not persisted or inspected here. The old reader still checks all auth.
CREATE OR REPLACE FUNCTION public.invalidate_pending_registration_successor()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.pending_registrations'::regclass
     OR TG_OP <> 'UPDATE' OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid pending registration successor invalidation context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.email IS DISTINCT FROM OLD.email
    OR NEW.phone IS DISTINCT FROM OLD.phone
    OR NEW.email_blind_index IS DISTINCT FROM OLD.email_blind_index
    OR NEW.phone_blind_index IS DISTINCT FROM OLD.phone_blind_index
    OR NEW.expires_at IS DISTINCT FROM OLD.expires_at
    OR NEW.updated_at IS DISTINCT FROM OLD.updated_at
    OR NEW.role IS DISTINCT FROM OLD.role
    OR NEW.default_mode IS DISTINCT FROM OLD.default_mode
    OR NEW.account_created IS DISTINCT FROM OLD.account_created
    OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    DELETE FROM public.pending_registration_successor_indexes
      WHERE registration_id=OLD.id OR registration_id=NEW.id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_pending_registration_successor_invalidate ON public.pending_registrations;
CREATE TRIGGER trg_pending_registration_successor_invalidate
  AFTER UPDATE ON public.pending_registrations FOR EACH ROW
  EXECUTE FUNCTION public.invalidate_pending_registration_successor();
REVOKE ALL ON FUNCTION public.invalidate_pending_registration_successor() FROM PUBLIC;

COMMENT ON TABLE public.pending_registration_successor_indexes IS
  'Source-disabled derivative of physical pending-registration rows; no writer, resume selector or expiry policy changed.';
