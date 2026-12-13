'use strict';
// cons G8-2: restaurant support case notifications were insert-only rows
// in restaurant_support_notification_events that nothing ever sent. This
// dispatcher drains the pending outbox: direct recipients get the
// notification, restaurant recipients resolve to the owner and managers,
// runner recipients to the assigned runner, and oxsteed rows are marked
// skipped (the admin queue is their surface). Rows are claimed by flipping
// delivery_status under SKIP LOCKED so replicas never double-send; the
// send itself is idempotent per event row.
//
// D-2064 (2026-12-12 fix loop): the claim is a real 'processing' state
// with attempts and claimed_at, not a flip to 'failed'. A total send
// failure or an exception unclaims the row back to 'pending' for retry
// until the attempt cap, and a claim whose owner died is reclaimable
// once it is stale. Only exhausting the cap lands a row in 'failed'.
const pool = require('../db');
const logger = require('../utils/logger');
const { notify } = require('./businessOwner/common');

const MAX_ATTEMPTS = 5;
const CLAIM_STALE_MINUTES = 10;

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
  // The attempt cap binds reclaim too, not just the unclaim path: a
  // poison row whose sender keeps dying mid-send is reclaimed stale
  // forever, incrementing attempts past the cap without ever landing
  // in 'failed'. Dead-letter capped rows first, with the reason on
  // the row, then claim only rows still under the cap.
  const { rows: deadLetteredRows } = await pool.query(
    `UPDATE restaurant_support_notification_events
        SET delivery_status = 'failed', claimed_at = NULL,
            last_error = 'attempts_exhausted'
      WHERE attempts >= $1
        AND (delivery_status = 'pending'
             OR (delivery_status = 'processing'
                 AND claimed_at IS NOT NULL
                 AND claimed_at < NOW() - ($2::int * INTERVAL '1 minute')))
      RETURNING id`,
    [MAX_ATTEMPTS, CLAIM_STALE_MINUTES]
  );
  const { rows: events } = await pool.query(
    `UPDATE restaurant_support_notification_events e
        SET delivery_status = 'processing',
            attempts = e.attempts + 1,
            claimed_at = NOW()
      WHERE e.id IN (SELECT id FROM restaurant_support_notification_events
                      WHERE attempts < $3
                        AND (delivery_status = 'pending'
                         OR (delivery_status = 'processing'
                             AND claimed_at IS NOT NULL
                             AND claimed_at < NOW() - ($2::int * INTERVAL '1 minute')))
                      ORDER BY created_at LIMIT $1 FOR UPDATE SKIP LOCKED)
      RETURNING e.*`,
    [limit, CLAIM_STALE_MINUTES, MAX_ATTEMPTS]
  );
  let sent = 0;
  for (const event of events) {
    try {
      const recipients = await recipientsFor(pool, event);
      if (!recipients.length) {
        await pool.query(
          `UPDATE restaurant_support_notification_events
              SET delivery_status = 'skipped', sent_at = NOW(), claimed_at = NULL
            WHERE id = $1 AND delivery_status = 'processing'`,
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
      if (delivered) {
        await pool.query(
          `UPDATE restaurant_support_notification_events
              SET delivery_status = 'sent', sent_at = NOW(), claimed_at = NULL, last_error = NULL
            WHERE id = $1 AND delivery_status = 'processing'`,
          [event.id]
        );
        sent += 1;
      } else {
        await unclaim(event, 'no_recipient_delivered');
      }
    } catch (error) {
      logger.warn('Support case notification dispatch failed', { eventId: event.id, error: error.message });
      await unclaim(event, 'dispatch_error').catch(() => {});
    }
  }
  return { claimed: events.length, sent, deadLettered: deadLetteredRows.length };
}

// Return a claimed row for retry, or land it in 'failed' once the
// attempt cap is exhausted. The attempts count was incremented at
// claim time, so this attempt is already counted.
async function unclaim(event, errorCode) {
  const exhausted = Number(event.attempts) >= MAX_ATTEMPTS;
  await pool.query(
    `UPDATE restaurant_support_notification_events
        SET delivery_status = $2, claimed_at = NULL, last_error = $3
      WHERE id = $1 AND delivery_status = 'processing'`,
    [event.id, exhausted ? 'failed' : 'pending', errorCode]
  );
}

module.exports = { dispatchPendingCaseNotifications, recipientsFor, MAX_ATTEMPTS, CLAIM_STALE_MINUTES };
