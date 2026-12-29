-- Clinic module Phase 5 (Haiti clinic management system, goal_9dcda01bcd86):
-- lab test catalog, orders on the visit, samples, and results.
--
-- Workflow: a clinician orders a test on an open visit; the lab
-- collects a sample, which is when it gets its printed sample code
-- (LAB-00001, per-clinic sequence); the result lands with a value and
-- a closed flag at the API boundary. Every patient result value,
-- including numeric/coded values and positive/negative flags, and
-- free-text interpretation notes is envelope-encrypted (identity
-- purpose, exact order ID/table/column binding). No plaintext result
-- columns are created in this unshipped clinic migration.
--
-- Billing joins here: a resulted order bills onto the visit invoice
-- as a 'lab' line priced from the test catalog and snapshotted, with
-- a uniqueness guard so an order is billed once, ever (same
-- discipline as dispenses in Phase 4).

ALTER TABLE public.clinics
  ADD COLUMN IF NOT EXISTS next_lab_seq INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS public.clinic_lab_tests (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id),
  name TEXT NOT NULL,
  code TEXT,
  unit_label TEXT,
  reference_range TEXT,
  price NUMERIC(12, 2) CHECK (price IS NULL OR price >= 0),
  price_currency CHAR(3) CHECK (price_currency IS NULL OR price_currency IN ('HTG', 'USD')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by_user_id UUID REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_clinic_lab_tests_clinic
  ON public.clinic_lab_tests (clinic_id, name)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.clinic_lab_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id),
  visit_id UUID NOT NULL REFERENCES public.clinic_visits(id),
  patient_id UUID NOT NULL REFERENCES public.clinic_patients(id),
  lab_test_id UUID NOT NULL REFERENCES public.clinic_lab_tests(id),
  status TEXT NOT NULL DEFAULT 'ordered'
    CHECK (status IN ('ordered', 'sample_collected', 'resulted', 'cancelled')),
  sample_code TEXT,
  result_value_encrypted TEXT CHECK (result_value_encrypted IS NULL OR
    result_value_encrypted ~ '^v2\.[a-z][a-z0-9-]{1,63}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$'),
  result_flag_encrypted TEXT CHECK (result_flag_encrypted IS NULL OR
    result_flag_encrypted ~ '^v2\.[a-z][a-z0-9-]{1,63}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$'),
  result_notes_encrypted TEXT CHECK (result_notes_encrypted IS NULL OR
    result_notes_encrypted ~ '^v2\.[a-z][a-z0-9-]{1,63}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$'),
  ordered_by_user_id UUID REFERENCES public.users(id),
  collected_by_user_id UUID REFERENCES public.users(id),
  resulted_by_user_id UUID REFERENCES public.users(id),
  collected_at TIMESTAMPTZ,
  resulted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  CHECK ((status = 'resulted' AND result_value_encrypted IS NOT NULL
       AND result_flag_encrypted IS NOT NULL)
    OR (status <> 'resulted' AND result_value_encrypted IS NULL
       AND result_flag_encrypted IS NULL AND result_notes_encrypted IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_clinic_lab_orders_visit
  ON public.clinic_lab_orders (clinic_id, visit_id)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_clinic_lab_orders_worklist
  ON public.clinic_lab_orders (clinic_id, status, created_at)
  WHERE deleted_at IS NULL AND status IN ('ordered', 'sample_collected');

ALTER TABLE public.clinic_invoice_lines
  ADD COLUMN IF NOT EXISTS lab_order_id UUID REFERENCES public.clinic_lab_orders(id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_clinic_invoice_lines_lab_order
  ON public.clinic_invoice_lines (lab_order_id)
  WHERE lab_order_id IS NOT NULL;
