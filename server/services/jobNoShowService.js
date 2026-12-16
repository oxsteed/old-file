'use strict';
// G4R-B2 (D-2012/D-2013) + G4R2-B3/B6 (D-2135..D-2139): no-show is
// terminal, so it must not strand held money and must not override a
// recorded arrival.
//
// Rules (server-side):
//   - either party, only accepted/in_progress, only after the scheduled
//     start plus a 15-minute grace window (D-2135; the start guard stays
//     in the controller, which owns the clock SQL);
//   - who no-showed (subject) is recorded distinct from who reported it
//     (D-2139). Default subject is the other party. A party reporting
//     their OWN no-show only files a pending report; the other party
//     must confirm it before the job can close terminally. Funds
//     disposition is unchanged either way: held money returns to the
//     customer, no no-show fee is invented (D-2013);
//   - arrival guard: claiming the helper no-showed is refused once the
//     helper's arrival or attendance is recorded (409
//     no_show_arrival_recorded; that is a dispute, not a no-show);
//   - money disposition through the existing release mechanisms only,
//     mirroring jobHandbackService (D-1280): a held Credit payment and a
//     Credit collateral hold are released in-transaction; authorized
//     Stripe payments are released via stripeChargeModel.releaseIntent
//     before the terminal transaction (D-2136: platform_hold refunds,
//     direct/destination uncaptured authorizations cancel - money never
//     moved) and marked refunded/canceled inside it;
//   - fail closed: money that already moved (captured Credit, a captured
//     or otherwise live non-authorized payment, a confirmed offline
//     payment) refuses the no-show with 409 no_show_money_attached
//     instead of stranding it in a terminal state; a release that does
//     not actually happen (releaseIntent returns false) also refuses;
//   - if phase 3 refuses after phase 2 released a Stripe hold (arrival
//     or capture between phases), the payment row is reconciled to the
//     truth (refunded/canceled) instead of staying 'authorized' with a
//     refund standing (D-2137). No ledger is auto-corrected beyond the
//     row state the release already made true.
const pool = require('../db');
const { withJobTransaction } = require('../utils/transaction');
const AppError = require('../utils/appError');
const logger = require('../utils/logger');
const creditRail = require('./paymentRails/creditRail');
const changeOrder = require('./jobChangeOrderFinance');
const chargeModel = require('./stripeChargeModel');

// D-2135: grace after the scheduled start before a no-show can be
// marked, mirroring the 15-minute arrival-late grace.
const NO_SHOW_GRACE_MS = 15 * 60_000;

const RELEASABLE_MODELS = ['platform_hold', 'direct', 'destination'];

