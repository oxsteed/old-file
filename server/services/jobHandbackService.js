'use strict';
// Group 4 rest, item 184: replacement handoff. The assigned helper hands a
// hired job back before it starts, with a reason; the job reopens
// (status 'published', no helper) so the customer can hire a replacement.
//
// Rules (server-side):
//   - only the assigned helper, only status 'accepted', not arrived, and
//     before the scheduled start (when the job has one);
//   - D-1280 (G4-42): money-aware hand-back. Held money is released as
//     part of the hand-back instead of refusing it: a held Credit payment
//     is released in-transaction with the reopen (creditRail.releasePayment),
//     a Credit collateral hold is released in-transaction and its metadata
//     pointer cleared, and an authorized Stripe platform hold is refunded
//     (idempotency-keyed) before the reopen transaction and marked refunded
//     inside it. Money that already moved still refuses (409
//     handback_money_on_job): a captured Credit payment, any other live
//     payment row, or a confirmed off-platform payment; those cases use
//     cancel or support. Never leave a hold stranded and never
//     double-charge: the Stripe refund replays the same idempotency key on
//     retry, and the Credit releases ride the reopen transaction.
//   - refused when the work agreement is already active/completed (both
//     signed): that is a cancellation, not a hand-back;
//   - the helper's bid becomes 'withdrawn'; bids that were auto-rejected by
//     this hire (same transaction timestamp as the accepted bid) go back to
//     'pending' so the customer can pick a replacement from them;
//   - the linked appointment is cancelled (by 'helper') and detached from
//     the job so a new hire can create its own; open reschedule proposals
//     are withdrawn; the payment rail lock is cleared;
//   - the customer is notified; the hand-back is recorded in job_handbacks.
const pool = require('../db');
const { withTransaction } = require('../utils/transaction');
const AppError = require('../utils/appError');
const logger = require('../utils/logger');
const { sendNotification } = require('./notificationService');
const creditRail = require('./paymentRails/creditRail');
const changeOrder = require('./jobChangeOrderFinance');
const chargeModel = require('./stripeChargeModel');
const { markerTrue, canonicalReleaseKey } = require('./jobBonusNet');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const REASONS = ['schedule_conflict', 'illness', 'outside_skills', 'travel', 'other'];

// D-1280 (G4-42): classify the money attached to a job. Returns
// { refuse } when money already moved, or the releasable pieces:
// a held Credit payment, a Credit collateral hold id, and any authorized
// Stripe platform holds (money parked on the platform, not moved).
async function classifyMoney(db, job) {
  const { rows: livePayments } = await db.query(
    `SELECT id, charge_model, status, stripe_payment_intent_id, metadata FROM payments WHERE job_id = $1
        AND (status::text NOT IN ('failed', 'canceled', 'cancelled', 'refunded', 'expired')
             OR COALESCE(metadata->>'bonusLegRetirePending', '') = 'true')
      ORDER BY id FOR UPDATE`, [job.id]);
  const stripeAuthorized = [];
  for (const payment of livePayments) {
    // Fix round 6 HIGH: a terminal row stamped retire-pending is
    // an unverified rail-switch leg, still capturable at Stripe.
    // Refuse until the pending-legs sweep verifies it; treating
    // it as no money attached restored bonus beside it.
    if (markerTrue(payment.metadata?.bonusLegRetirePending)
        && !markerTrue(payment.metadata?.bonusLegRetiredVerified)) {
      return { refuse: 'payment_retire_pending' };
    }
    if (payment.charge_model === 'platform_hold' && payment.status === 'authorized') {
      stripeAuthorized.push(payment);
    } else {
      return { refuse: 'payment' };
    }
  }
  // Fix round 10 MED (handback phantom): a captured leg beside a
  // held leg must refuse, never hide behind whichever row an
  // unordered LIMIT 1 happens to return. Captured sorts first.
  const { rows: [creditPayment] } = await db.query(
    `SELECT id, status FROM job_credit_payments
      WHERE job_id = $1 AND status IN ('held', 'captured')
      ORDER BY (status = 'captured') DESC, id LIMIT 1`, [job.id]);
  if (creditPayment?.status === 'captured') return { refuse: 'credit_payment' };
  const collateralHoldId = job.metadata?.creditCollateralHoldId || null;
  const { rows: [o] } = await db.query(
    `SELECT 1 FROM offline_payment_confirmations WHERE job_id = $1
        AND (customer_confirmed_at IS NOT NULL OR helper_confirmed_at IS NOT NULL) LIMIT 1`, [job.id]);
  if (o) return { refuse: 'offline_payment_confirmed' };
  return { refuse: null, creditPayment: creditPayment || null, collateralHoldId, stripeAuthorized };
}

