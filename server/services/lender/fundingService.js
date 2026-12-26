'use strict';

const pool = require('../../db');
const { withTransaction } = require('../../utils/transaction');
const AppError = require('../../utils/appError');
const { assertDistinctAdmins, deriveProofFundingStage } = require('./dualApproval');
const { recordLenderAudit } = require('./audit');
const { seedScheduleForCommitment } = require('./scheduleService');
const { notifyLender } = require('./notifications');
const { computeLenderInterestOnlyReturn } = require('../../validation/lenderInterestOnlyReturn');

function fundingReplayConflict() {
  return new AppError('This funding request key was already used for different details.', 409, 'lender_funding_idempotency_conflict');
}

async function findFundingReplay(client, scopedKey, intent) {
  const { rows } = await client.query(
    'SELECT * FROM lender_commitments WHERE idempotency_key = $1 AND lender_user_id = $2',
    [scopedKey, intent.lenderUserId],
  );
  const row = rows[0];
  if (!row) return null;
  // IDs are UUIDs; pg returns amounts as bigint strings. Compare exactly
  // after validating the caller's safe integers, never round a money value.
  if (String(row.lender_user_id).toLowerCase() !== String(intent.lenderUserId).toLowerCase()
    || String(row.raise_id).toLowerCase() !== String(intent.raiseId).toLowerCase()
    || String(row.amount_cents) !== String(intent.amountCents)
    || String(row.payout_interval_months) !== String(intent.payoutIntervalMonths)
    || row.payment_method !== intent.paymentMethod) {
    throw fundingReplayConflict();
  }
  return row;
}

async function reserveSlice({
  raiseId,
  lenderUserId,
  amountCents,
  payoutIntervalMonths,
  paymentMethod,
  idempotencyKey,
}) {
  if (!lenderUserId || !idempotencyKey) {
    throw new AppError('Idempotency-Key is required.', 400, 'idempotency_required');
  }
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0
    || !Number.isSafeInteger(payoutIntervalMonths) || payoutIntervalMonths <= 0
    || !['card', 'ach', 'proof'].includes(paymentMethod)) {
    throw new AppError('Invalid funding parameters.', 400, 'validation_failed');
  }
  const scopedKey = `${lenderUserId}:${idempotencyKey}`;
  const intent = { raiseId, lenderUserId, amountCents, payoutIntervalMonths, paymentMethod };
  return withTransaction(pool, async (client) => {
    // An exact retry returns the already recorded commitment, even if its
    // own reservation has filled the raise. It is not another funding
    // request. Reject a changed intent before locking or mutating a raise.
    const prior = await findFundingReplay(client, scopedKey, intent);
    if (prior) return prior;

    const { rows: raiseRows } = await client.query('SELECT * FROM lender_raises WHERE id = $1 FOR UPDATE', [raiseId]);
    const raise = raiseRows[0];
    // A concurrent request for this raise may have committed while the
    // row lock was being acquired. Check again before mutable constraints.
    const replay = await findFundingReplay(client, scopedKey, intent);
    if (replay) return replay;

    if (!raise || raise.status !== 'open') {
      throw new AppError('This raise is not open for funding.', 409, 'lender_raise_not_open');
    }
    if (raise.deadline_at && new Date(raise.deadline_at) <= new Date()) {
      throw new AppError('This raise is past its funding deadline.', 409, 'lender_raise_deadline_passed');
    }
    const remaining = Number(raise.goal_cents) - Number(raise.funded_cents) - Number(raise.reserved_cents);
    if (amountCents > remaining) {
      throw new AppError('Amount exceeds remaining raise capacity.', 409, 'lender_oversubscribe');
    }
    if (raise.minimum_slice_cents != null && amountCents < Number(raise.minimum_slice_cents)) {
      throw new AppError('Amount is below the minimum slice.', 400, 'lender_below_minimum_slice');
    }
    // This is the same schedule/amount validation previously performed by
    // the controller before claiming a row. Keep it under the raise lock
    // for *new* funding so the exact validated terms cannot race a claim.
    const scheduleCheck = computeLenderInterestOnlyReturn({
      principalCents: amountCents,
      annualRateBps: Number(raise.annual_rate_bps),
      termMonths: Number(raise.term_months),
      payoutIntervalMonths,
      interestStartDate: new Date().toISOString().slice(0, 10),
      remainingRaiseCents: remaining,
      minimumSliceCents: raise.minimum_slice_cents != null ? Number(raise.minimum_slice_cents) : null,
    });
    if (!scheduleCheck.ok) {
      throw new AppError('Invalid funding parameters.', 400, 'validation_failed');
    }

    const status = 'reserved';
    const { rows } = await client.query(
      `INSERT INTO lender_commitments (
         raise_id, lender_user_id, amount_cents, payout_interval_months, status,
         payment_method, idempotency_key
       ) VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (idempotency_key) DO NOTHING
       RETURNING *`,
      [raiseId, lenderUserId, amountCents, payoutIntervalMonths, status, paymentMethod, scopedKey],
    );
    if (!rows[0]) {
      // Same lender and key can race on different raise locks. Losing
      // this insert never earns the right to update the raise balance.
      const raced = await findFundingReplay(client, scopedKey, intent);
      if (!raced) throw fundingReplayConflict();
      return raced;
    }
    await client.query(
      `UPDATE lender_raises SET reserved_cents = reserved_cents + $2, updated_at = NOW() WHERE id = $1`,
      [raiseId, amountCents],
    );
    await recordLenderAudit(client, {
      eventType: 'lender_slice_reserved',
      entityType: 'lender_commitment',
      entityId: rows[0].id,
      actorUserId: lenderUserId,
      payload: { raiseId, amountCents, paymentMethod },
    });
    return rows[0];
  }, 'lender_reserve_slice');
}

