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
//     fee, and bonus tender reduced the charge at hire), so the
//     captured amount IS the eligible base; subtracting any of them
//     again would double-count. Commission is the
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
const {
  markerTrue, parseMeta, canonicalReleaseKey, restoreUnrestoredJobBonus,
} = require('./jobBonusNet');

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
// Sweep progress (fix round 2): every scan stamps the rows it
// attempts and orders least-recently-attempted first, so a row
// that stays eligible forever (prep-fee share unrestored, a
// withheld restore, a failing hook) rotates to the back instead
// of starving every row past the first batch. The stamp does
// not touch updated_at, so the 30-day scan windows still expire
// rows honestly. Stamp before processing: a crash mid-batch
// still made progress.
async function stampSweepAttempts(ids, scan) {
  if (!ids.length) return;
  await pool.query(
    `UPDATE jobs
        SET metadata = (CASE WHEN jsonb_typeof(COALESCE(metadata, '{}'::jsonb)) = 'object'
                             THEN COALESCE(metadata, '{}'::jsonb) ELSE '{}'::jsonb END)
          || jsonb_build_object('cashbackSweepAttempts',
               COALESCE(metadata->'cashbackSweepAttempts', '{}'::jsonb)
               || jsonb_build_object($2::text,
                    to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))
      WHERE id = ANY($1::uuid[])`,
    [ids.map(String), scan]).catch((err) => {
    logger.warn('[jobCashback] sweep attempt stamp failed', { scan, error: err.message });
  });
}
function attemptOrder(alias, scan) {
  return `(${alias}.metadata->'cashbackSweepAttempts'->>'${scan}') NULLS FIRST, ${alias}.id`;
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
  const fullCommissionMinor = intOrNull(meta.platform_fee_cents)
    ?? majorToMinor(payment.platform_fee, currencyCode)
    ?? intOrNull(job.platform_fee_cents)
    ?? 0;
  // Partial capture keeps only the captured share of the fee:
  // prorate commission by captured/authorized cash so the bonus
  // cap (commission/3) never mints against fee the platform did
  // not actually keep. The bonus portion settles in full via
  // top-up, so it is not part of the proration denominator.
  //
  // Real capture path (fix round 2 MED): a change-order decrease
  // rewrites payments.amount down to the capture target and
  // stamps the original authorization in
  // metadata.authorized_amount_cents, so captured == amount and
  // prorating against amount alone never fires; the full
  // original fee would mint bonus against fee the platform
  // refunded away. The denominator is therefore the larger of
  // the row amount and the stamped authorized amount.
  const authorizedMinor = Math.max(amountMinor, intOrNull(meta.authorized_amount_cents) || 0);
  const commissionMinor = authorizedMinor > 0 && capturedMinor < authorizedMinor
    ? Math.floor((fullCommissionMinor * capturedMinor) / authorizedMinor)
    : Math.min(capturedMinor + (intOrNull(job.bonus_paid_minor) || 0), fullCommissionMinor);
  const bonusPaidMinor = intOrNull(job.bonus_paid_minor) || 0;
  return {
    rail: 'stripe', currencyCode, capturedMinor, commissionMinor, bonusPaidMinor,
    // The captured charge is already the cash remainder after bonus
    // tender (and fee-funded promo/referral discounts), so it IS
    // the eligible base; subtracting bonus again would double-count.
    // Batch C classifier pin: card earns, bonus/promo never do.
    eligibleBaseMinor: require('./cashbackTenderBase').tendersEligibleMinor([
      { kind: 'card', amountMinor: capturedMinor },
      { kind: 'bonus', amountMinor: bonusPaidMinor },
      { kind: 'promo', amountMinor: intOrNull(meta.promo_discount_cents) || 0 },
      { kind: 'manual', amountMinor: intOrNull(meta.manual_paid_minor) || 0, verified: false },
    ]),
  };
}
function creditEarnInputs({ job, payment }) {
  const currencyCode = money.normalizeCurrency(String(payment.currency || '').toUpperCase()) || 'USD';
  const holdMinor = intOrNull(payment.amount_minor) || 0;
  const jobValueMinor = intOrNull(job.job_value_cents);
  const capturedMinor = Math.min(jobValueMinor || holdMinor, holdMinor);
  const bonusPaidMinor = intOrNull(job.bonus_paid_minor) || 0;
  const fullCommissionMinor = intOrNull(payment.platform_fee_minor) || 0;
  // Partial capture: gross settled is captured cash plus the
  // bonus top-up; when that is below the job value, only that
  // share of the stamped fee was kept, so prorate. A hold that
  // is short only because bonus paid the rest settles gross in
  // full and keeps the whole fee.
  const grossSettledMinor = capturedMinor + bonusPaidMinor;
  const commissionMinor = jobValueMinor && grossSettledMinor < jobValueMinor
    ? Math.floor((fullCommissionMinor * grossSettledMinor) / jobValueMinor)
    : Math.min(grossSettledMinor, fullCommissionMinor);
  return {
    rail: 'credit', currencyCode, capturedMinor, commissionMinor, bonusPaidMinor,
    // The hold captured only the cash remainder; the bonus portion
    // was topped up to the helper, so helper net is gross minus
    // fee and the eligible base is the cash remainder itself.
    // Par Credit earns in full; a stated below-par share would
    // earn only pro-rata through the shared classifier.
    eligibleBaseMinor: require('./cashbackTenderBase').tendersEligibleMinor([
      { kind: 'credit', amountMinor: capturedMinor, parBps: intOrNull(payment.credit_par_bps) },
      { kind: 'bonus', amountMinor: bonusPaidMinor },
    ]),
    helperNetMinor: Math.max(0, capturedMinor + bonusPaidMinor - commissionMinor),
  };
}
function isOfflineJob(job) {
  return job.payment_rail === 'offline' || job.payment_method === 'off_platform';
}

