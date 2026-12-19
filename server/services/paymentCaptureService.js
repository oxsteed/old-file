/**
 * Shared Tier-3 payment capture: Stripe PaymentIntent.capture + DB update.
 * Used by the API (synchronous path) and optional worker (async path).
 */

const pool = require('../db');
const logger = require('../utils/logger');
const { withTransaction } = require('../utils/transaction');
const Stripe = require('stripe');
const { logAdminAction } = require('./auditService');
const { markJobPayoutPaid } = require('./jobPayoutState');
const payoutRails = require('./payoutRails');

// P3-11-F13: escrow captures move real money but had no audit trail. The
// capture can be triggered by the job completer (API), the payer (manual
// capture endpoint) or the payment worker (system); when no human actor is
// available the sentinel system user (migration 812) is recorded.
const SYSTEM_ACTOR_ID = '00000000-0000-0000-0000-000000000000';

/**
 * Fail-closed audit of a Tier-3 escrow capture. Called with the caller's
 * transaction client so the audit row and the capture commit or roll back
 * together; a dropped audit row rolls the capture back.
 */
async function auditPaymentCapture(client, { payment, actorUserId, chargeId = null, transferId = null, jobId = null, req = null }) {
  await logAdminAction({
    client,
    adminId: actorUserId || SYSTEM_ACTOR_ID,
    action: 'tier3_escrow_captured',
    targetType: 'payment',
    targetId: String(payment.id),
    description: `Tier-3 escrow captured for payment ${payment.id} (${payment.amount} ${payment.currency || 'usd'})`,
    before: { status: 'authorized' },
    after: {
      status: 'captured',
      amount: payment.amount,
      currency: payment.currency || 'usd',
      job_id: jobId != null ? String(jobId) : null,
      charge_id: chargeId,
      transfer_id: transferId,
      charge_model: payment.charge_model || null,
    },
    // Service-layer request-context convention: the impersonating admin
    // when the capture was driven from an impersonated user session
    // (capture route has no rejectImpersonated guard); NULL for system
    // captures (worker, job completion without a request).
    req,
  });
}

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);
const chargeModel = require('./stripeChargeModel');
const { currencyExponent } = require('../validation/money');
const { notifyRefundIssued } = require('./refundNotification');

/**
 * Approved change orders can lower what may be captured
 * (payments.capture_amount_cents). Never capture more than either the row's
 * amount or that ceiling.
 */
/**
 * P3-1-F08: the API layer checks for open disputes in a SERIALIZABLE
 * transaction that COMMITs before Stripe capture, so a dispute opened in
 * the gap would still be captured. Re-check with a fresh SELECT immediately
 * before touching Stripe so the race window is milliseconds, not the whole
 * HTTP round trip. Fail closed: a dispute blocks the capture.
 */
const DISPUTE_BLOCKING_STATUSES = Object.freeze(['open', 'under_review', 'in_progress']);

async function assertNoOpenDispute(runner, { jobId, paymentId }) {
  let resolvedJobId = jobId;
  if (!resolvedJobId && paymentId) {
    const { rows: payRows } = await runner.query('SELECT job_id FROM payments WHERE id = $1', [paymentId]);
    resolvedJobId = payRows[0]?.job_id || null;
  }
  // Fail closed: if we cannot resolve the job, we cannot prove no dispute
  // is open, so the capture must not proceed.
  if (!resolvedJobId) {
    const { AppError } = require('../middleware/errorHandler');
    throw new AppError('Cannot verify dispute state for this payment. Capture blocked.', 409, 'dispute_check_failed');
  }
  const { rows } = await runner.query(
    `SELECT id FROM disputes WHERE job_id = $1 AND status = ANY($2::text[]) LIMIT 1`,
    [resolvedJobId, DISPUTE_BLOCKING_STATUSES]
  );
  if (rows[0]) {
    const { AppError } = require('../middleware/errorHandler');
    throw new AppError(
      'Cannot capture payment while a dispute is open. Dispute must be resolved first.',
      409,
      'dispute_open'
    );
  }
}

/**
 * A change order raised the price above the authorization and the customer
 * has not re-authorized yet: capturing now would under-pay the helper and
 * close the job at the old price.
 */
function assertNoPendingIncrease(payment) {
  if (Number(payment?.pending_increase_cents || 0) > 0) {
    const { AppError } = require('../middleware/errorHandler');
    throw new AppError(
      'The customer must authorize the new price from the approved change order before payment can be captured.',
      409,
      'payment_reauthorization_required'
    );
  }
}


function paymentMeta(payment) {
  return typeof payment?.metadata === 'string'
    ? JSON.parse(payment.metadata || '{}') : (payment?.metadata || {});
}
function bonusPaidOf(payment) {
  return Math.max(0, Number(paymentMeta(payment).bonus_paid_minor) || 0);
}

