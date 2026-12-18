'use strict';

const pool = require('../db');
const logger = require('../utils/logger');
const { AppError } = require('../middleware/errorHandler');
const { resolveRestaurantAccess } = require('../services/scopeModel');
const permissionsService = require('../services/permissionsService');
const { withTransaction } = require('../utils/transaction');
const socketService = require('../services/socketService');
const smsNotificationService = require('../services/smsNotificationService');
const { consumeInventoryForOrder } = require('../services/restaurantInventoryOrderService');
const { getLocationScope } = require('../services/restaurantLocationAccessService');
const runnerContract = require('../services/runnerJobContract');
const runnerDispatch = require('../services/runnerDispatch');

// P2-8-F08: the per-type order_shipped SMS had zero callers. A runner picking
// up a delivery food order is the food-order analog of "shipped".
// Fire-and-forget; opt-in checks and rate limits live in the service.
async function notifyOrderPickedUpSms(foodOrderId) {
  try {
    const { rows } = await pool.query(
      `SELECT customer_id FROM food_orders WHERE id = $1`,
      [foodOrderId]
    );
    const customerId = rows[0]?.customer_id;
    if (!customerId) return;
    smsNotificationService.sendOrderShippedSMS(customerId, foodOrderId);
  } catch (err) {
    logger.warn('order picked-up SMS failed (non-blocking)', { error: err && err.message, foodOrderId });
  }
}

function emitDeliveryHandoff(restaurantId, order) {
  if (!order) return;
  try {
    socketService.broadcastToRestaurantDisplay(restaurantId, 'food:display:changed', {
      restaurantId: String(restaurantId),
      queueNumber: order.queue_number ?? null,
      status: order.status,
    });
  } catch (_) {
    // Polling remains the fallback when realtime delivery is unavailable.
  }
}

function parsePositiveInt(value) {
  const n = Number.parseInt(value, 10);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function normalizeString(value, max = 255) {
  if (value === undefined || value === null) return null;
  const s = String(value).trim();
  if (!s) return null;
  return s.slice(0, max);
}

function asBool(value, fallback = false) {
  if (value === undefined || value === null) return fallback;
  if (typeof value === 'boolean') return value;
  if (value === 'true' || value === '1' || value === 1) return true;
  if (value === 'false' || value === '0' || value === 0) return false;
  return fallback;
}

function resolveTaskLocation(locationScope, value) {
  const locationId = parsePositiveInt(value);
  if (!locationId) return null;
  if (locationScope?.mode === 'assigned' && !locationScope.location_ids.includes(locationId)) {
    throw new AppError('You do not have access to this store', 403, 'location_scope_forbidden');
  }
  return locationId;
}

// Delivery proof must be an attested method, not an arbitrary string. The
// runner page posts `method` (older clients post `proof_type`); both are
// accepted and normalized to the allowlist.
const RUNNER_PROOF_METHODS = new Set(['photo', 'signature', 'customer_name', 'delivery', 'note']);

function normalizeProofMethod(value) {
  const raw = normalizeString(value, 40);
  if (!raw) return null;
  const canonical = raw.toLowerCase().replace(/[\s-]+/g, '_');
  return RUNNER_PROOF_METHODS.has(canonical) ? canonical : null;
}

function parseAmount(value, field = 'amount') {
  if (value === undefined || value === null || value === '') return 0;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) {
    throw new AppError('Validation failed', 400, 'validation_failed', { [field]: 'Must be a non-negative number' });
  }
  return Math.round(n * 100) / 100;
}

const TASK_TYPES = new Set(['Delivery', 'Customer pickup', 'Catering', 'Logistics', 'Supplier return']);
const TASK_STATUSES = new Set(runnerContract.TASK_STATUSES);
const TASK_INITIAL_STATUSES = new Set(['Queued', 'Assigned', 'Ready']);
// D-2296: single shared state machine (runnerJobContract).
const TASK_TRANSITIONS = runnerContract.TASK_TRANSITIONS;

// M14: runner-driven order completion must respect the same transition map as
// the generic status endpoint — only 'En route' may move to 'Completed'.
// Exported so completeRunnerHandoff enforces the identical rule.
function assertLegalRunnerCompletion(currentStatus) {
  if (!TASK_TRANSITIONS[currentStatus]?.has('Completed')) {
    throw new AppError(
      `Runner task cannot move from ${currentStatus} to Completed`,
      409,
      'illegal_runner_status_transition'
    );
  }
}

// M14: an order the customer pays online (pay_now) must actually be paid
// before a runner handoff can mark it completed. Cash/pay-later orders are
// settled at handoff by design and are unaffected.
function assertFoodOrderPaidForHandoff(order) {
  const paymentMode = order?.metadata?.paymentMode || order?.metadata?.payment_mode || null;
  // All prepaid modes must be paid before handoff. COD is the only exception.
  const prepaidModes = ['pay_now', 'oxsteed_credit', 'wallet_credit', 'wallet'];
  if (prepaidModes.includes(paymentMode) && order.payment_status !== 'paid') {
    throw new AppError(
      'This order has not been paid yet and cannot be completed',
      409,
      'order_unpaid'
    );
  }
}

exports.TASK_TRANSITIONS = TASK_TRANSITIONS;
exports.assertLegalRunnerCompletion = assertLegalRunnerCompletion;
exports.assertFoodOrderPaidForHandoff = assertFoodOrderPaidForHandoff;
// P2-4-F07: shared with the handoff path in restaurantAppFlowController so
// both proof gates validate against the same method allowlist.
exports.normalizeProofMethod = normalizeProofMethod;
exports.RUNNER_PROOF_METHODS = RUNNER_PROOF_METHODS;

// Canonical restaurant access gate (analytics scope model, Phase 1 Item 6).
// The fast-fail `!restaurantId` guard is preserved here (not inside the
// shared gate) so invalid ids keep this module's exact 404 behavior.
async function requireRestaurantAccess(userId, restaurantId) {
  if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
  return resolveRestaurantAccess(userId, restaurantId);
}

// S-08: manage gates resolve through the permission catalog (role defaults
// + per-membership overrides) via permissionsService, the single resolver.
// MANAGE_PERMISSION_CODES reproduces the previous owner/manager-only gate
// for members without overrides; deny overrides now take effect here too.
const MANAGE_PERMISSION_CODES = ['runner.manage'];

async function assertManage(restaurant, userId) {
  const allowed = await permissionsService.hasRestaurantPermission(restaurant, userId, MANAGE_PERMISSION_CODES);
  if (!allowed) {
    throw new AppError('You do not have permission to manage this restaurant', 403, 'forbidden');
  }
}

