'use strict';

// Scope only current participants with an assigned courier or actual parcel
// custody. Unassigned local requests, undropped parcels, terminal history,
// unrelated station ownership and former drivers do not block rights.
const CHECKS = Object.freeze([
  Object.freeze({
    code: 'active_delivery_custody',
    table: 'delivery_jobs',
    predicate: `FROM delivery_jobs
      WHERE (customer_user_id=$1 OR helper_user_id=$1 OR internal_driver_user_id=$1)
        AND (status::text IN ('assigned','picked_up','in_transit')
          OR (status::text='failed' AND picked_up_at IS NOT NULL AND returned_at IS NULL))`,
  }),
  Object.freeze({
    code: 'active_parcel_custody',
    table: 'logistics_shipments',
    predicate: `FROM logistics_shipments
      WHERE (sender_user_id=$1 OR recipient_user_id=$1 OR driver_user_id=$1)
        AND status IN ('dropped_off','in_transit','at_dest_station','out_for_delivery','exception')`,
  }),
]);
const isCustodyBlocker = code => CHECKS.some(check => check.code === code);
module.exports = { CHECKS, isCustodyBlocker };
