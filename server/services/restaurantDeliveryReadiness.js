'use strict';

// The ready order is only no longer a kitchen-late alert when the food is
// actually handed off or a runner has accepted custody responsibility.
function awaitingRunnerSql(alias) {
  if (!['o','fo'].includes(alias)) throw new Error('Unsupported order alias');
  return `(${alias}.status = 'ready' AND ${alias}.fulfillment_type = 'delivery'
    AND ${alias}.handed_off_at IS NULL AND NOT EXISTS (
      SELECT 1 FROM restaurant_runner_tasks rt
       WHERE rt.food_order_id = ${alias}.id AND rt.restaurant_id = ${alias}.restaurant_id
         AND rt.location_id IS NOT DISTINCT FROM ${alias}.location_id
         AND rt.task_type = 'Delivery'
         AND rt.assigned_to IS NOT NULL
         AND rt.status IN ('Assigned','Ready','Picked up','En route','Issue')
    ) AND NOT EXISTS (
      SELECT 1 FROM delivery_source_bindings x JOIN delivery_jobs j ON j.id=x.delivery_job_id
       WHERE x.source_type='restaurant_order' AND x.source_id=${alias}.id AND x.leg='dispatch'
         AND (j.helper_user_id IS NOT NULL OR j.internal_driver_user_id IS NOT NULL)
         AND j.status IN ('assigned','picked_up','in_transit')
    ))`;
}
function lateOrderSql(alias) {
  return `(${alias}.status IN ('received','accepted','preparing') OR ${awaitingRunnerSql(alias)})`;
}
module.exports = { awaitingRunnerSql, lateOrderSql };