// Releasable holds vs money that already moved. Authorized payments in
// any charge model are releasable: platform_hold money is parked on the
// platform (refund), direct/destination authorizations are uncaptured
// (cancel). Anything else live has moved or is moving: refuse.
async function classifyMoney(db, job) {
  const { rows: livePayments } = await db.query(
    `SELECT id, charge_model, status, stripe_payment_intent_id, stripe_account_id, metadata
       FROM payments WHERE job_id = $1
        AND (status::text NOT IN ('failed', 'canceled', 'cancelled', 'refunded', 'expired')
             OR COALESCE(metadata->>'bonusLegRetirePending', '') = 'true')`, [job.id]);
  const stripeAuthorized = [];
  for (const payment of livePayments) {
    // Fix round 6 HIGH: a terminal row stamped retire-pending is
    // an unverified rail-switch leg, still capturable at Stripe.
    // Refuse until the pending-legs sweep verifies it; treating
    // it as no money attached restored bonus beside it.
    if ((payment.metadata?.bonusLegRetirePending === true
        || payment.metadata?.bonusLegRetirePending === 'true')
        && payment.metadata?.bonusLegRetiredVerified !== true) {
      return { refuse: 'payment_retire_pending' };
    }
    if (payment.status === 'authorized' && RELEASABLE_MODELS.includes(payment.charge_model)) {
      // A direct charge lives on the helper's connected account; without
      // the account id the authorization cannot be canceled, so it is
      // not releasable and must refuse rather than strand.
      if (payment.charge_model === 'direct' && !payment.stripe_account_id) {
        return { refuse: 'payment' };
      }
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

// The subject defaults to the other party (the historical semantics:
// the reporter says the other side never showed). An explicit subject
// must be one of the two parties.
function resolveSubject(job, reporterId, subjectId) {
  const other = String(job.client_id) === String(reporterId)
    ? job.assigned_helper_id : job.client_id;
  if (subjectId == null) return other;
  if (String(subjectId) === String(reporterId)) return reporterId;
  if (other != null && String(subjectId) === String(other)) return other;
  throw new AppError('The no-show subject must be a party to this job', 400, 'no_show_subject_invalid');
}

function assertNoArrivalRecorded(job, reporterId, subjectId) {
  const subject = resolveSubject(job, reporterId, subjectId);
  const subjectIsHelper = job.assigned_helper_id != null
    && String(subject) === String(job.assigned_helper_id);
  if (subjectIsHelper && (job.arrived_at || job.attendance_confirmed_at)) {
    throw new AppError(
      'The helper arrival is recorded for this job, so it cannot be marked no-show. Open a dispute instead.',
      409, 'no_show_arrival_recorded');
  }
}

async function loadJob(db, jobId, reporterId, subjectId) {
  const { rows: [job] } = await db.query(
    `SELECT id, client_id, assigned_helper_id, status, arrived_at, attendance_confirmed_at, metadata
       FROM jobs WHERE id = $1 AND (client_id = $2 OR assigned_helper_id = $2) AND deleted_at IS NULL FOR UPDATE`,
    [jobId, reporterId]);
  if (!job) throw new AppError('Job not found or you are not authorized', 404, 'job_not_found');
  if (!['accepted', 'in_progress'].includes(job.status)) {
    throw new AppError(`Job cannot be marked no-show in '${job.status}' state`, 400, 'invalid_job_state');
  }
  assertNoArrivalRecorded(job, reporterId, subjectId);
  return job;
}

function assertPastGrace(startAt, nowAt) {
  if (!startAt) return;
  const startMs = new Date(startAt).getTime();
  const nowMs = new Date(nowAt || Date.now()).getTime();
  if (nowMs < startMs + NO_SHOW_GRACE_MS) {
    throw new AppError(
      'A no-show can be reported only after the scheduled start plus a 15-minute grace window',
      409, 'no_show_too_early',
      {
        scheduled_start: new Date(startMs).toISOString(),
        grace_minutes: NO_SHOW_GRACE_MS / 60_000,
        reportable_at: new Date(startMs + NO_SHOW_GRACE_MS).toISOString(),
      });
  }
}

// Row state a released payment must carry: platform holds were charged
// and refunded; direct/destination authorizations were canceled before
// any money moved.
function releasedStatus(payment) {
  return payment.charge_model === 'platform_hold' ? 'refunded' : 'canceled';
}

async function markPaymentsReleased(db, payments) {
  for (const payment of payments) {
    await db.query(
      `UPDATE payments
          SET status = $2, payment_hold_status = 'released',
              refunded_at = CASE WHEN $2 = 'refunded' THEN NOW() ELSE refunded_at END,
              metadata = (COALESCE(metadata, '{}'::jsonb)
                || '{"bonusLegRetiredVerified":true,"bonusLegReleaseReason":"no_show"}'::jsonb)
                - 'bonusLegRetirePending',
              updated_at = NOW()
        WHERE id = $1 AND status = 'authorized'`,
      [payment.id, releasedStatus(payment)]);
  }
}

// D-2137: phase 2 released the Stripe hold but phase 3 refused. The
// refund/cancel is real and standing, so the row must say so; leaving
// it 'authorized' would invite a later capture against refunded money.
// Only rows still 'authorized' transition; a row that moved to another
// state in between (capture) keeps that state and is flagged in
// metadata for support instead of being overwritten.
async function reconcileReleasedPayments(payments) {
  if (!payments.length) return;
  try {
    await withJobTransaction(pool, async (db) => {
      for (const payment of payments) {
        const { rowCount } = await db.query(
          `UPDATE payments
              SET status = $2, payment_hold_status = 'released',
                  refunded_at = CASE WHEN $2 = 'refunded' THEN NOW() ELSE refunded_at END,
                  metadata = (COALESCE(metadata, '{}'::jsonb)
                    || '{"bonusLegRetiredVerified":true,"bonusLegReleaseReason":"no_show"}'::jsonb)
                    - 'bonusLegRetirePending',
                  updated_at = NOW()
            WHERE id = $1 AND status = 'authorized'`,
          [payment.id, releasedStatus(payment)]);
        if (!rowCount) {
          await db.query(
            `UPDATE payments
                SET metadata = COALESCE(metadata, '{}'::jsonb)
                      || '{"noShowReleaseStanding": true}'::jsonb,
                    updated_at = NOW()
              WHERE id = $1`,
            [payment.id]);
        }
      }
    }, 'job_no_show_reconcile');
  } catch (err) {
    logger.error('job_no_show.reconcile_failed', {
      paymentIds: payments.map((p) => p.id), error: err.message,
    });
  }
}

// Terminal close shared by the other-party report and the confirmed
// self-report. reporterId/subjectId are already resolved and distinct
// authority (other-party report or other-party confirmation) exists.
async function closeAsNoShow({ jobId, reporterId, subjectId, reason, startGuard, reportId = null, decidedBy = null }) {
  // Phase 1: lock and validate; classify money. Nothing moves yet.
  const plan = await withJobTransaction(pool, async (db) => {
    const job = await loadJob(db, jobId, reporterId, subjectId);
    const money = await classifyMoney(db, job);
    if (money.refuse) refuseMoney(money.refuse);
    return { job, money };
  }, 'job_no_show_validate');

  const { startAt, nowAt } = await startGuard();
  assertPastGrace(startAt, nowAt);

  // Phase 2: release authorized Stripe payments before any DB mutation,
  // idempotency-keyed per payment so a retry replays the same release.
  // If Stripe fails nothing has changed. A release that returns false
  // did not happen: fail closed instead of closing over a live hold.
  const released = [];
  if (plan.money.stripeAuthorized.length) {
    const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);
    for (const payment of plan.money.stripeAuthorized) {
      const ok = await chargeModel.releaseIntent(stripe, {
        intentId: payment.stripe_payment_intent_id,
        model: payment.charge_model,
        stripeAccount: payment.stripe_account_id || undefined,
        idempotencyKey: payment.charge_model === 'platform_hold'
          ? `payment-hold-no-show-refund:${payment.id}`
          : `payment-auth-no-show-cancel:${payment.id}`,
      });
      if (!ok) {
        await reconcileReleasedPayments(released);
        throw new AppError(
          'The payment hold for this job could not be released, so it cannot be closed as a no-show. Contact support instead.',
          409, 'no_show_money_attached', { money: 'payment_release_failed' });
      }
      // Fix round 5 HIGH: mark the verified release immediately
      // (see jobHandbackService); the webhook stamps refunded_amount
      // in full and the cashback sweep must not read this
      // pre-capture release as a captured refund.
      await pool.query(
        `UPDATE payments
            SET metadata = (COALESCE(metadata, '{}'::jsonb)
                  || '{"bonusLegRetiredVerified":true,"bonusLegReleaseReason":"no_show"}'::jsonb)
                  - 'bonusLegRetirePending',
                updated_at = NOW()
          WHERE id = $1`, [payment.id]);
      released.push(payment);
    }
  }

  // Phase 3: release Credit holds and close the job, atomically.
  // Re-validate under the lock: arrival or a capture between phases
  // refuses; the already-released Stripe rows are reconciled to the
  // truth on the way out (D-2137).
  let closedJob;
  try {
    closedJob = await withJobTransaction(pool, async (db) => {
      const job = await loadJob(db, jobId, reporterId, subjectId);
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
      await markPaymentsReleased(db, money.stripeAuthorized);

      const { rows } = await db.query(
        `UPDATE jobs SET status = 'no_show', no_show_at = NOW(),
               no_show_by = $2, no_show_subject_id = $4, no_show_reason = $3, updated_at = NOW()
          WHERE id = $1 AND status IN ('accepted', 'in_progress') RETURNING *`,
        [jobId, reporterId, reason, subjectId]);
      if (!rows.length) throw new AppError('Job state changed during processing', 400, 'state_conflict');
      await db.query(
        `UPDATE appointments SET status = 'no_show', no_show_at = NOW(),
               no_show_by = $2, no_show_subject_id = $4, no_show_reason = $3, updated_at = NOW()
          WHERE job_id = $1 AND status NOT IN ('completed', 'cancelled', 'no_show')`,
        [jobId, reporterId, reason, subjectId]);
      // Any pending self-report for this job is settled by this close:
      // the confirmed one is confirmed, the rest are superseded.
      await db.query(
        `UPDATE job_no_show_reports
            SET status = CASE WHEN id = $2 THEN 'confirmed' ELSE 'superseded' END,
                decided_by = COALESCE($3, decided_by), decided_at = NOW(), updated_at = NOW()
          WHERE job_id = $1 AND status = 'pending'`,
        [jobId, reportId, decidedBy]);
      return rows[0];
    }, 'job_no_show');
  } catch (err) {
    await reconcileReleasedPayments(released);
    throw err;
  }
  // Fix round 5: bonus tender returns explicitly on no-show close.
  // It previously returned only by accident, via the refund sweep
  // misreading the release refund as a captured refund; that sweep
  // now excludes release rows, and its 30-day window stranded the
  // tender anyway. The cancelled/no-show sweep is the backstop.
  try {
    const { rows: bonusRows } = await pool.query(
      'SELECT client_id, bonus_paid_minor, settlement_currency FROM jobs WHERE id = $1', [jobId]);
    if (Number(bonusRows[0]?.bonus_paid_minor) > 0) {
      // Fix round 6 HIGH: explicit restore must pass the same
      // retire gate as the sweep; an unverified rail-switch leg
      // withholds the restore for sweep retry.
      const legs = await require('./jobCashbackService').releaseJobMoneyLegs(jobId);
      if (!legs.retired) {
        logger.warn('Bonus tender restore on no-show withheld; money leg not retired', {
          jobId, reason: legs.reason,
        });
        return closedJob;
      }
      const restored = await require('./bonusTenderService').restoreBonusTenderFull({
        userId: bonusRows[0].client_id,
        currencyCode: bonusRows[0].settlement_currency || 'USD',
        referenceType: 'job', referenceId: String(jobId), reason: 'job_no_show',
      });
      if (!restored) {
        logger.warn('Bonus tender restore on no-show returned null; sweep will retry', { jobId });
      }
    }
  } catch (bonusErr) {
    logger.warn('Bonus tender restore on no-show failed; sweep will retry', {
      jobId, error: bonusErr.message,
    });
  }
  return closedJob;
}

// startGuard: async () => { startAt, nowAt } supplied by the controller.
// subjectId: who no-showed; omit for the other party. Reporting your
// own no-show files a pending report (returned with pending: true and
// no money moved); the other party confirms via confirmNoShowReport.
async function markNoShow({ jobId, reporterId, reason, startGuard, subjectId = null }) {
  const job = await withJobTransaction(pool, async (db) => loadJob(db, jobId, reporterId, subjectId),
    'job_no_show_validate_subject');
  const subject = resolveSubject(job, reporterId, subjectId);
  if (String(subject) !== String(reporterId)) {
    return closeAsNoShow({ jobId, reporterId, subjectId: subject, reason, startGuard });
  }
  const { startAt, nowAt } = await startGuard();
  assertPastGrace(startAt, nowAt);
  const report = await withJobTransaction(pool, async (db) => {
    await loadJob(db, jobId, reporterId, subject);
    await db.query(
      `UPDATE job_no_show_reports SET status = 'superseded', decided_at = NOW(), updated_at = NOW()
        WHERE job_id = $1 AND reporter_id = $2 AND status = 'pending'`,
      [jobId, reporterId]);
    const { rows: [row] } = await db.query(
      `INSERT INTO job_no_show_reports (job_id, reporter_id, subject_id, reason)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [jobId, reporterId, subject, reason]);
    return row;
  }, 'job_no_show_self_report');
  return {
    pending: true,
    status: 'no_show_pending_confirmation',
    report_id: report.id,
    job_id: jobId,
    reporter_id: reporterId,
    subject_id: subject,
    reason,
  };
}

// The other party confirms (terminal close, funds return to the
// customer as usual) or rejects (report closed, job untouched) a
// pending self-report. The reporter cannot decide their own report.
async function confirmNoShowReport({ jobId, confirmerId, reportId = null, action = 'confirm', startGuard }) {
  if (!['confirm', 'reject'].includes(action)) {
    throw new AppError('Validation failed', 400, 'validation_failed', { action: 'confirm or reject' });
  }
  const { rows: [report] } = await pool.query(
    `SELECT r.*, j.client_id, j.assigned_helper_id
       FROM job_no_show_reports r
       JOIN jobs j ON j.id = r.job_id AND j.deleted_at IS NULL
      WHERE r.job_id = $1 AND r.status = 'pending' AND ($2::uuid IS NULL OR r.id = $2)
      ORDER BY r.created_at DESC LIMIT 1`,
    [jobId, reportId]);
  if (!report) throw new AppError('No pending no-show report for this job', 404, 'no_show_report_not_found');
  // SWEEP-G5-1: only a party to the job may decide the report. Checking
  // confirmer != reporter alone let any authenticated third party
  // confirm (closing the job and releasing held money) or reject.
  const isParty = String(report.client_id) === String(confirmerId)
    || (report.assigned_helper_id != null
      && String(report.assigned_helper_id) === String(confirmerId));
  if (!isParty) {
    throw new AppError('Only a party to this job can confirm or reject a no-show report', 403, 'no_show_confirm_not_party');
  }
  if (String(report.reporter_id) === String(confirmerId)) {
    throw new AppError('The other party must confirm a self-reported no-show', 403, 'no_show_self_confirm_forbidden');
  }
  if (action === 'reject') {
    const { rows } = await pool.query(
      `UPDATE job_no_show_reports SET status = 'rejected', decided_by = $2, decided_at = NOW(), updated_at = NOW()
        WHERE id = $1 AND status = 'pending' RETURNING *`,
      [report.id, confirmerId]);
    if (!rows.length) throw new AppError('This report is no longer pending', 409, 'no_show_report_closed');
    return { pending: false, status: 'no_show_report_rejected', report_id: report.id, job_id: jobId };
  }
  return closeAsNoShow({
    jobId,
    reporterId: report.reporter_id,
    subjectId: report.subject_id,
    reason: report.reason,
    startGuard,
    reportId: report.id,
    decidedBy: confirmerId,
  });
}

module.exports = {
  markNoShow, confirmNoShowReport, classifyMoney, assertNoArrivalRecorded,
  resolveSubject, assertPastGrace, NO_SHOW_GRACE_MS,
};
