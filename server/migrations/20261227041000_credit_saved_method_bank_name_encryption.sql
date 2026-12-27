-- Additive private display metadata, not payment routing. No auto sweep,
-- source activation, plaintext removal or provider calls.
CREATE TABLE IF NOT EXISTS public.credit_saved_method_bank_private (
  method_id BIGINT PRIMARY KEY REFERENCES public.credit_saved_payment_methods(id) ON DELETE CASCADE,
  bank_name_encrypted TEXT NOT NULL
);
CREATE OR REPLACE FUNCTION public.invalidate_credit_saved_method_bank_private()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id THEN
    RAISE EXCEPTION 'Saved payment method bank display binding is immutable';
  END IF;
  IF NEW.bank_name IS DISTINCT FROM OLD.bank_name THEN
    DELETE FROM public.credit_saved_method_bank_private WHERE method_id=OLD.id;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS credit_saved_method_bank_private_invalidate ON public.credit_saved_payment_methods;
CREATE TRIGGER credit_saved_method_bank_private_invalidate
AFTER UPDATE OF id,user_id,bank_name ON public.credit_saved_payment_methods
FOR EACH ROW EXECUTE FUNCTION public.invalidate_credit_saved_method_bank_private();
