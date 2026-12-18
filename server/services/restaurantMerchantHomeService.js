'use strict';

/**
 * Merchant home v2 server truth layer (D-2313).
 *
 * One permission-filtered, store-scoped read model for the merchant home
 * surface, plus the two writes it owns: per-channel pauses and exception
 * snoozes. Long-term shape: every section is
 *   { status: 'ok' | 'forbidden' | 'unavailable', asOf, data | null }
 * so the client never renders a false zero for data the caller cannot
 * see or a query that failed. A section error degrades that section to
 * 'unavailable'; it never fails the whole payload and never invents
 * numbers.
 *
 * Scope (approved defaults):
 *   - explicit locationId: validated against the restaurant and the
 *     caller's assignments; that store only.
 *   - absent + assigned member: the assigned store set, aggregated.
 *   - absent + all-store member/owner: every store aggregated, plus
 *     per-store cards. Null-location rows are included only here; an
 *     assigned member's filters are `location_id = ANY(...)`, which
 *     excludes null-location rows by construction (no leak).
 * Permission sets are intersected across the scoped stores' effective
 * roles (role_override included), so an aggregate never shows a section
 * the caller is denied at one of the stores inside it. Labor and food
 * cost are manager-and-above, aggregate only, and their percentages are
 * null when sales are zero.
 *
 * Channel truth folds the legacy pause flags
 * (accepts_online_orders / accepts_in_store_orders,
 * is_accepting_orders_now + online_order_pause_reason,
 * temporarily_closed_until) together with the new
 * restaurant_channel_pauses rows. assertChannelAccepting is the single
 * enforcement gate wired into food quote/create (online + kiosk/screens
 * in-store), POS order creation, and marketplace ingest.
 */

const pool = require('../db');
const { AppError } = require('../middleware/errorHandler');
const logger = require('../utils/logger');
const { getLocationScope, normalizeId } = require('./restaurantLocationAccessService');
const { orderFinancialsCte } = require('./restaurantSalesFacts');
const { evaluateOperatingHours, safeTimezone } = require('../utils/foodOperatingHours');
const {
  lotTotalsSubquery,
  reservedQuantitySubquery,
  availableQuantitySql,
} = require('./restaurantInventoryStockService');

const CHANNELS = ['online', 'in_store', 'marketplace'];
const IN_STORE_SOURCES = new Set(['kiosk', 'counter', 'tablet']);
const OPEN_ORDER_STATUSES = ['received', 'accepted', 'preparing', 'ready'];
const LANE_BY_STATUS = {
  received: 'new',
  accepted: 'new',
  preparing: 'preparing',
  ready: 'ready',
};
// Mirrors foodController ORDER_TRANSITIONS (target -> allowed sources),
// inverted to the actions a merchant can take from each status.
const LEGAL_ACTIONS = {
  received: [
    { key: 'accept', toStatus: 'accepted' },
    { key: 'start_preparing', toStatus: 'preparing' },
    { key: 'mark_ready', toStatus: 'ready' },
    { key: 'cancel', toStatus: 'cancelled' },
  ],
  accepted: [
    { key: 'start_preparing', toStatus: 'preparing' },
    { key: 'mark_ready', toStatus: 'ready' },
    { key: 'cancel', toStatus: 'cancelled' },
  ],
  preparing: [
    { key: 'mark_ready', toStatus: 'ready' },
    { key: 'cancel', toStatus: 'cancelled' },
  ],
  ready: [
    { key: 'complete', toStatus: 'completed' },
    { key: 'cancel', toStatus: 'cancelled' },
  ],
};
const KITCHEN_ACTIONS = new Set(['start_preparing', 'mark_ready']);
const ROLE_RANK = { owner: 5, manager: 4, representative: 3, support_agent: 2, employee: 1 };
const MANAGER_RANK = ROLE_RANK.manager;

const QUEUE_LANE_CAP = 10;
const MARKETPLACE_QUEUE_CAP = 10;
const EXCEPTION_CAP = 25;
const PAUSE_MAX_MINUTES = 72 * 60;
const PAUSE_MIN_MINUTES = 5;
const SNOOZE_MAX_MINUTES = 7 * 24 * 60;
const READY_STALE_MINUTES = 15;
const DEVICE_OFFLINE_MINUTES = 30;

const SECTION_GATES = {
  truth: ['orders.view', 'pos.use', 'kitchen.view', 'settings.view', 'restaurant.manage'],
  kpis: ['analytics.view_financial', 'restaurant.manage'],
  queue: ['orders.view', 'kitchen.view', 'pos.use'],
  kitchen: ['kitchen.view', 'orders.view'],
  staff: ['team.view', 'settings.view'],
  inventory: ['inventory.view'],
  money: ['payments.view', 'payouts.view', 'analytics.view_financial'],
  stores: ['analytics.view_financial', 'restaurant.manage'],
  setup: ['settings.view', 'restaurant.manage'],
  support: ['support.view'],
};
const PAUSE_PERMISSION_CODES = ['orders.manage', 'settings.manage', 'restaurant.manage'];
const SNOOZE_PERMISSION_CODES = ['orders.manage', 'settings.manage', 'restaurant.manage'];

// ── Pure helpers (unit-tested) ──────────────────────────────────────────────

function channelForOrderSource(source) {
  return IN_STORE_SOURCES.has(String(source || '').trim().toLowerCase())
    ? 'in_store'
    : 'online';
}

function legalActionsForOrder(status, permissions) {
  const actions = LEGAL_ACTIONS[status] || [];
  if (permissions && permissions.has('orders.manage')) return actions.map((a) => ({ ...a }));
  if (permissions && permissions.has('kitchen.update')) {
    return actions.filter((a) => KITCHEN_ACTIONS.has(a.key)).map((a) => ({ ...a }));
  }
  return [];
}

function pctOrNull(partCents, wholeCents) {
  const part = Number(partCents);
  const whole = Number(wholeCents);
  if (!Number.isFinite(part) || !Number.isFinite(whole) || whole <= 0) return null;
  return Math.round((part / whole) * 10000) / 100;
}

function intersectPermissionSets(sets) {
  if (!sets.length) return new Set();
  const [first, ...rest] = sets;
  const out = new Set();
  for (const code of first) {
    if (rest.every((set) => set.has(code))) out.add(code);
  }
  return out;
}

function hasAnyPermission(permissions, codes) {
  return codes.some((code) => permissions.has(code));
}

/**
 * Business date for an instant in a store timezone with a day-start
 * shift, matching the sales-facts SQL:
 *   ((instant AT TIME ZONE tz) - day_start_hour hours)::date
 */
function businessDateFor(now, timezone, dayStartHour = 0) {
  const tz = safeTimezone(timezone);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const lookup = Object.fromEntries(
    parts.filter((p) => p.type !== 'literal').map((p) => [p.type, Number(p.value)])
  );
  const shift = Math.min(23, Math.max(0, Math.floor(Number(dayStartHour) || 0)));
  const wall = new Date(Date.UTC(lookup.year, lookup.month - 1, lookup.day, (lookup.hour % 24) - shift));
  return wall.toISOString().slice(0, 10);
}

function parseExceptionKey(key) {
  const raw = String(key || '').trim();
  const match = raw.match(/^([a-z][a-z0-9_]*):(all|unassigned|[0-9]+)(?::([a-z_]+))?$/);
  if (!match) return null;
  const [, kind, locationSegment, channel] = match;
  return {
    key: raw,
    kind,
    locationId: /^[0-9]+$/.test(locationSegment) ? Number(locationSegment) : null,
    locationSegment,
    channel: channel || null,
  };
}

const SEVERITY_RANK = { critical: 0, high: 1, medium: 2, low: 3 };

function rankExceptions(exceptions) {
  return [...exceptions].sort((a, b) => {
    const severity = (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9);
    if (severity !== 0) return severity;
    const count = (Number(b.count) || 0) - (Number(a.count) || 0);
    if (count !== 0) return count;
    return String(a.key).localeCompare(String(b.key));
  });
}

function normalizeReason(value, field = 'reason') {
  const reason = typeof value === 'string' ? value.trim() : '';
  if (reason.length < 3 || reason.length > 500) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      [field]: 'A reason of 3 to 500 characters is required',
    });
  }
  return reason;
}

/**
 * Resolve a requested expiry from durationMinutes or an explicit
 * timestamp, enforcing the cap. Returns a Date.
 */
function resolveExpiry({ durationMinutes, until, maxMinutes, minMinutes = 1, now = new Date(), field = 'durationMinutes' }) {
  const hasDuration = durationMinutes !== undefined && durationMinutes !== null && durationMinutes !== '';
  const hasUntil = until !== undefined && until !== null && until !== '';
  if (hasDuration === hasUntil) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      [field]: 'Provide exactly one of durationMinutes or an explicit end time',
    });
  }
  let expiry;
  if (hasDuration) {
    const minutes = Number(durationMinutes);
    if (!Number.isInteger(minutes) || minutes < minMinutes || minutes > maxMinutes) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        [field]: `Must be a whole number of minutes between ${minMinutes} and ${maxMinutes}`,
      });
    }
    expiry = new Date(now.getTime() + minutes * 60000);
  } else {
    expiry = new Date(until);
    if (Number.isNaN(expiry.getTime())) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        [field]: 'End time must be a valid timestamp',
      });
    }
    const minutes = (expiry.getTime() - now.getTime()) / 60000;
    if (minutes < minMinutes || minutes > maxMinutes) {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        [field]: `End time must be between ${minMinutes} minutes and ${maxMinutes} minutes from now`,
      });
    }
  }
  return expiry;
}

