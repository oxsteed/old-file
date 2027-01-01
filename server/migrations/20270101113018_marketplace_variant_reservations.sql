-- Exact public catalog variant selected by the buyer. Existing unbound legacy
-- rows remain intact; the gated new checkout never guesses a variant.
ALTER TABLE shopping_cart_items ADD COLUMN business_variant_id UUID REFERENCES business_product_variants(id) ON DELETE RESTRICT;
ALTER TABLE marketplace_order_items ADD COLUMN business_variant_id UUID REFERENCES business_product_variants(id) ON DELETE RESTRICT;
ALTER TABLE marketplace_order_items ADD COLUMN variant_label_snapshot VARCHAR(255), ADD COLUMN variant_sku_snapshot VARCHAR(100);
ALTER TABLE marketplace_order_items ADD CONSTRAINT marketplace_variant_snapshot_shape CHECK (
 (business_variant_id IS NULL AND variant_label_snapshot IS NULL AND variant_sku_snapshot IS NULL)
 OR (business_variant_id IS NOT NULL AND variant_label_snapshot IS NOT NULL AND variant_sku_snapshot IS NOT NULL));
CREATE TABLE marketplace_variant_reservations (
 order_item_id BIGINT PRIMARY KEY REFERENCES marketplace_order_items(id) ON DELETE RESTRICT,
 variant_id UUID NOT NULL REFERENCES business_product_variants(id) ON DELETE RESTRICT,
 quantity INTEGER NOT NULL CHECK(quantity>0),
 state TEXT NOT NULL DEFAULT 'reserved' CHECK(state IN ('reserved','committed','released')),
 restocked_quantity INTEGER NOT NULL DEFAULT 0 CHECK(restocked_quantity>=0 AND restocked_quantity<=quantity),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 CHECK(restocked_quantity=0 OR state='committed')
);
CREATE INDEX marketplace_variant_reservations_live ON marketplace_variant_reservations(variant_id) WHERE state='reserved';
-- A selected line cannot belong to a different product. Old-image checkout
-- cannot silently discard selection from a live cart when creating a new order.
CREATE FUNCTION guard_marketplace_variant_line() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c uuid;
BEGIN
 IF TG_OP='UPDATE' THEN
   IF TG_TABLE_NAME='marketplace_order_items' AND (to_jsonb(OLD)->'business_variant_id' IS DISTINCT FROM to_jsonb(NEW)->'business_variant_id' OR
      to_jsonb(OLD)->'variant_label_snapshot' IS DISTINCT FROM to_jsonb(NEW)->'variant_label_snapshot' OR to_jsonb(OLD)->'variant_sku_snapshot' IS DISTINCT FROM to_jsonb(NEW)->'variant_sku_snapshot')
      THEN RAISE EXCEPTION 'marketplace variant snapshot immutable' USING ERRCODE='23514'; END IF;
   IF OLD.business_variant_id IS DISTINCT FROM NEW.business_variant_id THEN RAISE EXCEPTION 'replace the selected cart line instead' USING ERRCODE='23514'; END IF;
 END IF;
 IF NEW.business_variant_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM marketplace_products p JOIN business_product_variants v ON v.product_id=p.business_product_id WHERE p.id=NEW.product_id AND p.source='business' AND v.id=NEW.business_variant_id) THEN
   RAISE EXCEPTION 'variant does not belong to marketplace product' USING ERRCODE='23514';
 END IF;
 IF TG_TABLE_NAME='marketplace_order_items' AND TG_OP='INSERT' THEN
   SELECT cart_id INTO c FROM marketplace_orders WHERE id=NEW.order_id;
   IF NEW.business_variant_id IS NULL AND EXISTS(SELECT 1 FROM shopping_cart_items i WHERE i.cart_id=c AND i.product_id=NEW.product_id AND i.business_variant_id IS NOT NULL) THEN
     RAISE EXCEPTION 'variant-aware checkout required' USING ERRCODE='23514';
   END IF;
   IF NEW.business_variant_id IS NOT NULL AND (NOT EXISTS(SELECT 1 FROM business_product_variants v WHERE v.id=NEW.business_variant_id AND v.variant_name=NEW.variant_label_snapshot AND v.sku=NEW.variant_sku_snapshot) OR NOT EXISTS(SELECT 1 FROM shopping_cart_items i WHERE i.cart_id=c AND i.id=NEW.checkout_cart_item_id AND i.product_id=NEW.product_id AND i.business_variant_id=NEW.business_variant_id AND i.quantity=NEW.quantity)) THEN
     RAISE EXCEPTION 'variant source cart line mismatch' USING ERRCODE='23514';
   END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER marketplace_cart_variant_scope BEFORE INSERT OR UPDATE OF business_variant_id,product_id ON shopping_cart_items FOR EACH ROW EXECUTE FUNCTION guard_marketplace_variant_line();