// D-2296: one permission gate for runner work, same codes offers/claim use.
const RUNNER_WORK_CODES = ['runner.update', 'runner.manage', 'orders.manage'];
async function assertRunnerWork(restaurant, userId) {
  if (restaurant.effective_role === 'owner') return;
  const allowed = await permissionsService.hasRestaurantPermission(restaurant, userId, RUNNER_WORK_CODES);
  if (!allowed) {
    throw new AppError('You do not have permission to work runner tasks', 403, 'forbidden');
  }
}

async function assertTask(restaurantId, taskId, locationScope = null) {
  const locationPredicate = locationScope?.mode === 'assigned'
    ? ' AND location_id = ANY($3::bigint[])'
    : '';
  const params = [restaurantId, taskId];
  if (locationScope?.mode === 'assigned') params.push(locationScope.location_ids);
  const { rows } = await pool.query(
    `SELECT * FROM restaurant_runner_tasks WHERE restaurant_id = $1 AND id = $2${locationPredicate}`,
    params
  );
  const task = rows[0];
  if (!task) throw new AppError('Runner task not found', 404, 'runner_task_not_found');
  return task;
}

async function assertTaskActor(restaurant, task, userId) {
  if (await permissionsService.hasRestaurantPermission(restaurant, userId, MANAGE_PERMISSION_CODES)) return true;
  if (!task.assigned_to || String(task.assigned_to) !== String(userId)) {
    throw new AppError('This runner task is assigned to another user', 403, 'runner_task_not_assigned');
  }
  return false;
}

exports.getDashboard = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertRunnerWork(restaurant, req.user.id);
    const canManage = await permissionsService.hasRestaurantPermission(restaurant, req.user.id, MANAGE_PERMISSION_CODES);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    // Non-managers only see their own tasks and their own artifacts.
    const taskClauses = ['t.restaurant_id = $1'];
    const taskParams = [restaurantId];
    if (!canManage) {
      taskParams.push(req.user.id);
      taskClauses.push(`t.assigned_to = $${taskParams.length}`);
    }
    if (locationScope.mode === 'assigned') {
      taskParams.push(locationScope.location_ids);
      taskClauses.push(`t.location_id = ANY($${taskParams.length}::bigint[])`);
    }
    const taskScope = taskClauses.join(' AND ');
    const artifactParams = [restaurantId];
    let artifactScope = '';
    if (locationScope.mode === 'assigned') {
      artifactParams.push(locationScope.location_ids);
      artifactScope += ` AND t.location_id = ANY($${artifactParams.length}::bigint[])`;
    }
    if (!canManage) {
      artifactParams.push(req.user.id);
      artifactScope += ` AND t.assigned_to = $${artifactParams.length}`;
    }

    const [{ rows: taskRows }, { rows: contactRules }, { rows: proofs }, { rows: issues }, { rows: paymentNotes }, { rows: [restaurantRow] }] = await Promise.all([
      pool.query(
        `SELECT ${runnerContract.RUNNER_TASK_SELECT}
           FROM restaurant_runner_tasks t
           ${runnerContract.RUNNER_TASK_JOINS}
          WHERE ${taskScope}
          ORDER BY
            CASE t.status
              WHEN 'Ready' THEN 0
              WHEN 'Assigned' THEN 1
              WHEN 'Queued' THEN 2
              WHEN 'Picked up' THEN 3
              WHEN 'En route' THEN 4
              WHEN 'Issue' THEN 5
              WHEN 'Completed' THEN 6
              ELSE 7
            END,
            t.created_at DESC
          LIMIT 200`,
        taskParams
      ),
      pool.query(
        `SELECT id, title, detail, sort_order FROM restaurant_runner_contact_rules
          WHERE restaurant_id = $1 AND is_active = TRUE
          ORDER BY sort_order ASC, id ASC`,
        [restaurantId]
      ),
      pool.query(
        `SELECT p.id, p.task_id, p.method, p.note, p.created_by, p.created_at, t.order_reference, t.stop_name
           FROM restaurant_runner_proofs p
           JOIN restaurant_runner_tasks t ON t.id = p.task_id
          WHERE p.restaurant_id = $1${artifactScope}
          ORDER BY p.created_at DESC
          LIMIT 50`,
        artifactParams
      ),
      pool.query(
        `SELECT i.id, i.task_id, i.severity, i.note, i.created_by, i.created_at, i.issue_type, i.owner_user_id, i.resolved_at, t.order_reference, t.stop_name
           FROM restaurant_runner_issue_reports i
           JOIN restaurant_runner_tasks t ON t.id = i.task_id
          WHERE i.restaurant_id = $1${artifactScope}
          ORDER BY i.created_at DESC
          LIMIT 50`,
        artifactParams
      ),
      pool.query(
        `SELECT p.id, p.task_id, p.amount, p.note, p.created_by, p.created_at, t.order_reference
           FROM restaurant_runner_payment_notes p
           JOIN restaurant_runner_tasks t ON t.id = p.task_id
          WHERE p.restaurant_id = $1${artifactScope}
          ORDER BY p.created_at DESC
          LIMIT 50`,
        artifactParams
      ),
      pool.query(
        `SELECT id, display_name AS name, currency_code, timezone
           FROM food_restaurants WHERE id = $1`,
        [restaurantId]
      ),
    ]);

    const tasks = taskRows.map((row) => runnerContract.projectRunnerTask(row, {
      canManage, userId: req.user.id, revealAddress: true,
    }));
    res.json({
      tasks,
      contactRules,
      proofs,
      issues,
      paymentNotes,
      restaurant: restaurantRow || null,
      viewer: { user_id: req.user.id, can_manage: canManage },
    });
  } catch (err) {
    next(err);
  }
};

