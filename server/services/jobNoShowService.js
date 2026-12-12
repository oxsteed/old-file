'use strict';
// G4R-B2 (D-2012/D-2013): no-show is terminal, so it must not strand held
// money and must not override a recorded arrival.
//
// Rules (server-side):
//   - either party, only accepted/in_progress, only after scheduled start
//     (the start guard stays in the controller, which owns the clock SQL);
//   - arrival guard: the customer cannot mark the helper no-show once the
//     helper's arrival or attendance is recorded (409
//     no_show_arrival_recorded; that is a dispute, not a no-show). The
//     helper reporting a customer no-show after arriving is legitimate.
//   - money disposition through the existing release mechanisms only,
//     mirroring jobHandbackService (D-1280): a held Credit payment and a
//     Credit collateral hold are released in-transaction, an authorized
//     Stripe platform hold is refunded (idempotency-keyed) before the
//     terminal transaction and marked refunded inside it. Held funds
//     return to the customer whichever party no-showed; no no-show fee is
//     invented (D-2013).
//   - fail closed: money that already moved (captured Credit, any other
//     live payment, a confirmed offline payment) refuses the no-show
//     with 409 no_show_money_attached instead of stranding it in a
//     terminal state; cancel/dispute/support own those cases.
const pool = require('../db');
const { withJobTransaction } = require('../utils/transaction');
const AppError = require('../utils/appError');
const creditRail = require('./paymentRails/creditRail');
const changeOrder = require('./jobChangeOrderFinance');
const chargeModel = require('./stripeChargeModel');

// Same classification as jobHandbackService.classifyMoney: releasable
// holds vs money that already moved.
async function classifyMoney(db, job) {
  const { rows: livePayments } = await db.query(
    `SELECT id, charge_model, status, stripe_payment_intent_id FROM payments WHERE job_id = $1
        AND status::text NOT IN ('failed', 'canceled', 'cancelled', 'refunded', 'expired')`, [job.id]);
  const stripeAuthorized = [];
  for (const payment of livePayments) {
    if (payment.charge_model === 'platform_hold' && payment.status === 'authorized') {
      stripeAuthorized.push(payment);
    } else {
      return { refuse: 'payment' };
    }
  }
  const { rows: [creditPayment] } = await db.query(
    "SELECT id, status FROM job_credit_payments WHERE job_id = $1 AND status IN ('held', 'captured') LIMIT 1", [job.id]);
  if (creditPayment?.status === 'captured') return { refuse: 'credit_payment' };
  const collateralHoldId = job.metadata?.creditCollateralHoldId || null;
  const { rows: [o] } = await db.query(
    `SELECT 1 FROM offline_payment_confirmations WHERE job_id = $1
        AND (customer_confirmed_at IS NOT NULL OR helper_confirmed_at IS NOT NULL) LIMIT 1`, [job.id]);
  if (o) return { refuse: 'offline_payment_confirmed' };
  return { refuse: null, creditPayment: creditPayment || null, collateralHoldId, stripeAuthorized };
}

function refuseMoney(money) {
  throw new AppError(
    'Money has already moved for this job, so it cannot be closed as a no-show. Open a dispute or contact support instead.',
    409, 'no_show_money_attached', { money });
}

function assertNoArrivalRecorded(job, reporterId) {
  const isClient = String(job.client_id) === String(reporterId);
  if (isClient && (job.arrived_at || job.attendance_confirmed_at)) {
    throw new AppError(
      'The helper arrival is recorded for this job, so it cannot be marked no-show. Open a dispute instead.',
      409, 'no_show_arrival_recorded');
  }
}

