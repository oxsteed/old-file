'use strict';

// MK-02: a pending marketplace order holds reserved stock. When the
// buyer abandons checkout, the hold must not last forever: after
// two hours the order expires, its PaymentIntent is cancelled
// (MK-03), and the reservation is released back to sellable stock.

const cron = require('node-cron');
const pool = require('../db');
const logger = require('../utils/logger');
const { withFencedJobLock } = require('./jobLockingService');
const { withTransaction } = require('../utils/transaction');
const {
  releaseStockForOrder,
  cancelOpenPaymentIntents,
} = require('../services/marketplaceStock');

const JOB_NAME = 'marketplace-pending-order-expiry';
const EXPIRY_MINUTES = 120;
const BATCH_SIZE = 50;

async function runMarketplacePendingOrderExpiry({ stripe = null } = {}) {
  const stripeClient = stripe
    || (process.env.STRIPE_SECRET_KEY ? require('stripe')(process.env.STRIPE_SECRET_KEY) : null);
  let expired = 0;
  await withFencedJobLock(JOB_NAME, async (fence) => {
    fence.assertActive();
    const { rows } = await pool.query(
      `SELECT id FROM marketplace_orders
        WHERE status = 'pending'
          AND created_at < NOW() - ($1 || ' minutes')::interval
        ORDER BY created_at ASC
        LIMIT $2`,
      [String(EXPIRY_MINUTES), BATCH_SIZE]
    );
    for (const row of rows) {
      const moved = await withTransaction(pool, async (client) => {
        const { rows: cancelled } = await client.query(
          `UPDATE marketplace_orders
              SET status = 'cancelled', refund_reason = 'Checkout expired',
                  updated_at = CURRENT_TIMESTAMP
            WHERE id = $1 AND status = 'pending'
            RETURNING id`,
          [row.id]
        );
        if (!cancelled.length) return false;
        await releaseStockForOrder(client, row.id);
        return true;
      });
      if (moved) {
        expired += 1;
        await cancelOpenPaymentIntents(pool, stripeClient, row.id)
          .catch((err) => logger.warn('Failed to cancel expired marketplace PaymentIntent', {
            orderId: row.id, error: err.message,
          }));
      }
    }
  }, 300);
  if (expired) logger.info('Expired stale pending marketplace orders', { expired });
  return { expired };
}

function startMarketplacePendingOrderExpiryJob() {
  const task = cron.schedule('*/15 * * * *', () => {
    runMarketplacePendingOrderExpiry().catch((err) => {
      logger.error('Marketplace pending order expiry failed', { error: err.message });
    });
  }, { timezone: 'UTC' });
  return { stop: () => task.stop() };
}

module.exports = {
  JOB_NAME,
  EXPIRY_MINUTES,
  runMarketplacePendingOrderExpiry,
  startMarketplacePendingOrderExpiryJob,
};