// Fix round 8 HIGH (settle refunded hold): settle/capture used
// to trust the caller's payment snapshot. settlePlatformHold
// never re-read the row at all: a hold refunded by hand-back,
// no-show, cancel sweep, rail switch or admin refund still
// transferred gross-minus-fee (plus the bonus gross-up) to the
// helper, the final guarded UPDATE matched zero rows, and the
// caller was told it settled. The customer held the refund and
// the helper held the settlement. Every settle/capture now
// re-reads the payment row FOR UPDATE on the caller's
// transaction client and refuses refunded, released, reversed
// or release-marked holds with a retryable 409 before any
// Stripe money moves. Refund paths that release a hold take
// the same row lock (hand-back/no-show classify, cancel sweep
// and onCancelled since this round) or stamp a release marker
// before releasing (rail switch), so the check and the
// transfer serialize against the refund instead of racing it.
// A legitimate settle replay (captured, released, settle marker
// or transfer id stamped) returns the prior result.
const RELEASE_MARKERS = [
  'bonusLegRetirePending', 'bonusLegRetiredVerified',
  'handbackRefundInitiated', 'handbackReleaseStanding',
  'noShowReleaseStanding',
];

function holdRefusedError(payment) {
  const { AppError } = require('../middleware/errorHandler');
  const meta = paymentMeta(payment);
  const { markerTrue } = require('./jobBonusNet');
  const refunded = payment.status !== 'captured'
    && (['refunded', 'partially_refunded'].includes(payment.status)
    || Number(payment.refunded_amount || 0) > 0
    || ['released', 'refunded', 'reversed'].includes(payment.payment_hold_status)
    || RELEASE_MARKERS.some((key) => markerTrue(meta[key]))
    || (meta.canceledBy != null && meta.canceledBy !== ''));
  if (refunded) {
    return new AppError(
      'This payment hold was already refunded or released and cannot be settled',
      409, 'payment_hold_refunded');
  }
  return new AppError(
    'This payment hold is not in a settleable state',
    409, 'payment_hold_state_invalid');
}

// Fix round 9 HIGH (cancel vs complete): a fresh capture or
// settle on a job that already ended cancelled or no-show pays
// the helper beside the cancel restore of the same tender.
// The endpoint checked completed before queueing and the
// completion core checked in_progress on a stale snapshot, so
// neither serialized against the cancel. Gate on the fresh
// job status under the caller's job lock (standalone capture
// takes it above; completion holds it). A proven replay
// returns before this gate: money already moved is reported,
// never moved again. A missing job row (schema-minimal
// fixture) does not invent a refusal.
function assertJobPayableForCapture(jobStatus) {
  if (['cancelled', 'no_show'].includes(String(jobStatus || ''))) {
    const { AppError } = require('../middleware/errorHandler');
    throw new AppError(
      'This job was cancelled, so its payment cannot be captured',
      409, 'job_not_payable');
  }
}
async function jobStatusForCapture(client, jobId) {
  if (!jobId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    .test(String(jobId))) return null;
  const { rows } = await client.query(
    'SELECT status::text AS status FROM jobs WHERE id = $1', [jobId]);
  return rows[0]?.status || null;
}

async function lockPaymentRow(client, paymentId) {
  const { rows } = await client.query(
    'SELECT * FROM payments WHERE id = $1 FOR UPDATE', [paymentId]);
  if (!rows[0]) {
    const { AppError } = require('../middleware/errorHandler');
    throw new AppError(
      'This payment hold could not be verified and cannot be settled',
      409, 'payment_hold_state_invalid');
  }
  return rows[0];
}

// An admin refund reserves an attempt row before the provider
// call, which runs outside the payment lock. A pending or
// succeeded attempt therefore means refund money is in flight
// or already returned even when refunded_amount has not been
// stamped yet; settling beside it pays the helper from a hold
// being refunded.
async function assertNoRefundAttempt(client, paymentId) {
  const { rows: tbl } = await client.query(
    `SELECT to_regclass('payment_refund_attempts') AS t`);
  if (!tbl[0]?.t) return;
  const { rows } = await client.query(
    `SELECT 1 FROM payment_refund_attempts
      WHERE payment_id = $1 AND status IN ('pending', 'succeeded')
      LIMIT 1`, [paymentId]);
  if (rows.length) {
    const { AppError } = require('../middleware/errorHandler');
    throw new AppError(
      'A refund for this payment hold is already in progress and it cannot be settled',
      409, 'payment_hold_refunded');
  }
}

// Gate for a row about to capture/settle. Captured rows are the
// caller's replay case and never reach here.
async function assertHoldSettleable(client, payment) {
  if (payment.status !== 'authorized') throw holdRefusedError(payment);
  const meta = paymentMeta(payment);
  const { markerTrue } = require('./jobBonusNet');
  if (Number(payment.refunded_amount || 0) > 0
    || ['released', 'refunded', 'reversed'].includes(payment.payment_hold_status)
    || RELEASE_MARKERS.some((key) => markerTrue(meta[key]))
    || (meta.canceledBy != null && meta.canceledBy !== '')) {
    throw holdRefusedError(payment);
  }
  await assertNoRefundAttempt(client, payment.id);
}

