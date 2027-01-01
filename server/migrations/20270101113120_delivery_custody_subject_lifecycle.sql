-- Subject lifecycle and newly admitted physical custody serialize on the
-- existing users row. No new identity table or copied private information.
-- Security suspension alone is deliberately not a deletion transition.
CREATE OR REPLACE FUNCTION public.guard_delivery_custody_subject_deletion()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE deleting BOOLEAN;
BEGIN
 IF TG_RELID <> 'public.users'::regclass OR TG_LEVEL <> 'ROW' OR TG_WHEN <> 'BEFORE' THEN
  RAISE EXCEPTION 'Invalid custody deletion guard context';
 END IF;
 IF TG_OP='DELETE' THEN
  deleting:=TRUE;
 ELSE
  deleting:=(NEW.deleted_at IS NOT NULL AND NEW.deleted_at IS DISTINCT FROM OLD.deleted_at)
   OR (NEW.deletion_scheduled_at IS NOT NULL AND NEW.deletion_scheduled_at IS DISTINCT FROM OLD.deletion_scheduled_at)
   OR (NEW.pseudonymized_at IS NOT NULL AND NEW.pseudonymized_at IS DISTINCT FROM OLD.pseudonymized_at)
   OR (NEW.deletion_finalized_at IS NOT NULL AND NEW.deletion_finalized_at IS DISTINCT FROM OLD.deletion_finalized_at);
 END IF;
 -- The DML already holds this users row. Admission takes FOR SHARE on
 -- the same row. The following VOLATILE trigger queries obtain a fresh
 -- READ COMMITTED snapshot after waiting for admission; never lock a job
 -- from this side (source writers use job -> user).
 IF deleting AND current_setting('transaction_isolation') NOT IN ('read committed','read uncommitted') THEN
  RAISE EXCEPTION 'Retry custody lifecycle operation at READ COMMITTED' USING ERRCODE='23514',CONSTRAINT='delivery_subject_lifecycle_retry';
 END IF;
 IF deleting AND (
  EXISTS(SELECT 1 FROM public.delivery_jobs
    WHERE (customer_user_id=OLD.id OR helper_user_id=OLD.id OR internal_driver_user_id=OLD.id)
    AND (status::text IN ('assigned','picked_up','in_transit')
      OR (status::text='failed' AND picked_up_at IS NOT NULL AND returned_at IS NULL)))
  OR EXISTS(SELECT 1 FROM public.logistics_shipments
    WHERE (sender_user_id=OLD.id OR recipient_user_id=OLD.id OR driver_user_id=OLD.id)
    AND status IN ('dropped_off','in_transit','at_dest_station','out_for_delivery','exception'))
 ) THEN
  RAISE EXCEPTION 'Active delivery or parcel custody requires resolution before deletion'
   USING ERRCODE='23514',CONSTRAINT='delivery_subject_active_custody';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_delivery_custody_subject_deletion() FROM PUBLIC;
CREATE TRIGGER delivery_custody_subject_deletion
 BEFORE UPDATE OF deleted_at,deletion_scheduled_at,pseudonymized_at,deletion_finalized_at OR DELETE ON public.users
 FOR EACH ROW EXECUTE FUNCTION public.guard_delivery_custody_subject_deletion();

CREATE OR REPLACE FUNCTION public.guard_delivery_custody_subject_admission()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE active_new BOOLEAN; active_old BOOLEAN:=FALSE; new_ids UUID[]; old_ids UUID[]:=ARRAY[]::UUID[]; subject UUID;
BEGIN
 IF TG_LEVEL<>'ROW' OR TG_WHEN<>'BEFORE' OR TG_OP NOT IN ('INSERT','UPDATE') THEN
  RAISE EXCEPTION 'Invalid custody admission guard context';
 END IF;
 IF TG_RELID='public.delivery_jobs'::regclass THEN
  active_new:=NEW.status::text IN ('assigned','picked_up','in_transit')
   OR (NEW.status::text='failed' AND NEW.picked_up_at IS NOT NULL AND NEW.returned_at IS NULL);
  new_ids:=ARRAY[NEW.customer_user_id,NEW.helper_user_id,NEW.internal_driver_user_id];
  IF TG_OP='UPDATE' THEN
   active_old:=OLD.status::text IN ('assigned','picked_up','in_transit')
    OR (OLD.status::text='failed' AND OLD.picked_up_at IS NOT NULL AND OLD.returned_at IS NULL);
   IF active_old THEN old_ids:=ARRAY[OLD.customer_user_id,OLD.helper_user_id,OLD.internal_driver_user_id];END IF;
  END IF;
 ELSIF TG_RELID='public.logistics_shipments'::regclass THEN
  active_new:=NEW.status IN ('dropped_off','in_transit','at_dest_station','out_for_delivery','exception');
  new_ids:=ARRAY[NEW.sender_user_id,NEW.recipient_user_id,NEW.driver_user_id];
  IF TG_OP='UPDATE' THEN
   active_old:=OLD.status IN ('dropped_off','in_transit','at_dest_station','out_for_delivery','exception');
   IF active_old THEN old_ids:=ARRAY[OLD.sender_user_id,OLD.recipient_user_id,OLD.driver_user_id];END IF;
  END IF;
 ELSE RAISE EXCEPTION 'Invalid custody admission guard table';
 END IF;
 -- Existing obligations can be completed, returned, released or handled
 -- by authorized operations even after suspension or legacy deactivation.
 -- Only a newly admitted identity needs a live-account check. Deduplicate
 -- and sort locks globally to avoid same-set lock order inversions.
 IF active_new IS NOT TRUE THEN RETURN NEW; END IF;
 FOR subject IN SELECT DISTINCT id FROM unnest(new_ids) AS n(id)
  WHERE id IS NOT NULL AND NOT (id=ANY(array_remove(old_ids,NULL::UUID))) ORDER BY id
 LOOP
  PERFORM 1 FROM public.users u WHERE u.id=subject AND u.is_active IS TRUE
   AND u.deleted_at IS NULL AND u.deletion_scheduled_at IS NULL
   AND u.pseudonymized_at IS NULL AND u.deletion_finalized_at IS NULL
   FOR SHARE;
  IF NOT FOUND THEN
   RAISE EXCEPTION 'A newly admitted custody participant is unavailable'
    USING ERRCODE='23514',CONSTRAINT='delivery_subject_unavailable';
  END IF;
 END LOOP;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_delivery_custody_subject_admission() FROM PUBLIC;
CREATE TRIGGER delivery_custody_subject_admission
 BEFORE INSERT OR UPDATE OF status,customer_user_id,helper_user_id,internal_driver_user_id,picked_up_at,returned_at ON public.delivery_jobs
 FOR EACH ROW EXECUTE FUNCTION public.guard_delivery_custody_subject_admission();
CREATE TRIGGER parcel_custody_subject_admission
 BEFORE INSERT OR UPDATE OF status,sender_user_id,recipient_user_id,driver_user_id ON public.logistics_shipments
 FOR EACH ROW EXECUTE FUNCTION public.guard_delivery_custody_subject_admission();
