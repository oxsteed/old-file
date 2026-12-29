-- Clinic lab authority: exact row scope, not independent UUID FKs alone.
-- The preceding clinic_reminder_scope migration creates unique parent
-- indexes (clinic_id,id) and (clinic_id,patient_id,id). Deferred visit
-- consistency permits the single patient-merge transaction to move
-- both its visit and lab order, but still proves consistency at COMMIT.

CREATE UNIQUE INDEX IF NOT EXISTS clinic_scope_lab_tests_key
  ON public.clinic_lab_tests(clinic_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS clinic_scope_lab_orders_key
  ON public.clinic_lab_orders(clinic_id,id);

ALTER TABLE public.clinic_lab_orders
  ADD CONSTRAINT clinic_lab_orders_patient_scope_fk
    FOREIGN KEY (clinic_id,patient_id) REFERENCES public.clinic_patients(clinic_id,id),
  ADD CONSTRAINT clinic_lab_orders_visit_scope_fk
    FOREIGN KEY (clinic_id,patient_id,visit_id) REFERENCES public.clinic_visits(clinic_id,patient_id,id)
    DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT clinic_lab_orders_test_scope_fk
    FOREIGN KEY (clinic_id,lab_test_id) REFERENCES public.clinic_lab_tests(clinic_id,id);

ALTER TABLE public.clinic_lab_result_amendments
  ADD CONSTRAINT clinic_lab_amendments_order_scope_fk
    FOREIGN KEY (clinic_id,lab_order_id) REFERENCES public.clinic_lab_orders(clinic_id,id);
