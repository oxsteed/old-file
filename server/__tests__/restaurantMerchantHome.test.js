'use strict';

// Merchant home v2 (D-2313) unit coverage: channel mapping, legal
// actions, null percentages, permission intersection, business dates,
// exception keys/ranking, pause/snooze validation caps, legacy pause
// truth, the enforcement gate, and scope resolution defaults.

const svc = require('../services/restaurantMerchantHomeService');

const OWNER_ID = '00000000-0000-4000-8000-000000000001';
const MANAGER_ID = '00000000-0000-4000-8000-000000000002';

function restaurant(overrides = {}) {
  return {
    id: 3, business_id: 42, display_name: 'Home Diner', slug: 'home-diner',
    status: 'active', timezone: 'America/New_York', currency_code: 'USD',
    effective_role: 'owner', effective_membership_id: null,
    accepts_online_orders: true, accepts_in_store_orders: true,
    is_accepting_orders_now: true, online_order_pause_reason: null,
    temporarily_closed_until: null, operating_hours: {}, prep_time_min: 15,
    ...overrides,
  };
}

describe('merchant home pure helpers', () => {
  test('channel mapping keeps kiosk/counter/tablet in store', () => {
    expect(svc.channelForOrderSource('kiosk')).toBe('in_store');
    expect(svc.channelForOrderSource('counter')).toBe('in_store');
    expect(svc.channelForOrderSource('tablet')).toBe('in_store');
    expect(svc.channelForOrderSource('mobile')).toBe('online');
    expect(svc.channelForOrderSource('web')).toBe('online');
  });

  test('legal actions follow the order transition map and permission', () => {
    const manager = new Set(['orders.manage']);
    expect(svc.legalActionsForOrder('received', manager).map((a) => a.key))
      .toEqual(['accept', 'start_preparing', 'mark_ready', 'cancel']);
    expect(svc.legalActionsForOrder('ready', manager).map((a) => a.key))
      .toEqual(['complete', 'cancel']);
    expect(svc.legalActionsForOrder('completed', manager)).toEqual([]);
    const kitchen = new Set(['kitchen.update']);
    expect(svc.legalActionsForOrder('received', kitchen).map((a) => a.key))
      .toEqual(['start_preparing', 'mark_ready']);
    expect(svc.legalActionsForOrder('ready', kitchen)).toEqual([]);
    expect(svc.legalActionsForOrder('received', new Set(['orders.view']))).toEqual([]);
  });

  test('percentages are null, never false zeros, when sales are zero', () => {
    expect(svc.pctOrNull(500, 0)).toBeNull();
    expect(svc.pctOrNull(0, 0)).toBeNull();
    expect(svc.pctOrNull(2500, 10000)).toBe(25);
    expect(svc.pctOrNull(333, 10000)).toBe(3.33);
  });

  test('permission sets intersect across scoped stores', () => {
    const out = svc.intersectPermissionSets([
      new Set(['orders.view', 'orders.manage', 'payroll.view']),
      new Set(['orders.view', 'kitchen.view']),
    ]);
    expect([...out]).toEqual(['orders.view']);
    expect(svc.intersectPermissionSets([]).size).toBe(0);
  });

  test('business date honors timezone and day-start shift', () => {
    // 2026-12-17T04:30Z is 2026-12-16 23:30 in New York.
    const instant = new Date('2026-12-17T04:30:00Z');
    expect(svc.businessDateFor(instant, 'America/New_York', 0)).toBe('2026-12-16');
    // A 4am day start keeps 01:30 local on the previous business date.
    const early = new Date('2026-12-17T06:30:00Z'); // 01:30 EST
    expect(svc.businessDateFor(early, 'America/New_York', 4)).toBe('2026-12-16');
    expect(svc.businessDateFor(early, 'America/New_York', 0)).toBe('2026-12-17');
    expect(svc.businessDateFor(instant, 'Not/AZone', 0)).toBe('2026-12-17');
  });

  test('exception keys parse and rank stably', () => {
    expect(svc.parseExceptionKey('late_orders:7')).toMatchObject({ kind: 'late_orders', locationId: 7 });
    expect(svc.parseExceptionKey('channel_paused:all:online'))
      .toMatchObject({ kind: 'channel_paused', locationId: null, channel: 'online' });
    expect(svc.parseExceptionKey('low_stock:unassigned').locationId).toBeNull();
    expect(svc.parseExceptionKey('bogus')).toBeNull();
    expect(svc.parseExceptionKey('late_orders:7; DROP TABLE')).toBeNull();
    const ranked = svc.rankExceptions([
      { key: 'low_stock:7', severity: 'medium', count: 9 },
      { key: 'payout_failed:all', severity: 'critical', count: 1 },
      { key: 'late_orders:8', severity: 'high', count: 2 },
      { key: 'late_orders:7', severity: 'high', count: 2 },
    ]);
    expect(ranked.map((e) => e.key)).toEqual([
      'payout_failed:all', 'late_orders:7', 'late_orders:8', 'low_stock:7',
    ]);
  });

  test('pause and snooze expiry validation enforces caps and reason', () => {
    const now = new Date('2026-12-17T12:00:00Z');
    expect(svc.resolveExpiry({
      durationMinutes: 60, maxMinutes: svc.PAUSE_MAX_MINUTES, minMinutes: 5, now,
    }).toISOString()).toBe('2026-12-17T13:00:00.000Z');
    expect(() => svc.resolveExpiry({
      durationMinutes: svc.PAUSE_MAX_MINUTES + 1, maxMinutes: svc.PAUSE_MAX_MINUTES, minMinutes: 5, now,
    })).toThrow(expect.objectContaining({ code: 'validation_failed' }));
    expect(() => svc.resolveExpiry({
      durationMinutes: 60, until: '2026-12-17T13:00:00Z',
      maxMinutes: svc.PAUSE_MAX_MINUTES, minMinutes: 5, now,
    })).toThrow(expect.objectContaining({ code: 'validation_failed' }));
    expect(() => svc.resolveExpiry({
      maxMinutes: svc.SNOOZE_MAX_MINUTES, minMinutes: 5, now,
    })).toThrow(expect.objectContaining({ code: 'validation_failed' }));
    expect(() => svc.resolveExpiry({
      until: '2026-12-17T11:00:00Z', maxMinutes: svc.SNOOZE_MAX_MINUTES, minMinutes: 5, now,
    })).toThrow(expect.objectContaining({ code: 'validation_failed' }));
  });

  test('legacy pause blocks online and marketplace, never in-store', () => {
    const paused = restaurant({
      is_accepting_orders_now: false, online_order_pause_reason: 'Kitchen flooded',
    });
    expect(svc.legacyChannelState(paused, 'online'))
      .toMatchObject({ accepting: false, source: 'legacy_pause', reason: 'Kitchen flooded' });
    expect(svc.legacyChannelState(paused, 'marketplace').accepting).toBe(false);
    expect(svc.legacyChannelState(paused, 'in_store').accepting).toBe(true);
    const closed = restaurant({
      temporarily_closed_until: new Date(Date.now() + 3600000).toISOString(),
    });
    expect(svc.legacyChannelState(closed, 'online'))
      .toMatchObject({ accepting: false, source: 'temporarily_closed' });
    expect(svc.legacyChannelState(restaurant({ accepts_online_orders: false }), 'online'))
      .toMatchObject({ accepting: false, source: 'channel_disabled' });
    expect(svc.legacyChannelState(restaurant({ accepts_in_store_orders: false }), 'in_store'))
      .toMatchObject({ accepting: false, source: 'channel_disabled' });
  });
});