exports.createTask = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertManage(restaurant, req.user.id);
    const locationScope = await getLocationScope(restaurant, req.user.id);

    const orderReference = normalizeString(req.body.orderReference, 80);
    const stopName = normalizeString(req.body.stopName, 200);
    if (!orderReference || !stopName) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        orderReference: 'Order reference is required',
        stopName: 'Stop name is required',
      });
    }
    const taskType = TASK_TYPES.has(req.body.taskType) ? req.body.taskType : 'Delivery';
    const foodOrderId = parsePositiveInt(req.body.foodOrderId);
    const assignedTo = req.body.assignedTo || null;
    const requestedLocationId = resolveTaskLocation(locationScope, req.body.locationId);
    let taskLocationId = requestedLocationId;
    if (foodOrderId) {
      const { rows: [order] } = await pool.query(
        `SELECT id, fulfillment_type, location_id FROM food_orders WHERE id = $1 AND restaurant_id = $2`,
        [foodOrderId, restaurantId]
      );
      if (!order) throw new AppError('Order not found', 404, 'order_not_found');
      if (taskType === 'Delivery' && order.fulfillment_type !== 'delivery') {
        throw new AppError('Delivery tasks must reference a delivery order', 409, 'runner_order_not_delivery');
      }
      if (requestedLocationId && order.location_id && requestedLocationId !== Number(order.location_id)) {
        throw new AppError('The runner task store must match the order store', 409, 'location_scope_conflict');
      }
      taskLocationId = resolveTaskLocation(locationScope, order.location_id || requestedLocationId);
    }
    if (locationScope.mode === 'assigned') {
      if (!taskLocationId && locationScope.location_ids.length === 1) taskLocationId = locationScope.location_ids[0];
      if (!taskLocationId) {
        throw new AppError('A store is required when creating a runner task', 400, 'invalid_location_id');
      }
    }
    if (assignedTo) {
      try {
        await requireRestaurantAccess(assignedTo, restaurantId);
      } catch (err) {
        throw new AppError('Validation failed', 400, 'validation_failed', {
          assignedTo: 'Assigned runner must be active at this restaurant',
        });
      }
    }
    if (req.body.status && !TASK_INITIAL_STATUSES.has(req.body.status)) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        status: 'A new runner task must start as Queued, Assigned, or Ready',
      });
    }
    let status = TASK_INITIAL_STATUSES.has(req.body.status) ? req.body.status : (assignedTo ? 'Assigned' : 'Queued');
    if (status === 'Assigned' && !assignedTo) status = 'Queued';
    if (status === 'Queued' && assignedTo) status = 'Assigned';

    const { rows: [task] } = await pool.query(
      `INSERT INTO restaurant_runner_tasks
         (restaurant_id, location_id, food_order_id, order_reference, stop_name, task_type, status,
          route_window, customer_contact_rule, requires_proof, cash_collection_required,
          notes, assigned_to, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
       RETURNING ${runnerContract.TASK_SUMMARY_RETURNING}`,
      [
        restaurantId,
        taskLocationId,
        foodOrderId,
        orderReference,
        stopName,
        taskType,
        status,
        normalizeString(req.body.routeWindow, 80),
        normalizeString(req.body.customerContactRule, 2000),
        taskType === 'Delivery' ? true : asBool(req.body.requiresProof),
        asBool(req.body.cashCollectionRequired),
        normalizeString(req.body.notes, 2000),
        assignedTo,
        req.user.id,
      ]
    );
    res.status(201).json({ task: runnerContract.projectRunnerTaskSummary(task, { canManage: true, userId: req.user.id }) });
  } catch (err) {
    next(err);
  }
};

exports.createContactRule = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertManage(restaurant, req.user.id);

    const title = normalizeString(req.body.title, 160);
    const detail = normalizeString(req.body.detail, 2000);
    if (!title || !detail) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        title: 'Title is required',
        detail: 'Detail is required',
      });
    }

    const { rows: [rule] } = await pool.query(
      `INSERT INTO restaurant_runner_contact_rules
         (restaurant_id, title, detail, sort_order, created_by)
       VALUES ($1,$2,$3,$4,$5)
       RETURNING id, title, detail, sort_order`,
      [restaurantId, title, detail, Number.parseInt(req.body.sortOrder, 10) || 0, req.user.id]
    );
    res.status(201).json({ contactRule: rule });
  } catch (err) {
    next(err);
  }
};

