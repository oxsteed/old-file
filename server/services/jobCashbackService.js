'use strict';
// OxSteed Credit cashback, jobs vertical (slice B, D-2223..D-2226).
// Quality and long-term stability over speed. Money fails closed:
// the payer earns only on a completed job whose money actually
// captured on a platform rail, the bonus is capped by the net
// platform fee actually kept, and every outcome (including the
// cash/offline zero) is a durable earn event from slice A.
//
// Earn inputs per rail:
//   Stripe: payments.amount is already the discounted charge (promo
//     and applied referral credit were funded out of the platform
//     fee before the intent was created), so the captured amount IS
//     the eligible base before bonus tender; subtracting promo or
//     applied credit again would double-count. Commission is the
//     net fee in payments.metadata.platform_fee_cents (promo and
//     applied-credit adjusted), falling back to payments.platform_fee
//     then jobs.platform_fee_cents.
//   Credit: captured amount mirrors creditRail.capturePayment
//     (min of job value and hold amount); commission is
//     job_credit_payments.platform_fee_minor as stamped at capture.
//   Offline/cash: earns zero, recorded with reason cash_paid.
// Bonus tender (jobs.bonus_paid_minor, slice D) never earns bonus.
// Tips are separate payments with no platform fee and never enter
// these inputs.
const pool = require('../db');
const logger = require('../utils/logger');
const money = require('../validation/money');
const cashback = require('./creditCashbackService');
const bonusNotify = require('./creditBonusNotifications');

// The earn hook fires at completion/capture; the reconciliation
// sweep only backfills recent completions so cashback never mints
// retroactively for jobs completed before the feature existed.
const EARN_WINDOW_DAYS = 30;

function intOrNull(v) {
  const n = Number(v);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}
function majorToMinor(value, currencyCode) {
  if (value == null) return null;
  return money.toMinor(String(value), currencyCode);
}
function fractionBps(cumulativeMinor, originalMinor) {
  const cum = Number(cumulativeMinor) || 0;
  const orig = Number(originalMinor) || 0;
  if (orig <= 0 || cum <= 0) return 0;
  return Math.min(10000, Math.floor((cum * 10000) / orig));
}
function vestAtFor(completedAt, cfg) {
  const days = Number.isSafeInteger(cfg?.vest_delay_days_jobs) ? cfg.vest_delay_days_jobs : 3;
  const base = completedAt ? new Date(completedAt) : new Date();
  return new Date(base.getTime() + days * 86400000);
}

// Pure earn-input derivation, exported for unit tests.
function stripeEarnInputs({ job, payment }) {
  const currencyCode = money.normalizeCurrency(String(payment.currency || '').toUpperCase())
    || money.normalizeCurrency(job.settlement_currency) || 'USD';
  const amountMinor = majorToMinor(payment.amount, currencyCode) || 0;
  // capture_amount_cents is a ceiling only when positive, matching
  // paymentCaptureService.captureCents (0/NULL means no ceiling).
  const captureCap = intOrNull(payment.capture_amount_cents);
  const capturedMinor = captureCap ? Math.min(amountMinor, captureCap) : amountMinor;
  const meta = payment.metadata && typeof payment.metadata === 'object' ? payment.metadata : {};
  const commissionMinor = Math.min(capturedMinor,
    intOrNull(meta.platform_fee_cents)
    ?? majorToMinor(payment.platform_fee, currencyCode)
    ?? intOrNull(job.platform_fee_cents)
    ?? 0);
  const bonusPaidMinor = intOrNull(job.bonus_paid_minor) || 0;
  return {
    rail: 'stripe', currencyCode, capturedMinor, commissionMinor,
    eligibleBaseMinor: Math.max(0, capturedMinor - bonusPaidMinor),
  };
}
function creditEarnInputs({ job, payment }) {
  const currencyCode = money.normalizeCurrency(String(payment.currency || '').toUpperCase()) || 'USD';
  const holdMinor = intOrNull(payment.amount_minor) || 0;
  const jobValueMinor = intOrNull(job.job_value_cents);
  const capturedMinor = Math.min(jobValueMinor || holdMinor, holdMinor);
  const commissionMinor = Math.min(capturedMinor, intOrNull(payment.platform_fee_minor) || 0);
  const bonusPaidMinor = intOrNull(job.bonus_paid_minor) || 0;
  return {
    rail: 'credit', currencyCode, capturedMinor, commissionMinor,
    eligibleBaseMinor: Math.max(0, capturedMinor - bonusPaidMinor),
    helperNetMinor: Math.max(0, capturedMinor - commissionMinor),
  };
}
function isOfflineJob(job) {
  return job.payment_rail === 'offline' || job.payment_method === 'off_platform';
}