// Fix round 5 HIGH (handback sweep double restore): a platform-hold
// leg refunded by a verified pre-capture release (hand-back, no-show,
// cancel, rail switch) is NOT a refund of captured job money. The
// charge.refunded webhook still stamps refunded_amount in full, so
// without this exclusion the refund sweep / post-earn reconcile
// restored the bound bonus tender beside the re-hire discount and
// clawed the replacement earn. The marker is stamped at release
// time; the legacy inference covers rows released before the marker
// existed (full refund, never captured, refunded within an hour of
// the hand-back / no-show record). A genuine captured-then-refunded
// payment (captured_at set) and an unmarked admin refund of a live
// hold still reconcile normally.
function releaseRefundSql(alias) {
  // Fix round 7 HIGH: the verified arm needs a terminal row (or
  // a full refund already stamped by the webhook, the hand-back
  // phase-2 window). A verified marker residue on a live
  // authorized/captured replacement leg otherwise excluded that
  // leg from earn and genuine-refund reconcile forever. The
  // legacy rail-switch arm is time-bounded so an ancient
  // genuine refund cannot hide behind the marker indefinitely.
  return `(${alias}.charge_model = 'platform_hold' AND ${alias}.captured_at IS NULL
    AND ((COALESCE(${alias}.metadata->>'bonusLegRetiredVerified', '') = 'true'
        AND (${alias}.status IN ('canceled', 'cancelled', 'refunded', 'failed', 'expired')
          OR COALESCE(${alias}.refunded_amount, 0) >= ${alias}.amount))
      OR (${alias}.status = 'refunded'
        AND COALESCE(${alias}.refunded_amount, 0) >= ${alias}.amount
        AND ${alias}.refunded_at IS NOT NULL
        AND ((COALESCE(${alias}.metadata->>'canceledBy', '') = 'rail_switch'
            AND ${alias}.refunded_at BETWEEN ${alias}.created_at
                                          AND ${alias}.created_at + INTERVAL '180 days')
          OR EXISTS (SELECT 1 FROM job_handbacks h
                      WHERE h.job_id = ${alias}.job_id
                        AND ${alias}.created_at <= h.created_at
                        AND ${alias}.refunded_at BETWEEN h.created_at - INTERVAL '1 hour'
                                                      AND h.created_at + INTERVAL '1 hour')
          OR EXISTS (SELECT 1 FROM jobs nj
                      WHERE nj.id = ${alias}.job_id AND nj.status = 'no_show'
                        AND nj.no_show_at IS NOT NULL
                        AND ${alias}.created_at <= nj.no_show_at
                        AND ${alias}.refunded_at BETWEEN nj.no_show_at - INTERVAL '1 hour'
                                                      AND nj.no_show_at + INTERVAL '1 hour')))))`;
}

// Fix round 7 HIGH: a superseded leg's refund must not claw or
// restore beside ANY live replacement, not only a captured one.
// An authorized/pending Stripe replacement or a held Credit
// replacement already carries the bonus discount; restoring
// beside it double-pays, and earning from the old refunded leg
// mints against money that went back.
function newerLiveReplacementSql(alias) {
  return `(EXISTS (SELECT 1 FROM payments newer
                    WHERE newer.job_id = ${alias}.job_id AND newer.id > ${alias}.id
                      AND newer.status IN ('captured', 'succeeded', 'paid', 'completed',
                        'authorized', 'pending', 'processing', 'requires_payment_method',
                        'requires_confirmation', 'requires_action'))
        OR EXISTS (SELECT 1 FROM job_credit_payments cp
                    WHERE cp.job_id = ${alias}.job_id
                      AND cp.status IN ('held', 'captured')))`;
}

async function loadJobFacts(client, jobId) {
  const { rows } = await client.query('SELECT * FROM jobs WHERE id = $1', [jobId]);
  const job = rows[0];
  if (!job) return null;
  const credit = await client.query(
    `SELECT * FROM job_credit_payments WHERE job_id = $1 AND status = 'captured'
      ORDER BY captured_at DESC NULLS LAST, id DESC LIMIT 1`, [jobId]);
  const stripe = await client.query(
    `SELECT * FROM payments p WHERE p.job_id = $1
       AND p.status IN ('captured', 'refunded', 'disputed')
       AND NOT ${releaseRefundSql('p')}
       AND NOT (p.status = 'refunded' AND ${newerLiveReplacementSql('p')})
      ORDER BY p.id DESC LIMIT 1`, [jobId]);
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
  let relatedParty = false;
  if (facts.creditPayment) {
    inputs = creditEarnInputs({ job, payment: facts.creditPayment });
  } else if (facts.stripePayment) {
    inputs = stripeEarnInputs({ job, payment: facts.stripePayment });
  }
  if (inputs) {
    const [related, merchantBusinessId] = await Promise.all([
      isRelatedParty(pool, job.client_id, job.assigned_helper_id),
      helperBusinessId(pool, job.assigned_helper_id),
    ]);
    relatedParty = related;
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
  if (notify && outcome.totalMinor > 0 && !outcome.replay) {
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
      relatedParty, vertical: 'jobs',
    });
    if (notify && boost.boosted && boost.bonusMinor > 0 && !boost.replay) {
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

// Hold the job row lock while fn runs its own transactions
// (restore, top-up reversal) on other pool clients. Canonical
// order job, then the spend/restore reference lock inside the
// restore, then allocations: every bind takes the job lock
// before the reference lock, so this serializes against a
// bind instead of deadlocking with it.
async function withJobRowLock(jobId, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      'SELECT id FROM jobs WHERE id = $1 FOR UPDATE', [jobId]);
    if (!rows[0]) {
      await client.query('ROLLBACK');
      return { skipped: 'job_not_found' };
    }
    const out = await fn(client);
    await client.query('COMMIT');
    return out;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => null);
    throw err;
  } finally { client.release(); }
}