exports.updateTaskStatus = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const taskId = parsePositiveInt(req.params.taskId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertRunnerWork(restaurant, req.user.id);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const currentTask = await assertTask(restaurantId, taskId, locationScope);
    await assertTaskActor(restaurant, currentTask, req.user.id);

    const status = TASK_STATUSES.has(req.body.status) ? req.body.status : null;
    if (!status) {
      throw new AppError('Validation failed', 400, 'validation_failed', { status: 'Unsupported status' });
    }
    if (status !== currentTask.status && !TASK_TRANSITIONS[currentTask.status]?.has(status)) {
      throw new AppError(
        `Runner task cannot move from ${currentTask.status} to ${status}`,
        409,
        'illegal_runner_status_transition',
        { current_status: currentTask.status, allowed_actions: runnerContract.allowedActions(currentTask, { canManage: await permissionsService.hasRestaurantPermission(restaurant, req.user.id, MANAGE_PERMISSION_CODES), userId: req.user.id }) }
      );
    }
    const result = await withTransaction(pool, async (client) => {
      const lockLocationPredicate = locationScope.mode === 'assigned'
        ? ' AND location_id = ANY($3::bigint[])'
        : '';
      const lockParams = [restaurantId, taskId];
      if (locationScope.mode === 'assigned') lockParams.push(locationScope.location_ids);
      const { rows: [lockedTask] } = await client.query(
        `SELECT *
           FROM restaurant_runner_tasks
          WHERE restaurant_id = $1 AND id = $2${lockLocationPredicate}
          FOR UPDATE`,
        lockParams
      );
      if (!lockedTask) throw new AppError('Runner task not found', 404, 'runner_task_not_found');
      await assertTaskActor(restaurant, lockedTask, req.user.id);
      if (status !== lockedTask.status && !TASK_TRANSITIONS[lockedTask.status]?.has(status)) {
        throw new AppError(
          `Runner task cannot move from ${lockedTask.status} to ${status}`,
          409,
          'illegal_runner_status_transition'
        );
      }
      if (status === 'Completed' && lockedTask.requires_proof) {
        const { rows: [proof] } = await client.query(
          `SELECT 1 FROM restaurant_runner_proofs WHERE restaurant_id = $1 AND task_id = $2 LIMIT 1`,
          [restaurantId, taskId]
        );
        if (!proof) throw new AppError('Handoff proof is required before completion', 409, 'runner_proof_required');
      }

      const { rows: [task] } = await client.query(
        `UPDATE restaurant_runner_tasks
            SET status = $1::varchar,
                picked_up_at = CASE WHEN $1::varchar = 'Picked up' AND picked_up_at IS NULL THEN NOW() ELSE picked_up_at END,
                completed_at = CASE WHEN $1::varchar = 'Completed' THEN NOW() ELSE completed_at END,
                handoff_at = CASE WHEN $1::varchar = 'Completed' THEN COALESCE(handoff_at, NOW()) ELSE handoff_at END,
                updated_at = NOW()
          WHERE restaurant_id = $2 AND id = $3 AND status = $4
            ${locationScope.mode === 'assigned' ? 'AND location_id = ANY($5::bigint[])' : ''}
          RETURNING ${runnerContract.TASK_SUMMARY_RETURNING}`,
        [status, restaurantId, taskId, lockedTask.status, ...(locationScope.mode === 'assigned' ? [locationScope.location_ids] : [])]
      );
      if (!task) throw new AppError('Runner task changed before the update completed', 409, 'runner_task_conflict');

      // Leaving Issue resolves the open exception reports in the same
      // transaction, with an append-only dispatch event naming the actor.
      if (lockedTask.status === 'Issue' && status !== 'Issue') {
        await client.query(
          `UPDATE restaurant_runner_issue_reports
              SET resolved_at = NOW(), resolved_by = $1
            WHERE restaurant_id = $2 AND task_id = $3 AND resolved_at IS NULL`,
          [req.user.id, restaurantId, taskId]
        );
        await client.query(
          `INSERT INTO restaurant_runner_dispatch_events
             (restaurant_id, location_id, task_id, actor_user_id, event_type, reason)
           VALUES ($1,$2,$3,$4,'issue_resolved',$5)`,
          [restaurantId, task.location_id, taskId, req.user.id, normalizeString(req.body.note, 1000)]
        );
      }
      if (status === 'Cancelled' && lockedTask.status !== 'Cancelled') {
        await client.query(
          `INSERT INTO restaurant_runner_dispatch_events
             (restaurant_id, location_id, task_id, actor_user_id, event_type, from_assigned_to, reason)
           VALUES ($1,$2,$3,$4,'cancelled',$5,$6)`,
          [restaurantId, task.location_id, taskId, req.user.id, lockedTask.assigned_to,
            normalizeString(req.body.reason ?? req.body.note, 1000)]
        );
      }

      let completedOrder = null;
      if (status === 'Completed' && task.food_order_id) {
        // M14: unpaid pay_now orders must not complete via status transition.
        const { rows: [orderForHandoff] } = await client.query(
          `SELECT id, payment_status, metadata
             FROM food_orders
            WHERE id = $1 AND restaurant_id = $2 AND fulfillment_type = 'delivery'
            FOR UPDATE`,
          [task.food_order_id, restaurantId]
        );
        if (orderForHandoff) assertFoodOrderPaidForHandoff(orderForHandoff);
        const { rows: [updatedOrder] } = await client.query(
          `UPDATE food_orders
              SET status = 'completed',
                  kitchen_stage = 'handed_off',
                  completed_at = COALESCE(completed_at, NOW()),
                  handed_off_at = COALESCE(handed_off_at, NOW()),
                  handed_off_by = COALESCE(handed_off_by, $3),
                  updated_at = NOW()
            WHERE id = $1 AND restaurant_id = $2 AND fulfillment_type = 'delivery'
              AND status IN ('accepted','preparing','ready')
            RETURNING id, restaurant_id, location_id, status, queue_number, completed_at, handed_off_at`,
          [task.food_order_id, restaurantId, req.user.id]
        );
        completedOrder = updatedOrder || null;
        if (completedOrder) {
          await consumeInventoryForOrder(client, {
            restaurantId,
            orderId: completedOrder.id,
            locationId: completedOrder.location_id,
            actorUserId: req.user.id,
          });
          await client.query(
            `INSERT INTO restaurant_kitchen_events
               (restaurant_id, food_order_id, event_type, from_status, to_status, reason, metadata, created_by)
             VALUES ($1,$2,'order_delivery_handoff','ready','completed',$3,$4::jsonb,$5)`,
            [restaurantId, completedOrder.id, normalizeString(req.body.note, 1000), JSON.stringify({ runnerTaskId: task.id }), req.user.id]
          );
        }
      }
      return { task, completedOrder };
    }, 'restaurant_runner_status_update');
    emitDeliveryHandoff(restaurantId, result.completedOrder);
    if (result.completedOrder) {
      require('../services/foodCashbackService').hookFoodCashback(result.completedOrder.id, 'earn');
    }
    // P2-8-F08: wire the dead per-type order_shipped SMS for delivery orders.
    if (status === 'Picked up' && result.task?.task_type === 'Delivery' && result.task?.food_order_id) {
      notifyOrderPickedUpSms(result.task.food_order_id);
    }
    const canManage = await permissionsService.hasRestaurantPermission(restaurant, req.user.id, MANAGE_PERMISSION_CODES);
    res.json({ task: runnerContract.projectRunnerTaskSummary(result.task, { canManage, userId: req.user.id }) });
  } catch (err) {
    next(err);
  }
};

exports.logProof = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const taskId = parsePositiveInt(req.params.taskId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertRunnerWork(restaurant, req.user.id);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const task = await assertTask(restaurantId, taskId, locationScope);
    await assertTaskActor(restaurant, task, req.user.id);
    // M14: logProof completes the task, so it must obey the transition map
    // (only 'En route' -> 'Completed' is legal), not a wider allowlist.
    assertLegalRunnerCompletion(task.status);
    // Proof is self-attested, so require both a known method and a written
    // note. An unknown method or an empty note is a formally bypassable
    // proof and is rejected.
    const proofMethod = normalizeProofMethod(req.body.method ?? req.body.proof_type);
    if (!proofMethod) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        method: `Proof method must be one of: ${[...RUNNER_PROOF_METHODS].join(', ')}`,
      });
    }
    const proofNote = normalizeString(req.body.note, 2000);
    if (!proofNote) {
      throw new AppError('A proof note is required when logging delivery proof', 400, 'proof_note_required');
    }
    const result = await withTransaction(pool, async (client) => {
      // Lock and re-check actor/status inside the transaction: a
      // reassignment or completion racing the pre-checks must not let
      // the previous runner complete the job.
      const lockParams = [restaurantId, taskId];
      const lockLocationPredicate = locationScope.mode === 'assigned'
        ? ` AND location_id = ANY($${lockParams.push(locationScope.location_ids)}::bigint[])`
        : '';
      const { rows: [lockedTask] } = await client.query(
        `SELECT id, assigned_to, status, food_order_id FROM restaurant_runner_tasks
          WHERE restaurant_id = $1 AND id = $2${lockLocationPredicate} FOR UPDATE`,
        lockParams
      );
      if (!lockedTask) throw new AppError('Runner task not found', 404, 'runner_task_not_found');
      await assertTaskActor(restaurant, lockedTask, req.user.id);
      assertLegalRunnerCompletion(lockedTask.status);
      const { rows: [proof] } = await client.query(
        `INSERT INTO restaurant_runner_proofs
           (restaurant_id, task_id, method, note, created_by)
         VALUES ($1,$2,$3,$4,$5)
         RETURNING id, task_id, method, note, created_by, created_at`,
        [restaurantId, taskId, proofMethod, proofNote, req.user.id]
      );
      const { rows: [updatedTask] } = await client.query(
        `UPDATE restaurant_runner_tasks
            SET status = 'Completed', completed_at = NOW(), handoff_at = COALESCE(handoff_at, NOW()), updated_at = NOW()
          WHERE restaurant_id = $1 AND id = $2 AND status = $3
            ${locationScope.mode === 'assigned' ? 'AND location_id = ANY($4::bigint[])' : ''}
          RETURNING ${runnerContract.TASK_SUMMARY_RETURNING}`,
        [restaurantId, taskId, lockedTask.status, ...(locationScope.mode === 'assigned' ? [locationScope.location_ids] : [])]
      );
      if (!updatedTask) throw new AppError('Runner task changed before proof was submitted', 409, 'runner_task_conflict');
      if (updatedTask.food_order_id) {
        // M14: unpaid pay_now orders must not complete on proof submission.
        const { rows: [orderForHandoff] } = await client.query(
          `SELECT id, payment_status, metadata
             FROM food_orders
            WHERE id = $1 AND restaurant_id = $2 AND fulfillment_type = 'delivery'
            FOR UPDATE`,
          [updatedTask.food_order_id, restaurantId]
        );
        if (orderForHandoff) assertFoodOrderPaidForHandoff(orderForHandoff);
        const { rows: [completedOrder] } = await client.query(
          `UPDATE food_orders
              SET status = 'completed',
                  kitchen_stage = 'handed_off',
                  completed_at = COALESCE(completed_at, NOW()),
                  handed_off_at = COALESCE(handed_off_at, NOW()),
                  handed_off_by = COALESCE(handed_off_by, $3),
                  updated_at = NOW()
            WHERE id = $1 AND restaurant_id = $2 AND fulfillment_type = 'delivery'
              AND status IN ('accepted','preparing','ready')
            RETURNING id, restaurant_id, location_id, status, queue_number, completed_at, handed_off_at`,
          [updatedTask.food_order_id, restaurantId, req.user.id]
        );
        if (completedOrder) {
          await consumeInventoryForOrder(client, {
            restaurantId,
            orderId: completedOrder.id,
            locationId: completedOrder.location_id,
            actorUserId: req.user.id,
          });
          await client.query(
            `INSERT INTO restaurant_kitchen_events
               (restaurant_id, food_order_id, event_type, from_status, to_status, reason, metadata, created_by)
             VALUES ($1,$2,'order_delivery_handoff','ready','completed',$3,$4::jsonb,$5)`,
            [restaurantId, completedOrder.id, normalizeString(req.body.note, 1000), JSON.stringify({ runnerTaskId: updatedTask.id, proofId: proof.id }), req.user.id]
          );
        }
        return { proof, task: updatedTask, order: completedOrder || null };
      }
      return { proof, task: updatedTask, order: null };
    });
    emitDeliveryHandoff(restaurantId, result.order);
    if (result.order) {
      require('../services/foodCashbackService').hookFoodCashback(result.order.id, 'earn');
    }
    const canManage = await permissionsService.hasRestaurantPermission(restaurant, req.user.id, MANAGE_PERMISSION_CODES);
    res.status(201).json({
      proof: result.proof,
      task: runnerContract.projectRunnerTaskSummary(result.task, { canManage, userId: req.user.id }),
      order: result.order,
    });
  } catch (err) {
    next(err);
  }
};

