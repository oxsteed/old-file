'use strict';
// G4R-B1 (D-2011) + G4R2-B2/G4-10 (D-2128): one canonical, amount- and
// refund-aware derivation of a completed job's payout state and amounts
// from the records that actually move money. jobs.payout_status was never
// written at runtime (default 'not_ready', migration 352 backfill only),
// so surfaces that read it directly counted already-settled Stripe/Credit
// earnings as available and a manually honoured payout request would
// double-pay. Every earnings/payout surface must derive through here so
// they cannot disagree:
//
//   paid    - the helper's full target amount was settled by a rail
//             (captured Credit, captured direct/destination fiat, a
//             platform hold with a recorded transfer, or a confirmed
//             offline payment), net of refunds/chargebacks/reversals.
//   pending - a payout request is in flight (pending/processing), OR
//             money is still held/in transit on a rail (Credit hold,
//             authorized fiat, captured platform hold not yet released
//             by a recorded transfer).
//   earned  - completed with an uncovered residual: never settled, or
//             the uncaptured remainder of a partial capture. The only
//             amount a manual payout request may draw against.
//   failed/reversed/cancelled are terminal and take precedence over a
//   stored or derived paid: a full refund, lost chargeback, or reversed
//   transfer after capture derives reversed, never paid, and the
//   refunded share never becomes withdrawable again. A partial refund
//   reduces the settled amount; the refunded share is not re-earned.
//
// Amount splits (paid/pending/earned/refunded cents) are derived next to
// the status so a partial capture settles only the captured amount and
// the residual stays earned/pending instead of the whole job flipping
// paid. Recording only: nothing here moves money. markJobPayoutPaid is
// called from the existing settlement points, only on a matched
// transition with an actual transfer/capture, so the stored column also
// becomes true going forward; the derivation covers historical rows and
// paths (webhooks, direct capture) that settle without a writer.
//
// NULL charge_model fails closed: migration 763 made the column NOT NULL
// DEFAULT 'direct', so a NULL can only be a legacy row whose model is
// unproven; a captured legacy row without a recorded transfer derives
// pending, never settled-by-default.

const TERMINAL = ['failed', 'reversed', 'cancelled'];

// SQL boolean: this fiat payment row proves money reached the helper.
// Direct/destination capture settles on capture; a platform hold settles
// only when a transfer is recorded (the webhook's released markers alone
// mean the charge succeeded, not that the helper was paid); a legacy
// NULL-model row needs the same transfer proof.
function settledFiatSql(p) {
  return `(
    ${p}.status::text = 'released'
    OR (${p}.status::text = 'captured'
        AND COALESCE(${p}.payment_hold_status, '') <> 'reversed'
        AND COALESCE(${p}.dispute_status, '') <> 'lost'
        AND (
          ${p}.charge_model IN ('direct', 'destination')
          OR ${p}.stripe_transfer_id IS NOT NULL
        ))
  )`;
}

// Helper share (cents) of a fiat row, scaled to the captured portion.
// payments.amount/helper_payout/platform_fee are major units;
// capture_amount_cents is the ceiling a change order set and the amount
// capture actually used, so a partial capture settles only its share.
function fiatHelperShareSql(p) {
  const gross = `ROUND(COALESCE(${p}.amount, 0) * 100)`;
  const helper = `COALESCE(ROUND(${p}.helper_payout * 100),
    GREATEST(${gross} - ROUND(COALESCE(${p}.platform_fee, 0) * 100), 0))`;
  const captured = `LEAST(${gross}, COALESCE(${p}.capture_amount_cents, ${gross}))`;
  return `(CASE WHEN ${gross} > 0
    THEN ROUND(${helper} * ${captured} / ${gross})
    ELSE ${helper} END)`;
}