async function attachStripePayment({ commitmentId, lenderUserId, stripePaymentIntentId }) {
  const { rows } = await pool.query(
    `UPDATE lender_commitments
        SET stripe_payment_intent_id = $3, updated_at = NOW()
      WHERE id = $1 AND lender_user_id = $2
        AND status IN ('reserved', 'pending_payment')
        AND (stripe_payment_intent_id IS NULL OR stripe_payment_intent_id = $3)
      RETURNING *`,
    [commitmentId, lenderUserId, stripePaymentIntentId],
  );
  return rows[0] || null;
}

async function confirmFunds({
  commitmentId,
  interestStartsAt,
  stripeChargeId,
  confirmedByAdmin = null,
}) {
  let notifyAfter = null;
  const commitmentRow = await withTransaction(pool, async (client) => {
    const { rows } = await client.query('SELECT * FROM lender_commitments WHERE id = $1 FOR UPDATE', [commitmentId]);
    const commitment = rows[0];
    if (!commitment) throw new AppError('Commitment not found.', 404, 'not_found');

    if (commitment.payment_method === 'proof') {
      const stage = deriveProofFundingStage(commitment);
      if (stage === 'first') {
        assertDistinctAdmins(commitment.lender_user_id, confirmedByAdmin);
        const { rows: u } = await client.query(
          `UPDATE lender_commitments SET proof_first_confirmed_by = $2, updated_at = NOW()
            WHERE id = $1
              AND status = 'awaiting_proof_review'
              AND proof_first_confirmed_by IS NULL
            RETURNING *`,
          [commitmentId, confirmedByAdmin],
        );
        if (!u[0]) throw new AppError('Commitment is not awaiting first proof approval.', 409, 'lender_approval_wrong_state');
        return u[0];
      }
      assertDistinctAdmins(commitment.proof_first_confirmed_by, confirmedByAdmin);
      assertDistinctAdmins(commitment.lender_user_id, confirmedByAdmin);
    } else if (!['reserved', 'pending_payment', 'failed'].includes(commitment.status)) {
      throw new AppError('Commitment is not confirmable.', 409, 'lender_commitment_not_confirmable');
    }

    const startAt = interestStartsAt || new Date();
    const { rows: activeRows } = await client.query(
      `UPDATE lender_commitments
          SET status = 'active',
              interest_starts_at = $2,
              stripe_charge_id = COALESCE($3, stripe_charge_id),
              proof_second_confirmed_by = CASE WHEN payment_method = 'proof' THEN $4 ELSE proof_second_confirmed_by END,
              proof_confirmed_at = CASE WHEN payment_method = 'proof' THEN NOW() ELSE proof_confirmed_at END,
              updated_at = NOW()
        WHERE id = $1
        RETURNING *`,
      [commitmentId, startAt, stripeChargeId || null, confirmedByAdmin],
    );

    const { rows: raiseRows } = await client.query('SELECT * FROM lender_raises WHERE id = $1 FOR UPDATE', [commitment.raise_id]);
    const raise = raiseRows[0];
    if (commitment.status === 'failed') {
      const remaining = Number(raise.goal_cents) - Number(raise.funded_cents) - Number(raise.reserved_cents);
      if (Number(commitment.amount_cents) > remaining) {
        throw new AppError('Raise has no remaining capacity for this payment.', 409, 'lender_oversubscribe');
      }
    }
    await client.query(
      `UPDATE lender_raises
          SET reserved_cents = GREATEST(0, reserved_cents - $2),
              funded_cents = funded_cents + $2,
              status = CASE WHEN funded_cents + $2 >= goal_cents THEN 'fully_funded' ELSE status END,
              updated_at = NOW()
        WHERE id = $1`,
      [raise.id, commitment.amount_cents],
    );

    await seedScheduleForCommitment(client, {
      commitment: activeRows[0],
      annualRateBps: raise.annual_rate_bps,
      termMonths: raise.term_months,
    });

    await recordLenderAudit(client, {
      eventType: 'lender_funds_confirmed',
      entityType: 'lender_commitment',
      entityId: commitmentId,
      actorUserId: confirmedByAdmin || commitment.lender_user_id,
      payload: { interestStartsAt: startAt.toISOString() },
    });
    notifyAfter = { userId: commitment.lender_user_id, commitmentId };
    return activeRows[0];
  }, 'lender_confirm_funds');
  if (notifyAfter) {
    await notifyLender(notifyAfter.userId, 'lender_funds_confirmed', {
      context: { commitmentId: notifyAfter.commitmentId, linkUrl: '/lender/dashboard' },
    });
  }
  return commitmentRow;
}

