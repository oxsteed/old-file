'use strict';
const { userContactRead:contactRead }=require('../security/userContactRead');


/**
 * Agent OxSteed Credit adjustments with a two-person rule.
 *
 * This is hand-moved money on the credit rail, so human supervision is the
 * fail-safe. The rule set:
 *
 *   - Every propose requires a non-empty reason and a client-generated
 *     idempotency key (retries with the same key return the existing row,
 *     never a duplicate). No money moves at propose time.
 *   - Every proposal creates a PENDING row and a DIFFERENT admin must approve
 *     before anything posts. Self-approval is a hard 403 in code (approver id
 *     !== proposer id), not just UI convention.
 *   - Money moves only inside a single transaction that also flips the row
 *     to 'applied' and records before/after balances. A disabled or frozen
 *     rail, or any posting failure, fails closed: the row stays pending and
 *     nothing posts. Nothing half-moves.
 *   - DAILY_ADJUSTMENT_CAP_CENTS ($500.00): per proposing admin, per
 *     UTC calendar day, on the absolute value of applied adjustments.
 *   - The ledger posting reuses the existing 'adjustment' journal path
 *     (treasury <-> customer_wallet), so all ledger invariants, capacity
 *     checks, and idempotency semantics stay in one place.
 *   - Every propose / approve / reject / cancel / apply writes an entry to
 *     oxsteed_credit_audit_events with actor, reason, amount and
 *     before/after balances.
 *
 * Account identification: adjustments target a customer's credit wallet,
 * identified by customer_id (the users.id the wallet is keyed on).
 * Multi-currency is supported through assertSupportedCreditCurrency.
 *
 * Control-plane note: this console and the Super Admin adjustments endpoint
 * both require maker-checker approval for every amount. There is no amount
 * threshold or environment override that can bypass the two-person rule.
 */

const pool = require('../db');
const AppError = require('../utils/appError');
const logger = require('../utils/logger');
const { withTransaction } = require('../utils/transaction');
const creditService = require('../services/oxsteedCreditService');
const { evaluateFundingCompliance } = require('../services/fiatComplianceService');
// ADM-186: the approver must prove a fresh step-up challenge before money
// moves, matching the super-admin checker path in decidePendingAction.
const { issueStepupChallenge, verifyStepupChallenge } = require('../services/stepupChallengeService');

const {
  assertCreditRailEnabled,
  adjustCustomerCreditInTransaction,
  parseAmountCents,
  assertSupportedCreditCurrency,
  normalizeString,
} = creditService;

// Every credit adjustment requires a distinct proposer and approver. Keep a
// named constant for response compatibility, but deliberately do not read an
// environment threshold that could weaken maker-checker controls.
const TWO_PERSON_THRESHOLD_CENTS = 0;
// Per proposing admin, per UTC calendar day, on abs(amount) of applied rows.
const DAILY_ADJUSTMENT_CAP_CENTS = 50000; // $500.00

const VALID_STATUSES = ['pending', 'approved', 'applied', 'rejected', 'cancelled'];

function requestContext(req) {
  return {
    correlationId: req.correlationId || req.get?.('X-Request-ID') || null,
    requestIp: req.ip || null,
  };
}

function parseSignedAmountCents(value) {
  const amount = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (!Number.isSafeInteger(amount) || amount === 0) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      amountCents: 'Must be a non-zero integer number of cents (positive = credit, negative = debit)',
    });
  }
  // Reuse the rail's own ceiling so adjustments can never exceed what the
  // rail allows any single transaction to be.
  parseAmountCents(Math.abs(amount), 'amountCents');
  return amount;
}

function parseUuidField(value, fieldName) {
  const normalized = normalizeString(value, 64);
  if (!/^[0-9a-fA-F-]{36}$/.test(normalized || '')) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      [fieldName]: 'Must be a valid UUID',
    });
  }
  return normalized;
}

function parseReason(value) {
  const reason = normalizeString(value, 2000);
  if (!reason || !reason.trim()) {
    throw new AppError('A reason is required for credit adjustments', 400, 'credit_adjustment_reason_required');
  }
  return reason.trim();
}

