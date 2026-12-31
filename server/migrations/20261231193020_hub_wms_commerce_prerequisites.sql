-- Operational commerce prerequisites: immutable WMS bindings, offer and allocation fences; no checkout activation or role grants.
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
-- STAGED ONLY, not a marketplace listing or payment authorization.
-- Immutable merchant offer terms, priced natively in the registered country
-- currency. Availability is derived from current eligible QA-released stock.
CREATE TABLE wms_commerce_offers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  business_product_id uuid NOT NULL REFERENCES wms_commerce_bindings(business_product_id),
  revision integer NOT NULL CHECK(revision>0),
  request_id uuid NOT NULL,
  actor_id uuid NOT NULL REFERENCES users(id),
  currency char(3) NOT NULL REFERENCES currency_minor_units(currency_code),
  decimals smallint NOT NULL CHECK(decimals BETWEEN 0 AND 3),
  unit_minor bigint NOT NULL CHECK(unit_minor>0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(business_product_id,revision), UNIQUE(business_product_id,request_id)
);
CREATE VIEW wms_commerce_qa_stock AS
  SELECT b.business_product_id, b.custody_id, b.sku_id, s.line_id, s.lpn_id, s.bin_id,
    s.dispatch_policy,s.available,s.received_seq,s.expires_on,s.lot,s.serial
  FROM wms_commerce_bindings b
  JOIN wms_dispatch_candidates s ON s.custody_id=b.custody_id AND s.sku_id=b.sku_id
  JOIN wms_assembly_outputs o ON o.lpn_id=s.lpn_id AND o.custody_id=s.custody_id
  JOIN wms_assembly_quality_releases q ON q.plan_id=o.plan_id
  WHERE s.dispatch_policy=(SELECT max(version) FROM wms_policies WHERE custody_id=b.custody_id)
    AND s.available>0;

CREATE FUNCTION wms_guard_commerce_offer() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE b wms_commerce_bindings%ROWTYPE; current_revision integer; pack_currency char(3); exponent smallint;
BEGIN
  SELECT * INTO STRICT b FROM wms_commerce_bindings WHERE business_product_id=NEW.business_product_id;
  IF NOT wms_lock_portal(b.custody_id,NEW.actor_id,b.country)
    THEN RAISE EXCEPTION 'offer scope' USING ERRCODE='23514'; END IF;
  PERFORM 1 FROM wms_commerce_grants WHERE custody_id=b.custody_id AND user_id=NEW.actor_id AND can_bind FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'offer grant required' USING ERRCODE='23514'; END IF;
  PERFORM 1 FROM business_products p JOIN wms_custodies c ON c.id=b.custody_id
    JOIN wms_clients cl ON cl.id=c.client_id AND cl.business_id=p.business_id
    WHERE p.id=b.business_product_id AND p.is_active AND p.deleted_at IS NULL AND p.marketplace_product_id IS NULL FOR UPDATE OF p;
  IF NOT FOUND THEN RAISE EXCEPTION 'offer product unavailable' USING ERRCODE='23514'; END IF;
  SELECT p.currency_code,m.exponent INTO pack_currency,exponent FROM country_packs p
    JOIN currency_minor_units m ON m.currency_code=p.currency_code
    WHERE p.code=b.country AND p.status IN ('active','coming_soon') FOR SHARE OF p,m;
  IF pack_currency IS NULL OR NEW.currency IS DISTINCT FROM pack_currency OR NEW.decimals IS DISTINCT FROM exponent
    THEN RAISE EXCEPTION 'offer denomination mismatch' USING ERRCODE='23514'; END IF;
  SELECT coalesce(max(revision),0) INTO current_revision FROM wms_commerce_offers WHERE business_product_id=b.business_product_id;
  IF NEW.revision::bigint<>current_revision::bigint+1
    OR NOT EXISTS(SELECT 1 FROM wms_commerce_qa_stock WHERE business_product_id=b.business_product_id)
    THEN RAISE EXCEPTION 'offer stale or QA stock unavailable' USING ERRCODE='23514'; END IF;
  NEW.created_at:=clock_timestamp();RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION wms_guard_commerce_offer() FROM PUBLIC;
CREATE TRIGGER wms_commerce_offer_guard BEFORE INSERT ON wms_commerce_offers FOR EACH ROW EXECUTE FUNCTION wms_guard_commerce_offer();
CREATE TRIGGER wms_commerce_offer_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON wms_commerce_offers FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();