// Prior settle result for a captured platform hold, or null
// when captured does not prove this service settled it (a
// webhook can mark a funded hold captured/released with no
// transfer; replaying that as settled would strand the helper,
// and settling it blind could double-pay a legacy net-zero
// settle, so the caller refuses it for reconciliation).
function settledReplay(payment) {
  if (payment.status !== 'captured') return null;
  const meta = paymentMeta(payment);
  const { markerTrue } = require('./jobBonusNet');
  const transferId = payment.stripe_transfer_id
    || meta.bonusTopupTransferId || null;
  if (chargeModel.modelOf(payment) === 'platform_hold') {
    if (payment.payment_hold_status === 'released'
      && (transferId || markerTrue(meta.platformHoldSettled))) {
      return {
        paymentId: payment.id,
        chargeId: payment.stripe_charge_id || null,
        transferId, replay: true,
      };
    }
    return null;
  }
  return {
    paymentId: payment.id,
    chargeId: payment.stripe_charge_id || null,
    transferId: meta.bonusTopupTransferId || null,
    replay: true,
  };
}

/**
 * Bonus tender top-up (slice D): the captured charge carried only
 * the cash remainder, so the platform transfers the bonus portion
 * to the helper's connected account, making helper payout plus
 * platform fee settle on the full job value. Runs after capture
 * and before the local captured transition: a failed transfer
 * throws, the payment stays authorized, and the retry replays the
 * capture idempotently before re-attempting the transfer (same
 * idempotency key, never a double top-up). Partial captures top up
 * only the captured fraction of the bonus.
 */
async function bonusTopUpTransfer(paymentSnapshot, capturedMinor, { client = null } = {}) {
  // Fix round 8: the bind and the attempt stamp run on the
  // caller's transaction client when there is one. The bind
  // takes the spend/restore reference lock (jobBonusNet), which
  // only protects the net read while the transaction that holds
  // it also creates the transfer; on the pool it released
  // before the transfer and a restore could land in between,
  // topping up bonus the customer already held again. The
  // attempt stamp used to update payments through the pool,
  // which blocks forever when the caller already holds the
  // payment row FOR UPDATE (job completion): the stamp waited
  // on the completion transaction while completion waited on
  // the top-up. Stamping inside the caller's transaction trades
  // the stamp-survives-rollback property for not hanging; a
  // rollback after the transfer exists still replays the same
  // Stripe idempotency key on retry inside the horizon, and a
  // previously stamped attempt is still honoured past it.
  const run = async (tx, payment = paymentSnapshot) => {
    // Bind net unrestored tender (fix round 7), capped at the
    // metadata stamp this charge was discounted by: tender a
    // refund reconcile already restored must not top up again.
    // No job lock here, so no stamp rewrite; the bind is
    // read-only apart from the reference lock it now holds.
    let bonus = bonusPaidOf(payment);
    if (bonus <= 0) return null;
    if (payment.job_id) {
      const { bindNetJobBonus } = require('./jobBonusNet');
      const { rows } = await tx.query(
        'SELECT id, client_id, bonus_paid_minor FROM jobs WHERE id = $1', [payment.job_id]);
      if (rows[0]) {
        const bound = await bindNetJobBonus(tx, {
          job: rows[0], currencyCode: String(payment.currency || 'usd').toUpperCase(),
          capMinor: bonus, rewriteStamp: false,
        });
        bonus = bound.boundMinor;
      }
    }
    if (bonus <= 0) return null;
    const model = chargeModel.modelOf(payment);
    const destination = model === 'direct' ? payment.stripe_account_id : payment.destination_account_id;
    const authorizedMinor = captureCents(payment.amount, null, payment.currency);
    const fraction = authorizedMinor > 0 ? Math.min(1, capturedMinor / authorizedMinor) : 1;
    const amount = Math.floor(bonus * fraction);
    if (amount <= 0) return null;
    // Persist the attempt before the Stripe call (slice C crash
    // window): if the process dies after the transfer exists but
    // before its id stamps on the payment, a retry past the 24h
    // idempotency horizon reconciles the transfer list by metadata
    // instead of topping up twice.
    const meta = paymentMeta(payment);
    let attemptAt = meta.bonusTopupAttemptAt || null;
    if (!attemptAt) {
      // Fix round 3 MED: fail closed if the attempt stamp cannot be
      // persisted, and use the effective DB stamp (a stale caller
      // snapshot must not disable past-horizon reconciliation).
      const stamped = await tx.query(
        `UPDATE payments
            SET metadata = COALESCE(metadata, '{}'::jsonb)
              || jsonb_build_object('bonusTopupAttemptAt',
                   COALESCE(metadata->>'bonusTopupAttemptAt', $2::text)),
                updated_at = NOW()
          WHERE id = $1
          RETURNING metadata->>'bonusTopupAttemptAt' AS attempt_at`,
        [payment.id, new Date().toISOString()],
      );
      attemptAt = stamped.rows[0]?.attempt_at || null;
      if (!attemptAt) throw new Error('bonus top-up attempt stamp could not be persisted');
    }
    const transfer = await require('./bonusTenderService').stripeTopUp({
      stripe,
      amountMinor: amount,
      currencyCode: String(payment.currency || 'usd').toUpperCase(),
      destinationAccountId: destination,
      idempotencyKey: `bonus-topup:job:${payment.job_id}:payment:${payment.id}`,
      metadata: { job_id: String(payment.job_id || ''), payment_id: String(payment.id), bonus_tender_topup: 'true' },
      attemptStartedAt: attemptAt,
    });
    return transfer?.id || null;
  };
  if (client) return run(client);
  // Standalone: payment row before the bind reference lock,
  // the same order capture/settle take, so the attempt stamp
  // and bind cannot deadlock against a capture in flight.
  return withTransaction(pool, async (tx) => {
    const fresh = await lockPaymentRow(tx, payment.id);
    return run(tx, fresh);
  }, 'bonus_topup_transfer');
}


