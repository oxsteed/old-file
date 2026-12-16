'use strict';
// Fix round 7 slice B: one locked net-bonus bind for every job
// money leg, plus the pending-leg gate and marker normalization.
// Quality and long-term stability over speed. Money fails closed.
//
// jobs.bonus_paid_minor is a stamp, not the truth: a refund
// reconcile, a rail-switch restore, or a replay excess cap may
// have returned part or all of the tender while the stamp still
// says the gross. Binding a cash leg (Stripe intent, Credit
// hold, change-order target, reauthorization target, capture
// top-up) against the gross stamp discounts the charge by bonus
// the customer already holds again and settlement then tops the
// same bonus up a second time. The truth is the unrestored
// allocation sum in the leg's currency. Every bind therefore
// reads allocations, caps at the leg's ceiling, and rewrites the
// stamp to the bound amount so capture/earn see the same number.
//
// Callers that rewrite the stamp must hold the job row lock
// (SELECT ... FOR UPDATE) so a concurrent switch/intent/capture
// cannot bind the same tender twice. Capture top-up paths that
// cannot take the job lock pass rewriteStamp:false and still
// bind net, never gross.
//
// Fix round 8 HIGH (bind unlocked restore race): the job row
// lock alone never serialized the bind against a restore. Only
// the hire-failed restore takes the job row; every other restore
// (refund reconcile, rail-switch offline, cancel/no-show sweep,
// re-hire ineligible) serializes on the spend/restore reference
// advisory lock plus allocation row locks, neither of which the
// bind took. A restore could therefore commit between the net
// read and the leg commit: the customer held the bonus again
// while the new leg still discounted by it and settlement topped
// it up a second time. The bind now takes the same reference
// lock, in the same order (job row, then reference, then
// allocation/lot rows), before reading net, and holds it to the
// caller's commit. Callers must pass a transaction client, never
// the pool: an advisory transaction lock on a pooled autocommit
// query releases before the read it was meant to protect.

const { AppError } = require('../middleware/errorHandler');
const logger = require('../utils/logger');

// Metadata markers arrive as JSON booleans from our own stamps
// and as the string 'true' from Stripe metadata round-trips and
// older writers. SQL `->>'x' = 'true'` matches both; JS must too.
function markerTrue(value) {
  return value === true || value === 'true';
}

function parseMeta(value) {
  if (!value) return {};
  if (typeof value === 'string') {
    try { return JSON.parse(value); } catch { return {}; }
  }
  return typeof value === 'object' ? value : {};
}

// One canonical Stripe idempotency key for releasing a job
// payment hold (platform-hold refund or authorization cancel),
// whichever path releases it: hand-back, no-show, rail switch,
// cancel, sweep. Four divergent keys meant a phase-2 refund
// under one key and a sweep replay under another could refund
// twice past the idempotency horizon. Legacy keys already used
// against Stripe replay safely because an already-refunded
// charge is verified proof (stripeChargeModel.releaseIntent).
function canonicalReleaseKey(paymentId) {
  return `payment-hold-release:${paymentId}`;
}

const RETIRE_MARKERS = [
  'bonusLegRetirePending', 'bonusLegRetiredVerified',
  'bonusLegReleaseReason', 'canceledBy', 'handbackRefundInitiated',
  'handbackReleaseStanding', 'noShowReleaseStanding',
];

// Strip retire markers from a metadata object being carried onto
// a replacement leg (reauthorization finalize/reprice, change
// order). A verified/pending marker spread onto the new intent
// made the live leg look retired: earn and refund reconcile
// excluded it, and the pending sweep chased a leg that was
// never pending.
function stripRetireMarkers(meta) {
  const out = { ...parseMeta(meta) };
  for (const key of RETIRE_MARKERS) delete out[key];
  return out;
}

async function allocationsTableExists(client) {
  const { rows } = await client.query(
    `SELECT to_regclass('credit_bonus_spend_allocations') AS t`);
  return Boolean(rows[0]?.t);
}

/**
 * Unrestored tender for a job, grouped by currency. Returns
 * [{ userId, currencyCode, netMinor, grossMinor }].
 */
async function unrestoredAllocations(client, jobId) {
  if (!(await allocationsTableExists(client))) return [];
  const { rows } = await client.query(
    `SELECT user_id, currency_code,
            COALESCE(SUM(amount_minor - restored_minor), 0)::bigint AS net,
            COALESCE(SUM(amount_minor), 0)::bigint AS gross
       FROM credit_bonus_spend_allocations
      WHERE reference_type = 'job' AND reference_id = $1
      GROUP BY user_id, currency_code`,
    [String(jobId)]);
  return rows.map((r) => ({
    userId: r.user_id,
    currencyCode: String(r.currency_code || '').toUpperCase(),
    netMinor: Math.max(0, Number(r.net) || 0),
    grossMinor: Math.max(0, Number(r.gross) || 0),
  }));
}

