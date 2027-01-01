'use strict';
// Kitchen-late and ready-but-unassigned delivery orders stay visible through
// the same promised-time predicate as the team list and merchant dashboard.
const pool = require('../db');
const logger = require('../utils/logger');
const { notify } = require('./businessOwner/common');
const { lateOrderSql } = require('./restaurantDeliveryReadiness');
const { resolveRestaurantAccess } = require('./scopeModel');
const { getLocationScope } = require('./restaurantLocationAccessService');
const { getEffectivePermissions } = require('./permissionsService');

async function authorizedManager(order, userId) {
  let restaurant;
  try { restaurant = await resolveRestaurantAccess(userId, order.restaurant_id); }
  catch (err) { if (err.statusCode === 404 || err.status === 404) return false; throw err; }
  if (restaurant.platform_admin_access || restaurant.business_deleted_at) return false;
  const scope = await getLocationScope(restaurant, userId);
  const binding = scope.assignments?.find(row => String(row.location_id) === String(order.location_id));
  if (scope.mode === 'assigned' && !binding) return false;
  const role = binding?.role_override || restaurant.effective_role;
  if (!['owner', 'manager'].includes(role)) return false;
  if (role === 'owner') return true;
  const { permissions } = await getEffectivePermissions({
    businessId: restaurant.business_id, userId, role,
    membershipId: restaurant.effective_membership_id,
  }, { fresh: true });
  return permissions.has('orders.manage') || permissions.has('orders.view');
}

async function sweepLateOrders({ limit = 100 } = {}) {
  const { rows: orders } = await pool.query(
    `UPDATE food_orders o SET late_alerted_at = NOW()
      WHERE o.id IN (SELECT fo.id FROM food_orders fo
                      WHERE ${lateOrderSql('fo')}
                        AND fo.promised_at IS NOT NULL AND fo.promised_at < NOW()
                        AND fo.late_alerted_at IS NULL
                      ORDER BY fo.promised_at LIMIT $1 FOR UPDATE SKIP LOCKED)
      RETURNING o.id, o.restaurant_id, o.location_id, o.queue_number, o.late_alerted_at::text AS alert_version`,
    [limit]
  );
  let alerted = 0;
  for (const order of orders) {
    const release = () => pool.query('UPDATE food_orders SET late_alerted_at = NULL WHERE id = $1 AND restaurant_id=$2 AND late_alerted_at::text=$3', [order.id, order.restaurant_id, order.alert_version]);
    try {
      // A role override can make an otherwise non-manager the manager at
      // this store. Resolve fresh canonical scope and permission per candidate.
      const { rows: managers } = await pool.query(
        `SELECT b.user_id FROM businesses b
           JOIN food_restaurants fr ON fr.business_id = b.id AND fr.id = $1
          WHERE b.deleted_at IS NULL
         UNION
         SELECT bm.member_id FROM business_members bm
           JOIN food_restaurants fr ON fr.business_id = bm.business_id AND fr.id = $1
          WHERE bm.status = 'active' AND bm.member_id IS NOT NULL
            AND (bm.role IN ('manager','owner') OR EXISTS (
              SELECT 1 FROM restaurant_location_memberships lm
               WHERE lm.restaurant_id=fr.id AND lm.membership_id=bm.id
                 AND lm.status='active' AND lm.location_id=$2
                 AND lm.role_override IN ('manager','owner')))`,
        [order.restaurant_id, order.location_id]
      );
      let attempted = 0, delivered = true, current = true;
      for (const m of managers) {
        if (!await authorizedManager(order, m.user_id)) continue;
        // Avoid sending an obsolete notification if preparation/assignment
        // changed during the sweep; exact restaurant/store and claim version.
        const { rows } = await pool.query(`SELECT 1 FROM food_orders o WHERE o.id=$1 AND o.restaurant_id=$2
          AND o.location_id IS NOT DISTINCT FROM $3::bigint AND o.late_alerted_at::text=$4
          AND o.promised_at < NOW() AND ${lateOrderSql('o')}`,
        [order.id,order.restaurant_id,order.location_id,order.alert_version]);
        if (!rows.length) { current = false; break; }
        attempted++;
        const ok = await notify(m.user_id, 'restaurant_order_late',
          { queue: String(order.queue_number || order.id) },
          `restaurant_order_late:auto:${order.id}:${m.user_id}`,
          `/restaurants/${order.restaurant_id}/portal?tab=orders`);
        delivered = delivered && ok;
      }
      if (current && attempted && delivered) alerted++;
      else await release();
    } catch (error) {
      logger.warn('Late order alert failed', { orderId: order.id, error: error.message });
      await release().catch(() => {});
    }
  }
  return { claimed: orders.length, alerted };
}

module.exports = { sweepLateOrders, authorizedManager };
