-- Clinic module: one OxSteed Credit reference, one payment
-- (goal_9dcda01bcd86; second review finding 10, 2026-12-29).
--
-- Credit payments are recorded against the transaction reference
-- the patient shows (D-C6), and nothing stopped the same reference
-- being recorded twice, on two invoices or twice on one, which
-- double-counts real money at reconciliation. The partial unique
-- index is the database backstop: one completed Credit payment per
-- reference per clinic. Voiding a payment flips its status, which
-- takes the row out of the index and frees the reference for a
-- corrected entry.

CREATE UNIQUE INDEX IF NOT EXISTS uq_clinic_payments_credit_reference
  ON public.clinic_payments (clinic_id, reference)
  WHERE tender = 'oxsteed_credit' AND status = 'completed'
    AND reference IS NOT NULL;
