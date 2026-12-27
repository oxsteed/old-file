-- Proof-only exact statement evidence. No source rewrite or settlement rule change.
CREATE TABLE IF NOT EXISTS public.payout_reconciliation_private (
  reconciliation_id UUID PRIMARY KEY REFERENCES public.payout_reconciliation(id) ON DELETE CASCADE,
  bank_reference_encrypted TEXT NOT NULL,
  bank_amount_cents_encrypted TEXT NOT NULL
);
REVOKE ALL ON TABLE public.payout_reconciliation_private FROM PUBLIC;
CREATE OR REPLACE FUNCTION public.invalidate_payout_reconciliation_private()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.payout_reconciliation'::regclass OR TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'invalid payout reconciliation shadow context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id OR NEW.helper_id IS DISTINCT FROM OLD.helper_id
    OR NEW.payout_id IS DISTINCT FROM OLD.payout_id OR NEW.bank_date IS DISTINCT FROM OLD.bank_date
    OR NEW.reconciled IS DISTINCT FROM OLD.reconciled OR NEW.reconciled_at IS DISTINCT FROM OLD.reconciled_at
    OR NEW.created_at IS DISTINCT FROM OLD.created_at OR NEW.bank_amount_cents IS DISTINCT FROM OLD.bank_amount_cents
    OR NEW.bank_reference::text COLLATE "C" IS DISTINCT FROM OLD.bank_reference::text COLLATE "C" THEN
    DELETE FROM public.payout_reconciliation_private WHERE reconciliation_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.invalidate_payout_reconciliation_private() FROM PUBLIC;
DROP TRIGGER IF EXISTS trg_payout_reconciliation_private_invalidate ON public.payout_reconciliation;
DO $$
BEGIN
  IF (SELECT COUNT(*) FROM pg_attribute WHERE attrelid='public.payout_reconciliation'::regclass
    AND NOT attisdropped AND (
      (attname IN ('id','helper_id') AND atttypid='uuid'::regtype)
      OR (attname IN ('payout_id','bank_amount_cents') AND atttypid='bigint'::regtype)
      OR (attname IN ('created_at','reconciled_at') AND atttypid='timestamp with time zone'::regtype)
      OR (attname='bank_reference' AND atttypid IN ('text'::regtype,'character varying'::regtype))
      OR (attname='bank_date' AND atttypid='date'::regtype)
      OR (attname='reconciled' AND atttypid='boolean'::regtype)
    ))=9 THEN
    CREATE TRIGGER trg_payout_reconciliation_private_invalidate AFTER UPDATE ON public.payout_reconciliation
    FOR EACH ROW EXECUTE FUNCTION public.invalidate_payout_reconciliation_private();
  END IF;
END $$;