async function startOf(db, job) {
  const { rows: [a] } = await db.query(
    `SELECT MIN(scheduled_start_time) AS start FROM appointments
      WHERE job_id = $1 AND status NOT IN ('cancelled', 'completed', 'no_show')`, [job.id]);
  return a?.start || job.scheduled_time || null;
}

async function loadAndCheckBasics(db, jobId, userId) {
  const { rows: [job] } = await db.query(
    `SELECT id, client_id, assigned_helper_id, status, arrived_at, scheduled_time, metadata, title
       FROM jobs WHERE id = $1 AND deleted_at IS NULL FOR UPDATE`, [jobId]);
  if (!job || String(job.assigned_helper_id) !== String(userId)) throw new AppError('Job not found', 404, 'not_found');
  if (job.status !== 'accepted' || job.arrived_at) {
    throw new AppError('Only hired jobs that have not started can be handed back', 409, 'handback_not_allowed');
  }
  const start = await startOf(db, job);
  if (start && new Date(start).getTime() <= Date.now()) {
    // Fix round 5 MED: a hand-back whose platform-hold refund was
    // initiated before the start (marker stamped in phase 2, which
    // only runs after this check passed) may finish after the start
    // once the async refund settles; otherwise the retryable 409
    // strands the job accepted forever with the refund standing.
    const { rows: [initiated] } = await db.query(
      `SELECT 1 FROM payments WHERE job_id = $1 AND charge_model = 'platform_hold'
         AND status = 'authorized'
         AND COALESCE(metadata->>'handbackRefundInitiated', '') = 'true' LIMIT 1`, [job.id]);
    if (!initiated) {
      throw new AppError('The job start time has passed; cancel or contact support instead', 409, 'handback_after_start');
    }
  }
  return job;
}

async function checkAgreement(db, job, userId) {
  const { rows: [signed] } = await db.query(
    "SELECT 1 FROM work_agreements WHERE job_id = $1 AND helper_id = $2 AND status IN ('active', 'completed') LIMIT 1", [job.id, userId]);
  if (signed) throw new AppError('The work agreement is signed; cancel the job instead', 409, 'handback_agreement_signed');
}

function refuseMoney(money) {
  throw new AppError('Money is already attached to this job; cancel or contact support instead', 409, 'handback_money_on_job', { money });
}

// Fix round 6 MED: phase 2 refund standing but phase 3 refused
// leaves an authorized row inviting capture against refunded
// money. Reconcile released rows to refunded/released, mirroring
// jobNoShowService.
async function reconcileReleasedPayments(payments) {
  for (const payment of payments) {
    try {
      const { rowCount } = await pool.query(
        `UPDATE payments
            SET status = 'refunded', payment_hold_status = 'released',
                refunded_at = COALESCE(refunded_at, NOW()),
                metadata = (COALESCE(metadata, '{}'::jsonb)
                  || '{"bonusLegRetiredVerified":true,"bonusLegReleaseReason":"handback"}'::jsonb)
                  - 'bonusLegRetirePending' - 'handbackRefundInitiated',
                updated_at = NOW()
          WHERE id = $1 AND status = 'authorized'`, [payment.id]);
      if (!rowCount) {
        await pool.query(
          `UPDATE payments SET metadata = COALESCE(metadata, '{}'::jsonb)
                || '{"handbackReleaseStanding":true}'::jsonb, updated_at = NOW()
            WHERE id = $1`, [payment.id]);
      }
    } catch (err) {
      logger.error('job_handback.reconcile_failed', { paymentId: payment.id, error: err.message });
    }
  }
}

