-- G8 S1 (item 376): unify delivery fee/radius on the canonical columns
-- delivery_fee_cents and delivery_radius_meters. Legacy values that only
-- exist in settings JSON or service_area_radius_meters are copied into
-- the canonical columns; mirrors are then synced so every reader agrees.
-- Additive/backfill only: no column is dropped and no fee amount changes
-- for a restaurant whose canonical value was already set.

-- Legacy settings fee into the canonical column where the column is unset.
UPDATE food_restaurants
   SET delivery_fee_cents = (settings->>'deliveryFeeCents')::int
 WHERE COALESCE(delivery_fee_cents, 0) = 0
   AND settings->>'deliveryFeeCents' ~ '^[0-9]+$'
   AND (settings->>'deliveryFeeCents')::int > 0;

UPDATE food_restaurants
   SET delivery_fee_cents = (settings->>'delivery_fee_cents')::int
 WHERE COALESCE(delivery_fee_cents, 0) = 0
   AND settings->>'delivery_fee_cents' ~ '^[0-9]+$'
   AND (settings->>'delivery_fee_cents')::int > 0;

-- Legacy service-area radius into the canonical delivery radius.
UPDATE food_restaurants
   SET delivery_radius_meters = service_area_radius_meters
 WHERE COALESCE(delivery_radius_meters, 0) = 0
   AND COALESCE(service_area_radius_meters, 0) > 0;

-- Sync the legacy mirrors from canonical so older readers agree.
UPDATE food_restaurants
   SET service_area_radius_meters = delivery_radius_meters
 WHERE COALESCE(delivery_radius_meters, 0) > 0
   AND service_area_radius_meters IS DISTINCT FROM delivery_radius_meters;

UPDATE food_restaurants
   SET settings = COALESCE(settings, '{}'::jsonb)
                  || jsonb_build_object('deliveryFeeCents', COALESCE(delivery_fee_cents, 0))
 WHERE settings->>'deliveryFeeCents' IS DISTINCT FROM COALESCE(delivery_fee_cents, 0)::text;
