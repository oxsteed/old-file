'use strict';

// Merchant home v2 (D-2313) against real PostgreSQL with
// connection-local temp tables mirroring the migrated schema
// (including migration 20261217220000 pause/snooze tables and their
// partial unique indexes). No persistent tables are touched. Covers:
// all-store aggregate incl. null-location rows, assigned isolation
// (sibling store + null-location never leak), permission-filtered
// sections, zero-sales null percentages, queue lanes, ranked
// exceptions, pause open-order acknowledgement + enforcement, and
// snooze round-trip.

jest.unmock('pg');
const { Client } = require('pg');
const svc = require('../services/restaurantMerchantHomeService');

const OWNER_ID = '00000000-0000-4000-8000-000000000001';
const MANAGER_ID = '00000000-0000-4000-8000-000000000002';
const EMPLOYEE_ID = '00000000-0000-4000-8000-000000000003';

const rawUrl = process.env.MERCHANT_HOME_TEST_DATABASE_URL;
if (rawUrl) {
  const url = new URL(rawUrl);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)
    || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    || !url.pathname.endsWith('_test')) {
    throw new Error('Merchant home tests require a loopback *_test database');
  }
}

const PERMISSIONS_BY_ROLE = {
  owner: ['orders.view', 'orders.manage', 'kitchen.view', 'kitchen.update',
    'inventory.view', 'settings.view', 'settings.manage', 'restaurant.manage',
    'analytics.view_financial', 'payments.view', 'payouts.view', 'team.view',
    'support.view', 'pos.use', 'pos.manage', 'payroll.view'],
  manager: ['orders.view', 'orders.manage', 'kitchen.view', 'kitchen.update',
    'inventory.view', 'settings.view', 'settings.manage', 'restaurant.manage',
    'analytics.view_financial', 'payments.view', 'payouts.view', 'team.view',
    'support.view', 'pos.use', 'pos.manage'],
  employee: ['orders.view', 'kitchen.view', 'kitchen.update', 'inventory.view', 'pos.use'],
};

const deps = {
  getRestaurantPermissions: async (_restaurant, _userId, { roleOverride }) => (
    new Set(PERMISSIONS_BY_ROLE[roleOverride] || [])
  ),
  computeLabor: async () => ({
    labor_cost_cents: 3000, total_hours: 5, overtime_hours: 0, currency: 'USD',
  }),
  computeFoodCostTotals: async () => ({
    actual_cost_cents: 2000, theoretical_cost_cents: 1500, currency_code: 'USD',
  }),
};

function restaurantRow(overrides = {}) {
  return {
    id: 3, business_id: 42, display_name: 'Home Diner', slug: 'home-diner',
    logo_url: null, status: 'active', timezone: 'America/New_York',
    currency_code: 'USD', effective_role: 'owner', effective_membership_id: null,
    accepts_online_orders: true, accepts_in_store_orders: true,
    is_accepting_orders_now: true, online_order_pause_reason: null,
    temporarily_closed_until: null, operating_hours: {}, prep_time_min: 15,
    ...overrides,
  };
}