async function handBack(userId, jobId, body = {}) {
  if (!UUID.test(jobId || '')) throw new AppError('Invalid job', 400, 'validation_failed');
  const reasonCode = body.reasonCode;
  if (!REASONS.includes(reasonCode)) throw new AppError('Validation failed', 400, 'validation_failed', { reasonCode: REASONS.join(', ') });
  const note = body.note == null ? null : String(body.note).trim().slice(0, 1000) || null;
  if (reasonCode === 'other' && !note) throw new AppError('Validation failed', 400, 'validation_failed', { note: 'required for other' });

  // Phase 1: lock and validate; classify money. Nothing moves yet.
  const plan = await withTransaction(pool, async (db) => {
    const job = await loadAndCheckBasics(db, jobId, userId);
    const money = await classifyMoney(db, job);
    if (money.refuse) refuseMoney(money.refuse);
    await checkAgreement(db, job, userId);
    return { job, money };
  }, 'job_handback_validate');

  // Phase 2: refund authorized Stripe platform holds before any DB
  // mutation. The refund is idempotency-keyed per payment, so a retry
  // after a later failure replays the same refund instead of
  // double-refunding. If Stripe fails here nothing has changed: the job
  // is still hired and the hold is still in place.
  const releasedPayments = [];
  if (plan.money.stripeAuthorized.length) {
    const stripe = require('../practice/stripeClient.js').getStripeClient();
    try {
      // Stamp initiation before the Stripe call (own commit: it
      // exempts the pending-refund retry from the after-start
      // refusal above even if phase 2 then rolls back).
      for (const payment of plan.money.stripeAuthorized) {
        await pool.query(
          `UPDATE payments
              SET metadata = COALESCE(metadata, '{}'::jsonb)
                    || '{"handbackRefundInitiated":true}'::jsonb,
                  updated_at = NOW()
            WHERE id = $1`, [payment.id]);
      }
      // Fix round 7 HIGH: phase 2 runs under the job lock with
      // money re-classified, so a capture or second switch
      // cannot land between classification and the refund.
      // The canonical release key makes any replay of this
      // refund (sweep, cancel, switch) the same Stripe refund.
      await withTransaction(pool, async (db) => {
        const job = await loadAndCheckBasics(db, jobId, userId);
        const money = await classifyMoney(db, job);
        if (money.refuse) refuseMoney(money.refuse);
        for (const payment of money.stripeAuthorized) {
          const released = await chargeModel.releaseIntent(stripe, {
            intentId: payment.stripe_payment_intent_id,
            model: 'platform_hold',
            idempotencyKey: canonicalReleaseKey(payment.id),
          });
          if (released !== true) {
            throw new AppError('The payment hold refund has not settled yet; try the hand-back again shortly',
              409, 'handback_refund_pending');
          }
          await db.query(
            `UPDATE payments
                SET metadata = (COALESCE(metadata, '{}'::jsonb)
                      || '{"bonusLegRetiredVerified":true,"bonusLegReleaseReason":"handback"}'::jsonb)
                      - 'bonusLegRetirePending',
                    updated_at = NOW()
              WHERE id = $1`, [payment.id]);
          releasedPayments.push(payment);
        }
      }, 'job_handback_release');
    } catch (err) {
      await reconcileReleasedPayments(releasedPayments);
      throw err;
    }
  }

  // Phase 3: release Credit holds and reopen, atomically. Re-validate
  // under the lock: the job may have changed between phases. Money is
  // re-classified here so a payment captured between phases cannot slip
  // through (it refuses, after the Stripe refund above; that direction
  // is money-safe: the hold is back with the customer and the job stays
  // hired until the customer re-funds it).
  let out;
  try {
  out = await withTransaction(pool, async (db) => {
    const job = await loadAndCheckBasics(db, jobId, userId);
    const money = await classifyMoney(db, job);
    if (money.refuse) refuseMoney(money.refuse);
    await checkAgreement(db, job, userId);

    if (money.creditPayment) {
      await creditRail.releasePayment(db, { job, reason: 'job_handback' });
    }
    if (money.collateralHoldId) {
      await changeOrder.releaseCollateralHold(db, money.collateralHoldId, job.id, 'job_handback');
      await db.query(
        `UPDATE jobs SET metadata = COALESCE(metadata, '{}'::jsonb) - 'creditCollateralHoldId' - 'creditCollateralKey' WHERE id = $1`,
        [job.id]);
    }
    for (const payment of money.stripeAuthorized) {
      await db.query(
        `UPDATE payments SET status = 'refunded', payment_hold_status = 'released', refunded_at = NOW(), updated_at = NOW(),
                metadata = (COALESCE(metadata, '{}'::jsonb)
                  || '{"bonusLegRetiredVerified":true,"bonusLegReleaseReason":"handback"}'::jsonb)
                  - 'bonusLegRetirePending'
          WHERE id = $1 AND status = 'authorized'`,
        [payment.id]);
    }

    // Explicit provenance identifies precisely the alternatives rejected
    // by this hire, independent of the monotonic per-row bid revision.
    const { rows: [bid] } = await db.query(
      `SELECT id FROM bids
        WHERE job_id = $1 AND helper_id = $2 AND status = 'accepted' FOR UPDATE`, [job.id, userId]);
    let reopened = 0;
    if (bid) {
      // Old accepted rows predate explicit provenance; retain only the
      // former exact SQL timestamp proof for unmarked historical rows.
      // Never use that fallback for a new hire, even if it rejected none.
      const r = await db.query(
        `UPDATE bids AS alternative SET status = 'pending', updated_at = NOW(), auto_rejected_hire_id = NULL
          WHERE alternative.job_id = $1 AND alternative.helper_id <> $2 AND alternative.status = 'rejected'
            AND EXISTS (SELECT 1 FROM bids winner WHERE winner.id = $3 AND (
              (winner.hire_provenance_id IS NOT NULL
                AND alternative.auto_rejected_hire_id = winner.hire_provenance_id)
              OR (winner.hire_provenance_id IS NULL AND alternative.auto_rejected_hire_id IS NULL
                AND winner.updated_at = alternative.updated_at)))`,
        [job.id, userId, bid.id]);
      reopened = r.rowCount;
      await db.query("UPDATE bids SET status = 'withdrawn', updated_at = NOW() WHERE id = $1", [bid.id]);
    }
    const { rows: [appt] } = await db.query(
      `UPDATE appointments SET status = 'cancelled', cancelled_by = 'helper', cancelled_at = NOW(),
              cancellation_reason = 'helper_handback', job_id = NULL, updated_at = NOW()
        WHERE job_id = $1 AND status NOT IN ('completed', 'no_show') RETURNING id`, [job.id]);
    await db.query(
      `UPDATE job_reschedule_proposals SET status = 'withdrawn', decided_by = $2, decided_at = NOW()
        WHERE job_id = $1 AND status = 'proposed'`, [job.id, userId]);
    // Fix round 6 MED: clear the pending-refund initiation marker
    // so a later hire cannot hand back after start on its strength.
    await db.query(
      `UPDATE payments SET metadata = COALESCE(metadata, '{}'::jsonb) - 'handbackRefundInitiated',
              updated_at = NOW()
        WHERE job_id = $1 AND COALESCE(metadata->>'handbackRefundInitiated', '') = 'true'`,
      [job.id]);
    const { rowCount } = await db.query(
      `UPDATE jobs SET status = 'published', assigned_helper_id = NULL, payment_rail = NULL,
              payment_rail_locked_at = NULL, updated_at = NOW()
        WHERE id = $1 AND status = 'accepted' AND assigned_helper_id = $2`, [job.id, userId]);
    if (!rowCount) throw new AppError('The job changed; reload and try again', 409, 'state_conflict');
    const { rows: [row] } = await db.query(
      `INSERT INTO job_handbacks (job_id, helper_id, bid_id, appointment_id, reason_code, note, reopened_bid_count)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [job.id, userId, bid?.id || null, appt?.id || null, reasonCode, note, reopened]);
    return { job, row };
  }, 'job_handback');
  } catch (err) {
    await reconcileReleasedPayments(releasedPayments);
    throw err;
  }

  try {
    await sendNotification({ userId: out.job.client_id, type: 'job_handed_back',
      data: { job_id: out.job.id, reason_code: reasonCode, reopened_bids: out.row.reopened_bid_count },
      action_url: `/jobs/${out.job.id}`, idempotencyKey: `job-handback:${out.row.id}` });
  } catch (error) {
    logger.warn('Hand-back notification failed', { jobId: out.job.id, error: error.message });
  }
  return { id: out.row.id, jobId: out.job.id, reasonCode, reopenedBidCount: out.row.reopened_bid_count, createdAt: out.row.created_at };
}

module.exports = { handBack, REASONS };
