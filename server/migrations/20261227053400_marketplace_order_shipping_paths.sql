-- Staged street/unit shadows only. The original JSONB, geo, ledger and
-- fulfillment contracts are deliberately untouched.
CREATE TABLE IF NOT EXISTS public.marketplace_order_shipping_private (
  order_id BIGINT PRIMARY KEY REFERENCES public.marketplace_orders(id) ON DELETE CASCADE,
  street_encrypted TEXT NOT NULL,
  unit_encrypted TEXT NOT NULL
);
REVOKE ALL ON TABLE public.marketplace_order_shipping_private FROM PUBLIC;
CREATE OR REPLACE FUNCTION public.invalidate_marketplace_order_shipping_private()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.marketplace_orders'::regclass OR TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'invalid order shipping shadow trigger context';
  END IF;
  IF NEW.shipping_address::text COLLATE "C" IS DISTINCT FROM OLD.shipping_address::text COLLATE "C"
    OR NEW.customer_id IS DISTINCT FROM OLD.customer_id OR NEW.id IS DISTINCT FROM OLD.id THEN
    DELETE FROM public.marketplace_order_shipping_private WHERE order_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.invalidate_marketplace_order_shipping_private() FROM PUBLIC;
DROP TRIGGER IF EXISTS trg_marketplace_order_shipping_private_invalidate ON public.marketplace_orders;
CREATE TRIGGER trg_marketplace_order_shipping_private_invalidate
AFTER UPDATE ON public.marketplace_orders FOR EACH ROW
EXECUTE FUNCTION public.invalidate_marketplace_order_shipping_private();