/**
 * Cumulative refund clawback for a job: adjustForRefund cancels or
 * claws the earned lots by the cumulative fraction, restoreSpentBonus
 * returns bonus tender spent on the job by the same cumulative
 * fraction, and the payer is notified once per fraction step.
 * Replays and lower fractions are no-ops by construction.
 */
async function clawbackForJob({
  jobId, cumulativeRefundedMinor, originalMinor, currencyCode,
  reason = 'refund', paymentId = null,
}) {
  const bps = fractionBps(cumulativeRefundedMinor, originalMinor);
  if (bps <= 0) return { skipped: 'zero_fraction' };
  const { rows } = await pool.query('SELECT client_id FROM jobs WHERE id = $1', [jobId]);
  if (!rows[0]) return { skipped: 'job_not_found' };
  const payerId = rows[0].client_id;
  const adjusted = await cashback.adjustForRefund({
    referenceType: 'job', referenceId: String(jobId),
    refundFractionBps: bps, reason,
  });
  // Fix round 9 HIGH (restore after bind): the refund restore
  // used to run with no job lock and no replacement recheck
  // after reconcileJobRefund's snapshot read. A re-hire or
  // replacement intent that bound the net tender between that
  // read and the restore committed a leg discounted by bonus
  // this restore then handed back: a double-spend, with the
  // settlement top-up still to come. The restore and the
  // top-up reversal now run under the job lock (binds wait),
  // and a live replacement that landed first withholds both:
  // the tender stays bound to the replacement leg.
  const locked = await withJobRowLock(jobId, async (client) => {
    if (paymentId != null) {
      const { rows: repl } = await client.query(
        `SELECT 1 FROM payments p WHERE p.id = $1
           AND ${newerLiveReplacementSql('p')} LIMIT 1`, [paymentId]);
      if (repl.length) return { skipped: 'live_replacement' };
    }
    const restored = await cashback.restoreSpentBonus({
      userId: payerId, currencyCode, fractionBps: bps,
      referenceType: 'job', referenceId: String(jobId),
      idempotencyKey: `restore:job:${jobId}:${bps}`,
    }).catch((err) => {
      logger.warn('[jobCashback] bonus tender restore failed', { jobId, error: err.message });
      return null;
    });
    // Reverse the settlement top-up by the same cumulative fraction
    // (slice D): the helper keeps only the un-refunded share of the
    // bonus portion. Stripe transfers reverse cumulatively; Credit
    // top-ups journal back from partner_payable. Best-effort here,
    // the sweep reconciles again from the payments row.
    await reverseJobBonusTopUp(jobId, bps, { paymentId }).catch((err) => {
      logger.warn('[jobCashback] bonus top-up reversal failed', { jobId, error: err.message });
    });
    return { restored };
  });
  if (locked.skipped) return locked;
  const { restored } = locked;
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

/** Cumulative reversal of the bonus settlement top-up for a job.
 * Serialized per job (MED concurrency): concurrent reversals at
 * different fractions must not both read the same already-reversed
 * stamp and reverse more than the bonus; the stamp itself is
 * monotonic so a stale writer cannot regress it. Slice C: the
 * lock runs on ONE pool client with bounded in-process
 * concurrency (bonusTopUpLock) and every query below runs on that
 * client, so concurrent reversals cannot exhaust the pool holding
 * lock clients while waiting for nested ones. */
async function reverseJobBonusTopUp(jobId, bps, { stripeClient = null, paymentId = null } = {}) {
  const { withBonusTopUpLock } = require('./bonusTopUpLock');
  return withBonusTopUpLock(`job-bonus-topup:${jobId}`,
    (client) => reverseJobBonusTopUpLocked(client, jobId, bps, stripeClient, paymentId));
}
async function reverseJobBonusTopUpLocked(client, jobId, bps, stripeClient = null, paymentId = null) {
  const tender = require('./bonusTenderService');
  const { rows: jobRows } = await client.query(
    'SELECT bonus_paid_minor, settlement_currency FROM jobs WHERE id = $1', [jobId]);
  const bonus = Math.max(0, Number(jobRows[0]?.bonus_paid_minor) || 0);
  if (bonus <= 0) return null;
  // Currency from the tender allocations themselves; a USD
  // fallback reversed a HTG top-up in the wrong currency.
  const { unrestoredAllocations } = require('./jobBonusNet');
  const groups = await unrestoredAllocations(client, jobId).catch(() => []);
  const currency = groups.find((g) => g.grossMinor > 0)?.currencyCode
    || String(jobRows[0].settlement_currency || 'USD').toUpperCase();
  // Fix round 9 MED: scope the reversal to the refunded
  // payment when known. Picking the latest top-up transfer
  // for the job reversed a replacement leg's top-up by the
  // old leg's refund fraction.
  const { rows: payRows } = await client.query(
    `SELECT id, metadata, currency FROM payments WHERE job_id = $1
       AND ($2::bigint IS NULL OR id = $2::bigint)
       AND metadata->>'bonusTopupTransferId' IS NOT NULL ORDER BY id DESC LIMIT 1`,
    [jobId, paymentId]);
  if (payRows[0]) {
    const meta = typeof payRows[0].metadata === 'string'
      ? JSON.parse(payRows[0].metadata || '{}') : (payRows[0].metadata || {});
    const target = Math.floor((bonus * Math.min(10000, Math.max(0, bps))) / 10000);
    if (target <= 0) return null;
    const stripe = stripeClient || new (require('stripe'))(process.env.STRIPE_SECRET_KEY);
    const already = Math.min(bonus, Math.max(0, Number(meta.bonusTopupReversedMinor) || 0));
    // Persist the reversal attempt before the Stripe call so a
    // retry past the 24h idempotency horizon reconciles the
    // reversal list instead of reversing twice (slice C).
    const attemptAt = meta.bonusTopupReversalAttemptAt || null;
    const attemptTarget = Math.max(0, Number(meta.bonusTopupReversalAttemptTargetMinor) || 0);
    if (!attemptAt || attemptTarget !== target) {
      await client.query(
        `UPDATE payments
            SET metadata = COALESCE(metadata, '{}'::jsonb)
              || jsonb_build_object('bonusTopupReversalAttemptAt', $2::text,
                                    'bonusTopupReversalAttemptTargetMinor', $3::bigint),
                updated_at = NOW()
          WHERE id = $1`,
        [payRows[0].id, attemptAt || new Date().toISOString(), target]);
    }
    const reversal = await tender.stripeTopUpReversalCumulative({
      stripe, transferId: meta.bonusTopupTransferId,
      bonusMinor: target, fractionBps: 10000,
      alreadyReversedMinor: already,
      idempotencyKey: `bonus-topup-reversal:job:${jobId}`,
      attemptStartedAt: attemptAt,
    });
    const cumulative = Math.max(already, Math.min(bonus, Number(reversal.cumulativeMinor) || 0));
    await client.query(
      `UPDATE payments SET metadata = COALESCE(metadata, '{}'::jsonb)
         || jsonb_build_object('bonusTopupReversedMinor',
              GREATEST(CASE WHEN COALESCE(metadata->>'bonusTopupReversedMinor', '') ~ '^[0-9]+$'
                            THEN (metadata->>'bonusTopupReversedMinor')::bigint ELSE 0 END,
                       $2::bigint))
       WHERE job_id = $1 AND metadata->>'bonusTopupTransferId' = $3`,
      [jobId, cumulative, meta.bonusTopupTransferId]);
    return { ...reversal, cumulativeMinor: cumulative };
  }
  const { rows: creditRows } = await client.query(
    `SELECT h.partner_id FROM job_credit_payments p
       JOIN oxsteed_credit_holds h ON h.id = p.credit_hold_id
      WHERE p.job_id = $1 ORDER BY p.id DESC LIMIT 1`, [jobId]);
  if (!creditRows[0]?.partner_id) return null;
  const { withClientTransaction } = require('./bonusTopUpLock');
  return withClientTransaction(client, (tx) => tender.reverseCreditTopUpCumulative(tx, {
    accountType: 'partner_payable', partnerId: creditRows[0].partner_id,
    bonusMinor: bonus, fractionBps: bps, currencyCode: currency,
    referenceType: 'job', referenceId: String(jobId),
  }));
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
    `SELECT * FROM payments p WHERE p.job_id = $1
       AND (COALESCE(p.refunded_amount, 0) > 0 OR p.dispute_status = 'lost')
       AND NOT (${releaseRefundSql('p')}
                AND COALESCE(p.dispute_status, '') <> 'lost')
       AND NOT ${newerLiveReplacementSql('p')}
      ORDER BY p.id DESC LIMIT 1`, [jobId]);
  const payment = rows[0];
  if (!payment) {
    // Credit-rail refund leg (D-2378): a captured Credit job payment
    // carries its cumulative refunded amount on job_credit_payments.
    // The refund executor is parked, but once it stamps
    // refunded_minor this reconcile claws back by the same
    // cumulative fraction as the Stripe rail, so bonus never
    // survives Credit money that went back to the payer.
    const { rows: creditRows } = await pool.query(
      `SELECT * FROM job_credit_payments
        WHERE job_id = $1 AND status = 'captured'
          AND COALESCE(refunded_minor, 0) > 0
        ORDER BY id DESC LIMIT 1`, [jobId]).catch(() => ({ rows: [] }));
    const creditPayment = creditRows[0];
    if (!creditPayment) return { skipped: 'no_refund' };
    const originalMinor = Number(creditPayment.amount_minor) || 0;
    if (originalMinor <= 0) return { skipped: 'no_original' };
    return clawbackForJob({
      jobId,
      cumulativeRefundedMinor: Math.min(Number(creditPayment.refunded_minor) || 0, originalMinor),
      originalMinor,
      currencyCode: money.normalizeCurrency(String(creditPayment.currency || '').toUpperCase()) || 'USD',
      reason: 'refund', paymentId: null,
    });
  }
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
    originalMinor, currencyCode, reason, paymentId: payment.id,
  });
}

