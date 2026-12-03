-- Emile decision #8: business invoice mark-paid requires payment proof
-- and a second, distinct finance approver (maker-checker).

ALTER TABLE business_invoices
  ADD COLUMN IF NOT EXISTS payment_proof_reference VARCHAR(200),
  ADD COLUMN IF NOT EXISTS payment_proof_attachment TEXT,
  ADD COLUMN IF NOT EXISTS payment_proof_submitted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS payment_proof_submitted_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS mark_paid_confirmed_by UUID REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS mark_paid_confirmed_at TIMESTAMPTZ;