(rawUrl ? describe : describe.skip)('merchant home v2 (PostgreSQL)', () => {
  let db;

  beforeAll(async () => {
    db = new Client({ connectionString: rawUrl });
    await db.connect();
  });
  afterAll(async () => { if (db) await db.end(); });

  beforeEach(async () => {
    await db.query('DISCARD TEMP');
    await db.query(`
      CREATE TEMP TABLE restaurant_locations (
        id BIGINT PRIMARY KEY, restaurant_id BIGINT, name TEXT, status TEXT DEFAULT 'active',
        is_primary BOOLEAN DEFAULT FALSE, timezone TEXT DEFAULT 'America/New_York',
        operating_hours JSONB DEFAULT '{}'::jsonb, day_start_hour INT DEFAULT 0,
        currency_code TEXT DEFAULT 'USD', address_city TEXT, address_state TEXT);
      INSERT INTO restaurant_locations (id, restaurant_id, name, is_primary)
        VALUES (7, 3, 'Main', TRUE), (8, 3, 'Uptown', FALSE);

      CREATE TEMP TABLE business_members (
        id BIGINT PRIMARY KEY, business_id BIGINT, member_id UUID, role TEXT, status TEXT);
      INSERT INTO business_members VALUES
        (55, 42, '${MANAGER_ID}', 'manager', 'active'),
        (56, 42, '${EMPLOYEE_ID}', 'employee', 'active');
      CREATE TEMP TABLE restaurant_location_memberships (
        id BIGINT PRIMARY KEY, restaurant_id BIGINT, location_id BIGINT,
        membership_id BIGINT, role_override TEXT, status TEXT DEFAULT 'active');
      INSERT INTO restaurant_location_memberships
        (id, restaurant_id, location_id, membership_id, role_override)
        VALUES (1, 3, 7, 55, NULL), (2, 3, 7, 56, NULL);

      CREATE TEMP TABLE food_orders (
        id BIGSERIAL PRIMARY KEY, restaurant_id BIGINT, business_id BIGINT,
        location_id BIGINT, status TEXT, payment_status TEXT, order_source TEXT,
        fulfillment_type TEXT DEFAULT 'pickup', total_cents INT DEFAULT 0,
        currency_code TEXT DEFAULT 'USD', queue_number INT,
        promised_at TIMESTAMPTZ, scheduled_for TIMESTAMPTZ, ready_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ DEFAULT NOW());
      -- Paid today: Main $100, unassigned $50, Uptown EUR 200 (excluded).
      INSERT INTO food_orders (restaurant_id, business_id, location_id, status, payment_status, order_source, total_cents, queue_number)
        VALUES (3, 42, 7, 'completed', 'paid', 'mobile', 10000, 1),
               (3, 42, NULL, 'completed', 'paid', 'web', 5000, 2),
               (3, 42, 8, 'completed', 'paid', 'mobile', 20000, 3);
      UPDATE food_orders SET currency_code = 'EUR' WHERE queue_number = 3;
      -- Open queue: late new at Main, preparing at Uptown, stale ready at
      -- Main, scheduled-for-later at Main.
      INSERT INTO food_orders (restaurant_id, business_id, location_id, status, payment_status, order_source, total_cents, queue_number, promised_at)
        VALUES (3, 42, 7, 'received', 'paid', 'mobile', 1200, 4, NOW() - INTERVAL '10 minutes'),
               (3, 42, 8, 'preparing', 'unpaid', 'counter', 1500, 5, NOW() + INTERVAL '10 minutes');
      INSERT INTO food_orders (restaurant_id, business_id, location_id, status, payment_status, order_source, total_cents, queue_number, ready_at)
        VALUES (3, 42, 7, 'ready', 'paid', 'kiosk', 900, 6, NOW() - INTERVAL '30 minutes');
      INSERT INTO food_orders (restaurant_id, business_id, location_id, status, payment_status, order_source, total_cents, queue_number, scheduled_for)
        VALUES (3, 42, 7, 'received', 'paid', 'web', 800, 7, NOW() + INTERVAL '3 hours');

      CREATE TEMP TABLE restaurant_pos_payments (
        id BIGSERIAL PRIMARY KEY, food_order_id BIGINT, payment_type TEXT,
        status TEXT, amount_cents INT);
      CREATE TEMP TABLE food_order_items (
        id BIGSERIAL PRIMARY KEY, order_id BIGINT, kitchen_status TEXT DEFAULT 'queued');
      INSERT INTO food_order_items (order_id, kitchen_status)
        SELECT id, 'queued' FROM food_orders WHERE queue_number = 4;
      INSERT INTO food_order_items (order_id, kitchen_status)
        SELECT id, 'problem' FROM food_orders WHERE queue_number = 5;

      CREATE TEMP TABLE restaurant_app_devices (
        id BIGSERIAL PRIMARY KEY, restaurant_id BIGINT, location_id BIGINT,
        app_key TEXT, status TEXT, last_seen_at TIMESTAMPTZ);
      INSERT INTO restaurant_app_devices (restaurant_id, location_id, app_key, status, last_seen_at)
        VALUES (3, 7, 'kitchen', 'paired', NOW() - INTERVAL '2 hours'),
               (3, 8, 'pos', 'paired', NOW());
      CREATE TEMP TABLE restaurant_pos_shifts (
        id BIGSERIAL PRIMARY KEY, restaurant_id BIGINT, location_id BIGINT,
        status TEXT, opened_at TIMESTAMPTZ DEFAULT NOW());
      INSERT INTO restaurant_pos_shifts (restaurant_id, location_id, status)
        VALUES (3, 7, 'open'), (3, 8, 'open');

      CREATE TEMP TABLE restaurant_inventory_items (
        id BIGSERIAL PRIMARY KEY, restaurant_id BIGINT, location_id BIGINT,
        name TEXT, quantity NUMERIC DEFAULT 0, reorder_point NUMERIC DEFAULT 0,
        is_active BOOLEAN DEFAULT TRUE, deleted_at TIMESTAMPTZ);
      INSERT INTO restaurant_inventory_items (restaurant_id, location_id, name, quantity, reorder_point)
        VALUES (3, 7, 'Buns', 2, 10), (3, 8, 'Cheese', 1, 5), (3, NULL, 'Napkins', 0, 5);
      CREATE TEMP TABLE restaurant_inventory_lots (
        id BIGSERIAL PRIMARY KEY, restaurant_id BIGINT, inventory_item_id BIGINT,
        quantity NUMERIC DEFAULT 0, status TEXT DEFAULT 'active', expires_at TIMESTAMPTZ);
      CREATE TEMP TABLE restaurant_inventory_order_reservations (
        id BIGSERIAL PRIMARY KEY, restaurant_id BIGINT, inventory_item_id BIGINT,
        quantity NUMERIC DEFAULT 0, status TEXT DEFAULT 'reserved', expires_at TIMESTAMPTZ);

      CREATE TEMP TABLE restaurant_payouts (
        id BIGSERIAL PRIMARY KEY, restaurant_id BIGINT, status TEXT,
        currency_code TEXT DEFAULT 'USD', amount_cents INT DEFAULT 0);
      INSERT INTO restaurant_payouts (restaurant_id, status, amount_cents)
        VALUES (3, 'failed', 7000), (3, 'requested', 3000);
      CREATE TEMP TABLE restaurant_connect_accounts (
        restaurant_id BIGINT PRIMARY KEY, charges_enabled BOOLEAN,
        payouts_enabled BOOLEAN, onboarding_complete BOOLEAN);
      INSERT INTO restaurant_connect_accounts VALUES (3, TRUE, TRUE, TRUE);

      CREATE TEMP TABLE food_menu_items (
        id BIGSERIAL PRIMARY KEY, restaurant_id BIGINT,
        publication_status TEXT DEFAULT 'published', archived_at TIMESTAMPTZ);
      INSERT INTO food_menu_items (restaurant_id) VALUES (3);
      CREATE TEMP TABLE restaurant_delivery_marketplace_integrations (
        id BIGSERIAL PRIMARY KEY, restaurant_id BIGINT, location_id BIGINT,
        provider TEXT, status TEXT);
      INSERT INTO restaurant_delivery_marketplace_integrations
        (id, restaurant_id, location_id, provider, status)
        VALUES (1, 3, 7, 'doordash', 'enabled'), (2, 3, 8, 'grubhub', 'error');
      CREATE TEMP TABLE restaurant_delivery_marketplace_orders (
        id BIGSERIAL PRIMARY KEY, integration_id BIGINT, restaurant_id BIGINT,
        location_id BIGINT, external_order_id TEXT, status TEXT,
        currency_code TEXT DEFAULT 'USD', total_cents INT DEFAULT 0,
        received_at TIMESTAMPTZ DEFAULT NOW());
      INSERT INTO restaurant_delivery_marketplace_orders
        (integration_id, restaurant_id, location_id, external_order_id, status, total_cents)
        VALUES (1, 3, 7, 'ext-1', 'received', 2500);

      CREATE TEMP TABLE restaurant_support_cases (
        id BIGSERIAL PRIMARY KEY, restaurant_id BIGINT, order_id BIGINT,
        status TEXT DEFAULT 'new', priority TEXT DEFAULT 'normal',
        is_escalated BOOLEAN DEFAULT FALSE, due_at TIMESTAMPTZ);
      INSERT INTO restaurant_support_cases (restaurant_id, order_id, is_escalated)
        SELECT 3, id, TRUE FROM food_orders WHERE queue_number = 5;
      INSERT INTO restaurant_support_cases (restaurant_id, order_id, priority)
        VALUES (3, NULL, 'urgent');

      CREATE TEMP TABLE restaurant_channel_pauses (
        id BIGSERIAL PRIMARY KEY, restaurant_id BIGINT, location_id BIGINT,
        channel TEXT, reason TEXT, paused_until TIMESTAMPTZ,
        open_order_count INT DEFAULT 0, open_orders_acknowledged BOOLEAN DEFAULT FALSE,
        created_by UUID, cleared_at TIMESTAMPTZ, cleared_by UUID,
        created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW());
      CREATE UNIQUE INDEX uq_restaurant_channel_pauses_active
        ON restaurant_channel_pauses (restaurant_id, channel, COALESCE(location_id, 0))
        WHERE cleared_at IS NULL;
      CREATE TEMP TABLE restaurant_exception_snoozes (
        id BIGSERIAL PRIMARY KEY, restaurant_id BIGINT, location_id BIGINT,
        exception_key TEXT, reason TEXT, snoozed_until TIMESTAMPTZ,
        created_by UUID, cleared_at TIMESTAMPTZ, cleared_by UUID,
        created_at TIMESTAMPTZ DEFAULT NOW(), updated_at TIMESTAMPTZ DEFAULT NOW());
      CREATE UNIQUE INDEX uq_restaurant_exception_snoozes_active
        ON restaurant_exception_snoozes (restaurant_id, exception_key)
        WHERE cleared_at IS NULL;
    `);
  });

  test('owner all-store aggregate includes null-location rows and ranks exceptions', async () => {
    const payload = await svc.getMerchantHome(db, {
      restaurant: restaurantRow(), userId: OWNER_ID, deps,
    });
    expect(payload.scope.mode).toBe('all');
    expect(payload.scope.stores.map((s) => s.locationId)).toEqual([7, 8]);
    for (const section of Object.values(payload.sections)) {
      expect(section.status).toBe('ok');
      expect(section.asOf).toBe(payload.generatedAt);
    }
    const kpis = payload.sections.kpis.data;
    expect(kpis.salesCents).toBe(17900); // incl. paid open orders
    expect(kpis.excludedByCurrency).toEqual([
      expect.objectContaining({ currencyCode: 'EUR', salesCents: 20000 }),
    ]);
    expect(kpis.labor).toMatchObject({ status: 'ok', costCents: 3000, pct: 16.76 });
    expect(kpis.food).toMatchObject({ status: 'ok', actualPct: 11.17 });
    const queue = payload.sections.queue.data;
    expect(queue.lanes.new.count).toBe(1);
    expect(queue.lanes.new.lateCount).toBe(1);
    expect(queue.lanes.preparing.count).toBe(1);
    expect(queue.lanes.ready.count).toBe(1);
    expect(queue.lanes.ready.staleCount).toBe(1);
    expect(queue.scheduledCount).toBe(1);
    expect(queue.marketplace.openCount).toBe(1);
    expect(queue.lanes.new.orders[0].legalActions.map((a) => a.key))
      .toContain('accept');
    const stores = payload.sections.stores.data;
    expect(stores.stores).toHaveLength(2);
    expect(stores.unassigned).toMatchObject({ salesCents: 5000, orderCount: 1 });
    const exceptions = payload.sections.exceptions.data;
    expect(exceptions.active[0].key).toBe('payout_failed:all');
    expect(exceptions.active.map((e) => e.key)).toContain('late_orders:7');
    expect(exceptions.active.map((e) => e.key)).toContain('devices_offline:7');
    expect(payload.sections.money.data.failedPayoutCount).toBe(1);
    expect(payload.sections.support.data.openCases).toBe(2);
  });

  test('assigned manager sees only the assigned store, never sibling or null-location data', async () => {
    const payload = await svc.getMerchantHome(db, {
      restaurant: restaurantRow({ effective_role: 'manager', effective_membership_id: 55 }),
      userId: MANAGER_ID, deps,
    });
    expect(payload.scope.mode).toBe('assigned');
    expect(payload.scope.locationIds).toEqual([7]);
    expect(payload.scope.stores.map((s) => s.locationId)).toEqual([7]);
    expect(payload.sections.kpis.data.salesCents).toBe(12900);
    expect(payload.sections.queue.data.lanes.preparing.count).toBe(0);
    expect(payload.sections.inventory.data.totalItems).toBe(1);
    expect(payload.sections.inventory.data.lowStockByLocation).toEqual({ 7: 1 });
    expect(payload.sections.money.status).toBe('forbidden');
    expect(payload.sections.money.data).toBeNull();
    // Escalated case is tied to an Uptown order; the urgent case has no
    // order. Neither may leak into the assigned view.
    expect(payload.sections.support.data.openCases).toBe(0);
    expect(payload.sections.staff.data.activeMembers).toBe(2);
    expect(payload.sections.staff.data.openPosShifts).toBe(1);
    const keys = payload.sections.exceptions.data.active.map((e) => e.key);
    expect(keys).not.toContain('payout_failed:all');
    expect(keys).not.toContain('support_escalated:all');
    expect(keys).toContain('late_orders:7');
  });

  test('employee sections are permission-filtered with null data, not zeros', async () => {
    const payload = await svc.getMerchantHome(db, {
      restaurant: restaurantRow({ effective_role: 'employee', effective_membership_id: 56 }),
      userId: EMPLOYEE_ID, deps,
    });
    for (const name of ['kpis', 'money', 'stores', 'staff', 'setup', 'support']) {
      expect(payload.sections[name].status).toBe('forbidden');
      expect(payload.sections[name].data).toBeNull();
    }
    expect(payload.sections.queue.status).toBe('ok');
    expect(payload.sections.queue.data.lanes.new.orders[0].legalActions
      .map((a) => a.key)).toEqual(['start_preparing', 'mark_ready']);
    expect(payload.sections.truth.status).toBe('ok');
  });

  test('zero-sales store reports null average ticket and null percentages', async () => {
    const payload = await svc.getMerchantHome(db, {
      restaurant: restaurantRow(), userId: OWNER_ID, locationId: 8, deps,
    });
    const kpis = payload.sections.kpis.data;
    expect(kpis.salesCents).toBe(0);
    expect(kpis.avgTicketCents).toBeNull();
    expect(kpis.labor.pct).toBeNull();
    expect(kpis.food.actualPct).toBeNull();
    expect(kpis.excludedByCurrency[0]).toMatchObject({ currencyCode: 'EUR' });
  });

  test('pause requires open-order acknowledgement, enforces, and clears', async () => {
    const restaurant = restaurantRow();
    await expect(svc.setChannelPause(db, {
      restaurant, userId: OWNER_ID, channel: 'online', locationId: 7,
      durationMinutes: 60, reason: 'Short staffed',
    })).rejects.toMatchObject({ code: 'channel_pause_open_orders', status: 409 });

    const pause = await svc.setChannelPause(db, {
      restaurant, userId: OWNER_ID, channel: 'online', locationId: 7,
      durationMinutes: 60, reason: 'Short staffed', acknowledgeOpenOrders: true,
    });
    expect(pause.openOrderCount).toBeGreaterThan(0);
    await expect(svc.assertChannelAccepting(db, {
      restaurant, locationId: 7, channel: 'online',
    })).rejects.toMatchObject({ fields: { source: 'channel_pause' } });
    await expect(svc.assertChannelAccepting(db, {
      restaurant, locationId: 8, channel: 'online',
    })).resolves.toMatchObject({ accepting: true });
    await expect(svc.assertChannelAccepting(db, {
      restaurant, locationId: 7, channel: 'in_store',
    })).resolves.toMatchObject({ accepting: true });

    const payload = await svc.getMerchantHome(db, {
      restaurant, userId: OWNER_ID, locationId: 7, deps,
    });
    expect(payload.sections.truth.data.channels.online.accepting).toBe(false);
    expect(payload.sections.truth.data.channels.online.source).toBe('channel_pause');
    expect(payload.sections.exceptions.data.active.map((e) => e.key))
      .toContain('channel_paused:7:online');

    const cleared = await svc.clearChannelPause(db, {
      restaurant, userId: OWNER_ID, channel: 'online', locationId: 7,
    });
    expect(cleared.cleared).toBe(1);
    await expect(svc.assertChannelAccepting(db, {
      restaurant, locationId: 7, channel: 'online',
    })).resolves.toMatchObject({ accepting: true });
  });

  test('snooze hides the exception until cleared, with reason and expiry recorded', async () => {
    const restaurant = restaurantRow();
    const snooze = await svc.snoozeException(db, {
      restaurant, userId: OWNER_ID, exceptionKey: 'late_orders:7',
      durationMinutes: 120, reason: 'Driver already dispatched',
    });
    expect(snooze.locationId).toBe(7);
    let payload = await svc.getMerchantHome(db, {
      restaurant, userId: OWNER_ID, deps,
    });
    expect(payload.sections.exceptions.data.active.map((e) => e.key))
      .not.toContain('late_orders:7');
    expect(payload.sections.exceptions.data.snoozed.map((e) => e.key))
      .toContain('late_orders:7');
    expect(payload.sections.exceptions.data.snoozed[0].snooze.reason)
      .toBe('Driver already dispatched');

    await svc.clearExceptionSnooze(db, {
      restaurant, userId: OWNER_ID, exceptionKey: 'late_orders:7',
    });
    payload = await svc.getMerchantHome(db, { restaurant, userId: OWNER_ID, deps });
    expect(payload.sections.exceptions.data.active.map((e) => e.key))
      .toContain('late_orders:7');
  });

  test('a failing section degrades to unavailable without false zeros', async () => {
    await db.query('ALTER TABLE restaurant_payouts RENAME COLUMN status TO status_broken');
    const payload = await svc.getMerchantHome(db, {
      restaurant: restaurantRow(), userId: OWNER_ID, deps,
    });
    expect(payload.sections.money.status).toBe('unavailable');
    expect(payload.sections.money.data).toBeNull();
    expect(payload.sections.kpis.status).toBe('ok');
    expect(payload.sections.exceptions.status).toBe('ok');
    expect(payload.sections.exceptions.data.active.map((e) => e.key))
      .not.toContain('payout_failed:all');
  });
});
