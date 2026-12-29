-- Clinic module: lab result corrections (Haiti clinic management
-- system, goal_9dcda01bcd86; second review finding 3, 2026-12-29).
--
-- A resulted lab value could never be corrected: cancel is refused
-- after resulting and no amend path existed, so a mistyped value or
-- flag stayed in the chart permanently and billed as-is. Corrections
-- are a core lab safety workflow, so every amendment first writes
-- the previous result here (value, flag, and notes all decrypted
-- from their original context and re-encrypted to the amendment
-- UUID/table/column and authenticated parent/revision), with encrypted reason and the author, before
-- replacing the order result in the same transaction. Each revision
-- is ordered under the patient/order locks. No plaintext result or
-- reason columns, and no copied order ciphertext.

CREATE TABLE IF NOT EXISTS public.clinic_lab_result_amendments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id),
  lab_order_id UUID NOT NULL REFERENCES public.clinic_lab_orders(id),
  revision INTEGER NOT NULL CHECK (revision > 0),
  previous_value_encrypted TEXT NOT NULL CHECK (
    previous_value_encrypted ~ '^v2\.[a-z][a-z0-9-]{1,63}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$'),
  previous_flag_encrypted TEXT NOT NULL CHECK (
    previous_flag_encrypted ~ '^v2\.[a-z][a-z0-9-]{1,63}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$'),
  previous_notes_encrypted TEXT CHECK (previous_notes_encrypted IS NULL OR
    previous_notes_encrypted ~ '^v2\.[a-z][a-z0-9-]{1,63}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$'),
  reason_encrypted TEXT NOT NULL CHECK (
    reason_encrypted ~ '^v2\.[a-z][a-z0-9-]{1,63}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$'),
  amended_by_user_id UUID NOT NULL REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (lab_order_id, revision)
);
CREATE INDEX IF NOT EXISTS idx_clinic_lab_amendments_order
  ON public.clinic_lab_result_amendments (clinic_id, lab_order_id, revision ASC);