function validateChannel(value) {
  const channel = String(value || '').trim().toLowerCase();
  if (!CHANNELS.includes(channel)) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      channel: `Must be one of ${CHANNELS.join(', ')}`,
    });
  }
  return channel;
}

// ── Scope resolution ────────────────────────────────────────────────────────

async function listLocations(db, restaurantId) {
  const { rows } = await db.query(
    `SELECT id, name, status, is_primary, timezone, operating_hours,
            day_start_hour, currency_code, address_city, address_state
       FROM restaurant_locations
      WHERE restaurant_id = $1 AND status <> 'archived'
      ORDER BY is_primary DESC, name ASC, id ASC`,
    [restaurantId]
  );
  return rows.map((row) => ({ ...row, id: Number(row.id) }));
}

/**
 * Resolve the merchant-home scope for a read. Returns the mode, the
 * location id set the data queries must use (null = all stores,
 * null-location rows included), the picker locations visible to the
 * caller, and the per-store effective roles for permission resolution.
 */
async function resolveMerchantHomeScope(db, { restaurant, userId, locationId = null }) {
  const [locations, locationScope] = await Promise.all([
    listLocations(db, restaurant.id),
    getLocationScope(restaurant, userId, db),
  ]);
  const assigned = locationScope.mode === 'assigned';
  const assignedIds = assigned ? locationScope.location_ids.map(Number) : null;
  const visibleLocations = assigned
    ? locations.filter((loc) => assignedIds.includes(loc.id))
    : locations;
  const roleByLocation = new Map();
  for (const assignment of locationScope.assignments || []) {
    roleByLocation.set(Number(assignment.location_id), assignment.role_override || restaurant.effective_role);
  }
  const roleFor = (id) => roleByLocation.get(Number(id)) || restaurant.effective_role;

  if (locationId !== null && locationId !== undefined && locationId !== '') {
    const id = normalizeId(locationId);
    if (!id) throw new AppError('A valid store is required', 400, 'invalid_location_id');
    const location = locations.find((loc) => loc.id === id);
    if (!location) throw new AppError('Store not found', 404, 'location_not_found');
    if (assigned && !assignedIds.includes(id)) {
      throw new AppError('You do not have access to this store', 403, 'location_scope_forbidden');
    }
    return {
      mode: 'store',
      assigned,
      locationIds: [id],
      selectedLocationId: id,
      locations: visibleLocations,
      scopedLocations: [location],
      roles: [roleFor(id)],
      roleFor,
    };
  }
  if (assigned) {
    return {
      mode: 'assigned',
      assigned,
      locationIds: assignedIds,
      selectedLocationId: null,
      locations: visibleLocations,
      scopedLocations: visibleLocations,
      roles: assignedIds.map(roleFor),
      roleFor,
    };
  }
  return {
    mode: 'all',
    assigned,
    locationIds: null,
    selectedLocationId: null,
    locations: visibleLocations,
    scopedLocations: visibleLocations,
    roles: [restaurant.effective_role],
    roleFor,
  };
}

/**
 * Resolve the target store for a mutation (pause/snooze). An explicit
 * store is validated; an assigned member with one store defaults to it,
 * with several must choose; an all-store member with no store targets
 * the restaurant as a whole (locationId null).
 */
async function resolveMutationTarget(db, { restaurant, userId, locationId = null }) {
  const scope = await resolveMerchantHomeScope(db, { restaurant, userId, locationId });
  if (scope.mode === 'store') {
    return { locationId: scope.selectedLocationId, roles: scope.roles, assigned: scope.assigned };
  }
  if (scope.mode === 'assigned') {
    if (scope.locationIds.length !== 1) {
      throw new AppError('Choose a store', 400, 'location_required');
    }
    return { locationId: scope.locationIds[0], roles: scope.roles, assigned: true };
  }
  return { locationId: null, roles: scope.roles, assigned: false };
}

async function resolvePermissions(restaurant, userId, roles, deps = {}) {
  const getRestaurantPermissions = deps.getRestaurantPermissions
    || require('./permissionsService').getRestaurantPermissions;
  const uniqueRoles = [...new Set(roles.filter(Boolean))];
  const sets = await Promise.all(uniqueRoles.map((role) => getRestaurantPermissions(
    restaurant, userId, { roleOverride: role }
  )));
  return intersectPermissionSets(sets);
}

async function assertMutationPermission(restaurant, userId, roles, codes, deps = {}) {
  const permissions = await resolvePermissions(restaurant, userId, roles, deps);
  if (!hasAnyPermission(permissions, codes)) {
    throw new AppError('Permission denied', 403, 'forbidden');
  }
  return permissions;
}

// Location predicate for a scoped query. `params` is mutated: when the
// scope is a store set, the id array is appended and the predicate
// references it. Null-location rows never match an assigned/store scope.
function locationPredicate(scope, alias, params) {
  if (!Array.isArray(scope.locationIds)) return '';
  params.push(scope.locationIds);
  return ` AND ${alias}.location_id = ANY($${params.length}::bigint[])`;
}

// ── Channel truth + enforcement ─────────────────────────────────────────────

function legacyChannelState(restaurant, channel, now = new Date()) {
  const closureUntil = restaurant.temporarily_closed_until
    ? new Date(restaurant.temporarily_closed_until)
    : null;
  const temporarilyClosed = closureUntil
    && !Number.isNaN(closureUntil.getTime()) && closureUntil > now;
  if (channel === 'in_store') {
    // The legacy manual pause never blocked in-store ordering (POS kept
    // selling); only the accepts flag gates this channel.
    return restaurant.accepts_in_store_orders === false
      ? { accepting: false, source: 'channel_disabled', reason: null, pausedUntil: null }
      : { accepting: true, source: null, reason: null, pausedUntil: null };
  }
  if (channel === 'online' && restaurant.accepts_online_orders === false) {
    return { accepting: false, source: 'channel_disabled', reason: null, pausedUntil: null };
  }
  if (restaurant.is_accepting_orders_now === false) {
    return {
      accepting: false,
      source: 'legacy_pause',
      reason: restaurant.online_order_pause_reason || null,
      pausedUntil: null,
    };
  }
  if (temporarilyClosed) {
    return {
      accepting: false,
      source: 'temporarily_closed',
      reason: restaurant.online_order_pause_reason || null,
      pausedUntil: closureUntil.toISOString(),
    };
  }
  return { accepting: true, source: null, reason: null, pausedUntil: null };
}

async function listActivePauses(db, restaurantId) {
  const { rows } = await db.query(
    `SELECT id, location_id, channel, reason, paused_until, created_by, created_at
       FROM restaurant_channel_pauses
      WHERE restaurant_id = $1 AND cleared_at IS NULL AND paused_until > NOW()
      ORDER BY paused_until ASC, id ASC`,
    [restaurantId]
  );
  return (rows || [])
    .filter((row) => CHANNELS.includes(row.channel)
      && !Number.isNaN(new Date(row.paused_until).getTime()))
    .map((row) => ({
      id: Number(row.id),
      locationId: row.location_id == null ? null : Number(row.location_id),
      channel: row.channel,
      reason: row.reason,
      pausedUntil: new Date(row.paused_until).toISOString(),
      createdBy: row.created_by,
      createdAt: new Date(row.created_at).toISOString(),
    }));
}

function pauseFor(pauses, channel, locationId) {
  // A store-specific pause wins over a restaurant-wide one for display;
  // either blocks the channel at that store.
  const matching = pauses.filter((pause) => pause.channel === channel
    && (pause.locationId === null || pause.locationId === locationId));
  return matching.find((pause) => pause.locationId === locationId) || matching[0] || null;
}

function channelStateAtStore(restaurant, pauses, channel, location, now = new Date()) {
  const legacy = legacyChannelState(restaurant, channel, now);
  const pause = pauseFor(pauses, channel, location ? location.id : null);
  const storeInactive = location && location.status !== 'active';
  if (storeInactive) {
    return {
      locationId: location.id, accepting: false, paused: false,
      source: 'store_inactive', reason: null, pausedUntil: null, pause,
    };
  }
  if (pause) {
    return {
      locationId: location ? location.id : null, accepting: false, paused: true,
      source: 'channel_pause', reason: pause.reason, pausedUntil: pause.pausedUntil, pause,
    };
  }
  return {
    locationId: location ? location.id : null,
    accepting: legacy.accepting,
    paused: !legacy.accepting && legacy.source !== 'channel_disabled',
    source: legacy.source,
    reason: legacy.reason,
    pausedUntil: legacy.pausedUntil,
    pause: null,
  };
}

