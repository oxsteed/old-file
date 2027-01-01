-- Historical nominal cents cannot prove their original currency. Keep old
-- rows unresolved, and bind new rows without relabeling on business changes.
ALTER TABLE public.business_payout_deposits ADD COLUMN IF NOT EXISTS currency_code VARCHAR(3);
ALTER TABLE public.business_appointments ADD COLUMN IF NOT EXISTS currency_code VARCHAR(3);
CREATE OR REPLACE FUNCTION public.guard_business_operating_currency_snapshot()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=pg_catalog,public AS $$
DECLARE v_currency VARCHAR;
BEGIN
 IF TG_OP='INSERT' THEN
  IF TG_TABLE_NAME='business_appointments' THEN
   SELECT currency_code INTO v_currency FROM public.businesses WHERE id=NEW.business_id FOR SHARE;
   IF v_currency IN ('AED','AUD','BRL','CAD','CHF','CNY','CZK','DOP','EGP','EUR','GBP','HKD','HTG','HUF','ILS','INR','MAD','MXN','NGN','NOK','NZD','PHP','PLN','RON','SAR','SEK','SGD','THB','TRY','USD','ZAR') THEN
    IF NEW.currency_code IS NOT NULL AND NEW.currency_code<>v_currency THEN RAISE EXCEPTION 'operating currency mismatch' USING ERRCODE='23514'; END IF;
    NEW.currency_code:=v_currency;
   ELSE NEW.currency_code:=NULL;
   END IF;
  END IF;
  IF NEW.currency_code IS NOT NULL AND NEW.currency_code NOT IN ('AED','AUD','BRL','CAD','CHF','CNY','CZK','DOP','EGP','EUR','GBP','HKD','HTG','HUF','ILS','INR','MAD','MXN','NGN','NOK','NZD','PHP','PLN','RON','SAR','SEK','SGD','THB','TRY','USD','ZAR') THEN
   RAISE EXCEPTION 'operating currency unavailable' USING ERRCODE='23514';
  END IF;
 ELSIF NEW.currency_code IS DISTINCT FROM OLD.currency_code OR (TG_TABLE_NAME<>'business_appointments' AND NEW.business_id IS DISTINCT FROM OLD.business_id) THEN
  RAISE EXCEPTION 'operating currency lineage is immutable' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER business_payout_currency_snapshot_guard BEFORE INSERT OR UPDATE ON public.business_payout_deposits FOR EACH ROW EXECUTE FUNCTION public.guard_business_operating_currency_snapshot();
CREATE TRIGGER business_appointment_currency_snapshot_guard BEFORE INSERT OR UPDATE ON public.business_appointments FOR EACH ROW EXECUTE FUNCTION public.guard_business_operating_currency_snapshot();