exports.reportIssue = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const taskId = parsePositiveInt(req.params.taskId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertRunnerWork(restaurant, req.user.id);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const task = await assertTask(restaurantId, taskId, locationScope);
    await assertTaskActor(restaurant, task, req.user.id);
    if (['Completed', 'Cancelled'].includes(task.status)) {
      throw new AppError('A terminal runner task cannot report a new issue', 409, 'runner_task_terminal');
    }

    const note = normalizeString(req.body.note, 2000);
    if (!note) throw new AppError('Validation failed', 400, 'validation_failed', { note: 'Issue note is required' });

    const issue = await withTransaction(pool, async (client) => {
      // Lock and re-check inside the transaction: a completion/cancel
      // racing the pre-check must never be resurrected to Issue, and a
      // reassignment must not let the previous runner report on the job.
      const lockParams = [restaurantId, taskId];
      const lockLocationPredicate = locationScope.mode === 'assigned'
        ? ` AND location_id = ANY($${lockParams.push(locationScope.location_ids)}::bigint[])`
        : '';
      const { rows: [lockedTask] } = await client.query(
        `SELECT id, assigned_to, status FROM restaurant_runner_tasks
          WHERE restaurant_id = $1 AND id = $2${lockLocationPredicate} FOR UPDATE`,
        lockParams
      );
      if (!lockedTask) throw new AppError('Runner task not found', 404, 'runner_task_not_found');
      await assertTaskActor(restaurant, lockedTask, req.user.id);
      if (lockedTask.status !== 'Issue' && !TASK_TRANSITIONS[lockedTask.status]?.has('Issue')) {
        throw new AppError('A terminal runner task cannot report a new issue', 409, 'runner_task_terminal');
      }
      // The issue report and the task's visible status are one runner-state
      // transition. A failed status update must not leave an untracked issue,
      // and a failed insert must not hide the task's problem state.
      const severity = ['low', 'medium', 'high', 'critical'].includes(
        String(req.body.severity || '').toLowerCase()
      ) ? String(req.body.severity).toLowerCase() : 'medium';
      const { rows: [createdIssue] } = await client.query(
        `INSERT INTO restaurant_runner_issue_reports
           (restaurant_id, task_id, severity, note, created_by, issue_type)
         VALUES ($1,$2,$3,$4,$5,$6)
         RETURNING id, task_id, severity, note, created_by, created_at, issue_type, owner_user_id`,
        [
          restaurantId,
          taskId,
          severity,
          note,
          req.user.id,
          runnerDispatch.normalizeIssueType(req.body.issueType ?? req.body.issue_type),
        ]
      );
      const taskUpdate = await client.query(
        `UPDATE restaurant_runner_tasks
            SET status = 'Issue', updated_at = NOW()
          WHERE restaurant_id = $1 AND id = $2 AND status = $3
            ${locationScope.mode === 'assigned' ? 'AND location_id = ANY($4::bigint[])' : ''}`,
        [restaurantId, taskId, lockedTask.status, ...(locationScope.mode === 'assigned' ? [locationScope.location_ids] : [])]
      );
      if (!taskUpdate.rowCount) {
        const error = new AppError('Runner task is no longer available', 409, 'runner_task_not_found');
        throw error;
      }
      return createdIssue;
    }, 'report_runner_issue');
    res.status(201).json({ issue });
  } catch (err) {
    next(err);
  }
};

exports.logPaymentNote = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const taskId = parsePositiveInt(req.params.taskId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertRunnerWork(restaurant, req.user.id);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const task = await assertTask(restaurantId, taskId, locationScope);
    await assertTaskActor(restaurant, task, req.user.id);

    const amount = parseAmount(req.body.amount);
    const note = normalizeString(req.body.note, 2000);
    // Validate: amount must be positive and reasonable; note is required.
    // Payment notes are informational only, not a ledger.
    if (!amount || amount <= 0) {
      throw new AppError('Validation failed', 400, 'validation_failed', { amount: 'Amount must be positive' });
    }
    if (amount > 1000000) { // $10,000 max
      throw new AppError('Validation failed', 400, 'validation_failed', { amount: 'Amount exceeds maximum' });
    }
    if (!note) {
      throw new AppError('Validation failed', 400, 'validation_failed', { note: 'Note is required' });
    }

    const { rows: [paymentNote] } = await pool.query(
      `INSERT INTO restaurant_runner_payment_notes
         (restaurant_id, task_id, amount, note, created_by)
       VALUES ($1,$2,$3,$4,$5)
       RETURNING id, task_id, amount, note, created_by, created_at`,
      [restaurantId, taskId, amount, note, req.user.id]
    );
    res.status(201).json({ paymentNote });
  } catch (err) {
    next(err);
  }
};