-- Internal readiness projection only. No quantity is copied from the ledger.
-- Changing country policy or merchant status invalidates the current offer.
CREATE VIEW wms_commerce_offer_readiness AS
  SELECT o.id,o.business_product_id,o.revision,o.currency,o.decimals,o.unit_minor,b.country,
    p.status AS country_status,coalesce(s.available,0) AS available,
    false AS checkout_enabled
  FROM wms_commerce_offers o JOIN wms_commerce_bindings b USING(business_product_id)
  JOIN business_products bp ON bp.id=b.business_product_id AND bp.is_active AND bp.deleted_at IS NULL
  JOIN wms_custodies c ON c.id=b.custody_id
  JOIN wms_clients cl ON cl.id=c.client_id AND cl.business_id=bp.business_id
  JOIN wms_portal_scopes scope ON scope.id=b.custody_id AND scope.owner_id=o.actor_id AND scope.country=b.country AND scope.can_request
  JOIN wms_commerce_grants g ON g.custody_id=b.custody_id AND g.user_id=o.actor_id AND g.can_bind
  JOIN country_packs p ON p.code=b.country AND p.currency_code=o.currency AND p.status IN ('active','coming_soon')
  JOIN currency_minor_units m ON m.currency_code=o.currency AND m.exponent=o.decimals
  LEFT JOIN LATERAL (SELECT sum(x.available) AS available FROM wms_commerce_qa_stock x
    WHERE x.business_product_id=o.business_product_id) s ON true
  WHERE NOT EXISTS(SELECT 1 FROM wms_commerce_offers n WHERE n.business_product_id=o.business_product_id AND n.revision>o.revision);
-- STAGED ONLY: an exact, pre-checkout warehouse hold, not a retail order,
-- payment proof, dispatch authority, sale, or merchant credit. The canonical
-- WMS outbound manifest and reserve ledger are the sole inventory authority.
CREATE TABLE wms_commerce_hold_grants (
  custody_id uuid NOT NULL,user_id uuid NOT NULL,
  can_prepare boolean NOT NULL DEFAULT false,
  PRIMARY KEY(custody_id,user_id),
  FOREIGN KEY(custody_id,user_id) REFERENCES wms_dispatch_grants(custody_id,user_id) ON DELETE CASCADE
);
CREATE TABLE wms_commerce_order_holds (
  order_id uuid PRIMARY KEY,custody_id uuid NOT NULL,
  business_product_id uuid NOT NULL REFERENCES wms_commerce_bindings(business_product_id),
  variant_id uuid NOT NULL REFERENCES business_product_variants(id),
  sku_id uuid NOT NULL,offer_id uuid NOT NULL REFERENCES wms_commerce_offers(id),
  actor_id uuid NOT NULL REFERENCES users(id),request_id uuid NOT NULL,
  units bigint NOT NULL CHECK(units>0),lot wms_code,serial wms_code,
  fingerprint bytea NOT NULL CHECK(octet_length(fingerprint)=32),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK(serial IS NULL OR units=1),
  FOREIGN KEY(order_id,custody_id) REFERENCES wms_out_orders(id,custody_id),
  FOREIGN KEY(sku_id,custody_id) REFERENCES wms_skus(id,custody_id),
  UNIQUE(custody_id,request_id)
);

-- The operator's distinct hold grant, current warehouse scope, merchant
-- offer owner/grant, active product and denomination are all rechecked under
-- the custody lock before allocation. Generic out_import cannot create a
-- commercial hold, and clients cannot supply a price or payment status.
CREATE FUNCTION wms_guard_commerce_hold() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE b wms_commerce_bindings%ROWTYPE; o wms_commerce_offers%ROWTYPE;
        item wms_custody_items%ROWTYPE;
