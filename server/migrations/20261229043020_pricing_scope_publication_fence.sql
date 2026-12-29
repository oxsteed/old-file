-- Country planning is not a live price book until charge-path parity exists.
-- This database guard protects the old approval API during a rolling release
-- and remains installed if the application is rolled back. Do not remove it
-- merely because a successor application has its own approval check.
BEGIN;

CREATE OR REPLACE FUNCTION public.guard_pricing_scope_publication()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO pg_catalog, public, pg_temp
AS $$
BEGIN
  -- A published scoped rule is historical charge/quote evidence. Removing
  -- it from quotable history (including by relabeling its status) is not
  -- retirement: preserve the row and narrow its existing window instead.
  IF TG_OP = 'DELETE' THEN
    IF (OLD.country IS NOT NULL OR OLD.currency IS NOT NULL)
       AND OLD.status IN ('active', 'superseded') THEN
      RAISE EXCEPTION 'Published country pricing history cannot be deleted while publication is fenced'
        USING ERRCODE = '23514', CONSTRAINT = 'pricing_scope_charge_parity_pending';
    END IF;
    RETURN OLD;
  END IF;
  -- No two-step relabel of an existing scoped draft into a global draft.
  IF TG_OP = 'UPDATE' THEN
    IF (OLD.country IS NOT NULL OR OLD.currency IS NOT NULL)
       AND OLD.status IN ('active', 'superseded')
       AND NEW.status NOT IN ('active', 'superseded') THEN
      RAISE EXCEPTION 'Published country pricing history cannot become a draft or rejected record'
        USING ERRCODE = '23514', CONSTRAINT = 'pricing_scope_charge_parity_pending';
    END IF;
    IF (OLD.country IS NOT NULL OR OLD.currency IS NOT NULL)
       AND ROW(NEW.country, NEW.currency) IS DISTINCT FROM ROW(OLD.country, OLD.currency) THEN
      RAISE EXCEPTION 'Country pricing scope cannot be relabeled while publication is fenced'
        USING ERRCODE = '23514', CONSTRAINT = 'pricing_scope_charge_parity_pending';
    END IF;
  END IF;
  -- Global-only rules retain all existing behavior. Draft/rejected records
  -- remain non-quotable; superseded records ARE quotable in their windows.
  IF NEW.status NOT IN ('active', 'superseded') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.country IS NULL AND NEW.currency IS NULL THEN
      RETURN NEW;
    END IF;
  ELSE
    IF NEW.country IS NULL AND NEW.currency IS NULL
       AND OLD.country IS NULL AND OLD.currency IS NULL THEN
      RETURN NEW;
    END IF;
    -- Grandfather actual pre-existing scoped prices/history without rewriting
    -- them. Only allow their original terms and scope to remain, or a window
    -- to narrow/retire. No activation from a draft, reactivation of history,
    -- changed terms, extended date or scope removal to evade the guard.
    IF OLD.status IN ('active', 'superseded')
       AND (NEW.status = OLD.status OR (OLD.status = 'active' AND NEW.status = 'superseded'))
       AND ROW(NEW.id, NEW.channel, NEW.persona, NEW.tax_category, NEW.stripe_tax_code,
               NEW.fee_type, NEW.rate_bps, NEW.max_rate_bps, NEW.flat_minor_usd,
               NEW.min_minor_usd, NEW.max_minor_usd, NEW.payer, NEW.country,
               NEW.currency, NEW.invite_only, NEW.version, NEW.effective_from)
           IS NOT DISTINCT FROM
           ROW(OLD.id, OLD.channel, OLD.persona, OLD.tax_category, OLD.stripe_tax_code,
               OLD.fee_type, OLD.rate_bps, OLD.max_rate_bps, OLD.flat_minor_usd,
               OLD.min_minor_usd, OLD.max_minor_usd, OLD.payer, OLD.country,
               OLD.currency, OLD.invite_only, OLD.version, OLD.effective_from)
       AND (OLD.effective_to IS NULL
            OR (NEW.effective_to IS NOT NULL AND NEW.effective_to <= OLD.effective_to)) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'Country pricing is planning-only until charge-path parity is verified'
    USING ERRCODE = '23514', CONSTRAINT = 'pricing_scope_charge_parity_pending';
END;
$$;

REVOKE ALL ON FUNCTION public.guard_pricing_scope_publication() FROM PUBLIC;
-- Same-transaction replacement is replay-safe and keeps concurrent writers
-- behind the table lock until the new guard is committed.
DROP TRIGGER IF EXISTS pricing_scope_publication_fence ON public.pricing_rules;
CREATE TRIGGER pricing_scope_publication_fence
  BEFORE INSERT OR UPDATE OR DELETE ON public.pricing_rules
  FOR EACH ROW EXECUTE FUNCTION public.guard_pricing_scope_publication();

COMMIT;
