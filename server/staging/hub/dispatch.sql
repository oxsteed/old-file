-- Only for the isolated integration schema, after workflow.sql. Preserve
-- every standard WMS task/scan/count/position constraint. The staged
-- commercial fence still applies unless this exact command has authority.
BEGIN;
CREATE FUNCTION hub_dispatch_permitted(site uuid, cmd uuid, manifest uuid, action text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS (
   SELECT FROM hub_dispatch d
   JOIN wms_operations op ON op.id=d.command_id AND op.custody_id=d.custody_id
      AND op.actor_id=d.actor_id AND op.kind='out_'||d.kind
   JOIN hub_orders o ON o.id=d.order_id AND o.custody_id=d.custody_id
   JOIN hub_sites s ON s.custody_id=o.custody_id AND s.enabled
   JOIN wms_commerce_order_holds h ON h.custody_id=o.custody_id AND h.order_id=o.hold_id
     AND h.offer_id=o.offer_id AND h.units=o.units
   JOIN wms_commerce_offers v ON v.id=h.offer_id AND v.currency='HTG' AND v.decimals=2
     AND v.unit_minor=o.unit_minor AND v.actor_id=o.merchant_id
   WHERE d.command_id=cmd AND d.custody_id=site AND o.hold_id=manifest AND d.kind=action
     AND ((action='cancel' AND o.state IN ('reserved','funded')) OR (
       (action='pick' AND o.state IN ('funded','picking') OR action='pack' AND o.state='picked'
        OR action='stage' AND o.state='packed' OR action='ship' AND o.state='staged')
       AND EXISTS(SELECT FROM hub_transfers t WHERE t.custody_id=site AND t.reference_id=o.id
          AND t.kind='capture' AND t.from_user=o.buyer_id AND t.to_user IS NULL AND t.amount_minor=o.gross_minor)
       AND NOT EXISTS(SELECT FROM hub_transfers t WHERE t.custody_id=site AND t.reference_id=o.id
          AND t.kind IN ('refund','earning','reversal'))
     ))
 )
$$;
CREATE FUNCTION hub_task_permitted(site uuid, cmd uuid, task uuid, action text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT EXISTS(SELECT FROM wms_pick_tasks t WHERE t.id=task AND t.custody_id=site
    AND hub_dispatch_permitted(site,cmd,t.order_id,action))
$$;
CREATE FUNCTION hub_check_cancel() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF EXISTS(SELECT FROM hub_orders WHERE hold_id=NEW.order_id)
    AND NOT hub_dispatch_permitted(NEW.custody_id,NEW.command_id,NEW.order_id,'cancel')
 THEN RAISE EXCEPTION 'use Hub cancellation' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hub_cancel_guard BEFORE INSERT ON wms_out_steps FOR EACH ROW
 WHEN (NEW.phase='cancelled') EXECUTE FUNCTION hub_check_cancel();
DROP TRIGGER wms_commerce_hold_step_guard ON wms_out_steps;
CREATE TRIGGER wms_commerce_hold_step_guard BEFORE INSERT ON wms_out_steps FOR EACH ROW
 WHEN (NOT hub_dispatch_permitted(NEW.custody_id,NEW.command_id,NEW.order_id,
    CASE NEW.phase WHEN 'packed' THEN 'pack' WHEN 'staged' THEN 'stage' WHEN 'shipped' THEN 'ship' END))
 EXECUTE FUNCTION wms_guard_commerce_hold_step();
DROP TRIGGER wms_commerce_hold_move_guard ON wms_movements;
CREATE TRIGGER wms_commerce_hold_move_guard BEFORE INSERT ON wms_movements FOR EACH ROW
 WHEN (NEW.kind IN ('reserve','unreserve','pick','pack','stage','ship')
    AND NOT hub_task_permitted(NEW.custody_id,NEW.command_id,NEW.task_id,NEW.kind))
 EXECUTE FUNCTION wms_guard_commerce_hold_movement();
REVOKE ALL ON FUNCTION hub_check_cancel(),hub_dispatch_permitted(uuid,uuid,uuid,text),
   hub_task_permitted(uuid,uuid,uuid,text) FROM PUBLIC;
COMMIT;