// Slice C: retire every money leg behind a job before its bonus
// tender restores in full. Job cancel used to restore first and
// release after (fire-and-forget), and the cancelled sweep
// restored with no release check at all, so a still-capturable
// authorization at total-minus-bonus could settle alongside the
// restored bonus. This gate releases the Credit hold and any
// platform-held charge (paymentRails.onCancelled, idempotent),
// cancels and Stripe-verifies any remaining authorization, and
// refuses when money already captured (that is a refund-fraction
// restore, never a full one) or anything is unverifiable.
async function releaseJobMoneyLegs(jobId, { stripeClient = null, verifyPendingOnly = false } = {}) {
  // Fix round 6 HIGH: the pending-legs sweep runs on live jobs
  // (rail switch replacement leg already placed). Cancel mode
  // released the NEW Credit hold / platform hold beside the old
  // unverified leg. Verify-pending-only touches only payments
  // carrying the pending marker and never the replacement leg.
  if (!verifyPendingOnly) try {
    await require('./paymentRails').onCancelled(jobId);
  } catch (err) {
    logger.warn('[jobCashback] rail release failed; bonus restore withheld', {
      jobId, error: err.message,
    });
    return { retired: false, reason: 'rail_release_failed' };
  }
  let creditRows = [];
  if (!verifyPendingOnly) try {
    ({ rows: creditRows } = await pool.query(
      `SELECT status FROM job_credit_payments
        WHERE job_id = $1 AND status IN ('held', 'captured') LIMIT 1`,
      [jobId]));
  } catch (err) {
    logger.warn('[jobCashback] credit leg check failed; bonus restore withheld', {
      jobId, error: err.message,
    });
    return { retired: false, reason: 'credit_leg_unverifiable' };
  }
  if (creditRows.length) {
    return { retired: false, reason: `credit_${creditRows[0].status}` };
  }
  let payments;
  try {
    ({ rows: payments } = await pool.query(
      `SELECT p.id, p.status, p.stripe_payment_intent_id, p.stripe_account_id,
              p.destination_account_id, p.charge_model, p.refunded_amount, p.metadata,
              ${releaseRefundSql('p')} AS is_release_refund
         FROM payments p WHERE p.job_id = $1 ORDER BY p.id`,
      [jobId]));
  } catch (err) {
    logger.warn('[jobCashback] payment leg check failed; bonus restore withheld', {
      jobId, error: err.message,
    });
    return { retired: false, reason: 'payment_leg_unverifiable' };
  }
  const chargeModel = require('./stripeChargeModel');
  // Fix round 8: each leg retires under its payment row lock,
  // the same lock settle/capture takes before moving money.
  // The unlocked sweep refund could land between settle's
  // refund-state check and its transfer (helper paid from a
  // refunded hold), and its status update then matched zero
  // rows and was swallowed. State is re-read under the lock,
  // so a leg captured since the scan refuses here instead of
  // being refunded beside the settlement.
  const retireOne = async (client, scanned) => {
    const { rows: freshRows } = await client.query(
      `SELECT p.id, p.status, p.stripe_payment_intent_id, p.stripe_account_id,
              p.destination_account_id, p.charge_model, p.refunded_amount, p.metadata,
              ${releaseRefundSql('p')} AS is_release_refund
         FROM payments p WHERE p.id = $1 ORDER BY p.id FOR UPDATE OF p`,
      [scanned.id]);
    const payment = freshRows[0];
    if (!payment) return { retired: false, reason: 'payment_leg_unverifiable' };
    const meta = parseMeta(payment.metadata);
    const pending = markerTrue(meta.bonusLegRetirePending);
    const verified = markerTrue(meta.bonusLegRetiredVerified);
    if (verifyPendingOnly && !pending && meta.canceledBy !== 'rail_switch') return null;
    // A platform-hold leg refunded by a verified release is
    // retired, not a captured-then-refunded fraction restore.
    // Fix round 7 HIGH: when retirement is proven (verified
    // marker on a terminal/full-refunded row, or the legacy
    // release inference), stamp verified and CLEAR any pending
    // marker instead of short-circuiting past it: the stranded
    // pending marker blocked every later switch and re-hire
    // forever while the sweep re-scanned it each run.
    const provenRetired = payment.is_release_refund === true
      || (verified && ['canceled', 'cancelled', 'refunded', 'failed', 'expired']
        .includes(payment.status));
    if (provenRetired) {
      if (pending || !verified) {
        await client.query(
          `UPDATE payments
              SET metadata = (COALESCE(metadata, '{}'::jsonb)
                    || '{"bonusLegRetiredVerified":true}'::jsonb)
                    - 'bonusLegRetirePending',
                  updated_at = NOW()
            WHERE id = $1`,
          [payment.id],
        ).catch(() => null);
      }
      return null;
    }
    if (verifyPendingOnly && verified && !pending) return null;
    if (['captured', 'disputed', 'succeeded', 'paid', 'completed',
      'partially_refunded'].includes(payment.status)
      || Number(payment.refunded_amount || 0) > 0) {
      return { retired: false, reason: `payment_${payment.status}` };
    }
    if (payment.status === 'refunded'
      && !(payment.charge_model === 'platform_hold' && payment.stripe_payment_intent_id)) {
      return { retired: false, reason: 'payment_refunded' };
    }
    // Fix round 3 HIGH: rail switch stamps the payment canceled
    // locally BEFORE the Stripe release is verified. A canceled
    // row carrying that stamp (or the legacy canceledBy marker
    // with no verified stamp) is NOT proof the intent retired:
    // it must be Stripe-verified here before any bonus restore,
    // or a still-capturable authorization settles alongside the
    // restored tender. Webhook-canceled rows carry neither
    // marker and stay trusted (Stripe told us directly).
    const canceledUnverified = (payment.status === 'canceled'
        || (payment.status === 'refunded' && payment.charge_model === 'platform_hold'))
      && payment.stripe_payment_intent_id
      && !verified
      && (pending || meta.canceledBy === 'rail_switch'
        || payment.status === 'refunded');
    if (!canceledUnverified && !['authorized', 'pending', 'requires_payment_method',
      'requires_confirmation', 'requires_action', 'processing'].includes(payment.status)) {
      // Terminal-safe only: webhook/verified canceled and failed.
      // Anything unknown fails closed (fix round 3 MED).
      if (['canceled', 'failed'].includes(payment.status)) return null;
      return { retired: false, reason: `payment_status_${payment.status}` };
    }
    if (!payment.stripe_payment_intent_id) {
      return { retired: false, reason: 'payment_intent_missing' };
    }
    const stripe = stripeClient
      || (process.env.STRIPE_SECRET_KEY ? new (require('stripe'))(process.env.STRIPE_SECRET_KEY) : null);
    if (!stripe) return { retired: false, reason: 'stripe_unavailable' };
    const model = chargeModel.modelOf(payment);
    if (model !== 'platform_hold') {
      // Verify-first: retrieve proves canceled, or cancel+verify
      // retires a still-capturable intent; succeeded refuses.
      // (releaseIntent-first would throw on an already-canceled
      // intent and strand the restore forever.)
      const { retirePaymentIntent } = require('./foodAbandonedOrderSweeper');
      const opts = model === 'direct' && payment.stripe_account_id
        ? { stripeAccount: payment.stripe_account_id } : undefined;
      const verified = await retirePaymentIntent(stripe, payment.stripe_payment_intent_id, opts);
      if (!verified.retired) return { retired: false, reason: verified.reason };
      await client.query(
        `UPDATE payments
            SET status = 'canceled', payment_hold_status = 'released',
                metadata = (COALESCE(metadata, '{}'::jsonb)
                  || '{"bonusLegRetiredVerified":true}'::jsonb)
                  - 'bonusLegRetirePending',
                updated_at = NOW()
          WHERE id = $1 AND status = $2`,
        [payment.id, payment.status],
      ).catch(() => null);
      return null;
    }
    let released = false;
    try {
      released = await chargeModel.releaseIntent(stripe, {
        intentId: payment.stripe_payment_intent_id,
        model,
        stripeAccount: payment.stripe_account_id,
        // One canonical release key on every path (fix round
        // 7); a leg already refunded under a legacy per-path
        // key replays as Stripe-verified proof, never a second
        // refund.
        idempotencyKey: canonicalReleaseKey(payment.id),
      });
    } catch (err) {
      logger.warn('[jobCashback] intent release failed; bonus restore withheld', {
        jobId, paymentId: payment.id, error: err.message,
      });
      return { retired: false, reason: 'intent_release_failed' };
    }
    if (!released) return { retired: false, reason: 'intent_release_unavailable' };
    await client.query(
      `UPDATE payments
          SET status = $2, payment_hold_status = 'released', updated_at = NOW(),
              metadata = (COALESCE(metadata, '{}'::jsonb)
                || '{"bonusLegRetiredVerified":true}'::jsonb)
                - 'bonusLegRetirePending'
        WHERE id = $1 AND status = $3`,
      [payment.id, model === 'platform_hold' ? 'refunded' : 'canceled', payment.status],
    ).catch(() => null);
    return null;
  };
  const { withTransaction } = require('../utils/transaction');
  for (const scanned of payments) {
    const failure = await withTransaction(
      pool, (client) => retireOne(client, scanned), 'job_money_leg_retire');
    if (failure) return failure;
  }
  return { retired: true };
}