/**
 * The single channel-acceptance gate for order creation paths.
 * `restaurant` is the food_restaurants row when the caller already has
 * it; otherwise it is loaded. Throws 409 restaurant_not_accepting_orders
 * with the channel, source, reason, and resume time in the details.
 */
async function assertChannelAccepting(db, { restaurant = null, restaurantId, locationId = null, channel }) {
  const validChannel = validateChannel(channel);
  let row = restaurant;
  if (!row) {
    const { rows } = await db.query(
      `SELECT id, status, accepts_online_orders, accepts_in_store_orders,
              is_accepting_orders_now, online_order_pause_reason,
              temporarily_closed_until
         FROM food_restaurants WHERE id = $1`,
      [restaurantId]
    );
    row = rows[0];
    if (!row) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
  }
  let pauses = [];
  try {
    pauses = await listActivePauses(db, row.id);
  } catch (err) {
    // Deploy sequencing: before the merchant-home migration lands there
    // are no pause rows to enforce; legacy flags below still gate.
    if (err && err.code === '42P01') {
      logger.warn('merchant home: channel pause table missing, legacy flags only');
    } else {
      throw err;
    }
  }
  let location = null;
  if (locationId != null) {
    const { rows } = await db.query(
      'SELECT id, status FROM restaurant_locations WHERE id = $1 AND restaurant_id = $2',
      [locationId, row.id]
    );
    location = rows[0] ? { id: Number(rows[0].id), status: rows[0].status } : null;
  }
  const state = channelStateAtStore(row, pauses, validChannel, location);
  if (!state.accepting) {
    throw new AppError(
      'Restaurant is not accepting orders from this channel',
      409,
      'restaurant_not_accepting_orders',
      {
        channel: validChannel,
        source: state.source,
        reason: state.reason,
        pausedUntil: state.pausedUntil,
        locationId: locationId == null ? null : Number(locationId),
      }
    );
  }
  return state;
}

async function countOpenOrdersForChannel(db, { restaurantId, locationId, channel }) {
  if (channel === 'marketplace') {
    const params = [restaurantId];
    let locationFilter = '';
    if (locationId != null) {
      params.push(locationId);
      locationFilter = ` AND location_id = $${params.length}`;
    }
    const { rows } = await db.query(
      `SELECT COUNT(*)::int AS open_count
         FROM restaurant_delivery_marketplace_orders
        WHERE restaurant_id = $1
          AND status IN ('received', 'accepted', 'preparing')${locationFilter}`,
      params
    );
    return Number(rows[0]?.open_count || 0);
  }
  const sources = channel === 'in_store' ? [...IN_STORE_SOURCES] : ['mobile', 'web'];
  const params = [restaurantId, OPEN_ORDER_STATUSES, sources];
  let locationFilter = '';
  if (locationId != null) {
    params.push(locationId);
    locationFilter = ` AND location_id = $${params.length}`;
  }
  const { rows } = await db.query(
    `SELECT COUNT(*)::int AS open_count
       FROM food_orders
      WHERE restaurant_id = $1
        AND status = ANY($2::text[])
        AND order_source = ANY($3::text[])${locationFilter}`,
    params
  );
  return Number(rows[0]?.open_count || 0);
}

/**
 * Create or replace the active pause for one channel at one store (or
 * restaurant-wide when locationId is null). Open orders on the channel
 * must be explicitly acknowledged; the count at pause time is recorded.
 */
async function setChannelPause(db, {
  restaurant, userId, channel, locationId = null,
  durationMinutes, pausedUntil, reason, acknowledgeOpenOrders = false, now = new Date(),
}) {
  const validChannel = validateChannel(channel);
  const cleanReason = normalizeReason(reason);
  const expiry = resolveExpiry({
    durationMinutes, until: pausedUntil,
    maxMinutes: PAUSE_MAX_MINUTES, minMinutes: PAUSE_MIN_MINUTES, now,
  });
  const openOrderCount = await countOpenOrdersForChannel(db, {
    restaurantId: restaurant.id, locationId, channel: validChannel,
  });
  if (openOrderCount > 0 && acknowledgeOpenOrders !== true) {
    throw new AppError(
      'This channel has open orders; acknowledge them to pause',
      409,
      'channel_pause_open_orders',
      { channel: validChannel, locationId, openOrderCount }
    );
  }
  // Expired uncleared rows release the partial-unique slot; stamp them
  // cleared at their expiry so history stays truthful.
  await db.query(
    `UPDATE restaurant_channel_pauses
        SET cleared_at = paused_until, updated_at = NOW()
      WHERE restaurant_id = $1 AND channel = $2
        AND COALESCE(location_id, 0) = COALESCE($3::bigint, 0)
        AND cleared_at IS NULL AND paused_until <= NOW()`,
    [restaurant.id, validChannel, locationId]
  );
  const { rows } = await db.query(
    `INSERT INTO restaurant_channel_pauses
       (restaurant_id, location_id, channel, reason, paused_until,
        open_order_count, open_orders_acknowledged, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (restaurant_id, channel, COALESCE(location_id, 0))
       WHERE cleared_at IS NULL
     DO UPDATE SET reason = EXCLUDED.reason,
                   paused_until = EXCLUDED.paused_until,
                   open_order_count = EXCLUDED.open_order_count,
                   open_orders_acknowledged = EXCLUDED.open_orders_acknowledged,
                   created_by = EXCLUDED.created_by,
                   updated_at = NOW()
     RETURNING id, location_id, channel, reason, paused_until,
               open_order_count, created_at, updated_at`,
    [restaurant.id, locationId, validChannel, cleanReason, expiry.toISOString(),
      openOrderCount, acknowledgeOpenOrders === true, userId]
  );
  const row = rows[0];
  return {
    id: Number(row.id),
    locationId: row.location_id == null ? null : Number(row.location_id),
    channel: row.channel,
    reason: row.reason,
    pausedUntil: new Date(row.paused_until).toISOString(),
    openOrderCount: Number(row.open_order_count),
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

async function clearChannelPause(db, { restaurant, userId, channel, locationId = null }) {
  const validChannel = validateChannel(channel);
  const { rows } = await db.query(
    `UPDATE restaurant_channel_pauses
        SET cleared_at = NOW(), cleared_by = $4, updated_at = NOW()
      WHERE restaurant_id = $1 AND channel = $2
        AND COALESCE(location_id, 0) = COALESCE($3::bigint, 0)
        AND cleared_at IS NULL
      RETURNING id`,
    [restaurant.id, validChannel, locationId, userId]
  );
  return { channel: validChannel, locationId, cleared: rows.length };
}

// ── Exception snoozes ───────────────────────────────────────────────────────

async function listActiveSnoozes(db, restaurantId) {
  const { rows } = await db.query(
    `SELECT exception_key, location_id, reason, snoozed_until, created_by, created_at
       FROM restaurant_exception_snoozes
      WHERE restaurant_id = $1 AND cleared_at IS NULL AND snoozed_until > NOW()`,
    [restaurantId]
  );
  return new Map(rows.map((row) => [row.exception_key, {
    exceptionKey: row.exception_key,
    locationId: row.location_id == null ? null : Number(row.location_id),
    reason: row.reason,
    snoozedUntil: new Date(row.snoozed_until).toISOString(),
    createdBy: row.created_by,
    createdAt: new Date(row.created_at).toISOString(),
  }]));
}

/**
 * Validate that the caller may snooze this exception key: an assigned
 * member may only snooze exceptions belonging to their stores, never a
 * restaurant-wide ('all') or unassigned-store exception.
 */
function assertSnoozeScope(parsed, scope) {
  if (!parsed) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      exceptionKey: 'Must be a merchant-home exception key',
    });
  }
  if (scope.assigned) {
    if (parsed.locationId == null || !scope.locationIds.includes(parsed.locationId)) {
      throw new AppError('You do not have access to this store', 403, 'location_scope_forbidden');
    }
  }
  return parsed;
}

