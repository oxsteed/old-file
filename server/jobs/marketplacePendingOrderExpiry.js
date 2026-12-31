'use strict';

// MK-02: a pending marketplace order holds reserved stock. When the
// buyer abandons checkout, the hold must not last forever: after
// two hours the order expires, its PaymentIntent is cancelled
// (MK-03), and the reservation is released back to sellable stock.
//
// Review fix (HIGH 1, D-2214): expiry reconciles with Stripe
// BEFORE cancelling. A succeeded PaymentIntent transitions the
// order to paid and commits stock instead of expiring a paid
// order; an unverifiable payment state skips the order for the
// next run instead of stranding the buyer's money.
// Review fix (LOW 9): batches drain in a loop with a hard cap, so
// a backlog larger than one batch clears in one run without an
// unbounded sweep; the fence is asserted per batch and per order.

const cron = require('node-cron');
const pool = require('../db');
const logger = require('../utils/logger');
const { withFencedJobLock } = require('./jobLockingService');
const { withTransaction } = require('../utils/transaction');
const {
  releaseStockForOrder,
  reconcileOrderPaymentBeforeCancel,
} = require('../services/marketplaceStock');

const JOB_NAME = 'marketplace-pending-order-expiry';
const EXPIRY_MINUTES = 120;
const BATCH_SIZE = 50;
const MAX_BATCHES = 20;

async function runMarketplacePendingOrderExpiry({ stripe = null } = {}) {
  const stripeClient = stripe
    || (require('../practice/stripeClient.js').getStripeClient());
  let expired = 0;
  let paid = 0;
  let skipped = 0;
  await withFencedJobLock(JOB_NAME, async (fence) => {
    for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
      fence.assertActive();
      const { rows } = await pool.query(
        `SELECT id FROM marketplace_orders
          WHERE status = 'pending'
            AND COALESCE(payment_method, '') <> 'manual_direct'
            AND hub_marketplace_order_id IS NULL
            AND created_at < NOW() - ($1 || ' minutes')::interval
          ORDER BY created_at ASC
          LIMIT $2`,
        [String(EXPIRY_MINUTES), BATCH_SIZE]
      );
      if (!rows.length) break;
      let progressed = 0;
      for (const row of rows) {
        fence.assertActive();
        let reconciled;
        try {
          reconciled = await reconcileOrderPaymentBeforeCancel(pool, stripeClient, row.id);
        } catch (err) {
          // Money fails closed: leave the order pending and retry
          // next run rather than cancelling a possibly-paid order.
          skipped += 1;
          logger.warn('Skipping marketplace order expiry; payment state unverified', {
            orderId: row.id, error: err.message, code: err.code || null,
          });
          continue;
        }
        if (reconciled.paid) {
          paid += 1;
          progressed += 1;
          continue;
        }
        const moved = await withTransaction(pool, async (client) => {
          const { rows: cancelled } = await client.query(
            `UPDATE marketplace_orders
                SET status = 'cancelled', refund_reason = 'Checkout expired',
                    updated_at = CURRENT_TIMESTAMP
              WHERE id = $1 AND status = 'pending' AND hub_marketplace_order_id IS NULL
              RETURNING id, customer_id, bonus_paid_minor, credit_paid_minor`,
            [row.id]
          );
          if (!cancelled.length) return false;
          await releaseStockForOrder(client, row.id);
          // D-2478: expiry releases the promo reservation.
          await require('../services/promoRedemptionService').reversePromo(client, {
            surface: 'marketplace', referenceId: row.id, reason: 'checkout_expired' });
          return cancelled[0];
        });
        if (moved && Math.max(0, Number(moved.bonus_paid_minor) || 0) > 0) {
          await require('../services/bonusTenderService').restoreBonusTenderFull({
            userId: moved.customer_id, currencyCode: 'USD',
            referenceType: 'marketplace_order', referenceId: String(row.id),
            reason: 'checkout_expired',
          });
        }
        if (moved && Math.max(0, Number(moved.credit_paid_minor) || 0) > 0) {
          await require('../services/marketplaceCreditTender').restoreCreditTender({
            orderId: row.id, creditPaidMinor: Number(moved.credit_paid_minor),
            reason: 'checkout_expired',
          });
        }
        if (moved) {
          expired += 1;
          progressed += 1;
        }
      }
      // A batch of only skipped orders would repeat forever inside
      // this run; stop and let the next scheduled run retry them.
      if (!progressed || rows.length < BATCH_SIZE) break;
    }
  }, 300);
  if (expired || paid || skipped) {
    logger.info('Expired stale pending marketplace orders', { expired, paid, skipped });
  }
  return { expired, paid, skipped };
}

// D-2581: a manual-proof promo reserve expires with its payment
// record. Bounded batch, same transaction per record: the record
// expires, the promo releases its slot, and the audit event lands
// together, so a held code can never strand past its TTL.
async function runManualProofPromoExpiry() {
  const { rows } = await pool.query(
    `SELECT id FROM main_app_payment_requests
      WHERE status IN ('requested', 'viewed')
        AND expires_at IS NOT NULL AND expires_at < NOW()
        AND (metadata->>'promoCode' IS NOT NULL
          OR metadata->>'checkoutCart' = 'true')
      ORDER BY expires_at ASC LIMIT $1`, [BATCH_SIZE]);
  let expired = 0;
  for (const row of rows) {
    const moved = await withTransaction(pool, async (client) => {
      const { rows: updated } = await client.query(
        `UPDATE main_app_payment_requests
            SET status = 'expired', updated_at = NOW()
          WHERE id = $1 AND status IN ('requested', 'viewed')
            AND expires_at IS NOT NULL AND expires_at < NOW()
          RETURNING *`, [row.id]);
      if (!updated.length) return false;
      await require('../services/manualProofPromoService').releaseManualProofPromo(client, {
        paymentRequest: updated[0], actorUserId: null });
      // Full manual order expires with its record: parent cancels,
      // reserved stock releases, proof fingerprint frees.
      await require('../services/marketplaceManualOrder')
        .cancelManualOrderInTransaction(client, {
          paymentRequest: updated[0], status: 'expired' });
      await client.query(
        `INSERT INTO main_app_payment_request_events
           (payment_request_id, actor_user_id, event_type, details)
         VALUES ($1, NULL, 'expired', $2::jsonb)`,
        [row.id, JSON.stringify({ promoReleased: true })]);
      return true;
    });
    if (moved) expired += 1;
  }
  if (expired) logger.info('Expired manual-proof promo reserves', { expired });
  return { expired };
}

function startMarketplacePendingOrderExpiryJob() {
  const task = cron.schedule('*/15 * * * *', () => {
    runMarketplacePendingOrderExpiry()
      .then(() => runManualProofPromoExpiry())
      .catch((err) => {
      logger.error('Marketplace pending order expiry failed', { error: err.message });
    });
  }, { timezone: 'UTC' });
  return { stop: () => task.stop() };
}

module.exports = {
  JOB_NAME,
  EXPIRY_MINUTES,
  BATCH_SIZE,
  MAX_BATCHES,
  runMarketplacePendingOrderExpiry,
  runManualProofPromoExpiry,
  startMarketplacePendingOrderExpiryJob,
};
