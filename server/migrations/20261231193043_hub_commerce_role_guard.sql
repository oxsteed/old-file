-- PostgreSQL evaluates trigger WHEN as the calling role. Keep private Hub
-- permit functions private by moving their checks into existing pinned
-- SECURITY DEFINER guard bodies; preserve the canonical fallback guards.
CREATE OR REPLACE FUNCTION wms_guard_commerce_hold_step() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE hold wms_commerce_order_holds%ROWTYPE;
BEGIN
  IF hub_marketplace_dispatch_permitted(NEW.custody_id,NEW.command_id,NEW.order_id,CASE NEW.phase WHEN 'packed' THEN 'pack' WHEN 'staged' THEN 'stage' WHEN 'shipped' THEN 'ship' END) THEN RETURN NEW; END IF;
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
DROP TRIGGER wms_commerce_hold_step_guard ON wms_out_steps;
CREATE TRIGGER wms_commerce_hold_step_guard BEFORE INSERT ON wms_out_steps FOR EACH ROW EXECUTE FUNCTION wms_guard_commerce_hold_step();
CREATE OR REPLACE FUNCTION wms_guard_commerce_hold_movement() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE item uuid; hold wms_commerce_order_holds%ROWTYPE; task wms_pick_tasks%ROWTYPE;
BEGIN
  IF hub_marketplace_task_permitted(NEW.custody_id,NEW.command_id,NEW.task_id,NEW.kind) THEN RETURN NEW; END IF;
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
DROP TRIGGER wms_commerce_hold_move_guard ON wms_movements;
CREATE TRIGGER wms_commerce_hold_move_guard BEFORE INSERT ON wms_movements FOR EACH ROW WHEN(NEW.kind IN ('reserve','unreserve','pick','pack','stage','ship')) EXECUTE FUNCTION wms_guard_commerce_hold_movement();
REVOKE ALL ON FUNCTION wms_guard_commerce_hold_step(),wms_guard_commerce_hold_movement() FROM PUBLIC;