// Cancelled/no-show jobs restore tender in full (cancel before
// capture); backstop for a missed finalize hook. Fix round 7:
// stamp-independent (a switch to offline clears the stamp
// before the restore lands) and currency derived from the
// allocations, never a USD fallback.
async function sweepCancelledRestores({ limit = 100, stripeClient = null, jobId = null } = {}) {
  const { rows: cancelled } = await pool.query(
    `SELECT j.id, j.status
       FROM jobs j
      WHERE j.status IN ('cancelled', 'no_show')
        AND ($2::uuid IS NULL OR j.id = $2::uuid)
        AND EXISTS (SELECT 1 FROM credit_bonus_spend_allocations a
                     WHERE a.reference_type = 'job' AND a.reference_id = j.id::text
                       AND a.restored_minor < a.amount_minor)
      ORDER BY ${attemptOrder('j', 'cancelled')} LIMIT $1`, [limit, jobId]);
  await stampSweepAttempts(cancelled.map((r) => r.id), 'cancelled');
  let restored = 0; let failed = 0;
  for (const row of cancelled) {
    const legs = await releaseJobMoneyLegs(row.id, { stripeClient });
    if (!legs.retired) {
      failed += 1;
      logger.warn('[jobCashback] cancelled job money leg not retired; tender restore withheld', {
        jobId: row.id, reason: legs.reason,
      });
      continue;
    }
    const ok = await restoreUnrestoredJobBonus(row.id, {
      reason: row.status === 'no_show' ? 'job_no_show' : 'job_cancelled_sweep',
      lockJob: true, expectStatusIn: ['cancelled', 'no_show'],
    }).catch((err) => {
      logger.warn('[jobCashback] cancelled restore sweep failed', { jobId: row.id, error: err.message });
      return false;
    });
    if (ok) restored += 1; else failed += 1;
  }
  return { scanned: cancelled.length, restored, failed };
}

