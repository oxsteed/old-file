'use strict';
// G8-15: proactive late-order alert. Orders that cross their promised
// time while still in the kitchen alert the store managers once, instead
// of waiting for someone to open the pull-only late list. The claim is
// the late_alerted_at stamp (migration 20261212150000): the UPDATE claims rows
// atomically, so replicas and re-runs never double-alert. If every send
// fails the stamp is cleared so the next pass retries.
const pool = require('../db');
const logger = require('../utils/logger');
const { notify } = require('./businessOwner/common');

async function sweepLateOrders({ limit = 100 } = {}) {
  const { rows: orders } = await pool.query(
    `UPDATE food_orders o SET late_alerted_at = NOW()
      WHERE o.id IN (SELECT id FROM food_orders
                      WHERE status IN ('received','accepted','preparing')
                        AND promised_at IS NOT NULL AND promised_at < NOW()
                        AND late_alerted_at IS NULL
                      ORDER BY promised_at LIMIT $1 FOR UPDATE SKIP LOCKED)
      RETURNING o.id, o.restaurant_id, o.location_id, o.queue_number`,
    [limit]
  );
  let alerted = 0;
  for (const order of orders) {
    try {
      const { rows: managers } = await pool.query(
        `SELECT b.user_id FROM businesses b
           JOIN food_restaurants fr ON fr.business_id = b.id AND fr.id = $1
         UNION
         SELECT bm.member_id FROM business_members bm
           JOIN food_restaurants fr ON fr.business_id = bm.business_id AND fr.id = $1
          WHERE bm.status = 'active' AND bm.member_id IS NOT NULL AND bm.role IN ('manager','owner')`,
        [order.restaurant_id]
      );
      let delivered = false;
      for (const m of managers) {
        const ok = await notify(m.user_id, 'restaurant_order_late',
          { queue: String(order.queue_number || order.id) },
          `restaurant_order_late:auto:${order.id}:${m.user_id}`,
          `/restaurants/${order.restaurant_id}/portal?tab=orders`);
        delivered = delivered || ok;
      }
      if (delivered) alerted += 1;
      else await pool.query('UPDATE food_orders SET late_alerted_at = NULL WHERE id = $1', [order.id]);
    } catch (error) {
      logger.warn('Late order alert failed', { orderId: order.id, error: error.message });
      await pool.query('UPDATE food_orders SET late_alerted_at = NULL WHERE id = $1', [order.id]).catch(() => {});
    }
  }
  return { claimed: orders.length, alerted };
}

module.exports = { sweepLateOrders };
