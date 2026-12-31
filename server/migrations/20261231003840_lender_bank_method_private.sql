-- Additive source-off payout evidence, no existing-row copy or provider change.
-- Separate from lender_profiles because its existing RETURNING * consumers
-- must not receive storage envelopes. The original field remains debt.
CREATE TABLE public.lender_bank_method_private (
  user_id UUID PRIMARY KEY REFERENCES public.lender_profiles(user_id) ON DELETE CASCADE,
  payment_method_encrypted TEXT NOT NULL CHECK (
    octet_length(payment_method_encrypted) BETWEEN 80 AND 8192
    AND payment_method_encrypted LIKE 'v2.%'
  )
);
REVOKE ALL ON TABLE public.lender_bank_method_private FROM PUBLIC;

-- Preserve old-writer compatibility even with restricted parent-only logins:
-- the tightly scoped trigger can invalidate derived ciphertext, not read or
-- alter any other row/field. The staged writer later recreates it atomically.
CREATE FUNCTION public.invalidate_lender_bank_method_private()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NEW.user_id IS DISTINCT FROM OLD.user_id
     OR convert_to(NEW.stripe_customer_id,'UTF8') IS DISTINCT FROM convert_to(OLD.stripe_customer_id,'UTF8')
     OR convert_to(NEW.stripe_fc_account_id,'UTF8') IS DISTINCT FROM convert_to(OLD.stripe_fc_account_id,'UTF8')
     OR convert_to(NEW.stripe_bank_payment_method_id,'UTF8') IS DISTINCT FROM convert_to(OLD.stripe_bank_payment_method_id,'UTF8') THEN
    DELETE FROM public.lender_bank_method_private WHERE user_id = OLD.user_id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.invalidate_lender_bank_method_private() FROM PUBLIC;
CREATE TRIGGER trg_lender_bank_method_private_invalidate
BEFORE UPDATE OF user_id,stripe_customer_id,stripe_fc_account_id,stripe_bank_payment_method_id
ON public.lender_profiles FOR EACH ROW EXECUTE FUNCTION public.invalidate_lender_bank_method_private();