// Rail-switch-to-offline restores withheld because the Stripe
// release could not be verified at switch time (slice C).
// Fix round 7 HIGH: scan the pending stamp regardless of the
// job's current rail (a second switch used to strand it behind
// a replacement leg), verify pending legs ONLY (the full
// release released the replacement Credit/platform leg), and
// recheck rail + marker under the job lock before restoring.
// Restore happens only while the job is still offline; on any
// other rail the tender stays bound to the replacement leg and
// the marker clears once the old leg is verified retired.
async function sweepRailPendingRestores({ limit = 100, stripeClient = null, jobId = null } = {}) {
  const { rows: railPending } = await pool.query(
    `SELECT j.id
       FROM jobs j
      WHERE j.metadata->'bonusRestorePendingRailSwitch' IS NOT NULL
        AND ($2::uuid IS NULL OR j.id = $2::uuid)
      ORDER BY ${attemptOrder('j', 'railPending')} LIMIT $1`,
    [limit, jobId]).catch(() => ({ rows: [] }));
  await stampSweepAttempts(railPending.map((r) => r.id), 'railPending');
  let restored = 0; let failed = 0;
  for (const row of railPending) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: jobRows } = await client.query(
        'SELECT * FROM jobs WHERE id = $1 FOR UPDATE', [row.id]);
      const job = jobRows[0];
      if (!job || !parseMeta(job.metadata).bonusRestorePendingRailSwitch) {
        await client.query('ROLLBACK');
        continue;
      }
      const legs = await releaseJobMoneyLegs(row.id, {
        stripeClient, verifyPendingOnly: true,
      });
      if (!legs.retired) {
        failed += 1;
        await client.query('ROLLBACK');
        continue;
      }
      if (job.payment_rail === 'offline'
        || job.payment_method === 'off_platform') {
        const ok = await restoreUnrestoredJobBonus(row.id, {
          reason: 'rail_switch_offline',
        }).catch((err) => {
          logger.warn('[jobCashback] rail-switch restore sweep failed', { jobId: row.id, error: err.message });
          return false;
        });
        if (!ok) {
          failed += 1;
          await client.query('ROLLBACK');
          continue;
        }
        restored += 1;
      }
      await client.query(
        `UPDATE jobs SET metadata = metadata - 'bonusRestorePendingRailSwitch',
                updated_at = NOW() WHERE id = $1`, [row.id]);
      await client.query('COMMIT');
    } catch (err) {
      failed += 1;
      await client.query('ROLLBACK').catch(() => null);
      logger.warn('[jobCashback] rail-pending sweep failed', { jobId: row.id, error: err.message });
    } finally {
      client.release();
    }
  }
  return { scanned: railPending.length, restored, failed };
}