// Refunded helper share (cents) recorded on a fiat row: proportional
// refunds, a lost chargeback (full helper share clawed back), and a
// reversed transfer share recorded by the transfer.reversed webhook.
function fiatRefundedShareSql(p) {
  const gross = `ROUND(COALESCE(${p}.amount, 0) * 100)`;
  const helper = `COALESCE(ROUND(${p}.helper_payout * 100),
    GREATEST(${gross} - ROUND(COALESCE(${p}.platform_fee, 0) * 100), 0))`;
  const refunded = `ROUND(GREATEST(COALESCE(${p}.refunded_amount, 0),
    COALESCE(${p}.refund_amount, 0)) * 100)`;
  const proportional = `(CASE WHEN ${gross} > 0
    THEN ROUND(${helper} * LEAST(${refunded}, ${gross}) / ${gross})
    ELSE 0 END)`;
  return `GREATEST(
    ${proportional},
    CASE WHEN COALESCE(${p}.dispute_status, '') = 'lost'
         THEN ${helper} ELSE 0 END,
    COALESCE((${p}.metadata->>'transferReversedCents')::bigint, 0)
  )`;
}

function creditNetSql(j, status) {
  return `COALESCE((SELECT SUM(GREATEST(jcp.settlement_amount_minor
             - COALESCE(jcp.platform_fee_minor, 0), 0))
       FROM job_credit_payments jcp
      WHERE jcp.job_id = ${j}.id AND jcp.helper_id = ${j}.assigned_helper_id
        AND jcp.status = '${status}'), 0)`;
}

function fiatSettledGrossSql(j) {
  return `COALESCE((SELECT SUM(${fiatHelperShareSql('p')})
       FROM payments p
      WHERE p.job_id = ${j}.id AND p.payee_id = ${j}.assigned_helper_id
        AND ${settledFiatSql('p')}), 0)`;
}

function fiatInFlightSql(j) {
  return `COALESCE((SELECT SUM(${fiatHelperShareSql('p')})
       FROM payments p
      WHERE p.job_id = ${j}.id AND p.payee_id = ${j}.assigned_helper_id
        AND p.status::text IN ('pending', 'authorized', 'captured')
        AND COALESCE(p.payment_hold_status, '') <> 'reversed'
        AND COALESCE(p.dispute_status, '') <> 'lost'
        AND NOT ${settledFiatSql('p')}), 0)`;
}

function offlineGrossSql(j) {
  return `COALESCE((SELECT SUM(opc.amount_minor)
       FROM offline_payment_confirmations opc
      WHERE opc.job_id = ${j}.id
        AND opc.customer_confirmed_at IS NOT NULL
        AND opc.helper_confirmed_at IS NOT NULL), 0)`;
}

// The helper's target for the job: recorded payout first, then the
// price fallbacks balances have always used, then the rail records
// themselves so a Credit job with an unpopulated payout still counts.
function targetCentsSql(j = 'j') {
  return `COALESCE(${j}.helper_payout_cents, ${j}.final_price_cents,
    ${j}.budget_max_cents, ${j}.budget_min_cents,
    NULLIF(${creditNetSql(j, 'captured')} + ${fiatSettledGrossSql(j)}
      + ${offlineGrossSql(j)}, 0), 0)`;
}

function refundedShareSql(j) {
  return `COALESCE((SELECT SUM(${fiatRefundedShareSql('p')})
       FROM payments p
      WHERE p.job_id = ${j}.id AND p.payee_id = ${j}.assigned_helper_id), 0)`;
}

// Settled gross (pre-refund helper share). A stored paid with no rail
// record is trusted at target (manual honour); a stored paid over a
// partial rail record stays fail-closed at target rather than reopening
// a residual the record cannot prove.
function settledExistsSql(j) {
  return `(EXISTS (SELECT 1 FROM job_credit_payments jcp
             WHERE jcp.job_id = ${j}.id AND jcp.helper_id = ${j}.assigned_helper_id
               AND jcp.status = 'captured')
    OR EXISTS (SELECT 1 FROM payments p
                WHERE p.job_id = ${j}.id AND p.payee_id = ${j}.assigned_helper_id
                  AND ${settledFiatSql('p')})
    OR EXISTS (SELECT 1 FROM offline_payment_confirmations opc
                WHERE opc.job_id = ${j}.id
                  AND opc.customer_confirmed_at IS NOT NULL
                  AND opc.helper_confirmed_at IS NOT NULL))`;
}

