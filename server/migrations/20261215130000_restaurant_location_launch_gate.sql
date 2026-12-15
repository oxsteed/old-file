-- NEW-1 (D-2201, review follow-up): no restaurant location becomes
-- active before it has launched through the readiness-gated launch.
--
-- 1. The default-store trigger from migration 963 created a new
--    restaurant's first location as 'active'. New first locations are
--    now born 'paused'. The function body is otherwise unchanged.
-- 2. Existing locations predate the gate and are grandfathered with a
--    launched_at stamp, so a legacy paused store can still be reactivated.
--    New inserts are born paused (column default and insert coercion).
-- 3. A database trigger refuses any transition into 'active' for a
--    location with no launched_at, whichever code path writes it
--    (publishing PUT, location PATCH, emergency reopen).
CREATE OR REPLACE FUNCTION restaurant_ensure_default_store(restaurant_key BIGINT) RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE store_key BIGINT;
BEGIN
  IF EXISTS(SELECT 1 FROM restaurant_locations WHERE restaurant_id=restaurant_key) THEN RETURN; END IF;
  INSERT INTO restaurant_locations(restaurant_id,name,address_street,address_city,
    address_state,address_zip,address_country,latitude,longitude,timezone,phone,
    is_primary,status,operating_hours)
  SELECT fr.id,fr.display_name,fr.address_street,fr.address_city,fr.address_state,
    fr.address_zip,COALESCE(fr.address_country,'US'),fr.latitude,fr.longitude,
    COALESCE(NULLIF(fr.timezone,''),'UTC'),fr.phone,TRUE,'paused',COALESCE(fr.operating_hours,'{}'::jsonb)
  FROM food_restaurants fr WHERE fr.id=restaurant_key RETURNING id INTO store_key;
  IF store_key IS NULL THEN RETURN; END IF;
  -- These restaurants previously had no stores. Their legacy records belong
  -- to this sole store. Preserve issued queue numbers when switching scope.
  UPDATE food_orders SET location_id=store_key WHERE restaurant_id=restaurant_key AND location_id IS NULL;
  UPDATE restaurant_pos_payments SET location_id=store_key WHERE restaurant_id=restaurant_key AND location_id IS NULL;
  UPDATE restaurant_pos_shifts SET location_id=store_key WHERE restaurant_id=restaurant_key AND location_id IS NULL;
  UPDATE restaurant_printer_jobs SET location_id=store_key WHERE restaurant_id=restaurant_key AND location_id IS NULL;
  UPDATE restaurant_inventory_items SET location_id=store_key WHERE restaurant_id=restaurant_key AND location_id IS NULL;
  UPDATE restaurant_daily_counters SET location_id=store_key WHERE restaurant_id=restaurant_key AND location_id IS NULL;
END $$;

-- Legacy locations: every location that exists when this migration runs
-- predates the launch gate (or was created paused by the earlier guard
-- and can be launched normally), so each one is grandfathered with a
-- launched_at stamp. Legacy paused stores can then be reactivated.
INSERT INTO restaurant_location_readiness(location_id, restaurant_id, launched_at)
SELECT l.id, l.restaurant_id, NOW() FROM restaurant_locations l JOIN food_restaurants fr ON fr.id = l.restaurant_id
ON CONFLICT (location_id) DO UPDATE
  SET launched_at = COALESCE(restaurant_location_readiness.launched_at, EXCLUDED.launched_at);

-- The column default was 'active'; inserts that omit status are born paused.
ALTER TABLE restaurant_locations ALTER COLUMN status SET DEFAULT 'paused';

CREATE OR REPLACE FUNCTION restaurant_location_require_launch() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'active' AND (TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'active') THEN
    IF TG_OP = 'INSERT' THEN
      NEW.status := 'paused';
      RETURN NEW;
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM restaurant_location_readiness r WHERE r.location_id = NEW.id AND r.launched_at IS NOT NULL
    ) THEN
      RAISE EXCEPTION 'location_launch_required' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS restaurant_location_require_launch ON restaurant_locations;
CREATE TRIGGER restaurant_location_require_launch
  BEFORE INSERT OR UPDATE OF status ON restaurant_locations
  FOR EACH ROW EXECUTE FUNCTION restaurant_location_require_launch();