async function loadJobFacts(client, jobId) {
  const { rows } = await client.query('SELECT * FROM jobs WHERE id = $1', [jobId]);
  const job = rows[0];
  if (!job) return null;
  const credit = await client.query(
    `SELECT * FROM job_credit_payments WHERE job_id = $1 AND status = 'captured'
      ORDER BY captured_at DESC NULLS LAST, id DESC LIMIT 1`, [jobId]);
  const stripe = await client.query(
    `SELECT * FROM payments WHERE job_id = $1
       AND status IN ('captured', 'refunded', 'disputed')
      ORDER BY id DESC LIMIT 1`, [jobId]);
  return { job, creditPayment: credit.rows[0] || null, stripePayment: stripe.rows[0] || null };
}

// Related party: payer is the helper, or one side owns a business
// the other side is an active member of. Self-dealing earns zero.
async function isRelatedParty(client, payerId, helperId) {
  if (!payerId || !helperId) return false;
  if (String(payerId) === String(helperId)) return true;
  const { rows } = await client.query(
    `SELECT 1 FROM business_members bm
      WHERE bm.status = 'active' AND bm.member_id IS NOT NULL
        AND ((bm.owner_id = $1 AND bm.member_id = $2)
          OR (bm.owner_id = $2 AND bm.member_id = $1))
      LIMIT 1`, [payerId, helperId]);
  return rows.length > 0;
}
async function helperBusinessId(client, helperId) {
  if (!helperId) return null;
  const { rows } = await client.query(
    `SELECT id FROM businesses WHERE user_id = $1 AND COALESCE(is_active, TRUE)
      ORDER BY is_primary DESC NULLS LAST, id LIMIT 1`, [helperId]);
  return rows[0] ? rows[0].id : null;
}

/**
 * Earn (and, on the Credit rail, payout-boost) for one completed
 * job. Idempotent: the earn key cashback:job:<id> replays the
 * recorded outcome, the boost key payout-boost:job:<id> issues once.
 * Safe to call from completion, Credit auto-release, and the sweep.
 * Returns { skipped } when the money has not captured yet; no earn
 * event is recorded then, so a later capture still earns.
 */
