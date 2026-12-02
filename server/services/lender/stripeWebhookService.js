'use strict';

const pool = require('../../db');
const fundingService = require('./fundingService');
const { notifyLender } = require('./notifications');
const logger = require('../../utils/logger');

async function findCommitmentByIntent(paymentIntentId) {
  if (!paymentIntentId) return null;
  const { rows } = await pool.query(
    `SELECT id, lender_user_id, status, payment_method, stripe_payment_intent_id, amount_cents
       FROM lender_commitments
      WHERE stripe_payment_intent_id = $1
      LIMIT 1`,
    [paymentIntentId],
  );
  return rows[0] || null;
}

async function findCommitmentForPaymentIntent({ commitmentId, paymentIntentId }) {
  if (commitmentId) {
    const { rows } = await pool.query('SELECT * FROM lender_commitments WHERE id = $1', [commitmentId]);
    const c = rows[0];
    if (!c) return null;
    if (c.stripe_payment_intent_id && paymentIntentId && c.stripe_payment_intent_id !== paymentIntentId) return null;
    return c;
  }
  return findCommitmentByIntent(paymentIntentId);
}

async function recordWebhookEvent(eventType, commitmentId, stripeEventId) {
  try {
    await pool.query(
      `INSERT INTO lender_audit_events (event_type, entity_type, entity_id, payload)
       VALUES ($1, 'lender_commitment', $2, $3::jsonb)`,
      [`stripe_${eventType}`, commitmentId, JSON.stringify({ stripeEventId })],
    );
  } catch (err) {
    logger.warn('[lender] webhook audit write failed', { error: err.message });
  }
}

/**
 * Returns true when the event was handled as a lender funding event.
 */
async function applyLenderStripeWebhookEvent({ type, object: pi, livemode, account }) {
  // Only lender funding intents carry lender_commitment_id (see stripeFunding.js).
  if (account) return false;
  const commitmentId = pi?.metadata?.lender_commitment_id;
  if (!commitmentId) return false;

  const commitment = await findCommitmentForPaymentIntent({
    commitmentId,
    paymentIntentId: pi?.id,
  });
  if (!commitment) return false;
  const receivedCents = Number(pi.amount_received ?? pi.amount ?? 0);
  const currency = String(pi.currency || '').toLowerCase();
  if (receivedCents > 0 && receivedCents !== Number(commitment.amount_cents)) return false;
  if (currency && currency !== 'usd') return false;
  if (process.env.NODE_ENV === 'production' && livemode !== true) return false;

  const eventId = pi?.id ? `${type}:${pi.id}` : type;

  if (type === 'payment_intent.succeeded') {
    const chargeId = pi.latest_charge || pi.charges?.data?.[0]?.id || null;
    await fundingService.confirmFunds({
      commitmentId: commitment.id,
      interestStartsAt: new Date(),
      stripeChargeId: chargeId,
    });
    await recordWebhookEvent(type, commitment.id, eventId);
    return true;
  }

  if (type === 'payment_intent.payment_failed') {
    await fundingService.markFundingFailed({
      commitmentId: commitment.id,
      code: pi.last_payment_error?.code || 'payment_failed',
      reason: pi.last_payment_error?.message || 'ACH or card payment failed',
    });
    await notifyLender(commitment.lender_user_id, 'lender_funding_failed', {
      context: { commitmentId: commitment.id, linkUrl: '/lender/dashboard' },
    });
    await recordWebhookEvent(type, commitment.id, eventId);
    return true;
  }

  if (type === 'payment_intent.canceled') {
    await fundingService.markFundingFailed({
      commitmentId: commitment.id,
      code: 'payment_intent_canceled',
      reason: 'Payment intent was canceled',
    });
    await recordWebhookEvent(type, commitment.id, eventId);
    return true;
  }

  return false;
}

async function applyLenderChargeDisputeWebhook({ type, dispute, charge }) {
  const piId = charge?.payment_intent || dispute?.payment_intent;
  const commitment = await findCommitmentByIntent(typeof piId === 'string' ? piId : piId?.id || null);
  if (!commitment) return false;

  if (type === 'charge.dispute.created') {
    await fundingService.markDisputedOrRefunded({
      commitmentId: commitment.id,
      status: 'disputed',
      code: dispute?.reason || 'dispute_created',
    });
    await notifyLender(commitment.lender_user_id, 'lender_funding_disputed', {
      context: { commitmentId: commitment.id, linkUrl: '/lender/dashboard' },
    });
    return true;
  }

  if (type === 'charge.dispute.closed') {
    if (dispute?.status === 'lost') {
      await fundingService.markDisputedOrRefunded({
        commitmentId: commitment.id,
        status: 'refunded',
        code: 'dispute_lost',
      });
      await notifyLender(commitment.lender_user_id, 'lender_funding_refunded', {
        context: { commitmentId: commitment.id, linkUrl: '/lender/dashboard' },
      });
      return true;
    }
    if (dispute?.status === 'won') {
      await fundingService.recoverDisputeWon({ commitmentId: commitment.id });
      return true;
    }
  }

  return false;
}

async function applyLenderRefundWebhook(charge) {
  const commitment = await findCommitmentByIntent(charge?.payment_intent);
  if (!commitment) return false;
  if (charge.refunded !== true && !(charge.amount_refunded > 0)) return false;
  const refunded = Number(charge.amount_refunded || 0);
  const charged = Number(charge.amount || commitment.amount_cents);
  if (refunded > 0 && refunded < charged) {
    logger.warn('[lender] partial refund ignored for commitment ledger', {
      commitmentId: commitment.id,
      refunded,
      charged,
    });
    return false;
  }
  await fundingService.markDisputedOrRefunded({
    commitmentId: commitment.id,
    status: 'refunded',
    code: 'stripe_refund',
  });
  await notifyLender(commitment.lender_user_id, 'lender_funding_refunded', {
    context: { commitmentId: commitment.id, linkUrl: '/lender/dashboard' },
  });
  return true;
}

module.exports = {
  applyLenderStripeWebhookEvent,
  applyLenderChargeDisputeWebhook,
  applyLenderRefundWebhook,
};