/**
 * Reconciliation sweep, run from the cashback worker: earn for
 * recent completed jobs whose capture landed but whose earn hook
 * never ran (process death), then reconcile refund clawbacks for
 * recent refunded/disputed job payments. Bounded batches; every
 * step is idempotent.
 */
async function sweepJobCashback({ limit = 100, stripeClient = null } = {}) {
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
                        AND p.status IN ('captured', 'refunded', 'disputed')
                        AND NOT ${releaseRefundSql('p')}))
      ORDER BY ${attemptOrder('j', 'earn')}, j.completed_at LIMIT $2`, [EARN_WINDOW_DAYS, limit]);
  await stampSweepAttempts(due.map((r) => r.id), 'earn');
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
  const cancelledSweep = await sweepCancelledRestores({ limit, stripeClient });
  const railPendingSweep = await sweepRailPendingRestores({ limit, stripeClient });
  let restoredCancelled = cancelledSweep.restored + railPendingSweep.restored;
  failed += cancelledSweep.failed + railPendingSweep.failed;
  // Fix round 3 MED: a rail switch with no bonus to restore still
  // leaves a pending-release marker on the payment (stamped in the
  // switch transaction); sweep it until Stripe-verified retired so
  // a capturable old authorization never sits beside the new rail.
  const { rows: pendingLegs } = await pool.query(
    `SELECT j.id FROM jobs j
       JOIN payments p ON p.job_id = j.id
      WHERE p.metadata->>'bonusLegRetirePending' = 'true'
      GROUP BY j.id, j.metadata
      ORDER BY ${attemptOrder('j', 'pendingLegs')} LIMIT $1`, [limit]).catch(() => ({ rows: [] }));
  await stampSweepAttempts(pendingLegs.map((r) => r.id), 'pendingLegs');
  for (const row of pendingLegs) {
    const legs = await releaseJobMoneyLegs(row.id, { stripeClient, verifyPendingOnly: true });
    if (!legs.retired) failed += 1;
  }
  // HIGH8: unrestored tender allocations and unreversed top-ups
  // scan too, not only live earn lots.
  const { rows: refunded } = await pool.query(
    `SELECT p.job_id AS id FROM payments p
      JOIN jobs j ON j.id = p.job_id
      WHERE p.job_id IS NOT NULL
        AND (COALESCE(p.refunded_amount, 0) > 0 OR p.dispute_status = 'lost')
        AND NOT (${releaseRefundSql('p')}
                 AND COALESCE(p.dispute_status, '') <> 'lost')
        AND p.updated_at >= NOW() - make_interval(days => $1)
        AND (EXISTS (SELECT 1 FROM credit_bonus_lots l
                     WHERE l.reference_type = 'job' AND l.reference_id = p.job_id::text
                       AND l.status IN ('pending', 'vested') AND l.remaining_minor > 0)
          OR EXISTS (SELECT 1 FROM credit_bonus_spend_allocations a
                      WHERE a.reference_type = 'job' AND a.reference_id = p.job_id::text
                        AND a.restored_minor < a.amount_minor)
          OR COALESCE(j.bonus_paid_minor, 0) > 0)
      GROUP BY p.job_id, j.id, j.metadata
      ORDER BY ${attemptOrder('j', 'refund')} LIMIT $2`, [EARN_WINDOW_DAYS, limit]);
  // Credit-rail refunded jobs scan too (D-2378): reconcile reads
  // job_credit_payments.refunded_minor when no Stripe payment row
  // carries the refund.
  const { rows: creditRefunded } = await pool.query(
    `SELECT cp.job_id AS id FROM job_credit_payments cp
      WHERE cp.status = 'captured' AND COALESCE(cp.refunded_minor, 0) > 0
        AND cp.updated_at >= NOW() - make_interval(days => $1)
      GROUP BY cp.job_id LIMIT $2`, [EARN_WINDOW_DAYS, limit]).catch(() => ({ rows: [] }));
  const refundScanIds = [...new Map(
    [...refunded, ...creditRefunded].map((r) => [String(r.id), r])).values()];
  await stampSweepAttempts(refundScanIds.map((r) => r.id), 'refund');
  let clawed = 0;
  for (const { id } of refundScanIds) {
    try {
      const result = await reconcileJobRefund(id);
      if (result.adjusted && (result.adjusted.clawedMinor > 0 || result.adjusted.offsetMinor > 0)) clawed += 1;
    } catch (err) {
      failed += 1;
      logger.warn('[jobCashback] sweep clawback failed', { jobId: id, error: err.message });
    }
  }
  // Payout-boost durable retry: completed Credit-captured jobs
  // whose boost hook died before recording an outcome (no boost
  // earn event) re-run; earn replays, boost issues or records
  // its terminal zero (related party / disabled / cap).
  let boostRetried = 0;
  const { rows: boostDue } = await pool.query(
    `SELECT j.id FROM jobs j
      WHERE j.status IN ('completed', 'closed')
        AND j.completed_at >= NOW() - make_interval(days => $1)
        AND EXISTS (SELECT 1 FROM credit_bonus_earn_events e
                     WHERE e.idempotency_key = 'cashback:job:' || j.id::text)
        AND NOT EXISTS (SELECT 1 FROM credit_bonus_earn_events b
                         WHERE b.idempotency_key = 'payout-boost:job:' || j.id::text)
        AND EXISTS (SELECT 1 FROM job_credit_payments cp
                     WHERE cp.job_id = j.id AND cp.status = 'captured')
      ORDER BY ${attemptOrder('j', 'boost')}, j.completed_at LIMIT $2`, [EARN_WINDOW_DAYS, limit]).catch(() => ({ rows: [] }));
  await stampSweepAttempts(boostDue.map((r) => r.id), 'boost');
  for (const { id } of boostDue) {
    try {
      const result = await earnForJob(id);
      if (result.boost) boostRetried += 1;
    } catch (err) {
      failed += 1;
      logger.warn('[jobCashback] boost retry failed', { jobId: id, error: err.message });
    }
  }
  return { scanned: due.length, earned, zero, refundScanned: refundScanIds.length, clawed, failed, restoredCancelled, boostRetried };
}

/**
 * Hire-time preview per rail from the real fee math. Offline earns
 * nothing and is omitted; a related party previews nothing. The
 * client hides any rail whose preview is absent or zero.
 */
async function previewForHire({
  userId, helperId, amountMinor, currencyCode, policy, bonusPaidMinor = null, body = null,
}) {
  const railPolicy = require('./paymentRailPolicy');
  const amount = intOrNull(amountMinor) || 0;
  if (!userId || amount <= 0) return null;
  if (await isRelatedParty(pool, userId, helperId)) return null;
  // Bonus tender never earns: exclude the portion the payer will
  // actually apply (default-on quote) or the preview overstates
  // completion earnings (MED preview). Quote failure hides the
  // preview rather than overstating it.
  let bonusMinor = intOrNull(bonusPaidMinor);
  if (bonusMinor == null) {
    try {
      const quote = await require('./bonusTenderService').quoteBonusTender({
        userId, currencyCode, totalMinor: amount, vertical: 'jobs', body: body || {},
      });
      bonusMinor = Math.max(0, Number(quote.bonusMinor) || 0);
    } catch {
      return null;
    }
  }
  const eligibleBaseMinor = Math.max(0, amount - bonusMinor);
  if (eligibleBaseMinor <= 0) return null;
  const merchantBusinessId = await helperBusinessId(pool, helperId);
  const out = { currency_code: currencyCode, rails: {} };
  for (const rail of ['stripe', 'credit']) {
    const fees = railPolicy.computeFees({ amountMinor: amount, currency: currencyCode, policy, rail });
    const preview = await cashback.preview({
      userId, currencyCode, eligibleBaseMinor,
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
  sweepJobCashback, sweepCancelledRestores, sweepRailPendingRestores,
  previewForHire, receiptForJob, reverseJobBonusTopUp, releaseJobMoneyLegs,
};
