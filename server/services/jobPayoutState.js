'use strict';
// G4R-B1 (D-2011): one canonical derivation of a completed job's payout
// state from the records that actually move money. jobs.payout_status was
// never written at runtime (default 'not_ready', migration 352 backfill
// only), so surfaces that read it directly counted already-settled
// Stripe/Credit earnings as available and a manually honoured payout
// request would double-pay. Every earnings/payout surface must derive
// through here so they cannot disagree:
//
//   paid    - payout_status says paid, OR a rail settlement record proves
//             the helper was settled: a captured job_credit_payments row,
//             a captured/released fiat payment that reached the helper
//             (direct/destination capture, or a platform hold whose
//             transfer released), or an offline payment both parties
//             confirmed.
//   pending - a payout request is in flight (pending/processing), OR
//             money is still held/in transit on a rail (Credit hold,
//             authorized fiat, captured platform hold not yet released).
//   earned  - completed and neither settled nor in flight: the only
//             state a manual payout request may draw against.
//   failed/reversed/cancelled pass through and are never available.
//
// Recording only: nothing here moves money. markJobPayoutPaid is called
// from the existing settlement points so the stored column also becomes
// true going forward; the derivation covers historical rows and paths
// (webhooks, direct capture) that settle without a writer.

const SETTLED_FIAT = (p) => `(
  ${p}.status::text = 'released'
  OR (${p}.status::text = 'captured' AND (
    ${p}.payment_hold_status = 'released'
    OR ${p}.released_at IS NOT NULL
    OR ${p}.escrow_status::text = 'released'
    OR COALESCE(${p}.charge_model, 'direct') IN ('direct', 'destination')
  ))
)`;

// SQL boolean: a rail settlement record proves this job's helper was paid.
// `j` is the jobs alias in the caller's query.
function settledSql(j = 'j') {
  return `(
    EXISTS (SELECT 1 FROM job_credit_payments jcp
             WHERE jcp.job_id = ${j}.id AND jcp.helper_id = ${j}.assigned_helper_id
               AND jcp.status = 'captured')
    OR EXISTS (SELECT 1 FROM payments p
                WHERE p.job_id = ${j}.id AND p.payee_id = ${j}.assigned_helper_id
                  AND ${SETTLED_FIAT('p')})
    OR EXISTS (SELECT 1 FROM offline_payment_confirmations opc
                WHERE opc.job_id = ${j}.id
                  AND opc.customer_confirmed_at IS NOT NULL
                  AND opc.helper_confirmed_at IS NOT NULL)
  )`;
}

// SQL boolean: money for this job is held or in transit on a rail, so it
// is neither settled nor available for a manual payout request.
function inFlightSql(j = 'j') {
  return `(
    EXISTS (SELECT 1 FROM job_credit_payments jcp
             WHERE jcp.job_id = ${j}.id AND jcp.helper_id = ${j}.assigned_helper_id
               AND jcp.status = 'held')
    OR EXISTS (SELECT 1 FROM payments p
                WHERE p.job_id = ${j}.id AND p.payee_id = ${j}.assigned_helper_id
                  AND p.status::text IN ('pending', 'authorized', 'captured')
                  AND NOT ${SETTLED_FIAT('p')})
  )`;
}

// SQL expression yielding the derived payout state for a jobs row `j`.
function derivedPayoutStatusSql(j = 'j') {
  return `(CASE
    WHEN ${j}.payout_status = 'paid' OR ${settledSql(j)} THEN 'paid'
    WHEN ${j}.payout_status IN ('failed', 'reversed', 'cancelled') THEN ${j}.payout_status
    WHEN ${j}.payout_status = 'processing' THEN 'processing'
    WHEN ${j}.payout_status = 'pending' OR ${inFlightSql(j)} THEN 'pending'
    WHEN ${j}.status::text = 'completed' THEN 'earned'
    ELSE COALESCE(${j}.payout_status, 'not_ready')
  END)`;
}

// SQL expression yielding the rail that carries (or carried) this job's
// money, from settlement records first, then the recorded rail.
function derivedRailSql(j = 'j') {
  return `(CASE
    WHEN EXISTS (SELECT 1 FROM job_credit_payments jcp
                  WHERE jcp.job_id = ${j}.id AND jcp.status IN ('held', 'captured')) THEN 'credit'
    WHEN EXISTS (SELECT 1 FROM payments p
                  WHERE p.job_id = ${j}.id
                    AND p.status::text NOT IN ('failed', 'canceled', 'cancelled', 'expired')) THEN 'stripe'
    WHEN EXISTS (SELECT 1 FROM offline_payment_confirmations opc
                  WHERE opc.job_id = ${j}.id) THEN 'offline'
    ELSE ${j}.payment_rail::text
  END)`;
}

// Pure-JS mirror of the derivation for rows already loaded (per-job
// breakdown). payments: fiat rows for the helper; creditPayments:
// job_credit_payments rows; offlineConfirmed: both parties confirmed.
function isSettledFiatPayment(p) {
  if (!p) return false;
  if (p.status === 'released') return true;
  if (p.status !== 'captured') return false;
  return p.payment_hold_status === 'released' || p.paymentHoldStatus === 'released'
    || Boolean(p.released_at || p.releasedAt)
    || p.escrow_status === 'released' || p.escrowStatus === 'released'
    || ['direct', 'destination'].includes(p.charge_model || p.chargeModel || 'direct');
}

function derivePayoutState({ job, payments = [], creditPayments = [], offlineConfirmed = false }) {
  const stored = job?.payout_status || job?.payoutStatus || 'not_ready';
  const settled = stored === 'paid'
    || creditPayments.some((c) => c.status === 'captured')
    || payments.some(isSettledFiatPayment)
    || offlineConfirmed;
  if (settled) return 'paid';
  if (['failed', 'reversed', 'cancelled'].includes(stored)) return stored;
  if (stored === 'processing') return 'processing';
  const inFlight = stored === 'pending'
    || creditPayments.some((c) => c.status === 'held')
    || payments.some((p) => ['pending', 'authorized', 'captured'].includes(p.status) && !isSettledFiatPayment(p));
  if (inFlight) return 'pending';
  if (job?.status === 'completed') return 'earned';
  return stored;
}

function deriveRail({ job, payments = [], creditPayments = [], offline = false }) {
  if (creditPayments.some((c) => ['held', 'captured'].includes(c.status))) return 'credit';
  if (payments.some((p) => !['failed', 'canceled', 'cancelled', 'expired'].includes(p.status))) return 'stripe';
  if (offline) return 'offline';
  return job?.payment_rail || job?.paymentRail || null;
}

// Writer for the existing settlement points (Credit capture, Stripe
// capture/platform-hold settle). Runs on the caller's transaction client
// so the record commits or rolls back with the settlement itself. Never
// overwrites a terminal failure record.
async function markJobPayoutPaid(client, jobId) {
  if (!jobId) return;
  await client.query(
    `UPDATE jobs SET payout_status = 'paid', updated_at = NOW()
      WHERE id = $1 AND payout_status NOT IN ('paid', 'failed', 'reversed', 'cancelled')`,
    [jobId],
  );
}

module.exports = {
  settledSql,
  inFlightSql,
  derivedPayoutStatusSql,
  derivedRailSql,
  isSettledFiatPayment,
  derivePayoutState,
  deriveRail,
  markJobPayoutPaid,
};
