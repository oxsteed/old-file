-- Distinguish system expiry compensation from an operator's withdrawal.
-- The HTTP WMS input vocabulary remains unchanged; this reason is reserved
-- for the fenced expiry worker under the existing dispatch permit/ledger guards.
ALTER TABLE wms_out_steps DROP CONSTRAINT wms_out_steps_reason_check;
ALTER TABLE wms_out_steps ADD CONSTRAINT wms_out_steps_reason_check
 CHECK(reason IN ('duplicate','withdrawn','shortage','hub_expired'));
CREATE INDEX hub_marketplace_expiry_candidates ON hub_marketplace_orders(expires_at,id)
 WHERE state IN('allocated','funds_held') AND shipment_id IS NULL;
CREATE FUNCTION hub_guard_system_expiry() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM hub_marketplace_orders o
 JOIN hub_marketplace_dispatch_permits p ON p.order_id=o.id AND p.id=NEW.command_id
 WHERE o.wms_order_id=NEW.order_id AND o.custody_id=NEW.custody_id
 AND o.state IN('allocated','funds_held') AND o.expires_at<=clock_timestamp()
 AND o.shipment_id IS NULL AND p.action='cancel' AND p.actor_id=o.allocation_actor_id
 AND NOT EXISTS(SELECT 1 FROM hub_marketplace_dispatch_permits other WHERE other.order_id=o.id AND other.id<>p.id)
 AND NOT EXISTS(SELECT 1 FROM hub_financial_orders f JOIN oxsteed_credit_holds h ON h.id=f.hold_id
 WHERE f.order_id=o.id AND f.state='held' AND h.status='active' AND h.expires_at>clock_timestamp()))
 THEN RAISE EXCEPTION 'unsafe Hub system expiry' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER hub_guard_system_expiry BEFORE INSERT ON wms_out_steps
 FOR EACH ROW WHEN(NEW.reason='hub_expired') EXECUTE FUNCTION hub_guard_system_expiry();
REVOKE ALL ON FUNCTION hub_guard_system_expiry() FROM PUBLIC;
