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
const { awaitingRunnerSql, lateOrderSql } = require('./restaurantDeliveryReadiness');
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

// Snooze authorization is per exception domain, never one generic
// manage code: an orders manager must not snooze a failed payout, and
// only whitelisted kinds with the segment/channel shape the generator
// actually emits are snoozable at all.
const EXCEPTION_KINDS = {
  late_orders: { permissions: ['orders.manage'], segments: ['store', 'unassigned'] },
  ready_orders_waiting: { permissions: ['orders.manage'], segments: ['store', 'unassigned'] },
  channel_paused: { permissions: PAUSE_PERMISSION_CODES, segments: ['store', 'all'], channel: true },
  store_not_active: { permissions: ['settings.manage', 'restaurant.manage'], segments: ['store'] },
  low_stock: { permissions: ['inventory.manage', 'inventory.update'], segments: ['store', 'unassigned'] },
  out_of_stock: { permissions: ['inventory.manage', 'inventory.update'], segments: ['store', 'unassigned'] },
  kitchen_problem_items: {
    permissions: ['kitchen.update', 'kitchen.manage', 'orders.manage'],
    segments: ['store', 'unassigned'],
  },
  devices_offline: {
    permissions: ['display.manage', 'settings.manage', 'restaurant.manage'],
    segments: ['store', 'unassigned'],
  },
  support_escalated: { permissions: ['support.manage', 'restaurant.manage'], segments: ['store', 'unassigned'] },
  support_overdue: { permissions: ['support.manage', 'restaurant.manage'], segments: ['store', 'unassigned'] },
  payout_failed: { permissions: ['payouts.manage', 'payouts.view'], segments: ['all'] },
  payments_not_connected: {
    permissions: ['settings.manage', 'restaurant.manage', 'payouts.view'],
    segments: ['all'],
  },
  marketplace_integration_error: {
    permissions: ['settings.manage', 'settings.integrations', 'restaurant.manage'],
    segments: ['store', 'unassigned'],
  },
  setup_incomplete: { permissions: ['settings.manage', 'restaurant.manage'], segments: ['store', 'all'] },
};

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

/**
 * Whitelist-check a parsed exception key against the kinds, segments,
 * and channels the exception generator can emit. Returns the parsed
 * key or throws validation_failed.
 */
