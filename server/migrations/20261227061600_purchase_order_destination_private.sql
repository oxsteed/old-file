-- Additive source-disabled direct buyer-user-backed PO address sidecar.
CREATE TABLE IF NOT EXISTS public.purchase_order_destination_private (
  purchase_order_id INTEGER PRIMARY KEY REFERENCES public.purchase_orders(id) ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  destination_address_encrypted TEXT NOT NULL
);
REVOKE ALL ON TABLE public.purchase_order_destination_private FROM PUBLIC;
CREATE OR REPLACE FUNCTION public.guard_purchase_order_destination_private()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_RELID <> 'public.purchase_order_destination_private'::regclass OR TG_WHEN <> 'BEFORE' OR TG_LEVEL <> 'ROW' THEN
   RAISE EXCEPTION 'Invalid PO address guard context';
 END IF;
 PERFORM 1 FROM public.purchase_orders p WHERE p.id=NEW.purchase_order_id
  AND p.buyer_business_id IS NULL AND p.pooled_order_id IS NULL AND p.sourcing_request_id IS NULL
  AND p.buyer_user_id NOT IN ('00000000-0000-4000-8000-000000000001'::uuid,'00000000-0000-0000-0000-000000000001'::uuid)
  AND EXISTS (SELECT 1 FROM public.users u WHERE u.id=p.buyer_user_id AND u.is_active IS TRUE AND u.deleted_at IS NULL AND u.pseudonymized_at IS NULL AND u.deletion_scheduled_at IS NULL)
  AND EXISTS (SELECT 1 FROM public.supplier_profiles sp WHERE sp.id=p.supplier_id)
  AND EXISTS (SELECT 1 FROM public.logistics_lanes ll WHERE ll.id=p.lane_id)
  AND (p.supplier_product_id IS NULL OR EXISTS (SELECT 1 FROM public.supplier_products pr WHERE pr.id=p.supplier_product_id AND pr.supplier_id=p.supplier_id))
  AND (p.supplier_quote_id IS NULL OR EXISTS (SELECT 1 FROM public.supplier_quotes q WHERE q.id=p.supplier_quote_id AND q.supplier_id=p.supplier_id
    AND q.lane_id=p.lane_id AND q.supplier_product_id IS NOT DISTINCT FROM p.supplier_product_id AND q.sourcing_request_id IS NULL))
  FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'PO address scope unavailable' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_purchase_order_destination_guard ON public.purchase_order_destination_private;
CREATE TRIGGER trg_purchase_order_destination_guard BEFORE INSERT OR UPDATE ON public.purchase_order_destination_private
FOR EACH ROW EXECUTE FUNCTION public.guard_purchase_order_destination_private();
CREATE OR REPLACE FUNCTION public.invalidate_purchase_order_destination_private()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
BEGIN
 IF TG_RELID <> 'public.purchase_orders'::regclass OR TG_OP <> 'UPDATE' OR TG_WHEN <> 'AFTER' OR TG_LEVEL <> 'ROW' THEN
   RAISE EXCEPTION 'Invalid PO address invalidation context';
 END IF;
 IF NEW.id IS DISTINCT FROM OLD.id OR NEW.buyer_user_id IS DISTINCT FROM OLD.buyer_user_id OR NEW.buyer_business_id IS DISTINCT FROM OLD.buyer_business_id
   OR NEW.sourcing_request_id IS DISTINCT FROM OLD.sourcing_request_id OR NEW.pooled_order_id IS DISTINCT FROM OLD.pooled_order_id
   OR NEW.supplier_id IS DISTINCT FROM OLD.supplier_id OR NEW.lane_id IS DISTINCT FROM OLD.lane_id
   OR NEW.supplier_product_id IS DISTINCT FROM OLD.supplier_product_id OR NEW.supplier_quote_id IS DISTINCT FROM OLD.supplier_quote_id
   OR NEW.destination_address IS DISTINCT FROM OLD.destination_address OR NEW.destination_country IS DISTINCT FROM OLD.destination_country THEN
   DELETE FROM public.purchase_order_destination_private WHERE purchase_order_id=OLD.id OR purchase_order_id=NEW.id;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_purchase_order_destination_invalidate ON public.purchase_orders;
CREATE TRIGGER trg_purchase_order_destination_invalidate AFTER UPDATE ON public.purchase_orders
FOR EACH ROW EXECUTE FUNCTION public.invalidate_purchase_order_destination_private();
REVOKE ALL ON FUNCTION public.invalidate_purchase_order_destination_private() FROM PUBLIC;
COMMENT ON TABLE public.purchase_order_destination_private IS 'Source-disabled typed direct buyer PO address; linked scope/financial retention and all readers pending.';