describe('assertChannelAccepting', () => {
  function fakeDb(pauses) {
    return {
      query: jest.fn(async (sql, params) => {
        if (sql.includes('restaurant_channel_pauses')) return { rows: pauses };
        if (sql.includes('restaurant_locations')) return { rows: [{ id: params[0], status: 'active' }] };
        return { rows: [] };
      }),
    };
  }

  test('store pause blocks only its channel at its store', async () => {
    const db = fakeDb([{
      id: 1, location_id: 7, channel: 'online', reason: 'Short staffed',
      paused_until: new Date(Date.now() + 3600000), created_by: OWNER_ID,
      created_at: new Date(),
    }]);
    await expect(svc.assertChannelAccepting(db, {
      restaurant: restaurant(), locationId: 7, channel: 'online',
    })).rejects.toMatchObject({
      code: 'restaurant_not_accepting_orders', status: 409,
      fields: { channel: 'online', source: 'channel_pause', reason: 'Short staffed' },
    });
    await expect(svc.assertChannelAccepting(db, {
      restaurant: restaurant(), locationId: 7, channel: 'in_store',
    })).resolves.toMatchObject({ accepting: true });
    await expect(svc.assertChannelAccepting(db, {
      restaurant: restaurant(), locationId: 8, channel: 'online',
    })).resolves.toMatchObject({ accepting: true });
  });

  test('restaurant-wide pause blocks every store; missing table falls back to legacy', async () => {
    const db = fakeDb([{
      id: 2, location_id: null, channel: 'marketplace', reason: 'Driver shortage',
      paused_until: new Date(Date.now() + 3600000), created_by: OWNER_ID,
      created_at: new Date(),
    }]);
    await expect(svc.assertChannelAccepting(db, {
      restaurant: restaurant(), locationId: 7, channel: 'marketplace',
    })).rejects.toMatchObject({ fields: { source: 'channel_pause' } });

    const missing = {
      query: jest.fn(async (sql) => {
        if (sql.includes('restaurant_channel_pauses')) {
          const err = new Error('relation does not exist');
          err.code = '42P01';
          throw err;
        }
        return { rows: [{ id: 7, status: 'active' }] };
      }),
    };
    await expect(svc.assertChannelAccepting(missing, {
      restaurant: restaurant(), locationId: 7, channel: 'online',
    })).resolves.toMatchObject({ accepting: true });
    await expect(svc.assertChannelAccepting(missing, {
      restaurant: restaurant({ is_accepting_orders_now: false }),
      locationId: 7, channel: 'online',
    })).rejects.toMatchObject({ fields: { source: 'legacy_pause' } });
  });
});

