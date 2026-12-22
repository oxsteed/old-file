/**
 * cancellationFeeService.js
 *
 * Collects the cancellation recognition fee from a customer's saved Stripe
 * payment method and transfers the helper's share to their Connect account.
 *
 * Called fire-and-forget from jobController after the DB transaction commits.
 * All errors are logged; none are re-thrown (so they never affect the HTTP response).
 *
 * Flow:
 *  1. Look up customer's stripe_customer_id.
 *  2. Find their default (or first) saved card.
 *  3. Create + confirm a PaymentIntent (off_session) to charge the fee.
 *  4. Look up helper's stripe_account_id from connect_accounts.
 *  5. Transfer feeToHelper cents to the helper's Connect account.
 *  6. Update cancellation_fees row → status 'collected' on a completed
 *     transfer, or 'transfer_pending' when the helper transfer failed after
 *     the charge (fail-closed: the helper share must be retried, never
 *     silently settled).
 *
 * If the customer has no saved payment method the fee is left at status
 * 'pending' so it can be collected later (e.g. on their next checkout).
 */

const pool   = require('../db');
const logger = require('../utils/logger');
const { isDiditVerificationFresh } = require('../utils/diditGate');
const { assertSanctionsClear } = require('./sanctionsScreeningService');
const payoutRails = require('./payoutRails');

let stripe;
try {
  if (process.env.STRIPE_SECRET_KEY) {
    stripe = require('../practice/stripeClient.js').getStripeClient();
  }
} catch (_) {
  /* Stripe not available in this environment — fee collection will be skipped */
}

/**
 * collectCancellationFee
 *
 * @param {Object} opts
 * @param {number} opts.feeRecordId    - cancellation_fees.id
 * @param {string} opts.customerId     - users.id (UUID) of the payer
 * @param {string} opts.helperId       - users.id (UUID) of the payee
 * @param {number} opts.feeTotalCents  - gross amount to charge the customer
 * @param {number} opts.feeToHelper    - amount to transfer to helper's Connect account
 */
