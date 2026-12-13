'use strict';

/**
 * GET /api/me/needs-attention (D-2093): the account-level aggregate
 * behind the navbar persona-button takeover (D-2092). Three classes,
 * in the approved priority order the client derivation applies:
 *
 *   ordersRequests  new food orders awaiting merchant action plus
 *                   booking requests awaiting a helper/business
 *                   response from this user
 *   payment         payout setup this user started but has not
 *                   finished (helper Connect, restaurant Connect)
 *   confirmation    a booking waiting on this user to confirm: a
 *                   provider-proposed time (counter_proposed) for
 *                   the booker, or recipient consent for the named
 *                   recipient
 *
 * Rules, mirrored from the surfaces that own each count:
 * - Own-user only. Every query is scoped to the caller's id through
 *   ownership or active membership; nothing counts for a persona or
 *   capability the user does not hold, and no invite-only feature is
 *   ever counted.
 * - Completable states only: a state the user cannot act on right
 *   now (expired request, unpaid pay-now order the merchant list
 *   hides, revoked recipient link, a booking a representative may
 *   read but not manage) never counts.
 * - Fail closed per class: a failing source counts zero for its
 *   class instead of inventing a number, so the client hides the
 *   takeover rather than sending the user somewhere wrong. The
 *   other classes still report.
 * - Read-only. No money moves and nothing is mutated; in particular
 *   expired booking requests are excluded by predicate, not by
 *   running the read-side expiry transition from a navbar poll.
 */

const pool = require('../db');
const logger = require('../utils/logger');

const DESTINATIONS = Object.freeze({
  foodOrders: '/restaurants/merchant',
  helperBookings: '/calendar?tab=bookingRequests',
  businessBookings: (businessId) => `/business/${businessId}/workspace/calendar`,
  helperPayouts: '/helper/payouts',
  restaurantPayouts: '/restaurants/merchant?tab=payouts',
  counterProposed: '/my-jobs',
  recipientConsent: '/my-bookings',
});

function toCount(value) {
  const count = Number(value);
  return Number.isSafeInteger(count) && count > 0 ? count : 0;
}

// Active business membership, both expiry columns live: the same
// predicate the booking manager gate and the restaurant scope model
// use (bookingRequestLifecycle.isBookingManagerForBooking,
// scopeModel EFFECTIVE_ROLE_CASE).
const ACTIVE_MEMBER = (alias) => `${alias}.status = 'active'
  AND (${alias}.access_valid_until IS NULL OR ${alias}.access_valid_until > NOW())
  AND (${alias}.expires_at IS NULL OR ${alias}.expires_at > NOW())`;

// Effective team permission for a membership row, mirroring
// permissionsService.getEffectivePermissions: an allow override
// grants, a deny override revokes a role default, otherwise the
// role default decides. Codes are internal literals, never input.
const EFFECTIVE_PERMISSION = (alias, codes) => `(
  EXISTS (
    SELECT 1
      FROM membership_permission_overrides mpo
      JOIN team_permissions p ON p.id = mpo.permission_id
     WHERE mpo.membership_id = ${alias}.id
       AND p.code IN (${codes.map((code) => `'${code}'`).join(', ')})
       AND mpo.effect = 'allow'
       AND (mpo.expires_at IS NULL OR mpo.expires_at > NOW())
  )
  OR EXISTS (
    SELECT 1
      FROM team_role_permissions rp
      JOIN team_roles r ON r.id = rp.role_id
      JOIN team_permissions p ON p.id = rp.permission_id
     WHERE r.code = ${alias}.role
       AND p.code IN (${codes.map((code) => `'${code}'`).join(', ')})
       AND rp.allow = TRUE
       AND NOT EXISTS (
         SELECT 1 FROM membership_permission_overrides mpo
          WHERE mpo.membership_id = ${alias}.id
            AND mpo.permission_id = p.id
            AND mpo.effect = 'deny'
            AND (mpo.expires_at IS NULL OR mpo.expires_at > NOW())
       )
  )
)`;

/**
 * Food orders in 'received' (awaiting merchant accept) this user
 * can actually work. Mirrors the merchant order list
 * (listRestaurantOrders): soft-deleted businesses are out, a
 * pay-now order still awaiting payment is hidden there, a
 * scheduled order stays held until its fire time, a member needs
 * an orders/kitchen permission, and a location-assigned member
 * only counts orders at their assigned locations (no assignment
 * keeps the staged all-store default).
 */