async function snoozeException(db, {
  restaurant, userId, exceptionKey, durationMinutes, snoozedUntil, reason, now = new Date(),
}) {
  const parsed = parseExceptionKey(exceptionKey);
  if (!parsed) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      exceptionKey: 'Must be a merchant-home exception key',
    });
  }
  const cleanReason = normalizeReason(reason);
  const expiry = resolveExpiry({
    durationMinutes, until: snoozedUntil,
    maxMinutes: SNOOZE_MAX_MINUTES, minMinutes: 5, now,
  });
  await db.query(
    `UPDATE restaurant_exception_snoozes
        SET cleared_at = snoozed_until, updated_at = NOW()
      WHERE restaurant_id = $1 AND exception_key = $2
        AND cleared_at IS NULL AND snoozed_until <= NOW()`,
    [restaurant.id, parsed.key]
  );
  const { rows } = await db.query(
    `INSERT INTO restaurant_exception_snoozes
       (restaurant_id, location_id, exception_key, reason, snoozed_until, created_by)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (restaurant_id, exception_key) WHERE cleared_at IS NULL
     DO UPDATE SET reason = EXCLUDED.reason,
                   snoozed_until = EXCLUDED.snoozed_until,
                   location_id = EXCLUDED.location_id,
                   created_by = EXCLUDED.created_by,
                   updated_at = NOW()
     RETURNING exception_key, location_id, reason, snoozed_until, created_at, updated_at`,
    [restaurant.id, parsed.locationId, parsed.key, cleanReason, expiry.toISOString(), userId]
  );
  const row = rows[0];
  return {
    exceptionKey: row.exception_key,
    locationId: row.location_id == null ? null : Number(row.location_id),
    reason: row.reason,
    snoozedUntil: new Date(row.snoozed_until).toISOString(),
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

async function clearExceptionSnooze(db, { restaurant, userId, exceptionKey }) {
  const parsed = parseExceptionKey(exceptionKey);
  if (!parsed) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      exceptionKey: 'Must be a merchant-home exception key',
    });
  }
  const { rows } = await db.query(
    `UPDATE restaurant_exception_snoozes
        SET cleared_at = NOW(), cleared_by = $3, updated_at = NOW()
      WHERE restaurant_id = $1 AND exception_key = $2 AND cleared_at IS NULL
      RETURNING id`,
    [restaurant.id, parsed.key, userId]
  );
  return { exceptionKey: parsed.key, cleared: rows.length };
}

// ── Read sections ───────────────────────────────────────────────────────────

function effectiveCurrency(restaurant, scope) {
  if (scope.mode === 'store') {
    const store = scope.scopedLocations[0];
    if (store && store.currency_code) return String(store.currency_code).toUpperCase();
  }
  return String(restaurant.currency_code || 'USD').toUpperCase();
}

async function truthSection(db, { restaurant, scope, now }) {
  const pauses = await listActivePauses(db, restaurant.id);
  const stores = scope.scopedLocations.length
    ? scope.scopedLocations
    : [null];
  const channels = {};
  for (const channel of CHANNELS) {
    const perStore = stores.map((location) => channelStateAtStore(restaurant, pauses, channel, location, now));
    const acceptingStores = perStore.filter((state) => state.accepting).length;
    const blocking = perStore.find((state) => !state.accepting) || null;
    channels[channel] = {
      // Aggregate accepting means at least one scoped store can take
      // this channel right now; per-store truth rides alongside.
      accepting: acceptingStores > 0,
      acceptingStoreCount: acceptingStores,
      storeCount: perStore.length,
      paused: perStore.some((state) => state.paused),
      source: acceptingStores > 0 ? null : (blocking ? blocking.source : null),
      reason: acceptingStores > 0 ? null : (blocking ? blocking.reason : null),
      pausedUntil: acceptingStores > 0 ? null : (blocking ? blocking.pausedUntil : null),
      stores: perStore.map((state) => ({
        locationId: state.locationId,
        accepting: state.accepting,
        paused: state.paused,
        source: state.source,
        reason: state.reason,
        pausedUntil: state.pausedUntil,
        pauseId: state.pause ? state.pause.id : null,
      })),
    };
  }
  const hoursStores = stores.map((location) => {
    const timezone = safeTimezone(location?.timezone || restaurant.timezone);
    const operatingHours = location && location.operating_hours
      && Object.keys(location.operating_hours).length
      ? location.operating_hours
      : restaurant.operating_hours;
    const evaluated = evaluateOperatingHours(operatingHours, timezone, now);
    return {
      locationId: location ? location.id : null,
      timezone,
      isOpen: evaluated.isOpen,
      opensAt: evaluated.opensAt,
      closesAt: evaluated.closesAt,
      messageCode: evaluated.messageCode,
      messageParams: evaluated.messageParams,
      businessDate: businessDateFor(now, timezone, location?.day_start_hour || 0),
    };
  });
  return {
    restaurantStatus: restaurant.status,
    channels,
    hours: {
      anyOpen: hoursStores.some((store) => store.isOpen),
      stores: hoursStores,
    },
    activePauses: pauses.filter((pause) => pause.locationId === null
      || !Array.isArray(scope.locationIds)
      || scope.locationIds.includes(pause.locationId)),
  };
}

async function kpisSection(db, { restaurant, scope, permissions, effectiveRoleRank, now, deps }) {
  const currency = effectiveCurrency(restaurant, scope);
  const timezone = safeTimezone(restaurant.timezone);
  const primaryStore = scope.scopedLocations.find((loc) => loc.is_primary)
    || scope.scopedLocations[0] || null;
  const businessDate = businessDateFor(
    now,
    primaryStore?.timezone || timezone,
    primaryStore?.day_start_hour || 0
  );
  // Sales facts with a wide date window; the outer filter pins each row
  // to its own store's business date (timezone + day-start shift).
  const fromDate = new Date(now.getTime() - 2 * 86400000).toISOString().slice(0, 10);
  const toDate = new Date(now.getTime() + 2 * 86400000).toISOString().slice(0, 10);
  const cteScope = Array.isArray(scope.locationIds) ? { mode: 'assigned' } : { mode: 'all' };
  const params = [restaurant.id, fromDate, toDate, timezone];
  if (cteScope.mode === 'assigned') params.push(scope.locationIds);
  params.push(String(restaurant.currency_code || currency).toUpperCase());
  const fallbackCurrencyParam = params.length;
  const { rows } = await db.query(
    `${orderFinancialsCte(cteScope)}
     SELECT COALESCE(NULLIF(UPPER(currency_code), ''), $${fallbackCurrencyParam}) AS currency_code,
            COUNT(*) FILTER (WHERE status NOT IN ('cancelled', 'refunded'))::int AS order_count,
            COUNT(*) FILTER (WHERE net_collected_cents > 0)::int AS paid_order_count,
            COALESCE(SUM(net_collected_cents), 0)::bigint AS sales_cents,
            COALESCE(SUM(total_cents) FILTER (WHERE status NOT IN ('cancelled', 'refunded')), 0)::bigint AS gross_order_value_cents,
            COALESCE(SUM(refunded_cents), 0)::bigint AS refunded_cents
       FROM order_financials
      WHERE business_date = ((NOW() AT TIME ZONE store_timezone)
              - (store_day_start_hour * INTERVAL '1 hour'))::date
      GROUP BY 1`,
    params
  );
  let sales = {
    orderCount: 0, paidOrderCount: 0, salesCents: 0,
    grossOrderValueCents: 0, refundedCents: 0,
  };
  const excludedByCurrency = [];
  for (const row of rows) {
    const entry = {
      currencyCode: String(row.currency_code || '').toUpperCase(),
      orderCount: Number(row.order_count) || 0,
      paidOrderCount: Number(row.paid_order_count) || 0,
      salesCents: Number(row.sales_cents) || 0,
      grossOrderValueCents: Number(row.gross_order_value_cents) || 0,
      refundedCents: Number(row.refunded_cents) || 0,
    };
    if (entry.currencyCode === currency) sales = entry;
    else if (entry.salesCents !== 0 || entry.orderCount !== 0) excludedByCurrency.push(entry);
  }
  const data = {
    businessDate,
    timezone: primaryStore?.timezone || timezone,
    currencyCode: currency,
    salesCents: sales.salesCents,
    orderCount: sales.orderCount,
    paidOrderCount: sales.paidOrderCount,
    grossOrderValueCents: sales.grossOrderValueCents,
    refundedCents: sales.refundedCents,
    // Never a false zero: no paid orders means no average ticket.
    avgTicketCents: sales.paidOrderCount > 0
      ? Math.round(sales.salesCents / sales.paidOrderCount)
      : null,
    excludedByCurrency,
    labor: { status: 'forbidden', costCents: null, hours: null, pct: null },
    food: {
      status: 'forbidden', actualCostCents: null, actualPct: null,
      theoreticalCostCents: null, theoreticalPct: null,
    },
  };
  if (effectiveRoleRank < MANAGER_RANK) return data;
  try {
    const computeLabor = deps.computeLabor
      || require('./restaurantPayrollService').computeLabor;
    const computeFoodCostTotals = deps.computeFoodCostTotals
      || require('./restaurantPrimeCostService').computeFoodCostTotals;
    const locationIds = Array.isArray(scope.locationIds) ? scope.locationIds : null;
    const [labor, food] = await Promise.all([
      computeLabor({ restaurant, fromDate: businessDate, toDate: businessDate, locationIds }),
      computeFoodCostTotals(db, {
        restaurantId: restaurant.id, fromDate: businessDate, toDate: businessDate,
        timezone, locationIds, currencyCode: currency,
      }),
    ]);
    data.labor = {
      status: 'ok',
      costCents: Number(labor.labor_cost_cents) || 0,
      hours: Number(labor.total_hours) || 0,
      overtimeHours: Number(labor.overtime_hours) || 0,
      pct: pctOrNull(labor.labor_cost_cents, sales.salesCents),
      currencyCode: labor.currency || currency,
    };
    data.food = {
      status: 'ok',
      actualCostCents: Number(food.actual_cost_cents) || 0,
      actualPct: pctOrNull(food.actual_cost_cents, sales.salesCents),
      theoreticalCostCents: Number(food.theoretical_cost_cents) || 0,
      theoreticalPct: pctOrNull(food.theoretical_cost_cents, sales.salesCents),
      currencyCode: food.currency_code || currency,
    };
  } catch (err) {
    // Sales truth stands; labor/food degrade honestly instead of
    // rendering zeros a manager would act on.
    logger.warn('merchant home: labor/food unavailable', { message: err.message });
    data.labor = { status: 'unavailable', costCents: null, hours: null, pct: null };
    data.food = {
      status: 'unavailable', actualCostCents: null, actualPct: null,
      theoreticalCostCents: null, theoreticalPct: null,
    };
  }
  void permissions;
  return data;
}