BEGIN
  SELECT * INTO STRICT b FROM wms_commerce_bindings WHERE business_product_id=NEW.business_product_id;
  SELECT * INTO STRICT o FROM wms_commerce_offers WHERE id=NEW.offer_id AND business_product_id=b.business_product_id;
  IF b.custody_id<>NEW.custody_id OR b.sku_id<>NEW.sku_id OR b.variant_id<>NEW.variant_id
    OR NOT wms_lock_scope(NEW.actor_id,b.country,b.custody_id)
  THEN RAISE EXCEPTION 'commercial hold scope' USING ERRCODE='23514';END IF;
  PERFORM 1 FROM wms_commerce_hold_grants h JOIN wms_dispatch_grants g USING(custody_id,user_id)
    WHERE h.custody_id=NEW.custody_id AND h.user_id=NEW.actor_id AND h.can_prepare AND g.can_plan FOR SHARE OF h,g;
  IF NOT FOUND OR NOT wms_lock_portal(b.custody_id,o.actor_id,b.country)
  THEN RAISE EXCEPTION 'commercial hold grant' USING ERRCODE='23514';END IF;
  PERFORM 1 FROM wms_commerce_grants WHERE custody_id=b.custody_id AND user_id=o.actor_id AND can_bind FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'offer grant required' USING ERRCODE='23514';END IF;
  PERFORM 1 FROM business_products p JOIN wms_custodies c ON c.id=b.custody_id
    JOIN wms_clients cl ON cl.id=c.client_id AND cl.business_id=p.business_id
    WHERE p.id=b.business_product_id AND p.is_active AND p.deleted_at IS NULL AND p.marketplace_product_id IS NULL FOR UPDATE OF p;
  IF NOT FOUND THEN RAISE EXCEPTION 'offer unavailable' USING ERRCODE='23514';END IF;
  PERFORM 1 FROM country_packs p JOIN currency_minor_units m ON m.currency_code=p.currency_code
    WHERE p.code=b.country AND p.currency_code=o.currency AND m.exponent=o.decimals
      AND p.status IN ('active','coming_soon') FOR SHARE OF p,m;
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM wms_commerce_offer_readiness WHERE id=o.id)
  THEN RAISE EXCEPTION 'offer unavailable' USING ERRCODE='23514';END IF;
  SELECT * INTO STRICT item FROM wms_custody_items WHERE custody_id=b.custody_id AND id=b.sku_id AND variant_id=b.variant_id;
  IF item.base_uom<>'EA' OR (NEW.lot IS NOT NULL AND NOT item.track_lot)
    OR item.track_serial<>(NEW.serial IS NOT NULL) OR NOT EXISTS (
    SELECT 1 FROM wms_out_orders h JOIN wms_operations cmd ON cmd.id=h.import_id AND cmd.custody_id=h.custody_id
    JOIN wms_policies p ON p.custody_id=h.custody_id AND p.version=h.policy_version
    WHERE h.id=NEW.order_id AND h.custody_id=b.custody_id AND h.line_count=1
      AND cmd.kind='out_import' AND cmd.actor_id=NEW.actor_id AND cmd.request_id=NEW.request_id
      AND cmd.fingerprint=NEW.fingerprint AND p.version=(SELECT max(version) FROM wms_policies WHERE custody_id=b.custody_id)
      AND (p.strategy<>'exact_lot' OR NEW.lot IS NOT NULL))
    OR EXISTS(SELECT 1 FROM wms_out_lines WHERE order_id=NEW.order_id)
  THEN RAISE EXCEPTION 'inexact commercial hold' USING ERRCODE='23514';END IF;
  NEW.created_at:=clock_timestamp();RETURN NEW;
END $$;
CREATE TRIGGER wms_commerce_hold_guard BEFORE INSERT ON wms_commerce_order_holds FOR EACH ROW EXECUTE FUNCTION wms_guard_commerce_hold();
CREATE TRIGGER wms_commerce_hold_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON wms_commerce_order_holds FOR EACH STATEMENT EXECUTE FUNCTION wms_immutable();

-- No conversion of existing loose reservations or outstanding legacy
-- manifests into commercial inventory. The binding guard has already locked
-- the same custody, and the new order/reserve fences lock it as well.
CREATE FUNCTION wms_commerce_binding_order_fence() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  PERFORM 1 FROM wms_custodies WHERE id=NEW.custody_id FOR UPDATE;
  IF EXISTS(SELECT 1 FROM wms_line_balances WHERE custody_id=NEW.custody_id AND sku_id=NEW.sku_id AND reserved<>0)
    OR EXISTS(SELECT 1 FROM wms_out_lines l JOIN wms_out_status o ON o.id=l.order_id
      WHERE l.custody_id=NEW.custody_id AND l.sku_id=NEW.sku_id AND o.state NOT IN ('cancelled','shipped'))
  THEN RAISE EXCEPTION 'outstanding legacy commitment' USING ERRCODE='23514';END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER wms_commerce_binding_order_guard BEFORE INSERT ON wms_commerce_bindings FOR EACH ROW EXECUTE FUNCTION wms_commerce_binding_order_fence();