async function loadJob(db, jobId, reporterId) {
  const { rows: [job] } = await db.query(
    `SELECT id, client_id, assigned_helper_id, status, arrived_at, attendance_confirmed_at, metadata
       FROM jobs WHERE id = $1 AND (client_id = $2 OR assigned_helper_id = $2) AND deleted_at IS NULL FOR UPDATE`,
    [jobId, reporterId]);
  if (!job) throw new AppError('Job not found or you are not authorized', 404, 'job_not_found');
  if (!['accepted', 'in_progress'].includes(job.status)) {
    throw new AppError(`Job cannot be marked no-show in '${job.status}' state`, 400, 'invalid_job_state');
  }
  assertNoArrivalRecorded(job, reporterId);
  return job;
}

// startGuard: async () => { startAt, nowAt } supplied by the controller.
async function markNoShow({ jobId, reporterId, reason, startGuard }) {
  // Phase 1: lock and validate; classify money. Nothing moves yet.
  const plan = await withJobTransaction(pool, async (db) => {
    const job = await loadJob(db, jobId, reporterId);
    const money = await classifyMoney(db, job);
    if (money.refuse) refuseMoney(money.refuse);
    return { job, money };
  }, 'job_no_show_validate');

  const { startAt, nowAt } = await startGuard();
  if (startAt && new Date(startAt) > new Date(nowAt)) {
    throw new AppError('A no-show can be reported only after the scheduled start', 409, 'no_show_too_early',
      { scheduled_start: new Date(startAt).toISOString() });
  }

  // Phase 2: refund authorized Stripe platform holds before any DB
  // mutation, idempotency-keyed per payment so a retry replays the same
  // refund. If Stripe fails nothing has changed.
  if (plan.money.stripeAuthorized.length) {
    const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
    for (const payment of plan.money.stripeAuthorized) {
      await chargeModel.releaseIntent(stripe, {
        intentId: payment.stripe_payment_intent_id,
        model: 'platform_hold',
        idempotencyKey: `payment-hold-no-show-refund:${payment.id}`,
      });
    }
  }

  // Phase 3: release Credit holds and close the job, atomically.
  // Re-validate under the lock: arrival or a capture between phases
  // refuses (money-safe direction: holds already refunded stay with the
  // customer and the job stays open for dispute/support).
  return withJobTransaction(pool, async (db) => {
    const job = await loadJob(db, jobId, reporterId);
    const money = await classifyMoney(db, job);
    if (money.refuse) refuseMoney(money.refuse);

    if (money.creditPayment) {
      await creditRail.releasePayment(db, { job, reason: 'job_no_show' });
    }
    if (money.collateralHoldId) {
      await changeOrder.releaseCollateralHold(db, money.collateralHoldId, job.id, 'job_no_show');
      await db.query(
        `UPDATE jobs SET metadata = COALESCE(metadata, '{}'::jsonb) - 'creditCollateralHoldId' - 'creditCollateralKey' WHERE id = $1`,
        [job.id]);
    }
    for (const payment of money.stripeAuthorized) {
      await db.query(
        `UPDATE payments SET status = 'refunded', payment_hold_status = 'released', refunded_at = NOW(), updated_at = NOW()
          WHERE id = $1 AND status = 'authorized'`,
        [payment.id]);
    }

    const { rows } = await db.query(
      `UPDATE jobs SET status = 'no_show', no_show_at = NOW(),
             no_show_by = $2, no_show_reason = $3, updated_at = NOW()
        WHERE id = $1 AND status IN ('accepted', 'in_progress') RETURNING *`,
      [jobId, reporterId, reason]);
    if (!rows.length) throw new AppError('Job state changed during processing', 400, 'state_conflict');
    await db.query(
      `UPDATE appointments SET status = 'no_show', no_show_at = NOW(),
             no_show_by = $2, no_show_reason = $3, updated_at = NOW()
        WHERE job_id = $1 AND status NOT IN ('completed', 'cancelled', 'no_show')`,
      [jobId, reporterId, reason]);
    return rows[0];
  }, 'job_no_show');
}

module.exports = { markNoShow, classifyMoney, assertNoArrivalRecorded };