function shapeQueueOrder(row, permissions, now) {
  const promisedAt = row.promised_at ? new Date(row.promised_at) : null;
  const readyAt = row.ready_at ? new Date(row.ready_at) : null;
  const late = Boolean(promisedAt && promisedAt < now
    && ['received', 'accepted', 'preparing'].includes(row.status));
  return {
    id: Number(row.id),
    queueNumber: row.queue_number == null ? null : Number(row.queue_number),
    status: row.status,
    lane: LANE_BY_STATUS[row.status] || null,
    channel: channelForOrderSource(row.order_source),
    orderSource: row.order_source,
    fulfillmentType: row.fulfillment_type,
    locationId: row.location_id == null ? null : Number(row.location_id),
    totalCents: Number(row.total_cents) || 0,
    currencyCode: row.currency_code,
    paymentStatus: row.payment_status,
    promisedAt: promisedAt ? promisedAt.toISOString() : null,
    scheduledFor: row.scheduled_for ? new Date(row.scheduled_for).toISOString() : null,
    createdAt: new Date(row.created_at).toISOString(),
    ageMinutes: Math.max(0, Math.floor((now - new Date(row.created_at)) / 60000)),
    late,
    staleReady: Boolean(row.status === 'ready' && readyAt
      && now - readyAt > READY_STALE_MINUTES * 60000),
    legalActions: legalActionsForOrder(row.status, permissions),
  };
}

async function queueSection(db, { restaurant, scope, permissions, now }) {
  const prepLead = Number(restaurant.prep_time_min) || 30;
  const countParams = [restaurant.id, OPEN_ORDER_STATUSES, prepLead, READY_STALE_MINUTES];
  const countLocation = locationPredicate(scope, 'fo', countParams);
  const { rows: countRows } = await db.query(
    `SELECT fo.status, fo.location_id,
            COUNT(*)::int AS order_count,
            COUNT(*) FILTER (
              WHERE fo.promised_at IS NOT NULL AND fo.promised_at < NOW()
                AND fo.status IN ('received', 'accepted', 'preparing')
            )::int AS late_count,
            COUNT(*) FILTER (
              WHERE fo.status = 'ready' AND fo.ready_at IS NOT NULL
                AND fo.ready_at < NOW() - ($4::int * INTERVAL '1 minute')
            )::int AS stale_ready_count,
            COUNT(*) FILTER (
              WHERE fo.scheduled_for IS NOT NULL
                AND fo.scheduled_for > NOW() + ($3::int * INTERVAL '1 minute')
            )::int AS scheduled_count
       FROM food_orders fo
      WHERE fo.restaurant_id = $1 AND fo.status = ANY($2::text[])${countLocation}
      GROUP BY fo.status, fo.location_id`,
    countParams
  );
  const lanes = {
    new: { count: 0, lateCount: 0, orders: [] },
    preparing: { count: 0, lateCount: 0, orders: [] },
    ready: { count: 0, lateCount: 0, staleCount: 0, orders: [] },
  };
  let scheduledCount = 0;
  const lateByLocation = new Map();
  for (const row of countRows) {
    scheduledCount += Number(row.scheduled_count) || 0;
    const lane = LANE_BY_STATUS[row.status];
    if (!lane) continue;
    // Scheduled orders not yet due are not lane work yet.
    lanes[lane].count += (Number(row.order_count) || 0) - (Number(row.scheduled_count) || 0);
    lanes[lane].lateCount += Number(row.late_count) || 0;
    if (lane === 'ready') lanes.ready.staleCount += Number(row.stale_ready_count) || 0;
    if (Number(row.late_count) > 0) {
      const key = row.location_id == null ? 'unassigned' : String(Number(row.location_id));
      lateByLocation.set(key, (lateByLocation.get(key) || 0) + Number(row.late_count));
    }
  }
  const itemParams = [restaurant.id, OPEN_ORDER_STATUSES, prepLead, QUEUE_LANE_CAP];
  const itemLocation = locationPredicate(scope, 'fo', itemParams);
  const { rows: itemRows } = await db.query(
    `SELECT * FROM (
       SELECT fo.id, fo.queue_number, fo.status, fo.order_source,
              fo.fulfillment_type, fo.location_id, fo.total_cents,
              fo.currency_code, fo.payment_status, fo.promised_at,
              fo.scheduled_for, fo.ready_at, fo.created_at,
              ROW_NUMBER() OVER (
                PARTITION BY CASE WHEN fo.status IN ('received', 'accepted') THEN 'new'
                                  ELSE fo.status END
                ORDER BY fo.promised_at ASC NULLS LAST, fo.created_at ASC, fo.id ASC
              ) AS lane_rank
         FROM food_orders fo
        WHERE fo.restaurant_id = $1 AND fo.status = ANY($2::text[])
          AND (fo.scheduled_for IS NULL
               OR fo.scheduled_for <= NOW() + ($3::int * INTERVAL '1 minute'))${itemLocation}
     ) ranked
      WHERE lane_rank <= $4
      ORDER BY CASE status WHEN 'received' THEN 0 WHEN 'accepted' THEN 1
                           WHEN 'preparing' THEN 2 ELSE 3 END,
               promised_at ASC NULLS LAST, created_at ASC, id ASC`,
    itemParams
  );
  for (const row of itemRows) {
    const shaped = shapeQueueOrder(row, permissions, now);
    if (shaped.lane && lanes[shaped.lane].orders.length < QUEUE_LANE_CAP) {
      lanes[shaped.lane].orders.push(shaped);
    }
  }
  let marketplace = { status: 'ok', openCount: 0, orders: [] };
  try {
    const mpParams = [restaurant.id];
    const mpLocation = locationPredicate(scope, 'mo', mpParams);
    mpParams.push(MARKETPLACE_QUEUE_CAP);
    const { rows } = await db.query(
      `SELECT mo.id, mo.status, mo.location_id, mo.total_cents,
              mo.currency_code, mo.external_order_id, mo.received_at,
              mi.provider,
              COUNT(*) OVER ()::int AS open_count
         FROM restaurant_delivery_marketplace_orders mo
         JOIN restaurant_delivery_marketplace_integrations mi
           ON mi.id = mo.integration_id
        WHERE mo.restaurant_id = $1
          AND mo.status IN ('received', 'accepted', 'preparing', 'ready')${mpLocation}
        ORDER BY mo.received_at ASC, mo.id ASC
        LIMIT $${mpParams.length}`,
      mpParams
    );
    marketplace = {
      status: 'ok',
      openCount: rows.length ? Number(rows[0].open_count) : 0,
      orders: rows.map((row) => ({
        id: Number(row.id),
        provider: row.provider,
        externalOrderId: row.external_order_id,
        status: row.status,
        locationId: row.location_id == null ? null : Number(row.location_id),
        totalCents: Number(row.total_cents) || 0,
        currencyCode: row.currency_code,
        receivedAt: new Date(row.received_at).toISOString(),
      })),
    };
  } catch (err) {
    logger.warn('merchant home: marketplace queue unavailable', { message: err.message });
    marketplace = { status: 'unavailable', openCount: null, orders: [] };
  }
  return {
    lanes,
    laneCap: QUEUE_LANE_CAP,
    scheduledCount,
    lateByLocation: Object.fromEntries(lateByLocation),
    marketplace,
  };
}

