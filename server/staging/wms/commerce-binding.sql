-- STAGED ONLY: choose a single canonical WMS fulfillment source for a new
-- merchant product. No publication, stock mirror, payment or checkout.
-- Deliberately refuse existing/legacy listings until their balances and
-- historical refund obligations have an explicit migration policy.
CREATE TABLE wms_commerce_grants (
  custody_id uuid REFERENCES wms_custodies(id),
  user_id uuid REFERENCES users(id),
  can_bind boolean NOT NULL DEFAULT false,
  PRIMARY KEY(custody_id,user_id)
);
CREATE TABLE wms_commerce_bindings (
  business_product_id uuid PRIMARY KEY REFERENCES business_products(id),
  custody_id uuid NOT NULL,variant_id uuid NOT NULL UNIQUE REFERENCES business_product_variants(id),
  sku_id uuid NOT NULL,country text NOT NULL CHECK(country ~ '^[A-Z]{2}$'),
  actor_id uuid NOT NULL REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(sku_id,custody_id) REFERENCES wms_skus(id,custody_id),
  UNIQUE(custody_id,sku_id)
);
CREATE FUNCTION wms_guard_commerce_binding() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE merchant integer;
BEGIN
  IF NOT wms_lock_portal(NEW.custody_id,NEW.actor_id,NEW.country)
  THEN RAISE EXCEPTION 'commerce scope' USING ERRCODE='23514';END IF;
  PERFORM 1 FROM wms_commerce_grants WHERE custody_id=NEW.custody_id AND user_id=NEW.actor_id AND can_bind FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'commerce grant required' USING ERRCODE='23514';END IF;
  SELECT cl.business_id INTO STRICT merchant FROM wms_custodies c JOIN wms_clients cl ON cl.id=c.client_id AND cl.owner_kind='merchant'
    WHERE c.id=NEW.custody_id;
  PERFORM 1 FROM business_products p WHERE p.id=NEW.business_product_id AND p.business_id=merchant AND p.is_active
    AND p.deleted_at IS NULL AND p.marketplace_product_id IS NULL FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'only unlisted active merchant product' USING ERRCODE='23514';END IF;
  -- Read a fresh snapshot after the product lock. Legacy stock/publish
  -- guards below serialize against that same lock in both directions.
  IF NOT EXISTS(SELECT 1 FROM business_product_variants v JOIN wms_custody_items i ON i.variant_id=v.id AND i.custody_id=NEW.custody_id
       WHERE v.id=NEW.variant_id AND v.product_id=NEW.business_product_id AND i.id=NEW.sku_id AND i.base_uom='EA')
    OR (SELECT count(*) FROM business_product_variants WHERE product_id=NEW.business_product_id)<>1
    OR EXISTS(SELECT 1 FROM business_product_inventory i JOIN business_product_variants v ON v.id=i.variant_id
      WHERE v.product_id=NEW.business_product_id AND (i.stock_quantity IS DISTINCT FROM 0 OR i.reserved_quantity IS DISTINCT FROM 0))
    OR EXISTS(SELECT 1 FROM marketplace_products WHERE business_product_id=NEW.business_product_id)
    OR NOT EXISTS(SELECT 1 FROM wms_assembly_quality_releases qr JOIN wms_assembly_outputs o ON o.plan_id=qr.plan_id
      JOIN wms_out_stock s ON s.lpn_id=o.lpn_id AND s.custody_id=o.custody_id
      WHERE s.custody_id=NEW.custody_id AND s.sku_id=NEW.sku_id AND s.available>0)
  THEN RAISE EXCEPTION 'legacy stock or QA publication prerequisite' USING ERRCODE='23514';END IF;
  NEW.created_at:=clock_timestamp();RETURN NEW;
END $$;
CREATE TRIGGER wms_commerce_binding_guard BEFORE INSERT ON wms_commerce_bindings FOR EACH ROW EXECUTE FUNCTION wms_guard_commerce_binding();
CREATE TRIGGER wms_commerce_binding_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON wms_commerce_bindings FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();

