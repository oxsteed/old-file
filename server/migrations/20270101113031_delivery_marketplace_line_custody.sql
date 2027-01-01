-- Pending courier custody cannot overlap legacy supplier line fulfillment.
-- Existing refund, cancellation, and reconciliation remain authorized;
-- only increasing the fulfilled quantity during an active courier is refused.
CREATE OR REPLACE FUNCTION guard_marketplace_active_courier_line()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.fulfilled_quantity > OLD.fulfilled_quantity AND EXISTS (
    SELECT 1 FROM delivery_source_bindings x
    JOIN delivery_jobs j ON j.id=x.delivery_job_id
    WHERE x.source_type='marketplace_suborder' AND x.source_id=OLD.suborder_id AND x.leg='dispatch'
      AND j.status NOT IN ('delivered','cancelled','returned')
  ) THEN
    RAISE EXCEPTION 'Marketplace line has an active local courier leg' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_marketplace_active_courier_line ON marketplace_order_items;
CREATE TRIGGER guard_marketplace_active_courier_line BEFORE UPDATE OF fulfilled_quantity ON marketplace_order_items
FOR EACH ROW EXECUTE FUNCTION guard_marketplace_active_courier_line();