function settledGrossSql(j) {
  const raw = `(${creditNetSql(j, 'captured')} + ${fiatSettledGrossSql(j)}
    + ${offlineGrossSql(j)})`;
  const target = targetCentsSql(j);
  return `(CASE WHEN ${target} > 0
    THEN LEAST(GREATEST(${raw},
      CASE WHEN ${j}.payout_status = 'paid' THEN ${target} ELSE 0 END,
      CASE WHEN ${raw} = 0 AND ${refundedShareSql(j)} = 0
                AND ${settledExistsSql(j)} THEN ${target} ELSE 0 END),
      ${target})
    ELSE ${raw} END)`;
}

function inFlightExistsSql(j) {
  return `(EXISTS (SELECT 1 FROM job_credit_payments jcp
             WHERE jcp.job_id = ${j}.id AND jcp.helper_id = ${j}.assigned_helper_id
               AND jcp.status = 'held')
    OR EXISTS (SELECT 1 FROM payments p
                WHERE p.job_id = ${j}.id AND p.payee_id = ${j}.assigned_helper_id
                  AND p.status::text IN ('pending', 'authorized', 'captured')
                  AND COALESCE(p.payment_hold_status, '') <> 'reversed'
                  AND COALESCE(p.dispute_status, '') <> 'lost'
                  AND NOT ${settledFiatSql('p')}))`;
}

function inFlightCentsSql(j) {
  return `(${creditNetSql(j, 'held')} + ${fiatInFlightSql(j)})`;
}

// Covered = settled gross or refunded share, whichever is larger: a
// full refund with no surviving settled row still covers the target, so
// it never reopens as earned; a partial capture refunded in full leaves
// only the uncaptured residual earned.
function coveredCentsSql(j) {
  return `GREATEST(${settledGrossSql(j)},
    LEAST(${refundedShareSql(j)}, ${targetCentsSql(j)}))`;
}

function terminalSql(j) {
  return `${j}.payout_status IN ('failed', 'reversed', 'cancelled')`;
}

// SQL amount splits for a jobs row `j`. All bigint cents.
function paidCentsSql(j = 'j') {
  return `(CASE WHEN ${terminalSql(j)} THEN 0
    ELSE GREATEST(${settledGrossSql(j)} - ${refundedShareSql(j)}, 0) END)::bigint`;
}

function refundedCentsSql(j = 'j') {
  return `LEAST(${refundedShareSql(j)}, ${targetCentsSql(j)})::bigint`;
}

function pendingCentsSql(j = 'j') {
  const residual = `GREATEST(${targetCentsSql(j)} - ${coveredCentsSql(j)}, 0)`;
  return `(CASE
    WHEN ${terminalSql(j)} THEN 0
    WHEN ${j}.payout_status IN ('pending', 'processing') THEN ${residual}
    WHEN ${inFlightExistsSql(j)} THEN LEAST(${inFlightCentsSql(j)}, ${residual})
    ELSE 0 END)::bigint`;
}

function earnedCentsSql(j = 'j') {
  return `(CASE
    WHEN ${terminalSql(j)} THEN 0
    WHEN ${j}.status::text <> 'completed' THEN 0
    WHEN ${j}.payout_status IN ('pending', 'processing') THEN 0
    WHEN ${inFlightExistsSql(j)} THEN 0
    ELSE GREATEST(${targetCentsSql(j)} - ${coveredCentsSql(j)}, 0)
  END)::bigint`;
}

// SQL boolean: a rail settlement record proves this job's helper was
// paid something (net of refunds).
function settledSql(j = 'j') {
  return `(${paidCentsSql(j)} > 0)`;
}