async function kitchenSection(db, { restaurant, scope }) {
  const params = [restaurant.id, OPEN_ORDER_STATUSES];
  const location = locationPredicate(scope, 'fo', params);
  const { rows: [items] } = await db.query(
    `SELECT COUNT(*)::int AS item_count,
            COUNT(*) FILTER (WHERE foi.kitchen_status = 'queued')::int AS queued_items,
            COUNT(*) FILTER (WHERE foi.kitchen_status = 'preparing')::int AS preparing_items,
            COUNT(*) FILTER (WHERE foi.kitchen_status = 'ready')::int AS ready_items,
            COUNT(*) FILTER (WHERE foi.kitchen_status = 'held')::int AS held_items,
            COUNT(*) FILTER (WHERE foi.kitchen_status = 'delayed')::int AS delayed_items,
            COUNT(*) FILTER (WHERE foi.kitchen_status = 'problem')::int AS problem_items
       FROM food_order_items foi
       JOIN food_orders fo ON fo.id = foi.order_id
      WHERE fo.restaurant_id = $1 AND fo.status = ANY($2::text[])${location}`,
    params
  );
  const deviceParams = [restaurant.id, DEVICE_OFFLINE_MINUTES];
  const deviceLocation = locationPredicate(scope, 'd', deviceParams);
  const { rows: devices } = await db.query(
    `SELECT d.location_id,
            COUNT(*)::int AS paired_devices,
            COUNT(*) FILTER (
              WHERE d.last_seen_at IS NOT NULL
                AND d.last_seen_at > NOW() - ($2::int * INTERVAL '1 minute')
            )::int AS online_devices
       FROM restaurant_app_devices d
      WHERE d.restaurant_id = $1 AND d.status = 'paired'
        AND d.app_key IN ('kitchen', 'pos', 'display')${deviceLocation}
      GROUP BY d.location_id`,
    deviceParams
  );
  const paired = devices.reduce((sum, row) => sum + Number(row.paired_devices), 0);
  const online = devices.reduce((sum, row) => sum + Number(row.online_devices), 0);
  return {
    items: {
      total: Number(items.item_count) || 0,
      queued: Number(items.queued_items) || 0,
      preparing: Number(items.preparing_items) || 0,
      ready: Number(items.ready_items) || 0,
      held: Number(items.held_items) || 0,
      delayed: Number(items.delayed_items) || 0,
      problem: Number(items.problem_items) || 0,
    },
    devices: {
      paired,
      online,
      offline: paired - online,
      offlineByLocation: Object.fromEntries(devices
        .map((row) => [
          row.location_id == null ? 'unassigned' : String(Number(row.location_id)),
          Number(row.paired_devices) - Number(row.online_devices),
        ])
        .filter(([, count]) => count > 0)),
    },
  };
}

async function staffSection(db, { restaurant, scope }) {
  let activeMembers;
  if (scope.assigned) {
    // Only members assigned to the caller's stores; the restaurant-wide
    // roster would leak other stores' staffing.
    const { rows } = await db.query(
      `SELECT COUNT(DISTINCT lm.membership_id)::int AS active_members
         FROM restaurant_location_memberships lm
         JOIN business_members bm ON bm.id = lm.membership_id
        WHERE lm.restaurant_id = $1 AND lm.status = 'active'
          AND bm.business_id = $2 AND bm.status = 'active'
          AND lm.location_id = ANY($3::bigint[])`,
      [restaurant.id, restaurant.business_id, scope.locationIds]
    );
    activeMembers = Number(rows[0]?.active_members) || 0;
  } else {
    const { rows } = await db.query(
      `SELECT COUNT(*)::int AS active_members
         FROM business_members
        WHERE business_id = $1 AND status = 'active'`,
      [restaurant.business_id]
    );
    activeMembers = Number(rows[0]?.active_members) || 0;
  }
  const params = [restaurant.id];
  const location = locationPredicate(scope, 's', params);
  const { rows: [shifts] } = await db.query(
    `SELECT COUNT(*)::int AS open_pos_shifts,
            MIN(s.opened_at) AS oldest_open_shift_at
       FROM restaurant_pos_shifts s
      WHERE s.restaurant_id = $1 AND s.status = 'open'${location}`,
    params
  );
  return {
    activeMembers,
    openPosShifts: Number(shifts.open_pos_shifts) || 0,
    oldestOpenShiftAt: shifts.oldest_open_shift_at
      ? new Date(shifts.oldest_open_shift_at).toISOString()
      : null,
  };
}

async function inventorySection(db, { restaurant, scope }) {
  const params = [restaurant.id];
  const location = locationPredicate(scope, 'i', params);
  const available = availableQuantitySql('i', 'lots', 'reserved');
  const { rows } = await db.query(
    `SELECT i.location_id,
            COUNT(*)::int AS total_items,
            COUNT(*) FILTER (
              WHERE i.reorder_point > 0 AND ${available} <= i.reorder_point
            )::int AS low_stock_items,
            COUNT(*) FILTER (WHERE ${available} <= 0)::int AS out_of_stock_items,
            COALESCE(SUM(lots.expiring_soon_lots), 0)::int AS expiring_soon_lots,
            COALESCE(SUM(lots.expired_quantity), 0) AS expired_quantity
       FROM restaurant_inventory_items i
       LEFT JOIN ${lotTotalsSubquery('$1')} lots ON lots.inventory_item_id = i.id
       LEFT JOIN ${reservedQuantitySubquery('$1')} reserved
         ON reserved.inventory_item_id = i.id
      WHERE i.restaurant_id = $1 AND i.is_active = TRUE
        AND i.deleted_at IS NULL${location}
      GROUP BY i.location_id`,
    params
  );
  const totals = {
    totalItems: 0, lowStockItems: 0, outOfStockItems: 0,
    expiringSoonLots: 0, expiredQuantity: 0,
  };
  const lowStockByLocation = {};
  for (const row of rows) {
    totals.totalItems += Number(row.total_items) || 0;
    totals.lowStockItems += Number(row.low_stock_items) || 0;
    totals.outOfStockItems += Number(row.out_of_stock_items) || 0;
    totals.expiringSoonLots += Number(row.expiring_soon_lots) || 0;
    totals.expiredQuantity += Number(row.expired_quantity) || 0;
    if (Number(row.low_stock_items) > 0) {
      const key = row.location_id == null ? 'unassigned' : String(Number(row.location_id));
      lowStockByLocation[key] = Number(row.low_stock_items);
    }
  }
  return { ...totals, lowStockByLocation };
}

async function moneySection(db, { restaurant }) {
  const [{ rows: payoutRows }, { rows: connectRows }] = await Promise.all([
    db.query(
      `SELECT status, currency_code,
              COUNT(*)::int AS payout_count,
              COALESCE(SUM(amount_cents), 0)::bigint AS amount_cents
         FROM restaurant_payouts
        WHERE restaurant_id = $1
          AND status IN ('requested', 'approved', 'processing', 'failed')
        GROUP BY status, currency_code
        ORDER BY status, currency_code`,
      [restaurant.id]
    ),
    db.query(
      `SELECT charges_enabled, payouts_enabled, onboarding_complete
         FROM restaurant_connect_accounts WHERE restaurant_id = $1`,
      [restaurant.id]
    ),
  ]);
  const byStatus = {};
  for (const row of payoutRows) {
    if (!byStatus[row.status]) byStatus[row.status] = { count: 0, amounts: [] };
    byStatus[row.status].count += Number(row.payout_count) || 0;
    byStatus[row.status].amounts.push({
      currencyCode: String(row.currency_code).toUpperCase(),
      amountCents: Number(row.amount_cents) || 0,
    });
  }
  const connect = connectRows[0] || null;
  return {
    // Payouts and the Connect account are restaurant-level money; the
    // caller only reaches this section with all-store scope.
    scope: 'restaurant',
    payouts: byStatus,
    failedPayoutCount: byStatus.failed ? byStatus.failed.count : 0,
    connect: connect
      ? {
        connected: true,
        chargesEnabled: connect.charges_enabled === true,
        payoutsEnabled: connect.payouts_enabled === true,
        onboardingComplete: connect.onboarding_complete === true,
      }
      : { connected: false, chargesEnabled: false, payoutsEnabled: false, onboardingComplete: false },
  };
}

