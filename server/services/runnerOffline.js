'use strict';

// Runner Phase 3 offline checkpoint (D-2337..D-2340).
//
// One apply path for runner custody actions: the online status/proof/
// issue endpoints and the offline signed-event sync both call
// applyRunnerAction, so the state machine, proof gate, paid gate, and
// order-completion side effects can never drift between online and
// offline. Signed does not mean trusted: sync re-checks actor,
// assignment, store scope, state, proof, and payment on the server.
//
// Decisions (flippable):
// D-2337 device keys are ECDSA P-256; the server stores only the public
//        key, so a database leak cannot forge runner events.
// D-2338 offline actions are custody only (status/proof/issue). Cash,
//        settlement, cancel, and assignment stay online-only: money
//        fails closed and a manager decision is never queued blind.
// D-2339 signed events auto-apply within 72h of client time; later,
//        future-skewed (>5m), replayed, gapped, or chain-broken events
//        are recorded as conflicts for a named human, never applied
//        and never silently dropped.
// D-2340 every authenticated event advances the device chain head, so
//        one conflicted event cannot wedge the rest of the queue; the
//        client re-anchors to the server head returned by sync.

const crypto = require('crypto');
const { AppError } = require('../middleware/errorHandler');
const runnerContract = require('./runnerJobContract');
const runnerCashLedger = require('./runnerCashLedger');
const runnerDispatch = require('./runnerDispatch');
const runnerBond = require('./runnerBond');
const { consumeInventoryForOrder } = require('./restaurantInventoryOrderService');

const OFFLINE_ACTIONS = new Set(['status', 'proof', 'issue']);
// Custody targets a runner may queue offline. Cancelled is a manager
// decision and Completed must arrive through proof or the proof gate.
const OFFLINE_STATUS_TARGETS = new Set(['Ready', 'Picked up', 'En route', 'Assigned']);
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;
const MAX_LATE_SYNC_MS = 72 * 60 * 60 * 1000;
const MAX_BATCH = 50;

function normalizeString(value, max = 255) {
  if (value === undefined || value === null) return null;
  const s = String(value).trim();
  if (!s) return null;
  return s.slice(0, max);
}

// Canonical JSON: sorted keys at every depth, so client and server hash
// and sign byte-identical payloads regardless of key order.
function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