/**
 * Bind the net live tender for one money leg. Caller holds the
 * job lock when rewriteStamp is true (the default).
 *
 * Returns { boundMinor, netMinor, stampMinor, currencyMismatch }.
 * boundMinor is min(net, capMinor) in the leg currency; a tender
 * spent in another currency binds zero and the stamp is left
 * alone (it is denominated in the allocation currency and a
 * later leg in that currency can still bind it). With no
 * allocation rows at all the stamp is unverifiable legacy tender:
 * bind zero and rewrite the stamp to zero rather than discount
 * a charge by bonus nobody can prove is still spent.
 */
async function bindNetJobBonus(client, {
  job, currencyCode, capMinor = null, rewriteStamp = true,
}) {
  const stampMinor = Math.max(0, Number(job?.bonus_paid_minor) || 0);
  const currency = String(currencyCode || '').trim().toUpperCase();
  if (!(await allocationsTableExists(client))) {
    // Schema-minimal fixture without the wiring tables: the
    // stamp is all there is; bind it capped, rewrite nothing.
    const cap = capMinor == null ? stampMinor : Math.max(0, Math.floor(Number(capMinor) || 0));
    return {
      boundMinor: Math.min(stampMinor, cap), netMinor: stampMinor,
      stampMinor, currencyMismatch: false, otherNetMinor: 0,
    };
  }
  // Serialize against spend/restore of this job's tender in the
  // leg currency before reading net (fix round 8). A restore in
  // another currency cannot change the amount bound here (it
  // only shrinks otherNet, and a mismatch binds zero either
  // way), so the leg-currency lock is the one that matters.
  if (job.client_id && /^[A-Z]{3}$/.test(currency)) {
    await require('./creditCashbackService').lockSpendRestoreRef(
      client, job.client_id, currency, 'job', String(job.id));
  }
  const groups = await unrestoredAllocations(client, job.id);
  const mine = groups.filter((g) => String(g.userId) === String(job.client_id));
  const inCurrency = mine.filter((g) => g.currencyCode === currency);
  const otherNet = mine
    .filter((g) => g.currencyCode !== currency)
    .reduce((sum, g) => sum + g.netMinor, 0);
  const netMinor = inCurrency.reduce((sum, g) => sum + g.netMinor, 0);
  const currencyMismatch = netMinor <= 0 && otherNet > 0;
  const cap = capMinor == null ? netMinor : Math.max(0, Math.floor(Number(capMinor) || 0));
  const boundMinor = currencyMismatch ? 0 : Math.min(netMinor, cap);
  // Tender above the leg ceiling cannot settle on this leg;
  // restore the excess instead of stranding it spent behind a
  // capped stamp (the spend-replay excess cap does the same).
  // Cumulative-target restore keyed by target, so a replayed
  // bind never restores twice. Fix round 8: runs on the
  // caller's client, inside the bind transaction. It used to
  // run in its own transaction, which was only safe while the
  // bind held no lock; under the reference lock that second
  // transaction would wait on the bind while the bind waited
  // on it. Atomic with the leg now: a rolled-back leg rolls
  // the excess restore back too and the next bind redoes it
  // against the same net, instead of the customer holding the
  // excess beside a leg that never landed.
  if (rewriteStamp && !currencyMismatch && netMinor > boundMinor) {
    const grossMinor = inCurrency.reduce((sum, g) => sum + g.grossMinor, 0);
    const targetRestored = (grossMinor - netMinor) + (netMinor - boundMinor);
    await require('./creditCashbackService').restoreSpentBonusInTransaction(client, {
      userId: job.client_id, currencyCode: currency,
      targetRestoredMinor: targetRestored,
      referenceType: 'job', referenceId: String(job.id),
      reason: 'bind_excess_cap',
      idempotencyKey: `bind-excess:job:${job.id}:${targetRestored}`,
    });
  }
  if (rewriteStamp && !currencyMismatch && boundMinor !== stampMinor) {
    await client.query(
      `UPDATE jobs SET bonus_paid_minor = $2::bigint,
              bonus_spend_reference = CASE WHEN $2::bigint > 0
                THEN COALESCE(bonus_spend_reference, $3) ELSE NULL END,
              updated_at = NOW()
        WHERE id = $1`,
      [job.id, boundMinor, `job/${job.id}`]);
    job.bonus_paid_minor = boundMinor;
  }
  return { boundMinor, netMinor, stampMinor, currencyMismatch, otherNetMinor: otherNet };
}