async function storesSection(db, { restaurant, scope, now }) {
  const pauses = await listActivePauses(db, restaurant.id);
  const currency = String(restaurant.currency_code || 'USD').toUpperCase();
  const timezone = safeTimezone(restaurant.timezone);
  const fromDate = new Date(now.getTime() - 2 * 86400000).toISOString().slice(0, 10);
  const toDate = new Date(now.getTime() + 2 * 86400000).toISOString().slice(0, 10);
  const cteScope = Array.isArray(scope.locationIds) ? { mode: 'assigned' } : { mode: 'all' };
  const params = [restaurant.id, fromDate, toDate, timezone];
  if (cteScope.mode === 'assigned') params.push(scope.locationIds);
  params.push(currency);
  const currencyParam = params.length;
  const { rows: salesRows } = await db.query(
    `${orderFinancialsCte(cteScope)}
     SELECT location_id,
            COUNT(*) FILTER (WHERE status NOT IN ('cancelled', 'refunded'))::int AS order_count,
            COALESCE(SUM(net_collected_cents), 0)::bigint AS sales_cents
       FROM order_financials
      WHERE business_date = ((NOW() AT TIME ZONE store_timezone)
              - (store_day_start_hour * INTERVAL '1 hour'))::date
        AND COALESCE(NULLIF(UPPER(currency_code), ''), $${currencyParam}) = $${currencyParam}
      GROUP BY location_id`,
    params
  );
  const salesByLocation = new Map(salesRows.map((row) => [
    row.location_id == null ? 'unassigned' : Number(row.location_id),
    { orderCount: Number(row.order_count) || 0, salesCents: Number(row.sales_cents) || 0 },
  ]));
  const openParams = [restaurant.id, OPEN_ORDER_STATUSES];
  const openLocation = locationPredicate(scope, 'fo', openParams);
  const { rows: openRows } = await db.query(
    `SELECT fo.location_id, COUNT(*)::int AS open_orders,
            COUNT(*) FILTER (
              WHERE fo.promised_at IS NOT NULL AND fo.promised_at < NOW()
                AND fo.status IN ('received', 'accepted', 'preparing')
            )::int AS late_orders
       FROM food_orders fo
      WHERE fo.restaurant_id = $1 AND fo.status = ANY($2::text[])${openLocation}
      GROUP BY fo.location_id`,
    openParams
  );
  const openByLocation = new Map(openRows.map((row) => [
    row.location_id == null ? 'unassigned' : Number(row.location_id),
    { openOrders: Number(row.open_orders) || 0, lateOrders: Number(row.late_orders) || 0 },
  ]));
  const stores = scope.scopedLocations.map((location) => {
    const channelStates = Object.fromEntries(CHANNELS.map((channel) => {
      const state = channelStateAtStore(restaurant, pauses, channel, location, now);
      return [channel, {
        accepting: state.accepting, paused: state.paused,
        source: state.source, pausedUntil: state.pausedUntil,
      }];
    }));
    const evaluated = evaluateOperatingHours(
      location.operating_hours && Object.keys(location.operating_hours).length
        ? location.operating_hours
        : restaurant.operating_hours,
      safeTimezone(location.timezone || timezone),
      now
    );
    const sales = salesByLocation.get(location.id) || { orderCount: 0, salesCents: 0 };
    const open = openByLocation.get(location.id) || { openOrders: 0, lateOrders: 0 };
    return {
      locationId: location.id,
      name: location.name,
      status: location.status,
      isPrimary: location.is_primary === true,
      timezone: safeTimezone(location.timezone || timezone),
      currencyCode: String(location.currency_code || currency).toUpperCase(),
      businessDate: businessDateFor(now, location.timezone || timezone, location.day_start_hour || 0),
      isOpen: evaluated.isOpen,
      channels: channelStates,
      salesCents: sales.salesCents,
      orderCount: sales.orderCount,
      openOrders: open.openOrders,
      lateOrders: open.lateOrders,
    };
  });
  const unassignedSales = salesByLocation.get('unassigned') || null;
  const unassignedOpen = openByLocation.get('unassigned') || null;
  return {
    currencyCode: currency,
    stores,
    // Null-location activity is only visible with all-store scope and
    // is labeled, never folded into a store card.
    unassigned: scope.mode === 'all' && (unassignedSales || unassignedOpen)
      ? {
        salesCents: unassignedSales ? unassignedSales.salesCents : 0,
        orderCount: unassignedSales ? unassignedSales.orderCount : 0,
        openOrders: unassignedOpen ? unassignedOpen.openOrders : 0,
        lateOrders: unassignedOpen ? unassignedOpen.lateOrders : 0,
      }
      : null,
  };
}

async function setupSection(db, { restaurant, scope }) {
  const locationParams = [restaurant.id];
  const deviceLocation = locationPredicate(scope, 'd', locationParams);
  const integrationParams = [restaurant.id];
  const integrationLocation = locationPredicate(scope, 'mi', integrationParams);
  const [
    { rows: [menu] },
    { rows: [devices] },
    { rows: [integrations] },
    { rows: [connect] },
    { rows: [inventory] },
  ] = await Promise.all([
    db.query(
      `SELECT COUNT(*) FILTER (
                WHERE publication_status = 'published' AND archived_at IS NULL
              )::int AS published_items
         FROM food_menu_items WHERE restaurant_id = $1`,
      [restaurant.id]
    ),
    db.query(
      `SELECT COUNT(*) FILTER (WHERE d.status = 'paired')::int AS paired_devices
         FROM restaurant_app_devices d
        WHERE d.restaurant_id = $1${deviceLocation}`,
      locationParams
    ),
    db.query(
      `SELECT COUNT(*) FILTER (WHERE mi.status = 'enabled')::int AS enabled_integrations,
              COUNT(*) FILTER (WHERE mi.status = 'error')::int AS error_integrations
         FROM restaurant_delivery_marketplace_integrations mi
        WHERE mi.restaurant_id = $1${integrationLocation}`,
      integrationParams
    ),
    db.query(
      `SELECT charges_enabled FROM restaurant_connect_accounts WHERE restaurant_id = $1`,
      [restaurant.id]
    ),
    db.query(
      `SELECT COUNT(*)::int AS total_items
         FROM restaurant_inventory_items
        WHERE restaurant_id = $1 AND is_active = TRUE AND deleted_at IS NULL`,
      [restaurant.id]
    ),
  ]);
  const hoursSet = scope.scopedLocations.some((location) => location.operating_hours
    && Object.keys(location.operating_hours).length > 0)
    || Boolean(restaurant.operating_hours && Object.keys(restaurant.operating_hours).length > 0);
  const items = [
    { key: 'menu_published', done: Number(menu.published_items) > 0, destination: 'menu' },
    { key: 'hours_set', done: hoursSet, destination: 'settings' },
    { key: 'store_configured', done: scope.locations.length > 0, destination: 'stores' },
    { key: 'payments_connected', done: Boolean(connect && connect.charges_enabled), destination: 'money' },
    { key: 'device_paired', done: Number(devices.paired_devices) > 0, destination: 'devices' },
    { key: 'marketplace_enabled', done: Number(integrations.enabled_integrations) > 0, destination: 'marketplaces' },
    { key: 'inventory_started', done: Number(inventory.total_items) > 0, destination: 'inventory' },
  ];
  return {
    items,
    completeCount: items.filter((item) => item.done).length,
    totalCount: items.length,
    marketplaceErrorCount: Number(integrations.error_integrations) || 0,
  };
}

async function supportSection(db, { restaurant, scope }) {
  // Cases carry no store of their own; an assigned member sees only
  // cases tied to orders at their stores (null-order cases stay hidden).
  const params = [restaurant.id];
  let locationFilter = '';
  if (Array.isArray(scope.locationIds)) {
    params.push(scope.locationIds);
    locationFilter = ` AND fo.location_id = ANY($${params.length}::bigint[])`;
  }
  const { rows: [row] } = await db.query(
    `SELECT COUNT(*)::int AS open_cases,
            COUNT(*) FILTER (WHERE sc.is_escalated = TRUE)::int AS escalated_cases,
            COUNT(*) FILTER (WHERE sc.priority IN ('high', 'urgent'))::int AS high_priority_cases,
            COUNT(*) FILTER (WHERE sc.due_at IS NOT NULL AND sc.due_at < NOW())::int AS overdue_cases
       FROM restaurant_support_cases sc
       LEFT JOIN food_orders fo ON fo.id = sc.order_id
      WHERE sc.restaurant_id = $1
        AND sc.status NOT IN ('resolved', 'closed', 'canceled')${locationFilter}`,
    params
  );
  return {
    openCases: Number(row.open_cases) || 0,
    escalatedCases: Number(row.escalated_cases) || 0,
    highPriorityCases: Number(row.high_priority_cases) || 0,
    overdueCases: Number(row.overdue_cases) || 0,
  };
}

// ── Exceptions ──────────────────────────────────────────────────────────────

function exceptionEntry({ kind, locationSegment, channel = null, severity, count, destination, params = {} }) {
  return {
    key: channel ? `${kind}:${locationSegment}:${channel}` : `${kind}:${locationSegment}`,
    kind,
    severity,
    count,
    locationId: /^[0-9]+$/.test(String(locationSegment)) ? Number(locationSegment) : null,
    channel,
    destination,
    params,
  };
}