describe('scope resolution defaults', () => {
  const locations = [
    {
      id: 7, name: 'Main', status: 'active', is_primary: true,
      timezone: 'America/New_York', operating_hours: {}, day_start_hour: 0,
      currency_code: 'USD', address_city: null, address_state: null,
    },
    {
      id: 8, name: 'Uptown', status: 'active', is_primary: false,
      timezone: 'America/New_York', operating_hours: {}, day_start_hour: 0,
      currency_code: 'USD', address_city: null, address_state: null,
    },
  ];

  function fakeDb(assignments) {
    return {
      query: jest.fn(async (sql) => {
        if (sql.includes('FROM restaurant_locations')) return { rows: locations };
        if (sql.includes('restaurant_location_memberships')) return { rows: assignments };
        return { rows: [] };
      }),
    };
  }

  test('owner without a store gets all-store aggregate scope', async () => {
    const scope = await svc.resolveMerchantHomeScope(fakeDb([]), {
      restaurant: restaurant(), userId: OWNER_ID, locationId: null,
    });
    expect(scope.mode).toBe('all');
    expect(scope.locationIds).toBeNull();
    expect(scope.locations.map((l) => l.id)).toEqual([7, 8]);
  });

  test('assigned member without a store gets the assigned set only', async () => {
    const member = restaurant({ effective_role: 'manager', effective_membership_id: 55 });
    const scope = await svc.resolveMerchantHomeScope(fakeDb([
      { id: 1, location_id: 7, role_override: 'employee', membership_id: 55, location_name: 'Main' },
    ]), { restaurant: member, userId: MANAGER_ID, locationId: null });
    expect(scope.mode).toBe('assigned');
    expect(scope.locationIds).toEqual([7]);
    expect(scope.locations.map((l) => l.id)).toEqual([7]);
    expect(scope.roles).toEqual(['employee']);
  });

  test('explicit store is validated against assignments and existence', async () => {
    const member = restaurant({ effective_role: 'manager', effective_membership_id: 55 });
    const db = fakeDb([
      { id: 1, location_id: 7, role_override: null, membership_id: 55, location_name: 'Main' },
    ]);
    await expect(svc.resolveMerchantHomeScope(db, {
      restaurant: member, userId: MANAGER_ID, locationId: 8,
    })).rejects.toMatchObject({ code: 'location_scope_forbidden', status: 403 });
    await expect(svc.resolveMerchantHomeScope(db, {
      restaurant: member, userId: MANAGER_ID, locationId: 99,
    })).rejects.toMatchObject({ code: 'location_not_found', status: 404 });
    const scope = await svc.resolveMerchantHomeScope(db, {
      restaurant: member, userId: MANAGER_ID, locationId: 7,
    });
    expect(scope.mode).toBe('store');
    expect(scope.locationIds).toEqual([7]);
  });

  test('assigned snooze scope refuses restaurant-wide keys', () => {
    const scope = { assigned: true, locationIds: [7] };
    expect(svc.assertSnoozeScope(svc.parseExceptionKey('late_orders:7'), scope).locationId).toBe(7);
    // late_orders is never generated restaurant-wide: whitelist rejects it.
    expect(() => svc.assertSnoozeScope(svc.parseExceptionKey('late_orders:all'), scope))
      .toThrow(expect.objectContaining({ code: 'validation_failed' }));
    expect(() => svc.assertSnoozeScope(svc.parseExceptionKey('payout_failed:all'), scope))
      .toThrow(expect.objectContaining({ code: 'location_scope_forbidden' }));
    expect(() => svc.assertSnoozeScope(svc.parseExceptionKey('late_orders:8'), scope))
      .toThrow(expect.objectContaining({ code: 'location_scope_forbidden' }));
    expect(() => svc.assertSnoozeScope(null, scope))
      .toThrow(expect.objectContaining({ code: 'validation_failed' }));
  });
});