async function collectCancellationFee({ feeRecordId, customerId, helperId, feeTotalCents, feeToHelper }) {
  if (!stripe) {
    logger.warn('cancellationFeeService: Stripe not initialised — skipping fee collection', { feeRecordId });
    return;
  }

  if (!feeRecordId || !feeTotalCents || feeTotalCents <= 0) {
    return; // nothing to do
  }

  // A cancellation fee can move value to a helper just like any other
  // payout. Fail closed before charging the customer unless the beneficiary
  // has a fresh identity, a payout-enabled Connect account, and a clear
  // sanctions screening.
  if (feeToHelper > 0) {
    try {
      const eligibility = await pool.query(
        `SELECT u.w9_completed, u.didit_status, u.didit_verified_at, u.didit_enforcement_required,
                ca.stripe_account_id, ca.payouts_enabled
           FROM users u
           LEFT JOIN connect_accounts ca ON ca.user_id = u.id AND ca.status = 'active'
          WHERE u.id = $1 AND u.is_active = TRUE
          LIMIT 1`,
        [helperId]
      );
      const helper = eligibility.rows[0];
      const identityVerified = helper?.didit_status === 'verified'
        && isDiditVerificationFresh(helper.didit_verified_at);
      if (!helper || !helper.w9_completed || !identityVerified || !helper.stripe_account_id || helper.payouts_enabled !== true) {
        await markFeePending(feeRecordId, 'helper_payout_eligibility_required');
        logger.warn('cancellationFeeService: helper payout eligibility gate blocked collection', { feeRecordId, helperId });
        return;
      }
      await assertSanctionsClear(pool, {
        subjectType: 'customer',
        subjectId: helperId,
        context: { operation: 'cancellation_fee_helper_transfer' },
      });
    } catch (err) {
      await markFeePending(feeRecordId, err.code || 'helper_payout_compliance_required');
      logger.warn('cancellationFeeService: helper payout compliance gate blocked collection', { feeRecordId, helperId, error: err.message });
      return;
    }
  }

  // ── 1. Get customer's Stripe customer ID ───────────────────────────────────
  const customerRow = await pool.query(
    'SELECT stripe_customer_id FROM users WHERE id = $1',
    [customerId]
  );
  const stripeCustomerId = customerRow.rows[0]?.stripe_customer_id;

  if (!stripeCustomerId) {
    logger.info('cancellationFeeService: customer has no Stripe customer ID — fee left pending', {
      feeRecordId, customerId
    });
    await markFeePending(feeRecordId, 'no_stripe_customer');
    return;
  }

  // ── 2. Find a saved payment method ────────────────────────────────────────
  let paymentMethodId;
  try {
    const methods = await stripe.customers.listPaymentMethods(stripeCustomerId, { type: 'card', limit: 1 });
    paymentMethodId = methods.data[0]?.id;
  } catch (err) {
    logger.error('cancellationFeeService: failed to list payment methods', {
      feeRecordId, stripeCustomerId, error: err.message
    });
  }

  if (!paymentMethodId) {
    logger.info('cancellationFeeService: no saved card found — fee left pending', {
      feeRecordId, customerId
    });
    await markFeePending(feeRecordId, 'no_payment_method');
    return;
  }

  // ── 3. Charge the customer ────────────────────────────────────────────────
  let chargeId;
  let paymentIntentId;
  try {
    const intent = await stripe.paymentIntents.create({
      amount:               feeTotalCents,
      currency:             'usd',
      customer:             stripeCustomerId,
      payment_method:       paymentMethodId,
      confirm:              true,
      off_session:          true,
      description:          'OxSteed job cancellation recognition fee',
      metadata: {
        fee_record_id: String(feeRecordId),
        payer_id:      customerId,
        payee_id:      helperId,
        type:          'cancellation_fee',
      },
    });

    paymentIntentId = typeof intent?.id === 'string' ? intent.id.trim() : '';
    // The charge ID lives on the latest_charge field
    chargeId = typeof intent.latest_charge === 'string'
      ? intent.latest_charge
      : intent.latest_charge?.id;
    chargeId = typeof chargeId === 'string' ? chargeId.trim() : '';
    if (!paymentIntentId || !chargeId) {
      throw new Error('Stripe returned an unusable cancellation-fee charge response');
    }

    logger.info('cancellationFeeService: customer charge succeeded', {
      feeRecordId, paymentIntentId, chargeId, feeTotalCents
    });
  } catch (err) {
    logger.error('cancellationFeeService: Stripe charge failed', {
      feeRecordId, stripeCustomerId, error: err.message, code: err.code
    });
    await markFeeFailed(feeRecordId, err.message);
    return;
  }

  // ── 4. Get helper's Connect account ───────────────────────────────────────
  let helperStripeAccountId;
  if (feeToHelper > 0) {
    try {
      const connectRow = await pool.query(
        'SELECT stripe_account_id, payouts_enabled FROM connect_accounts WHERE user_id = $1 AND status = $2 AND payouts_enabled = TRUE LIMIT 1',
        [helperId, 'active']
      );
      helperStripeAccountId = connectRow.rows[0]?.stripe_account_id;
    } catch (err) {
      logger.warn('cancellationFeeService: could not look up helper Connect account', {
        feeRecordId, helperId, error: err.message
      });
    }
  }

  // ── 5. Transfer helper's share to their Connect account ───────────────────
  // P3-10-F14: fail closed. If the helper transfer cannot be completed, the
  // fee row must NOT read 'collected': the helper's share is sitting with
  // the platform and needs retry/reconciliation. 'transfer_pending' keeps
  // the row visible to finance instead of silently settling it.
  let transferId;
  let transferFailureReason = null;
  if (helperStripeAccountId && feeToHelper > 0) {
    try {
      // Deterministic idempotency key (this leg had none): a retry
      // after a crash between the provider call and the fee-row update
      // dedupes instead of paying the helper twice.
      const transfer = await payoutRails.executeTransfer({
        purpose: 'cancellation_fee_helper_share',
        stripe,
        amountMinor: feeToHelper,
        currency: 'usd',
        destinationAccountId: helperStripeAccountId,
        sourceTransaction: chargeId,
        description: 'Cancellation recognition fee — helper share',
        metadata: {
          fee_record_id: String(feeRecordId),
          payer_id: String(customerId),
          payee_id: String(helperId),
          type: 'cancellation_fee_transfer',
        },
        idempotencyKey: `cancellation-fee-transfer:${feeRecordId}`,
      });
      transferId = transfer.id;
      logger.info('cancellationFeeService: helper transfer succeeded', {
        feeRecordId, transferId, feeToHelper, helperStripeAccountId
      });
    } catch (err) {
      // Transfer failure is non-fatal to the charge, but the fee row must
      // not settle: mark transfer_pending below so it can be retried.
      transferFailureReason = String(err.message || 'stripe_transfer_failed').slice(0, 500);
      logger.error('cancellationFeeService: helper transfer FAILED after successful charge — NEEDS MANUAL RECONCILIATION', {
        feeRecordId, chargeId, feeToHelper, helperStripeAccountId, error: err.message
      });
    }
  } else if (feeToHelper > 0) {
    // The pre-charge eligibility gate requires an active, payouts-enabled
    // Connect account, so this path should not happen; treat it as a
    // transfer failure rather than settling silently.
    transferFailureReason = 'helper_connect_account_unavailable';
    logger.warn('cancellationFeeService: helper has no active Connect account — transfer skipped', {
      feeRecordId, helperId, feeToHelper
    });
  }

  // ── 6. Mark fee in DB ──────────────────────────────────────────────────────
  // P3-10-F14: never settle the row while the helper transfer is
  // outstanding. 'transfer_pending' records the successful charge and the
  // transfer failure so finance can retry; only a completed transfer marks
  // the fee 'collected'.
  try {
    const transferPending = feeToHelper > 0 && !transferId;
    await pool.query(
      `UPDATE cancellation_fees SET
         status             = $4,
         stripe_charge_id   = $1,
         stripe_transfer_id = $2,
         failure_reason     = $5,
         collected_at       = NOW(),
         updated_at         = NOW()
       WHERE id = $3`,
      [
        chargeId || paymentIntentId,
        transferId || null,
        feeRecordId,
        transferPending ? 'transfer_pending' : 'collected',
        transferPending ? transferFailureReason : null,
      ]
    );
  } catch (dbErr) {
    logger.error('cancellationFeeService: failed to update fee record after successful charge', {
      feeRecordId, chargeId, transferId, error: dbErr.message
    });
  }
}

// ── Helpers ────────────────────────────────────────────────────────────────

async function markFeePending(feeRecordId, reason) {
  try {
    await pool.query(
      `UPDATE cancellation_fees SET
         status         = 'pending',
         failure_reason = $1,
         updated_at     = NOW()
       WHERE id = $2`,
      [reason, feeRecordId]
    );
  } catch (_) { /* non-fatal */ }
}

async function markFeeFailed(feeRecordId, reason) {
  try {
    await pool.query(
      `UPDATE cancellation_fees SET
         status         = 'failed',
         failure_reason = $1,
         updated_at     = NOW()
       WHERE id = $2`,
      [reason?.slice(0, 500), feeRecordId]
    );
  } catch (_) { /* non-fatal */ }
}

module.exports = { collectCancellationFee };
