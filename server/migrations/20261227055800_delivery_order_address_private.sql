-- Additive source-disabled exact logistics address only. Source status, money, access and retention unchanged.
CREATE TABLE IF NOT EXISTS public.delivery_order_address_private (
  delivery_order_id INTEGER PRIMARY KEY REFERENCES public.delivery_orders(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  delivery_address_encrypted TEXT NOT NULL
);
REVOKE ALL ON TABLE public.delivery_order_address_private FROM PUBLIC;
CREATE OR REPLACE FUNCTION public.guard_delivery_order_address_private()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.delivery_order_address_private'::regclass OR TG_WHEN <> 'BEFORE' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid logistics address guard context';
  END IF;
  PERFORM 1 FROM public.delivery_orders l WHERE l.id=NEW.delivery_order_id
    AND EXISTS (SELECT 1 FROM public.users u WHERE u.id=l.recipient_user_id AND u.is_active IS TRUE AND u.deleted_at IS NULL AND u.pseudonymized_at IS NULL AND u.deletion_scheduled_at IS NULL)
    AND (l.recipient_business_id IS NULL OR EXISTS(SELECT 1 FROM public.businesses b WHERE b.id=l.recipient_business_id))
    FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Logistics address scope unavailable' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_delivery_order_address_guard ON public.delivery_order_address_private;
CREATE TRIGGER trg_delivery_order_address_guard BEFORE INSERT OR UPDATE ON public.delivery_order_address_private FOR EACH ROW EXECUTE FUNCTION public.guard_delivery_order_address_private();
CREATE OR REPLACE FUNCTION public.invalidate_delivery_order_address_private()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.delivery_orders'::regclass OR TG_OP <> 'UPDATE' OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW' THEN
    RAISE EXCEPTION 'Invalid logistics address invalidation context';
  END IF;
  IF NEW.id IS DISTINCT FROM OLD.id
    OR NEW.delivery_address IS DISTINCT FROM OLD.delivery_address
    OR NEW.recipient_user_id IS DISTINCT FROM OLD.recipient_user_id
    OR NEW.recipient_business_id IS DISTINCT FROM OLD.recipient_business_id
    OR NEW.allocation_id IS DISTINCT FROM OLD.allocation_id
    OR NEW.shipment_id IS DISTINCT FROM OLD.shipment_id
    OR NEW.delivery_country IS DISTINCT FROM OLD.delivery_country
    OR NEW.delivery_city IS DISTINCT FROM OLD.delivery_city
    OR NEW.method IS DISTINCT FROM OLD.method THEN
    DELETE FROM public.delivery_order_address_private WHERE delivery_order_id=OLD.id OR delivery_order_id=NEW.id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_delivery_order_address_invalidate ON public.delivery_orders;
CREATE TRIGGER trg_delivery_order_address_invalidate AFTER UPDATE ON public.delivery_orders FOR EACH ROW EXECUTE FUNCTION public.invalidate_delivery_order_address_private();
REVOKE ALL ON FUNCTION public.invalidate_delivery_order_address_private() FROM PUBLIC;
COMMENT ON TABLE public.delivery_order_address_private IS 'Source-disabled exact scoped address sidecar; no access, money or historical retention policy change.';
