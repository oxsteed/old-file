-- Link explicitly accepted, separately funded local courier jobs to a source.
-- No customer addresses, contact data or financial amounts are duplicated here.
ALTER TABLE delivery_jobs ADD COLUMN IF NOT EXISTS source_binding_required BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS delivery_source_bindings (
  delivery_job_id BIGINT PRIMARY KEY REFERENCES delivery_jobs(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL,
  source_id BIGINT NOT NULL CHECK (source_id > 0),
  leg TEXT NOT NULL,
  bound_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (source_type, source_id, leg),
  CHECK ((source_type='marketplace_suborder' AND leg='dispatch') OR
         (source_type='tool_booking' AND leg IN ('outbound','return')))
);

-- Existing whole-order shipping writer must not race an active source
-- courier leg, otherwise the same goods could be handed out twice.
CREATE OR REPLACE FUNCTION guard_marketplace_active_courier_leg()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.shipped_at IS DISTINCT FROM OLD.shipped_at OR NEW.tracking_number IS DISTINCT FROM OLD.tracking_number OR (NEW.status='processing' AND OLD.status IS DISTINCT FROM NEW.status))
    AND EXISTS (
       SELECT 1 FROM marketplace_suborders s
       JOIN delivery_source_bindings x ON x.source_type='marketplace_suborder' AND x.source_id=s.id AND x.leg='dispatch'
       JOIN delivery_jobs j ON j.id=x.delivery_job_id
       WHERE s.order_id=OLD.id AND j.status NOT IN ('delivered','cancelled','returned')
    ) THEN
    RAISE EXCEPTION 'Marketplace order has an active local courier leg' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS guard_marketplace_active_courier_leg ON marketplace_orders;
CREATE TRIGGER guard_marketplace_active_courier_leg BEFORE UPDATE OF shipped_at,tracking_number,status ON marketplace_orders
FOR EACH ROW EXECUTE FUNCTION guard_marketplace_active_courier_leg();