// Fix12 C: a captured direct/destination leg whose bonus top-up
// never stamped (crash, or a webhook marked it captured first)
// finishes the top-up on replay instead of replaying the helper
// short. Beside a cancelled or no-show job that top-up must NOT
// be created: the cancel restore returns the bonus tender to the
// customer, and topping the helper up beside it pays the bonus
// twice. The replay still succeeds (money already captured is
// reported, never moved again); the skip stamps ops metadata and
// logs loudly so reconciliation can see why no transfer exists.
async function replayBonusTopUp(client, payment, capturedMinor, jobStatus) {
  const meta = paymentMeta(payment);
  if (chargeModel.modelOf(payment) === 'platform_hold'
    || bonusPaidOf(payment) <= 0 || meta.bonusTopupTransferId) {
    return null;
  }
  if (['cancelled', 'no_show'].includes(String(jobStatus || ''))) {
    const skipReason = jobStatus === 'no_show' ? 'job_no_show' : 'job_cancelled';
    if (meta.bonusTopupSkippedReason !== skipReason) {
      await client.query(
        `UPDATE payments
            SET metadata = COALESCE(metadata, '{}'::jsonb)
                  || jsonb_build_object(
                       'bonusTopupSkippedReason', $2::text,
                       'bonusTopupSkippedAt', $3::text),
                updated_at = NOW()
          WHERE id = $1 AND status = 'captured'`,
        [payment.id, skipReason, new Date().toISOString()]);
    }
    logger.error('Bonus top-up skipped on capture replay beside a cancelled/no-show job', {
      paymentId: payment.id,
      jobId: payment.job_id || null,
      jobStatus,
      bonusPaidMinor: bonusPaidOf(payment),
    });
    return null;
  }
  const topupId = await bonusTopUpTransfer(payment, capturedMinor, { client });
  if (topupId) {
    await client.query(
      `UPDATE payments
          SET metadata = COALESCE(metadata, '{}'::jsonb)
                || jsonb_build_object('bonusTopupTransferId', $2::text),
              updated_at = NOW()
        WHERE id = $1 AND status = 'captured'`,
      [payment.id, topupId]);
  }
  return topupId;
}

function captureCents(amount, captureAmountCents, currency = 'USD') {
  const fromAmount = Math.round(Number(amount) * (10 ** currencyExponent(currency)));
  const ceiling = captureAmountCents === null || captureAmountCents === undefined ? null : Number(captureAmountCents);
  return Number.isFinite(ceiling) && ceiling > 0 ? Math.min(fromAmount, Math.round(ceiling)) : fromAmount;
}

/**
 * @param {{ paymentId: number|string, jobId?: number|string, amount: number, actorUserId?: string }} params
 * @returns {Promise<{ success: boolean, paymentId: any, chargeId?: string|null }>}
 */