describe('fix-round server truth', () => {
  test('exception key whitelist rejects unknown kinds, segments, and channels', () => {
    const bad = [
      'bogus_kind:7', 'late_orders:all', 'payout_failed:7',
      'channel_paused:7', 'channel_paused:7:bogus', 'late_orders:7:online',
      'support_escalated:all', 'setup_incomplete:unassigned',
    ];
    for (const key of bad) {
      expect(() => svc.validateExceptionKey(svc.parseExceptionKey(key)))
        .toThrow(expect.objectContaining({ code: 'validation_failed' }));
    }
    for (const key of [
      'late_orders:7', 'late_orders:unassigned', 'channel_paused:all:online',
      'payout_failed:all', 'support_escalated:unassigned', 'setup_incomplete:7',
    ]) {
      expect(svc.validateExceptionKey(svc.parseExceptionKey(key)).key).toBe(key);
    }
    // Domain permission map: orders manager is not a money snoozer.
    expect(svc.EXCEPTION_KINDS.payout_failed.permissions).not.toContain('orders.manage');
    expect(svc.EXCEPTION_KINDS.low_stock.permissions).toContain('inventory.manage');
  });

  test('restaurant status and hours fold into channel truth honestly', () => {
    const suspended = restaurant({ status: 'suspended' });
    for (const channel of svc.CHANNELS) {
      expect(svc.legacyChannelState(suspended, channel))
        .toMatchObject({ accepting: false, source: 'restaurant_not_active' });
    }
    // Open Mondays only; evaluated on a Sunday in New York.
    const closed = restaurant({
      operating_hours: { weekly: { mon: { open: '09:00', close: '17:00' } } },
    });
    const sunday = new Date('2026-12-20T17:00:00Z');
    expect(svc.legacyChannelState(closed, 'online', sunday))
      .toMatchObject({ accepting: false, source: 'hours_closed', hoursOpen: false });
    expect(svc.legacyChannelState(closed, 'marketplace', sunday))
      .toMatchObject({ accepting: false, source: 'hours_closed' });
    // In-store is not hours-gated; it reports hoursOpen instead.
    expect(svc.legacyChannelState(closed, 'in_store', sunday))
      .toMatchObject({ accepting: true, source: null, hoursOpen: false });
  });

  test('effective currency follows a single scoped store', () => {
    const eurStore = { id: 8, currency_code: 'EUR' };
    expect(svc.effectiveCurrency(restaurant(), {
      mode: 'assigned', scopedLocations: [eurStore],
    })).toBe('EUR');
    expect(svc.effectiveCurrency(restaurant(), {
      mode: 'store', scopedLocations: [eurStore],
    })).toBe('EUR');
    expect(svc.effectiveCurrency(restaurant(), {
      mode: 'all', scopedLocations: [eurStore, { id: 9, currency_code: 'EUR' }],
    })).toBe('EUR');
    expect(svc.effectiveCurrency(restaurant(), {
      mode: 'all', scopedLocations: [eurStore, { id: 9, currency_code: 'USD' }],
    })).toBe('USD');
  });

  test('missing pause table inside a transaction rolls back to the savepoint', async () => {
    const queries = [];
    const db = {
      query: jest.fn(async (sql) => {
        queries.push(sql);
        if (sql.includes('FROM restaurant_channel_pauses')) {
          const err = new Error('relation does not exist');
          err.code = '42P01';
          throw err;
        }
        if (sql.includes('restaurant_locations')) {
          return { rows: [{ id: 7, status: 'active', operating_hours: {}, timezone: 'UTC' }] };
        }
        return { rows: [] };
      }),
    };
    await expect(svc.assertChannelAccepting(db, {
      restaurant: restaurant(), locationId: 7, channel: 'online', inTransaction: true,
    })).resolves.toMatchObject({ accepting: true });
    expect(queries.some((q) => q.includes('pg_advisory_xact_lock'))).toBe(true);
    expect(queries).toContain('SAVEPOINT merchant_home_pause_read');
    expect(queries).toContain('ROLLBACK TO SAVEPOINT merchant_home_pause_read');
    expect(queries).toContain('RELEASE SAVEPOINT merchant_home_pause_read');
  });

  test('inTransaction caller on an autocommit connection falls back to the plain pause read', async () => {
    // A pool handed to the gate (marketplace ingest called directly)
    // or a wrapper that never issued BEGIN: SAVEPOINT fails 25P01.
    // The gate must still enforce pauses, and a missing pause table
    // on that connection still falls back to the legacy flags, with
    // no RELEASE/ROLLBACK against a savepoint that never existed.
    const queries = [];
    const autocommit = (pauseRows) => ({
      query: jest.fn(async (sql) => {
        queries.push(sql);
        if (sql.startsWith('SAVEPOINT')) {
          const err = new Error('SAVEPOINT can only be used in transaction blocks');
          err.code = '25P01';
          throw err;
        }
        if (sql.includes('FROM restaurant_channel_pauses')) {
          if (pauseRows === null) {
            const err = new Error('relation does not exist');
            err.code = '42P01';
            throw err;
          }
          return { rows: pauseRows };
        }
        if (sql.includes('restaurant_locations')) {
          return { rows: [{ id: 7, status: 'active', operating_hours: {}, timezone: 'UTC' }] };
        }
        return { rows: [] };
      }),
    });
    await expect(svc.assertChannelAccepting(autocommit([{
      id: 3, location_id: null, channel: 'marketplace', reason: 'Driver shortage',
      paused_until: new Date(Date.now() + 3600000), created_by: OWNER_ID,
      created_at: new Date(),
    }]), {
      restaurant: restaurant(), locationId: 7, channel: 'marketplace', inTransaction: true,
    })).rejects.toMatchObject({ code: 'restaurant_not_accepting_orders', fields: { source: 'channel_pause' } });
    await expect(svc.assertChannelAccepting(autocommit(null), {
      restaurant: restaurant(), locationId: 7, channel: 'online', inTransaction: true,
    })).resolves.toMatchObject({ accepting: true });
    expect(queries.some((q) => q.startsWith('RELEASE SAVEPOINT'))).toBe(false);
    expect(queries.some((q) => q.startsWith('ROLLBACK TO SAVEPOINT'))).toBe(false);
  });

  test('restaurant-wide pause target is explicit and assigned members cannot use it', async () => {
    const locations = [{
      id: 7, name: 'Main', status: 'active', is_primary: true,
      timezone: 'America/New_York', operating_hours: {}, day_start_hour: 0,
      currency_code: 'USD', address_city: null, address_state: null,
    }];
    const assignedDb = {
      query: jest.fn(async (sql) => {
        if (sql.includes('FROM restaurant_locations')) return { rows: locations };
        if (sql.includes('restaurant_location_memberships')) {
          return {
            rows: [{
              id: 1, location_id: 7, role_override: null,
              membership_id: 55, location_name: 'Main',
            }],
          };
        }
        return { rows: [] };
      }),
    };
    const member = restaurant({ effective_role: 'manager', effective_membership_id: 55 });
    await expect(svc.resolveMutationTarget(assignedDb, {
      restaurant: member, userId: MANAGER_ID, restaurantWide: true,
    })).rejects.toMatchObject({ code: 'location_scope_forbidden' });
    const ownerTarget = await svc.resolveMutationTarget(assignedDb, {
      restaurant: restaurant(), userId: OWNER_ID, restaurantWide: true,
    });
    expect(ownerTarget).toMatchObject({ locationId: null, restaurantWide: true });
  });
});

