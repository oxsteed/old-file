-- Additive payroll phase 2 checkpoint. No historical values are changed;
-- NULL ciphertext means not yet covered, including a legacy NULL wage.
ALTER TABLE public.restaurant_pay_run_lines
  ADD COLUMN IF NOT EXISTS hourly_wage_cents_encrypted TEXT;

-- New encryptions must be row-bound v2 envelopes. Authentication and
-- canonical payload validation belong to the application and owner census.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conrelid = 'public.restaurant_pay_run_lines'::regclass
                   AND conname = 'pay_run_line_hourly_wage_v2') THEN
    ALTER TABLE public.restaurant_pay_run_lines ADD CONSTRAINT pay_run_line_hourly_wage_v2
      CHECK (hourly_wage_cents_encrypted IS NULL OR hourly_wage_cents_encrypted LIKE 'v2.%');
  END IF;
END $$;