async function countFoodOrders(db, userId) {
  const { rows } = await db.query(
    `SELECT COUNT(*)::int AS count
       FROM food_orders fo
       JOIN food_restaurants fr ON fr.id = fo.restaurant_id
       JOIN businesses b ON b.id = fr.business_id
      WHERE fo.status = 'received'
        AND b.deleted_at IS NULL
        AND NOT (COALESCE(fo.metadata->>'paymentMode', '') = 'pay_now'
                 AND fo.payment_status = 'requires_payment')
        AND (fo.scheduled_for IS NULL
             OR fo.scheduled_for <= NOW() + (COALESCE(fr.prep_time_min, 30) * INTERVAL '1 minute'))
        AND (
          b.user_id = $1
          OR fr.owner_user_id = $1
          OR EXISTS (
            SELECT 1 FROM business_members bm
             WHERE bm.business_id = fr.business_id
               AND bm.member_id = $1
               AND ${ACTIVE_MEMBER('bm')}
               AND ${EFFECTIVE_PERMISSION('bm', ['orders.view', 'orders.manage', 'kitchen.view', 'kitchen.update'])}
               AND (
                 NOT EXISTS (
                   SELECT 1 FROM restaurant_location_memberships lm
                    WHERE lm.restaurant_id = fr.id
                      AND lm.membership_id = bm.id
                      AND lm.status = 'active'
                 )
                 OR fo.location_id IN (
                   SELECT lm.location_id FROM restaurant_location_memberships lm
                    WHERE lm.restaurant_id = fr.id
                      AND lm.membership_id = bm.id
                      AND lm.status = 'active'
                 )
               )
          )
        )`,
    [userId],
  );
  return toCount(rows[0]?.count);
}

/**
 * Booking requests in 'pending' (awaiting response; a
 * counter_proposed request awaits the customer, not the provider)
 * that this user may actually accept or decline, mirroring
 * isBookingManagerForBooking: the helper on a helper-owned booking,
 * a dispatched member of the owning business, the business owner, a
 * manager, or a member holding bookings.manage (role default or
 * membership override, deny override wins). A representative who
 * can only read the booking never counts. Expired requests are
 * excluded by predicate. Returns the count plus one business id
 * when a business booking contributed, for the destination.
 */
async function countBookingRequests(db, userId) {
  const { rows } = await db.query(
    `SELECT COUNT(*)::int AS count,
            (ARRAY_AGG(br.business_id ORDER BY br.created_at ASC)
               FILTER (WHERE br.business_id IS NOT NULL))[1] AS business_id,
            COUNT(*) FILTER (WHERE br.business_id IS NULL)::int AS helper_count
       FROM booking_requests br
      WHERE br.status = 'pending'
        AND (br.expires_at IS NULL OR br.expires_at > NOW())
        AND (
          (br.helper_id = $1 AND br.business_id IS NULL)
          OR EXISTS (
            SELECT 1 FROM conversations c
             WHERE c.id = br.conversation_id
               AND c.helper_id = $1
               AND c.business_id IS NULL
               AND br.business_id IS NULL
          )
          OR EXISTS (
            SELECT 1 FROM guest_profile_chat_inbound g
             WHERE g.id = br.guest_session_id
               AND g.helper_id = $1
               AND g.business_id IS NULL
               AND br.business_id IS NULL
          )
          OR (
            br.business_id IS NOT NULL
            AND EXISTS (
              SELECT 1 FROM businesses b
               WHERE b.id = br.business_id
                 AND b.is_active = TRUE
                 AND b.deleted_at IS NULL
                 AND (
                   b.user_id = $1
                   OR EXISTS (
                     SELECT 1 FROM business_members bm
                      WHERE bm.business_id = b.id
                        AND bm.member_id = $1
                        AND ${ACTIVE_MEMBER('bm')}
                        AND (
                          bm.role = 'manager'
                          OR br.helper_id = $1
                          OR ${EFFECTIVE_PERMISSION('bm', ['bookings.manage'])}
                        )
                   )
                 )
            )
          )
        )`,
    [userId],
  );
  const row = rows[0] || {};
  return {
    count: toCount(row.count),
    businessId: row.business_id != null ? Number(row.business_id) : null,
    helperCount: toCount(row.helper_count),
  };
}

/**
 * Payout setup started but not finished. A Connect account row only
 * exists once the user started onboarding, so an incomplete row is
 * a completable action; a user with no row is never nagged here
 * (OxSteed Credit is the default payout method when Stripe setup is
 * absent). Cached flags are the last verified state, refreshed by
 * the payout surfaces themselves; the destination page re-verifies
 * live, so a stale incomplete flag clears on the next poll after
 * the user lands there. Restaurant accounts count for the owner
 * only: payout setup is an owner action on the merchant surface.
 */
