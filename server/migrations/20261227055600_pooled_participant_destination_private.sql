-- Additive source-disabled exact logistics address only. Source status, money, access and retention unchanged.
CREATE TABLE IF NOT EXISTS public.pooled_participant_destination_private (
  participant_id INTEGER PRIMARY KEY REFERENCES public.pooled_order_participants(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  destination_address_encrypted TEXT NOT NULL
);
REVOKE ALL ON TABLE public.pooled_participant_destination_private FROM PUBLIC;
CREATE OR REPLACE FUNCTION public.guard_pooled_participant_destination_private()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.pooled_participant_destination_private'::regclass OR TG_WHEN <> 'BEFORE' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid logistics address guard context';
  END IF;
  PERFORM 1 FROM public.pooled_order_participants l WHERE l.id=NEW.participant_id
    AND EXISTS (SELECT 1 FROM public.users u WHERE u.id=l.user_id AND u.is_active IS TRUE AND u.deleted_at IS NULL AND u.pseudonymized_at IS NULL AND u.deletion_scheduled_at IS NULL)
    AND (l.business_id IS NULL OR EXISTS(SELECT 1 FROM public.businesses b WHERE b.id=l.business_id))
    FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Logistics address scope unavailable' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_pooled_participant_destination_guard ON public.pooled_participant_destination_private;
CREATE TRIGGER trg_pooled_participant_destination_guard BEFORE INSERT OR UPDATE ON public.pooled_participant_destination_private FOR EACH ROW EXECUTE FUNCTION public.guard_pooled_participant_destination_private();
CREATE OR REPLACE FUNCTION public.invalidate_pooled_participant_destination_private()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.pooled_order_participants'::regclass OR TG_OP <> 'UPDATE' OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid logistics address invalidation context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.destination_address IS DISTINCT FROM OLD.destination_address
    OR NEW.pooled_order_id IS DISTINCT FROM OLD.pooled_order_id
    OR NEW.user_id IS DISTINCT FROM OLD.user_id
    OR NEW.business_id IS DISTINCT FROM OLD.business_id
    OR NEW.destination_country IS DISTINCT FROM OLD.destination_country
    OR NEW.delivery_preference IS DISTINCT FROM OLD.delivery_preference THEN
    DELETE FROM public.pooled_participant_destination_private WHERE participant_id=OLD.id OR participant_id=NEW.id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_pooled_participant_destination_invalidate ON public.pooled_order_participants;
CREATE TRIGGER trg_pooled_participant_destination_invalidate AFTER UPDATE ON public.pooled_order_participants FOR EACH ROW EXECUTE FUNCTION public.invalidate_pooled_participant_destination_private();
REVOKE ALL ON FUNCTION public.invalidate_pooled_participant_destination_private() FROM PUBLIC;
COMMENT ON TABLE public.pooled_participant_destination_private IS 'Source-disabled exact scoped address sidecar; no access, money or historical retention policy change.';
