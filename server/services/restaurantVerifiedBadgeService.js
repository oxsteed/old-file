'use strict';

const AppError = require('../utils/appError');
const auditService = require('./auditService');

/**
 * R-7: the "verified restaurant" badge is a trust signal diners rely on, so
 * granting it needs two distinct admins. The first admin's request queues a
 * `restaurant_verified_badge_grant` oversight action (see
 * oxsteedCreditPendingActionService); a second, distinct admin decides it in
 * the approvals queue and this executor applies the flag inside the checker's
 * transaction. Removing the badge only lowers trust, so it stays a single,
 * audited admin action in adminRestaurantController.
 *
 * Runs on the checker's client; never opens or commits its own transaction.
 */
async function executeBadgeGrant({ client, payload, actorUserId, requestIp }) {
  const restaurantId = payload?.restaurantId;
  if (!restaurantId) throw new AppError('A restaurant id is required.', 400, 'restaurant_badge_restaurant_required');
  if (payload?.requesterUserId && String(payload.requesterUserId) === String(actorUserId)) {
    throw new AppError('The requesting administrator cannot approve their own badge request.', 403, 'restaurant_badge_self_approval');
  }

  const { rows } = await client.query(
    `SELECT id, display_name, status, COALESCE(is_verified, FALSE) AS is_verified
       FROM food_restaurants WHERE id = $1 FOR UPDATE`,
    [restaurantId]
  );
  const restaurant = rows[0];
  if (!restaurant) throw new AppError('Restaurant not found.', 404, 'restaurant_not_found');
  if (restaurant.status === 'suspended') {
    throw new AppError('A suspended restaurant cannot be verified.', 409, 'restaurant_badge_suspended');
  }
  if (restaurant.is_verified) {
    return { restaurantId: restaurant.id, verified: true, alreadyVerified: true };
  }

  await client.query(
    'UPDATE food_restaurants SET is_verified = TRUE, updated_at = NOW() WHERE id = $1',
    [restaurant.id]
  );
  await auditService.logAdminAction({
    adminId: actorUserId,
    action: 'restaurant_verified',
    targetType: 'restaurant',
    targetId: String(restaurant.id),
    description: `Verified-restaurant badge granted for ${restaurant.display_name} after second-admin approval.`,
    before: { is_verified: false },
    after: { is_verified: true, requested_by: payload?.requesterUserId || null },
    req: requestIp ? { ip: requestIp, headers: {} } : null,
    client,
    throwOnError: true,
  });
  return { restaurantId: restaurant.id, verified: true, alreadyVerified: false };
}

function registerOversightActions(register) {
  register('restaurant_verified_badge_grant', executeBadgeGrant);
}

module.exports = { executeBadgeGrant, registerOversightActions };
