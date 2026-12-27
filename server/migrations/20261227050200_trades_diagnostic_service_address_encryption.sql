-- Additive derived address only; no sweep, activation, or source removal.
CREATE TABLE IF NOT EXISTS public.trades_diagnostic_address_private (
  diagnostic_request_id UUID PRIMARY KEY REFERENCES public.trades_diagnostic_requests(id) ON DELETE CASCADE,
  service_address_encrypted TEXT NOT NULL
);
-- A manual canonical address/business correction invalidates only the derived
-- row. Requester deletion is SET NULL by the original schema and must not
-- invalidate this business-owned service record.
CREATE OR REPLACE FUNCTION public.invalidate_trades_diagnostic_address_shadow()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.service_address IS DISTINCT FROM NEW.service_address OR OLD.business_id IS DISTINCT FROM NEW.business_id THEN
    DELETE FROM public.trades_diagnostic_address_private WHERE diagnostic_request_id=OLD.id;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trades_diagnostic_address_shadow_invalidate ON public.trades_diagnostic_requests;
CREATE TRIGGER trades_diagnostic_address_shadow_invalidate
AFTER UPDATE ON public.trades_diagnostic_requests
FOR EACH ROW EXECUTE FUNCTION public.invalidate_trades_diagnostic_address_shadow();