function validateExceptionKey(parsed) {
  const spec = parsed ? EXCEPTION_KINDS[parsed.kind] : null;
  const segment = !parsed ? null
    : parsed.locationSegment === 'all' ? 'all'
      : parsed.locationSegment === 'unassigned' ? 'unassigned' : 'store';
  const channelOk = spec && (spec.channel
    ? CHANNELS.includes(parsed.channel)
    : parsed.channel === null);
  if (!spec || !spec.segments.includes(segment) || !channelOk) {
    throw new AppError('Validation failed', 400, 'validation_failed', {
      exceptionKey: 'Must be a merchant-home exception key',
    });
  }
  return parsed;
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
  // Archived stores stay listed (marked by status) so an assigned
  // member whose store was archived sees an honest unavailable store
  // instead of an empty picker over data scoped to a vanished store.
  // All-store aggregate scope filters them out of its scoped set.
  const { rows } = await db.query(
    `SELECT id, name, status, is_primary, timezone, operating_hours,
            day_start_hour, currency_code, address_city, address_state
       FROM restaurant_locations
      WHERE restaurant_id = $1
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
  const activeLocations = locations.filter((loc) => loc.status !== 'archived');
  const visibleLocations = assigned
    ? locations.filter((loc) => assignedIds.includes(loc.id))
    : activeLocations;
  // Archived stores whose rows still fold into an aggregate payload
  // (all-store queries carry no location filter; an assigned aggregate
  // includes its archived assignments). Labeled in the payload so the
  // totals never silently include a store with no card.
  const archivedLocations = locations.filter((loc) => loc.status === 'archived'
    && (!assigned || assignedIds.includes(loc.id)));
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
      archivedStoreIds: archivedLocations.map((loc) => loc.id),
      aggregateIncludesArchived: false,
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
      archivedStoreIds: archivedLocations.map((loc) => loc.id),
      aggregateIncludesArchived: archivedLocations.length > 0,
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
    archivedStoreIds: archivedLocations.map((loc) => loc.id),
    aggregateIncludesArchived: archivedLocations.length > 0,
    locationIds: null,
    selectedLocationId: null,
    locations: visibleLocations,
    scopedLocations: activeLocations,
    roles: [restaurant.effective_role],
    roleFor,
  };
}

/**
 * Resolve the target store for a mutation (pause/snooze). An explicit
 * store is validated; an assigned member with one store defaults to it,
 * with several must choose. An all-store member must choose too: one
 * store, or the explicit restaurantWide marker. An omitted store never
 * silently targets the restaurant as a whole.
 */
async function resolveMutationTarget(db, {
  restaurant, userId, locationId = null, restaurantWide = false,
}) {
  const scope = await resolveMerchantHomeScope(db, { restaurant, userId, locationId });
  if (restaurantWide === true) {
    // A restaurant-wide pause is an explicit target, never the silent
    // default of an omitted store: an assigned member cannot create or
    // clear one, and a store selection contradicts the marker.
    if (scope.assigned) {
      throw new AppError('You do not have access to this store', 403, 'location_scope_forbidden');
    }
    if (scope.mode === 'store') {
      throw new AppError('Validation failed', 400, 'validation_failed', {
        locationId: 'Choose either one store or all stores, not both',
      });
    }
    return { locationId: null, roles: scope.roles, assigned: false, restaurantWide: true };
  }
  if (scope.mode === 'store') {
    if (scope.scopedLocations[0]?.status === 'archived') {
      throw new AppError('This store is archived', 409, 'location_archived');
    }
    return { locationId: scope.selectedLocationId, roles: scope.roles, assigned: scope.assigned };
  }
  if (scope.mode === 'assigned') {
    if (scope.locationIds.length !== 1) {
      throw new AppError('Choose a store', 400, 'location_required');
    }
    if (scope.scopedLocations[0]?.status === 'archived') {
      throw new AppError('This store is archived', 409, 'location_archived');
    }
    return { locationId: scope.locationIds[0], roles: scope.roles, assigned: true };
  }
  throw new AppError('Choose a store or all stores', 400, 'location_required');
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

function hoursForStore(restaurant, location) {
  const operatingHours = location && location.operating_hours
    && Object.keys(location.operating_hours).length
    ? location.operating_hours
    : restaurant.operating_hours;
  const timezone = safeTimezone(location?.timezone || restaurant.timezone);
  return { operatingHours, timezone };
}

/**
 * Legacy restaurant-level channel state. Restaurant status gates every
 * channel; the manual pause and temporary closure gate online and
 * marketplace only (the legacy pause never blocked in-store selling);
 * operating hours gate online and marketplace, evaluated at
 * `evaluateAt` (the scheduled fulfillment instant when one is given,
 * else now). In-store ordering is not hours-gated by the POS/kiosk
 * paths, so its state carries hoursOpen for honest display instead of
 * pretending closed hours block the counter.
 */
function legacyChannelState(restaurant, channel, now = new Date(), location = null) {
  const { operatingHours, timezone } = hoursForStore(restaurant, location);
  const evaluated = evaluateOperatingHours(operatingHours, timezone, now);
  const hours = {
    hoursOpen: evaluated.isOpen,
    hoursOpensAt: evaluated.opensAt,
    hoursClosesAt: evaluated.closesAt,
    hoursMessageCode: evaluated.messageCode,
    hoursMessageParams: evaluated.messageParams,
  };
  if (restaurant.status && restaurant.status !== 'active') {
    return {
      accepting: false, source: 'restaurant_not_active', reason: null,
      pausedUntil: null, restaurantStatus: restaurant.status, ...hours,
    };
  }
  const closureUntil = restaurant.temporarily_closed_until
    ? new Date(restaurant.temporarily_closed_until)
    : null;
  const temporarilyClosed = closureUntil
    && !Number.isNaN(closureUntil.getTime()) && closureUntil > now;
  if (channel === 'in_store') {
    return restaurant.accepts_in_store_orders === false
      ? { accepting: false, source: 'channel_disabled', reason: null, pausedUntil: null, ...hours }
      : { accepting: true, source: null, reason: null, pausedUntil: null, ...hours };
  }
  if (channel === 'online' && restaurant.accepts_online_orders === false) {
    return { accepting: false, source: 'channel_disabled', reason: null, pausedUntil: null, ...hours };
  }
  if (restaurant.is_accepting_orders_now === false) {
    return {
      accepting: false,
      source: 'legacy_pause',
      reason: restaurant.online_order_pause_reason || null,
      pausedUntil: null,
      ...hours,
    };
  }
  if (temporarilyClosed) {
    return {
      accepting: false,
      source: 'temporarily_closed',
      reason: restaurant.online_order_pause_reason || null,
      pausedUntil: closureUntil.toISOString(),
      ...hours,
    };
  }
  if (!evaluated.isOpen) {
    return {
      accepting: false, source: 'hours_closed', reason: null, pausedUntil: null, ...hours,
    };
  }
  return { accepting: true, source: null, reason: null, pausedUntil: null, ...hours };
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

function channelStateAtStore(restaurant, pauses, channel, location, now = new Date(), readiness = null) {
  const legacy = legacyChannelState(restaurant, channel, now, location);
  const pause = pauseFor(pauses, channel, location ? location.id : null);
  // Server truth, not switch truth: a channel only reads accepting
  // when an order can actually complete on it. Marketplace with no
  // enabled integration at this store can never ingest, and online /
  // marketplace with no published menu item can never quote. Card
  // payments missing does not block pay-at-restaurant online orders,
  // so it rides as a named blocker (fullyReady false) instead of
  // silently presenting a clean accepting state. The enforcement
  // gate calls this without readiness: ingest already requires an
  // enabled integration, and quote/create re-price the real cart.
  const blockers = [];
  if (readiness) {
    if (!(Number(readiness.publishedMenuItems) > 0)) blockers.push('menu_not_published');
    if (channel === 'online' && !readiness.paymentsConnected) blockers.push('payments_not_connected');
    if (channel === 'marketplace' && !readiness.marketplaceEnabled) blockers.push('marketplace_not_connected');
  }
  const hardBlocker = blockers.includes('marketplace_not_connected')
    ? 'marketplace_not_connected'
    : (channel !== 'in_store' && blockers.includes('menu_not_published')
      ? 'menu_not_published' : null);
  const base = {
    locationId: location ? location.id : null,
    hoursOpen: legacy.hoursOpen,
    hoursOpensAt: legacy.hoursOpensAt,
    hoursClosesAt: legacy.hoursClosesAt,
    blockers,
  };
  const storeInactive = location && location.status !== 'active';
  if (storeInactive) {
    return {
      ...base, accepting: false, fullyReady: false, paused: false,
      source: 'store_inactive', reason: null, pausedUntil: null, pause,
      storeStatus: location.status,
    };
  }
  if (pause) {
    return {
      ...base, accepting: false, fullyReady: false, paused: true,
      source: 'channel_pause', reason: pause.reason, pausedUntil: pause.pausedUntil, pause,
    };
  }
  if (legacy.accepting && hardBlocker) {
    return {
      ...base, accepting: false, fullyReady: false, paused: false,
      source: hardBlocker, reason: null, pausedUntil: null, pause: null,
    };
  }
  return {
    ...base,
    accepting: legacy.accepting,
    fullyReady: readiness ? legacy.accepting && blockers.length === 0 : null,
    paused: !legacy.accepting
      && !['channel_disabled', 'hours_closed', 'restaurant_not_active', 'menu_not_published', 'marketplace_not_connected'].includes(legacy.source),
    source: legacy.source,
    reason: legacy.reason,
    pausedUntil: legacy.pausedUntil,
    pause: null,
  };
}

/**
 * D-3030: consumer-facing channel truth. Discovery, profile, directory,
 * and home-shelf reads must derive "accepting now" from the same state
 * machine assertChannelAccepting enforces at quote/create, never from
 * the raw legacy flags alone: a per-channel pause, a disabled online
 * channel, a paused restaurant/store, a temporary closure, or closed
 * hours each make an immediate online order impossible, so none of
 * them may render as open. Pause rows may arrive shaped (listActivePauses)
 * or as raw lateral-JSON rows ({ channel, location_id, paused_until })
 * from consumer list queries; both normalize here. The merchant's
 * free-text pause reason and the pausing staff id never leave through
 * this shape.
 */
function normalizePublicPauses(pauses, now = new Date()) {
  return (Array.isArray(pauses) ? pauses : [])
    .map((pause) => {
      const pausedUntil = pause?.pausedUntil ?? pause?.paused_until;
      const until = pausedUntil ? new Date(pausedUntil) : null;
      return {
        channel: pause?.channel,
        locationId: pause?.locationId ?? pause?.location_id ?? null,
        pausedUntil: until && !Number.isNaN(until.getTime()) ? until.toISOString() : null,
        reason: null,
      };
    })
    .filter((pause) => CHANNELS.includes(pause.channel)
      && pause.pausedUntil
      && new Date(pause.pausedUntil) > now)
    .map((pause) => ({
      ...pause,
      locationId: pause.locationId == null ? null : Number(pause.locationId),
    }));
}

function publicChannelState(restaurant, pauses = [], {
  channel = 'online', location = null, now = new Date(),
} = {}) {
  const state = channelStateAtStore(
    restaurant, normalizePublicPauses(pauses, now), channel, location, now
  );
  return {
    accepting: state.accepting,
    source: state.source,
    paused: state.paused,
    pausedUntil: state.pausedUntil,
    hoursOpen: state.hoursOpen,
    hoursOpensAt: state.hoursOpensAt,
    hoursClosesAt: state.hoursClosesAt,
    locationId: state.locationId,
  };
}

/**
 * Lateral-JSON fragment consumer queries embed so the pause rows ride
 * the restaurant row in one query (no per-card query, no extra round
 * trip that mock-sequenced callers must absorb). Alias is code-owned.
 */
function onlineChannelPausesSql(alias = 'fr') {
  if (!/^[a-z_][a-z0-9_]*$/i.test(alias)) throw new Error('invalid_restaurant_alias');
  return `COALESCE((SELECT jsonb_agg(jsonb_build_object(
              'channel', p.channel, 'location_id', p.location_id,
              'paused_until', p.paused_until) ORDER BY p.paused_until)
            FROM restaurant_channel_pauses p
           WHERE p.restaurant_id = ${alias}.id AND p.channel = 'online'
             AND p.cleared_at IS NULL AND p.paused_until > NOW()),
          '[]'::jsonb) AS online_channel_pauses`;
}

async function loadChannelReadiness(db, restaurantId) {
  const [{ rows: [menu] }, { rows: [connect] }, { rows: integrations }] = await Promise.all([
    db.query(
      `SELECT COUNT(*) FILTER (
                WHERE publication_status = 'published' AND archived_at IS NULL
              )::int AS published_items
         FROM food_menu_items WHERE restaurant_id = $1`,
      [restaurantId]
    ),
    db.query(
      `SELECT charges_enabled FROM restaurant_connect_accounts WHERE restaurant_id = $1`,
      [restaurantId]
    ),
    db.query(
      `SELECT location_id FROM restaurant_delivery_marketplace_integrations
        WHERE restaurant_id = $1 AND status = 'enabled'`,
      [restaurantId]
    ),
  ]);
  return {
    publishedMenuItems: Number(menu?.published_items) || 0,
    paymentsConnected: Boolean(connect && connect.charges_enabled),
    marketplaceLocationIds: new Set(
      integrations.map((row) => (row.location_id == null ? null : Number(row.location_id)))
    ),
  };
}

function readinessForStore(readiness, location) {
  if (!readiness) return null;
  return {
    publishedMenuItems: readiness.publishedMenuItems,
    paymentsConnected: readiness.paymentsConnected,
    // A null-location integration is the legacy restaurant-wide row;
    // a store-scoped row enables only its store. With no store row
    // at all (single unlocated restaurant) any enabled row counts.
    marketplaceEnabled: location
      ? readiness.marketplaceLocationIds.has(Number(location.id))
        || readiness.marketplaceLocationIds.has(null)
      : readiness.marketplaceLocationIds.size > 0,
  };
}

/**
 * Advisory-lock keys shared by order creation (the gate) and pause
 * writes, so a pause and an order for the same restaurant+channel+
 * store serialize instead of both passing their checks. An order at a
 * store takes the restaurant-wide key and its store key (in that
 * order); a pause write takes exactly its target key. Transaction-
 * scoped: callers inside a transaction hold the lock until commit,
 * which is what makes the pause acknowledgement count and the order
 * insert mutually truthful.
 */
function channelLockKeys(restaurantId, channel, locationId) {
  const wide = `merchant-home:pause:${restaurantId}:${channel}:all`;
  if (locationId == null) return [wide];
  return [wide, `merchant-home:pause:${restaurantId}:${channel}:${Number(locationId)}`];
}

async function lockChannelKeys(db, keys) {
  for (const key of keys) {
    // eslint-disable-next-line no-await-in-loop
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key]);
  }
}

/**
 * The single channel-acceptance gate for order creation paths.
 * `restaurant` is the food_restaurants row when the caller already has
 * it; otherwise it is loaded. Throws 409 restaurant_not_accepting_orders
 * with the channel, source, reason, and resume time in the details.
 * `inTransaction` callers get a savepoint around the pause read so a
 * missing pause table (pre-migration deploy) cannot poison their
 * transaction, plus the advisory lock held to commit. `evaluateAt`
 * is the scheduled fulfillment instant: hours, timed pauses, and the
 * temporary closure evaluate at that instant (a pause or closure that
 * ends before fulfillment does not block a scheduled order), while
 * indefinite blocks (legacy pause flag, disabled channel, inactive
 * restaurant/store) block at any instant. A past `evaluateAt` is not
 * a scheduled instant and evaluates as now, matching createOrder.
 * `location` is the caller-resolved store row (quote/create/POS
 * already resolved it against this restaurant); when supplied and it
 * matches `locationId`, it is trusted instead of re-queried. Callers
 * without a resolved row (marketplace ingest) get the lookup and its
 * location_not_found contract.
 */
async function assertChannelAccepting(db, {
  restaurant = null, restaurantId, locationId = null, location: resolvedLocation = null,
  channel, inTransaction = false, evaluateAt = null, now = new Date(),
}) {
  const validChannel = validateChannel(channel);
  let row = restaurant;
  if (!row) {
    const { rows } = await db.query(
      `SELECT id, status, accepts_online_orders, accepts_in_store_orders,
              is_accepting_orders_now, online_order_pause_reason,
              temporarily_closed_until, operating_hours, timezone
         FROM food_restaurants WHERE id = $1`,
      [restaurantId]
    );
    row = rows[0];
    if (!row) throw new AppError('Restaurant not found', 404, 'restaurant_not_found');
  }
  if (inTransaction) {
    await lockChannelKeys(db, channelLockKeys(row.id, validChannel, locationId));
  }
  let pauses = [];
  // The savepoint doubles as the transaction probe: some callers hand
  // the gate a pool (marketplace ingest called directly) or a client
  // whose wrapper never issued BEGIN, and SAVEPOINT outside a
  // transaction block fails with 25P01. That caller gets the plain
  // pause read instead of a 500; the advisory lock above was
  // statement-scoped there, so nothing is held either way. A caller
  // really inside a transaction keeps the savepoint, the lock held to
  // commit, and the 42P01 rollback below.
  let savepoint = false;
  if (inTransaction) {
    try {
      await db.query('SAVEPOINT merchant_home_pause_read', []);
      savepoint = true;
    } catch (err) {
      if (!err || err.code !== '25P01') throw err;
    }
  }
  try {
    pauses = await listActivePauses(db, row.id);
    if (savepoint) await db.query('RELEASE SAVEPOINT merchant_home_pause_read', []);
  } catch (err) {
    // Deploy sequencing: before the merchant-home migration lands there
    // are no pause rows to enforce; legacy flags below still gate. In a
    // transaction the failed read must roll back to the savepoint or
    // every later statement fails with 25P02.
    if (err && err.code === '42P01') {
      if (savepoint) {
        await db.query('ROLLBACK TO SAVEPOINT merchant_home_pause_read', []);
        await db.query('RELEASE SAVEPOINT merchant_home_pause_read', []);
      }
      logger.warn('merchant home: channel pause table missing, legacy flags only');
    } else {
      throw err;
    }
  }
  let location = null;
  if (locationId != null) {
    if (resolvedLocation && Number(resolvedLocation.id) === Number(locationId)
      && (resolvedLocation.restaurant_id == null
        || Number(resolvedLocation.restaurant_id) === Number(row.id))) {
      location = {
        id: Number(resolvedLocation.id),
        status: resolvedLocation.status,
        operating_hours: resolvedLocation.operating_hours,
        timezone: resolvedLocation.timezone,
      };
    } else if (resolvedLocation) {
      throw new AppError('Store not found', 404, 'location_not_found');
    } else {
      const { rows } = await db.query(
        `SELECT id, status, operating_hours, timezone
           FROM restaurant_locations WHERE id = $1 AND restaurant_id = $2`,
        [locationId, row.id]
      );
      location = rows[0]
        ? {
          id: Number(rows[0].id), status: rows[0].status,
          operating_hours: rows[0].operating_hours, timezone: rows[0].timezone,
        }
        : null;
      if (!location) {
        throw new AppError('Store not found', 404, 'location_not_found');
      }
    }
  }
  const scheduledInstant = evaluateAt
    && !Number.isNaN(new Date(evaluateAt).getTime())
    && new Date(evaluateAt).getTime() > now.getTime()
    ? new Date(evaluateAt)
    : null;
  // Scheduled fulfillment evaluates the whole timed state at that
  // instant: only pauses still running then block, and the temporary
  // closure/hours checks read the same instant. Indefinite legacy and
  // status blocks are instant-independent in legacyChannelState.
  const state = scheduledInstant
    ? channelStateAtStore(
      row,
      pauses.filter((pause) => new Date(pause.pausedUntil) > scheduledInstant),
      validChannel, location, scheduledInstant
    )
    : channelStateAtStore(row, pauses, validChannel, location, now);
  if (scheduledInstant && !state.accepting && state.source === 'hours_closed') {
    // Scheduled-hours rejection keeps the established F-11 contract
    // (400 validation_failed on scheduledFor) in both quote and
    // create, instead of the gate's 409 channel contract.
    throw new AppError('Validation failed', 400, 'validation_failed', {
      scheduledFor: 'The restaurant is closed at the scheduled time',
    });
  }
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
          AND status IN ('received', 'accepted', 'preparing', 'ready')${locationFilter}`,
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

function shapePauseRow(row) {
  if (!row) return null;
  return {
    id: Number(row.id),
    locationId: row.location_id == null ? null : Number(row.location_id),
    channel: row.channel,
    reason: row.reason,
    pausedUntil: new Date(row.paused_until).toISOString(),
    openOrderCount: Number(row.open_order_count || 0),
    createdBy: row.created_by || null,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : null,
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
  };
}

/**
 * Create the active pause for one channel at one store (or
 * restaurant-wide when locationId is null), preserving any prior
 * active row as cleared history instead of overwriting it. The
 * advisory lock (shared with the order gate) is taken before the
 * open-order count so the acknowledged count cannot miss an order
 * being created concurrently; callers run this in a transaction.
 * Open orders on the channel must be explicitly acknowledged; the
 * count at pause time is recorded. Returns the new pause plus
 * `previous` (the superseded row, for audit before_state).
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
  await lockChannelKeys(db, channelLockKeys(restaurant.id, validChannel, locationId).slice(-1));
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
  const { rows: priorRows } = await db.query(
    `SELECT id, location_id, channel, reason, paused_until,
            open_order_count, created_by, created_at, updated_at
       FROM restaurant_channel_pauses
      WHERE restaurant_id = $1 AND channel = $2
        AND COALESCE(location_id, 0) = COALESCE($3::bigint, 0)
        AND cleared_at IS NULL
      FOR UPDATE`,
    [restaurant.id, validChannel, locationId]
  );
  const previous = shapePauseRow(priorRows[0]);
  // Supersede, never overwrite: expired rows clear at their expiry,
  // a live prior row clears now with this actor recorded.
  await db.query(
    `UPDATE restaurant_channel_pauses
        SET cleared_at = LEAST(paused_until, NOW()),
            cleared_by = CASE WHEN paused_until > NOW() THEN $4::uuid ELSE cleared_by END,
            updated_at = NOW()
      WHERE restaurant_id = $1 AND channel = $2
        AND COALESCE(location_id, 0) = COALESCE($3::bigint, 0)
        AND cleared_at IS NULL`,
    [restaurant.id, validChannel, locationId, userId]
  );
  const { rows } = await db.query(
    `INSERT INTO restaurant_channel_pauses
       (restaurant_id, location_id, channel, reason, paused_until,
        open_order_count, open_orders_acknowledged, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id, location_id, channel, reason, paused_until,
               open_order_count, created_by, created_at, updated_at`,
    [restaurant.id, locationId, validChannel, cleanReason, expiry.toISOString(),
      openOrderCount, acknowledgeOpenOrders === true, userId]
  );
  return { ...shapePauseRow(rows[0]), previous };
}

async function clearChannelPause(db, { restaurant, userId, channel, locationId = null }) {
  const validChannel = validateChannel(channel);
  await lockChannelKeys(db, channelLockKeys(restaurant.id, validChannel, locationId).slice(-1));
  const { rows } = await db.query(
    `UPDATE restaurant_channel_pauses
        SET cleared_at = NOW(), cleared_by = $4, updated_at = NOW()
      WHERE restaurant_id = $1 AND channel = $2
        AND COALESCE(location_id, 0) = COALESCE($3::bigint, 0)
        AND cleared_at IS NULL
      RETURNING id, location_id, channel, reason, paused_until,
                open_order_count, created_by, created_at, updated_at`,
    [restaurant.id, validChannel, locationId, userId]
  );
  return {
    channel: validChannel,
    locationId,
    cleared: rows.length,
    previous: shapePauseRow(rows[0]),
  };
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
  validateExceptionKey(parsed);
  if (scope.assigned) {
    if (parsed.locationId == null || !scope.locationIds.includes(parsed.locationId)) {
      throw new AppError('You do not have access to this store', 403, 'location_scope_forbidden');
    }
  }
  return parsed;
}

/**
 * Full snooze authorization: whitelisted kind/segment/channel, caller
 * scope, the store belongs to this restaurant, the caller holds the
 * exception domain's permission (at that store's effective role), and
 * the key matches an exception currently generated in a scope the
 * caller can see (their default scope, or that store's scope).
 * Clearing uses the same checks but also accepts an existing active
 * snooze whose exception has since resolved, so it can always be
 * unsnoozed by a domain-authorized caller.
 */
async function authorizeExceptionSnooze(db, {
  restaurant, userId, exceptionKey, deps = {}, requireCurrent = true,
}) {
  const parsed = validateExceptionKey(parseExceptionKey(exceptionKey));
  const scope = await resolveMerchantHomeScope(db, { restaurant, userId, locationId: null });
  assertSnoozeScope(parsed, scope);
  if (parsed.locationId != null) {
    const locations = await listLocations(db, restaurant.id);
    if (!locations.some((loc) => loc.id === parsed.locationId)) {
      throw new AppError('Store not found', 404, 'location_not_found');
    }
  }
  const roles = parsed.locationId != null ? [scope.roleFor(parsed.locationId)] : scope.roles;
  const permissions = await resolvePermissions(restaurant, userId, roles, deps);
  if (!hasAnyPermission(permissions, EXCEPTION_KINDS[parsed.kind].permissions)) {
    throw new AppError('Permission denied', 403, 'forbidden');
  }
  const generatedKeys = new Set();
  const collect = (payload) => {
    const data = payload?.sections?.exceptions?.data;
    // generatedKeys is the uncapped auth collection; active/snoozed
    // stay as a fallback shape.
    for (const key of data?.generatedKeys || []) generatedKeys.add(key);
    for (const entry of [...(data?.active || []), ...(data?.snoozed || [])]) {
      generatedKeys.add(entry.key);
    }
  };
  collect(await getMerchantHome(db, {
    restaurant, userId, locationId: null, deps, forExceptionAuth: true,
  }));
  if (!generatedKeys.has(parsed.key) && parsed.locationId != null) {
    collect(await getMerchantHome(db, {
      restaurant, userId, locationId: parsed.locationId, deps, forExceptionAuth: true,
    }));
  }
  if (!generatedKeys.has(parsed.key)) {
    if (!requireCurrent) {
      const snoozes = await listActiveSnoozes(db, restaurant.id);
      if (snoozes.has(parsed.key)) return { parsed, scope, permissions };
    }
    throw new AppError('Exception not found', 404, 'exception_not_found');
  }
  return { parsed, scope, permissions };
}

function shapeSnoozeRow(row) {
  if (!row) return null;
  return {
    id: row.id == null ? null : Number(row.id),
    exceptionKey: row.exception_key,
    locationId: row.location_id == null ? null : Number(row.location_id),
    reason: row.reason,
    snoozedUntil: new Date(row.snoozed_until).toISOString(),
    createdBy: row.created_by || null,
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : null,
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : null,
  };
}

async function snoozeException(db, {
  restaurant, userId, exceptionKey, durationMinutes, snoozedUntil, reason, now = new Date(),
}) {
  const parsed = validateExceptionKey(parseExceptionKey(exceptionKey));
  const cleanReason = normalizeReason(reason);
  const expiry = resolveExpiry({
    durationMinutes, until: snoozedUntil,
    maxMinutes: SNOOZE_MAX_MINUTES, minMinutes: 5, now,
  });
  // Serialize concurrent first snoozes for this key: the FOR UPDATE
  // below locks nothing when no active row exists yet, so two writers
  // would race the partial unique index and one would 500.
  await lockChannelKeys(db, [`merchant-home:snooze:${restaurant.id}:${parsed.key}`]);
  const { rows: priorRows } = await db.query(
    `SELECT id, exception_key, location_id, reason, snoozed_until,
            created_by, created_at, updated_at
       FROM restaurant_exception_snoozes
      WHERE restaurant_id = $1 AND exception_key = $2 AND cleared_at IS NULL
      FOR UPDATE`,
    [restaurant.id, parsed.key]
  );
  const previous = shapeSnoozeRow(priorRows[0]);
  // Supersede, never overwrite: the prior snooze stays as history.
  await db.query(
    `UPDATE restaurant_exception_snoozes
        SET cleared_at = LEAST(snoozed_until, NOW()),
            cleared_by = CASE WHEN snoozed_until > NOW() THEN $3::uuid ELSE cleared_by END,
            updated_at = NOW()
      WHERE restaurant_id = $1 AND exception_key = $2 AND cleared_at IS NULL`,
    [restaurant.id, parsed.key, userId]
  );
  const { rows } = await db.query(
    `INSERT INTO restaurant_exception_snoozes
       (restaurant_id, location_id, exception_key, reason, snoozed_until, created_by)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING id, exception_key, location_id, reason, snoozed_until,
               created_by, created_at, updated_at`,
    [restaurant.id, parsed.locationId, parsed.key, cleanReason, expiry.toISOString(), userId]
  );
  return { ...shapeSnoozeRow(rows[0]), previous };
}

async function clearExceptionSnooze(db, { restaurant, userId, exceptionKey }) {
  const parsed = validateExceptionKey(parseExceptionKey(exceptionKey));
  await lockChannelKeys(db, [`merchant-home:snooze:${restaurant.id}:${parsed.key}`]);
  const { rows } = await db.query(
    `UPDATE restaurant_exception_snoozes
        SET cleared_at = NOW(), cleared_by = $3, updated_at = NOW()
      WHERE restaurant_id = $1 AND exception_key = $2 AND cleared_at IS NULL
      RETURNING id, exception_key, location_id, reason, snoozed_until,
                created_by, created_at, updated_at`,
    [restaurant.id, parsed.key, userId]
  );
  return {
    exceptionKey: parsed.key,
    cleared: rows.length,
    previous: shapeSnoozeRow(rows[0]),
  };
}

// ── Read sections ───────────────────────────────────────────────────────────

function effectiveCurrency(restaurant, scope) {
  // A single scoped store (explicit store view or an assigned member
  // with one store) prices in that store's currency; an aggregate
  // whose stores all share one currency uses it too. Only a genuinely
  // mixed aggregate falls back to the restaurant currency, with the
  // other currencies reported as excluded, never summed in.
  const scoped = scope.scopedLocations || [];
  if (scoped.length === 1 && scoped[0].currency_code) {
    return String(scoped[0].currency_code).toUpperCase();
  }
  const currencies = new Set(scoped
    .map((loc) => String(loc.currency_code || restaurant.currency_code || 'USD').toUpperCase()));
  if (currencies.size === 1) return [...currencies][0];
  return String(restaurant.currency_code || 'USD').toUpperCase();
}

async function truthSection(db, { restaurant, scope, now }) {
  const [pauses, readiness] = await Promise.all([
    listActivePauses(db, restaurant.id),
    loadChannelReadiness(db, restaurant.id),
  ]);
  const stores = scope.scopedLocations.length
    ? scope.scopedLocations
    : [null];
  const channels = {};
  for (const channel of CHANNELS) {
    const perStore = stores.map((location) => channelStateAtStore(
      restaurant, pauses, channel, location, now, readinessForStore(readiness, location)
    ));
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
      blockedStoreCount: perStore.length - acceptingStores,
      // Partial truth stays visible: some stores blocked (paused,
      // closed, inactive) while others accept.
      partialSource: acceptingStores > 0 && blocking ? blocking.source : null,
      hoursOpenStoreCount: perStore.filter((state) => state.hoursOpen).length,
      anyHoursOpen: perStore.some((state) => state.hoursOpen),
      // Setup blockers union across scoped stores; fullyReady only
      // when an accepting store has no blocker at all. The hero must
      // not read a clean accepting while payments/menu/marketplace
      // setup is missing.
      blockers: [...new Set(perStore.flatMap((state) => state.blockers || []))],
      fullyReady: perStore.some((state) => state.fullyReady === true),
      stores: perStore.map((state) => ({
        locationId: state.locationId,
        accepting: state.accepting,
        fullyReady: state.fullyReady,
        blockers: state.blockers || [],
        paused: state.paused,
        source: state.source,
        reason: state.reason,
        pausedUntil: state.pausedUntil,
        pauseId: state.pause ? state.pause.id : null,
        hoursOpen: state.hoursOpen,
        hoursOpensAt: state.hoursOpensAt,
        hoursClosesAt: state.hoursClosesAt,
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
      // A stored UTC is a real timezone for some restaurants, but the
      // schema default is also UTC: name it in the UI instead of
      // silently computing the business day on it.
      timezoneIsUtcDefault: timezone === 'UTC',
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
  const primaryStore = scope.scopedLocations.length === 1
    ? scope.scopedLocations[0]
    : scope.scopedLocations.find((loc) => loc.is_primary)
      || scope.scopedLocations[0] || null;
  const storeTimezone = safeTimezone(primaryStore?.timezone || timezone);
  const businessDate = businessDateFor(
    now, storeTimezone, primaryStore?.day_start_hour || 0
  );
  // Labor takes one calendar-date window in the restaurant timezone
  // (computeLabor entry_date + restaurant-tz buckets); sales take each
  // store's business date (store timezone + day-start shift). The two
  // windows align only when every scoped store shares the restaurant
  // timezone and a zero day-start. Any other shape (store timezone
  // differs from the restaurant's, a day-start shift, stores on
  // different business dates/timezones/day-starts) is labeled partial
  // instead of presenting a clean percentage across mismatched days.
  const scopedBusinessDates = new Set(scope.scopedLocations.map((loc) => businessDateFor(
    now, loc.timezone || timezone, loc.day_start_hour || 0
  )));
  const scopedTimezones = new Set(scope.scopedLocations.map(
    (loc) => safeTimezone(loc.timezone || timezone)
  ));
  const scopedDayStarts = new Set(scope.scopedLocations.map(
    (loc) => Number(loc.day_start_hour) || 0
  ));
  const windowMismatch = scopedBusinessDates.size > 1 || scopedTimezones.size > 1
    || scopedDayStarts.size > 1;
  // Food cost takes the primary store's timezone + day-start, so a
  // single store aligns; labor's restaurant-timezone calendar window
  // does not align with a shifted or differently-zoned store day.
  const laborWindowMismatch = windowMismatch
    || [...scopedDayStarts].some((hour) => hour !== 0)
    || [...scopedTimezones].some((tz) => tz !== timezone);
  // Sales facts with a wide date window; the outer filter pins each row
  // to its own store's business date (timezone + day-start shift).
  const fromDate = new Date(now.getTime() - 2 * 86400000).toISOString().slice(0, 10);
  const toDate = new Date(now.getTime() + 2 * 86400000).toISOString().slice(0, 10);
  const cteScope = Array.isArray(scope.locationIds) ? { mode: 'assigned' } : { mode: 'all' };
  const params = [restaurant.id, fromDate, toDate, timezone];
  if (cteScope.mode === 'assigned') params.push(scope.locationIds);
  params.push(String(restaurant.currency_code || currency).toUpperCase());
  const fallbackCurrencyParam = params.length;
  params.push(now.toISOString());
  const nowParam = params.length;
  const { rows } = await db.query(
    `${orderFinancialsCte(cteScope)}
     SELECT COALESCE(NULLIF(UPPER(currency_code), ''), $${fallbackCurrencyParam}) AS currency_code,
            COUNT(*) FILTER (WHERE status NOT IN ('cancelled', 'refunded'))::int AS order_count,
            COUNT(*) FILTER (WHERE net_collected_cents > 0)::int AS paid_order_count,
            COALESCE(SUM(net_collected_cents), 0)::bigint AS sales_cents,
            COALESCE(SUM(total_cents) FILTER (WHERE status NOT IN ('cancelled', 'refunded')), 0)::bigint AS gross_order_value_cents,
            COALESCE(SUM(refunded_cents), 0)::bigint AS refunded_cents
       FROM order_financials
      WHERE business_date = ((($${nowParam}::timestamptz) AT TIME ZONE store_timezone)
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
    timezone: storeTimezone,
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
    partial: excludedByCurrency.length > 0 || windowMismatch,
    partialReasons: [
      ...(excludedByCurrency.length ? ['excluded_currency'] : []),
      ...(windowMismatch ? ['window_mismatch'] : []),
    ],
    labor: { status: 'forbidden', costCents: null, hours: null, pct: null },
    food: {
      status: 'forbidden', actualCostCents: null, actualPct: null,
      theoreticalCostCents: null, theoreticalPct: null,
    },
  };
  if (effectiveRoleRank < MANAGER_RANK) return data;
  const locationIds = Array.isArray(scope.locationIds)
    ? scope.locationIds
    : (scope.scopedLocations.length === 1 ? [scope.scopedLocations[0].id] : null);
  const computeLabor = deps.computeLabor
    || require('./restaurantPayrollService').computeLabor;
  const computeFoodCostTotals = deps.computeFoodCostTotals
    || require('./restaurantPrimeCostService').computeFoodCostTotals;
  // Labor and food degrade independently: one failing must not blank
  // the other, and neither renders zeros a manager would act on.
  try {
    const labor = await computeLabor({
      restaurant, fromDate: businessDate, toDate: businessDate, locationIds,
    });
    const laborCurrency = String(labor.currency || currency).toUpperCase();
    const currencyMismatch = laborCurrency !== currency;
    const partialReasons = [
      ...((labor.missing_wage_user_ids || []).length ? ['missing_wages'] : []),
      ...(Number(labor.unpriced_premium_hours) > 0 ? ['unpriced_premium_hours'] : []),
      ...(Number(labor.excluded_predictability_premium_cents) !== 0
        ? ['excluded_premiums'] : []),
      ...((labor.tips_by_currency || []).some(
        (bucket) => String(bucket.currency).toUpperCase() !== currency
          && Number(bucket.net_tips_cents) !== 0
      ) ? ['excluded_tips'] : []),
      ...(currencyMismatch ? ['currency_mismatch'] : []),
      ...(laborWindowMismatch ? ['window_mismatch'] : []),
    ];
    data.labor = {
      status: 'ok',
      costCents: Number(labor.labor_cost_cents) || 0,
      hours: Number(labor.total_hours) || 0,
      overtimeHours: Number(labor.overtime_hours) || 0,
      // A percentage across currencies is a fabricated number.
      pct: currencyMismatch ? null : pctOrNull(labor.labor_cost_cents, sales.salesCents),
      currencyCode: laborCurrency,
      missingWageCount: (labor.missing_wage_user_ids || []).length,
      partial: partialReasons.length > 0,
      partialReasons,
    };
  } catch (err) {
    logger.warn('merchant home: labor unavailable', { message: err.message });
    data.labor = { status: 'unavailable', costCents: null, hours: null, pct: null };
  }
  try {
    const food = await computeFoodCostTotals(db, {
      restaurantId: restaurant.id, fromDate: businessDate, toDate: businessDate,
      timezone: storeTimezone, locationIds, currencyCode: currency,
      dayStartHour: primaryStore?.day_start_hour || 0,
    });
    const foodCurrency = String(food.currency_code || currency).toUpperCase();
    const currencyMismatch = foodCurrency !== currency;
    const excludedNetSales = Array.isArray(food.excluded_net_sales)
      ? food.excluded_net_sales : [];
    const partialReasons = [
      ...(excludedNetSales.length ? ['excluded_currency'] : []),
      ...(currencyMismatch ? ['currency_mismatch'] : []),
      ...(windowMismatch ? ['window_mismatch'] : []),
    ];
    data.food = {
      status: 'ok',
      actualCostCents: Number(food.actual_cost_cents) || 0,
      actualPct: currencyMismatch ? null : pctOrNull(food.actual_cost_cents, sales.salesCents),
      theoreticalCostCents: Number(food.theoretical_cost_cents) || 0,
      theoreticalPct: currencyMismatch
        ? null : pctOrNull(food.theoretical_cost_cents, sales.salesCents),
      currencyCode: foodCurrency,
      excludedNetSales: excludedNetSales.map((entry) => ({
        currencyCode: String(entry.currency_code || '').toUpperCase(),
        netSalesCents: Number(entry.net_sales_cents) || 0,
      })),
      partial: partialReasons.length > 0,
      partialReasons,
    };
  } catch (err) {
    logger.warn('merchant home: food cost unavailable', { message: err.message });
    data.food = {
      status: 'unavailable', actualCostCents: null, actualPct: null,
      theoreticalCostCents: null, theoreticalPct: null,
    };
  }
  data.partial = data.partial || data.labor.partial === true || data.food.partial === true
    || data.labor.status === 'unavailable' || data.food.status === 'unavailable';
  void permissions;
  return data;
}

function shapeQueueOrder(row, permissions, now) {
  const promisedAt = row.promised_at ? new Date(row.promised_at) : null;
  const readyAt = row.ready_at ? new Date(row.ready_at) : null;
  const late = Boolean(promisedAt && promisedAt < now
    && (['received', 'accepted', 'preparing'].includes(row.status) || row.awaiting_runner === true));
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
    courierFallbackReview: process.env.DELIVERY_SOURCE_BINDINGS_ENABLED === 'true' && process.env.DELIVERY_RESTAURANT_SOURCE_ENABLED === 'true'
      && row.awaiting_runner === true && row.currency_code === 'USD' && row.payment_status === 'paid',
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
                AND ${lateOrderSql('fo')}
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
  const staleReadyByLocation = new Map();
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
    if (Number(row.stale_ready_count) > 0) {
      const key = row.location_id == null ? 'unassigned' : String(Number(row.location_id));
      staleReadyByLocation.set(
        key, (staleReadyByLocation.get(key) || 0) + Number(row.stale_ready_count)
      );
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
              ${awaitingRunnerSql('fo')} AS awaiting_runner,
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
    staleReadyByLocation: Object.fromEntries(staleReadyByLocation),
    marketplace,
  };
}

async function kitchenSection(db, { restaurant, scope }) {
  const params = [restaurant.id, OPEN_ORDER_STATUSES];
  const location = locationPredicate(scope, 'fo', params);
  const { rows: itemRows } = await db.query(
    `SELECT fo.location_id,
            COUNT(*)::int AS item_count,
            COUNT(*) FILTER (WHERE foi.kitchen_status = 'queued')::int AS queued_items,
            COUNT(*) FILTER (WHERE foi.kitchen_status = 'preparing')::int AS preparing_items,
            COUNT(*) FILTER (WHERE foi.kitchen_status = 'ready')::int AS ready_items,
            COUNT(*) FILTER (WHERE foi.kitchen_status = 'held')::int AS held_items,
            COUNT(*) FILTER (WHERE foi.kitchen_status = 'delayed')::int AS delayed_items,
            COUNT(*) FILTER (WHERE foi.kitchen_status = 'problem')::int AS problem_items
       FROM food_order_items foi
       JOIN food_orders fo ON fo.id = foi.order_id
      WHERE fo.restaurant_id = $1 AND fo.status = ANY($2::text[])${location}
      GROUP BY fo.location_id`,
    params
  );
  const items = itemRows.reduce((acc, row) => {
    for (const key of ['item_count', 'queued_items', 'preparing_items', 'ready_items',
      'held_items', 'delayed_items', 'problem_items']) {
      acc[key] = (acc[key] || 0) + (Number(row[key]) || 0);
    }
    return acc;
  }, {});
  const problemByLocation = Object.fromEntries(itemRows
    .filter((row) => Number(row.problem_items) > 0)
    .map((row) => [
      row.location_id == null ? 'unassigned' : String(Number(row.location_id)),
      Number(row.problem_items),
    ]));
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
      problemByLocation,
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
  if (scope.mode === 'store' && !scope.assigned) {
    // One-store view for an all-store member: members assigned to this
    // store plus all-store members (no assignments) who work everywhere.
    const { rows } = await db.query(
      `SELECT COUNT(*)::int AS active_members
         FROM business_members bm
        WHERE bm.business_id = $1 AND bm.status = 'active'
          AND (
            EXISTS (
              SELECT 1 FROM restaurant_location_memberships lm
               WHERE lm.membership_id = bm.id AND lm.restaurant_id = $2
                 AND lm.status = 'active' AND lm.location_id = $3
            )
            OR NOT EXISTS (
              SELECT 1 FROM restaurant_location_memberships lm
               WHERE lm.membership_id = bm.id AND lm.restaurant_id = $2
                 AND lm.status = 'active'
            )
          )`,
      [restaurant.business_id, restaurant.id, scope.selectedLocationId]
    );
    activeMembers = Number(rows[0]?.active_members) || 0;
  } else if (scope.assigned) {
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
  const outOfStockByLocation = {};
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
    if (Number(row.out_of_stock_items) > 0) {
      const key = row.location_id == null ? 'unassigned' : String(Number(row.location_id));
      outOfStockByLocation[key] = Number(row.out_of_stock_items);
    }
  }
  return { ...totals, lowStockByLocation, outOfStockByLocation };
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
  params.push(now.toISOString());
  const nowParam = params.length;
  const { rows: salesRows } = await db.query(
    `${orderFinancialsCte(cteScope)}
     SELECT location_id,
            COALESCE(NULLIF(UPPER(currency_code), ''), $${currencyParam}) AS currency_code,
            COUNT(*) FILTER (WHERE status NOT IN ('cancelled', 'refunded'))::int AS order_count,
            COALESCE(SUM(net_collected_cents), 0)::bigint AS sales_cents
       FROM order_financials
      WHERE business_date = ((($${nowParam}::timestamptz) AT TIME ZONE store_timezone)
              - (store_day_start_hour * INTERVAL '1 hour'))::date
      GROUP BY location_id, 2`,
    params
  );
  // Each card prices in its own store currency; other-currency sales
  // at that store are listed as excluded, never folded in or hidden
  // behind a zero in the restaurant currency.
  const salesByLocation = new Map();
  for (const row of salesRows) {
    const key = row.location_id == null ? 'unassigned' : Number(row.location_id);
    if (!salesByLocation.has(key)) salesByLocation.set(key, []);
    salesByLocation.get(key).push({
      currencyCode: String(row.currency_code || '').toUpperCase(),
      orderCount: Number(row.order_count) || 0,
      salesCents: Number(row.sales_cents) || 0,
    });
  }
  const pickSales = (key, ownCurrency) => {
    const entries = salesByLocation.get(key) || [];
    const own = entries.find((entry) => entry.currencyCode === ownCurrency)
      || { orderCount: 0, salesCents: 0 };
    return {
      ...own,
      excludedByCurrency: entries.filter(
        (entry) => entry.currencyCode !== ownCurrency
          && (entry.salesCents !== 0 || entry.orderCount !== 0)
      ),
    };
  };
  const openParams = [restaurant.id, OPEN_ORDER_STATUSES];
  const openLocation = locationPredicate(scope, 'fo', openParams);
  const { rows: openRows } = await db.query(
    `SELECT fo.location_id, COUNT(*)::int AS open_orders,
            COUNT(*) FILTER (
              WHERE fo.promised_at IS NOT NULL AND fo.promised_at < NOW()
                AND ${lateOrderSql('fo')}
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
        hoursOpen: state.hoursOpen,
      }];
    }));
    const evaluated = evaluateOperatingHours(
      location.operating_hours && Object.keys(location.operating_hours).length
        ? location.operating_hours
        : restaurant.operating_hours,
      safeTimezone(location.timezone || timezone),
      now
    );
    const ownCurrency = String(location.currency_code || currency).toUpperCase();
    const sales = pickSales(location.id, ownCurrency);
    const open = openByLocation.get(location.id) || { openOrders: 0, lateOrders: 0 };
    return {
      locationId: location.id,
      name: location.name,
      status: location.status,
      isPrimary: location.is_primary === true,
      timezone: safeTimezone(location.timezone || timezone),
      currencyCode: ownCurrency,
      businessDate: businessDateFor(now, location.timezone || timezone, location.day_start_hour || 0),
      isOpen: evaluated.isOpen,
      channels: channelStates,
      salesCents: sales.salesCents,
      orderCount: sales.orderCount,
      excludedByCurrency: sales.excludedByCurrency,
      openOrders: open.openOrders,
      lateOrders: open.lateOrders,
    };
  });
  const unassignedEntries = salesByLocation.get('unassigned') || null;
  const unassignedSales = unassignedEntries ? pickSales('unassigned', currency) : null;
  const unassignedOpen = openByLocation.get('unassigned') || null;
  return {
    currencyCode: currency,
    stores,
    // Null-location activity is only visible with all-store scope and
    // is labeled, never folded into a store card.
    unassigned: scope.mode === 'all' && (unassignedSales || unassignedOpen)
      ? {
        currencyCode: currency,
        salesCents: unassignedSales ? unassignedSales.salesCents : 0,
        orderCount: unassignedSales ? unassignedSales.orderCount : 0,
        excludedByCurrency: unassignedSales ? unassignedSales.excludedByCurrency : [],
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
  const inventoryParams = [restaurant.id];
  const inventoryLocation = locationPredicate(scope, 'i', inventoryParams);
  const [
    { rows: [menu] },
    { rows: [devices] },
    { rows: integrationRows },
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
      `SELECT mi.location_id,
              COUNT(*) FILTER (WHERE mi.status = 'enabled')::int AS enabled_integrations,
              COUNT(*) FILTER (WHERE mi.status = 'error')::int AS error_integrations
         FROM restaurant_delivery_marketplace_integrations mi
        WHERE mi.restaurant_id = $1${integrationLocation}
        GROUP BY mi.location_id`,
      integrationParams
    ),
    db.query(
      `SELECT charges_enabled FROM restaurant_connect_accounts WHERE restaurant_id = $1`,
      [restaurant.id]
    ),
    db.query(
      `SELECT COUNT(*)::int AS total_items
         FROM restaurant_inventory_items i
        WHERE i.restaurant_id = $1 AND i.is_active = TRUE
          AND i.deleted_at IS NULL${inventoryLocation}`,
      inventoryParams
    ),
  ]);
  const enabledIntegrations = integrationRows.reduce(
    (sum, row) => sum + (Number(row.enabled_integrations) || 0), 0
  );
  const marketplaceErrorByLocation = Object.fromEntries(integrationRows
    .filter((row) => Number(row.error_integrations) > 0)
    .map((row) => [
      row.location_id == null ? 'unassigned' : String(Number(row.location_id)),
      Number(row.error_integrations),
    ]));
  const marketplaceErrorCount = Object.values(marketplaceErrorByLocation)
    .reduce((sum, count) => sum + count, 0);
  // Hours truth is scoped: in store view only that store's hours (or
  // the restaurant hours it inherits) count, never a sibling's.
  const hoursSet = scope.scopedLocations.length > 0
    && scope.scopedLocations.every((location) => (
      (location.operating_hours && Object.keys(location.operating_hours).length > 0)
      || Boolean(restaurant.operating_hours
        && Object.keys(restaurant.operating_hours).length > 0)
    ));
  // Menu and payments are restaurant-level facts; label them as such
  // instead of presenting them as this store's setup. The rest are
  // scoped to the selected/assigned stores.
  const items = [
    { key: 'menu_published', done: Number(menu.published_items) > 0, destination: 'menu', scope: 'restaurant' },
    { key: 'hours_set', done: hoursSet, destination: 'settings', scope: 'store' },
    {
      key: 'store_configured',
      done: scope.scopedLocations.some((loc) => loc.status !== 'archived'),
      destination: 'stores', scope: 'store',
    },
    { key: 'payments_connected', done: Boolean(connect && connect.charges_enabled), destination: 'money', scope: 'restaurant' },
    { key: 'device_paired', done: Number(devices.paired_devices) > 0, destination: 'devices', scope: 'store' },
    { key: 'marketplace_enabled', done: enabledIntegrations > 0, destination: 'marketplaces', scope: 'store' },
    { key: 'inventory_started', done: Number(inventory.total_items) > 0, destination: 'inventory', scope: 'store' },
  ];
  return {
    items,
    completeCount: items.filter((item) => item.done).length,
    totalCount: items.length,
    marketplaceErrorCount,
    marketplaceErrorByLocation,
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
  const { rows } = await db.query(
    `SELECT fo.location_id,
            COUNT(*)::int AS open_cases,
            COUNT(*) FILTER (WHERE sc.is_escalated = TRUE)::int AS escalated_cases,
            COUNT(*) FILTER (WHERE sc.priority IN ('high', 'urgent'))::int AS high_priority_cases,
            COUNT(*) FILTER (WHERE sc.due_at IS NOT NULL AND sc.due_at < NOW())::int AS overdue_cases
       FROM restaurant_support_cases sc
       LEFT JOIN food_orders fo ON fo.id = sc.order_id
      WHERE sc.restaurant_id = $1
        AND sc.status NOT IN ('resolved', 'closed', 'canceled')${locationFilter}
      GROUP BY fo.location_id`,
    params
  );
  const sum = (key) => rows.reduce((total, row) => total + (Number(row[key]) || 0), 0);
  const byLocation = (key) => Object.fromEntries(rows
    .filter((row) => Number(row[key]) > 0)
    .map((row) => [
      row.location_id == null ? 'unassigned' : String(Number(row.location_id)),
      Number(row[key]),
    ]));
  return {
    openCases: sum('open_cases'),
    escalatedCases: sum('escalated_cases'),
    highPriorityCases: sum('high_priority_cases'),
    overdueCases: sum('overdue_cases'),
    escalatedByLocation: byLocation('escalated_cases'),
    overdueByLocation: byLocation('overdue_cases'),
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

async function exceptionsSection(db, {
  restaurant, scope, permissions, sections, collectAllKeys = false,
}) {
  // Auth collection (collectAllKeys) generates every exception the
  // caller's scope can produce: the domain permission was already
  // checked by authorizeExceptionSnooze, so section view gates must
  // not hide a snoozable key from its own authorization check.
  const can = (codes) => collectAllKeys || hasAnyPermission(permissions, codes);
  const found = [];
  const queue = sections.queue.status === 'ok' ? sections.queue.data : null;
  if (queue && can(SECTION_GATES.queue)) {
    for (const [segment, count] of Object.entries(queue.lateByLocation)) {
      found.push(exceptionEntry({
        kind: 'late_orders', locationSegment: segment, severity: 'high',
        count, destination: 'orders',
      }));
    }
    for (const [segment, count] of Object.entries(queue.staleReadyByLocation || {})) {
      found.push(exceptionEntry({
        kind: 'ready_orders_waiting', locationSegment: segment,
        severity: 'medium', count, destination: 'orders',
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
    for (const [segment, count] of Object.entries(inventory.outOfStockByLocation || {})) {
      found.push(exceptionEntry({
        kind: 'out_of_stock', locationSegment: segment,
        severity: 'high', count, destination: 'inventory',
      }));
    }
  }
  const kitchen = sections.kitchen.status === 'ok' ? sections.kitchen.data : null;
  if (kitchen && can(SECTION_GATES.kitchen)) {
    for (const [segment, count] of Object.entries(kitchen.items.problemByLocation || {})) {
      found.push(exceptionEntry({
        kind: 'kitchen_problem_items', locationSegment: segment,
        severity: 'high', count, destination: 'kitchen',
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
    for (const [segment, count] of Object.entries(support.escalatedByLocation || {})) {
      found.push(exceptionEntry({
        kind: 'support_escalated', locationSegment: segment, severity: 'high',
        count, destination: 'support',
      }));
    }
    for (const [segment, count] of Object.entries(support.overdueByLocation || {})) {
      found.push(exceptionEntry({
        kind: 'support_overdue', locationSegment: segment, severity: 'medium',
        count, destination: 'support',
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
    for (const [segment, count] of Object.entries(setup.marketplaceErrorByLocation || {})) {
      found.push(exceptionEntry({
        kind: 'marketplace_integration_error', locationSegment: segment,
        severity: 'high', count, destination: 'marketplaces',
      }));
    }
    const incomplete = setup.totalCount - setup.completeCount;
    if (incomplete > 0) {
      // Setup readiness is scoped (store items), so its key is scoped
      // to the single store in view; only a multi-store aggregate
      // uses the restaurant-wide segment.
      const segment = scope.mode === 'store'
        ? String(scope.selectedLocationId)
        : (scope.assigned && scope.locationIds.length === 1
          ? String(scope.locationIds[0]) : 'all');
      found.push(exceptionEntry({
        kind: 'setup_incomplete', locationSegment: segment, severity: 'low',
        count: incomplete, destination: 'setup',
      }));
    }
  }
  // Domains that could not be checked (forbidden, unavailable, or a
  // failed sub-read) are named, so an empty active list is only an
  // all clear when every domain was actually checked.
  const domainChecks = [
    ['queue', sections.queue, SECTION_GATES.queue],
    ['truth', sections.truth, SECTION_GATES.truth],
    ['inventory', sections.inventory, SECTION_GATES.inventory],
    ['kitchen', sections.kitchen, SECTION_GATES.kitchen],
    ['support', sections.support, SECTION_GATES.support],
    ['money', sections.money, SECTION_GATES.money],
    ['setup', sections.setup, SECTION_GATES.setup],
  ];
  const uncheckedDomains = domainChecks
    .filter(([, section, gate]) => section.status !== 'ok' || !can(gate))
    .map(([domain]) => domain);
  if (queue && queue.marketplace && queue.marketplace.status !== 'ok') {
    uncheckedDomains.push('marketplace');
  }
  const snoozes = await listActiveSnoozes(db, restaurant.id);
  const active = [];
  const snoozed = [];
  for (const entry of rankExceptions(found)) {
    const snooze = snoozes.get(entry.key) || null;
    // Snoozable mirrors server authorization for this view: assigned
    // members only their stores' keys, and the caller must hold the
    // exception domain's permission in the intersected set.
    const inScope = !scope.assigned
      || (entry.locationId != null && scope.locationIds.includes(entry.locationId));
    const snoozable = inScope
      && can(EXCEPTION_KINDS[entry.kind]?.permissions || []);
    const shaped = { ...entry, snoozable, snooze };
    if (snooze) snoozed.push(shaped);
    else active.push(shaped);
  }
  const shown = active.slice(0, EXCEPTION_CAP);
  return {
    // Internal auth collection only: every generated key, past the
    // display cap, so a ranked-below-the-cap exception stays snoozable.
    ...(collectAllKeys
      ? { generatedKeys: [...active, ...snoozed].map((entry) => entry.key) }
      : {}),
    active: shown,
    activeCount: active.length,
    shownCount: shown.length,
    truncated: active.length > shown.length,
    snoozed,
    snoozedCount: snoozed.length,
    cap: EXCEPTION_CAP,
    uncheckedDomains,
    partial: uncheckedDomains.length > 0,
    allClear: active.length === 0 && uncheckedDomains.length === 0,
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
  // Internal only (snooze authorization): load exception-domain
  // sections without view gates and collect every generated key.
  // Never set from request input; the payload is not returned to the
  // caller in that mode, only the key set is read.
  forExceptionAuth = false,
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

  const domainAllowed = (codes) => forExceptionAuth || can(codes);
  const [truth, kpis, queue, kitchen, staff, inventory, money, stores, setup, support] =
    await Promise.all([
      runSection('truth', domainAllowed(SECTION_GATES.truth), asOf,
        () => truthSection(db, { restaurant, scope, now })),
      runSection('kpis', can(SECTION_GATES.kpis), asOf,
        () => kpisSection(db, { restaurant, scope, permissions, effectiveRoleRank, now, deps })),
      runSection('queue', domainAllowed(SECTION_GATES.queue), asOf,
        () => queueSection(db, { restaurant, scope, permissions, now })),
      runSection('kitchen', domainAllowed(SECTION_GATES.kitchen), asOf,
        () => kitchenSection(db, { restaurant, scope })),
      runSection('staff', can(SECTION_GATES.staff), asOf,
        () => staffSection(db, { restaurant, scope })),
      runSection('inventory', domainAllowed(SECTION_GATES.inventory), asOf,
        () => inventorySection(db, { restaurant, scope })),
      // Restaurant-level money never reaches an assigned member.
      runSection('money', domainAllowed(SECTION_GATES.money) && !scope.assigned, asOf,
        () => moneySection(db, { restaurant })),
      runSection('stores', can(SECTION_GATES.stores), asOf,
        () => storesSection(db, { restaurant, scope, now })),
      runSection('setup', domainAllowed(SECTION_GATES.setup), asOf,
        () => setupSection(db, { restaurant, scope })),
      runSection('support', domainAllowed(SECTION_GATES.support), asOf,
        () => supportSection(db, { restaurant, scope })),
    ]);
  const sections = {
    identity, truth, kpis, queue, kitchen, staff, inventory, money, stores, setup, support,
  };
  const anyExceptionDomain = [
    SECTION_GATES.queue, SECTION_GATES.truth, SECTION_GATES.inventory,
    SECTION_GATES.kitchen, SECTION_GATES.support, SECTION_GATES.money, SECTION_GATES.setup,
  ].some((codes) => can(codes));
  sections.exceptions = await runSection(
    'exceptions', forExceptionAuth || anyExceptionDomain, asOf,
    () => exceptionsSection(db, {
      restaurant, scope, permissions, sections, collectAllKeys: forExceptionAuth,
    })
  );

  return {
    restaurantId: Number(restaurant.id),
    generatedAt: asOf,
    scope: {
      mode: scope.mode,
      assigned: scope.assigned,
      selectedLocationId: scope.selectedLocationId,
      locationIds: scope.locationIds,
      // Archived stores are labeled, never silently folded in: in an
      // aggregate their rows are included (stranded orders stay
      // visible) and aggregateIncludesArchived says so; a selected
      // archived store is honestly unavailable, not an empty page.
      archivedStoreIds: scope.archivedStoreIds || [],
      aggregateIncludesArchived: scope.aggregateIncludesArchived === true,
      allScopedArchived: scope.scopedLocations.length > 0
        && scope.scopedLocations.every((loc) => loc.status === 'archived'),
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
  validateExceptionKey,
  EXCEPTION_KINDS,
  rankExceptions,
  resolveExpiry,
  validateChannel,
  legacyChannelState,
  resolveMerchantHomeScope,
  resolveMutationTarget,
  resolvePermissions,
  assertMutationPermission,
  assertSnoozeScope,
  authorizeExceptionSnooze,
  assertChannelAccepting,
  channelStateAtStore,
  publicChannelState,
  normalizePublicPauses,
  onlineChannelPausesSql,
  loadChannelReadiness,
  readinessForStore,
  effectiveCurrency,
  listActivePauses,
  setChannelPause,
  clearChannelPause,
  snoozeException,
  clearExceptionSnooze,
  getMerchantHome,
};