// ---------------------------------------------------------------------------
// Runner Phase 1 (D-2318): runner mode context, presence, dispatch board.
// One server truth for online/GPS/setup, earnings today, cash owed, next
// stop, board lanes, roster custody/cash, and the exception queue. The
// client renders this; it never derives visibility or money from lists.
// ---------------------------------------------------------------------------
function scopeClause(locationScope, params, column = 't.location_id') {
  if (locationScope.mode !== 'assigned') return '';
  params.push(locationScope.location_ids);
  return ` AND ${column} = ANY($${params.length}::bigint[])`;
}

async function loadPresence(restaurantId, userId) {
  const { rows: [row] } = await pool.query(
    `SELECT restaurant_id, location_id, runner_user_id, is_online, gps_status,
            online_since, last_seen_at
       FROM restaurant_runner_presence
      WHERE restaurant_id = $1 AND runner_user_id = $2`,
    [restaurantId, userId]
  );
  return runnerDispatch.projectPresence(row || null);
}
exports.loadRunnerPresence = loadPresence;

exports.getRunnerContext = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertRunnerWork(restaurant, req.user.id);
    const canManage = await permissionsService.hasRestaurantPermission(restaurant, req.user.id, MANAGE_PERMISSION_CODES);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const presence = await loadPresence(restaurantId, req.user.id);

    const countParams = [restaurantId];
    let countScope = scopeClause(locationScope, countParams);
    if (!canManage) {
      countParams.push(req.user.id);
      countScope += ` AND t.assigned_to = $${countParams.length}`;
    }
    const offerParams = [restaurantId, req.user.id];
    const offerScope = scopeClause(locationScope, offerParams);
    const nextParams = [restaurantId, req.user.id];
    const nextScope = scopeClause(locationScope, nextParams);

    const [
      { rows: countRows },
      { rows: [offerRow] },
      { rows: [earnRow] },
      { rows: [cashRow] },
      { rows: nextRows },
      { rows: [restaurantRow] },
    ] = await Promise.all([
      pool.query(
        `SELECT t.status, COUNT(*)::int AS count
           FROM restaurant_runner_tasks t
           JOIN food_restaurants fr ON fr.id = t.restaurant_id
          WHERE t.restaurant_id = $1${countScope}
            AND (t.status NOT IN ('Completed','Cancelled')
                 OR (t.completed_at AT TIME ZONE COALESCE(fr.timezone, 'UTC'))::date
                    = (NOW() AT TIME ZONE COALESCE(fr.timezone, 'UTC'))::date)
          GROUP BY t.status`,
        countParams
      ),
      pool.query(
        `SELECT COUNT(*)::int AS count
           FROM restaurant_runner_tasks t
          WHERE t.restaurant_id = $1 AND t.assigned_to IS NULL
            AND t.status IN ('Queued','Ready')
            AND (t.offer_expires_at IS NULL OR t.offer_expires_at > NOW())
            AND NOT EXISTS (SELECT 1 FROM restaurant_runner_task_declines d
                             WHERE d.task_id = t.id AND d.runner_user_id = $2)${offerScope}`,
        offerParams
      ),
      // Earnings today in the restaurant timezone, own completed jobs only.
      pool.query(
        `SELECT COALESCE(SUM(COALESCE(o.delivery_fee_cents,0) + COALESCE(o.tip_cents,0)),0)::bigint AS earnings_cents,
                COUNT(*)::int AS delivered_today,
                COALESCE(MAX(fr.currency_code), 'USD') AS currency_code
           FROM restaurant_runner_tasks t
           JOIN food_restaurants fr ON fr.id = t.restaurant_id
           LEFT JOIN food_orders o ON o.id = t.food_order_id
          WHERE t.restaurant_id = $1 AND t.assigned_to = $2 AND t.status = 'Completed'
            AND (t.completed_at AT TIME ZONE COALESCE(fr.timezone, 'UTC'))::date
              = (NOW() AT TIME ZONE COALESCE(fr.timezone, 'UTC'))::date`,
        [restaurantId, req.user.id]
      ),
      pool.query(
        `SELECT COALESCE(SUM(GREATEST(s.cash_collected_cents - s.cash_remitted_cents, 0)),0)::bigint AS cash_owed_cents,
                COUNT(*)::int AS open_settlements
           FROM restaurant_runner_settlements s
          WHERE s.restaurant_id = $1 AND s.runner_user_id = $2
            AND s.status IN ('pending','approved','disputed')`,
        [restaurantId, req.user.id]
      ),
      pool.query(
        `SELECT ${runnerContract.RUNNER_TASK_SELECT}
           FROM restaurant_runner_tasks t
           ${runnerContract.RUNNER_TASK_JOINS}
          WHERE t.restaurant_id = $1 AND t.assigned_to = $2
            AND t.status IN ('Assigned','Ready','Picked up','En route','Issue')${nextScope}
          ORDER BY CASE t.status WHEN 'En route' THEN 0 WHEN 'Picked up' THEN 1
                     WHEN 'Ready' THEN 2 WHEN 'Assigned' THEN 3 ELSE 4 END,
                   COALESCE(t.delivery_eta_at, t.pickup_eta_at, t.created_at) ASC
          LIMIT 1`,
        nextParams
      ),
      pool.query(
        `SELECT id, display_name AS name, currency_code, timezone
           FROM food_restaurants WHERE id = $1`,
        [restaurantId]
      ),
    ]);

    res.json({
      restaurant: restaurantRow || null,
      viewer: { user_id: req.user.id, can_manage: canManage },
      presence,
      setup_blockers: runnerDispatch.setupBlockers(presence),
      lanes: runnerDispatch.laneCounts(countRows),
      offers_available: presence.online ? Number(offerRow?.count || 0) : 0,
      earnings_today_cents: Number(earnRow?.earnings_cents || 0),
      delivered_today: Number(earnRow?.delivered_today || 0),
      cash_owed_cents: Number(cashRow?.cash_owed_cents || 0),
      open_settlements: Number(cashRow?.open_settlements || 0),
      currency_code: earnRow?.currency_code || restaurantRow?.currency_code || 'USD',
      next_task: nextRows[0]
        ? runnerContract.projectRunnerTask(nextRows[0], { canManage, userId: req.user.id })
        : null,
    });
  } catch (err) {
    next(err);
  }
};

