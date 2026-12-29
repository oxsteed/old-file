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