async function earnForJob(jobId, { notify = true } = {}) {
  const facts = await loadJobFacts(pool, jobId);
  if (!facts) return { skipped: 'job_not_found' };
  const { job } = facts;
  if (!['completed', 'closed'].includes(job.status) || !job.completed_at) {
    return { skipped: 'not_completed' };
  }
  if (new Date(job.completed_at).getTime() < Date.now() - EARN_WINDOW_DAYS * 86400000) {
    return { skipped: 'outside_window' };
  }
  const cfg = await cashback.getConfig();
  const vestAt = vestAtFor(job.completed_at, cfg);
  const base = {
    userId: job.client_id, vertical: 'jobs',
    idempotencyKey: `cashback:job:${job.id}`,
    referenceType: 'job', referenceId: String(job.id), vestAt,
  };
  let outcome;
  let inputs = null;
  if (facts.creditPayment) {
    inputs = creditEarnInputs({ job, payment: facts.creditPayment });
  } else if (facts.stripePayment) {
    inputs = stripeEarnInputs({ job, payment: facts.stripePayment });
  }
  if (inputs) {
    const [relatedParty, merchantBusinessId] = await Promise.all([
      isRelatedParty(pool, job.client_id, job.assigned_helper_id),
      helperBusinessId(pool, job.assigned_helper_id),
    ]);
    outcome = await cashback.earn({
      ...base, currencyCode: inputs.currencyCode,
      eligibleBaseMinor: inputs.eligibleBaseMinor,
      commissionMinor: inputs.commissionMinor,
      merchantBusinessId, relatedParty,
    });
  } else if (isOfflineJob(job)) {
    outcome = await cashback.earn({
      ...base,
      currencyCode: money.normalizeCurrency(job.settlement_currency)
        || money.normalizeCurrency(job.currency_code) || 'USD',
      eligibleBaseMinor: intOrNull(job.final_price_cents) ?? intOrNull(job.job_value_cents) ?? 0,
      commissionMinor: 0, zeroReason: 'cash_paid',
    });
    return { ...outcome, rail: 'offline' };
  } else {
    // Completed but not captured (Credit hold inside its review
    // window, or a capture webhook still in flight). The capture
    // path or the sweep earns later; recording a zero now would
    // permanently block the real earn on replay.
    return { skipped: 'not_captured' };
  }
  if (notify && outcome.totalMinor > 0) {
    await bonusNotify.notifyEarn({
      userId: job.client_id, currencyCode: inputs.currencyCode,
      totalMinor: outcome.totalMinor, idempotencyKey: base.idempotencyKey,
      referenceType: 'job', referenceId: String(job.id),
    });
  }
  // Payout boost: 2% of the helper net on a Credit payout. A job
  // payout is marketplace earnings, not employer payroll (wage
  // consent governs whether Credit wages are accepted at all), so
  // isPayroll is false (D-2225). Stripe payouts are not Credit
  // payouts and earn no boost.
  let boost = null;
  if (inputs.rail === 'credit' && job.assigned_helper_id && inputs.helperNetMinor > 0) {
    boost = await cashback.payoutBoost({
      userId: job.assigned_helper_id, currencyCode: inputs.currencyCode,
      payoutMinor: inputs.helperNetMinor, referenceType: 'job',
      referenceId: String(job.id),
      idempotencyKey: `payout-boost:job:${job.id}`, isPayroll: false,
    });
    if (notify && boost.boosted && boost.bonusMinor > 0) {
      await bonusNotify.notifyEarn({
        userId: job.assigned_helper_id, currencyCode: inputs.currencyCode,
        totalMinor: boost.bonusMinor,
        idempotencyKey: `payout-boost:job:${job.id}`,
        referenceType: 'job', referenceId: String(job.id),
      });
    }
  }
  // A refund or lost chargeback may have settled before the earn
  // existed (process death between capture and earn). Reconcile the
  // cumulative fraction now so the lot never survives money that
  // already went back.
  const clawback = await reconcileJobRefund(job.id).catch((err) => {
    logger.warn('[jobCashback] post-earn refund reconcile failed', { jobId: job.id, error: err.message });
    return null;
  });
  return { ...outcome, rail: inputs.rail, boost, clawback };
}

/**
 * Cumulative refund clawback for a job: adjustForRefund cancels or
 * claws the earned lots by the cumulative fraction, restoreSpentBonus
 * returns bonus tender spent on the job by the same cumulative
 * fraction, and the payer is notified once per fraction step.
 * Replays and lower fractions are no-ops by construction.
 */
async function clawbackForJob({ jobId, cumulativeRefundedMinor, originalMinor, currencyCode, reason = 'refund' }) {
  const bps = fractionBps(cumulativeRefundedMinor, originalMinor);
  if (bps <= 0) return { skipped: 'zero_fraction' };
  const { rows } = await pool.query('SELECT client_id FROM jobs WHERE id = $1', [jobId]);
  if (!rows[0]) return { skipped: 'job_not_found' };
  const payerId = rows[0].client_id;
  const adjusted = await cashback.adjustForRefund({
    referenceType: 'job', referenceId: String(jobId),
    refundFractionBps: bps, reason,
  });
  const restored = await cashback.restoreSpentBonus({
    userId: payerId, currencyCode, fractionBps: bps,
    referenceType: 'job', referenceId: String(jobId),
    idempotencyKey: `restore:job:${jobId}:${bps}`,
  }).catch((err) => {
    logger.warn('[jobCashback] bonus tender restore failed', { jobId, error: err.message });
    return null;
  });
  const byUser = new Map();
  for (const d of adjusted.details || []) {
    const amount = (d.clawedMinor || 0) + (d.offsetMinor || 0);
    if (amount <= 0) continue;
    const key = `${d.userId}:${d.currencyCode}`;
    byUser.set(key, { userId: d.userId, currencyCode: d.currencyCode, amountMinor: (byUser.get(key)?.amountMinor || 0) + amount });
  }
  for (const entry of byUser.values()) {
    await bonusNotify.notifyClawback({
      ...entry, idempotencyKey: `job:${jobId}:${reason}:${bps}`,
      referenceType: 'job', referenceId: String(jobId),
    });
  }
  return { fractionBps: bps, adjusted, restored };
}