function parseIdempotencyKey(value) {
  const key = normalizeString(value, 160);
  if (!key) {
    throw new AppError('An idempotency key is required for credit adjustments', 400, 'credit_idempotency_key_required');
  }
  return key;
}

function formatAdjustment(row) {
  if (!row) return null;
  return {
    id: row.id,
    customerId: row.customer_id,
    disputeId: row.dispute_id || null,
    reconciliationExceptionId: row.reconciliation_exception_id || null,
    amountCents: Number(row.amount_cents),
    direction: Number(row.amount_cents) >= 0 ? 'credit' : 'debit',
    currencyCode: row.currency_code,
    reason: row.reason,
    proposedBy: row.proposed_by,
    approvedBy: row.approved_by,
    status: row.status,
    idempotencyKey: row.idempotency_key,
    beforeBalanceCents: row.before_balance_cents === null ? null : Number(row.before_balance_cents),
    afterBalanceCents: row.after_balance_cents === null ? null : Number(row.after_balance_cents),
    rejectReason: row.reject_reason,
    ledgerTransactionId: row.ledger_transaction_id,
    proposedAt: row.proposed_at,
    approvedAt: row.approved_at,
    appliedAt: row.applied_at,
    decidedAt: row.decided_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    requiresSecondApproval: true,
  };
}

async function writeAdjustmentAudit(client, {
  actionType, actorUserId, adjustment, customerId, reason,
  beforeCents, afterCents, correlationId, requestIp, extra = {},
}) {
  await client.query(
    `INSERT INTO oxsteed_credit_audit_events
       (action_type, actor_user_id, customer_id, resource_type, resource_id,
        reason, correlation_id, request_ip, before_state, after_state, metadata)
     VALUES ($1, $2, $3, 'credit_adjustment', $4, $5, $6, $7, $8::jsonb, $9::jsonb, $10::jsonb)`,
    [
      actionType,
      actorUserId || null,
      customerId || null,
      String(adjustment.id),
      reason || null,
      correlationId || null,
      requestIp || null,
      JSON.stringify({
        status: adjustment.status,
        amountCents: Number(adjustment.amount_cents),
        beforeBalanceCents: beforeCents === undefined ? null : beforeCents,
      }),
      JSON.stringify({
        status: adjustment.status,
        amountCents: Number(adjustment.amount_cents),
        afterBalanceCents: afterCents === undefined ? null : afterCents,
        approvedBy: adjustment.approved_by,
      }),
      JSON.stringify({ twoPersonThresholdCents: TWO_PERSON_THRESHOLD_CENTS, ...extra }),
    ]
  );
}

async function findAdjustmentForUpdate(client, id) {
  const { rows } = await client.query(
    `SELECT * FROM credit_adjustments WHERE id = $1 FOR UPDATE`,
    [id]
  );
  return rows[0] || null;
}

async function assertDailyCap(client, proposedBy, additionalCents) {
  // Review P1-250: serialize cap checks per proposer so two concurrent
  // approvals cannot both read the same "used today" total.
  // The lock is taken in the same statement (CTE joined below).
  const { rows } = await client.query(
    `WITH cap_lock AS (SELECT pg_advisory_xact_lock(hashtext($2)) AS locked)
     SELECT COALESCE(SUM(ABS(ca.amount_cents)), 0)::bigint AS used_today
       FROM cap_lock
       LEFT JOIN credit_adjustments ca
         ON ca.proposed_by = $1
        AND ca.status = 'applied'
        AND ca.applied_at >= (NOW() AT TIME ZONE 'UTC')::date`,
    [proposedBy, `agent-credit-adjustment-cap:${proposedBy}`]
  );
  const usedToday = Number(rows[0]?.used_today || 0);
  if (usedToday + Math.abs(additionalCents) > DAILY_ADJUSTMENT_CAP_CENTS) {
    throw new AppError(
      'Daily credit adjustment cap exceeded for this admin',
      422,
      'credit_adjustment_daily_cap_exceeded',
      {
        dailyCapCents: String(DAILY_ADJUSTMENT_CAP_CENTS),
        usedTodayCents: String(usedToday),
        requestedCents: String(Math.abs(additionalCents)),
      }
    );
  }
}

