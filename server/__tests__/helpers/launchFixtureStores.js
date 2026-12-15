'use strict';
// D-2201 launch gate: new locations are born paused and cannot become
// active before launch. Fixtures that model stores already operating
// record a launch and then activate them, the same order the
// readiness-gated launch uses.
async function launchFixtureStores(db, restaurantId) {
  await db.query(
    `INSERT INTO restaurant_location_readiness(location_id, restaurant_id, launched_at)
     SELECT id, restaurant_id, NOW() FROM restaurant_locations WHERE restaurant_id = $1
     ON CONFLICT (location_id) DO UPDATE SET launched_at = COALESCE(restaurant_location_readiness.launched_at, NOW())`,
    [restaurantId],
  );
  await db.query("UPDATE restaurant_locations SET status = 'active' WHERE restaurant_id = $1 AND status = 'paused'", [restaurantId]);
}
module.exports = { launchFixtureStores };
