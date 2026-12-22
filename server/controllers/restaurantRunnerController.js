'use strict';

const pool = require('../db');
const logger = require('../utils/logger');
const { AppError } = require('../middleware/errorHandler');
const permissionsService = require('../services/permissionsService');
const { withTransaction } = require('../utils/transaction');
const socketService = require('../services/socketService');
const smsNotificationService = require('../services/smsNotificationService');
const { getLocationScope } = require('../services/restaurantLocationAccessService');
const runnerContract = require('../services/runnerJobContract');
const runnerDispatch = require('../services/runnerDispatch');
const runnerOffline = require('../services/runnerOffline');
const runnerOptimization = require('../services/runnerOptimization');
const runnerCashLedger = require('../services/runnerCashLedger');
const runnerActor = require('../services/runnerActor');
const runnerBond = require('../services/runnerBond');
const tier = require('../services/runnerIndependentTier');
const runnerTaskFactory = require('../services/runnerTaskFactory');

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

// Delivery proof must be an attested method, not an arbitrary string.
// The allowlist lives in runnerJobContract so online, handoff, and
// offline proof paths validate identically.
const RUNNER_PROOF_METHODS = runnerContract.RUNNER_PROOF_METHODS;
const normalizeProofMethod = runnerContract.normalizeProofMethod;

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

// M14: prepaid orders must be paid before handoff. The gate lives in
// runnerOffline.applyRunnerAction so online and offline completion
// enforce it identically.
const assertFoodOrderPaidForHandoff = runnerOffline.assertFoodOrderPaidForHandoff;

exports.TASK_TRANSITIONS = TASK_TRANSITIONS;
exports.assertLegalRunnerCompletion = assertLegalRunnerCompletion;
exports.assertFoodOrderPaidForHandoff = assertFoodOrderPaidForHandoff;
// P2-4-F07: shared with the handoff path in restaurantAppFlowController so
// both proof gates validate against the same method allowlist.
exports.normalizeProofMethod = normalizeProofMethod;
exports.RUNNER_PROOF_METHODS = RUNNER_PROOF_METHODS;

