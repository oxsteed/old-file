-- Additive, source-off shadow; never rewrite a card or its legacy address.
CREATE TABLE IF NOT EXISTS public.credit_card_shipping_address_private (
  card_id UUID PRIMARY KEY REFERENCES public.oxsteed_credit_cards(id) ON DELETE CASCADE,
  shipping_address_encrypted TEXT NOT NULL
);
REVOKE ALL ON TABLE public.credit_card_shipping_address_private FROM PUBLIC;
CREATE OR REPLACE FUNCTION public.invalidate_credit_card_shipping_address_private()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
BEGIN
  IF TG_RELID <> 'public.oxsteed_credit_cards'::regclass OR TG_OP <> 'UPDATE' THEN
    RAISE EXCEPTION 'invalid card address shadow trigger context';
  END IF;
  IF NEW.shipping_address::text COLLATE "C" IS DISTINCT FROM OLD.shipping_address::text COLLATE "C"
    OR NEW.customer_id IS DISTINCT FROM OLD.customer_id OR NEW.id IS DISTINCT FROM OLD.id THEN
    DELETE FROM public.credit_card_shipping_address_private WHERE card_id=OLD.id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.invalidate_credit_card_shipping_address_private() FROM PUBLIC;
DROP TRIGGER IF EXISTS trg_credit_card_shipping_address_private_invalidate ON public.oxsteed_credit_cards;
CREATE TRIGGER trg_credit_card_shipping_address_private_invalidate
AFTER UPDATE ON public.oxsteed_credit_cards FOR EACH ROW
EXECUTE FUNCTION public.invalidate_credit_card_shipping_address_private();
