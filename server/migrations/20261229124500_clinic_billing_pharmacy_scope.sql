-- Clinic billing/pharmacy tenant and patient custody fences.
-- Depends on 20261229124001 (clinic_scope_patients_key,
-- clinic_scope_visits_key) and 20261229124002 (clinic_scope_lab_orders_key).
-- Validate existing data; no backfill, relabeling,
-- or silent correction. Deferred checks permit atomic patient merges to
-- rewrite related children in the same transaction, never commit mismatch.
CREATE UNIQUE INDEX IF NOT EXISTS clinic_scope_medications_key
 ON public.clinic_medications(clinic_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS clinic_scope_prescriptions_patient_key
 ON public.clinic_prescriptions(clinic_id,patient_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS clinic_scope_dispenses_key
 ON public.clinic_dispenses(clinic_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS clinic_scope_stock_lots_medication_key
 ON public.clinic_stock_lots(clinic_id,medication_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS clinic_scope_invoices_key
 ON public.clinic_invoices(clinic_id,id);

ALTER TABLE public.clinic_invoices
 ADD CONSTRAINT clinic_invoice_patient_scope_fk FOREIGN KEY(clinic_id,patient_id)
 REFERENCES public.clinic_patients(clinic_id,id) DEFERRABLE INITIALLY DEFERRED,
 ADD CONSTRAINT clinic_invoice_visit_scope_fk FOREIGN KEY(clinic_id,patient_id,visit_id)
 REFERENCES public.clinic_visits(clinic_id,patient_id,id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE public.clinic_payments
 ADD CONSTRAINT clinic_payment_invoice_scope_fk FOREIGN KEY(clinic_id,invoice_id)
 REFERENCES public.clinic_invoices(clinic_id,id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE public.clinic_invoice_lines
 ADD CONSTRAINT clinic_line_invoice_scope_fk FOREIGN KEY(clinic_id,invoice_id)
 REFERENCES public.clinic_invoices(clinic_id,id) DEFERRABLE INITIALLY DEFERRED,
 ADD CONSTRAINT clinic_line_dispense_scope_fk FOREIGN KEY(clinic_id,dispense_id)
 REFERENCES public.clinic_dispenses(clinic_id,id) DEFERRABLE INITIALLY DEFERRED,
 ADD CONSTRAINT clinic_line_medication_scope_fk FOREIGN KEY(clinic_id,medication_id)
 REFERENCES public.clinic_medications(clinic_id,id) DEFERRABLE INITIALLY DEFERRED,
 ADD CONSTRAINT clinic_line_lab_scope_fk FOREIGN KEY(clinic_id,lab_order_id)
 REFERENCES public.clinic_lab_orders(clinic_id,id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE public.clinic_prescriptions
 ADD CONSTRAINT clinic_rx_patient_scope_fk FOREIGN KEY(clinic_id,patient_id)
 REFERENCES public.clinic_patients(clinic_id,id) DEFERRABLE INITIALLY DEFERRED,
 ADD CONSTRAINT clinic_rx_visit_scope_fk FOREIGN KEY(clinic_id,patient_id,visit_id)
 REFERENCES public.clinic_visits(clinic_id,patient_id,id) DEFERRABLE INITIALLY DEFERRED,
 ADD CONSTRAINT clinic_rx_medication_scope_fk FOREIGN KEY(clinic_id,medication_id)
 REFERENCES public.clinic_medications(clinic_id,id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE public.clinic_dispenses
 ADD CONSTRAINT clinic_dispense_patient_scope_fk FOREIGN KEY(clinic_id,patient_id)
 REFERENCES public.clinic_patients(clinic_id,id) DEFERRABLE INITIALLY DEFERRED,
 ADD CONSTRAINT clinic_dispense_rx_scope_fk FOREIGN KEY(clinic_id,patient_id,prescription_id)
 REFERENCES public.clinic_prescriptions(clinic_id,patient_id,id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE public.clinic_stock_lots
 ADD CONSTRAINT clinic_lot_medication_scope_fk FOREIGN KEY(clinic_id,medication_id)
 REFERENCES public.clinic_medications(clinic_id,id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE public.clinic_stock_movements
 ADD CONSTRAINT clinic_movement_medication_scope_fk FOREIGN KEY(clinic_id,medication_id)
 REFERENCES public.clinic_medications(clinic_id,id) DEFERRABLE INITIALLY DEFERRED,
 ADD CONSTRAINT clinic_movement_lot_scope_fk FOREIGN KEY(clinic_id,medication_id,lot_id)
 REFERENCES public.clinic_stock_lots(clinic_id,medication_id,id) DEFERRABLE INITIALLY DEFERRED,
 ADD CONSTRAINT clinic_movement_dispense_scope_fk FOREIGN KEY(clinic_id,dispense_id)
 REFERENCES public.clinic_dispenses(clinic_id,id) DEFERRABLE INITIALLY DEFERRED;
-- clinic_dispense_allocations has no clinic_id/medication_id. Its exact
-- lot/prescription quantity/custody is checked within the locked service;
-- full database cross-row enforcement would require separate schema design.
