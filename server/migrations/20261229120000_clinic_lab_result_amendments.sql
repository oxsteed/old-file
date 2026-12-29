-- Clinic module: lab result corrections (Haiti clinic management
-- system, goal_9dcda01bcd86; second review finding 3, 2026-12-29).
--
-- A resulted lab value could never be corrected: cancel is refused
-- after resulting and no amend path existed, so a mistyped value or
-- flag stayed in the chart permanently and billed as-is. Corrections
-- are a core lab safety workflow, so every amendment first writes
-- the previous result here (value, flag, and the notes ciphertext
-- verbatim, still bound to the order it belongs to) with the reason
-- and the author, then replaces the order's result. The chart shows
-- the current value plus the correction history; nothing is ever
-- silently overwritten.

CREATE TABLE IF NOT EXISTS public.clinic_lab_result_amendments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES public.clinics(id),
  lab_order_id UUID NOT NULL REFERENCES public.clinic_lab_orders(id),
  previous_value TEXT,
  previous_flag TEXT,
  previous_notes_encrypted TEXT,
  reason TEXT NOT NULL,
  amended_by_user_id UUID NOT NULL REFERENCES public.users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_clinic_lab_amendments_order
  ON public.clinic_lab_result_amendments (lab_order_id, created_at ASC);
