-- Staged private destination label only; retain source and evidence/reference
-- uniqueness, dual-operator approval, amount and money lifecycle unchanged.
CREATE TABLE public.delivery_driver_payout_destination_private (
  evidence_id BIGINT PRIMARY KEY REFERENCES public.delivery_driver_payout_external_evidence(id) ON DELETE CASCADE,
  destination_encrypted TEXT NOT NULL
);
REVOKE ALL ON TABLE public.delivery_driver_payout_destination_private FROM PUBLIC;
CREATE FUNCTION public.invalidate_driver_payout_destination_private() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $function$
BEGIN
  IF TG_RELID <> 'public.delivery_driver_payout_external_evidence'::regclass OR TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'invalid driver payout destination trigger context';
  END IF;
  IF ROW(NEW.id, NEW.payout_id, NEW.recorded_by_user_id, NEW.method::text COLLATE "C",
      NEW.reference::text COLLATE "C", NEW.amount_cents, NEW.destination::text COLLATE "C")
    IS DISTINCT FROM
    ROW(OLD.id, OLD.payout_id, OLD.recorded_by_user_id, OLD.method::text COLLATE "C",
      OLD.reference::text COLLATE "C", OLD.amount_cents, OLD.destination::text COLLATE "C") THEN
    DELETE FROM public.delivery_driver_payout_destination_private WHERE evidence_id=OLD.id;
  END IF;
  RETURN NEW;
END;
$function$;
REVOKE ALL ON FUNCTION public.invalidate_driver_payout_destination_private() FROM PUBLIC;
CREATE TRIGGER trg_driver_payout_destination_private_invalidate
 AFTER UPDATE ON public.delivery_driver_payout_external_evidence
 FOR EACH ROW EXECUTE FUNCTION public.invalidate_driver_payout_destination_private();
