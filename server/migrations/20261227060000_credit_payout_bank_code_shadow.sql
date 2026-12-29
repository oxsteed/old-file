-- Additive exact legacy routing mirror, no routing/detail/fingerprint
-- or payout/verification contract changes. Source gates remain OFF.
CREATE TABLE IF NOT EXISTS public.credit_payout_bank_code_private (
  destination_id BIGINT PRIMARY KEY REFERENCES public.credit_payout_destinations(id) ON DELETE CASCADE,
  bank_code_encrypted TEXT NOT NULL
);
REVOKE ALL ON TABLE public.credit_payout_bank_code_private FROM PUBLIC;
CREATE OR REPLACE FUNCTION public.invalidate_credit_payout_bank_code_private()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.credit_payout_destinations'::regclass OR TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'invalid payout bank code shadow context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.country_code::text COLLATE "C" IS DISTINCT FROM OLD.country_code::text COLLATE "C"
    OR NEW.currency_code::text COLLATE "C" IS DISTINCT FROM OLD.currency_code::text COLLATE "C"
    OR NEW.destination_type::text COLLATE "C" IS DISTINCT FROM OLD.destination_type::text COLLATE "C"
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
    OR NEW.bank_code::text COLLATE "C" IS DISTINCT FROM OLD.bank_code::text COLLATE "C" THEN
    DELETE FROM public.credit_payout_bank_code_private WHERE destination_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.invalidate_credit_payout_bank_code_private() FROM PUBLIC;
DROP TRIGGER IF EXISTS trg_credit_payout_bank_code_private_invalidate ON public.credit_payout_destinations;
DO $$
BEGIN
  IF (SELECT COUNT(*) FROM pg_attribute WHERE attrelid='public.credit_payout_destinations'::regclass AND NOT attisdropped AND (
    (attname='id' AND atttypid='bigint'::regtype) OR (attname='user_id' AND atttypid='uuid'::regtype)
    OR (attname='created_at' AND atttypid='timestamp with time zone'::regtype)
    OR (attname IN ('country_code','currency_code') AND atttypid IN ('character'::regtype,'character varying'::regtype,'text'::regtype))
    OR (attname IN ('destination_type','bank_code') AND atttypid IN ('character varying'::regtype,'text'::regtype))
  ))=7 THEN
    CREATE TRIGGER trg_credit_payout_bank_code_private_invalidate AFTER UPDATE ON public.credit_payout_destinations
    FOR EACH ROW EXECUTE FUNCTION public.invalidate_credit_payout_bank_code_private();
  END IF;
END $$;