async function countPaymentActions(db, userId) {
  const { rows } = await db.query(
    `SELECT
       (SELECT COUNT(*)::int FROM connect_accounts ca
         WHERE ca.user_id = $1
           AND NOT (ca.charges_enabled AND ca.payouts_enabled AND ca.onboarding_complete)
       ) AS helper_count,
       (SELECT COUNT(*)::int
          FROM restaurant_connect_accounts rca
          JOIN food_restaurants fr ON fr.id = rca.restaurant_id
          JOIN businesses b ON b.id = fr.business_id
         WHERE b.deleted_at IS NULL
           AND (b.user_id = $1 OR fr.owner_user_id = $1)
           AND NOT (rca.charges_enabled AND rca.payouts_enabled AND rca.onboarding_complete)
       ) AS restaurant_count`,
    [userId],
  );
  const row = rows[0] || {};
  return {
    helperCount: toCount(row.helper_count),
    restaurantCount: toCount(row.restaurant_count),
  };
}

/**
 * Bookings waiting on this user to confirm: a provider-proposed
 * time the booker has not answered (counter_proposed, the
 * canCustomerRespond state), and recipient consent still pending
 * on a live booking whose invite link is still usable (the
 * respondAsRecipient gate).
 */
async function countConfirmations(db, userId) {
  const { rows } = await db.query(
    `SELECT
       (SELECT COUNT(*)::int FROM booking_requests br
         WHERE br.customer_id = $1
           AND br.status = 'counter_proposed'
           AND (br.expires_at IS NULL OR br.expires_at > NOW())
       ) AS counter_count,
       (SELECT COUNT(*)::int FROM booking_requests br
         WHERE br.recipient_user_id = $1
           AND br.recipient_consent_status = 'pending'
           AND br.status IN ('pending', 'counter_proposed', 'accepted')
           AND br.status_token_revoked_at IS NULL
           AND (br.status_token_expires_at IS NULL OR br.status_token_expires_at > NOW())
       ) AS recipient_count`,
    [userId],
  );
  const row = rows[0] || {};
  return {
    counterCount: toCount(row.counter_count),
    recipientCount: toCount(row.recipient_count),
  };
}

async function safeSource(name, load, fallback) {
  try {
    return await load();
  } catch (err) {
    logger.warn('needs-attention source failed; counting zero', {
      source: name,
      error: err && err.message,
    });
    return fallback;
  }
}

/**
 * Pure shaping: sub-source counts in, the three classes out. The
 * destination is the surface of the first contributing sub-source
 * in each class, so the takeover always lands somewhere the user
 * can complete at least one counted item.
 */
function shapeNeedsAttention({ foodOrders = 0, bookings = {}, payment = {}, confirmation = {} } = {}) {
  const bookingCount = toCount(bookings.count);
  const ordersCount = toCount(foodOrders) + bookingCount;
  const ordersTo = toCount(foodOrders) > 0
    ? DESTINATIONS.foodOrders
    : bookings.businessId != null && bookingCount > toCount(bookings.helperCount)
      ? DESTINATIONS.businessBookings(bookings.businessId)
      : DESTINATIONS.helperBookings;

  const paymentCount = toCount(payment.helperCount) + toCount(payment.restaurantCount);
  const paymentTo = toCount(payment.helperCount) > 0
    ? DESTINATIONS.helperPayouts
    : DESTINATIONS.restaurantPayouts;

  const confirmationCount = toCount(confirmation.counterCount) + toCount(confirmation.recipientCount);
  const confirmationTo = toCount(confirmation.counterCount) > 0
    ? DESTINATIONS.counterProposed
    : DESTINATIONS.recipientConsent;

  return {
    ordersRequests: { count: ordersCount, to: ordersTo },
    payment: { count: paymentCount, to: paymentTo },
    confirmation: { count: confirmationCount, to: confirmationTo },
  };
}

async function getNeedsAttention(userId, db = pool) {
  if (!userId) return shapeNeedsAttention();
  const [foodOrders, bookings, payment, confirmation] = await Promise.all([
    safeSource('foodOrders', () => countFoodOrders(db, userId), 0),
    safeSource('bookings', () => countBookingRequests(db, userId), {}),
    safeSource('payment', () => countPaymentActions(db, userId), {}),
    safeSource('confirmation', () => countConfirmations(db, userId), {}),
  ]);
  return shapeNeedsAttention({ foodOrders, bookings, payment, confirmation });
}

module.exports = {
  DESTINATIONS,
  getNeedsAttention,
  shapeNeedsAttention,
  countFoodOrders,
  countBookingRequests,
  countPaymentActions,
  countConfirmations,
};