// SQL boolean: money for this job is held or in transit on a rail, so it
// is neither settled nor available for a manual payout request.
function inFlightSql(j = 'j') {
  return `${inFlightExistsSql(j)}`;
}

// SQL expression yielding the derived payout state for a jobs row `j`.
// Terminal failure precedes paid; a fully refunded/charged-back/reversed
// settlement with nothing net and no residual derives reversed.
function derivedPayoutStatusSql(j = 'j') {
  const target = targetCentsSql(j);
  const gross = settledGrossSql(j);
  const refunded = refundedShareSql(j);
  const inFlight = inFlightCentsSql(j);
  const net = `GREATEST(${gross} - ${refunded}, 0)`;
  const residual = `GREATEST(${target} - GREATEST(${gross},
    LEAST(${refunded}, ${target})), 0)`;
  return `(CASE
    WHEN ${terminalSql(j)} THEN ${j}.payout_status
    WHEN ${refunded} > 0 AND ${net} = 0 AND ${residual} = 0
         AND ${inFlight} = 0
         AND ${j}.payout_status NOT IN ('pending', 'processing')
         AND (${j}.payout_status = 'paid' OR ${gross} > 0
              OR ${refunded} >= ${target})
      THEN 'reversed'
    WHEN ${target} > 0 AND ${gross} >= ${target} AND ${net} > 0 THEN 'paid'
    WHEN ${j}.payout_status = 'paid' AND ${net} > 0 THEN 'paid'
    WHEN ${target} = 0 AND ${refunded} = 0 AND ${settledExistsSql(j)} THEN 'paid'
    WHEN ${j}.payout_status = 'processing' THEN 'processing'
    WHEN ${j}.payout_status = 'pending' OR ${inFlightExistsSql(j)} THEN 'pending'
    WHEN ${j}.status::text = 'completed' THEN 'earned'
    ELSE COALESCE(${j}.payout_status, 'not_ready')
  END)`;
}