async function readWalletBalanceForUpdate(client, customerId, currencyCode) {
  const { rows } = await client.query(
    `SELECT balance_cents FROM oxsteed_credit_accounts
      WHERE account_type = 'customer_wallet'
        AND customer_id = $1
        AND currency_code = $2
        FOR UPDATE`,
    [customerId, currencyCode]
  );
  return rows[0] ? Number(rows[0].balance_cents) : null;
}

/**
 * Move the money and finalize the adjustment row, atomically.
 *
 * Callers must hold the adjustment row FOR UPDATE and must have verified the
 * row is in a state that allows applying ('pending' or 'approved').
 * Rail assertions run first so a disabled/frozen rail or a posting failure
 * rolls everything back and the row stays 'pending' (fail closed).
 */
async function applyAdjustmentPosting(client, adjustment, {
  actorUserId, approverId = null, correlationId, requestIp,
}) {
  // Fail closed: rail disabled or frozen, or unreadable freeze state,
  // throws before any money moves.
  await assertCreditRailEnabled(client);

  // Serialize concurrent applies for the same adjustment; the row lock plus
  // the status check makes double-apply impossible.
  await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`agent-credit-adjustment:${adjustment.id}`]);

  await assertDailyCap(client, adjustment.proposed_by, adjustment.amount_cents);

  const beforeBalanceCents = await readWalletBalanceForUpdate(client, adjustment.customer_id, adjustment.currency_code);
  const absAmount = Math.abs(Number(adjustment.amount_cents));
  const direction = Number(adjustment.amount_cents) >= 0 ? 'credit' : 'debit';

  const { transaction } = await adjustCustomerCreditInTransaction(client, {
    customerId: adjustment.customer_id,
    amountCents: absAmount,
    currencyCode: adjustment.currency_code,
    direction,
    // Namespaced so the ledger posting is idempotent per adjustment and
    // cannot collide with other adjustment sources.
    idempotencyKey: `agent-credit-adjustment:${adjustment.id}:${adjustment.idempotency_key}`,
    actorType: 'admin',
    actorUserId,
    reason: adjustment.reason,
    referenceType: 'agent_credit_adjustment',
    referenceId: `credit_adjustment:${adjustment.id}`,
    correlationId,
    requestIp,
    metadata: { direction, adjustmentId: String(adjustment.id), twoPerson: approverId !== null && String(approverId) !== String(adjustment.proposed_by) },
  });

  const afterBalanceCents = await readWalletBalanceForUpdate(client, adjustment.customer_id, adjustment.currency_code);

  const { rows } = await client.query(
    `UPDATE credit_adjustments
        SET status = 'applied',
            approved_by = COALESCE($2, approved_by),
            approved_at = COALESCE(approved_at, CASE WHEN $2 IS NULL THEN NULL ELSE NOW() END),
            before_balance_cents = $3,
            after_balance_cents = $4,
            ledger_transaction_id = $5,
            applied_at = NOW(),
            decided_at = NOW(),
            updated_at = NOW()
      WHERE id = $1
      RETURNING *`,
    [
      adjustment.id,
      approverId,
      beforeBalanceCents,
      afterBalanceCents,
      transaction?.id ? String(transaction.id) : null,
    ]
  );
  const applied = rows[0];

  await writeAdjustmentAudit(client, {
    actionType: 'credit.agent_adjustment.applied',
    actorUserId,
    adjustment: applied,
    customerId: applied.customer_id,
    reason: applied.reason,
    beforeCents: beforeBalanceCents,
    afterCents: afterBalanceCents,
    correlationId,
    requestIp,
  });

  logger.info('[AgentCreditAdjustment] applied', {
    adjustmentId: applied.id,
    customerId: applied.customer_id,
    amountCents: applied.amount_cents,
    approvedBy: applied.approved_by,
  });

  return applied;
}

