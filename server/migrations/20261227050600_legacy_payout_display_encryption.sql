-- Additive exact nullable display mirrors only. No routing or primary policy changes.
CREATE TABLE IF NOT EXISTS public.payout_method_display_private (
  method_id UUID PRIMARY KEY REFERENCES public.payout_methods(id) ON DELETE CASCADE,
  bank_name_encrypted TEXT NOT NULL,
  routing_number_last_four_encrypted TEXT NOT NULL
);
CREATE OR REPLACE FUNCTION public.invalidate_payout_method_display_private()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.helper_id IS DISTINCT FROM OLD.helper_id
     OR convert_to(NEW.bank_name,'UTF8') IS DISTINCT FROM convert_to(OLD.bank_name,'UTF8')
     OR convert_to(NEW.routing_number_last_four,'UTF8') IS DISTINCT FROM convert_to(OLD.routing_number_last_four,'UTF8') THEN
    DELETE FROM public.payout_method_display_private WHERE method_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_payout_method_display_private_invalidate ON public.payout_methods;
CREATE TRIGGER trg_payout_method_display_private_invalidate
AFTER UPDATE OF helper_id,bank_name,routing_number_last_four ON public.payout_methods
FOR EACH ROW EXECUTE FUNCTION public.invalidate_payout_method_display_private();