exports.updateRunnerPresence = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertRunnerWork(restaurant, req.user.id);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const hasOnline = Object.prototype.hasOwnProperty.call(req.body, 'online')
      || Object.prototype.hasOwnProperty.call(req.body, 'is_online');
    const online = hasOnline ? asBool(req.body.online ?? req.body.is_online, true) : null;
    const gpsStatus = runnerDispatch.normalizeGpsStatus(req.body.gpsStatus ?? req.body.gps_status);
    if ((req.body.gpsStatus ?? req.body.gps_status) != null && !gpsStatus) {
      throw new AppError('Validation failed', 400, 'validation_failed', { gpsStatus: 'Unsupported GPS status' });
    }
    if (!hasOnline && !gpsStatus) {
      throw new AppError('Validation failed', 400, 'validation_failed', { online: 'online or gpsStatus is required' });
    }
    const locationId = resolveTaskLocation(locationScope, req.body.locationId ?? req.body.location_id);
    if (locationId) {
      const { rows: [loc] } = await pool.query(
        'SELECT id FROM restaurant_locations WHERE id = $1 AND restaurant_id = $2',
        [locationId, restaurantId]
      );
      if (!loc) throw new AppError('Store not found', 404, 'location_not_found');
    }
    const { rows: [row] } = await pool.query(
      `INSERT INTO restaurant_runner_presence
         (restaurant_id, location_id, runner_user_id, is_online, gps_status, online_since, last_seen_at)
       VALUES ($1, $2, $3, COALESCE($4, TRUE), COALESCE($5, 'unknown'),
               CASE WHEN COALESCE($4, TRUE) THEN NOW() ELSE NULL END, NOW())
       ON CONFLICT (restaurant_id, runner_user_id) DO UPDATE SET
         location_id = COALESCE(EXCLUDED.location_id, restaurant_runner_presence.location_id),
         is_online = COALESCE($4, restaurant_runner_presence.is_online),
         gps_status = COALESCE($5, restaurant_runner_presence.gps_status),
         online_since = CASE
           WHEN $4 = TRUE AND restaurant_runner_presence.is_online = FALSE THEN NOW()
           WHEN $4 = FALSE THEN NULL
           ELSE restaurant_runner_presence.online_since END,
         last_seen_at = NOW(),
         updated_at = NOW()
       RETURNING restaurant_id, location_id, runner_user_id, is_online, gps_status, online_since, last_seen_at`,
      [restaurantId, locationId, req.user.id, online, gpsStatus]
    );
    const presence = runnerDispatch.projectPresence(row);
    res.json({ presence, setup_blockers: runnerDispatch.setupBlockers(presence) });
  } catch (err) {
    next(err);
  }
};

exports.getDispatchBoard = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertManage(restaurant, req.user.id);
    const locationScope = await getLocationScope(restaurant, req.user.id);

    const taskParams = [restaurantId];
    const taskScope = scopeClause(locationScope, taskParams);
    const rosterParams = [restaurantId, restaurant.business_id];
    const rosterScope = locationScope.mode === 'assigned'
      ? ` AND (p.location_id IS NULL OR p.location_id = ANY($${rosterParams.push(locationScope.location_ids)}::bigint[]))`
      : '';
    const cashScopeParams = locationScope.mode === 'assigned' ? locationScope.location_ids : null;

    const [{ rows: taskRows }, { rows: rosterRows }, { rows: exceptionRows }, { rows: laneRows }] = await Promise.all([
      pool.query(
        `SELECT ${runnerContract.RUNNER_TASK_SELECT}
           FROM restaurant_runner_tasks t
           ${runnerContract.RUNNER_TASK_JOINS}
          JOIN food_restaurants fr ON fr.id = t.restaurant_id
          WHERE t.restaurant_id = $1${taskScope}
            AND (t.status NOT IN ('Completed','Cancelled')
                 OR (t.completed_at AT TIME ZONE COALESCE(fr.timezone, 'UTC'))::date
                    = (NOW() AT TIME ZONE COALESCE(fr.timezone, 'UTC'))::date)
          ORDER BY CASE t.status WHEN 'Issue' THEN 0 WHEN 'Ready' THEN 1
                     WHEN 'Queued' THEN 2 WHEN 'Assigned' THEN 3
                     WHEN 'Picked up' THEN 4 WHEN 'En route' THEN 5 ELSE 6 END,
                   COALESCE(t.delivery_eta_at, t.pickup_eta_at, t.created_at) ASC
          LIMIT 200`,
        taskParams
      ),
      // Roster: owner + active members, presence, live custody, cash owed.
      // Names only; never email or phone on the dispatch board.
      pool.query(
        `WITH people AS (
           SELECT b.user_id AS user_id, 'owner' AS role, NULL::bigint AS membership_id
             FROM businesses b WHERE b.id = $2
           UNION
           SELECT bm.member_id, bm.role, bm.id
             FROM business_members bm
            WHERE bm.business_id = $2 AND bm.status = 'active' AND bm.member_id IS NOT NULL
         )
         SELECT pe.user_id, pe.role, pe.membership_id,
                NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), '') AS display_name,
                p.is_online, p.gps_status, p.location_id AS presence_location_id,
                p.online_since, p.last_seen_at,
                (SELECT COUNT(*)::int FROM restaurant_runner_tasks t
                  WHERE t.restaurant_id = $1 AND t.assigned_to = pe.user_id
                    AND t.status IN ('Assigned','Ready','Picked up','En route','Issue')) AS active_custody,
                (SELECT COALESCE(SUM(GREATEST(s.cash_collected_cents - s.cash_remitted_cents,0)),0)::bigint
                   FROM restaurant_runner_settlements s
                  WHERE s.restaurant_id = $1 AND s.runner_user_id = pe.user_id
                    AND s.status IN ('pending','approved','disputed')
                    ${cashScopeParams ? 'AND s.location_id = ANY($4::bigint[])' : ''}) AS cash_outstanding_cents
           FROM people pe
           JOIN users u ON u.id = pe.user_id
           LEFT JOIN restaurant_runner_presence p
             ON p.restaurant_id = $1 AND p.runner_user_id = pe.user_id
          WHERE TRUE${rosterScope}
          ORDER BY COALESCE(p.is_online, TRUE) DESC, display_name ASC NULLS LAST
          LIMIT 200`,
        cashScopeParams ? [...rosterParams, cashScopeParams] : rosterParams
      ),
      pool.query(
        `SELECT t.id AS task_id, t.status, t.assigned_to, t.location_id,
                i.id AS issue_id, i.issue_type, i.severity, i.note,
                i.owner_user_id, i.created_by, i.created_at,
                NULLIF(TRIM(COALESCE(ou.first_name,'') || ' ' || COALESCE(ou.last_name,'')), '') AS owner_name
           FROM restaurant_runner_tasks t
           LEFT JOIN LATERAL (
             SELECT * FROM restaurant_runner_issue_reports ir
              WHERE ir.task_id = t.id AND ir.restaurant_id = t.restaurant_id
                AND ir.resolved_at IS NULL
              ORDER BY ir.created_at DESC LIMIT 1
           ) i ON TRUE
           LEFT JOIN users ou ON ou.id = i.owner_user_id
          WHERE t.restaurant_id = $1 AND t.status = 'Issue'${taskScope}
          ORDER BY i.created_at ASC NULLS LAST
          LIMIT 100`,
        taskParams
      ),
      pool.query(
        `SELECT t.status, COUNT(*)::int AS count
           FROM restaurant_runner_tasks t
           JOIN food_restaurants fr ON fr.id = t.restaurant_id
          WHERE t.restaurant_id = $1${taskScope}
            AND (t.status NOT IN ('Completed','Cancelled')
                 OR (t.completed_at AT TIME ZONE COALESCE(fr.timezone, 'UTC'))::date
                    = (NOW() AT TIME ZONE COALESCE(fr.timezone, 'UTC'))::date)
          GROUP BY t.status`,
        taskParams
      ),
    ]);

    // Only people who can actually work runner tasks are assignable;
    // the board names the rest as roster truth, never as a dead option.
    const rosterEligibility = await Promise.all(rosterRows.map(async (row) => {
      const { permissions } = await permissionsService.getEffectivePermissions({
        businessId: restaurant.business_id,
        userId: row.user_id,
        role: row.role,
        membershipId: row.membership_id || null,
      });
      return ['runner.update', 'runner.manage', 'orders.manage']
        .some((code) => permissions.has(code));
    }));
    const tasks = taskRows.map((row) => runnerContract.projectRunnerTask(row, {
      canManage: true, userId: req.user.id,
    }));
    res.json({
      lanes: runnerDispatch.laneCounts(laneRows),
      tasks,
      roster: rosterRows.map((row, index) => ({
        user_id: row.user_id,
        role: row.role,
        can_take_runner_work: rosterEligibility[index],
        display_name: row.display_name || null,
        presence: runnerDispatch.projectPresence(
          row.last_seen_at ? row : null
        ),
        active_custody: Number(row.active_custody || 0),
        cash_outstanding_cents: Number(row.cash_outstanding_cents || 0),
      })),
      exceptions: exceptionRows.map((row) => ({
        task_id: row.task_id,
        location_id: row.location_id ?? null,
        assigned_to: row.assigned_to ?? null,
        issue_id: row.issue_id ?? null,
        issue_type: row.issue_type || 'other',
        severity: row.severity || null,
        note: row.note || null,
        owner_user_id: row.owner_user_id ?? null,
        owner_name: row.owner_name || null,
        reported_by: row.created_by ?? null,
        created_at: row.created_at || null,
        allowed_actions: [{ action: 'assign_issue_owner' }],
      })),
      viewer: { user_id: req.user.id, can_manage: true },
    });
  } catch (err) {
    next(err);
  }
};