/**
 * Reconcile clawback from the payments row itself: cumulative
 * refunded_amount against the original charge, or a lost chargeback
 * (dispute amount from the platform ledger memo, full charge when
 * the memo is absent). Used by the refund hook, the post-earn
 * reconcile, and the sweep, so a missed hook never strands bonus.
 */
async function reconcileJobRefund(jobId) {
  const { rows } = await pool.query(
    `SELECT * FROM payments WHERE job_id = $1
       AND (COALESCE(refunded_amount, 0) > 0 OR dispute_status = 'lost')
      ORDER BY id DESC LIMIT 1`, [jobId]);
  const payment = rows[0];
  if (!payment) return { skipped: 'no_refund' };
  const currencyCode = money.normalizeCurrency(String(payment.currency || '').toUpperCase()) || 'USD';
  const originalMinor = majorToMinor(payment.amount, currencyCode) || 0;
  if (originalMinor <= 0) return { skipped: 'no_original' };
  let cumulativeMinor = majorToMinor(payment.refunded_amount, currencyCode) || 0;
  let reason = 'refund';
  if (payment.dispute_status === 'lost') {
    const loss = await pool.query(
      `SELECT amount_cents FROM platform_ledger
        WHERE type = 'dispute_lost' AND metadata->>'paymentId' = $1
        ORDER BY id DESC LIMIT 1`, [String(payment.id)]);
    const disputeMinor = loss.rows[0] ? Math.abs(Number(loss.rows[0].amount_cents) || 0) : originalMinor;
    if (disputeMinor > cumulativeMinor) { cumulativeMinor = disputeMinor; reason = 'chargeback'; }
  }
  return clawbackForJob({
    jobId, cumulativeRefundedMinor: Math.min(cumulativeMinor, originalMinor),
    originalMinor, currencyCode, reason,
  });
}

/**
 * Reconciliation sweep, run from the cashback worker: earn for
 * recent completed jobs whose capture landed but whose earn hook
 * never ran (process death), then reconcile refund clawbacks for
 * recent refunded/disputed job payments. Bounded batches; every
 * step is idempotent.
 */
async function sweepJobCashback({ limit = 100 } = {}) {
  const { rows: due } = await pool.query(
    `SELECT j.id FROM jobs j
      WHERE j.status IN ('completed', 'closed')
        AND j.completed_at >= NOW() - make_interval(days => $1)
        AND NOT EXISTS (
          SELECT 1 FROM credit_bonus_earn_events e
           WHERE e.idempotency_key = 'cashback:job:' || j.id::text)
        AND (j.payment_rail = 'offline'
          OR EXISTS (SELECT 1 FROM job_credit_payments cp
                      WHERE cp.job_id = j.id AND cp.status = 'captured')
          OR EXISTS (SELECT 1 FROM payments p
                      WHERE p.job_id = j.id
                        AND p.status IN ('captured', 'refunded', 'disputed')))
      ORDER BY j.completed_at LIMIT $2`, [EARN_WINDOW_DAYS, limit]);
  let earned = 0; let zero = 0; let failed = 0;
  for (const { id } of due) {
    try {
      const result = await earnForJob(id);
      if (result.earned) earned += 1;
      else if (!result.skipped) zero += 1;
    } catch (err) {
      failed += 1;
      logger.warn('[jobCashback] sweep earn failed', { jobId: id, error: err.message });
    }
  }
  const { rows: refunded } = await pool.query(
    `SELECT DISTINCT p.job_id AS id FROM payments p
      WHERE p.job_id IS NOT NULL
        AND (COALESCE(p.refunded_amount, 0) > 0 OR p.dispute_status = 'lost')
        AND p.updated_at >= NOW() - make_interval(days => $1)
        AND EXISTS (SELECT 1 FROM credit_bonus_lots l
                     WHERE l.reference_type = 'job' AND l.reference_id = p.job_id::text
                       AND l.status IN ('pending', 'vested') AND l.remaining_minor > 0)
      ORDER BY p.job_id LIMIT $2`, [EARN_WINDOW_DAYS, limit]);
  let clawed = 0;
  for (const { id } of refunded) {
    try {
      const result = await reconcileJobRefund(id);
      if (result.adjusted && (result.adjusted.clawedMinor > 0 || result.adjusted.offsetMinor > 0)) clawed += 1;
    } catch (err) {
      failed += 1;
      logger.warn('[jobCashback] sweep clawback failed', { jobId: id, error: err.message });
    }
  }
  return { scanned: due.length, earned, zero, refundScanned: refunded.length, clawed, failed };
}

