-- Phase 2 address: staged additive only; no row copy, no source activation.
ALTER TABLE public.business_clients
  ADD COLUMN IF NOT EXISTS address_line_encrypted TEXT;
-- A NULL column is unclassified. A typed JSON null is inside a v2 envelope.
-- Enforce composite row binding immutability and invalidate only stale
-- derived ciphertext if a legacy writer changes the source value alone.
CREATE OR REPLACE FUNCTION public.guard_business_client_address_binding()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.business_id IS DISTINCT FROM OLD.business_id THEN
    RAISE EXCEPTION 'Business client address binding is immutable';
  END IF;
  IF NEW.address_line IS DISTINCT FROM OLD.address_line
     AND NEW.address_line_encrypted IS NOT DISTINCT FROM OLD.address_line_encrypted THEN
    NEW.address_line_encrypted := NULL;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_business_client_address_binding ON public.business_clients;
CREATE TRIGGER trg_business_client_address_binding
  BEFORE UPDATE OF id,business_id,address_line,address_line_encrypted ON public.business_clients
  FOR EACH ROW EXECUTE FUNCTION public.guard_business_client_address_binding();

-- Existing CRM relationship recency treats updated_at as business activity.
-- Only a real storage-only ciphertext change preserves the timestamp; every
-- ordinary edit, soft delete or no-op retains migration 215's NOW() rule.
CREATE OR REPLACE FUNCTION public.set_business_clients_updated_at()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.address_line_encrypted IS DISTINCT FROM OLD.address_line_encrypted
     AND (to_jsonb(NEW) - 'address_line_encrypted' - 'updated_at')
         IS NOT DISTINCT FROM (to_jsonb(OLD) - 'address_line_encrypted' - 'updated_at') THEN
    NEW.updated_at := OLD.updated_at;
  ELSE
    NEW.updated_at := NOW();
  END IF;
  RETURN NEW;
END $$;