describe('round2 review fixes', () => {
  const locations = [
    {
      id: 7, name: 'Main', status: 'active', is_primary: true,
      timezone: 'America/New_York', operating_hours: {}, day_start_hour: 0,
      currency_code: 'USD', address_city: null, address_state: null,
    },
    {
      id: 9, name: 'Old', status: 'archived', is_primary: false,
      timezone: 'America/New_York', operating_hours: {}, day_start_hour: 0,
      currency_code: 'USD', address_city: null, address_state: null,
    },
  ];
  function scopeDb(assignments = []) {
    return {
      query: jest.fn(async (sql) => {
        if (sql.includes('FROM restaurant_locations')) return { rows: locations };
        if (sql.includes('restaurant_location_memberships')) return { rows: assignments };
        return { rows: [] };
      }),
    };
  }

  test('M2: all-store member must choose a store or the explicit marker', async () => {
    await expect(svc.resolveMutationTarget(scopeDb(), {
      restaurant: restaurant(), userId: OWNER_ID,
    })).rejects.toMatchObject({ code: 'location_required', status: 400 });
    await expect(svc.resolveMutationTarget(scopeDb(), {
      restaurant: restaurant(), userId: OWNER_ID, locationId: 7,
    })).resolves.toMatchObject({ locationId: 7 });
    await expect(svc.resolveMutationTarget(scopeDb(), {
      restaurant: restaurant(), userId: OWNER_ID, restaurantWide: true,
    })).resolves.toMatchObject({ locationId: null, restaurantWide: true });
  });

  test('L2: archived rows in an aggregate are labeled, not silent', async () => {
    const all = await svc.resolveMerchantHomeScope(scopeDb(), {
      restaurant: restaurant(), userId: OWNER_ID, locationId: null,
    });
    expect(all.scopedLocations.map((loc) => loc.id)).toEqual([7]);
    expect(all.archivedStoreIds).toEqual([9]);
    expect(all.aggregateIncludesArchived).toBe(true);
    const store = await svc.resolveMerchantHomeScope(scopeDb(), {
      restaurant: restaurant(), userId: OWNER_ID, locationId: 7,
    });
    expect(store.aggregateIncludesArchived).toBe(false);
  });

  test('H2: caller-resolved location is trusted; unresolved keeps 404', async () => {
    const queries = [];
    const db = {
      query: jest.fn(async (sql) => {
        queries.push(sql);
        return { rows: [] };
      }),
    };
    await expect(svc.assertChannelAccepting(db, {
      restaurant: restaurant(), locationId: 7,
      location: { id: 7, restaurant_id: 3, status: 'active', timezone: 'UTC' },
      channel: 'online',
    })).resolves.toMatchObject({ accepting: true, locationId: 7 });
    expect(queries.some((q) => q.includes('FROM restaurant_locations'))).toBe(false);
    await expect(svc.assertChannelAccepting(db, {
      restaurant: restaurant(), locationId: 7,
      location: { id: 8, restaurant_id: 3, status: 'active' },
      channel: 'online',
    })).rejects.toMatchObject({ code: 'location_not_found', status: 404 });
    await expect(svc.assertChannelAccepting(db, {
      restaurant: restaurant(), locationId: 7, channel: 'online',
    })).rejects.toMatchObject({ code: 'location_not_found', status: 404 });
  });

  test('L1: timed pause/closure evaluate at the scheduled instant', async () => {
    const now = new Date('2026-12-17T15:00:00Z');
    const scheduled = new Date('2026-12-17T18:00:00Z');
    const pauseDb = (pausedUntil) => ({
      query: jest.fn(async (sql) => {
        if (sql.includes('restaurant_channel_pauses')) {
          return {
            rows: [{
              id: 1, location_id: null, channel: 'online', reason: 'Backed up',
              paused_until: pausedUntil, created_by: OWNER_ID, created_at: now,
            }],
          };
        }
        return { rows: [] };
      }),
    });
    // Pause ends before fulfillment: scheduled order accepts.
    await expect(svc.assertChannelAccepting(pauseDb(new Date('2026-12-17T16:00:00Z')), {
      restaurant: restaurant(), channel: 'online', evaluateAt: scheduled, now,
    })).resolves.toMatchObject({ accepting: true });
    // Pause covers fulfillment: blocks.
    await expect(svc.assertChannelAccepting(pauseDb(new Date('2026-12-17T19:00:00Z')), {
      restaurant: restaurant(), channel: 'online', evaluateAt: scheduled, now,
    })).rejects.toMatchObject({ fields: { source: 'channel_pause' } });
    const emptyDb = { query: jest.fn(async () => ({ rows: [] })) };
    // Temporary closure ending before fulfillment accepts; covering blocks.
    await expect(svc.assertChannelAccepting(emptyDb, {
      restaurant: restaurant({ temporarily_closed_until: '2026-12-17T16:00:00Z' }),
      channel: 'online', evaluateAt: scheduled, now,
    })).resolves.toMatchObject({ accepting: true });
    await expect(svc.assertChannelAccepting(emptyDb, {
      restaurant: restaurant({ temporarily_closed_until: '2026-12-17T19:00:00Z' }),
      channel: 'online', evaluateAt: scheduled, now,
    })).rejects.toMatchObject({ fields: { source: 'temporarily_closed' } });
    // Indefinite legacy pause blocks at any instant.
    await expect(svc.assertChannelAccepting(emptyDb, {
      restaurant: restaurant({ is_accepting_orders_now: false }),
      channel: 'online', evaluateAt: scheduled, now,
    })).rejects.toMatchObject({ fields: { source: 'legacy_pause' } });
    // A past evaluateAt evaluates as now (closure already ended).
    await expect(svc.assertChannelAccepting(emptyDb, {
      restaurant: restaurant({ temporarily_closed_until: '2026-12-17T14:00:00Z' }),
      channel: 'online', evaluateAt: new Date('2026-12-17T13:00:00Z'), now,
    })).resolves.toMatchObject({ accepting: true });
    // Scheduled hours-closed keeps the F-11 400 contract.
    await expect(svc.assertChannelAccepting(emptyDb, {
      restaurant: restaurant({
        operating_hours: { weekly: { thu: { open: '09:00', close: '17:00' } } },
      }),
      channel: 'online',
      evaluateAt: new Date('2026-12-17T23:00:00Z'), // Thu 18:00 EST, closed
      now,
    })).rejects.toMatchObject({
      code: 'validation_failed', status: 400,
      fields: { scheduledFor: 'The restaurant is closed at the scheduled time' },
    });
  });

  test('M3: snooze create/clear take the per-key advisory lock first', async () => {
    const calls = [];
    const db = {
      query: jest.fn(async (sql, params) => {
        calls.push({ sql, params });
        if (sql.includes('INSERT INTO restaurant_exception_snoozes')) {
          return {
            rows: [{
              id: 5, exception_key: 'late_orders:7', location_id: 7,
              reason: 'Runner dispatched', snoozed_until: new Date(Date.now() + 3600000),
              created_by: OWNER_ID, created_at: new Date(), updated_at: new Date(),
            }],
          };
        }
        return { rows: [] };
      }),
    };
    await svc.snoozeException(db, {
      restaurant: restaurant(), userId: OWNER_ID, exceptionKey: 'late_orders:7',
      durationMinutes: 60, reason: 'Runner dispatched',
    });
    expect(calls[0].sql).toContain('pg_advisory_xact_lock');
    expect(calls[0].params).toEqual(['merchant-home:snooze:3:late_orders:7']);
    calls.length = 0;
    await svc.clearExceptionSnooze(db, {
      restaurant: restaurant(), userId: OWNER_ID, exceptionKey: 'late_orders:7',
    });
    expect(calls[0].sql).toContain('pg_advisory_xact_lock');
    expect(calls[0].params).toEqual(['merchant-home:snooze:3:late_orders:7']);
  });
});