async function markFundingFailed({ commitmentId, code, reason }) {
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query('SELECT * FROM lender_commitments WHERE id = $1 FOR UPDATE', [commitmentId]);
    const c = rows[0];
    if (!c) return null;
    if (c.status === 'active') return c;
    if (['refunded', 'disputed', 'cancelled'].includes(c.status)) return c;
    const recoverable = c.status === 'reserved' || c.status === 'pending_payment';
    const nextStatus = recoverable ? 'pending_payment' : 'failed';
    const { rowCount } = await client.query(
      `UPDATE lender_commitments SET status = $2, failure_code = $3, failure_reason = $4, updated_at = NOW()
        WHERE id = $1 AND status IN ('reserved', 'pending_payment', 'failed')`,
      [commitmentId, nextStatus, code || null, reason || null],
    );
    if (rowCount === 0) return c;
    return { ...c, status: nextStatus };
  }, 'lender_funding_failed');
}

async function markDisputedOrRefunded({ commitmentId, status, code }) {
  const allowed = ['disputed', 'refunded'];
  if (!allowed.includes(status)) throw new AppError('Invalid status.', 400, 'validation_failed');
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query('SELECT * FROM lender_commitments WHERE id = $1 FOR UPDATE', [commitmentId]);
    const c = rows[0];
    if (!c) throw new AppError('Commitment not found.', 404, 'not_found');
    if (['refunded', 'disputed'].includes(c.status) && status === 'refunded' && c.status === 'disputed') {
      // allow dispute -> refunded
    } else if (['refunded', 'disputed', 'cancelled'].includes(c.status)) {
      return { ...c, status: c.status };
    }
    await client.query(
      `UPDATE lender_commitments SET status = $2, failure_code = $3, updated_at = NOW()
        WHERE id = $1 AND status NOT IN ('refunded', 'cancelled')`,
      [commitmentId, status, code || null],
    );
    if (c.status === 'active') {
      await client.query(
        `UPDATE lender_raises
            SET funded_cents = GREATEST(0, funded_cents - $2),
                status = CASE
                  WHEN status = 'fully_funded' AND funded_cents - $2 < goal_cents THEN 'open'
                  ELSE status
                END,
                updated_at = NOW()
          WHERE id = $1`,
        [c.raise_id, c.amount_cents],
      );
      await client.query(
        `UPDATE lender_scheduled_payouts SET status = 'cancelled'
          WHERE commitment_id = $1 AND status IN ('scheduled', 'pending_release')`,
        [commitmentId],
      );
    } else if (['reserved', 'awaiting_proof_review', 'pending_payment'].includes(c.status)) {
      await client.query(
        `UPDATE lender_raises SET reserved_cents = GREATEST(0, reserved_cents - $2), updated_at = NOW() WHERE id = $1`,
        [c.raise_id, c.amount_cents],
      );
    }
    await recordLenderAudit(client, {
      eventType: `lender_funding_${status}`,
      entityType: 'lender_commitment',
      entityId: commitmentId,
      actorUserId: c.lender_user_id,
      payload: { code: code || null, priorStatus: c.status },
    });
    return { ...c, status };
  }, 'lender_funding_dispute');
}

async function recoverDisputeWon({ commitmentId }) {
  return withTransaction(pool, async (client) => {
    const { rows } = await client.query('SELECT * FROM lender_commitments WHERE id = $1 FOR UPDATE', [commitmentId]);
    const c = rows[0];
    if (!c || c.status !== 'disputed') return c;
    const { rows: updated } = await client.query(
      `UPDATE lender_commitments SET status = 'active', failure_code = NULL, updated_at = NOW()
        WHERE id = $1 AND status = 'disputed'
        RETURNING *`,
      [commitmentId],
    );
    await recordLenderAudit(client, {
      eventType: 'lender_funding_dispute_won',
      entityType: 'lender_commitment',
      entityId: commitmentId,
      actorUserId: c.lender_user_id,
      payload: {},
    });
    return updated[0] || c;
  }, 'lender_funding_dispute_won');
}

module.exports = {
  reserveSlice,
  attachStripePayment,
  confirmFunds,
  markFundingFailed,
  markDisputedOrRefunded,
  recoverDisputeWon,
};