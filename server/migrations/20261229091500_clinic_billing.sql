-- Clinic module Phase 4 (Haiti clinic management system, goal_9dcda01bcd86):
-- dual-currency billing with cash and OxSteed Credit tenders.
--
-- Money shape, following the platform rule that money code fails
-- closed:
-- - Every invoice is single-currency (HTG or USD). Lines snapshot
--   their unit price onto the line at creation, so a later catalog
--   price change never rewrites an issued bill (review finding 22).
-- - A payment records the tender, the tender amount and currency,
--   the exchange rate actually used, and the amount it covers in
--   invoice currency. Reconciliation never re-derives history.
-- - OxSteed Credit is USD-denominated on the platform. Paying an HTG
--   invoice with Credit converts at the clinic's configured rate,
--   snapshotted onto the payment; without a configured rate the
--   payment is refused rather than guessed.
-- - Waivers and sliding-scale discounts are explicit invoice fields
--   with a required reason, never silent line edits.
--
-- No patient free text is stored here: line descriptions and waiver
-- or void reasons are operational text about services and money,
-- classified per column in security/dataClassification.js.

ALTER TABLE public.clinics
  ADD COLUMN IF NOT EXISTS next_invoice_seq INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS credit_usd_htg_rate NUMERIC(12, 4);

ALTER TABLE public.clinic_medications
  ADD COLUMN IF NOT EXISTS sale_price NUMERIC(12, 2)
    CHECK (sale_price IS NULL OR sale_price >= 0),
  ADD COLUMN IF NOT EXISTS sale_currency CHAR(3)
    CHECK (sale_currency IS NULL OR sale_currency IN ('HTG', 'USD'));

CREATE TABLE IF NOT EXISTS public.clinic_invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id),
  patient_id UUID NOT NULL REFERENCES public.clinic_patients(id),
  visit_id UUID REFERENCES public.clinic_visits(id),
  invoice_number TEXT NOT NULL,
  currency CHAR(3) NOT NULL CHECK (currency IN ('HTG', 'USD')),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'issued', 'partially_paid', 'paid', 'voided')),
  subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
  discount_percent NUMERIC(5, 2) NOT NULL DEFAULT 0
    CHECK (discount_percent >= 0 AND discount_percent <= 100),
  discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
  discount_reason TEXT,
  total NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (total >= 0),
  amount_paid NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (amount_paid >= 0),
  void_reason TEXT,
  created_by_user_id UUID REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deleted_at TIMESTAMPTZ,
  UNIQUE (clinic_id, invoice_number)
);
CREATE INDEX IF NOT EXISTS idx_clinic_invoices_patient
  ON public.clinic_invoices (clinic_id, patient_id, created_at DESC)
  WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_clinic_invoices_status
  ON public.clinic_invoices (clinic_id, status, created_at DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS public.clinic_invoice_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id),
  invoice_id UUID NOT NULL REFERENCES public.clinic_invoices(id) ON DELETE CASCADE,
  line_type TEXT NOT NULL
    CHECK (line_type IN ('consultation', 'medication', 'lab', 'other')),
  description TEXT NOT NULL,
  quantity NUMERIC(10, 2) NOT NULL DEFAULT 1 CHECK (quantity > 0),
  unit_amount NUMERIC(12, 2) NOT NULL CHECK (unit_amount >= 0),
  line_total NUMERIC(12, 2) NOT NULL CHECK (line_total >= 0),
  dispense_id UUID REFERENCES public.clinic_dispenses(id),
  medication_id UUID REFERENCES public.clinic_medications(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_clinic_invoice_lines_invoice
  ON public.clinic_invoice_lines (invoice_id, created_at);
-- One medication line per dispense: a dispense is billed once, ever.
CREATE UNIQUE INDEX IF NOT EXISTS uq_clinic_invoice_lines_dispense
  ON public.clinic_invoice_lines (dispense_id)
  WHERE dispense_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.clinic_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id),
  invoice_id UUID NOT NULL REFERENCES public.clinic_invoices(id),
  tender TEXT NOT NULL
    CHECK (tender IN ('cash_htg', 'cash_usd', 'oxsteed_credit')),
  tender_amount NUMERIC(12, 2) NOT NULL CHECK (tender_amount > 0),
  tender_currency CHAR(3) NOT NULL CHECK (tender_currency IN ('HTG', 'USD')),
  rate_used NUMERIC(12, 4) NOT NULL DEFAULT 1 CHECK (rate_used > 0),
  invoice_amount NUMERIC(12, 2) NOT NULL CHECK (invoice_amount > 0),
  reference TEXT,
  status TEXT NOT NULL DEFAULT 'completed'
    CHECK (status IN ('completed', 'voided')),
  void_reason TEXT,
  received_by_user_id UUID REFERENCES public.users(id),
  voided_by_user_id UUID REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_clinic_payments_invoice
  ON public.clinic_payments (invoice_id, created_at);
CREATE INDEX IF NOT EXISTS idx_clinic_payments_day
  ON public.clinic_payments (clinic_id, created_at DESC)
  WHERE status = 'completed';