async function exceptionsSection(db, { restaurant, scope, permissions, sections }) {
  const can = (codes) => hasAnyPermission(permissions, codes);
  const found = [];
  const queue = sections.queue.status === 'ok' ? sections.queue.data : null;
  if (queue && can(SECTION_GATES.queue)) {
    for (const [segment, count] of Object.entries(queue.lateByLocation)) {
      found.push(exceptionEntry({
        kind: 'late_orders', locationSegment: segment, severity: 'high',
        count, destination: 'orders',
      }));
    }
    if (queue.lanes.ready.staleCount > 0) {
      found.push(exceptionEntry({
        kind: 'ready_orders_waiting',
        locationSegment: scope.mode === 'store' ? String(scope.selectedLocationId) : 'all',
        severity: 'medium', count: queue.lanes.ready.staleCount, destination: 'orders',
      }));
    }
  }
  const truth = sections.truth.status === 'ok' ? sections.truth.data : null;
  if (truth && can(SECTION_GATES.truth)) {
    for (const pause of truth.activePauses) {
      found.push(exceptionEntry({
        kind: 'channel_paused',
        locationSegment: pause.locationId == null ? 'all' : String(pause.locationId),
        channel: pause.channel, severity: 'medium', count: 1,
        destination: 'channels',
        params: { reason: pause.reason, pausedUntil: pause.pausedUntil },
      }));
    }
    for (const store of scope.scopedLocations) {
      if (store.status !== 'active') {
        found.push(exceptionEntry({
          kind: 'store_not_active', locationSegment: String(store.id),
          severity: 'high', count: 1, destination: 'stores',
          params: { status: store.status },
        }));
      }
    }
  }
  const inventory = sections.inventory.status === 'ok' ? sections.inventory.data : null;
  if (inventory && can(SECTION_GATES.inventory)) {
    for (const [segment, count] of Object.entries(inventory.lowStockByLocation)) {
      found.push(exceptionEntry({
        kind: 'low_stock', locationSegment: segment, severity: 'medium',
        count, destination: 'inventory',
      }));
    }
    if (inventory.outOfStockItems > 0) {
      found.push(exceptionEntry({
        kind: 'out_of_stock',
        locationSegment: scope.mode === 'store' ? String(scope.selectedLocationId) : 'all',
        severity: 'high', count: inventory.outOfStockItems, destination: 'inventory',
      }));
    }
  }
  const kitchen = sections.kitchen.status === 'ok' ? sections.kitchen.data : null;
  if (kitchen && can(SECTION_GATES.kitchen)) {
    if (kitchen.items.problem > 0) {
      found.push(exceptionEntry({
        kind: 'kitchen_problem_items',
        locationSegment: scope.mode === 'store' ? String(scope.selectedLocationId) : 'all',
        severity: 'high', count: kitchen.items.problem, destination: 'kitchen',
      }));
    }
    for (const [segment, count] of Object.entries(kitchen.devices.offlineByLocation)) {
      found.push(exceptionEntry({
        kind: 'devices_offline', locationSegment: segment, severity: 'medium',
        count, destination: 'devices',
      }));
    }
  }
  const support = sections.support.status === 'ok' ? sections.support.data : null;
  if (support && can(SECTION_GATES.support)) {
    if (support.escalatedCases > 0) {
      found.push(exceptionEntry({
        kind: 'support_escalated', locationSegment: 'all', severity: 'high',
        count: support.escalatedCases, destination: 'support',
      }));
    }
    if (support.overdueCases > 0) {
      found.push(exceptionEntry({
        kind: 'support_overdue', locationSegment: 'all', severity: 'medium',
        count: support.overdueCases, destination: 'support',
      }));
    }
  }
  const money = sections.money.status === 'ok' ? sections.money.data : null;
  if (money && can(SECTION_GATES.money)) {
    if (money.failedPayoutCount > 0) {
      found.push(exceptionEntry({
        kind: 'payout_failed', locationSegment: 'all', severity: 'critical',
        count: money.failedPayoutCount, destination: 'money',
      }));
    }
    if (!money.connect.chargesEnabled) {
      found.push(exceptionEntry({
        kind: 'payments_not_connected', locationSegment: 'all', severity: 'medium',
        count: 1, destination: 'money',
      }));
    }
  }
  const setup = sections.setup.status === 'ok' ? sections.setup.data : null;
  if (setup && can(SECTION_GATES.setup)) {
    if (setup.marketplaceErrorCount > 0) {
      found.push(exceptionEntry({
        kind: 'marketplace_integration_error',
        locationSegment: scope.mode === 'store' ? String(scope.selectedLocationId) : 'all',
        severity: 'high', count: setup.marketplaceErrorCount, destination: 'marketplaces',
      }));
    }
    const incomplete = setup.totalCount - setup.completeCount;
    if (incomplete > 0) {
      found.push(exceptionEntry({
        kind: 'setup_incomplete', locationSegment: 'all', severity: 'low',
        count: incomplete, destination: 'setup',
      }));
    }
  }
  const snoozes = await listActiveSnoozes(db, restaurant.id);
  const active = [];
  const snoozed = [];
  for (const entry of rankExceptions(found)) {
    const snooze = snoozes.get(entry.key) || null;
    // An assigned member can only snooze their own stores' exceptions;
    // restaurant-wide keys are visible but not snoozable for them.
    const snoozable = !scope.assigned
      || (entry.locationId != null && scope.locationIds.includes(entry.locationId));
    const shaped = { ...entry, snoozable, snooze };
    if (snooze) snoozed.push(shaped);
    else active.push(shaped);
  }
  return {
    active: active.slice(0, EXCEPTION_CAP),
    activeCount: active.length,
    snoozed,
    snoozedCount: snoozed.length,
    cap: EXCEPTION_CAP,
  };
}

// ── Payload assembly ────────────────────────────────────────────────────────

async function runSection(name, allowed, asOf, load) {
  if (!allowed) return { status: 'forbidden', asOf, data: null };
  try {
    return { status: 'ok', asOf, data: await load() };
  } catch (err) {
    logger.warn(`merchant home: section ${name} unavailable`, { message: err.message });
    return { status: 'unavailable', asOf, data: null };
  }
}

async function getMerchantHome(db = pool, {
  restaurant, userId, locationId = null, now = new Date(), deps = {},
} = {}) {
  const scope = await resolveMerchantHomeScope(db, { restaurant, userId, locationId });
  const permissions = await resolvePermissions(restaurant, userId, scope.roles, deps);
  const effectiveRoleRank = Math.min(...scope.roles.map((role) => ROLE_RANK[role] || 0));
  const asOf = now.toISOString();
  const can = (codes) => hasAnyPermission(permissions, codes);

  const identity = {
    status: 'ok',
    asOf,
    data: {
      restaurantId: Number(restaurant.id),
      businessId: Number(restaurant.business_id),
      displayName: restaurant.display_name,
      slug: restaurant.slug || null,
      logoUrl: restaurant.logo_url || null,
      status: restaurant.status,
      timezone: safeTimezone(restaurant.timezone),
      currencyCode: String(restaurant.currency_code || 'USD').toUpperCase(),
      effectiveRole: restaurant.effective_role,
    },
  };

  const [truth, kpis, queue, kitchen, staff, inventory, money, stores, setup, support] =
    await Promise.all([
      runSection('truth', can(SECTION_GATES.truth), asOf,
        () => truthSection(db, { restaurant, scope, now })),
      runSection('kpis', can(SECTION_GATES.kpis), asOf,
        () => kpisSection(db, { restaurant, scope, permissions, effectiveRoleRank, now, deps })),
      runSection('queue', can(SECTION_GATES.queue), asOf,
        () => queueSection(db, { restaurant, scope, permissions, now })),
      runSection('kitchen', can(SECTION_GATES.kitchen), asOf,
        () => kitchenSection(db, { restaurant, scope })),
      runSection('staff', can(SECTION_GATES.staff), asOf,
        () => staffSection(db, { restaurant, scope })),
      runSection('inventory', can(SECTION_GATES.inventory), asOf,
        () => inventorySection(db, { restaurant, scope })),
      // Restaurant-level money never reaches an assigned member.
      runSection('money', can(SECTION_GATES.money) && !scope.assigned, asOf,
        () => moneySection(db, { restaurant })),
      runSection('stores', can(SECTION_GATES.stores), asOf,
        () => storesSection(db, { restaurant, scope, now })),
      runSection('setup', can(SECTION_GATES.setup), asOf,
        () => setupSection(db, { restaurant, scope })),
      runSection('support', can(SECTION_GATES.support), asOf,
        () => supportSection(db, { restaurant, scope })),
    ]);
  const sections = {
    identity, truth, kpis, queue, kitchen, staff, inventory, money, stores, setup, support,
  };
  const anyExceptionDomain = [
    SECTION_GATES.queue, SECTION_GATES.truth, SECTION_GATES.inventory,
    SECTION_GATES.kitchen, SECTION_GATES.support, SECTION_GATES.money, SECTION_GATES.setup,
  ].some((codes) => can(codes));
  sections.exceptions = await runSection('exceptions', anyExceptionDomain, asOf,
    () => exceptionsSection(db, { restaurant, scope, permissions, sections }));

  return {
    restaurantId: Number(restaurant.id),
    generatedAt: asOf,
    scope: {
      mode: scope.mode,
      assigned: scope.assigned,
      selectedLocationId: scope.selectedLocationId,
      locationIds: scope.locationIds,
      // Store picker: identity only, already assignment-filtered.
      stores: scope.locations.map((location) => ({
        locationId: location.id,
        name: location.name,
        status: location.status,
        isPrimary: location.is_primary === true,
        timezone: safeTimezone(location.timezone || restaurant.timezone),
        currencyCode: String(location.currency_code || restaurant.currency_code || 'USD').toUpperCase(),
      })),
    },
    sections,
  };
}

module.exports = {
  CHANNELS,
  SECTION_GATES,
  PAUSE_PERMISSION_CODES,
  SNOOZE_PERMISSION_CODES,
  PAUSE_MAX_MINUTES,
  SNOOZE_MAX_MINUTES,
  QUEUE_LANE_CAP,
  EXCEPTION_CAP,
  channelForOrderSource,
  legalActionsForOrder,
  pctOrNull,
  intersectPermissionSets,
  businessDateFor,
  parseExceptionKey,
  rankExceptions,
  resolveExpiry,
  validateChannel,
  legacyChannelState,
  resolveMerchantHomeScope,
  resolveMutationTarget,
  resolvePermissions,
  assertMutationPermission,
  assertSnoozeScope,
  assertChannelAccepting,
  listActivePauses,
  setChannelPause,
  clearChannelPause,
  snoozeException,
  clearExceptionSnooze,
  getMerchantHome,
};
