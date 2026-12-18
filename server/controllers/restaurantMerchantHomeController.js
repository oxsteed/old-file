'use strict';

// Merchant home v2 (D-2313): one scoped read model plus channel-pause
// and exception-snooze writes. Authorization lives in the service
// (scope + permission intersection); this controller resolves the
// restaurant, runs mutations in a transaction with their audit entry,
// and shapes HTTP responses.

const pool = require('../db');
const { AppError } = require('../middleware/errorHandler');
const { resolveRestaurantAccess } = require('../services/scopeModel');
const { withTransaction } = require('../utils/transaction');
const { logBusinessAction } = require('../services/businessAuditLog');
const merchantHome = require('../services/restaurantMerchantHomeService');

async function loadRestaurant(req) {
  const restaurantId = Number(req.params.restaurantId);
  if (!Number.isInteger(restaurantId) || restaurantId <= 0) {
    throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
  }
  return resolveRestaurantAccess(req.user.id, restaurantId);
}

function bodyLocationId(req) {
  return req.body?.locationId ?? req.body?.location_id
    ?? req.query?.locationId ?? req.query?.location_id ?? null;
}

function bodyRestaurantWide(req) {
  return req.body?.restaurantWide === true || req.body?.restaurant_wide === true
    || req.query?.restaurantWide === 'true' || req.query?.restaurant_wide === 'true';
}

exports.getMerchantHome = async (req, res, next) => {
  try {
    const restaurant = await loadRestaurant(req);
    const payload = await merchantHome.getMerchantHome(pool, {
      restaurant,
      userId: req.user.id,
      locationId: req.query.locationId ?? req.query.location_id ?? null,
    });
    res.json(payload);
  } catch (err) {
    next(err);
  }
};

exports.putChannelPause = async (req, res, next) => {
  try {
    const restaurant = await loadRestaurant(req);
    const target = await merchantHome.resolveMutationTarget(pool, {
      restaurant, userId: req.user.id, locationId: bodyLocationId(req),
      restaurantWide: bodyRestaurantWide(req),
    });
    await merchantHome.assertMutationPermission(
      restaurant, req.user.id, target.roles, merchantHome.PAUSE_PERMISSION_CODES
    );
    const pause = await withTransaction(pool, async (client) => {
      const created = await merchantHome.setChannelPause(client, {
        restaurant,
        userId: req.user.id,
        channel: req.body?.channel,
        locationId: target.locationId,
        durationMinutes: req.body?.durationMinutes ?? req.body?.duration_minutes,
        pausedUntil: req.body?.pausedUntil ?? req.body?.paused_until,
        reason: req.body?.reason,
        acknowledgeOpenOrders: req.body?.acknowledgeOpenOrders === true
          || req.body?.acknowledge_open_orders === true,
      });
      await logBusinessAction(req, {
        client,
        business_id: restaurant.business_id,
        actor_role: restaurant.effective_role,
        action: 'restaurant.merchant_home.channel_paused',
        target_type: 'restaurant_channel_pause',
        target_id: created.id,
        before_state: created.previous || {},
        after_state: { ...created, previous: undefined },
        metadata: { restaurantId: Number(restaurant.id) },
        throwOnError: true,
      });
      return created;
    }, 'restaurant_merchant_home_channel_pause');
    res.json({ pause });
  } catch (err) {
    next(err);
  }
};

exports.deleteChannelPause = async (req, res, next) => {
  try {
    const restaurant = await loadRestaurant(req);
    const target = await merchantHome.resolveMutationTarget(pool, {
      restaurant, userId: req.user.id, locationId: bodyLocationId(req),
      restaurantWide: bodyRestaurantWide(req),
    });
    await merchantHome.assertMutationPermission(
      restaurant, req.user.id, target.roles, merchantHome.PAUSE_PERMISSION_CODES
    );
    const channel = req.body?.channel ?? req.query?.channel;
    const result = await withTransaction(pool, async (client) => {
      const cleared = await merchantHome.clearChannelPause(client, {
        restaurant, userId: req.user.id, channel, locationId: target.locationId,
      });
      await logBusinessAction(req, {
        client,
        business_id: restaurant.business_id,
        actor_role: restaurant.effective_role,
        action: 'restaurant.merchant_home.channel_pause_cleared',
        target_type: 'restaurant_channel_pause',
        target_id: cleared.previous ? cleared.previous.id : null,
        before_state: cleared.previous || {},
        after_state: { ...cleared, previous: undefined },
        metadata: { restaurantId: Number(restaurant.id) },
        throwOnError: true,
      });
      return cleared;
    }, 'restaurant_merchant_home_channel_pause_clear');
    res.json(result);
  } catch (err) {
    next(err);
  }
};

exports.postExceptionSnooze = async (req, res, next) => {
  try {
    const restaurant = await loadRestaurant(req);
    const { parsed } = await merchantHome.authorizeExceptionSnooze(pool, {
      restaurant,
      userId: req.user.id,
      exceptionKey: req.body?.exceptionKey ?? req.body?.exception_key,
      requireCurrent: true,
    });
    const snooze = await withTransaction(pool, async (client) => {
      const created = await merchantHome.snoozeException(client, {
        restaurant,
        userId: req.user.id,
        exceptionKey: parsed.key,
        durationMinutes: req.body?.durationMinutes ?? req.body?.duration_minutes,
        snoozedUntil: req.body?.snoozedUntil ?? req.body?.snoozed_until,
        reason: req.body?.reason,
      });
      await logBusinessAction(req, {
        client,
        business_id: restaurant.business_id,
        actor_role: restaurant.effective_role,
        action: 'restaurant.merchant_home.exception_snoozed',
        target_type: 'restaurant_exception_snooze',
        target_id: created.id,
        before_state: created.previous || {},
        after_state: { ...created, previous: undefined },
        metadata: { restaurantId: Number(restaurant.id) },
        throwOnError: true,
      });
      return created;
    }, 'restaurant_merchant_home_exception_snooze');
    res.status(201).json({ snooze });
  } catch (err) {
    next(err);
  }
};

exports.deleteExceptionSnooze = async (req, res, next) => {
  try {
    const restaurant = await loadRestaurant(req);
    const { parsed } = await merchantHome.authorizeExceptionSnooze(pool, {
      restaurant,
      userId: req.user.id,
      exceptionKey: req.body?.exceptionKey ?? req.body?.exception_key
        ?? req.query?.exceptionKey ?? req.query?.exception_key,
      requireCurrent: false,
    });
    const result = await withTransaction(pool, async (client) => {
      const cleared = await merchantHome.clearExceptionSnooze(client, {
        restaurant, userId: req.user.id, exceptionKey: parsed.key,
      });
      await logBusinessAction(req, {
        client,
        business_id: restaurant.business_id,
        actor_role: restaurant.effective_role,
        action: 'restaurant.merchant_home.exception_snooze_cleared',
        target_type: 'restaurant_exception_snooze',
        target_id: cleared.previous ? cleared.previous.id : null,
        before_state: cleared.previous || {},
        after_state: { ...cleared, previous: undefined },
        metadata: { restaurantId: Number(restaurant.id) },
        throwOnError: true,
      });
      return cleared;
    }, 'restaurant_merchant_home_exception_snooze_clear');
    res.json(result);
  } catch (err) {
    next(err);
  }
};