/**
 * POST /agent/credit-adjustments
 * Propose an adjustment. The row stays PENDING until a different admin
 * approves it. No money moves at proposal time.
 * Same idempotency key returns the existing row (replayed: true).
 */
async function proposeAdjustment(req, res, next) {
  try {
    const adminId = req.user?.id;
    if (!adminId) throw new AppError('Unauthorized.', 401, 'unauthorized');

    const customerId = parseUuidField(req.body?.customerId ?? req.body?.customer_id, 'customerId');
    const amountCents = parseSignedAmountCents(req.body?.amountCents ?? req.body?.amount_cents);
    const currencyCode = assertSupportedCreditCurrency(req.body?.currencyCode ?? req.body?.currency_code ?? 'USD');
    const reason = parseReason(req.body?.reason);
    const idempotencyKey = parseIdempotencyKey(req.body?.idempotencyKey ?? req.body?.idempotency_key);
    const { correlationId, requestIp } = requestContext(req);

    // Group 13 Slice 4e (673, D-375): an optional dispute link, set at
    // propose time only. The dispute must belong to the same customer;
    // unknown or other-customer disputes are 404, same as the customer
    // evidence reads, so the link can never attribute an adjustment to
    // someone else's case.
    const rawDisputeId = req.body?.disputeId ?? req.body?.dispute_id ?? null;
    let disputeId = null;
    if (rawDisputeId !== null && rawDisputeId !== undefined && String(rawDisputeId).trim() !== '') {
      disputeId = parseUuidField(rawDisputeId, 'disputeId');
      const { rows: disputeRows } = await pool.query(
        `SELECT id, customer_id FROM oxsteed_credit_disputes WHERE id = $1`,
        [disputeId]
      );
      if (!disputeRows[0] || String(disputeRows[0].customer_id) !== String(customerId)) {
        throw new AppError('Credit dispute not found', 404, 'credit_dispute_not_found');
      }
    }

    // Group 13 Slice 4h (687, D-395): an optional reconciliation-exception
    // link, set at propose time. The exception must exist (404 otherwise);
    // no customer-consistency check is applied because exceptions are not
    // customer-scoped records — the link is the proposing admin's assertion
    // that this adjustment resolves that exception. A replayed propose
    // returns the original row unchanged; link afterwards via the
    // link-exception endpoint instead.
    const rawReconExceptionId = req.body?.reconciliationExceptionId ?? req.body?.reconciliation_exception_id ?? null;
    let reconciliationExceptionId = null;
    if (rawReconExceptionId !== null && rawReconExceptionId !== undefined && String(rawReconExceptionId).trim() !== '') {
      reconciliationExceptionId = parseUuidField(rawReconExceptionId, 'reconciliationExceptionId');
      const { rows: exceptionRows } = await pool.query(
        `SELECT id FROM reconciliation_exceptions WHERE id = $1`,
        [reconciliationExceptionId]
      );
      if (!exceptionRows[0]) {
        throw new AppError('Reconciliation exception not found', 404, 'reconciliation_exception_not_found');
      }
    }

    // Administrative adjustments can increase a customer's stored value just
    // like a top-up. Run the same identity and sanctions choke point before
    // creating the pending row; the checker cannot approve around a failed
    // compliance decision.
    await evaluateFundingCompliance({
      customerId,
      amountCents: Math.abs(amountCents),
      currencyCode,
      fundingMethod: 'agent_credit_adjustment',
      actorUserId: adminId,
      requestIp,
      correlationId,
    });

    const result = await withTransaction(pool, async (client) => {
      // Idempotent propose: first writer wins; concurrent losers read the
      // winner's row instead of creating a duplicate.
      await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`agent-credit-adjustment-propose:${idempotencyKey}`]);
      const { rows: inserted } = await client.query(
        `INSERT INTO credit_adjustments
           (customer_id, dispute_id, reconciliation_exception_id, amount_cents, currency_code, reason, proposed_by, idempotency_key, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending')
         ON CONFLICT (idempotency_key) DO NOTHING
         RETURNING *`,
        [customerId, disputeId, reconciliationExceptionId, amountCents, currencyCode, reason, adminId, idempotencyKey]
      );
      let row = inserted[0];
      let replayed = false;
      if (!row) {
        replayed = true;
        const { rows } = await client.query(
          `SELECT * FROM credit_adjustments WHERE idempotency_key = $1`,
          [idempotencyKey]
        );
        row = rows[0];
      }
      if (!row) throw new AppError('Adjustment proposal failed', 500, 'credit_adjustment_propose_failed');

      if (!replayed) {
        await writeAdjustmentAudit(client, {
          actionType: 'credit.agent_adjustment.proposed',
          actorUserId: adminId,
          adjustment: row,
          customerId: row.customer_id,
          reason: row.reason,
          correlationId,
          requestIp,
        });
      }

      return { row, replayed };
    }, 'agent_credit_adjustment_propose');

    return res.status(result.replayed ? 200 : 201).json({
      adjustment: formatAdjustment(result.row),
      replayed: result.replayed,
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * POST /agent/credit-adjustments/:id/link-exception
 * Link an existing adjustment to the reconciliation exception it resolves
 * (687, D-395). Set-once: an adjustment that already carries a link is
 * 409, never edited afterwards. No money moves here; the two-person rule
 * and the apply path are untouched.
 */
async function linkAdjustmentToException(req, res, next) {
  try {
    const adminId = req.user?.id;
    if (!adminId) throw new AppError('Unauthorized.', 401, 'unauthorized');
    const id = parseUuidField(req.params.id, 'adjustmentId');
    const rawExceptionId = req.body?.reconciliationExceptionId ?? req.body?.reconciliation_exception_id ?? null;
    if (rawExceptionId === null || rawExceptionId === undefined || String(rawExceptionId).trim() === '') {
      throw new AppError('reconciliationExceptionId is required', 400, 'credit_adjustment_exception_required');
    }
    const exceptionId = parseUuidField(rawExceptionId, 'reconciliationExceptionId');
    const { correlationId, requestIp } = requestContext(req);
    const result = await withTransaction(pool, async (client) => {
      const adjustment = await findAdjustmentForUpdate(client, id);
      if (!adjustment) throw new AppError('Credit adjustment not found', 404, 'credit_adjustment_not_found');
      if (adjustment.reconciliation_exception_id) {
        throw new AppError(
          'Adjustment is already linked to a reconciliation exception',
          409,
          'credit_adjustment_exception_already_linked',
        );
      }
      const { rows: exceptionRows } = await client.query(
        `SELECT id FROM reconciliation_exceptions WHERE id = $1`,
        [exceptionId],
      );
      if (!exceptionRows[0]) {
        throw new AppError('Reconciliation exception not found', 404, 'reconciliation_exception_not_found');
      }
      const { rows: [updated] } = await client.query(
        `UPDATE credit_adjustments
            SET reconciliation_exception_id = $2, updated_at = NOW()
          WHERE id = $1 RETURNING *`,
        [id, exceptionId],
      );
      await writeAdjustmentAudit(client, {
        actionType: 'credit.agent_adjustment.exception_linked',
        actorUserId: adminId,
        adjustment: updated,
        customerId: updated.customer_id,
        reason: updated.reason,
        correlationId,
        requestIp,
        extra: { reconciliationExceptionId: exceptionId },
      });
      return updated;
    }, 'agent_credit_adjustment_link_exception');
    return res.json({ adjustment: formatAdjustment(result) });
  } catch (error) {
    return next(error);
  }
}

/**
 * POST /agent/credit-adjustments/stepup-challenges
 * Issue a step-up challenge for approving an adjustment. The challenge is
 * bound to the approver's identity and the adjustment's amount; the code
 * travels by email and approveAdjustment verifies it before money moves.
 */
async function issueApprovalStepupChallenge(req, res, next) {
  try {
    const adminId = req.user?.id;
    if (!adminId) throw new AppError('Unauthorized.', 401, 'unauthorized');
    const id = parseUuidField(req.body?.adjustmentId ?? req.body?.adjustment_id, 'adjustmentId');
    const { rows } = await pool.query(
      `SELECT id, amount_cents, currency_code, status FROM credit_adjustments WHERE id = $1`,
      [id]
    );
    const adjustment = rows[0];
    if (!adjustment) throw new AppError('Credit adjustment not found', 404, 'credit_adjustment_not_found');
    if (adjustment.status !== 'pending') {
      throw new AppError('Only pending adjustments can be approved', 409, 'credit_adjustment_not_pending');
    }
    const { challenge, delivery } = await issueStepupChallenge({
      actorUserId: adminId,
      actorEmail: req.user?.email,
      actionType: 'agent_credit_adjustment_approve',
      amountCents: Math.abs(Number(adjustment.amount_cents)) || 1,
      currencyCode: adjustment.currency_code || 'USD',
      // ADMIN-B1: bound to this adjustment record, not any same-amount one.
      subjectType: 'credit_adjustment',
      subjectId: String(adjustment.id),
    });
    return res.status(201).json({
      challenge: {
        id: challenge.id,
        actionType: challenge.actionType,
        amountCents: challenge.amountCents,
        currencyCode: challenge.currencyCode,
        expiresAt: challenge.expiresAt,
      },
      delivery,
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * POST /agent/credit-adjustments/:id/approve
 * The heart of the two-person rule: the approver MUST be a different admin
 * than the proposer. On approval the posting runs transactionally; a
 * disabled/frozen rail or a posting failure fails closed (row stays pending).
 */
async function approveAdjustment(req, res, next) {
  try {
    const adminId = req.user?.id;
    if (!adminId) throw new AppError('Unauthorized.', 401, 'unauthorized');
    const id = parseUuidField(req.params?.id, 'id');
    const { correlationId, requestIp } = requestContext(req);

    const applied = await withTransaction(pool, async (client) => {
      const adjustment = await findAdjustmentForUpdate(client, id);
      if (!adjustment) throw new AppError('Credit adjustment not found', 404, 'credit_adjustment_not_found');
      if (adjustment.status !== 'pending') {
        throw new AppError('Only pending adjustments can be approved', 409, 'credit_adjustment_not_pending');
      }
      // Two-person rule: a proposal can only be approved by a different
      // human than the one who proposed it. Super-admin role does not
      // bypass this; it is keyed on the admin's identity.
      if (String(adjustment.proposed_by) === String(adminId)) {
        throw new AppError(
          'The proposing admin cannot approve their own adjustment. A different admin must approve.',
          403,
          'credit_adjustment_two_person_violation'
        );
      }
      // ADM-186: the approver must prove a fresh step-up challenge before any
      // money moves, matching the super-admin checker path. The challenge is
      // bound to the approver's identity; a stolen session alone cannot
      // approve. Verified after the cheap checks so invalid requests do not
      // burn single-use challenges. Auth audit item 6: also bound to the
      // adjustment amount (absolute value, matching the issue side).
      const adjustmentAmount = Math.abs(Number(adjustment.amount_cents));
      await verifyStepupChallenge({
        challengeId: req.body?.stepupChallengeId ?? req.body?.stepup_challenge_id,
        actorUserId: adminId,
        actionType: 'agent_credit_adjustment_approve',
        code: req.body?.stepupCode ?? req.body?.stepup_code,
        ...(Number.isSafeInteger(adjustmentAmount) && adjustmentAmount > 0 ? { expectedAmountCents: adjustmentAmount } : {}),
        expectedSubjectType: 'credit_adjustment',
        expectedSubjectId: String(adjustment.id),
      });
      // ADM-019/ADM-114: the compliance choke point ran at propose time.
      // Re-run it now, at the moment money moves, so a sanctions hit or
      // identity-tier change in between fails closed. The transaction rolls
      // back and the row stays pending.
      await evaluateFundingCompliance({
        customerId: adjustment.customer_id,
        amountCents: Math.abs(adjustment.amount_cents),
        currencyCode: adjustment.currency_code,
        fundingMethod: 'agent_credit_adjustment',
        actorUserId: adminId,
        requestIp,
        correlationId,
      });
      const { rows } = await client.query(
        `UPDATE credit_adjustments
            SET status = 'approved', approved_by = $2, approved_at = NOW(), updated_at = NOW()
          WHERE id = $1
          RETURNING *`,
        [adjustment.id, adminId]
      );
      const approved = rows[0];
      await writeAdjustmentAudit(client, {
        actionType: 'credit.agent_adjustment.approved',
        actorUserId: adminId,
        adjustment: approved,
        customerId: approved.customer_id,
        reason: approved.reason,
        correlationId,
        requestIp,
      });

      // Money moves inside the same transaction: approve and apply are one
      // atomic unit, so a posting failure rolls the approval back too.
      return applyAdjustmentPosting(client, approved, {
        actorUserId: adminId,
        approverId: adminId,
        correlationId,
        requestIp,
      });
    }, 'agent_credit_adjustment_approve');

    return res.status(200).json({ adjustment: formatAdjustment(applied) });
  } catch (error) {
    return next(error);
  }
}

/**
 * POST /agent/credit-adjustments/:id/reject
 * Requires a reason. Only a different admin may reject; the proposer uses
 * cancel() on their own pending proposal instead. No money moves.
 */
async function rejectAdjustment(req, res, next) {
  try {
    const adminId = req.user?.id;
    if (!adminId) throw new AppError('Unauthorized.', 401, 'unauthorized');
    const id = parseUuidField(req.params?.id, 'id');
    const reason = parseReason(req.body?.rejectReason ?? req.body?.reason);
    const { correlationId, requestIp } = requestContext(req);

    const rejected = await withTransaction(pool, async (client) => {
      const adjustment = await findAdjustmentForUpdate(client, id);
      if (!adjustment) throw new AppError('Credit adjustment not found', 404, 'credit_adjustment_not_found');
      if (adjustment.status !== 'pending') {
        throw new AppError('Only pending adjustments can be rejected', 409, 'credit_adjustment_not_pending');
      }
      if (String(adjustment.proposed_by) === String(adminId)) {
        throw new AppError(
          'The proposing admin cannot reject their own adjustment. Cancel it instead.',
          403,
          'credit_adjustment_reject_self_forbidden'
        );
      }
      const { rows } = await client.query(
        `UPDATE credit_adjustments
            SET status = 'rejected', reject_reason = $2, decided_at = NOW(), updated_at = NOW()
          WHERE id = $1
          RETURNING *`,
        [adjustment.id, reason]
      );
      const row = rows[0];
      await writeAdjustmentAudit(client, {
        actionType: 'credit.agent_adjustment.rejected',
        actorUserId: adminId,
        adjustment: row,
        customerId: row.customer_id,
        reason,
        correlationId,
        requestIp,
        extra: { originalReason: row.reason },
      });
      return row;
    }, 'agent_credit_adjustment_reject');

    return res.status(200).json({ adjustment: formatAdjustment(rejected) });
  } catch (error) {
    return next(error);
  }
}

/**
 * POST /agent/credit-adjustments/:id/cancel
 * The proposer may withdraw their own pending proposal before it is
 * approved. No money moves. A different admin uses reject() instead.
 */
async function cancelAdjustment(req, res, next) {
  try {
    const adminId = req.user?.id;
    if (!adminId) throw new AppError('Unauthorized.', 401, 'unauthorized');
    const id = parseUuidField(req.params?.id, 'id');
    const { correlationId, requestIp } = requestContext(req);

    const cancelled = await withTransaction(pool, async (client) => {
      const adjustment = await findAdjustmentForUpdate(client, id);
      if (!adjustment) throw new AppError('Credit adjustment not found', 404, 'credit_adjustment_not_found');
      if (adjustment.status !== 'pending') {
        throw new AppError('Only pending adjustments can be cancelled', 409, 'credit_adjustment_not_pending');
      }
      if (String(adjustment.proposed_by) !== String(adminId)) {
        throw new AppError(
          'Only the proposing admin can cancel this adjustment.',
          403,
          'credit_adjustment_cancel_forbidden'
        );
      }
      const { rows } = await client.query(
        `UPDATE credit_adjustments
            SET status = 'cancelled', decided_at = NOW(), updated_at = NOW()
          WHERE id = $1
          RETURNING *`,
        [adjustment.id]
      );
      const row = rows[0];
      await writeAdjustmentAudit(client, {
        actionType: 'credit.agent_adjustment.cancelled',
        actorUserId: adminId,
        adjustment: row,
        customerId: row.customer_id,
        reason: row.reason,
        correlationId,
        requestIp,
      });
      return row;
    }, 'agent_credit_adjustment_cancel');

    return res.status(200).json({ adjustment: formatAdjustment(cancelled) });
  } catch (error) {
    return next(error);
  }
}

/**
 * GET /agent/credit-adjustments/pending
 * The approval queue: pending adjustments awaiting a second human, oldest
 * first. Shaped for the support UI's approval list.
 */
async function listPendingAdjustments(req, res, next) {
  try {
    const limit = Math.min(Math.max(Number(req.query?.limit) || 50, 1), 200);
    const { rows } = await pool.query(
      `SELECT ca.*,
              pu.first_name AS proposed_first_name,
              pu.last_name AS proposed_last_name,
              ${contactRead.encrypted?'NULL AS proposed_email':'pu.email AS proposed_email'}
         FROM credit_adjustments ca
         LEFT JOIN users pu ON pu.id = ca.proposed_by
        WHERE ca.status = 'pending'
        ORDER BY ca.proposed_at ASC
        LIMIT $1`,
      [limit]
    );
    return res.status(200).json({
      adjustments: rows.map((row) => ({
        ...formatAdjustment(row),
        proposedByName: [row.proposed_first_name, row.proposed_last_name].filter(Boolean).join(' ') || row.proposed_email || null,
      })),
      thresholdCents: TWO_PERSON_THRESHOLD_CENTS,
      dailyCapCents: DAILY_ADJUSTMENT_CAP_CENTS,
      // 707 (D-424): the read gate sets req.adjustmentReadOnly when the
      // caller holds a finance-read grant but not manage_financials, so
      // the queue UI can hide the decide/cancel actions. The write routes
      // never set it, so a writer always sees readOnly: false.
      readOnly: req.adjustmentReadOnly === true,
    });
  } catch (error) {
    return next(error);
  }
}

// 707 (D-424): single-adjustment read for the bookkeeper/auditor queue
// (list + detail). Same shape as a list row; unknown id is 404, never a
// leak of whether the row exists for another caller — the queue is
// platform-wide and the read gate already ran.
async function getAdjustment(req, res, next) {
  try {
    const id = parseUuidField(req.params.id, 'adjustmentId');
    const { rows: [row] } = await pool.query(
      `SELECT ca.*,
              pu.first_name AS proposed_first_name,
              pu.last_name AS proposed_last_name,
              ${contactRead.encrypted?'NULL AS proposed_email':'pu.email AS proposed_email'}
         FROM credit_adjustments ca
         LEFT JOIN users pu ON pu.id = ca.proposed_by
        WHERE ca.id = $1`,
      [id]
    );
    if (!row) throw new AppError('Credit adjustment not found', 404, 'credit_adjustment_not_found');
    return res.status(200).json({
      adjustment: {
        ...formatAdjustment(row),
        proposedByName: [row.proposed_first_name, row.proposed_last_name].filter(Boolean).join(' ') || row.proposed_email || null,
      },
      thresholdCents: TWO_PERSON_THRESHOLD_CENTS,
      dailyCapCents: DAILY_ADJUSTMENT_CAP_CENTS,
      readOnly: req.adjustmentReadOnly === true,
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  TWO_PERSON_THRESHOLD_CENTS,
  DAILY_ADJUSTMENT_CAP_CENTS,
  proposeAdjustment,
  linkAdjustmentToException,
  issueApprovalStepupChallenge,
  approveAdjustment,
  rejectAdjustment,
  cancelAdjustment,
  listPendingAdjustments,
  getAdjustment,
  formatAdjustment,
};
