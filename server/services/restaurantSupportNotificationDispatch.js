'use strict';
// cons G8-2: restaurant support case notifications were insert-only rows
// in restaurant_support_notification_events that nothing ever sent. This
// dispatcher drains the pending outbox: direct recipients get the
// notification, restaurant recipients resolve to the owner and managers,
// runner recipients to the assigned runner, and oxsteed rows are marked
// skipped (the admin queue is their surface). Rows are claimed by flipping
// delivery_status under SKIP LOCKED so replicas never double-send; the
// send itself is idempotent per event row.
const pool = require('../db');
const logger = require('../utils/logger');
const { notify } = require('./businessOwner/common');

async function recipientsFor(db, event) {
  if (event.recipient_user_id) return [event.recipient_user_id];
  if (event.recipient_type === 'restaurant') {
    const { rows } = await db.query(
      `SELECT b.user_id FROM businesses b
         JOIN food_restaurants fr ON fr.business_id = b.id
         JOIN restaurant_support_cases c ON c.restaurant_id = fr.id AND c.id = $1
       UNION
       SELECT bm.member_id FROM business_members bm
         JOIN food_restaurants fr ON fr.business_id = bm.business_id
         JOIN restaurant_support_cases c ON c.restaurant_id = fr.id AND c.id = $1
        WHERE bm.status = 'active' AND bm.member_id IS NOT NULL AND bm.role IN ('manager','owner')`,
      [event.case_id]
    );
    return rows.map((r) => r.user_id).filter(Boolean);
  }
  if (event.recipient_type === 'runner') {
    const { rows } = await db.query(
      `SELECT t.assigned_to FROM restaurant_runner_tasks t
         JOIN restaurant_support_cases c ON c.order_id = t.food_order_id AND c.id = $1
        WHERE t.assigned_to IS NOT NULL ORDER BY t.created_at DESC LIMIT 1`,
      [event.case_id]
    );
    return rows.map((r) => r.assigned_to).filter(Boolean);
  }
  return [];
}

async function dispatchPendingCaseNotifications({ limit = 50 } = {}) {
  const { rows: events } = await pool.query(
    `UPDATE restaurant_support_notification_events e
        SET delivery_status = 'failed'
      WHERE e.id IN (SELECT id FROM restaurant_support_notification_events
                      WHERE delivery_status = 'pending'
                      ORDER BY created_at LIMIT $1 FOR UPDATE SKIP LOCKED)
      RETURNING e.*`,
    [limit]
  );
  let sent = 0;
  for (const event of events) {
    try {
      const recipients = await recipientsFor(pool, event);
      if (!recipients.length) {
        await pool.query(
          `UPDATE restaurant_support_notification_events SET delivery_status = 'skipped', sent_at = NOW() WHERE id = $1`,
          [event.id]
        );
        continue;
      }
      let delivered = false;
      for (const userId of recipients) {
        const ok = await notify(userId, 'restaurant_support_case_update',
          { event: event.event_type },
          `restaurant_support_case:${event.id}:${userId}`,
          '/food/orders');
        delivered = delivered || ok;
      }
      await pool.query(
        `UPDATE restaurant_support_notification_events
            SET delivery_status = $2, sent_at = NOW() WHERE id = $1`,
        [event.id, delivered ? 'sent' : 'failed']
      );
      if (delivered) sent += 1;
    } catch (error) {
      logger.warn('Support case notification dispatch failed', { eventId: event.id, error: error.message });
    }
  }
  return { claimed: events.length, sent };
}

module.exports = { dispatchPendingCaseNotifications, recipientsFor };
