const stripe = require('../practice/stripeClient.js').getStripeClient();
const logger = require('../utils/logger');

/**
 * Issue a refund for a payment intent.
 * Supports full or partial refund.
 *
 * Outbound transfers do not live here: every provider transfer,
 * connected-account payout, and reversal goes through the payout rail
 * registry (services/payoutRails). The old releaseEscrow helper was
 * deleted in that migration: it had no callers, no idempotency key,
 * no payouts-enabled check, and passed a PaymentIntent id as
 * source_transaction.
 */
exports.issueRefund = async (paymentIntentId, amount = null, idempotencyKey = null) => {
  if (!stripe) {
    const error = new Error('Stripe is not configured in this practice deployment');
    error.code = 'practice_payment_simulation_required';
    throw error;
  }
  try {
    const refundData = { payment_intent: paymentIntentId };
    if (amount) refundData.amount = amount;
    const options = idempotencyKey ? { idempotencyKey } : undefined;
    const refund = await stripe.refunds.create(refundData, options);
    logger.info('Refund issued', { refundId: refund.id, paymentIntentId });
    return refund;
  } catch (err) {
    logger.error('Issue refund failed', { paymentIntentId, error: err.message });
    throw err;
  }
};