CREATE FUNCTION wms_guard_commerce_hold_line() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE hold wms_commerce_order_holds%ROWTYPE;
BEGIN
  PERFORM 1 FROM wms_custodies WHERE id=NEW.custody_id FOR UPDATE;
  SELECT * INTO hold FROM wms_commerce_order_holds WHERE order_id=NEW.order_id AND custody_id=NEW.custody_id;
  IF NOT FOUND THEN
    IF EXISTS(SELECT 1 FROM wms_commerce_bindings WHERE custody_id=NEW.custody_id AND sku_id=NEW.sku_id)
    THEN RAISE EXCEPTION 'commercial SKU requires exact hold' USING ERRCODE='23514';END IF;
  ELSIF NEW.sku_id<>hold.sku_id OR NEW.units<>hold.units OR NEW.lot IS DISTINCT FROM hold.lot
      OR NEW.serial IS DISTINCT FROM hold.serial
  THEN RAISE EXCEPTION 'commercial demand mismatch' USING ERRCODE='23514';END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER wms_commerce_hold_line_guard BEFORE INSERT ON wms_out_lines FOR EACH ROW EXECUTE FUNCTION wms_guard_commerce_hold_line();

CREATE FUNCTION wms_guard_commerce_hold_step() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE hold wms_commerce_order_holds%ROWTYPE;
BEGIN
  PERFORM 1 FROM wms_custodies WHERE id=NEW.custody_id FOR UPDATE;
  SELECT * INTO hold FROM wms_commerce_order_holds WHERE order_id=NEW.order_id AND custody_id=NEW.custody_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  -- Cancellation always remains available through canonical dispatch rules;
  -- it must not depend on an offer that may have since expired or been revoked.
  IF NEW.phase='cancelled' THEN RETURN NEW;END IF;
  IF NEW.phase<>'allocated' OR NOT EXISTS(SELECT 1 FROM wms_operations cmd
      JOIN wms_commerce_hold_grants g ON g.custody_id=cmd.custody_id AND g.user_id=cmd.actor_id AND g.can_prepare
      WHERE cmd.id=NEW.command_id AND cmd.custody_id=hold.custody_id AND cmd.actor_id=hold.actor_id)
    THEN RAISE EXCEPTION 'commercial dispatch not authorized' USING ERRCODE='23514';END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER wms_commerce_hold_step_guard BEFORE INSERT ON wms_out_steps FOR EACH ROW EXECUTE FUNCTION wms_guard_commerce_hold_step();

-- Enforce both managed and loose ledger writes; a direct task or movement
-- cannot select an older supplier lot just because its SKU matches. Until
-- trusted retail authorization exists these holds may reserve or cancel ONLY.
CREATE FUNCTION wms_guard_commerce_hold_movement() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE item uuid; hold wms_commerce_order_holds%ROWTYPE; task wms_pick_tasks%ROWTYPE;
BEGIN
  PERFORM 1 FROM wms_custodies WHERE id=NEW.custody_id FOR UPDATE;
  SELECT sku_id INTO item FROM wms_receipt_lines WHERE custody_id=NEW.custody_id
    AND id=coalesce(NEW.line_id,NEW.dispatch_line) AND lpn_id=NEW.lpn_id;
  IF NEW.task_id IS NOT NULL THEN
    SELECT * INTO task FROM wms_pick_tasks WHERE id=NEW.task_id AND custody_id=NEW.custody_id;
    SELECT * INTO hold FROM wms_commerce_order_holds WHERE order_id=task.order_id AND custody_id=NEW.custody_id;
  END IF;
  IF hold.order_id IS NULL THEN
    IF EXISTS(SELECT 1 FROM wms_commerce_bindings WHERE custody_id=NEW.custody_id AND sku_id=item)
    THEN RAISE EXCEPTION 'commercial SKU requires managed hold' USING ERRCODE='23514';END IF;
    RETURN NEW;
  END IF;
  IF item IS DISTINCT FROM hold.sku_id THEN RAISE EXCEPTION 'commercial receipt mismatch' USING ERRCODE='23514';END IF;
  IF NEW.kind='unreserve' THEN RETURN NEW;END IF; -- canonical guard requires same task and cancellation/shipment; shipment phase denied
  IF NEW.kind<>'reserve' THEN RAISE EXCEPTION 'commercial dispatch not authorized' USING ERRCODE='23514';END IF;
  IF NOT EXISTS(SELECT 1 FROM wms_commerce_qa_stock s
      WHERE s.business_product_id=hold.business_product_id AND s.custody_id=hold.custody_id
        AND s.sku_id=hold.sku_id AND s.line_id=NEW.line_id AND s.lpn_id=NEW.lpn_id
        AND s.bin_id=NEW.source_bin AND s.available>=NEW.reserve_delta
        AND (hold.lot IS NULL OR s.lot=hold.lot) AND (hold.serial IS NULL OR s.serial=hold.serial))
  THEN RAISE EXCEPTION 'commercial QA stock unavailable' USING ERRCODE='23514',CONSTRAINT='wms_available'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER wms_commerce_hold_move_guard BEFORE INSERT ON wms_movements FOR EACH ROW
  WHEN(NEW.kind IN ('reserve','unreserve','pick','pack','stage','ship')) EXECUTE FUNCTION wms_guard_commerce_hold_movement();

