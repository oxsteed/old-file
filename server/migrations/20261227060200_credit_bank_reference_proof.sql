-- Proof-only bank-reference sidecar; no payment/settlement/audit writer
-- or confirmation policy changes, no source rewrite.
CREATE TABLE IF NOT EXISTS public.credit_bank_reference_private (
  instruction_id BIGINT PRIMARY KEY REFERENCES public.credit_bank_payout_instructions(id) ON DELETE CASCADE,
  bank_reference_encrypted TEXT NOT NULL
);
REVOKE ALL ON TABLE public.credit_bank_reference_private FROM PUBLIC;
CREATE OR REPLACE FUNCTION public.invalidate_credit_bank_reference_private()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.credit_bank_payout_instructions'::regclass OR TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'invalid bank reference shadow context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.destination_id IS DISTINCT FROM OLD.destination_id OR NEW.cashout_id IS DISTINCT FROM OLD.cashout_id
    OR NEW.batch_id IS DISTINCT FROM OLD.batch_id OR NEW.amount_minor IS DISTINCT FROM OLD.amount_minor
    OR NEW.country_code::text COLLATE "C" IS DISTINCT FROM OLD.country_code::text COLLATE "C"
    OR NEW.currency_code::text COLLATE "C" IS DISTINCT FROM OLD.currency_code::text COLLATE "C"
    OR NEW.purpose::text COLLATE "C" IS DISTINCT FROM OLD.purpose::text COLLATE "C"
    OR NEW.status::text COLLATE "C" IS DISTINCT FROM OLD.status::text COLLATE "C"
    OR NEW.failure_code::text COLLATE "C" IS DISTINCT FROM OLD.failure_code::text COLLATE "C"
    OR NEW.first_confirmed_by IS DISTINCT FROM OLD.first_confirmed_by
    OR NEW.second_confirmed_by IS DISTINCT FROM OLD.second_confirmed_by
    OR NEW.first_confirmed_outcome::text COLLATE "C" IS DISTINCT FROM OLD.first_confirmed_outcome::text COLLATE "C"
    OR NEW.first_confirmed_at IS DISTINCT FROM OLD.first_confirmed_at OR NEW.second_confirmed_at IS DISTINCT FROM OLD.second_confirmed_at
    OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.updated_at IS DISTINCT FROM OLD.updated_at
    OR NEW.bank_reference::text COLLATE "C" IS DISTINCT FROM OLD.bank_reference::text COLLATE "C" THEN
    DELETE FROM public.credit_bank_reference_private WHERE instruction_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.invalidate_credit_bank_reference_private() FROM PUBLIC;
DROP TRIGGER IF EXISTS trg_credit_bank_reference_private_invalidate ON public.credit_bank_payout_instructions;
DO $$
BEGIN
  IF (SELECT COUNT(*) FROM pg_attribute WHERE attrelid='public.credit_bank_payout_instructions'::regclass AND NOT attisdropped AND (
    (attname IN ('id','destination_id','cashout_id','batch_id','amount_minor') AND atttypid='bigint'::regtype)
    OR (attname IN ('user_id','first_confirmed_by','second_confirmed_by') AND atttypid='uuid'::regtype)
    OR (attname IN ('first_confirmed_at','second_confirmed_at','created_at','updated_at') AND atttypid='timestamp with time zone'::regtype)
    OR (attname IN ('country_code','currency_code') AND atttypid IN ('character'::regtype,'character varying'::regtype,'text'::regtype))
    OR (attname IN ('purpose','status','failure_code','first_confirmed_outcome','bank_reference') AND atttypid IN ('character varying'::regtype,'text'::regtype))
  ))=19 THEN
    CREATE TRIGGER trg_credit_bank_reference_private_invalidate AFTER UPDATE ON public.credit_bank_payout_instructions
    FOR EACH ROW EXECUTE FUNCTION public.invalidate_credit_bank_reference_private();
  END IF;
END $$;