/**
 * Hire-time preview per rail from the real fee math. Offline earns
 * nothing and is omitted; a related party previews nothing. The
 * client hides any rail whose preview is absent or zero.
 */
async function previewForHire({ userId, helperId, amountMinor, currencyCode, policy }) {
  const railPolicy = require('./paymentRailPolicy');
  const amount = intOrNull(amountMinor) || 0;
  if (!userId || amount <= 0) return null;
  if (await isRelatedParty(pool, userId, helperId)) return null;
  const merchantBusinessId = await helperBusinessId(pool, helperId);
  const out = { currency_code: currencyCode, rails: {} };
  for (const rail of ['stripe', 'credit']) {
    const fees = railPolicy.computeFees({ amountMinor: amount, currency: currencyCode, policy, rail });
    const preview = await cashback.preview({
      userId, currencyCode, eligibleBaseMinor: amount,
      commissionMinor: fees.platform_fee_minor, vertical: 'jobs', merchantBusinessId,
    });
    if (preview.totalMinor > 0) {
      out.rails[rail] = {
        bonus_minor: preview.totalMinor,
        platform_bonus_minor: preview.bonusMinor,
        merchant_bonus_minor: preview.merchantMinor || 0,
        rate_bps: preview.rateBps,
      };
    }
  }
  return Object.keys(out.rails).length ? out : null;
}

/** Payer-only receipt: the job's bonus lots and earn outcome. */
async function receiptForJob(jobId, userId) {
  const { rows: lots } = await pool.query(
    `SELECT id, source, status, amount_minor, remaining_minor, currency_code,
            vest_at, vested_at, created_at
       FROM credit_bonus_lots
      WHERE reference_type = 'job' AND reference_id = $1 AND user_id = $2
        AND source IN ('cashback', 'merchant_boost')
      ORDER BY created_at`, [String(jobId), userId]);
  const { rows: events } = await pool.query(
    `SELECT outcome, reason, platform_bonus_minor, merchant_bonus_minor, currency_code
       FROM credit_bonus_earn_events WHERE idempotency_key = $1`,
    [`cashback:job:${jobId}`]);
  const visible = lots.filter((l) => ['pending', 'vested'].includes(l.status)
    && Number(l.remaining_minor) > 0);
  if (!visible.length) return null;
  return {
    currency_code: visible[0].currency_code,
    pending_minor: visible.filter((l) => l.status === 'pending')
      .reduce((s, l) => s + Number(l.remaining_minor), 0),
    vested_minor: visible.filter((l) => l.status === 'vested')
      .reduce((s, l) => s + Number(l.remaining_minor), 0),
    vest_at: visible.find((l) => l.status === 'pending')?.vest_at || null,
    lots: visible.map((l) => ({
      id: l.id, source: l.source, status: l.status,
      amount_minor: Number(l.amount_minor), remaining_minor: Number(l.remaining_minor),
      currency_code: l.currency_code, vest_at: l.vest_at,
    })),
    earn_event: events[0] || null,
  };
}

module.exports = {
  EARN_WINDOW_DAYS, fractionBps, vestAtFor, stripeEarnInputs, creditEarnInputs,
  isOfflineJob, isRelatedParty, earnForJob, clawbackForJob, reconcileJobRefund,
  sweepJobCashback, previewForHire, receiptForJob,
};