-- No orphan or incomplete hold may survive commit. Existing canonical
-- complete_dispatch additionally requires every unit to have a reserve event.
CREATE FUNCTION wms_complete_commerce_hold() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM wms_out_lines l JOIN wms_out_steps s ON s.order_id=l.order_id AND s.custody_id=l.custody_id
    AND s.phase='allocated' WHERE l.order_id=NEW.order_id AND l.custody_id=NEW.custody_id
      AND l.sku_id=NEW.sku_id AND l.units=NEW.units AND l.lot IS NOT DISTINCT FROM NEW.lot AND l.serial IS NOT DISTINCT FROM NEW.serial)
  THEN RAISE EXCEPTION 'incomplete commercial hold' USING ERRCODE='23514';END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER wms_complete_commerce_order_hold AFTER INSERT ON wms_commerce_order_holds
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION wms_complete_commerce_hold();
DO $$ DECLARE fn regprocedure;BEGIN
  FOREACH fn IN ARRAY ARRAY['wms_guard_commerce_hold()','wms_commerce_binding_order_fence()',
    'wms_guard_commerce_hold_line()','wms_guard_commerce_hold_step()','wms_guard_commerce_hold_movement()',
    'wms_complete_commerce_hold()']::regprocedure[] LOOP EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC',fn);END LOOP;
END $$;
-- STAGED ONLY, no production migration or role grants. Lock adapters preserve
-- exact row locks while avoiding UPDATE rights over business/entitlement rows.
CREATE FUNCTION wms_lock_commerce_merchant(site uuid,actor uuid,region text,merchant integer,product uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF NOT wms_lock_portal(site,actor,region) THEN RETURN false; END IF;
  PERFORM 1 FROM wms_commerce_grants WHERE custody_id=site AND user_id=actor AND can_bind FOR SHARE;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM 1 FROM business_products p JOIN wms_custodies c ON c.id=site AND c.active
    JOIN wms_clients cl ON cl.id=c.client_id AND cl.active AND cl.owner_kind='merchant'
       AND cl.business_id=p.business_id
    WHERE p.id=product AND p.business_id=merchant AND p.is_active AND p.deleted_at IS NULL
       AND p.marketplace_product_id IS NULL FOR UPDATE OF p;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION wms_lock_commerce_merchant(uuid,uuid,text,integer,uuid) FROM PUBLIC;

CREATE FUNCTION wms_lock_commerce_denom(site uuid,actor uuid,region text,merchant integer,product uuid)
RETURNS TABLE(currency_code text,exponent integer)
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF NOT wms_lock_commerce_merchant(site,actor,region,merchant,product) THEN RETURN; END IF;
  RETURN QUERY SELECT p.currency_code::text,m.exponent::integer
    FROM country_packs p JOIN currency_minor_units m ON m.currency_code=p.currency_code
    WHERE p.code=region AND p.status IN ('active','coming_soon') FOR SHARE OF p,m;
END $$;
REVOKE ALL ON FUNCTION wms_lock_commerce_denom(uuid,uuid,text,integer,uuid) FROM PUBLIC;

CREATE FUNCTION wms_lock_commerce_hold(site uuid,actor uuid,region text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF NOT wms_lock_scope(actor,region,site) THEN RETURN false; END IF;
  PERFORM 1 FROM wms_commerce_hold_grants h JOIN wms_dispatch_grants g USING(custody_id,user_id)
    WHERE h.custody_id=site AND h.user_id=actor AND h.can_prepare AND g.can_plan FOR SHARE OF h,g;
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION wms_lock_commerce_hold(uuid,uuid,text) FROM PUBLIC;
