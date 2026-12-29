-- Additive retry identity on existing authoritative records. Historical
-- NULL IDs stay intact and may still be voided. No historical replay can
-- be inferred; old binaries must not insert new anonymous operations.
ALTER TABLE public.clinic_payments ADD COLUMN operation_id UUID;
ALTER TABLE public.clinic_dispenses ADD COLUMN operation_id UUID;
CREATE UNIQUE INDEX clinic_payments_operation_key ON public.clinic_payments(clinic_id,operation_id) WHERE operation_id IS NOT NULL;
CREATE UNIQUE INDEX clinic_dispenses_operation_key ON public.clinic_dispenses(clinic_id,operation_id) WHERE operation_id IS NOT NULL;

CREATE FUNCTION public.guard_clinic_recorded_operation_id() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='INSERT' THEN
    IF NEW.operation_id IS NULL THEN
      RAISE EXCEPTION 'Clinic operation identity required' USING ERRCODE='23514';
    END IF;
    IF TG_TABLE_NAME='clinic_payments' THEN
      IF NEW.received_by_user_id IS NULL OR NEW.tender='oxsteed_credit' THEN
        RAISE EXCEPTION 'Recorded cash operation requires actor and verified tender path' USING ERRCODE='23514';
      END IF;
    ELSIF TG_TABLE_NAME='clinic_dispenses' THEN
      IF NEW.dispensed_by_user_id IS NULL OR NEW.prescription_id IS NULL THEN
        RAISE EXCEPTION 'Recorded dispense requires actor and prescription' USING ERRCODE='23514';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.operation_id IS DISTINCT FROM OLD.operation_id THEN
    RAISE EXCEPTION 'Clinic operation identity is immutable' USING ERRCODE='23514';
  END IF;
  IF OLD.operation_id IS NOT NULL THEN
    IF TG_TABLE_NAME='clinic_payments' THEN
      IF (NEW.clinic_id,NEW.invoice_id,NEW.received_by_user_id,NEW.tender,NEW.tender_amount,NEW.tender_currency,NEW.rate_used,NEW.invoice_amount,NEW.reference)
        IS DISTINCT FROM (OLD.clinic_id,OLD.invoice_id,OLD.received_by_user_id,OLD.tender,OLD.tender_amount,OLD.tender_currency,OLD.rate_used,OLD.invoice_amount,OLD.reference) THEN
        RAISE EXCEPTION 'Recorded payment intent is immutable' USING ERRCODE='23514';
      END IF;
    ELSIF TG_TABLE_NAME='clinic_dispenses' THEN
      -- Patient_id may change via the separately audited patient merge.
      IF (NEW.clinic_id,NEW.prescription_id,NEW.dispensed_by_user_id,NEW.quantity)
        IS DISTINCT FROM (OLD.clinic_id,OLD.prescription_id,OLD.dispensed_by_user_id,OLD.quantity) THEN
        RAISE EXCEPTION 'Recorded dispense intent is immutable' USING ERRCODE='23514';
      END IF;
    ELSE
      RAISE EXCEPTION 'Unexpected clinic operation table' USING ERRCODE='23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER clinic_payment_operation_guard BEFORE INSERT OR UPDATE ON public.clinic_payments
FOR EACH ROW EXECUTE FUNCTION public.guard_clinic_recorded_operation_id();
CREATE TRIGGER clinic_dispense_operation_guard BEFORE INSERT OR UPDATE ON public.clinic_dispenses
FOR EACH ROW EXECUTE FUNCTION public.guard_clinic_recorded_operation_id();
REVOKE ALL ON FUNCTION public.guard_clinic_recorded_operation_id() FROM PUBLIC;