describe('publicChannelState consumer truth (D-3030)', () => {
  const now = new Date('2026-12-23T17:00:00Z');
  const pause = (overrides = {}) => ({
    channel: 'online', location_id: null,
    paused_until: new Date(now.getTime() + 3600000).toISOString(),
    ...overrides,
  });

  test('restaurant-wide channel pause blocks online despite raw flags reading open', () => {
    const state = svc.publicChannelState(restaurant(), [pause()], { now });
    expect(state).toMatchObject({ accepting: false, source: 'channel_pause', paused: true, hoursOpen: true });
    expect(state.pausedUntil).toBe(pause().paused_until);
    expect(state).not.toHaveProperty('reason');
  });

  test('store pause blocks only that store; expired pauses do not block', () => {
    const store = { id: 7, status: 'active', operating_hours: {}, timezone: 'America/New_York' };
    expect(svc.publicChannelState(restaurant(), [pause({ location_id: 7 })], { now, location: store }).accepting).toBe(false);
    expect(svc.publicChannelState(restaurant(), [pause({ location_id: 9 })], { now, location: store }).accepting).toBe(true);
    expect(svc.publicChannelState(restaurant(), [pause({ location_id: 7 })], { now }).accepting).toBe(true);
    expect(svc.publicChannelState(restaurant(), [pause({ paused_until: new Date(now.getTime() - 1000).toISOString() })], { now }).accepting).toBe(true);
  });

  test('paused restaurant, disabled channel, and inactive store never read accepting', () => {
    expect(svc.publicChannelState(restaurant({ status: 'paused' }), [], { now }))
      .toMatchObject({ accepting: false, source: 'restaurant_not_active' });
    expect(svc.publicChannelState(restaurant({ accepts_online_orders: false }), [], { now }))
      .toMatchObject({ accepting: false, source: 'channel_disabled' });
    expect(svc.publicChannelState(restaurant(), [], {
      now, location: { id: 7, status: 'paused', operating_hours: {}, timezone: 'UTC' },
    })).toMatchObject({ accepting: false, source: 'store_inactive' });
  });
});