function sha256Hex(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

function payloadHash(payload) {
  return sha256Hex(canonicalJson(payload || {}));
}

// The exact bytes the device signs. Field set is versioned (v:1) so a
// future event shape never verifies against an old signature. Scope
// fields are caller-named (runner: restaurant_id + task_id; portal
// punches: business_id) so one signing core serves every offline queue
// without forking the cryptography (portal Phase 2, D-2345).
function canonicalSigningPayload(event, scopeFields) {
  return canonicalJson({
    v: 1,
    event_id: event.event_id,
    device_id: event.device_id,
    ...scopeFields,
    action: event.action,
    payload: event.payload || {},
    payload_hash: event.payload_hash,
    prev_hash: event.prev_hash || null,
    sequence: Number(event.sequence),
    client_ts: event.client_ts,
  });
}

function signingPayload(event) {
  return canonicalSigningPayload(event, {
    restaurant_id: Number(event.restaurant_id),
    task_id: Number(event.task_id),
  });
}

function eventHash(event) {
  return sha256Hex(signingPayload(event));
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validateEventShape(raw, { restaurantId, deviceId } = {}) {
  if (!raw || typeof raw !== 'object') return 'invalid_event';
  if (!UUID_RE.test(String(raw.event_id || ''))) return 'invalid_event';
  if (String(raw.device_id || '') !== String(deviceId)) return 'device_mismatch';
  if (Number(raw.restaurant_id) !== Number(restaurantId)) return 'restaurant_mismatch';
  if (!Number.isInteger(Number(raw.task_id)) || Number(raw.task_id) <= 0) return 'invalid_event';
  if (!OFFLINE_ACTIONS.has(raw.action)) return 'unsupported_action';
  if (!raw.payload || typeof raw.payload !== 'object' || Array.isArray(raw.payload)) return 'invalid_event';
  if (!/^[0-9a-f]{64}$/.test(String(raw.payload_hash || ''))) return 'invalid_event';
  if (raw.prev_hash !== null && raw.prev_hash !== undefined
    && !/^[0-9a-f]{64}$/.test(String(raw.prev_hash))) return 'invalid_event';
  if (!Number.isInteger(Number(raw.sequence)) || Number(raw.sequence) <= 0) return 'invalid_event';
  if (Number.isNaN(Date.parse(raw.client_ts))) return 'invalid_event';
  if (typeof raw.signature !== 'string' || !raw.signature) return 'invalid_event';
  if (raw.action === 'status' && !OFFLINE_STATUS_TARGETS.has(raw.payload.to_status)) {
    return 'unsupported_action';
  }
  // D-2358: customer codes are online-only; a code must never sit in a
  // queued offline payload on the device.
  if (raw.action === 'proof'
    && (!runnerContract.normalizeProofMethod(raw.payload.method)
      || runnerContract.normalizeProofMethod(raw.payload.method) === 'customer_code'
      || !normalizeString(raw.payload.note, 2000))) return 'invalid_proof';
  if (raw.action === 'issue' && !normalizeString(raw.payload.note, 2000)) return 'invalid_issue';
  return null;
}

function isValidPublicKeyJwk(jwk) {
  if (!jwk || typeof jwk !== 'object') return false;
  if (jwk.kty !== 'EC' || jwk.crv !== 'P-256') return false;
  if (typeof jwk.x !== 'string' || typeof jwk.y !== 'string') return false;
  try {
    crypto.createPublicKey({ key: jwk, format: 'jwk' });
    return true;
  } catch {
    return false;
  }
}

function verifySignedText(publicKeyJwk, text, signatureB64Url) {
  try {
    const key = crypto.createPublicKey({ key: publicKeyJwk, format: 'jwk' });
    const signature = Buffer.from(String(signatureB64Url || ''), 'base64url');
    if (!signature.length) return false;
    return crypto.verify(
      'sha256',
      Buffer.from(text),
      { key, dsaEncoding: 'ieee-p1363' },
      signature
    );
  } catch {
    return false;
  }
}

function verifyEventSignature(publicKeyJwk, event) {
  return verifySignedText(publicKeyJwk, signingPayload(event), event.signature);
}

// Timing truth: client clock never decides legality, it only decides
// whether an event is fresh enough to auto-apply (D-2339).
function timingConflict(clientTs, now = new Date()) {
  const ts = Date.parse(clientTs);
  if (Number.isNaN(ts)) return 'invalid_event';
  if (ts - now.getTime() > MAX_CLOCK_SKEW_MS) return 'clock_skew';
  if (now.getTime() - ts > MAX_LATE_SYNC_MS) return 'late_sync';
  return null;
}

function assertFoodOrderPaidForHandoff(order) {
  const paymentMode = order?.metadata?.paymentMode || order?.metadata?.payment_mode || null;
  const prepaidModes = ['pay_now', 'oxsteed_credit', 'wallet_credit', 'wallet'];
  if (prepaidModes.includes(paymentMode) && order.payment_status !== 'paid') {
    throw new AppError(
      'This order has not been paid yet and cannot be completed',
      409,
      'order_unpaid'
    );
  }
}

async function completeLinkedOrder(client, { restaurantId, task, userId, note, proofId = null }) {
  if (!task.food_order_id) return null;
  const { rows: [orderForHandoff] } = await client.query(
    `SELECT id, payment_status, metadata
       FROM food_orders
      WHERE id = $1 AND restaurant_id = $2 AND fulfillment_type = 'delivery'
      FOR UPDATE`,
    [task.food_order_id, restaurantId]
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
    [task.food_order_id, restaurantId, userId]
  );
  if (!completedOrder) return null;
  await consumeInventoryForOrder(client, {
    restaurantId,
    orderId: completedOrder.id,
    locationId: completedOrder.location_id,
    actorUserId: userId,
  });
  await client.query(
    `INSERT INTO restaurant_kitchen_events
       (restaurant_id, food_order_id, event_type, from_status, to_status, reason, metadata, created_by)
     VALUES ($1,$2,'order_delivery_handoff','ready','completed',$3,$4::jsonb,$5)`,
    [restaurantId, completedOrder.id, normalizeString(note, 1000),
      JSON.stringify(proofId ? { runnerTaskId: task.id, proofId } : { runnerTaskId: task.id }), userId]
  );
  return completedOrder;
}

// Apply one custody action inside the caller's transaction. The task row
// is locked and actor/state are re-checked under the lock, so an online
// reassignment racing an offline replay can never let the previous
// runner complete the job.
async function applyRunnerAction(client, {
  restaurantId, taskId, userId, canManage = false, locationIds = null, action,
}) {
  const params = [restaurantId, taskId];
  let scope = '';
  if (Array.isArray(locationIds)) {
    params.push(locationIds);
    scope = ` AND location_id = ANY($${params.length}::bigint[])`;
  }
  const { rows: [lockedTask] } = await client.query(
    `SELECT * FROM restaurant_runner_tasks
      WHERE restaurant_id = $1 AND id = $2${scope} FOR UPDATE`,
    params
  );
  if (!lockedTask) throw new AppError('Runner task not found', 404, 'runner_task_not_found');
  if (!canManage && (!lockedTask.assigned_to || String(lockedTask.assigned_to) !== String(userId))) {
    throw new AppError('This runner task is assigned to another user', 403, 'runner_task_not_assigned');
  }
  const fromStatus = lockedTask.status;
  const transitions = runnerContract.TASK_TRANSITIONS;

  if (action.type === 'issue') {
    if (fromStatus !== 'Issue' && !transitions[fromStatus]?.has('Issue')) {
      throw new AppError('A terminal runner task cannot report a new issue', 409, 'runner_task_terminal');
    }
    const severity = ['low', 'medium', 'high', 'critical'].includes(
      String(action.severity || '').toLowerCase()
    ) ? String(action.severity).toLowerCase() : 'medium';
    const { rows: [issue] } = await client.query(
      `INSERT INTO restaurant_runner_issue_reports
         (restaurant_id, task_id, severity, note, created_by, issue_type)
       VALUES ($1,$2,$3,$4,$5,$6)
       RETURNING id, task_id, severity, note, created_by, created_at, issue_type, owner_user_id`,
      [restaurantId, taskId, severity, normalizeString(action.note, 2000), userId,
        runnerDispatch.normalizeIssueType(action.issueType)]
    );
    const updated = await client.query(
      `UPDATE restaurant_runner_tasks SET status = 'Issue', updated_at = NOW()
        WHERE restaurant_id = $1 AND id = $2 AND status = $3`,
      [restaurantId, taskId, fromStatus]
    );
    if (!updated.rowCount) throw new AppError('Runner task is no longer available', 409, 'runner_task_conflict');
    return { task: { ...lockedTask, status: 'Issue' }, issue, completedOrder: null, fromStatus };
  }

  let proof = null;
  let toStatus;
  if (action.type === 'proof') {
    if (!transitions[fromStatus]?.has('Completed')) {
      throw new AppError(
        `Runner task cannot move from ${fromStatus} to Completed`,
        409,
        'illegal_runner_status_transition'
      );
    }
    toStatus = 'Completed';
  } else {
    toStatus = action.toStatus;
    if (toStatus !== fromStatus && !transitions[fromStatus]?.has(toStatus)) {
      throw new AppError(
        `Runner task cannot move from ${fromStatus} to ${toStatus}`,
        409,
        'illegal_runner_status_transition'
      );
    }
    if (toStatus === 'Completed' && lockedTask.requires_proof) {
      const { rows: [existing] } = await client.query(
        `SELECT 1 FROM restaurant_runner_proofs WHERE restaurant_id = $1 AND task_id = $2 LIMIT 1`,
        [restaurantId, taskId]
      );
      if (!existing) throw new AppError('Handoff proof is required before completion', 409, 'runner_proof_required');
    }
  }

  if (action.type === 'proof') {
    const method = runnerContract.normalizeProofMethod(action.method);
    // D-2358 proof ladder: cash/high-value proof-required jobs need
    // recipient-name strength or better, online and offline alike.
    let totalCents = 0;
    if (lockedTask.food_order_id) {
      const { rows: [orderRow] } = await client.query(
        'SELECT total_cents FROM food_orders WHERE id = $1 AND restaurant_id = $2',
        [lockedTask.food_order_id, restaurantId]
      );
      totalCents = Number(orderRow?.total_cents || 0);
    }
    runnerCashLedger.assertProofStrength(lockedTask, totalCents, method);
    if (method === 'customer_name' && !normalizeString(action.recipientName, 200)) {
      throw new AppError('Recipient name is required for this proof method', 400, 'proof_recipient_required');
    }
    if (method === 'customer_code') {
      // The online controller counted the attempt and verified the code
      // before this transaction; re-check single-use/expiry under the
      // task lock and consume the code here so replay fails closed.
      if (!action.proofCodeVerified
        || !lockedTask.proof_code_hash
        || lockedTask.proof_code_verified_at
        || !lockedTask.proof_code_expires_at
        || new Date(lockedTask.proof_code_expires_at).getTime() <= Date.now()
        || Number(lockedTask.proof_code_attempts || 0) > runnerCashLedger.PROOF_CODE_MAX_ATTEMPTS) {
        throw new AppError('Customer proof code is invalid or expired', 409, 'runner_proof_code_invalid');
      }
      await client.query(
        `UPDATE restaurant_runner_tasks
            SET proof_code_verified_at = NOW(), proof_code_hash = NULL
          WHERE restaurant_id = $1 AND id = $2`,
        [restaurantId, taskId]
      );
    }
    const { rows: [created] } = await client.query(
      `INSERT INTO restaurant_runner_proofs
         (restaurant_id, task_id, method, note, created_by,
          recipient_name, artifact_reference, artifact_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
       RETURNING id, task_id, method, note, created_by, created_at,
                 recipient_name, dispute_state`,
      [restaurantId, taskId, method,
        normalizeString(action.note, 2000), userId,
        normalizeString(action.recipientName, 200),
        normalizeString(action.artifactReference, 500),
        normalizeString(action.artifactHash, 128)]
    );
    proof = created;
  }

  const updateParams = [toStatus, restaurantId, taskId, fromStatus];
  let updateScope = '';
  if (Array.isArray(locationIds)) {
    updateParams.push(locationIds);
    updateScope = ` AND location_id = ANY($${updateParams.length}::bigint[])`;
  }
  const { rows: [task] } = await client.query(
    `UPDATE restaurant_runner_tasks
        SET status = $1::varchar,
            picked_up_at = CASE WHEN $1::varchar = 'Picked up' AND picked_up_at IS NULL THEN NOW() ELSE picked_up_at END,
            completed_at = CASE WHEN $1::varchar = 'Completed' THEN NOW() ELSE completed_at END,
            handoff_at = CASE WHEN $1::varchar = 'Completed' THEN COALESCE(handoff_at, NOW()) ELSE handoff_at END,
            updated_at = NOW()
      WHERE restaurant_id = $2 AND id = $3 AND status = $4${updateScope}
      RETURNING ${runnerContract.TASK_SUMMARY_RETURNING}`,
    updateParams
  );
  if (!task) throw new AppError('Runner task changed before the update completed', 409, 'runner_task_conflict');

  if (fromStatus === 'Issue' && toStatus !== 'Issue') {
    await client.query(
      `UPDATE restaurant_runner_issue_reports
          SET resolved_at = NOW(), resolved_by = $1
        WHERE restaurant_id = $2 AND task_id = $3 AND resolved_at IS NULL`,
      [userId, restaurantId, taskId]
    );
    await client.query(
      `INSERT INTO restaurant_runner_dispatch_events
         (restaurant_id, location_id, task_id, actor_user_id, event_type, reason)
       VALUES ($1,$2,$3,$4,'issue_resolved',$5)`,
      [restaurantId, task.location_id, taskId, userId, normalizeString(action.note, 1000)]
    );
  }
  if (toStatus === 'Cancelled' && fromStatus !== 'Cancelled') {
    // D-2681: a cancelled job leaves the runner, so its bond cover
    // releases in the same transaction.
    await runnerBond.releaseBondForTask(client, {
      taskId, actorUserId: userId, reason: 'cancelled',
    });
    await client.query(
      `INSERT INTO restaurant_runner_dispatch_events
         (restaurant_id, location_id, task_id, actor_user_id, event_type, from_assigned_to, reason)
       VALUES ($1,$2,$3,$4,'cancelled',$5,$6)`,
      [restaurantId, task.location_id, taskId, userId, lockedTask.assigned_to,
        normalizeString(action.reason ?? action.note, 1000)]
    );
  }

  let completedOrder = null;
  if (toStatus === 'Completed') {
    completedOrder = await completeLinkedOrder(client, {
      restaurantId,
      task: { ...task, food_order_id: lockedTask.food_order_id },
      userId,
      note: action.note,
      proofId: proof?.id || null,
    });
  }
  return { task, proof, completedOrder, fromStatus };
}

module.exports = {
  OFFLINE_ACTIONS,
  OFFLINE_STATUS_TARGETS,
  MAX_CLOCK_SKEW_MS,
  MAX_LATE_SYNC_MS,
  MAX_BATCH,
  canonicalJson,
  payloadHash,
  canonicalSigningPayload,
  signingPayload,
  verifySignedText,
  eventHash,
  validateEventShape,
  isValidPublicKeyJwk,
  verifyEventSignature,
  timingConflict,
  assertFoodOrderPaidForHandoff,
  applyRunnerAction,
};
