-- Scope reminder foreign keys to the exact clinic and patient. These keys
-- validate immediately on the clean schema; deferred checks permit the
-- deliberate same-clinic, atomic patient merge (all related rows move).
CREATE UNIQUE INDEX IF NOT EXISTS clinic_scope_patients_key
  ON public.clinic_patients(clinic_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS clinic_scope_visits_key
  ON public.clinic_visits(clinic_id,patient_id,id);
CREATE UNIQUE INDEX IF NOT EXISTS clinic_scope_appointments_key
  ON public.clinic_appointments(clinic_id,patient_id,id);
ALTER TABLE public.clinic_reminders
  ADD CONSTRAINT clinic_reminders_patient_scope_fk
    FOREIGN KEY(clinic_id,patient_id) REFERENCES public.clinic_patients(clinic_id,id)
    DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT clinic_reminders_visit_scope_fk
    FOREIGN KEY(clinic_id,patient_id,visit_id) REFERENCES public.clinic_visits(clinic_id,patient_id,id)
    DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT clinic_reminders_appointment_scope_fk
    FOREIGN KEY(clinic_id,patient_id,appointment_id) REFERENCES public.clinic_appointments(clinic_id,patient_id,id)
    DEFERRABLE INITIALLY DEFERRED;