// The currency the helper actually earns/settles in for this job:
// settlement currency first, then the Credit settlement record, then
// the job's recorded currency, then the fiat payment currency. Never a
// literal default; NULL when truly unknown.
function effectiveCurrencySql(j = 'j') {
  return `COALESCE(UPPER(${j}.settlement_currency),
    (SELECT UPPER(jcp.settlement_currency) FROM job_credit_payments jcp
      WHERE jcp.job_id = ${j}.id AND jcp.helper_id = ${j}.assigned_helper_id
        AND jcp.status IN ('held', 'captured')
      ORDER BY jcp.created_at DESC, jcp.id DESC LIMIT 1),
    UPPER(${j}.currency_code),
    (SELECT UPPER(p.currency) FROM payments p
      WHERE p.job_id = ${j}.id AND p.payee_id = ${j}.assigned_helper_id
        AND p.currency IS NOT NULL
      ORDER BY p.created_at DESC, p.id DESC LIMIT 1))`;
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


// LATERAL derivation for aggregate/list surfaces: computes every split
// and the status once per job row (the inline expressions above repeat
// subqueries and are only for single-expression callers). Usage:
//   FROM jobs j ${payoutDerivationJoinSql('j', 'pd')}
// then read pd.status / pd.paid_cents / pd.pending_cents /
// pd.earned_cents / pd.refunded_cents / pd.target_cents /
// pd.currency_code.
function payoutDerivationJoinSql(j = 'j', alias = 'pd') {
  return `LEFT JOIN LATERAL (
    SELECT
      base.target_cents,
      base.currency_code,
      (CASE WHEN base.terminal THEN 0
        ELSE GREATEST(base.settled_gross - base.refunded_share, 0) END)::bigint
        AS paid_cents,
      LEAST(base.refunded_share, base.target_cents)::bigint AS refunded_cents,
      (CASE
        WHEN base.terminal THEN 0
        WHEN base.stored IN ('pending', 'processing') THEN base.residual
        WHEN base.in_flight_exists THEN LEAST(base.in_flight, base.residual)
        ELSE 0 END)::bigint AS pending_cents,
      (CASE
        WHEN base.terminal OR base.job_status <> 'completed'
             OR base.stored IN ('pending', 'processing')
             OR base.in_flight_exists THEN 0
        ELSE base.residual END)::bigint AS earned_cents,
      (CASE
        WHEN base.terminal THEN base.stored
        WHEN base.refunded_share > 0
             AND GREATEST(base.settled_gross - base.refunded_share, 0) = 0
             AND base.residual = 0 AND NOT base.in_flight_exists
             AND base.stored NOT IN ('pending', 'processing')
             AND (base.stored = 'paid' OR base.settled_gross > 0
                  OR base.refunded_share >= base.target_cents)
          THEN 'reversed'
        WHEN base.target_cents > 0 AND base.settled_gross >= base.target_cents
             AND GREATEST(base.settled_gross - base.refunded_share, 0) > 0
          THEN 'paid'
        WHEN base.stored = 'paid'
             AND GREATEST(base.settled_gross - base.refunded_share, 0) > 0
          THEN 'paid'
        WHEN base.target_cents = 0 AND base.refunded_share = 0
             AND base.settled_exists THEN 'paid'
        WHEN base.stored = 'processing' THEN 'processing'
        WHEN base.stored = 'pending' OR base.in_flight_exists THEN 'pending'
        WHEN base.job_status = 'completed' THEN 'earned'
        ELSE COALESCE(base.stored, 'not_ready')
      END) AS status
    FROM (
      SELECT
        ${targetCentsSql(j)}::bigint AS target_cents,
        ${settledGrossSql(j)}::bigint AS settled_gross,
        ${refundedShareSql(j)}::bigint AS refunded_share,
        ${inFlightCentsSql(j)}::bigint AS in_flight,
        ${inFlightExistsSql(j)} AS in_flight_exists,
        ${settledExistsSql(j)} AS settled_exists,
        ${effectiveCurrencySql(j)} AS currency_code,
        ${j}.payout_status AS stored,
        ${j}.status::text AS job_status,
        ${terminalSql(j)} AS terminal,
        GREATEST(${targetCentsSql(j)} - GREATEST(${settledGrossSql(j)},
          LEAST(${refundedShareSql(j)}, ${targetCentsSql(j)})), 0)::bigint
          AS residual
    ) base
  ) ${alias} ON TRUE`;
}

// ---- Pure-JS mirror for rows already loaded (per-job breakdown) ----

const cents = (major) => (major == null ? null : Math.round(Number(major) * 100));

function isSettledFiatPayment(p) {
  if (!p) return false;
  if (p.status === 'released') return true;
  if (p.status !== 'captured') return false;
  if ((p.payment_hold_status || p.paymentHoldStatus) === 'reversed') return false;
  if ((p.dispute_status || p.disputeStatus) === 'lost') return false;
  const model = p.charge_model || p.chargeModel || null;
  if (model === 'direct' || model === 'destination') return true;
  return Boolean(p.stripe_transfer_id || p.stripeTransferId);
}

function fiatHelperShareCents(p) {
  const gross = cents(p.amount) || 0;
  const helper = cents(p.helper_payout ?? p.helperPayout)
    ?? Math.max(gross - (cents(p.platform_fee ?? p.platformFee) || 0), 0);
  const ceiling = p.capture_amount_cents ?? p.captureAmountCents;
  const captured = ceiling == null ? gross : Math.min(gross, Number(ceiling));
  if (gross > 0) return Math.round((helper * captured) / gross);
  return helper;
}

function fiatRefundedShareCents(p) {
  const gross = cents(p.amount) || 0;
  const helper = cents(p.helper_payout ?? p.helperPayout)
    ?? Math.max(gross - (cents(p.platform_fee ?? p.platformFee) || 0), 0);
  const refunded = Math.max(
    cents(p.refunded_amount ?? p.refundedAmount) || 0,
    cents(p.refund_amount ?? p.refundAmount) || 0,
    cents(p.refunded) || 0,
  );
  const proportional = gross > 0
    ? Math.round((helper * Math.min(refunded, gross)) / gross) : 0;
  const meta = typeof p.metadata === 'string'
    ? (() => { try { return JSON.parse(p.metadata || '{}'); } catch { return {}; } })()
    : (p.metadata || {});
  return Math.max(
    proportional,
    (p.dispute_status || p.disputeStatus) === 'lost' ? helper : 0,
    Number(meta.transferReversedCents) || 0,
  );
}

function derivePayoutAmounts({
  job, payments = [], creditPayments = [], offlineConfirmed = false,
  offlineAmountCents = null,
}) {
  const stored = job?.payout_status || job?.payoutStatus || 'not_ready';
  const creditNet = (status) => creditPayments
    .filter((c) => c.status === status)
    .reduce((sum, c) => sum + Math.max(
      Number(c.settlement_amount_minor ?? c.settlementAmountMinor ?? c.amount_minor ?? 0)
        - Number(c.platform_fee_minor ?? c.platformFeeMinor ?? 0), 0), 0);
  const fiatSettled = payments.filter(isSettledFiatPayment)
    .reduce((sum, p) => sum + fiatHelperShareCents(p), 0);
  const offlineGross = offlineConfirmed ? Number(offlineAmountCents) || 0 : 0;
  const rawSettled = creditNet('captured') + fiatSettled + offlineGross;
  const target = Number(
    job?.helper_payout_cents ?? job?.helperPayoutCents
    ?? job?.final_price_cents ?? job?.finalPriceCents
    ?? job?.budget_max_cents ?? job?.budgetMaxCents
    ?? job?.budget_min_cents ?? job?.budgetMinCents
    ?? (rawSettled || 0),
  ) || 0;
  const refundedShare = payments
    .reduce((sum, p) => sum + fiatRefundedShareCents(p), 0);
  const hasSettledRecord = creditPayments.some((c) => c.status === 'captured')
    || payments.some(isSettledFiatPayment) || offlineConfirmed;
  const settledGross = target > 0
    ? Math.min(Math.max(rawSettled, stored === 'paid' ? target : 0,
      rawSettled === 0 && refundedShare === 0 && hasSettledRecord ? target : 0), target)
    : rawSettled;
  const inFlight = creditNet('held') + payments
    .filter((p) => ['pending', 'authorized', 'captured'].includes(p.status)
      && (p.payment_hold_status || p.paymentHoldStatus) !== 'reversed'
      && (p.dispute_status || p.disputeStatus) !== 'lost'
      && !isSettledFiatPayment(p))
    .reduce((sum, p) => sum + fiatHelperShareCents(p), 0);
  const hasInFlightRecord = creditPayments.some((c) => c.status === 'held')
    || payments.some((p) => ['pending', 'authorized', 'captured'].includes(p.status)
      && (p.payment_hold_status || p.paymentHoldStatus) !== 'reversed'
      && (p.dispute_status || p.disputeStatus) !== 'lost'
      && !isSettledFiatPayment(p));
  const covered = Math.max(settledGross, Math.min(refundedShare, target));
  const residual = Math.max(target - covered, 0);
  const terminal = TERMINAL.includes(stored);
  const paidCents = terminal ? 0 : Math.max(settledGross - refundedShare, 0);
  const pendingCents = terminal ? 0
    : ['pending', 'processing'].includes(stored) ? residual
      : hasInFlightRecord ? Math.min(inFlight, residual) : 0;
  const earnedCents = terminal || job?.status !== 'completed'
    || ['pending', 'processing'].includes(stored) || hasInFlightRecord
    ? 0 : residual;

  let status;
  if (terminal) status = stored;
  else if (refundedShare > 0 && paidCents === 0 && earnedCents === 0
    && pendingCents === 0 && !hasInFlightRecord
    && (stored === 'paid' || settledGross > 0 || refundedShare >= target)) {
    status = 'reversed';
  } else if (target > 0 && settledGross >= target && paidCents > 0) status = 'paid';
  else if (stored === 'paid' && paidCents > 0) status = 'paid';
  else if (target === 0 && refundedShare === 0 && hasSettledRecord) status = 'paid';
  else if (stored === 'processing') status = 'processing';
  else if (stored === 'pending' || hasInFlightRecord) status = 'pending';
  else if (job?.status === 'completed') status = 'earned';
  else status = stored;

  return {
    status,
    targetCents: target,
    paidCents,
    pendingCents,
    earnedCents,
    refundedCents: Math.min(refundedShare, target),
    settledGrossCents: settledGross,
    inFlightCents: inFlight,
  };
}

function derivePayoutState(args) {
  return derivePayoutAmounts(args).status;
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
// overwrites a terminal failure record. Callers must only invoke this
// on a matched transition with an actual capture/transfer (G4R2-B2);
// returns whether the row transitioned.
async function markJobPayoutPaid(client, jobId) {
  if (!jobId) return false;
  const { rowCount } = await client.query(
    `UPDATE jobs SET payout_status = 'paid', updated_at = NOW()
      WHERE id = $1 AND payout_status NOT IN ('paid', 'failed', 'reversed', 'cancelled')`,
    [jobId],
  );
  return rowCount > 0;
}

// transfer.reversed leg (G4R2-B2): a reversed platform-hold transfer
// means the helper settlement was clawed back. Record it on the payment
// (full reversal flips the hold state; a partial reversal records the
// reversed cents for the derivation) and mark the job reversed on a
// full reversal. Recording only; Stripe already moved the money.
// Returns true when a job payment matched.
async function applyTransferReversed(client, transfer) {
  const transferId = transfer?.id;
  if (!transferId) return false;
  const amount = Number(transfer.amount);
  const reversed = Number(transfer.amount_reversed);
  const full = transfer.reversed === true
    || (Number.isSafeInteger(amount) && amount > 0
      && Number.isSafeInteger(reversed) && reversed >= amount);
  const reversedCents = Number.isSafeInteger(reversed) && reversed > 0
    ? reversed : (full && Number.isSafeInteger(amount) ? amount : null);
  const { rows } = await client.query(
    `UPDATE payments
        SET payment_hold_status = CASE WHEN $2 THEN 'reversed'
                                       ELSE payment_hold_status END,
            metadata = COALESCE(metadata, '{}'::jsonb)
              || CASE WHEN $3::bigint IS NULL THEN '{}'::jsonb
                      ELSE jsonb_build_object('transferReversedCents', $3::bigint) END,
            updated_at = NOW()
      WHERE stripe_transfer_id = $1
        AND status IN ('captured', 'released')
      RETURNING id, job_id`,
    [transferId, full, reversedCents],
  );
  if (!rows.length) return false;
  if (full) {
    const jobIds = [...new Set(rows.map((r) => r.job_id).filter(Boolean))];
    if (jobIds.length) {
      await client.query(
        `UPDATE jobs SET payout_status = 'reversed', updated_at = NOW()
          WHERE id = ANY($1::uuid[])
            AND payout_status NOT IN ('failed', 'cancelled', 'reversed')`,
        [jobIds],
      );
    }
  }
  return true;
}

module.exports = {
  settledSql,
  inFlightSql,
  derivedPayoutStatusSql,
  payoutDerivationJoinSql,
  derivedRailSql,
  effectiveCurrencySql,
  targetCentsSql,
  paidCentsSql,
  pendingCentsSql,
  earnedCentsSql,
  refundedCentsSql,
  isSettledFiatPayment,
  derivePayoutState,
  derivePayoutAmounts,
  deriveRail,
  markJobPayoutPaid,
  applyTransferReversed,
};