// Runner actor resolution (Phase 4, D-2435): membership first through
// the canonical scope model, then independent standing. Every handler
// in this module is a runner surface; manage handlers still assert
// runner.manage, which an independent actor never holds.
async function requireRunnerActor(userId, restaurantId) {
  if (!restaurantId) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
  return runnerActor.resolveRunnerActor(userId, restaurantId);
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
  // Independent actors work their own assigned jobs; assignee scoping
  // in each handler decides what they can touch. Manage stays denied:
  // their role is unknown to the permission catalog.
  if (runnerActor.isIndependentActor(restaurant)) return;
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
    const restaurant = await requireRunnerActor(req.user.id, restaurantId);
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
        `SELECT p.id, p.task_id, p.method, p.note, p.created_by, p.created_at,
                p.recipient_name, p.dispute_state, p.dispute_reason,
                t.order_reference, t.stop_name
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
        `SELECT id, display_name AS name, logo_url, currency_code, timezone
           FROM food_restaurants WHERE id = $1`,
        [restaurantId]
      ),
    ]);

    const tasks = taskRows.map((row) => ({
      ...runnerContract.projectRunnerTask(row, {
        canManage, userId: req.user.id, revealAddress: true,
      }),
      eta_assessment: runnerOptimization.assessEta(row),
    }));
    res.json({
      tasks,
      contactRules,
      proofs,
      issues,
      paymentNotes,
      restaurant: restaurantRow || null,
      viewer: { user_id: req.user.id, can_manage: canManage, tier: restaurant.runner_actor?.tier || 'employee' },
    });
  } catch (err) {
    next(err);
  }
};

exports.createTask = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRunnerActor(req.user.id, restaurantId);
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
    let orderCash = null;
    let orderPaymentStatus = null;
    if (foodOrderId) {
      const { rows: [order] } = await pool.query(
        `SELECT id, fulfillment_type, location_id, total_cents, currency_code,
                payment_status
           FROM food_orders WHERE id = $1 AND restaurant_id = $2`,
        [foodOrderId, restaurantId]
      );
      if (order) {
        orderPaymentStatus = order.payment_status;
        orderCash = {
          cash_collection_required: runnerActor.orderCashCollectionRequired(order)
            || asBool(req.body.cashCollectionRequired),
          total_cents: order.total_cents,
          currency_code: order.currency_code || restaurant.currency_code || null,
        };
      }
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
    let assigneeTier = null;
    if (assignedTo) {
      // D-2437: one assignee truth. A member with a runner-work
      // permission, or an independent eligible for this job; nobody is
      // assigned work they cannot open. A cash job with no known
      // amount blocks an independent assignee (fail closed).
      const offer = orderCash || (asBool(req.body.cashCollectionRequired)
        ? { cash_collection_required: true, total_cents: null, currency_code: restaurant.currency_code || null }
        : { cash_collection_required: false, currency_code: restaurant.currency_code || null });
      try {
        assigneeTier = await runnerActor.assertAssigneeCanWork(pool, restaurant, assignedTo, { offer });
      } catch (err) {
        if (err && err.code === 'runner_not_eligible') {
          throw new AppError('Validation failed', 400, 'validation_failed', {
            assignedTo: 'Assigned runner must be active at this restaurant',
            ...(err.fields?.blockers ? { blockers: err.details.blockers } : {}),
          });
        }
        throw err;
      }
    }
    if (req.body.status && !TASK_INITIAL_STATUSES.has(req.body.status)) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        status: 'A new runner task must start as Queued, Assigned, or Ready',
      });
    }
    // Single creation path (runnerTaskFactory): status coherence, delivery
    // proof, order cash truth and one-Delivery-task-per-order dedupe live
    // there. The transaction holds the factory advisory lock to commit.
    let task;
    try {
      task = await withTransaction(pool, async (client) => {
        const created = await runnerTaskFactory.createRunnerTask(client, {
          restaurantId,
          locationId: taskLocationId,
          foodOrderId,
          orderReference,
          stopName,
          taskType,
          status: req.body.status,
          routeWindow: req.body.routeWindow,
          customerContactRule: req.body.customerContactRule,
          requiresProof: asBool(req.body.requiresProof),
          cashCollectionRequired: asBool(req.body.cashCollectionRequired),
          orderPaymentStatus,
          notes: req.body.notes,
          assignedTo,
          createdBy: req.user.id,
        }, { returning: runnerContract.TASK_SUMMARY_RETURNING });
        if (assignedTo && assigneeTier === 'independent'
          && orderCash?.cash_collection_required) {
          // D-2681: assignment at creation reserves cover in the same
          // transaction; insufficient cover rolls the task back.
          await runnerBond.reserveBondForTask(client, {
            restaurantId, locationId: created.location_id, taskId: created.id,
            runnerUserId: assignedTo, actorUserId: req.user.id,
            amountCents: orderCash.total_cents, currency: orderCash.currency_code,
          });
        }
        return created;
      }, 'runnerTaskCreate');
    } catch (err) {
      if (err && err.code === 'runner_task_exists') {
        throw new AppError('A delivery runner task already exists for this order', 409, 'runner_task_exists');
      }
      throw err;
    }
    res.status(201).json({ task: runnerContract.projectRunnerTaskSummary(task, { canManage: true, userId: req.user.id }) });
  } catch (err) {
    next(err);
  }
};

exports.createContactRule = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRunnerActor(req.user.id, restaurantId);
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

// Phase 3 (D-2337): online custody actions and offline signed events
// share runnerOffline.applyRunnerAction. These handlers keep their
// pre-checks and response shapes; the transaction body is the shared
// apply path, so state/proof/paid gates cannot drift offline.
async function applyOnlineAction(req, restaurant, restaurantId, taskId, locationScope, action, txName) {
  const canManage = await permissionsService.hasRestaurantPermission(
    restaurant, req.user.id, MANAGE_PERMISSION_CODES
  );
  const result = await withTransaction(pool, (client) => runnerOffline.applyRunnerAction(client, {
    restaurantId,
    taskId,
    userId: req.user.id,
    canManage,
    locationIds: locationScope.mode === 'assigned' ? locationScope.location_ids : null,
    action,
  }), txName);
  emitDeliveryHandoff(restaurantId, result.completedOrder);
  if (result.completedOrder) {
    require('../services/foodCashbackService').hookFoodCashback(result.completedOrder.id, 'earn');
  }
  return { ...result, canManage };
}

exports.updateTaskStatus = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const taskId = parsePositiveInt(req.params.taskId);
    const restaurant = await requireRunnerActor(req.user.id, restaurantId);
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
    const result = await applyOnlineAction(
      req, restaurant, restaurantId, taskId, locationScope,
      { type: 'status', toStatus: status, note: req.body.note, reason: req.body.reason },
      'restaurant_runner_status_update'
    );
    // P2-8-F08: wire the dead per-type order_shipped SMS for delivery orders.
    if (status === 'Picked up' && result.task?.task_type === 'Delivery' && result.task?.food_order_id) {
      notifyOrderPickedUpSms(result.task.food_order_id);
    }
    res.json({ task: runnerContract.projectRunnerTaskSummary(result.task, { canManage: result.canManage, userId: req.user.id }) });
  } catch (err) {
    next(err);
  }
};

exports.logProof = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const taskId = parsePositiveInt(req.params.taskId);
    const restaurant = await requireRunnerActor(req.user.id, restaurantId);
    await assertRunnerWork(restaurant, req.user.id);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const task = await assertTask(restaurantId, taskId, locationScope);
    await assertTaskActor(restaurant, task, req.user.id);
    // M14: logProof completes the task, so it must obey the transition map
    // (only 'En route' -> 'Completed' is legal), not a wider allowlist.
    assertLegalRunnerCompletion(task.status);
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
    // D-2358: customer code verification counts attempts in its own
    // committed update before the completion transaction, so a wrong
    // code consumes budget even though completion then fails closed.
    let proofCodeVerified = false;
    if (proofMethod === 'customer_code') {
      proofCodeVerified = await verifyProofCodeAttempt(restaurantId, taskId, req.body.code ?? req.body.proofCode ?? req.body.proof_code);
    }
    const result = await applyOnlineAction(
      req, restaurant, restaurantId, taskId, locationScope,
      {
        type: 'proof', method: proofMethod, note: proofNote,
        recipientName: req.body.recipientName ?? req.body.recipient_name,
        artifactReference: req.body.artifactReference ?? req.body.artifact_reference,
        artifactHash: req.body.artifactHash ?? req.body.artifact_hash,
        proofCodeVerified,
      },
      'restaurant_runner_proof'
    );
    res.status(201).json({
      proof: result.proof,
      task: runnerContract.projectRunnerTaskSummary(result.task, { canManage: result.canManage, userId: req.user.id }),
      order: result.completedOrder,
    });
  } catch (err) {
    next(err);
  }
};

exports.reportIssue = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const taskId = parsePositiveInt(req.params.taskId);
    const restaurant = await requireRunnerActor(req.user.id, restaurantId);
    await assertRunnerWork(restaurant, req.user.id);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const task = await assertTask(restaurantId, taskId, locationScope);
    await assertTaskActor(restaurant, task, req.user.id);
    if (['Completed', 'Cancelled'].includes(task.status)) {
      throw new AppError('A terminal runner task cannot report a new issue', 409, 'runner_task_terminal');
    }
    const note = normalizeString(req.body.note, 2000);
    if (!note) throw new AppError('Validation failed', 400, 'validation_failed', { note: 'Issue note is required' });
    const result = await applyOnlineAction(
      req, restaurant, restaurantId, taskId, locationScope,
      {
        type: 'issue', note, severity: req.body.severity,
        issueType: req.body.issueType ?? req.body.issue_type,
      },
      'report_runner_issue'
    );
    res.status(201).json({ issue: result.issue });
  } catch (err) {
    next(err);
  }
};

exports.logPaymentNote = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const taskId = parsePositiveInt(req.params.taskId);
    const restaurant = await requireRunnerActor(req.user.id, restaurantId);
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
// Runner Phase 2 (D-2356..D-2360): cash ledger, proof ladder, dispute,
// correction, and paid reversal. Ledger events are append-only; the
// settlement row is workflow state and every figure change here lands
// as a signed ledger event in the same transaction.
// ---------------------------------------------------------------------------

// Count one customer-code attempt and verify it. The attempt increment
// commits on its own so failed guesses consume the budget (rate limit)
// even though the completion that follows fails closed.
async function verifyProofCodeAttempt(restaurantId, taskId, code) {
  const { rows: [task] } = await pool.query(
    `UPDATE restaurant_runner_tasks
        SET proof_code_attempts = proof_code_attempts + 1
      WHERE restaurant_id = $1 AND id = $2
      RETURNING proof_code_hash, proof_code_expires_at,
                proof_code_attempts, proof_code_verified_at`,
    [restaurantId, taskId]
  );
  const valid = task
    && !task.proof_code_verified_at
    && task.proof_code_expires_at
    && new Date(task.proof_code_expires_at).getTime() > Date.now()
    && Number(task.proof_code_attempts || 0) <= runnerCashLedger.PROOF_CODE_MAX_ATTEMPTS
    && runnerCashLedger.proofCodeMatches(taskId, code, task.proof_code_hash);
  if (!valid) {
    throw new AppError('Customer proof code is invalid or expired', 409, 'runner_proof_code_invalid');
  }
  return true;
}
exports.verifyProofCodeAttempt = verifyProofCodeAttempt;

// Manager issues a one-time customer code. Plaintext returns once to
// the manager to relay to the customer; only the hash is stored and
// the assigned runner never receives it from any projection.
exports.issueProofCode = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const taskId = parsePositiveInt(req.params.taskId);
    const restaurant = await requireRunnerActor(req.user.id, restaurantId);
    await assertManage(restaurant, req.user.id);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const task = await assertTask(restaurantId, taskId, locationScope);
    if (['Completed', 'Cancelled'].includes(task.status)) {
      throw new AppError('A terminal runner task cannot receive a proof code', 409, 'runner_task_terminal');
    }
    const code = runnerCashLedger.generateProofCode();
    const expiresAt = new Date(Date.now() + runnerCashLedger.PROOF_CODE_TTL_MS);
    await pool.query(
      `UPDATE restaurant_runner_tasks
          SET proof_code_hash = $1, proof_code_expires_at = $2,
              proof_code_attempts = 0, proof_code_issued_by = $3,
              proof_code_issued_at = NOW(), proof_code_verified_at = NULL,
              updated_at = NOW()
        WHERE restaurant_id = $4 AND id = $5`,
      [runnerCashLedger.hashProofCode(taskId, code), expiresAt, req.user.id, restaurantId, taskId]
    );
    res.status(201).json({ proof_code: code, expires_at: expiresAt.toISOString() });
  } catch (err) {
    next(err);
  }
};

// Derived ledger read: own events for runners, scoped events for
// managers. Balances derive from events per currency (D-2360).
exports.getRunnerLedger = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRunnerActor(req.user.id, restaurantId);
    await assertRunnerWork(restaurant, req.user.id);
    const canManage = await permissionsService.hasRestaurantPermission(restaurant, req.user.id, MANAGE_PERMISSION_CODES);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const requestedRunner = normalizeString(req.query.runnerUserId ?? req.query.runner_user_id, 64);
    if (requestedRunner && !canManage && String(requestedRunner) !== String(req.user.id)) {
      throw new AppError('You can only view your own runner ledger', 403, 'forbidden');
    }
    const runnerUserId = canManage ? (requestedRunner || null) : req.user.id;
    const params = [restaurantId];
    let filter = '';
    if (runnerUserId) {
      params.push(runnerUserId);
      filter += ` AND runner_user_id = $${params.length}`;
    }
    if (locationScope.mode === 'assigned') {
      params.push(locationScope.location_ids);
      filter += ` AND location_id = ANY($${params.length}::bigint[])`;
    }
    const { rows: events } = await pool.query(
      `SELECT id, location_id, settlement_id, task_id, runner_user_id,
              actor_user_id, event_type, amount_cents, currency_code,
              reference, reason, corrects_event_id, metadata, created_at
         FROM restaurant_runner_cash_ledger_events
        WHERE restaurant_id = $1${filter}
        ORDER BY created_at DESC, id DESC
        LIMIT 501`,
      params
    );
    const truncated = events.length > 500;
    const page = truncated ? events.slice(0, 500) : events;
    // Balances derive from the full scoped history, aggregated in SQL
    // so a long ledger never loads row by row; voided settlements
    // carry their negated figures in metadata and aggregate separately.
    const { rows: balanceRows } = await pool.query(
      `SELECT event_type, currency_code,
              metadata->>'field' AS field,
              SUM(amount_cents)::bigint AS amount_cents,
              COALESCE(SUM((metadata->>'fee_cents')::bigint), 0)::bigint AS fee_cents,
              COALESCE(SUM((metadata->>'tip_cents')::bigint), 0)::bigint AS tip_cents,
              COALESCE(SUM((metadata->>'cash_collected_cents')::bigint), 0)::bigint AS cash_collected_cents,
              COALESCE(SUM((metadata->>'cash_remitted_cents')::bigint), 0)::bigint AS cash_remitted_cents
         FROM restaurant_runner_cash_ledger_events
        WHERE restaurant_id = $1${filter}
        GROUP BY event_type, currency_code, metadata->>'field'`,
      params
    );
    res.json({
      events: page,
      balances: runnerCashLedger.deriveBalances(balanceRows.map((row) => ({
        ...row,
        metadata: {
          field: row.field,
          fee_cents: Number(row.fee_cents || 0),
          tip_cents: Number(row.tip_cents || 0),
          cash_collected_cents: Number(row.cash_collected_cents || 0),
          cash_remitted_cents: Number(row.cash_remitted_cents || 0),
        },
      }))),
      truncated,
      viewer: { user_id: req.user.id, can_manage: canManage, tier: restaurant.runner_actor?.tier || 'employee' },
    });
  } catch (err) {
    next(err);
  }
};

async function loadSettlementForCorrection(client, restaurantId, settlementId, locationScope) {
  const params = [restaurantId, settlementId];
  let scope = '';
  if (locationScope.mode === 'assigned') {
    params.push(locationScope.location_ids);
    scope = ` AND s.location_id = ANY($${params.length}::bigint[])`;
  }
  const { rows: [settlement] } = await client.query(
    `SELECT s.*, o.total_cents AS order_total_cents,
            COALESCE(o.currency_code, fr.currency_code, 'USD') AS currency_code
       FROM restaurant_runner_settlements s
       JOIN food_restaurants fr ON fr.id = s.restaurant_id
       LEFT JOIN food_orders o ON o.id = s.food_order_id
      WHERE s.restaurant_id = $1 AND s.id = $2${scope}
      FOR UPDATE OF s`,
    params
  );
  if (!settlement) throw new AppError('Runner settlement not found', 404, 'runner_settlement_not_found');
  return settlement;
}

// Apply one signed correction inside a transaction: figure update plus
// adjustment ledger event, atomically. Approved returns to disputed.
async function applySettlementCorrection(client, {
  restaurantId, settlement, field, deltaCents, reason, actorUserId, idempotencyKey,
}) {
  const { spec, next } = runnerCashLedger.validateCorrection(
    settlement, field, deltaCents, settlement.order_total_cents
  );
  const nextStatus = settlement.status === 'approved' ? 'disputed' : settlement.status;
  const { rows: [updated] } = await client.query(
    `UPDATE restaurant_runner_settlements
        SET cash_collected_cents = $1, cash_remitted_cents = $2,
            delivery_fee_cents = $3, tip_cents = $4,
            status = $5::varchar,
            approved_by = CASE WHEN $5::varchar = 'disputed' AND status = 'approved'
                               THEN NULL ELSE approved_by END,
            approved_at = CASE WHEN $5::varchar = 'disputed' AND status = 'approved'
                               THEN NULL ELSE approved_at END,
            remitted_at = CASE WHEN $2 > 0 THEN COALESCE(remitted_at, NOW()) ELSE remitted_at END,
            remitted_by = CASE WHEN $2 > 0 THEN COALESCE(remitted_by, $6::uuid) ELSE remitted_by END,
            updated_at = NOW()
      WHERE restaurant_id = $7 AND id = $8
      RETURNING id, restaurant_id, location_id, task_id, food_order_id,
                runner_user_id, delivery_fee_cents, tip_cents,
                cash_collected_cents, cash_remitted_cents, status,
                approved_by, approved_at, paid_at, payment_reference`,
    [
      next.cash_collected_cents, next.cash_remitted_cents,
      next.delivery_fee_cents, next.tip_cents, nextStatus,
      actorUserId, restaurantId, settlement.id,
    ]
  );
  const events = [{
    restaurantId, locationId: settlement.location_id,
    settlementId: settlement.id, taskId: settlement.task_id,
    foodOrderId: settlement.food_order_id,
    runnerUserId: settlement.runner_user_id, actorUserId,
    eventType: spec.eventType, amountCents: deltaCents,
    currencyCode: settlement.currency_code, reason,
    idempotencyKey, metadata: { field },
  }];
  if (nextStatus === 'disputed' && settlement.status !== 'disputed') {
    events.push({
      restaurantId, locationId: settlement.location_id,
      settlementId: settlement.id, taskId: settlement.task_id,
      foodOrderId: settlement.food_order_id,
      runnerUserId: settlement.runner_user_id, actorUserId,
      eventType: 'settlement_disputed',
      amountCents: next.delivery_fee_cents + next.tip_cents,
      currencyCode: settlement.currency_code, reason,
      idempotencyKey: `${idempotencyKey}:disputed`, metadata: { field },
    });
  }
  await runnerCashLedger.appendLedgerEvents(client, events);
  await runnerBond.releaseBondForSettlement(client, {
    settlement: updated, actorUserId,
  });
  return updated;
}

// Manager correction path (D-2357). Paid settlements are frozen here;
// reverse first. Idempotency key makes a retried correction a no-op
// that returns the current settlement without a second adjustment.
exports.correctRunnerSettlement = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const settlementId = parsePositiveInt(req.params.settlementId);
    const restaurant = await requireRunnerActor(req.user.id, restaurantId);
    await assertManage(restaurant, req.user.id);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const field = normalizeString(req.body.field, 40);
    const deltaCents = Number(req.body.deltaCents ?? req.body.delta_cents);
    const reason = normalizeString(req.body.reason, 1000);
    const idempotencyKey = normalizeString(req.body.idempotencyKey ?? req.body.idempotency_key, 200);
    if (!reason) {
      throw new AppError('Validation failed', 400, 'validation_failed', { reason: 'Correction reason is required' });
    }
    if (!idempotencyKey) {
      throw new AppError('Validation failed', 400, 'validation_failed', { idempotencyKey: 'Idempotency key is required' });
    }
    const settlement = await withTransaction(pool, async (client) => {
      const current = await loadSettlementForCorrection(client, restaurantId, settlementId, locationScope);
      const { rows: [prior] } = await client.query(
        `SELECT id FROM restaurant_runner_cash_ledger_events
          WHERE restaurant_id = $1 AND idempotency_key = $2`,
        [restaurantId, `correction:${idempotencyKey}`]
      );
      if (prior) return { ...current, duplicate: true };
      if (current.status === 'paid') {
        throw new AppError('Paid settlement is frozen; reverse it before correcting figures', 409, 'settlement_frozen');
      }
      if (current.status === 'voided') {
        throw new AppError('Voided settlement cannot be corrected', 409, 'settlement_voided');
      }
      if (String(current.runner_user_id || '') === String(req.user.id)) {
        throw new AppError('A runner cannot correct their own settlement', 403, 'runner_settlement_self_correction');
      }
      return applySettlementCorrection(client, {
        restaurantId, settlement: current, field, deltaCents, reason,
        actorUserId: req.user.id, idempotencyKey: `correction:${idempotencyKey}`,
      });
    }, 'runner_settlement_correction');
    res.status(201).json({ settlement });
  } catch (err) {
    next(err);
  }
};

// Paid reversal (D-2357): history stays, a reversal event negates the
// paid fact in derived balances, and the settlement returns to
// disputed for correction and fresh approval/payment separation.
exports.reverseRunnerSettlement = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const settlementId = parsePositiveInt(req.params.settlementId);
    const restaurant = await requireRunnerActor(req.user.id, restaurantId);
    await assertManage(restaurant, req.user.id);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const reason = normalizeString(req.body.reason, 1000);
    if (!reason) {
      throw new AppError('Validation failed', 400, 'validation_failed', { reason: 'Reversal reason is required' });
    }
    const settlement = await withTransaction(pool, async (client) => {
      const current = await loadSettlementForCorrection(client, restaurantId, settlementId, locationScope);
      if (current.status !== 'paid') {
        throw new AppError('Only a paid settlement can be reversed', 409, 'settlement_not_paid');
      }
      if (String(current.runner_user_id || '') === String(req.user.id)) {
        throw new AppError('A runner cannot reverse their own settlement', 403, 'runner_settlement_self_correction');
      }
      const { rows: [updated] } = await client.query(
        `UPDATE restaurant_runner_settlements
            SET status = 'disputed', approved_by = NULL, approved_at = NULL,
                paid_by = NULL, paid_at = NULL, payment_reference = NULL,
                single_manager_exception = FALSE, exception_reason = NULL,
                reversed_at = NOW(), reversed_by = $1, reversal_reason = $2,
                updated_at = NOW()
          WHERE restaurant_id = $3 AND id = $4
          RETURNING id, restaurant_id, location_id, task_id, food_order_id,
                    runner_user_id, delivery_fee_cents, tip_cents,
                    cash_collected_cents, cash_remitted_cents, status,
                    approved_by, paid_at, payment_reference, reversed_at`,
        [req.user.id, reason, restaurantId, settlementId]
      );
      await runnerCashLedger.appendLedgerEvents(client, [{
        restaurantId, locationId: current.location_id,
        settlementId: current.id, taskId: current.task_id,
        foodOrderId: current.food_order_id,
        runnerUserId: current.runner_user_id, actorUserId: req.user.id,
        eventType: 'settlement_reversed',
        amountCents: Number(current.delivery_fee_cents || 0) + Number(current.tip_cents || 0),
        currencyCode: current.currency_code,
        reference: current.payment_reference, reason,
        idempotencyKey: `reversal:${current.id}:${current.paid_at ? new Date(current.paid_at).getTime() : 'unknown'}`,
        metadata: {},
      }]);
      return updated;
    }, 'runner_settlement_reversal');
    res.status(201).json({ settlement });
  } catch (err) {
    next(err);
  }
};

// Proof dispute: assigned runner or manager opens with a reason; the
// open dispute blocks settlement approval/payment until a manager
// resolves it. Resolution changes money only through an approved
// correction event (D-2357), never by editing the proof.
exports.disputeRunnerProof = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const proofId = parsePositiveInt(req.params.proofId);
    const restaurant = await requireRunnerActor(req.user.id, restaurantId);
    await assertRunnerWork(restaurant, req.user.id);
    const canManage = await permissionsService.hasRestaurantPermission(restaurant, req.user.id, MANAGE_PERMISSION_CODES);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const reason = normalizeString(req.body.reason, 1000);
    if (!reason) {
      throw new AppError('Validation failed', 400, 'validation_failed', { reason: 'Dispute reason is required' });
    }
    const proof = await withTransaction(pool, async (client) => {
      const params = [restaurantId, proofId];
      let scope = '';
      if (locationScope.mode === 'assigned') {
        params.push(locationScope.location_ids);
        scope += ` AND t.location_id = ANY($${params.length}::bigint[])`;
      }
      if (!canManage) {
        params.push(req.user.id);
        scope += ` AND t.assigned_to = $${params.length}`;
      }
      const { rows: [current] } = await client.query(
        `SELECT p.id, p.task_id, p.method, p.dispute_state, t.location_id,
                t.assigned_to, t.food_order_id,
                COALESCE(o.currency_code, fr.currency_code, 'USD') AS currency_code
           FROM restaurant_runner_proofs p
           JOIN restaurant_runner_tasks t ON t.id = p.task_id
           JOIN food_restaurants fr ON fr.id = p.restaurant_id
           LEFT JOIN food_orders o ON o.id = t.food_order_id
          WHERE p.restaurant_id = $1 AND p.id = $2${scope}
          FOR UPDATE OF p`,
        params
      );
      if (!current) throw new AppError('Runner proof not found', 404, 'runner_proof_not_found');
      if (current.dispute_state === 'open') {
        throw new AppError('This proof already has an open dispute', 409, 'runner_proof_dispute_open');
      }
      const { rows: [updated] } = await client.query(
        `UPDATE restaurant_runner_proofs
            SET dispute_state = 'open', dispute_reason = $1,
                disputed_by = $2, disputed_at = NOW(),
                dispute_resolved_by = NULL, dispute_resolved_at = NULL,
                dispute_resolution = NULL
          WHERE restaurant_id = $3 AND id = $4
          RETURNING id, task_id, method, dispute_state, dispute_reason, disputed_at`,
        [reason, req.user.id, restaurantId, proofId]
      );
      await runnerCashLedger.appendLedgerEvents(client, [{
        restaurantId, locationId: current.location_id,
        taskId: current.task_id, foodOrderId: current.food_order_id,
        runnerUserId: current.assigned_to, actorUserId: req.user.id,
        eventType: 'proof_dispute_opened', amountCents: 0,
        currencyCode: current.currency_code, reason,
        metadata: { proof_id: current.id },
      }]);
      return updated;
    }, 'runner_proof_dispute');
    res.status(201).json({ proof });
  } catch (err) {
    next(err);
  }
};

exports.resolveRunnerProofDispute = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const proofId = parsePositiveInt(req.params.proofId);
    const restaurant = await requireRunnerActor(req.user.id, restaurantId);
    await assertManage(restaurant, req.user.id);
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const resolution = normalizeString(req.body.resolution ?? req.body.reason, 1000);
    if (!resolution) {
      throw new AppError('Validation failed', 400, 'validation_failed', { resolution: 'Resolution is required' });
    }
    const adjustment = req.body.adjustment && typeof req.body.adjustment === 'object'
      ? req.body.adjustment : null;
    const result = await withTransaction(pool, async (client) => {
      const params = [restaurantId, proofId];
      let scope = '';
      if (locationScope.mode === 'assigned') {
        params.push(locationScope.location_ids);
        scope = ` AND t.location_id = ANY($${params.length}::bigint[])`;
      }
      const { rows: [current] } = await client.query(
        `SELECT p.id, p.task_id, p.method, p.dispute_state, p.disputed_at,
                t.location_id, t.assigned_to, t.food_order_id,
                COALESCE(o.currency_code, fr.currency_code, 'USD') AS currency_code
           FROM restaurant_runner_proofs p
           JOIN restaurant_runner_tasks t ON t.id = p.task_id
           JOIN food_restaurants fr ON fr.id = p.restaurant_id
           LEFT JOIN food_orders o ON o.id = t.food_order_id
          WHERE p.restaurant_id = $1 AND p.id = $2${scope}
          FOR UPDATE OF p`,
        params
      );
      if (!current) throw new AppError('Runner proof not found', 404, 'runner_proof_not_found');
      if (current.dispute_state !== 'open') {
        throw new AppError('This proof has no open dispute', 409, 'runner_proof_dispute_not_open');
      }
      let settlement = null;
      if (adjustment) {
        const { rows: [existing] } = await client.query(
          `SELECT s.*, o.total_cents AS order_total_cents,
                  COALESCE(o.currency_code, fr.currency_code, 'USD') AS currency_code
             FROM restaurant_runner_settlements s
             JOIN food_restaurants fr ON fr.id = s.restaurant_id
             LEFT JOIN food_orders o ON o.id = s.food_order_id
            WHERE s.restaurant_id = $1 AND s.task_id = $2
            FOR UPDATE OF s`,
          [restaurantId, current.task_id]
        );
        if (!existing) {
          throw new AppError('No settlement exists for this proof dispute adjustment', 409, 'runner_settlement_not_found');
        }
        if (existing.status === 'paid') {
          throw new AppError('Paid settlement is frozen; reverse it before correcting figures', 409, 'settlement_frozen');
        }
        settlement = await applySettlementCorrection(client, {
          restaurantId, settlement: existing,
          field: normalizeString(adjustment.field, 40),
          deltaCents: Number(adjustment.deltaCents ?? adjustment.delta_cents),
          reason: resolution, actorUserId: req.user.id,
          idempotencyKey: `proof-dispute:${current.id}:${current.disputed_at ? new Date(current.disputed_at).getTime() : 'open'}`,
        });
      }
      const { rows: [updated] } = await client.query(
        `UPDATE restaurant_runner_proofs
            SET dispute_state = 'resolved', dispute_resolved_by = $1,
                dispute_resolved_at = NOW(), dispute_resolution = $2
          WHERE restaurant_id = $3 AND id = $4
          RETURNING id, task_id, method, dispute_state, dispute_resolution,
                    dispute_resolved_at`,
        [req.user.id, resolution, restaurantId, proofId]
      );
      await runnerCashLedger.appendLedgerEvents(client, [{
        restaurantId, locationId: current.location_id,
        settlementId: settlement?.id ?? null,
        taskId: current.task_id, foodOrderId: current.food_order_id,
        runnerUserId: current.assigned_to, actorUserId: req.user.id,
        eventType: 'proof_dispute_resolved', amountCents: 0,
        currencyCode: current.currency_code, reason: resolution,
        metadata: { proof_id: current.id, adjusted: Boolean(adjustment) },
      }]);
      return { proof: updated, settlement };
    }, 'runner_proof_dispute_resolve');
    res.status(201).json(result);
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
    const restaurant = await requireRunnerActor(req.user.id, restaurantId);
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
      // D-2356/D-2360: cash owed derives from ledger events in the
      // restaurant currency; other currencies list in the ledger read,
      // never summed into this figure. Dual-read safety: never report
      // less than open settlements say is owed (pre-ledger rows).
      pool.query(
        `SELECT GREATEST(COALESCE((
                  SELECT SUM(CASE
                           WHEN e.event_type = 'cash_collected' THEN e.amount_cents
                           WHEN e.event_type = 'cash_remitted' THEN -e.amount_cents
                           WHEN e.event_type = 'cash_adjustment'
                                AND e.metadata->>'field' = 'cash_remitted' THEN -e.amount_cents
                           WHEN e.event_type = 'cash_adjustment' THEN e.amount_cents
                           ELSE 0 END)
                    FROM restaurant_runner_cash_ledger_events e
                    JOIN food_restaurants fr2 ON fr2.id = e.restaurant_id
                   WHERE e.restaurant_id = $1 AND e.runner_user_id = $2
                     AND e.currency_code = COALESCE(fr2.currency_code, 'USD')
                ), 0),
                COALESCE((SELECT SUM(GREATEST(s2.cash_collected_cents - s2.cash_remitted_cents, 0))
                            FROM restaurant_runner_settlements s2
                           WHERE s2.restaurant_id = $1 AND s2.runner_user_id = $2
                             AND s2.status IN ('pending','approved','disputed')), 0)
               )::bigint AS cash_owed_cents,
                (SELECT COUNT(*)::int FROM restaurant_runner_settlements s
                  WHERE s.restaurant_id = $1 AND s.runner_user_id = $2
                    AND s.status IN ('pending','approved','disputed')) AS open_settlements`,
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
        `SELECT id, display_name AS name, logo_url, currency_code, timezone
           FROM food_restaurants WHERE id = $1`,
        [restaurantId]
      ),
    ]);

    // Independent actors only count offers they could claim: base
    // eligibility blocks the whole pool, per-offer cash/bond/capacity
    // filtering happens on the offers list itself.
    const independentEvaluation = runnerActor.isIndependentActor(restaurant)
      ? runnerActor.evaluateIndependentActor(restaurant)
      : null;
    res.json({
      restaurant: restaurantRow || null,
      viewer: { user_id: req.user.id, can_manage: canManage, tier: restaurant.runner_actor?.tier || 'employee' },
      presence,
      setup_blockers: runnerDispatch.setupBlockers(presence),
      independent_blockers: independentEvaluation ? independentEvaluation.blockers : [],
      lanes: runnerDispatch.laneCounts(countRows),
      offers_available: presence.online && (!independentEvaluation || independentEvaluation.eligible)
        ? Number(offerRow?.count || 0) : 0,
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
    const restaurant = await requireRunnerActor(req.user.id, restaurantId);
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
    const restaurant = await requireRunnerActor(req.user.id, restaurantId);
    await assertManage(restaurant, req.user.id);
    const locationScope = await getLocationScope(restaurant, req.user.id);

    const taskParams = [restaurantId];
    const taskScope = scopeClause(locationScope, taskParams);
    const rosterParams = [restaurantId, restaurant.business_id];
    const rosterScope = locationScope.mode === 'assigned'
      ? ` AND (p.location_id IS NULL OR p.location_id = ANY($${rosterParams.push(locationScope.location_ids)}::bigint[]))`
      : '';
    const cashScopeParams = locationScope.mode === 'assigned' ? locationScope.location_ids : null;

    const [{ rows: taskRows }, { rows: rosterRows }, { rows: exceptionRows }, { rows: laneRows }, { rows: independentRows }] = await Promise.all([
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
      // D-2685: independents belong on the board roster. Revoked
      // standing stays unseen; suspended/paused stay visible with
      // named blockers so custody and balances are never stranded.
      pool.query(
        `SELECT o.user_id, o.status AS store_status,
                p.status AS profile_status, p.vehicle_type,
                p.vehicle_verified_at, p.max_active_jobs, p.max_cash_cents,
                p.bond_currency, p.bond_available_cents, p.bond_reserved_cents,
                s.independent_offers_enabled,
                s.max_cash_cents AS store_max_cash_cents,
                u.identity_verified, u.id_verified, u.didit_status,
                NULLIF(TRIM(COALESCE(u.first_name,'') || ' ' || COALESCE(u.last_name,'')), '') AS display_name,
                pr.is_online, pr.gps_status, pr.location_id AS presence_location_id,
                pr.online_since, pr.last_seen_at,
                (SELECT COUNT(*)::int FROM restaurant_runner_tasks t
                  WHERE t.restaurant_id = $1 AND t.assigned_to = o.user_id
                    AND t.status IN ('Assigned','Ready','Picked up','En route','Issue')) AS active_custody,
                (SELECT COALESCE(SUM(GREATEST(st.cash_collected_cents - st.cash_remitted_cents,0)),0)::bigint
                   FROM restaurant_runner_settlements st
                  WHERE st.restaurant_id = $1 AND st.runner_user_id = o.user_id
                    AND st.status IN ('pending','approved','disputed')) AS cash_outstanding_cents
           FROM restaurant_runner_independent_store_optins o
           JOIN restaurant_runner_independent_profiles p ON p.user_id = o.user_id
           JOIN users u ON u.id = o.user_id
           LEFT JOIN restaurant_runner_independent_store_settings s
             ON s.restaurant_id = o.restaurant_id
           LEFT JOIN restaurant_runner_presence pr
             ON pr.restaurant_id = $1 AND pr.runner_user_id = o.user_id
          WHERE o.restaurant_id = $1
            AND o.status <> 'revoked' AND p.status <> 'revoked'
          ORDER BY display_name ASC NULLS LAST
          LIMIT 200`,
        [restaurantId]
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
    // Phase 5 (D-2341..D-2344): advisory optimization only. Suggestions
    // never assign; the manager still uses the existing dispatch action.
    const memberIds = new Set(rosterRows.map((row) => String(row.user_id)));
    const roster = rosterRows.map((row, index) => ({
      user_id: row.user_id,
      role: row.role,
      tier: 'employee',
      can_take_runner_work: rosterEligibility[index],
      display_name: row.display_name || null,
      presence: runnerDispatch.projectPresence(
        row.last_seen_at ? { ...row, location_id: row.presence_location_id } : null
      ),
      active_custody: Number(row.active_custody || 0),
      cash_outstanding_cents: Number(row.cash_outstanding_cents || 0),
    }));
    for (const row of independentRows) {
      if (memberIds.has(String(row.user_id))) continue;
      const evaluation = tier.evaluateIndependentEligibility({
        profile: {
          status: row.profile_status,
          vehicle_type: row.vehicle_type,
          vehicle_verified_at: row.vehicle_verified_at,
          max_active_jobs: row.max_active_jobs,
          max_cash_cents: row.max_cash_cents,
          bond_currency: row.bond_currency,
          bond_available_cents: row.bond_available_cents,
          bond_reserved_cents: row.bond_reserved_cents,
        },
        store: { status: row.store_status },
        settings: {
          independent_offers_enabled: row.independent_offers_enabled === true,
          max_cash_cents: row.store_max_cash_cents,
        },
        user: row,
      });
      roster.push({
        user_id: row.user_id,
        role: 'independent_runner',
        tier: 'independent',
        can_take_runner_work: evaluation.eligible,
        independent_blockers: evaluation.blockers,
        bond_currency: row.bond_currency || null,
        bond_free_cents: evaluation.limits.bond_free_cents,
        bond_reserved_cents: evaluation.limits.bond_reserved_cents,
        display_name: row.display_name || null,
        presence: runnerDispatch.projectPresence(
          row.last_seen_at ? { ...row, location_id: row.presence_location_id } : null
        ),
        active_custody: Number(row.active_custody || 0),
        cash_outstanding_cents: Number(row.cash_outstanding_cents || 0),
      });
    }
    const tasks = taskRows.map((row) => ({
      ...runnerContract.projectRunnerTask(row, {
        canManage: true, userId: req.user.id,
      }),
      eta_assessment: runnerOptimization.assessEta(row),
    }));
    res.json({
      optimization: runnerOptimization.buildOptimization({ tasks, roster }),
      lanes: runnerDispatch.laneCounts(laneRows),
      tasks,
      roster,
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
    const restaurant = await requireRunnerActor(req.user.id, restaurantId);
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
    const restaurant = await requireRunnerActor(req.user.id, restaurantId);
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

// ---------------------------------------------------------------------------
// Runner Phase 3 offline checkpoint (D-2337..D-2340): device keys,
// signed event sync, conflict surface, revocation. Server state is
// authority; a queued event is pending until sync returns applied.
// ---------------------------------------------------------------------------
function projectDevice(row) {
  if (!row) return null;
  return {
    device_id: row.id,
    restaurant_id: row.restaurant_id,
    label: row.label || null,
    last_sequence: Number(row.last_sequence || 0),
    last_event_hash: row.last_event_hash || null,
    revoked: Boolean(row.revoked_at),
    revoked_at: row.revoked_at || null,
    last_seen_at: row.last_seen_at || null,
  };
}

exports.registerRunnerDevice = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRunnerActor(req.user.id, restaurantId);
    await assertRunnerWork(restaurant, req.user.id);
    const deviceId = normalizeString(req.body.deviceId ?? req.body.device_id, 64);
    const publicKeyJwk = req.body.publicKeyJwk ?? req.body.public_key_jwk;
    if (!deviceId || !/^[0-9a-f-]{36}$/i.test(deviceId)
      || !runnerOffline.isValidPublicKeyJwk(publicKeyJwk)) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        deviceId: 'A device id and ECDSA P-256 public key are required',
      });
    }
    const { rows: [existing] } = await pool.query(
      `SELECT * FROM restaurant_runner_devices WHERE id = $1`,
      [deviceId]
    );
    if (existing) {
      // Re-registration is idempotent for the same runner/restaurant/key
      // and returns the chain head so the client can re-anchor. A
      // revoked device or a different key must enroll as a new device.
      if (Number(existing.restaurant_id) !== restaurantId
        || String(existing.runner_user_id) !== String(req.user.id)
        || existing.public_key_jwk.x !== publicKeyJwk.x
        || existing.public_key_jwk.y !== publicKeyJwk.y) {
        throw new AppError('This device id is already registered to another runner or key', 409, 'runner_device_conflict');
      }
      if (existing.revoked_at) {
        throw new AppError('This device was revoked; register a new device', 409, 'runner_device_revoked');
      }
      const { rows: [row] } = await pool.query(
        `UPDATE restaurant_runner_devices SET last_seen_at = NOW(), updated_at = NOW()
          WHERE id = $1 RETURNING *`,
        [deviceId]
      );
      return res.json({ device: projectDevice(row) });
    }
    const { rows: [row] } = await pool.query(
      `INSERT INTO restaurant_runner_devices
         (id, restaurant_id, runner_user_id, public_key_jwk, label)
       VALUES ($1,$2,$3,$4::jsonb,$5) RETURNING *`,
      [deviceId, restaurantId, req.user.id, JSON.stringify(publicKeyJwk),
        normalizeString(req.body.label, 120)]
    );
    return res.status(201).json({ device: projectDevice(row) });
  } catch (err) {
    return next(err);
  }
};

exports.revokeRunnerDevice = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRunnerActor(req.user.id, restaurantId);
    await assertRunnerWork(restaurant, req.user.id);
    const canManage = await permissionsService.hasRestaurantPermission(
      restaurant, req.user.id, MANAGE_PERMISSION_CODES
    );
    const deviceId = normalizeString(req.params.deviceId, 64);
    // Own device, or any device at this restaurant for a manager.
    const { rows: [row] } = await pool.query(
      `UPDATE restaurant_runner_devices
          SET revoked_at = COALESCE(revoked_at, NOW()), revoked_by = $3,
              updated_at = NOW()
        WHERE id = $1 AND restaurant_id = $2
          AND ($4::boolean OR runner_user_id = $3)
        RETURNING *`,
      [deviceId, restaurantId, req.user.id, canManage]
    );
    if (!row) throw new AppError('Runner device not found', 404, 'runner_device_not_found');
    res.json({ device: projectDevice(row) });
  } catch (err) {
    next(err);
  }
};

function offlineActionFromEvent(event) {
  const payload = event.payload || {};
  if (event.action === 'status') {
    return { type: 'status', toStatus: payload.to_status, note: payload.note };
  }
  if (event.action === 'proof') {
    return {
      type: 'proof', method: payload.method, note: payload.note,
      recipientName: payload.recipient_name || payload.recipientName,
    };
  }
  return {
    type: 'issue', note: payload.note, severity: payload.severity,
    issueType: payload.issue_type,
  };
}

// One event, one transaction: duplicate check, signature, chain/timing
// classification, apply under savepoint, append-only inbox row, and the
// device head advance commit or roll back together.
async function syncOneOfflineEvent({
  restaurantId, userId, canManage, locationScope, device, event,
}) {
  const shapeError = runnerOffline.validateEventShape(event, {
    restaurantId, deviceId: device.id,
  });
  if (shapeError) {
    return { event_id: event?.event_id || null, result: 'rejected', reason: shapeError };
  }
  if (!runnerOffline.verifyEventSignature(device.public_key_jwk, event)) {
    // Unauthenticated bytes are never recorded as runner history.
    return { event_id: event.event_id, result: 'rejected', reason: 'bad_signature' };
  }
  const result = await withTransaction(pool, async (client) => {
    const { rows: [lockedDevice] } = await client.query(
      `SELECT * FROM restaurant_runner_devices WHERE id = $1 FOR UPDATE`,
      [device.id]
    );
    const { rows: [duplicate] } = await client.query(
      `SELECT event_id, result, conflict_reason, applied_status
         FROM restaurant_runner_offline_events WHERE event_id = $1`,
      [event.event_id]
    );
    if (duplicate) {
      return {
        event_id: duplicate.event_id, result: duplicate.result,
        reason: duplicate.conflict_reason, applied_status: duplicate.applied_status,
        duplicate: true, device: projectDevice(lockedDevice),
      };
    }

    let conflict = null;
    if (lockedDevice.revoked_at) conflict = 'device_revoked';
    else if (Number(event.sequence) <= Number(lockedDevice.last_sequence)) conflict = 'sequence_replay';
    else if (Number(event.sequence) > Number(lockedDevice.last_sequence) + 1) conflict = 'sequence_gap';
    else if ((event.prev_hash || null) !== (lockedDevice.last_event_hash || null)) conflict = 'chain_mismatch';
    else if (runnerOffline.payloadHash(event.payload) !== event.payload_hash) conflict = 'payload_tampered';
    else conflict = runnerOffline.timingConflict(event.client_ts);

    let applied = null;
    if (!conflict) {
      // Expected-state guard: the runner queued against a known status.
      // If server state moved (reassign, manager action, another
      // device), surface a conflict instead of overwriting it.
      const expected = event.payload.expected_status || null;
      await client.query('SAVEPOINT runner_offline_apply');
      try {
        if (expected) {
          const { rows: [taskRow] } = await client.query(
            `SELECT status FROM restaurant_runner_tasks
              WHERE restaurant_id = $1 AND id = $2`,
            [restaurantId, Number(event.task_id)]
          );
          if (!taskRow) throw new AppError('Runner task not found', 404, 'runner_task_not_found');
          if (taskRow.status !== expected) {
            throw new AppError('Runner task state changed before sync', 409, 'state_conflict');
          }
        }
        applied = await runnerOffline.applyRunnerAction(client, {
          restaurantId,
          taskId: Number(event.task_id),
          userId,
          canManage,
          locationIds: locationScope.mode === 'assigned' ? locationScope.location_ids : null,
          action: offlineActionFromEvent(event),
        });
        await client.query('RELEASE SAVEPOINT runner_offline_apply');
      } catch (err) {
        await client.query('ROLLBACK TO SAVEPOINT runner_offline_apply');
        await client.query('RELEASE SAVEPOINT runner_offline_apply');
        conflict = err.code || 'apply_failed';
        applied = null;
      }
    }

    const eventHash = runnerOffline.eventHash(event);
    const { rows: [taskMeta] } = await client.query(
      `SELECT location_id FROM restaurant_runner_tasks
        WHERE restaurant_id = $1 AND id = $2`,
      [restaurantId, Number(event.task_id)]
    );
    await client.query(
      `INSERT INTO restaurant_runner_offline_events
         (event_id, restaurant_id, location_id, device_id, runner_user_id,
          task_id, action, payload, payload_hash, prev_hash, event_hash,
          sequence, client_ts, result, conflict_reason, applied_status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13,$14,$15,$16)`,
      [event.event_id, restaurantId, taskMeta?.location_id ?? null, device.id,
        userId, Number(event.task_id), event.action, JSON.stringify(event.payload),
        event.payload_hash, event.prev_hash || null, eventHash,
        Number(event.sequence), event.client_ts,
        applied ? 'applied' : 'conflict', conflict,
        applied ? applied.task.status : null]
    );
    // D-2340: authenticated events advance the head even on conflict,
    // except replays at or below the head, which must not rewind it.
    let head = lockedDevice;
    if (Number(event.sequence) > Number(lockedDevice.last_sequence)) {
      const { rows: [updated] } = await client.query(
        `UPDATE restaurant_runner_devices
            SET last_sequence = $2, last_event_hash = $3,
                last_seen_at = NOW(), updated_at = NOW()
          WHERE id = $1 RETURNING *`,
        [device.id, Number(event.sequence), eventHash]
      );
      head = updated;
    }
    return {
      event_id: event.event_id,
      result: applied ? 'applied' : 'conflict',
      reason: conflict,
      applied_status: applied ? applied.task.status : null,
      completed_order: applied?.completedOrder || null,
      device: projectDevice(head),
    };
  }, 'runner_offline_sync_event');
  if (result.completed_order) {
    emitDeliveryHandoff(restaurantId, result.completed_order);
    require('../services/foodCashbackService').hookFoodCashback(result.completed_order.id, 'earn');
    delete result.completed_order;
  }
  return result;
}

exports.syncRunnerOfflineEvents = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRunnerActor(req.user.id, restaurantId);
    await assertRunnerWork(restaurant, req.user.id);
    const canManage = await permissionsService.hasRestaurantPermission(
      restaurant, req.user.id, MANAGE_PERMISSION_CODES
    );
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const deviceId = normalizeString(req.body.deviceId ?? req.body.device_id, 64);
    const events = Array.isArray(req.body.events) ? req.body.events : null;
    if (!deviceId || !events || events.length === 0 || events.length > runnerOffline.MAX_BATCH) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        events: `deviceId and 1-${runnerOffline.MAX_BATCH} events are required`,
      });
    }
    const { rows: [device] } = await pool.query(
      `SELECT * FROM restaurant_runner_devices
        WHERE id = $1 AND restaurant_id = $2 AND runner_user_id = $3`,
      [deviceId, restaurantId, req.user.id]
    );
    if (!device) {
      throw new AppError('Runner device is not registered', 404, 'runner_device_not_registered');
    }
    const results = [];
    let head = projectDevice(device);
    for (const event of events) {
      // Sequential on purpose: chain order is the apply order.
      // eslint-disable-next-line no-await-in-loop
      const result = await syncOneOfflineEvent({
        restaurantId, userId: req.user.id, canManage, locationScope, device, event,
      });
      if (result.device) head = result.device;
      delete result.device;
      results.push(result);
    }
    res.json({ results, device: head });
  } catch (err) {
    next(err);
  }
};

exports.listRunnerOfflineConflicts = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRunnerActor(req.user.id, restaurantId);
    await assertRunnerWork(restaurant, req.user.id);
    const canManage = await permissionsService.hasRestaurantPermission(
      restaurant, req.user.id, MANAGE_PERMISSION_CODES
    );
    const locationScope = await getLocationScope(restaurant, req.user.id);
    const params = [restaurantId];
    let scope = '';
    if (!canManage) {
      params.push(req.user.id);
      scope += ` AND e.runner_user_id = $${params.length}`;
    }
    if (locationScope.mode === 'assigned') {
      params.push(locationScope.location_ids);
      scope += ` AND (e.location_id IS NULL OR e.location_id = ANY($${params.length}::bigint[]))`;
    }
    const { rows } = await pool.query(
      `SELECT e.event_id, e.task_id, e.action, e.payload, e.sequence,
              e.client_ts, e.received_at, e.conflict_reason,
              e.runner_user_id, t.status AS current_status,
              t.order_reference,
              r.resolved_by, r.created_at AS resolved_at
         FROM restaurant_runner_offline_events e
         LEFT JOIN restaurant_runner_tasks t ON t.id = e.task_id
         LEFT JOIN restaurant_runner_offline_conflict_resolutions r
           ON r.event_id = e.event_id
        WHERE e.restaurant_id = $1 AND e.result = 'conflict'${scope}
        ORDER BY r.created_at IS NOT NULL, e.received_at DESC
        LIMIT 100`,
      params
    );
    res.json({
      conflicts: rows.map((row) => ({
        event_id: row.event_id,
        task_id: row.task_id,
        order_reference: row.order_reference || null,
        action: row.action,
        payload: row.payload,
        sequence: Number(row.sequence),
        client_ts: row.client_ts,
        received_at: row.received_at,
        reason: row.conflict_reason,
        current_status: row.current_status || null,
        runner_user_id: row.runner_user_id,
        resolved: Boolean(row.resolved_at),
        resolved_by: row.resolved_by || null,
        resolved_at: row.resolved_at || null,
        allowed_actions: canManage && !row.resolved_at
          ? [{ action: 'acknowledge_conflict' }] : [],
      })),
      viewer: { user_id: req.user.id, can_manage: canManage, tier: restaurant.runner_actor?.tier || 'employee' },
    });
  } catch (err) {
    next(err);
  }
};

exports.acknowledgeRunnerOfflineConflict = async (req, res, next) => {
  try {
    const restaurantId = parsePositiveInt(req.params.restaurantId);
    const restaurant = await requireRunnerActor(req.user.id, restaurantId);
    await assertManage(restaurant, req.user.id);
    const eventId = normalizeString(req.params.eventId, 64);
    const { rows: [event] } = await pool.query(
      `SELECT event_id FROM restaurant_runner_offline_events
        WHERE event_id = $1 AND restaurant_id = $2 AND result = 'conflict'`,
      [eventId, restaurantId]
    );
    if (!event) throw new AppError('Offline conflict not found', 404, 'runner_offline_conflict_not_found');
    const { rows: [resolution] } = await pool.query(
      `INSERT INTO restaurant_runner_offline_conflict_resolutions
         (event_id, restaurant_id, resolved_by, note)
       VALUES ($1,$2,$3,$4)
       ON CONFLICT (event_id) DO NOTHING
       RETURNING event_id, resolved_by, created_at`,
      [eventId, restaurantId, req.user.id, normalizeString(req.body.note, 1000)]
    );
    res.json({
      event_id: eventId,
      resolved: true,
      already_resolved: !resolution,
      resolved_by: resolution?.resolved_by || null,
      resolved_at: resolution?.created_at || null,
    });
  } catch (err) {
    next(err);
  }
};
