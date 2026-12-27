-- Private typed display mirror only. No bank code, holder/account or routing changes.
CREATE TABLE IF NOT EXISTS public.credit_payout_bank_name_private (
  destination_id BIGINT PRIMARY KEY REFERENCES public.credit_payout_destinations(id) ON DELETE CASCADE,
  bank_name_encrypted TEXT NOT NULL
);
CREATE OR REPLACE FUNCTION public.invalidate_credit_payout_bank_name_private()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.user_id IS DISTINCT FROM OLD.user_id
     OR convert_to(NEW.bank_name,'UTF8') IS DISTINCT FROM convert_to(OLD.bank_name,'UTF8') THEN
    DELETE FROM public.credit_payout_bank_name_private WHERE destination_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_credit_payout_bank_name_private_invalidate ON public.credit_payout_destinations;
CREATE TRIGGER trg_credit_payout_bank_name_private_invalidate
AFTER UPDATE OF user_id,bank_name ON public.credit_payout_destinations
FOR EACH ROW EXECUTE FUNCTION public.invalidate_credit_payout_bank_name_private();