exports.undoDecline = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const taskId = parsePositiveInt(req.params.taskId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertRunnerWork(restaurant, req.user.id);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const params = [restaurantId, taskId, req.user.id];
    const scope = scopeClause(locationScope, params);
    // Undo only while the offer is still open for this runner: claimed,
    // expired, or cancelled offers stay declined history.
    const { rows: [deleted] } = await pool.query(
      `DELETE FROM restaurant_runner_task_declines d
        USING restaurant_runner_tasks t
        WHERE d.restaurant_id = $1 AND d.task_id = $2 AND d.runner_user_id = $3
          AND t.id = d.task_id AND t.restaurant_id = $1
          AND t.assigned_to IS NULL AND t.status IN ('Queued','Ready')
          AND (t.offer_expires_at IS NULL OR t.offer_expires_at > NOW())${scope}
        RETURNING d.task_id`,
      params
    );
    if (!deleted) {
      throw new AppError('This delivery offer is no longer available', 409, 'runner_offer_unavailable');
    }
    res.json({ task_id: deleted.task_id, decline_undone: true });
  } catch (err) {
    next(err);
  }
};

exports.assignIssueOwner = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const taskId = parsePositiveInt(req.params.taskId);
    const restaurant = await requireRestaurantAccess(req.user.id, restaurantId);
    await assertManage(restaurant, req.user.id);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const ownerUserId = req.body.ownerUserId || req.body.owner_user_id || req.user.id;
    const result = await withTransaction(pool, async (client) => {
      const taskParams = [restaurantId, taskId];
      const taskScope = scopeClause(locationScope, taskParams, 'location_id');
      const { rows: [task] } = await client.query(
        `SELECT id, location_id, status, assigned_to FROM restaurant_runner_tasks
          WHERE restaurant_id = $1 AND id = $2${taskScope} FOR UPDATE`,
        taskParams
      );
      if (!task) throw new AppError('Runner task not found', 404, 'runner_task_not_found');
      if (task.status !== 'Issue') {
        throw new AppError('Only an issue task can take an exception owner', 409, 'runner_task_not_issue');
      }
      const { rows: [eligible] } = await client.query(
        `SELECT 1 FROM businesses b
          WHERE b.id = $1
            AND (b.user_id = $2 OR EXISTS (
              SELECT 1 FROM business_members bm
               WHERE bm.business_id = b.id AND bm.member_id = $2 AND bm.status = 'active'))`,
        [restaurant.business_id, ownerUserId]
      );
      if (!eligible) throw new AppError('Exception owner is not an active restaurant member', 400, 'runner_not_eligible');
      const { rows: [issue] } = await client.query(
        `UPDATE restaurant_runner_issue_reports
            SET owner_user_id = $1
          WHERE id = (SELECT id FROM restaurant_runner_issue_reports
                       WHERE restaurant_id = $2 AND task_id = $3 AND resolved_at IS NULL
                       ORDER BY created_at DESC LIMIT 1)
          RETURNING id, task_id, issue_type, severity, owner_user_id, created_at`,
        [ownerUserId, restaurantId, taskId]
      );
      if (!issue) throw new AppError('No open issue report for this task', 409, 'runner_issue_not_found');
      await client.query(
        `INSERT INTO restaurant_runner_dispatch_events
           (restaurant_id, location_id, task_id, actor_user_id, event_type, to_assigned_to, reason)
         VALUES ($1,$2,$3,$4,'issue_owner_assigned',$5,$6)`,
        [restaurantId, task.location_id, taskId, req.user.id, ownerUserId,
          normalizeString(req.body.reason, 1000)]
      );
      return issue;
    }, 'runner_issue_owner');
    res.json({ issue: result });
  } catch (err) {
    next(err);
  }
};