/**
 * Refuse while a prior money leg is retire-pending (stamped
 * canceled locally, not yet Stripe-verified) or a rail-switch
 * bonus restore is still pending. A second rail switch, a new
 * intent, a re-hire bind, or a reauthorization in that window
 * either restores the bonus beside a still-capturable leg or
 * strands it behind a replacement leg the sweep then releases.
 * Retryable 409: the pending-legs sweep verifies and clears.
 * Caller holds the job lock; jobRow may be the locked row.
 */
async function assertNoPendingBonusLeg(client, jobId, jobRow = null) {
  const jobMeta = parseMeta(jobRow?.metadata);
  if (jobMeta.bonusRestorePendingRailSwitch) {
    throw new AppError(
      'A prior payment leg for this job is still being retired; try again shortly',
      409, 'bonus_leg_retire_pending');
  }
  const { rows: tbl } = await client.query(`SELECT to_regclass('payments') AS t`);
  if (!tbl[0]?.t) return;
  const { rows } = await client.query(
    `SELECT 1 FROM payments
      WHERE job_id = $1
        AND COALESCE(metadata->>'bonusLegRetirePending', '') = 'true'
        AND COALESCE(metadata->>'bonusLegRetiredVerified', '') <> 'true'
      LIMIT 1`, [jobId]);
  if (rows.length) {
    throw new AppError(
      'A prior payment leg for this job is still being retired; try again shortly',
      409, 'bonus_leg_retire_pending');
  }
}

/**
 * Restore every unrestored tender group on a job, deriving user
 * and currency from the allocations themselves (never a USD
 * fallback: a HTG tender restored as USD mints the wrong
 * currency). Stamp-independent: a switch to offline clears the
 * stamp before the restore lands, so stamp>0 gates stranded
 * exactly the restores that mattered. Returns true when every
 * group restored (or there was nothing to restore).
 */
async function restoreUnrestoredJobBonus(jobId, {
  reason, client = null, lockJob = false,
  expectStatusIn = null, expectOffline = false,
} = {}) {
  // Fix round 9 HIGH (restore after bind): the group read and
  // the restore used to run with no job lock at all, so a bind
  // that committed between the caller's leg-retired check and
  // the restore left the customer holding the bonus beside a
  // leg still discounted by it. Callers that do not already
  // hold the job lock pass lockJob: the job row is locked
  // first (canonical order job, then the spend/restore
  // reference lock inside each restore, then allocations),
  // the expected terminal/offline state is re-read under that
  // lock, and the lock is held while the restores land on
  // their own transactions, so no bind can slip in between.
  // Callers already holding the job lock (re-hire ineligible
  // inside the hire transaction, the rail-pending sweep) must
  // not pass lockJob: a second transaction would wait on the
  // caller's lock while the caller waits on the restore.
  let lockClient = null;
  if (lockJob && !client) {
    lockClient = await require('../db').connect();
    try {
      await lockClient.query('BEGIN');
      const { rows } = await lockClient.query(
        'SELECT status::text AS status, payment_rail FROM jobs WHERE id = $1 FOR UPDATE',
        [jobId]);
      const job = rows[0];
      if (!job
        || (expectStatusIn && !expectStatusIn.includes(job.status))
        || (expectOffline && job.payment_rail !== 'offline')) {
        await lockClient.query('ROLLBACK');
        lockClient.release();
        lockClient = null;
        return false;
      }
    } catch (err) {
      await lockClient.query('ROLLBACK').catch(() => null);
      lockClient.release();
      throw err;
    }
  }
  try {
    const pool = client || require('../db');
    const groups = (await unrestoredAllocations(pool, jobId))
      .filter((g) => g.netMinor > 0);
    if (!groups.length) return true;
    const tender = require('./bonusTenderService');
    let all = true;
    for (const group of groups) {
      const restored = await tender.restoreBonusTenderFull({
        userId: group.userId, currencyCode: group.currencyCode,
        referenceType: 'job', referenceId: String(jobId), reason,
      }).catch((err) => {
        logger.warn('[jobBonusNet] unrestored tender restore failed', {
          jobId, currencyCode: group.currencyCode, error: err.message,
        });
        return null;
      });
      if (!restored || restored.skipped) all = false;
    }
    return all;
  } finally {
    if (lockClient) {
      await lockClient.query('COMMIT').catch(() => null);
      lockClient.release();
    }
  }
}

module.exports = {
  markerTrue,
  parseMeta,
  canonicalReleaseKey,
  stripRetireMarkers,
  unrestoredAllocations,
  bindNetJobBonus,
  assertNoPendingBonusLeg,
  restoreUnrestoredJobBonus,
};