-- These staged gates protect legacy writers even if they do not know about
-- the new binding. All operations lock the exact catalog product first.
CREATE FUNCTION wms_legacy_inventory_fence() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE product uuid; variant uuid; old_product uuid;
BEGIN
  variant:=CASE WHEN TG_OP='DELETE' THEN OLD.variant_id ELSE NEW.variant_id END;
  SELECT product_id INTO product FROM business_product_variants WHERE id=variant;
  IF TG_OP='UPDATE' THEN SELECT product_id INTO old_product FROM business_product_variants WHERE id=OLD.variant_id; END IF;
  PERFORM 1 FROM business_products WHERE id IN (product,old_product) ORDER BY id FOR UPDATE;
  IF TG_OP='UPDATE' AND OLD.variant_id IS DISTINCT FROM NEW.variant_id
    AND EXISTS(SELECT 1 FROM wms_commerce_bindings WHERE business_product_id IN (product,old_product))
  THEN RAISE EXCEPTION 'WMS inventory identity immutable' USING ERRCODE='23514';END IF;
  IF EXISTS(SELECT 1 FROM wms_commerce_bindings WHERE business_product_id=product)
    AND (TG_OP<>'UPDATE' OR OLD.stock_quantity IS DISTINCT FROM NEW.stock_quantity OR OLD.reserved_quantity IS DISTINCT FROM NEW.reserved_quantity)
  THEN RAISE EXCEPTION 'WMS controls inventory' USING ERRCODE='23514';END IF;
  IF TG_OP='DELETE' THEN RETURN OLD;END IF;RETURN NEW;
END $$;
CREATE FUNCTION wms_legacy_marketplace_fence() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE product uuid;old_product uuid;
BEGIN
  product:=NEW.business_product_id;
  IF TG_OP='UPDATE' THEN old_product:=OLD.business_product_id; END IF;
  PERFORM 1 FROM business_products WHERE id IN(product,old_product) ORDER BY id FOR UPDATE;
  IF TG_OP='UPDATE' AND OLD.business_product_id IS DISTINCT FROM NEW.business_product_id
    AND EXISTS(SELECT 1 FROM wms_commerce_bindings WHERE business_product_id=old_product)
  THEN RAISE EXCEPTION 'WMS marketplace identity immutable' USING ERRCODE='23514';END IF;
  IF product IS NULL THEN RETURN NEW;END IF;
  IF EXISTS(SELECT 1 FROM wms_commerce_bindings WHERE business_product_id=product)
  THEN RAISE EXCEPTION 'WMS commerce not yet publishable through legacy checkout' USING ERRCODE='23514';END IF;
  RETURN NEW;
END $$;
CREATE FUNCTION wms_legacy_variant_fence() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE product uuid;old_product uuid;
BEGIN
  product:=CASE WHEN TG_OP='DELETE' THEN OLD.product_id ELSE NEW.product_id END;
  IF TG_OP='UPDATE' THEN old_product:=OLD.product_id;END IF;
  PERFORM 1 FROM business_products WHERE id IN(product,old_product) ORDER BY id FOR UPDATE;
  IF TG_OP='UPDATE' AND OLD.product_id IS DISTINCT FROM NEW.product_id
    AND EXISTS(SELECT 1 FROM wms_commerce_bindings WHERE business_product_id IN(product,old_product))
  THEN RAISE EXCEPTION 'WMS variant identity immutable' USING ERRCODE='23514';END IF;
  IF EXISTS(SELECT 1 FROM wms_commerce_bindings WHERE business_product_id=product) AND TG_OP<>'UPDATE'
  THEN RAISE EXCEPTION 'WMS bound variant immutable' USING ERRCODE='23514';END IF;
  IF TG_OP='DELETE' THEN RETURN OLD;END IF;RETURN NEW;
END $$;
CREATE FUNCTION wms_legacy_product_fence() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF (OLD.marketplace_product_id IS DISTINCT FROM NEW.marketplace_product_id OR OLD.business_id IS DISTINCT FROM NEW.business_id) AND EXISTS(SELECT 1 FROM wms_commerce_bindings WHERE business_product_id=OLD.id)
  THEN RAISE EXCEPTION 'WMS marketplace binding pending' USING ERRCODE='23514';END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER wms_legacy_stock_guard BEFORE INSERT OR UPDATE OR DELETE ON business_product_inventory FOR EACH ROW EXECUTE FUNCTION wms_legacy_inventory_fence();
CREATE TRIGGER wms_legacy_marketplace_guard BEFORE INSERT OR UPDATE ON marketplace_products FOR EACH ROW EXECUTE FUNCTION wms_legacy_marketplace_fence();
CREATE TRIGGER wms_legacy_variant_guard BEFORE INSERT OR UPDATE OR DELETE ON business_product_variants FOR EACH ROW EXECUTE FUNCTION wms_legacy_variant_fence();
CREATE TRIGGER wms_legacy_product_guard BEFORE UPDATE OF marketplace_product_id,business_id ON business_products FOR EACH ROW EXECUTE FUNCTION wms_legacy_product_fence();
DO $$ DECLARE fn regprocedure;BEGIN
  FOREACH fn IN ARRAY ARRAY['wms_guard_commerce_binding()','wms_legacy_inventory_fence()','wms_legacy_marketplace_fence()','wms_legacy_variant_fence()','wms_legacy_product_fence()']::regprocedure[]
  LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',fn);END LOOP;
END $$;
