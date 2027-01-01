'use strict';
const {userContactRead:contactRead}=require('../security/userContactRead');
const makerContact=[{alias:'r',prefix:'maker',fields:{email:'requested_by_email'},deleted:'null'}];


/**
 * Dual-approval (maker-checker) gate for money movements — ADM-016.
 *
 * Single-admin approval could move money on every rail (job refunds,
 * marketplace refunds, dispute refunds, restaurant payouts, affiliate
 * payouts). Every movement is recorded as pending and only executes after a
 * DIFFERENT admin approves it (audit AD-P1-2: maker-checker on all rails,
 * not only above $500).
 *
 * Threshold (informational only since AD-P1-2):
 *   1. platform_settings.money_dual_approval_threshold_cents
 *   2. env MONEY_DUAL_APPROVAL_THRESHOLD_CENTS
 *   3. default 50000 ($500.00)
 * The threshold no longer gates anything: no setting, env var or caller
 * option can make a registered movement execute on a single admin.
 *
 * Fail-closed rules:
 * - Every movement is queued 'pending' regardless of amount; nothing moves
 *   until a different admin approves. requestMoneyMovementApproval never
 *   returns an unqueued result.
 * - Approval requires a locked row (FOR UPDATE), pending status, and a
 *   checker different from the maker. The executor runs inside the same
 *   transaction that marks the row executed: a crash cannot approve without
 *   executing, nor execute without approving.
 * - Idempotency keys are unique per rail. Replays return the existing row
 *   instead of queuing duplicates.
 */

const pool = require('../db');
const canonical=value=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().filter(k=>value[k]!==undefined).map(k=>[k,canonical(value[k])])):value;
const equalPayload=(a,b)=>JSON.stringify(canonical(a||{}))===JSON.stringify(canonical(b||{}));
const logger = require('../utils/logger');
const AppError = require('../utils/appError');
const { withTransaction } = require('../utils/transaction');

const DEFAULT_THRESHOLD_CENTS = 50000; // $500.00
const SETTING_KEY = 'money_dual_approval_threshold_cents';

function parseThresholdCents(raw) {
  if (raw === null || raw === undefined) return null;
  const n = Number(String(raw).trim());
  if (!Number.isSafeInteger(n) || n <= 0) return null;
  return n;
}

let settingsCacheReader = null;
function setSettingsReader(fn) {
  settingsCacheReader = fn;
}

async function getDualApprovalThresholdCents() {
  // 1. Runtime-tunable platform setting wins when present and valid.
  try {
    const reader = settingsCacheReader
      || require('./platformSettingsCache').readSettingRaw;
    if (typeof reader === 'function') {
      const raw = await reader(SETTING_KEY);
      const parsed = parseThresholdCents(raw);
      if (parsed != null) return parsed;
    }
  } catch (err) {
    logger.warn('[dualApproval] platform setting read failed, falling back', {
      error: err.message,
    });
  }
  // 2. Env var.
  const envParsed = parseThresholdCents(process.env.MONEY_DUAL_APPROVAL_THRESHOLD_CENTS);
  if (envParsed != null) return envParsed;
  // 3. Built-in default (confirmed $500, 2026-10-31; audit item 12).
  return DEFAULT_THRESHOLD_CENTS;
}

async function movementRequiresDualApproval(amountCents) {
  const threshold = await getDualApprovalThresholdCents();
  return Number(amountCents) >= threshold;
}

// ─── Executor registry ──────────────────────────────────────────────
// Executors perform the actual money movement for a rail. They receive the
// stored payload and an object with the checker identity, and must be
// idempotent (the approval row lock prevents concurrent execution, but a
// retried executor after a crash must not double-move money).
const executors = new Map();

function registerMoneyMovementExecutor(movementType, fn) {
  if (typeof fn !== 'function') throw new Error('executor must be a function');
  executors.set(movementType, fn);
}

function getMoneyMovementExecutor(movementType) {
  return executors.get(movementType) || null;
}