CREATE TRIGGER marketplace_order_variant_scope BEFORE INSERT OR UPDATE OF business_variant_id,product_id,variant_label_snapshot,variant_sku_snapshot ON marketplace_order_items FOR EACH ROW EXECUTE FUNCTION guard_marketplace_variant_line();
-- Acquire the exact catalog inventory row before counting live variant holds.
-- Business inventory writers take the same row lock, so no alternate sales
-- path may reduce sellable units below these reserved buyer selections.
CREATE FUNCTION guard_marketplace_variant_reservation() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE available integer; held bigint;
BEGIN
 IF TG_OP='INSERT' THEN
   IF NEW.state<>'reserved' OR NEW.restocked_quantity<>0 OR NOT EXISTS(SELECT 1 FROM marketplace_order_items l WHERE l.id=NEW.order_item_id AND l.business_variant_id=NEW.variant_id AND l.quantity=NEW.quantity) THEN
     RAISE EXCEPTION 'invalid marketplace variant reservation' USING ERRCODE='23514';
   END IF;
   SELECT stock_quantity-COALESCE(reserved_quantity,0) INTO available FROM business_product_inventory WHERE variant_id=NEW.variant_id FOR UPDATE;
   SELECT COALESCE(SUM(quantity),0) INTO held FROM marketplace_variant_reservations WHERE variant_id=NEW.variant_id AND state='reserved';
   IF available IS NULL OR available-held<NEW.quantity THEN RAISE EXCEPTION 'variant unavailable' USING ERRCODE='23514'; END IF;
 ELSE
   IF NEW.order_item_id IS DISTINCT FROM OLD.order_item_id OR NEW.variant_id IS DISTINCT FROM OLD.variant_id OR NEW.quantity<>OLD.quantity OR NEW.restocked_quantity<OLD.restocked_quantity OR (OLD.state<>'reserved' AND NEW.state<>OLD.state) THEN
     RAISE EXCEPTION 'variant reservation lineage immutable' USING ERRCODE='23514';
   END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER marketplace_variant_reservation_guard BEFORE INSERT OR UPDATE ON marketplace_variant_reservations FOR EACH ROW EXECUTE FUNCTION guard_marketplace_variant_reservation();
CREATE FUNCTION guard_inventory_variant_holds() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE held bigint;
BEGIN
 SELECT COALESCE(SUM(quantity),0) INTO held FROM marketplace_variant_reservations WHERE variant_id=OLD.variant_id AND state='reserved';
 IF held>0 AND (TG_OP='DELETE' OR COALESCE(NEW.stock_quantity,0)-COALESCE(NEW.reserved_quantity,0)<held OR NEW.variant_id IS DISTINCT FROM OLD.variant_id) THEN
   RAISE EXCEPTION 'catalog inventory has reserved marketplace variants' USING ERRCODE='23514';
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
CREATE TRIGGER marketplace_variant_inventory_guard BEFORE UPDATE OF stock_quantity,reserved_quantity,variant_id OR DELETE ON business_product_inventory FOR EACH ROW EXECUTE FUNCTION guard_inventory_variant_holds();
-- Old workers must not consume/release/restock a selected variant through
-- aggregate-only logic. Exact variant rows are transitioned first in the
-- same transaction, then the original aggregate reservation is updated.
CREATE FUNCTION guard_marketplace_variant_aggregate() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_count bigint; matching bigint;
BEGIN
 SELECT COALESCE(SUM(l.quantity),0), COALESCE(SUM(CASE WHEN r.quantity=l.quantity AND
  ((NEW.status='reserved' AND r.state='reserved') OR (NEW.status='committed' AND r.state='committed') OR (NEW.status='released' AND r.state='released') OR (NEW.status='restocked' AND (r.state='released' OR (r.state='committed' AND r.restocked_quantity=r.quantity)))) THEN l.quantity ELSE 0 END),0)
 INTO v_count,matching FROM marketplace_order_items l LEFT JOIN marketplace_variant_reservations r ON r.order_item_id=l.id WHERE l.order_id=NEW.order_id AND l.product_id=NEW.product_id AND l.business_variant_id IS NOT NULL;
 IF v_count>0 AND (v_count<>NEW.quantity OR matching<>v_count) THEN RAISE EXCEPTION 'exact variant reservation required' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER marketplace_variant_aggregate_guard BEFORE INSERT OR UPDATE OF status,quantity ON marketplace_stock_reservations FOR EACH ROW EXECUTE FUNCTION guard_marketplace_variant_aggregate();
