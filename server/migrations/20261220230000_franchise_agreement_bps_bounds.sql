-- G12S-A2 (D-2394): agreement basis-point rates are bounded at 100% of
-- gross, each leg and combined. NOT VALID so any legacy row above the
-- bound cannot block the deploy; the constraint still refuses every
-- new or updated row that crosses it, and the API refuses first with a
-- readable error. No new columns, so no classification registry change.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'franchise_agreements_bps_bounds'
      AND conrelid = 'franchise_agreements'::regclass
  ) THEN
    ALTER TABLE franchise_agreements
      ADD CONSTRAINT franchise_agreements_bps_bounds
      CHECK (
        (royalty_bps IS NULL OR (royalty_bps >= 0 AND royalty_bps <= 10000))
        AND (marketing_fee_bps IS NULL OR (marketing_fee_bps >= 0 AND marketing_fee_bps <= 10000))
        AND (royalty_bps IS NULL OR marketing_fee_bps IS NULL
             OR royalty_bps + marketing_fee_bps <= 10000)
      ) NOT VALID;
  END IF;
END $$;