function namespacedIdempotencyKey(movementType, supplied) {
  const candidate = String(supplied || '').trim();
  if (!candidate) {
    throw new AppError('Idempotency-Key is required for money movements', 400, 'money_movement_idempotency_required');
  }
  if (!/^[A-Za-z0-9:._-]{8,255}$/.test(candidate)) {
    throw new AppError('A valid idempotency key is required', 400, 'money_movement_idempotency_invalid');
  }
  return `dual-approval:${movementType}:${candidate}`;
}

const MAX_REFILE_AFTER_REJECTION = 5;

/**
 * Queue a money movement for dual approval. Never moves money itself.
 *
 * Always returns { queued: true, approval, replay }. Callers still pass
 * forceQueue: true (pinned by forceQueueRails.test.js) but the service no
 * longer honors a below-threshold bypass, so a call site that omits it or
 * passes false is still queued.
 */
async function requestMoneyMovementApproval({
  movementType,
  referenceKey,
  amountCents,
  currencyCode = 'USD',
  requestedBy,
  idempotencyKey,
  payload = {},
}) {
  // Self-healing registration: the executors are registered at server
  // startup (routes/admin.js), but a rail reached without that wiring must
  // fail closed, never silently skip dual approval.
  if (!executors.has(movementType)) {
    try {
      require('./moneyMovementExecutors').registerMoneyMovementExecutors();
    } catch (err) {
      logger.error('[dualApproval] executor registration failed', { error: err.message });
    }
  }
  if (!movementType || !executors.has(movementType)) {
    throw new AppError(`Unknown money movement type: ${movementType}`, 500, 'money_movement_unknown_type');
  }
  if (!referenceKey) throw new AppError('referenceKey is required', 400, 'money_movement_reference_required');
  const amount = Number(amountCents);
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new AppError('amountCents must be a positive integer', 400, 'money_movement_invalid_amount');
  }
  if (!requestedBy) throw new AppError('requestedBy is required', 400, 'money_movement_actor_required');

  const baseKey = namespacedIdempotencyKey(movementType, idempotencyKey);
  return withTransaction(pool, async (client) => {
    // C-16: a rejected approval is a closed decision, not a live request. The
    // same movement (deterministic key, same amount) may be filed again; the
    // retry gets its own suffixed key so the rejected row stays as history.
    // A job refund can have only one open decision across maker types/keys.
    // Lock the reference (not the user) before reading pending decisions.
    if(movementType==='job_refund')await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[String(referenceKey)]);
    let key = baseKey;
    for (let attempt = 0; attempt <= MAX_REFILE_AFTER_REJECTION; attempt += 1) {
      const existing = await client.query(
        'SELECT * FROM money_movement_approvals WHERE idempotency_key = $1 FOR UPDATE',
        [key]
      );
      if (!existing.rows.length) break;
      const row = existing.rows[0];
      if (row.movement_type !== movementType
        || Number(row.amount_cents) !== amount
        || String(row.reference_key) !== String(referenceKey)
        || String(row.requested_by)!==String(requestedBy)
        || String(row.currency_code).toUpperCase()!==String(currencyCode||'USD').toUpperCase()
        || !equalPayload(typeof row.payload==='string'?JSON.parse(row.payload):row.payload,payload)) {
        throw new AppError('Idempotency key was already used for different movement details', 409, 'money_movement_idempotency_conflict');
      }
      if (row.status !== 'rejected') {
        return { queued: true, approval: row, replay: true };
      }
      if (attempt === MAX_REFILE_AFTER_REJECTION) {
        throw new AppError('This movement was rejected too many times; start a new request', 409, 'money_movement_refile_limit');
      }
      key = `${baseKey}:refile:${attempt + 1}`;
    }
    if(movementType==='job_refund'){
      const {rows}=await client.query("SELECT id FROM money_movement_approvals WHERE movement_type='job_refund' AND reference_key=$1 AND status IN ('pending','approved') LIMIT 1",[referenceKey]);
      if(rows.length)throw new AppError('A refund request is already open for this job',409,'customer_refund_already_open');
    }
    const inserted = await client.query(
      `INSERT INTO money_movement_approvals
         (movement_type, reference_key, amount_cents, currency_code, requested_by, idempotency_key, payload)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [movementType, String(referenceKey), amount, String(currencyCode || 'USD').toUpperCase().slice(0, 3),
        requestedBy, key, JSON.stringify(payload || {})]
    );
    const approval = inserted.rows[0];
    // Fail closed: an INSERT ... RETURNING that yields no row must never
    // surface as a raw TypeError on approval.id below. Every money rail
    // (A3, D-1002) force-queues through here, so a silent queue failure
    // would look like a successful queue to the maker.
    if (!approval) {
      throw new AppError('Money movement approval could not be queued', 500, 'money_movement_queue_failed');
    }
    logger.info('[dualApproval] money movement queued for second approval', {
      approvalId: approval.id, movementType, referenceKey, amountCents: amount, requestedBy,
    });
    return { queued: true, approval, replay: false };
  }, 'dual_approval_request');
}

/**
 * Decide a pending approval. The checker must differ from the maker and must
 * have proven a fresh step-up challenge (verified by the caller before
 * invoking). On 'approve', the rail executor runs inside the same
 * transaction that flips the row to executed.
 */
async function decideMoneyMovementApproval({ approvalId, approverId, decision, reason, reviewedTransferAt }) {
  if (!['approve', 'reject'].includes(decision)) {
    throw new AppError('Decision must be approve or reject', 400, 'money_movement_invalid_decision');
  }
  if (!approverId) throw new AppError('approverId is required', 400, 'money_movement_actor_required');

  const outcome = await withTransaction(pool, async (client) => {
    const { rows } = await client.query(
      'SELECT * FROM money_movement_approvals WHERE id = $1 FOR UPDATE',
      [approvalId]
    );
    const approval = rows[0];
    if (!approval) throw new AppError('Approval request not found', 404, 'money_movement_not_found');
    if (approval.status !== 'pending') {
      throw new AppError(
        `Approval request is already ${approval.status}`,
        409,
        'money_movement_not_pending'
      );
    }
    // Maker-checker: the requester can never approve their own movement.
    // (Also enforced by the DB CHECK constraint as a second line of defense.)
    if (String(approval.requested_by) === String(approverId)) {
      throw new AppError('The requesting admin cannot approve their own money movement', 403, 'money_movement_self_approval');
    }

    if (decision === 'reject') {
      // The checker can have authorized a durable provider attempt before
      // its outer decision transaction failed. A rejection must not discard
      // that money authority while the provider result is still unresolved.
      if(approval.movement_type==='job_refund'){
        const {rows:authorized}=await client.query(`SELECT id FROM payment_refund_attempts
          WHERE movement_approval_id=$1 AND execution_authorized_at IS NOT NULL LIMIT 1`,[approval.id]);
        if(authorized.length)throw new AppError('This refund has an authorized provider attempt. Reconcile or retry its existing approval instead of rejecting it.',409,'refund_approval_reconciliation_required');
      }
      const rejected = await client.query(
        `UPDATE money_movement_approvals
            SET status = 'rejected', decided_by = $2, decided_at = NOW(),
                decision_reason = $3, updated_at = NOW()
          WHERE id = $1
          RETURNING *`,
        [approvalId, approverId, reason ? String(reason).slice(0, 1000) : null]
      );
      logger.info('[dualApproval] money movement rejected', {
        approvalId, movementType: approval.movement_type, decidedBy: approverId,
      });
      return { approval: rejected.rows[0], executed: false };
    }

    if (!executors.has(approval.movement_type)) {
      try {
        require('./moneyMovementExecutors').registerMoneyMovementExecutors();
      } catch (err) {
        logger.error('[dualApproval] executor registration failed', { error: err.message });
      }
    }
    const executor = getMoneyMovementExecutor(approval.movement_type);
    if (!executor) {
      throw new AppError(
        `No executor registered for movement type ${approval.movement_type}`,
        500,
        'money_movement_no_executor'
      );
    }
    let payload = approval.payload;
    if (typeof payload === 'string') {
      try { payload = JSON.parse(payload); } catch { payload = {}; }
    }
    if(approval.movement_type==='restaurant_credit_funding_verify'&&payload?.fundingQuoteId){
      if(typeof reviewedTransferAt!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(reviewedTransferAt)||!Number.isFinite(Date.parse(reviewedTransferAt))||
        new Date(reviewedTransferAt).toISOString()!==payload.reviewedTransferAt)
        throw new AppError('Independently verify the exact transfer time from payment evidence before approval',409,'credit_funding_transfer_evidence_required');
    }
    // The executor moves the money. It runs inside this transaction's
    // scope: if it throws, everything (including the approval flip) rolls
    // back and the request stays pending for a safe retry.
    let result;
    try {
      result = await executor({
        approval,
        payload: payload || {},
        approverId,
        requestedBy: approval.requested_by,
        client,
      });
    } catch (err) {
      logger.error('[dualApproval] executor failed; approval stays pending', {
        approvalId, movementType: approval.movement_type, error: err.message,
      });
      throw err;
    }
    const finalStatus=result?.refundAttemptStatus==='pending'?'approved':['failed','canceled'].includes(result?.refundAttemptStatus)?'failed':'executed';
    const executed = await client.query(
      `UPDATE money_movement_approvals
          SET status = $4, decided_by = $2, decided_at = NOW(),
              executed_at = CASE WHEN $4='executed' THEN NOW() ELSE NULL END, result = $3, updated_at = NOW()
        WHERE id = $1
        RETURNING *`,
      [approvalId, approverId, JSON.stringify(result || { ok: true }),finalStatus]
    );
    logger.info('[dualApproval] money movement decision recorded', {
      status:finalStatus,
      approvalId, movementType: approval.movement_type, decidedBy: approverId,
    });
    return { approval: executed.rows[0], executed: finalStatus==='executed', result };
  }, 'dual_approval_decide');
  try { await outcome.result?.afterCommit?.(); }
  catch (err) { logger.error('Money movement notification failed after commit', { approvalId, error: err.message }); }
  return outcome;
}

async function listPendingMoneyMovementApprovals({ limit = 50, offset = 0 } = {}) {
  const parsed = Math.min(200, Math.max(1, parseInt(limit, 10) || 50));
  const safeOffset = Math.max(0, parseInt(offset, 10) || 0);
  const { rows } = await pool.query(
    `SELECT a.*,
            ${contactRead.projectJoined(makerContact)},
            r.first_name AS requested_by_first_name,
            r.last_name AS requested_by_last_name
       FROM money_movement_approvals a
       LEFT JOIN users r ON r.id = a.requested_by
      WHERE a.status = 'pending'
      ORDER BY a.requested_at ASC, a.id ASC
      LIMIT $1 OFFSET $2`,
    [parsed, safeOffset]
  );
  const count = await pool.query("SELECT COUNT(*)::int AS total FROM money_movement_approvals WHERE status = 'pending'");
  // Finding 36: resolve the subject (restaurant name, top-up/order/case
  // status) and the maker reason per movement type, so the checker does
  // not approve blind from a UUID and an amount. Lookups are best-effort:
  // a missing subject row degrades to the reference key, never to a
  // failed list.
  const enriched = await Promise.all(rows.map(async (raw) => {
    const row=contactRead.hydrateJoined(raw,makerContact);
    let payload = row.payload;
    if (typeof payload === 'string') {
      try { payload = JSON.parse(payload); } catch { payload = {}; }
    }
    payload = payload || {};
    const reason = payload.reason || payload.reviewNote || payload.review_note || null;
    let resolvedSubject = null;
    let subjectStatus = null;
    try {
      if (row.movement_type === 'restaurant_payout' && payload.payoutId) {
        const { rows: [payout] } = await pool.query(
          `SELECT p.status, fr.display_name AS restaurant_name FROM restaurant_payouts p
             JOIN food_restaurants fr ON fr.id = p.restaurant_id WHERE p.id = $1`,
          [payload.payoutId]
        );
        if (payout) { resolvedSubject = `${payout.restaurant_name || 'Restaurant'} - payout ${payload.payoutId}`; subjectStatus = payout.status; }
      } else if (row.movement_type === 'restaurant_topup_clawback' && payload.topupId) {
        const { rows: [topup] } = await pool.query(
          `SELECT t.status, fr.display_name AS restaurant_name FROM restaurant_topups t
             JOIN food_restaurants fr ON fr.id = t.restaurant_id WHERE t.id = $1`,
          [payload.topupId]
        );
        if (topup) { resolvedSubject = `${topup.restaurant_name || 'Restaurant'} - top-up ${payload.topupId}`; subjectStatus = topup.status; }
      } else if (row.movement_type === 'restaurant_credit_funding_verify' && payload.submissionId) {
        const { rows: [submission] } = await pool.query(
          `SELECT s.status, fr.display_name AS restaurant_name FROM restaurant_credit_funding_submissions s
             JOIN food_restaurants fr ON fr.id = s.restaurant_id WHERE s.id = $1`,
          [payload.submissionId]
        );
        if (submission) { resolvedSubject = `${submission.restaurant_name || 'Restaurant'} - credit reserve funding ${payload.submissionId}`; subjectStatus = submission.status; }
      } else if ((row.movement_type === 'food_refund' || row.movement_type === 'agent_food_refund') && payload.orderId) {
        const { rows: [order] } = await pool.query(
          `SELECT fo.payment_status, fr.display_name AS restaurant_name FROM food_orders fo
             JOIN food_restaurants fr ON fr.id = fo.restaurant_id WHERE fo.id = $1`,
          [payload.orderId]
        );
        if (order) { resolvedSubject = `${order.restaurant_name || 'Restaurant'} - order ${payload.orderId}`; subjectStatus = order.payment_status; }
      } else if (row.movement_type === 'marketplace_refund' && payload.orderId) {
        // The amount is the total value returned (cash plus bonus
        // share at par); the checker sees the order state and the
        // bonus portion instead of approving a bare amount.
        const { rows: [order] } = await pool.query(
          `SELECT status, total_cents, bonus_paid_minor, credit_paid_minor FROM marketplace_orders WHERE id = $1`,
          [payload.orderId]
        );
        if (order) {
          const bonusShare = Number(payload.bonusShareMinor || 0);
          const creditShare = Number(payload.creditShareMinor || 0);
          resolvedSubject = `Marketplace order ${payload.orderId} (total ${order.total_cents} cents`
            + (bonusShare > 0 ? `, includes ${bonusShare} bonus restored` : '')
            + (creditShare > 0 ? `, includes ${creditShare} OxSteed Credit restored` : '') + ')';
          subjectStatus = order.status;
        }
      } else if (row.movement_type === 'job_refund' && payload.jobId) {
        // G1-B8: a customer- or business-filed job refund. The checker
        // sees the job title and status, not just a job id and an amount.
        const { rows: [job] } = await pool.query(
          `SELECT title, status FROM jobs WHERE id = $1`,
          [payload.jobId]
        );
        if (job) { resolvedSubject = `Job ${payload.jobId}: ${job.title || 'Untitled job'}`; subjectStatus = job.status; }
      } else if (row.movement_type === 'support_resolution_refund' && payload.caseId) {
        const { rows: [supportCase] } = await pool.query(
          `SELECT rsc.status, fr.display_name AS restaurant_name FROM restaurant_support_cases rsc
             JOIN food_restaurants fr ON fr.id = rsc.restaurant_id WHERE rsc.id = $1`,
          [payload.caseId]
        );
        if (supportCase) { resolvedSubject = `${supportCase.restaurant_name || 'Restaurant'} - support case ${payload.caseId}`; subjectStatus = supportCase.status; }
      } else if (row.movement_type === 'invest_distribution' && payload.opportunityId) {
        const { rows: [opportunity] } = await pool.query(
          `SELECT o.title, p.amount_cents AS position_cents
             FROM investment_opportunities o
             LEFT JOIN investment_positions p ON p.id = $2 AND p.opportunity_id = o.id
            WHERE o.id = $1`,
          [payload.opportunityId, payload.positionId || null]
        );
        if (opportunity) {
          resolvedSubject = `${opportunity.title || 'Opportunity'} - distribution to position ${payload.positionId}`;
          subjectStatus = opportunity.position_cents != null ? `position ${opportunity.position_cents} cents` : null;
        }
      } else if (row.movement_type === 'funding_instructions_change') {
        // R-2: no money amount; the checker reads the country/currency and
        // the proposed text itself (truncated) instead of a placeholder cent.
        const snippet = String(payload.instructions || '').replace(/\s+/g, ' ').slice(0, 160);
        resolvedSubject = `Funding instructions ${payload.countryCode}/${payload.currencyCode} (${payload.isActive === false ? 'inactive' : 'active'}): ${snippet}`;
      } else if (row.movement_type === 'restaurant_credit_approval') {
        resolvedSubject = `${payload.restaurantName || 'Restaurant'} - approve for restaurant credit (restaurant ${payload.restaurantId})`;
        subjectStatus = payload.previousStatus || null;
      } else if (row.movement_type === 'restaurant_payout_connect' || row.movement_type === 'restaurant_payout_disconnect') {
        const { rows: [connectRestaurant] } = await pool.query(
          `SELECT display_name FROM food_restaurants WHERE id = $1`,
          [payload.restaurantId]
        );
        const verb = row.movement_type === 'restaurant_payout_connect' ? 'connect' : 'disconnect';
        resolvedSubject = `${connectRestaurant?.display_name || 'Restaurant'} - ${verb} Stripe payout account (restaurant ${payload.restaurantId})`;
      } else if (row.movement_type === 'fee_config_change') {
        // Item 12: no money amount and no subject row to resolve; the
        // payload itself is the subject, so the checker reviews the exact
        // key and old/new values instead of a UUID and a placeholder cent.
        if (payload.kind === 'reset') resolvedSubject = 'Fee reset to defaults';
        else if (payload.key) resolvedSubject = `Fee ${payload.key}: ${payload.oldValue} to ${payload.newValue}`;
      }
    } catch { /* best-effort only */ }
    return { ...row, resolvedSubject, subjectStatus, movementReason: reason };
  }));
  return { approvals: enriched, total: Number(count.rows[0]?.total || 0), limit: parsed, offset: safeOffset };
}

/**
 * Highest id among DECIDED (non-pending) approvals for a movement type and
 * reference key, as a string ('0' when none). Config-style rails whose
 * natural idempotency key repeats (the same restaurant approved again, the
 * same payout connection toggled back) fold this into their default key so
 * a new request after an executed or rejected one queues afresh instead of
 * replaying the old terminal row, while repeated requests against one
 * pending approval still dedupe.
 */
async function getLatestDecidedApprovalId(movementType, referenceKey) {
  const { rows } = await pool.query(
    `SELECT COALESCE(MAX(id), 0)::text AS id
       FROM money_movement_approvals
      WHERE movement_type = $1 AND reference_key = $2 AND status <> 'pending'`,
    [movementType, String(referenceKey)]
  );
  return String(rows[0]?.id || '0');
}

async function getMoneyMovementApproval(approvalId) {
  const { rows } = await pool.query(
    'SELECT * FROM money_movement_approvals WHERE id = $1',
    [approvalId]
  );
  return rows[0] || null;
}

module.exports = {
  DEFAULT_THRESHOLD_CENTS,
  getDualApprovalThresholdCents,
  movementRequiresDualApproval,
  requestMoneyMovementApproval,
  decideMoneyMovementApproval,
  listPendingMoneyMovementApprovals,
  getMoneyMovementApproval,
  getLatestDecidedApprovalId,
  registerMoneyMovementExecutor,
  getMoneyMovementExecutor,
  setSettingsReader,
};
