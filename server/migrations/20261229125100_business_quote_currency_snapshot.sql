-- Additive, no legacy backfill: a business's current currency is not proof
-- of the currency originally offered on a historical quote.
ALTER TABLE public.business_quotes ADD COLUMN IF NOT EXISTS currency_code VARCHAR(3);

-- These amounts are defined as cents/100 throughout the quote/invoice flow.
-- Only the platform registry's two-minor-unit currencies may be captured.
CREATE OR REPLACE FUNCTION public.business_quote_currency_snapshot(p_business_id BIGINT, p_parent_id BIGINT DEFAULT NULL,p_expected VARCHAR DEFAULT NULL)
RETURNS VARCHAR LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
DECLARE v_currency VARCHAR;
BEGIN
  IF p_parent_id IS NULL THEN
    SELECT b.currency_code INTO v_currency FROM public.businesses b
      WHERE b.id = p_business_id FOR SHARE;
  ELSE
    SELECT q.currency_code INTO v_currency FROM public.business_quotes q
      WHERE q.id = p_parent_id AND q.business_id = p_business_id FOR SHARE;
  END IF;
  IF v_currency IS NULL OR v_currency NOT IN (
    'AED','AUD','BRL','CAD','CHF','CNY','CZK','DOP','EGP','EUR','GBP','HKD','HTG','HUF','ILS','INR',
    'MAD','MXN','NGN','NOK','NZD','PHP','PLN','RON','SAR','SEK','SGD','THB','TRY','USD','ZAR'
  ) THEN
    RAISE EXCEPTION 'business quote currency unavailable' USING ERRCODE='23514';
  END IF;
  IF p_expected IS NOT NULL AND p_expected IS DISTINCT FROM v_currency THEN
    RAISE EXCEPTION 'business quote currency changed' USING ERRCODE='23514';
  END IF;
  RETURN v_currency;
END;
$$;

CREATE OR REPLACE FUNCTION public.guard_business_quote_currency_snapshot()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, public AS $$
BEGIN
  -- Old deployment instances may still insert NULL during schema-first
  -- release: these records remain unresolved and cannot settle. No default.
  IF TG_OP = 'INSERT' THEN
    IF NEW.currency_code IS NOT NULL AND NEW.currency_code IS DISTINCT FROM
       public.business_quote_currency_snapshot(NEW.business_id,NEW.parent_quote_id) THEN
      RAISE EXCEPTION 'business quote currency differs from authoritative source' USING ERRCODE='23514';
    END IF;
  ELSIF NEW.currency_code IS DISTINCT FROM OLD.currency_code
    OR NEW.business_id IS DISTINCT FROM OLD.business_id
    OR NEW.parent_quote_id IS DISTINCT FROM OLD.parent_quote_id THEN
    RAISE EXCEPTION 'business quote currency lineage is immutable' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS business_quote_currency_snapshot_guard ON public.business_quotes;
CREATE TRIGGER business_quote_currency_snapshot_guard BEFORE INSERT OR UPDATE
ON public.business_quotes FOR EACH ROW EXECUTE FUNCTION public.guard_business_quote_currency_snapshot();
