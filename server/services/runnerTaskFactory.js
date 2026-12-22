'use strict';

/**
 * Runner task factory: the single creation path for restaurant_runner_tasks.
 *
 * Before this module three call sites inserted rows independently (manual
 * create, POS delivery, online-order delivery) and their invariants had
 * drifted: the manual path computed the order cash-collection truth for the
 * assignee check but then stored only the request body's flag, the automatic
 * paths omitted location_id and relied on the fill trigger, and only the
 * automatic paths deduped against the one-Delivery-task-per-order unique
 * index, so a manual create for an order that already had a task surfaced a
 * raw unique violation. Every creation now goes through here so status
 * coherence, proof, cash, location and dedupe cannot drift again.
 * Regression gate: __tests__/runnerTaskFactory.test.js asserts no other
 * server module inserts into the table.
 */

const TASK_TYPES = new Set(['Delivery', 'Customer pickup', 'Catering', 'Logistics', 'Supplier return']);
const INITIAL_STATUSES = new Set(['Queued', 'Assigned', 'Ready']);

function normalizeString(value, max) {
  if (value === undefined || value === null) return null;
  const s = String(value).trim();
  return s ? s.slice(0, max) : null;
}

function positiveInt(value) {
  const n = Number.parseInt(value, 10);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * Pure normalization of a creation spec into the stored row shape.
 * Cash truth: an unpaid order always requires collection, whatever the
 * caller asked for; an explicit request can only add collection, never
 * remove the order's. Delivery always requires proof.
 */
function normalizeRunnerTaskSpec(spec = {}) {
  const taskType = TASK_TYPES.has(spec.taskType) ? spec.taskType : 'Delivery';
  const assignedTo = spec.assignedTo || null;
  let status = INITIAL_STATUSES.has(spec.status) ? spec.status : (assignedTo ? 'Assigned' : 'Queued');
  if (status === 'Assigned' && !assignedTo) status = 'Queued';
  if (status === 'Queued' && assignedTo) status = 'Assigned';
  return {
    restaurantId: positiveInt(spec.restaurantId),
    locationId: positiveInt(spec.locationId),
    foodOrderId: positiveInt(spec.foodOrderId),
    orderReference: normalizeString(spec.orderReference, 80),
    stopName: normalizeString(spec.stopName, 200),
    taskType,
    status,
    routeWindow: normalizeString(spec.routeWindow, 80),
    customerContactRule: normalizeString(spec.customerContactRule, 2000),
    requiresProof: taskType === 'Delivery' ? true : Boolean(spec.requiresProof),
    cashCollectionRequired: Boolean(spec.cashCollectionRequired)
      || spec.orderPaymentStatus === 'unpaid',
    notes: normalizeString(spec.notes, 2000),
    assignedTo,
    createdBy: spec.createdBy || null,
  };
}

async function lockDeliveryTaskSlot(client, restaurantId, foodOrderId) {
  await client.query(
    'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
    [`runner-task:${restaurantId}:${foodOrderId}`]
  );
  const { rows: [existing] } = await client.query(
    `SELECT * FROM restaurant_runner_tasks
      WHERE restaurant_id = $1 AND food_order_id = $2 AND task_type = 'Delivery'
      ORDER BY created_at DESC LIMIT 1`,
    [restaurantId, foodOrderId]
  );
  return existing || null;
}

/**
 * Insert one task. `client` must be a transaction client when the spec is a
 * Delivery task for an order, so the advisory lock and the dedupe check hold
 * until commit. With `dedupe: 'return'` an existing Delivery task for the
 * order is returned as-is (automatic creation); with `dedupe: 'conflict'`
 * (manual creation) a coded runner_task_exists error is thrown instead of
 * silently dropping the manager's assignment choices.
 * `returning` defaults to '*'; callers may pass a column list.
 */
async function createRunnerTask(client, spec, { dedupe = 'conflict', returning = '*' } = {}) {
  const row = normalizeRunnerTaskSpec(spec);
  if (row.taskType === 'Delivery' && row.foodOrderId) {
    const existing = await lockDeliveryTaskSlot(client, row.restaurantId, row.foodOrderId);
    if (existing) {
      if (dedupe === 'return') return existing;
      const err = new Error('A delivery runner task already exists for this order');
      err.code = 'runner_task_exists';
      err.existingTaskId = existing.id;
      throw err;
    }
  }
  const { rows: [task] } = await client.query(
    `INSERT INTO restaurant_runner_tasks
       (restaurant_id, location_id, food_order_id, order_reference, stop_name, task_type, status,
        route_window, customer_contact_rule, requires_proof, cash_collection_required,
        notes, assigned_to, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
     RETURNING ${returning}`,
    [
      row.restaurantId, row.locationId, row.foodOrderId, row.orderReference,
      row.stopName, row.taskType, row.status, row.routeWindow,
      row.customerContactRule, row.requiresProof, row.cashCollectionRequired,
      row.notes, row.assignedTo, row.createdBy,
    ]
  );
  return task;
}

/**
 * Automatic Delivery task for an order (POS and online ordering share this).
 * Returns null for non-delivery orders, the existing task when one is
 * already there, otherwise the newly created Queued task. Location comes
 * from the order explicitly instead of relying on the fill trigger.
 */
async function ensureDeliveryTaskForOrder(client, { order, deliveryAddress, createdBy }) {
  if (!order || order.fulfillment_type !== 'delivery') return null;
  const stopName = [deliveryAddress?.line1, deliveryAddress?.city].filter(Boolean).join(', ')
    || order.guest_name
    || 'Delivery stop';
  return createRunnerTask(client, {
    restaurantId: order.restaurant_id,
    locationId: order.location_id,
    foodOrderId: order.id,
    orderReference: `#${order.queue_number}`,
    stopName,
    taskType: 'Delivery',
    status: 'Queued',
    routeWindow: 'ASAP',
    customerContactRule: deliveryAddress?.instructions || 'Deliver to customer address on file.',
    requiresProof: true,
    orderPaymentStatus: order.payment_status,
    createdBy,
  }, { dedupe: 'return' });
}

module.exports = {
  TASK_TYPES,
  INITIAL_STATUSES,
  normalizeRunnerTaskSpec,
  createRunnerTask,
  ensureDeliveryTaskForOrder,
};