async function captureAuthorizedPayment({ paymentId, jobId, amount, actorUserId = null, req = null }) {
  // Unlocked pre-read only to learn the job for lock ordering;
  // every money decision below uses the locked fresh row.
  const { rows: preRows } = await pool.query(
    'SELECT id, job_id FROM payments WHERE id = $1', [paymentId]);
  if (!preRows[0]) {
    throw new Error(`Payment not found: ${paymentId}`);
  }
  const outcome = await withTransaction(pool, async (client) => {
    // Canonical order job -> payment, matching hand-back,
    // no-show and rail switch, so capture serializes against a
    // refund release instead of deadlocking or racing it.
    const preJobId = preRows[0].job_id;
    let jobStatus = null;
    if (preJobId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      .test(String(preJobId))) {
      const { rows: jobRows } = await client.query(
        'SELECT status::text AS status FROM jobs WHERE id = $1 FOR UPDATE', [preJobId]);
      jobStatus = jobRows[0]?.status || null;
    }
    const payment = await lockPaymentRow(client, paymentId);
    if (String(payment.job_id || '') !== String(preJobId || '')) {
      const { AppError } = require('../middleware/errorHandler');
      throw new AppError(
        'This payment hold changed while it was being verified and cannot be settled',
        409, 'payment_hold_state_invalid');
    }
    const replay = settledReplay(payment);
    if (replay) {
      const topupId = await replayBonusTopUp(
        client, payment,
        captureCents(amount ?? payment.amount, payment.capture_amount_cents, payment.currency),
        jobStatus);
      if (topupId) replay.transferId = topupId;
      return { replay };
    }
    assertJobPayableForCapture(jobStatus);
    await assertHoldSettleable(client, payment);
    assertNoPendingIncrease(payment);
    if (!payment.stripe_payment_intent_id) {
      throw new Error(`No PaymentIntent for payment ${paymentId}`);
    }
    // P3-1-F08: fresh dispute check immediately before any money movement.
    // The API-layer check runs in a transaction that commits first, so a
    // dispute opened in between must still block the capture/settle.
    await assertNoOpenDispute(client, { jobId: payment.job_id, paymentId });
    const model = chargeModel.modelOf(payment);
    if (model === 'direct' && !payment.stripe_account_id) {
      throw new Error(`No Stripe account for payment ${paymentId}`);
    }
    if (model === 'platform_hold') {
      const result = await settlePlatformHold(client, payment, { amountOverride: amount ?? null });
      if (!result.replay) {
        await auditPaymentCapture(client, {
          payment,
          actorUserId,
          chargeId: result.chargeId,
          transferId: result.transferId,
          jobId,
          req,
        });
      }
      return { settled: result, payment };
    }

    const captured = await stripe.paymentIntents.capture(
      payment.stripe_payment_intent_id,
      { amount_to_capture: captureCents(amount ?? payment.amount, payment.capture_amount_cents, payment.currency) },
      chargeModel.requestOptions(payment, {
        // Capture retries must address the same Stripe operation. The payment
        // row is the durable business identity, so this key remains stable
        // across HTTP retries and worker restarts.
        idempotencyKey: `payment-capture:${payment.id}`,
      }),
    );

    const bonusTopupTransferId = await bonusTopUpTransfer(
      payment, captureCents(amount ?? payment.amount, payment.capture_amount_cents, payment.currency),
      { client });
    const updated = await client.query(
      `UPDATE payments
       SET status = $1, stripe_charge_id = $2, updated_at = now(),
           metadata = CASE WHEN $4::text IS NULL THEN metadata
             ELSE COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('bonusTopupTransferId', $4::text) END
       WHERE id = $3 AND status = 'authorized'`,
      ['captured', captured.charges?.data?.[0]?.id || null, paymentId, bonusTopupTransferId],
    );
    if (updated.rowCount !== 1) {
      // The row was locked and authorized above, so a miss means
      // the state moved under us; fail loud instead of reporting
      // a capture the ledger never recorded. Stripe capture and
      // top-up replay idempotently on retry.
      const { AppError } = require('../middleware/errorHandler');
      throw new AppError(
        'This payment hold changed while it was being captured and needs reconciliation',
        409, 'payment_hold_state_invalid');
    }
    // G4R-B1 + G4R2-B2: direct/destination capture settles the helper;
    // record it only when the guarded transition matched and the full
    // amount was captured. A partial capture leaves the residual to
    // the amount-aware derivation instead of flipping the job paid.
    if (captureCents(amount ?? payment.amount, payment.capture_amount_cents, payment.currency)
        >= captureCents(payment.amount, null, payment.currency)) {
      await markJobPayoutPaid(client, payment.job_id);
    }
    await auditPaymentCapture(client, {
      payment,
      actorUserId,
      chargeId: captured.charges?.data?.[0]?.id || null,
      jobId,
      req,
    });
    return { captured, payment };
  }, 'payment_capture');

  if (outcome.replay) {
    return {
      success: true, paymentId,
      chargeId: outcome.replay.chargeId, replay: true,
    };
  }
  if (outcome.settled) {
    return { success: true, paymentId, chargeId: outcome.settled.chargeId };
  }
  logger.info('Payment captured', {
    paymentId,
    jobId,
    chargeId: outcome.captured.charges?.data?.[0]?.id,
    amount: outcome.captured.amount_received != null ? outcome.captured.amount_received / 100 : amount,
  });

  return {
    success: true,
    paymentId,
    chargeId: outcome.captured.charges?.data?.[0]?.id || null,
  };
}

/**
 * Capture using an existing transaction client (row must be `authorized`).
 * Used when completing a job so escrow capture rolls back with the job if Stripe fails.
 *
 * @param {import('pg').PoolClient} client
 * @param {{ id: any, amount: number, stripe_payment_intent_id: string, stripe_account_id: string }} paymentRow
 * @param {{ actorUserId?: string, req?: object }} [options]
 */
