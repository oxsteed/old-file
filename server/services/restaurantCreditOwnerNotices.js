'use strict';

const pool = require('../db');
const logger = require('../utils/logger');
const notificationService = require('./notificationService');

const ACTION_URL = '/restaurant-credit';

// Each event keeps a literal `type:` so the notification catalog sync test
// (notificationsPrefsToggles) can see every type this module sends.
const SENDERS = {
  credit_approved: (base) => notificationService.sendNotification({ ...base, type: 'restaurant_credit_approved' }),
  credit_suspended: (base) => notificationService.sendNotification({ ...base, type: 'restaurant_credit_suspended' }),
  credit_revoked: (base) => notificationService.sendNotification({ ...base, type: 'restaurant_credit_revoked' }),
  funding_verified: (base) => notificationService.sendNotification({ ...base, type: 'restaurant_credit_funding_verified' }),
  funding_rejected: (base) => notificationService.sendNotification({ ...base, type: 'restaurant_credit_funding_rejected' }),
  topup_credited: (base) => notificationService.sendNotification({ ...base, type: 'restaurant_credit_topup_credited' }),
};

/**
 * Notify the restaurant's owner of a Credit decision. Best-effort and never
 * throws: a notification failure must not undo or fail the money decision.
 * `referenceId` makes the send idempotent per decision.
 */
async function notifyRestaurantOwner({ restaurantId, event, referenceId, db = pool }) {
  try {
    const send = SENDERS[event];
    if (!send || !restaurantId) return { sent: false, reason: 'unsupported' };
    const { rows: [restaurant] } = await db.query(
      `SELECT fr.id, fr.owner_user_id, b.user_id AS business_owner_id
         FROM food_restaurants fr
         LEFT JOIN businesses b ON b.id = fr.business_id
        WHERE fr.id = $1`,
      [restaurantId]
    );
    const ownerId = restaurant?.owner_user_id || restaurant?.business_owner_id;
    if (!ownerId) return { sent: false, reason: 'no_owner' };
    await send({
      userId: ownerId,
      title: '',
      body: '',
      data: { restaurantId: String(restaurantId), event },
      action_url: ACTION_URL,
      idempotencyKey: `restaurant-credit-${event}:${restaurantId}:${referenceId || 'once'}`,
    });
    return { sent: true };
  } catch (error) {
    logger.warn('restaurant credit owner notice failed', { restaurantId, event, error: error.message });
    return { sent: false, reason: 'error' };
  }
}

module.exports = { notifyRestaurantOwner, EVENTS: Object.keys(SENDERS) };