async function captureAuthorizedPaymentWithClient(client, paymentRow, { actorUserId = null, req = null } = {}) {
  if (!paymentRow || paymentRow.id == null) {
    throw new Error('Invalid payment row for capture');
  }
  // Fix round 8: never capture from the caller's snapshot. The
  // row may have been refunded, released or superseded since
  // the caller read it; re-read it FOR UPDATE on the caller's
  // transaction and gate on the fresh state. A captured row
  // replays the prior result instead of capturing again.
  const fresh = await lockPaymentRow(client, paymentRow.id);
  const replay = settledReplay(fresh);
  if (replay) {
    await replayBonusTopUp(
      client, fresh,
      captureCents(fresh.amount, fresh.capture_amount_cents, fresh.currency),
      await jobStatusForCapture(client, fresh.job_id));
    return { paymentId: fresh.id, chargeId: replay.chargeId, replay: true };
  }
  assertJobPayableForCapture(await jobStatusForCapture(client, fresh.job_id));
  await assertHoldSettleable(client, fresh);
  assertNoPendingIncrease(fresh);
  const model = chargeModel.modelOf(fresh);
  if (!fresh.stripe_payment_intent_id || (model === 'direct' && !fresh.stripe_account_id)) {
    throw new Error('Payment missing Stripe identifiers');
  }
  // P3-1-F08: same fresh dispute gate as the standalone path, before any
  // money movement including the platform_hold settle. This runs inside the
  // caller's job-completion transaction; the SELECT is a current snapshot,
  // not the API layer's earlier one.
  await assertNoOpenDispute(client, { jobId: fresh.job_id, paymentId: fresh.id });
  let chargeId = null;
  let transferId = null;
  if (model === 'platform_hold') {
    const settled = await settlePlatformHold(client, fresh);
    chargeId = settled.chargeId;
    transferId = settled.transferId;
    if (settled.replay) {
      return { paymentId: fresh.id, chargeId, replay: true };
    }
  } else {
    // Audit fix: verify with Stripe that the PaymentIntent is actually in
    // requires_capture state before capturing. Don't trust the DB status alone.
    const pi = await stripe.paymentIntents.retrieve(
      fresh.stripe_payment_intent_id,
      chargeModel.requestOptions(fresh)
    );
    if (pi.status !== 'requires_capture') {
      throw new Error(`PaymentIntent ${pi.id} is ${pi.status}, not requires_capture. Cannot capture.`);
    }

    const captured = await stripe.paymentIntents.capture(
      fresh.stripe_payment_intent_id,
      { amount_to_capture: captureCents(fresh.amount, fresh.capture_amount_cents, fresh.currency) },
      chargeModel.requestOptions(fresh, { idempotencyKey: `payment-capture:${fresh.id}` }),
    );

    const bonusTopupTransferId = await bonusTopUpTransfer(
      fresh, captureCents(fresh.amount, fresh.capture_amount_cents, fresh.currency),
      { client });
    if (bonusTopupTransferId) transferId = bonusTopupTransferId;
    const updated = await client.query(
      `UPDATE payments
       SET status = $1, stripe_charge_id = $2, updated_at = now(),
           metadata = CASE WHEN $4::text IS NULL THEN metadata
             ELSE COALESCE(metadata, '{}'::jsonb) || jsonb_build_object('bonusTopupTransferId', $4::text) END
       WHERE id = $3 AND status = 'authorized'`,
      ['captured', captured.charges?.data?.[0]?.id || null, fresh.id, bonusTopupTransferId],
    );
    if (updated.rowCount !== 1) {
      const { AppError } = require('../middleware/errorHandler');
      throw new AppError(
        'This payment hold changed while it was being captured and needs reconciliation',
        409, 'payment_hold_state_invalid');
    }
    // G4R-B1 + G4R2-B2: record settlement only on a matched transition
    // with a full capture; partial captures derive amount-aware.
    if (captureCents(fresh.amount, fresh.capture_amount_cents, fresh.currency)
        >= captureCents(fresh.amount, null, fresh.currency)) {
      await markJobPayoutPaid(client, fresh.job_id);
    }
    chargeId = captured.charges?.data?.[0]?.id || null;

    logger.info('Payment captured (in job transaction)', {
      paymentId: fresh.id,
      chargeId,
    });
  }

  // P3-11-F13: audit the escrow capture inside the caller's transaction so
  // the capture and its audit row commit or roll back together.
  await auditPaymentCapture(client, {
    payment: fresh,
    actorUserId,
    chargeId,
    transferId,
    req,
  });

  return { paymentId: fresh.id, chargeId };
}

/**
 * Review P3-791: the payment row reaches `authorized` only through the Connect
 * webhook. When that webhook is missing or late, ask Stripe directly: if the
 * job's latest open PaymentIntent is in requires_capture, mark the row
 * authorized (inside the caller's transaction) and return it. Returns null
 * when there is nothing to reconcile.
 */
async function reconcileJobAuthorizationFromStripe(client, jobId) {
  const { rows } = await client.query(
    `SELECT id, amount, stripe_payment_intent_id, stripe_account_id, status
       FROM payments
      WHERE job_id = $1
        AND status IN ('pending', 'requires_payment_method', 'requires_confirmation', 'requires_action', 'processing')
        AND stripe_payment_intent_id IS NOT NULL
        AND stripe_account_id IS NOT NULL
      ORDER BY created_at DESC
      LIMIT 1
      FOR UPDATE`,
    [jobId],
  );
  const row = rows[0];
  if (!row) return null;
  const pi = await stripe.paymentIntents.retrieve(row.stripe_payment_intent_id, { stripeAccount: row.stripe_account_id });
  if (pi.status !== 'requires_capture') return null;
  const updated = await client.query(
    `UPDATE payments SET status = 'authorized', updated_at = now()
      WHERE id = $1 AND status = $2
      RETURNING id, amount, stripe_payment_intent_id, stripe_account_id, status, capture_amount_cents, pending_increase_cents,
                charge_model, destination_account_id, currency, metadata`,
    [row.id, row.status],
  );
  if (!updated.rows[0]) return null;
  logger.warn('Payment authorization reconciled from Stripe (Connect webhook missing or late)', {
    paymentId: row.id, jobId, paymentIntentId: row.stripe_payment_intent_id,
  });
  return updated.rows[0];
}
/**
 * platform_hold payments were charged up front and the money sits on the
 * platform. Completion pays the helper with a Transfer (net of the platform
 * fee) tied to the original charge, and refunds anything a change order
 * removed. Idempotent per payment row.
 */

// Commission prorate on the real capture path (fix round 2
// MED): a reduced final amount (change-order decrease) keeps
// only the settled share of the stamped fee, bonus or not.
// Taking the full stamped fee on a partial settlement over-kept
// commission and underpaid the helper. With bonus tender the
// settled gross share is (final + bonusShare) / (charged +
// bonusPaid); at a full settlement that is exactly the stamped
// fee. Pure, exported for unit tests.
function platformHoldFeeMinor({ charged, finalAmount, bonusPaid, bonusShare, stampedFeeMinor }) {
  const stampedFee = Math.max(0, Number(stampedFeeMinor) || 0);
  const grossAmount = finalAmount + bonusShare;
  if (bonusPaid > 0) {
    return Math.min(grossAmount, charged + bonusPaid > 0
      ? Math.floor((stampedFee * grossAmount) / (charged + bonusPaid)) : stampedFee);
  }
  const feeRatio = charged > 0 ? stampedFee / charged : 0;
  return Math.min(finalAmount, Math.round(finalAmount * feeRatio));
}

async function settlePlatformHold(client, paymentSnapshot, { amountOverride = null } = {}) {
  if (!paymentSnapshot || paymentSnapshot.id == null) {
    throw new Error('Platform-held payment has no payment row');
  }
  // Fix round 8 HIGH: re-read and lock the payment row, then
  // gate on its fresh refund state before any Stripe money
  // moves. The snapshot is never trusted: a refunded, released
  // or release-marked hold refuses 409, and a proven prior
  // settle replays its result. The lock is held to the
  // caller's commit, so a refund release that takes the same
  // row lock (hand-back, no-show, cancel sweep, onCancelled)
  // either lands entirely before this check or waits until
  // the settle commits and then sees a captured row.
  const paymentRow = await lockPaymentRow(client, paymentSnapshot.id);
  const replay = settledReplay(paymentRow);
  if (replay) return replay;
  await assertHoldSettleable(client, paymentRow);
  assertNoPendingIncrease(paymentRow);
  if (!paymentRow.destination_account_id) throw new Error('Platform-held payment has no helper account');
  if (!paymentRow.stripe_payment_intent_id) throw new Error('Platform-held payment has no PaymentIntent');
  // Tier-3 platform-held payments are released with a Stripe Transfer. Keep
  // this gate at the release boundary as well as at intent creation: a helper
  // can lose payout eligibility while a job is in progress. Missing or stale
  // Connect state fails closed so funds remain on the platform for review.
  const { rows: payoutRows } = await client.query(
    `SELECT payouts_enabled
       FROM connect_accounts
      WHERE stripe_account_id = $1
      LIMIT 1`,
    [paymentRow.destination_account_id],
  );
  if (!payoutRows[0]?.payouts_enabled) {
    const { AppError } = require('../middleware/errorHandler');
    throw new AppError(
      'The helper payout account is not enabled. Payouts must be enabled before escrow can be released.',
      409,
      'helper_payouts_not_ready',
    );
  }
  // Expand the charge so a refund already created at Stripe
  // (webhook not yet stamped locally) is visible here. A
  // refunded charge settles nothing: the money already went
  // back to the customer. This also refuses a retry after this
  // settle's own over-hold refund landed but its transaction
  // rolled back; that state needs reconciliation, not a blind
  // transfer beside a refund whose local record is missing.
  const pi = await stripe.paymentIntents.retrieve(
    paymentRow.stripe_payment_intent_id, { expand: ['latest_charge'] });
  if (pi.status !== 'succeeded') {
    throw new Error(`PaymentIntent ${pi.id} is ${pi.status}, not succeeded. Cannot settle platform hold.`);
  }
  const charge = pi.latest_charge && typeof pi.latest_charge === 'object'
    ? pi.latest_charge : null;
  if (charge && Number(charge.amount_refunded || 0) > 0) {
    const { AppError } = require('../middleware/errorHandler');
    throw new AppError(
      'This payment hold was already refunded or released and cannot be settled',
      409, 'payment_hold_refunded');
  }
  const charged = Number(pi.amount_received ?? pi.amount);
  // A caller amount can only lower the settle, never raise it
  // above the fresh row amount.
  const settleAmount = amountOverride == null
    ? paymentRow.amount
    : Math.min(Number(amountOverride) || 0, Number(paymentRow.amount) || 0);
  const finalAmount = Math.min(charged, captureCents(settleAmount, paymentRow.capture_amount_cents, paymentRow.currency));
  const meta = paymentMeta(paymentRow);
  // Bonus tender (slice D): the platform-held charge carried only
  // the cash remainder. Settlement grosses back up by the bonus
  // portion (scaled to the captured fraction) and the fee is the
  // gross fee stamped at intent creation, so the helper transfer
  // is the full net and the platform funds the difference. The
  // bind holds the spend/restore reference lock on this client
  // to the caller's commit (fix round 8), so a restore cannot
  // land between the net read and the transfer.
  let bonusPaid = Math.max(0, Number(meta.bonus_paid_minor) || 0);
  if (bonusPaid > 0 && paymentRow.job_id) {
    const { bindNetJobBonus } = require('./jobBonusNet');
    const { rows } = await client.query(
      'SELECT id, client_id, bonus_paid_minor FROM jobs WHERE id = $1', [paymentRow.job_id]);
    if (rows[0]) {
      const bound = await bindNetJobBonus(client, {
        job: rows[0], currencyCode: String(paymentRow.currency || 'usd').toUpperCase(),
        capMinor: bonusPaid, rewriteStamp: false,
      });
      bonusPaid = bound.boundMinor;
    }
  }
  const bonusShare = charged > 0 ? Math.floor(bonusPaid * Math.min(1, finalAmount / charged)) : 0;
  const grossAmount = finalAmount + bonusShare;
  const fee = platformHoldFeeMinor({
    charged, finalAmount, bonusPaid, bonusShare,
    stampedFeeMinor: meta.platform_fee_cents,
  });
  const chargeId = typeof pi.latest_charge === 'string' ? pi.latest_charge : pi.latest_charge?.id || pi.charges?.data?.[0]?.id || null;
  if (finalAmount < charged) {
    const holdRefund = await stripe.refunds.create(
      { payment_intent: pi.id, amount: charged - finalAmount, reason: 'requested_by_customer' },
      { idempotencyKey: `payment-hold-refund:${paymentRow.id}` },
    );
    if (!holdRefund || typeof holdRefund.id !== 'string' || !holdRefund.id.trim()) {
      throw new Error('Stripe hold refund did not return a refund id');
    }
    if (holdRefund.status && holdRefund.status !== 'succeeded') {
      throw new Error(`Stripe hold refund not succeeded (${holdRefund.status}); settlement withheld`);
    }
    // P3-3-F07: the over-hold difference goes back to the customer; tell
    // them it was issued (in-app + email). Best-effort; the refund is settled.
    if (paymentRow.payer_id) {
      notifyRefundIssued({
        userId: paymentRow.payer_id,
        idempotencyKey: `payment-hold-refund:${paymentRow.id}:issued`,
        amountCents: charged - finalAmount,
        currency: String(pi.currency || paymentRow.currency || 'usd').toUpperCase(),
        surface: 'job_payment',
        referenceId: paymentRow.job_id || paymentRow.id,
        refundId: holdRefund.id || null,
        actionUrl: paymentRow.job_id ? `/jobs/${paymentRow.job_id}` : null,
      }).catch((err) => logger.warn('[paymentCapture] hold-refund notification failed', {
        paymentId: paymentRow.id,
        error: err.message,
      }));
    }
  }
  let transferId = null;
  if (grossAmount - fee > 0) {
    const transfer = await payoutRails.executeTransfer({
      purpose: 'platform_hold_settlement',
      stripe,
      amountMinor: grossAmount - fee,
      currency: String(pi.currency || paymentRow.currency || 'usd').toLowerCase(),
      destinationAccountId: paymentRow.destination_account_id,
      // A bonus-grossed transfer can exceed the cash charge, so it
      // draws on the platform balance instead of the charge alone.
      sourceTransaction: chargeId && bonusShare <= 0 ? chargeId : undefined,
      transferGroup: pi.transfer_group || undefined,
      metadata: { payment_id: String(paymentRow.id), job_id: String(pi.metadata?.job_id || '') },
      idempotencyKey: `payment-hold-transfer:${paymentRow.id}`,
      referenceError: { message: 'Stripe hold transfer did not return a transfer id' },
    });
    transferId = transfer.id;
  }
  const updated = await client.query(
    `UPDATE payments
        SET status = 'captured', stripe_charge_id = COALESCE($2, stripe_charge_id), stripe_transfer_id = $3,
            payment_hold_status = 'released', captured_at = NOW(), released_at = NOW(), updated_at = NOW(),
            metadata = (COALESCE(metadata, '{}'::jsonb)
              || '{"platformHoldSettled":true}'::jsonb
              || CASE WHEN $4::text IS NULL THEN '{}'::jsonb
                   ELSE jsonb_build_object('bonusTopupTransferId', $4::text) END)
      WHERE id = $1 AND status = 'authorized'`,
    [paymentRow.id, chargeId, transferId, bonusShare > 0 ? transferId : null],
  );
  if (updated.rowCount !== 1) {
    // Locked and authorized above, so a miss is a state move
    // that must surface, not a settle success. The transfer
    // replays under its idempotency key on a reconciled retry.
    const { AppError } = require('../middleware/errorHandler');
    throw new AppError(
      'This payment hold changed while it was being settled and needs reconciliation',
      409, 'payment_hold_state_invalid');
  }
  // G4R-B1 + G4R2-B2: record settlement only when the guarded
  // transition matched, an actual transfer paid the helper (net > 0),
  // and the full charged amount settled. A net<=0 hold with no
  // transfer, or a reduced final amount, derives amount-aware instead
  // of flipping the job paid.
  if (transferId && finalAmount >= charged) {
    await markJobPayoutPaid(client, paymentRow.job_id);
  }
  logger.info('Platform-held payment settled', { paymentId: paymentRow.id, transferId, finalAmount, fee, bonusShare });
  return { paymentId: paymentRow.id, chargeId, transferId };
}

module.exports = { platformHoldFeeMinor, settlePlatformHold, bonusTopUpTransfer, captureAuthorizedPayment, captureAuthorizedPaymentWithClient, captureCents, assertNoPendingIncrease, assertNoOpenDispute, DISPUTE_BLOCKING_STATUSES, reconcileJobAuthorizationFromStripe };
