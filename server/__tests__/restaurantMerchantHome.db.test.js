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
    'support.view', 'support.manage', 'pos.use', 'pos.manage', 'payroll.view',
    'inventory.manage', 'display.manage'],
  manager: ['orders.view', 'orders.manage', 'kitchen.view', 'kitchen.update',
    'inventory.view', 'settings.view', 'settings.manage', 'restaurant.manage',
    'analytics.view_financial', 'payments.view', 'payouts.view', 'team.view',
    'support.view', 'support.manage', 'pos.use', 'pos.manage',
    'inventory.manage', 'display.manage'],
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
        promised_at TIMESTAMPTZ, scheduled_for TIMESTAMPTZ, ready_at TIMESTAMPTZ, handed_off_at TIMESTAMPTZ,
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

      CREATE TEMP TABLE restaurant_runner_tasks (food_order_id BIGINT, restaurant_id BIGINT, location_id BIGINT,
        task_type TEXT, assigned_to UUID, status TEXT);
      CREATE TEMP TABLE delivery_source_bindings (delivery_job_id BIGINT,source_type TEXT,source_id BIGINT,leg TEXT);
      CREATE TEMP TABLE delivery_jobs (id BIGINT,helper_user_id UUID,internal_driver_user_id UUID,status TEXT);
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

  test('fix round: snooze authorization is per-domain with a generated key', async () => {
    const restaurant = restaurantRow();
    // Owner can snooze the generated critical payout exception.
    const ok = await svc.authorizeExceptionSnooze(db, {
      restaurant, userId: OWNER_ID, exceptionKey: 'payout_failed:all', deps,
    });
    expect(ok.parsed.kind).toBe('payout_failed');
    // Unknown kind / bad channel / foreign store are rejected before
    // any write, and a non-generated key is not snoozable.
    await expect(svc.authorizeExceptionSnooze(db, {
      restaurant, userId: OWNER_ID, exceptionKey: 'bogus_kind:7', deps,
    })).rejects.toMatchObject({ code: 'validation_failed' });
    await expect(svc.authorizeExceptionSnooze(db, {
      restaurant, userId: OWNER_ID, exceptionKey: 'channel_paused:7:bogus', deps,
    })).rejects.toMatchObject({ code: 'validation_failed' });
    await expect(svc.authorizeExceptionSnooze(db, {
      restaurant, userId: OWNER_ID, exceptionKey: 'late_orders:999', deps,
    })).rejects.toMatchObject({ code: 'location_not_found' });
    await expect(svc.authorizeExceptionSnooze(db, {
      restaurant, userId: OWNER_ID, exceptionKey: 'late_orders:8', deps,
    })).rejects.toMatchObject({ code: 'exception_not_found' });
    // Employee has orders.view but not orders.manage: no snooze.
    await expect(svc.authorizeExceptionSnooze(db, {
      restaurant: restaurantRow({ effective_role: 'employee', effective_membership_id: 56 }),
      userId: EMPLOYEE_ID, exceptionKey: 'late_orders:7', deps,
    })).rejects.toMatchObject({ code: 'forbidden' });
    // Assigned manager cannot snooze a sibling store or a wide key.
    const manager = restaurantRow({ effective_role: 'manager', effective_membership_id: 55 });
    await expect(svc.authorizeExceptionSnooze(db, {
      restaurant: manager, userId: MANAGER_ID, exceptionKey: 'payout_failed:all', deps,
    })).rejects.toMatchObject({ code: 'location_scope_forbidden' });
    const managerOk = await svc.authorizeExceptionSnooze(db, {
      restaurant: manager, userId: MANAGER_ID, exceptionKey: 'late_orders:7', deps,
    });
    expect(managerOk.parsed.locationId).toBe(7);
  });

  test('fix round: pause and snooze supersede preserves history rows', async () => {
    const restaurant = restaurantRow();
    const first = await svc.setChannelPause(db, {
      restaurant, userId: OWNER_ID, channel: 'online', locationId: 8,
      durationMinutes: 60, reason: 'First reason', acknowledgeOpenOrders: true,
    });
    const second = await svc.setChannelPause(db, {
      restaurant, userId: OWNER_ID, channel: 'online', locationId: 8,
      durationMinutes: 120, reason: 'Second reason', acknowledgeOpenOrders: true,
    });
    expect(second.previous).toMatchObject({ id: first.id, reason: 'First reason' });
    const { rows: pauseRows } = await db.query(
      'SELECT reason, cleared_at FROM restaurant_channel_pauses ORDER BY id'
    );
    expect(pauseRows).toHaveLength(2);
    expect(pauseRows[0].reason).toBe('First reason');
    expect(pauseRows[0].cleared_at).not.toBeNull();
    expect(pauseRows[1].cleared_at).toBeNull();
    const cleared = await svc.clearChannelPause(db, {
      restaurant, userId: OWNER_ID, channel: 'online', locationId: 8,
    });
    expect(cleared).toMatchObject({ cleared: 1 });
    expect(cleared.previous).toMatchObject({ reason: 'Second reason' });

    const snooze1 = await svc.snoozeException(db, {
      restaurant, userId: OWNER_ID, exceptionKey: 'late_orders:7',
      durationMinutes: 60, reason: 'First snooze',
    });
    const snooze2 = await svc.snoozeException(db, {
      restaurant, userId: OWNER_ID, exceptionKey: 'late_orders:7',
      durationMinutes: 120, reason: 'Second snooze',
    });
    expect(snooze2.previous).toMatchObject({ id: snooze1.id, reason: 'First snooze' });
    const { rows: snoozeRows } = await db.query(
      'SELECT reason, cleared_at FROM restaurant_exception_snoozes ORDER BY id'
    );
    expect(snoozeRows.map((row) => row.reason)).toEqual(['First snooze', 'Second snooze']);
    expect(snoozeRows[0].cleared_at).not.toBeNull();
  });

  test('fix round: marketplace pause acknowledgement counts ready orders', async () => {
    await db.query(
      `INSERT INTO restaurant_delivery_marketplace_orders
         (integration_id, restaurant_id, location_id, external_order_id, status, total_cents)
       VALUES (1, 3, 7, 'ext-ready', 'ready', 900)`
    );
    await expect(svc.setChannelPause(db, {
      restaurant: restaurantRow(), userId: OWNER_ID, channel: 'marketplace',
      locationId: 7, durationMinutes: 60, reason: 'No drivers',
    })).rejects.toMatchObject({
      code: 'channel_pause_open_orders',
      fields: { openOrderCount: 2 },
    });
  });

  test('fix round: store currency, partial labor, scoped exception keys', async () => {
    await db.query("UPDATE restaurant_locations SET currency_code = 'EUR' WHERE id = 8");
    const payload = await svc.getMerchantHome(db, {
      restaurant: restaurantRow(), userId: OWNER_ID, locationId: 8,
      deps: {
        ...deps,
        computeLabor: async () => ({
          labor_cost_cents: 3000, total_hours: 5, overtime_hours: 0,
          currency: 'USD', missing_wage_user_ids: ['user-1'],
        }),
      },
    });
    const kpis = payload.sections.kpis.data;
    expect(kpis.currencyCode).toBe('EUR');
    expect(kpis.salesCents).toBe(20000);
    // Labor priced in USD against EUR sales: no fabricated percentage.
    expect(kpis.labor.pct).toBeNull();
    expect(kpis.labor.partial).toBe(true);
    expect(kpis.labor.partialReasons).toEqual(
      expect.arrayContaining(['missing_wages', 'currency_mismatch'])
    );
    const stores = payload.sections.stores.data.stores;
    expect(stores[0]).toMatchObject({ locationId: 8, currencyCode: 'EUR', salesCents: 20000 });

    const all = await svc.getMerchantHome(db, {
      restaurant: restaurantRow(), userId: OWNER_ID, deps,
    });
    const keys = all.sections.exceptions.data.active.map((entry) => entry.key);
    expect(keys).toContain('ready_orders_waiting:7');
    expect(keys).toContain('kitchen_problem_items:8');
    expect(keys).toContain('out_of_stock:unassigned');
    expect(keys).toContain('marketplace_integration_error:8');
    expect(keys).not.toContain('ready_orders_waiting:all');
    expect(all.sections.exceptions.data.uncheckedDomains).toEqual([]);
    expect(all.sections.exceptions.data.allClear).toBe(false);
    const uptown = all.sections.stores.data.stores.find((store) => store.locationId === 8);
    expect(uptown).toMatchObject({ currencyCode: 'EUR', salesCents: 20000 });
  });

  test('ready delivery remains late until same-store runner accepts responsibility', async () => {
    await db.query(`INSERT INTO food_orders (restaurant_id,business_id,location_id,status,payment_status,order_source,fulfillment_type,total_cents,queue_number,ready_at,promised_at)
      VALUES (3,42,7,'ready','paid','web','delivery',900,80,NOW()-INTERVAL '20 min',NOW()-INTERVAL '10 min'),
             (3,42,8,'ready','paid','web','delivery',900,81,NOW()-INTERVAL '20 min',NOW()-INTERVAL '10 min')`);
    const manager = restaurantRow({ effective_role: 'manager', effective_membership_id: 55 });
    const before = await svc.getMerchantHome(db, {restaurant:manager,userId:MANAGER_ID,deps});
    expect(before.sections.queue.data.lanes.ready.orders.find(o=>o.queueNumber===80)).toMatchObject({late:true});
    expect(before.sections.queue.data.lanes.ready.orders.some(o=>o.queueNumber===81)).toBe(false);
    await db.query(`INSERT INTO restaurant_runner_tasks
      SELECT id,restaurant_id,location_id,'Delivery','${EMPLOYEE_ID}','Assigned' FROM food_orders WHERE queue_number=80`);
    const after=await svc.getMerchantHome(db,{restaurant:manager,userId:MANAGER_ID,deps});
    expect(after.sections.queue.data.lanes.ready.orders.find(o=>o.queueNumber===80)).toMatchObject({late:false});
    await db.query("DELETE FROM restaurant_runner_tasks WHERE task_type='Delivery'");
    await db.query(`INSERT INTO delivery_source_bindings SELECT 90,'restaurant_order',id,'dispatch' FROM food_orders WHERE queue_number=80`);
    await db.query("INSERT INTO delivery_jobs VALUES(90,NULL,NULL,'posted')");
    const pending=await svc.getMerchantHome(db,{restaurant:manager,userId:MANAGER_ID,deps});
    expect(pending.sections.queue.data.lanes.ready.orders.find(o=>o.queueNumber===80)).toMatchObject({late:true});
    await db.query(`UPDATE delivery_jobs SET status='assigned',helper_user_id='${EMPLOYEE_ID}' WHERE id=90`);
    const courier=await svc.getMerchantHome(db,{restaurant:manager,userId:MANAGER_ID,deps});
    expect(courier.sections.queue.data.lanes.ready.orders.find(o=>o.queueNumber===80)).toMatchObject({late:false});
  });

  test('fix round: assigned single store prices in its currency; staff/setup store scope', async () => {
    await db.query("UPDATE restaurant_locations SET currency_code = 'EUR' WHERE id = 8");
    await db.query(
      'UPDATE restaurant_location_memberships SET location_id = 8 WHERE id = 1'
    );
    const assigned = await svc.getMerchantHome(db, {
      restaurant: restaurantRow({ effective_role: 'manager', effective_membership_id: 55 }),
      userId: MANAGER_ID, deps,
    });
    expect(assigned.sections.kpis.data.currencyCode).toBe('EUR');
    expect(assigned.sections.kpis.data.salesCents).toBe(20000);

    // Staff in one-store view: assigned-to-store plus all-store members.
    await db.query(
      `INSERT INTO business_members VALUES (57, 42, '${OWNER_ID}', 'manager', 'active')`
    );
    const storeView = await svc.getMerchantHome(db, {
      restaurant: restaurantRow(), userId: OWNER_ID, locationId: 7, deps,
    });
    // Employee is assigned to store 7 and the owner is all-store; the
    // manager moved to store 8 above and must not count here.
    expect(storeView.sections.staff.data.activeMembers).toBe(2);
    const otherStore = await svc.getMerchantHome(db, {
      restaurant: restaurantRow(), userId: OWNER_ID, locationId: 8, deps,
    });
    expect(otherStore.sections.staff.data.activeMembers).toBe(2);
    // Setup inventory is scoped to the viewed store.
    await db.query('DELETE FROM restaurant_inventory_items WHERE location_id = 7');
    const storeSetup = await svc.getMerchantHome(db, {
      restaurant: restaurantRow(), userId: OWNER_ID, locationId: 7, deps,
    });
    const inventoryItem = storeSetup.sections.setup.data.items
      .find((item) => item.key === 'inventory_started');
    expect(inventoryItem.done).toBe(false);
    const menuItem = storeSetup.sections.setup.data.items
      .find((item) => item.key === 'menu_published');
    expect(menuItem.scope).toBe('restaurant');
  });

  test('fix round: archived assigned store is honestly unavailable; unchecked domains named', async () => {
    await db.query("UPDATE restaurant_locations SET status = 'archived' WHERE id = 7");
    const assigned = await svc.getMerchantHome(db, {
      restaurant: restaurantRow({ effective_role: 'manager', effective_membership_id: 55 }),
      userId: MANAGER_ID, deps,
    });
    expect(assigned.scope.archivedStoreIds).toEqual([7]);
    expect(assigned.scope.allScopedArchived).toBe(true);
    expect(assigned.scope.stores.map((store) => store.status)).toEqual(['archived']);
    expect(assigned.sections.truth.data.channels.online)
      .toMatchObject({ accepting: false, source: 'store_inactive' });
    const owner = await svc.getMerchantHome(db, {
      restaurant: restaurantRow(), userId: OWNER_ID, deps,
    });
    expect(owner.scope.stores.map((store) => store.locationId)).toEqual([8]);

    const employee = await svc.getMerchantHome(db, {
      restaurant: restaurantRow({ effective_role: 'employee', effective_membership_id: 56 }),
      userId: EMPLOYEE_ID, deps,
    });
    expect(employee.sections.exceptions.data.uncheckedDomains)
      .toEqual(expect.arrayContaining(['money', 'setup', 'support']));
    expect(employee.sections.exceptions.data.allClear).toBe(false);
    expect(employee.sections.exceptions.data.partial).toBe(true);
  });

  test('fix round: truth folds restaurant status and hours', async () => {
    const suspended = await svc.getMerchantHome(db, {
      restaurant: restaurantRow({ status: 'suspended' }), userId: OWNER_ID, deps,
    });
    for (const channel of ['online', 'in_store', 'marketplace']) {
      expect(suspended.sections.truth.data.channels[channel])
        .toMatchObject({ accepting: false, source: 'restaurant_not_active' });
    }
    const closed = await svc.getMerchantHome(db, {
      restaurant: restaurantRow({
        operating_hours: { weekly: { mon: { open: '09:00', close: '17:00' } } },
      }),
      userId: OWNER_ID,
      now: new Date('2026-12-20T17:00:00Z'),
      deps,
    });
    expect(closed.sections.truth.data.channels.online)
      .toMatchObject({ accepting: false, source: 'hours_closed' });
    expect(closed.sections.truth.data.channels.in_store)
      .toMatchObject({ accepting: true, anyHoursOpen: false });
  });

  test('round2 M1: labor window mismatch is partial for day-start and store timezone', async () => {
    await db.query('UPDATE restaurant_locations SET day_start_hour = 4 WHERE id = 7');
    const shifted = await svc.getMerchantHome(db, {
      restaurant: restaurantRow(), userId: OWNER_ID, locationId: 7, deps,
    });
    expect(shifted.sections.kpis.data.labor.partial).toBe(true);
    expect(shifted.sections.kpis.data.labor.partialReasons).toContain('window_mismatch');
    // Food cost takes the store day-start, so it stays aligned here.
    expect(shifted.sections.kpis.data.food.partialReasons || [])
      .not.toContain('window_mismatch');

    await db.query(
      "UPDATE restaurant_locations SET day_start_hour = 0, timezone = 'America/Chicago' WHERE id = 7"
    );
    const rezoned = await svc.getMerchantHome(db, {
      restaurant: restaurantRow(), userId: OWNER_ID, locationId: 7, deps,
    });
    expect(rezoned.sections.kpis.data.labor.partialReasons).toContain('window_mismatch');
  });

  test('round2 M4: snooze auth collects past the cap and past section gates', async () => {
    // 30 extra stores each with a low-stock exception: the ranked
    // display cap is 25, so some generated keys are never shown.
    await db.query(`
      INSERT INTO restaurant_locations (id, restaurant_id, name)
      SELECT 100 + g, 3, 'Store ' || g FROM generate_series(1, 30) AS g;
      INSERT INTO restaurant_inventory_items (restaurant_id, location_id, name, quantity, reorder_point)
      SELECT 3, 100 + g, 'Item ' || g, 1, 10 FROM generate_series(1, 30) AS g;
    `);
    const payload = await svc.getMerchantHome(db, {
      restaurant: restaurantRow(), userId: OWNER_ID, deps,
    });
    const exceptions = payload.sections.exceptions.data;
    expect(exceptions.truncated).toBe(true);
    expect(exceptions.active).toHaveLength(25);
    expect(exceptions.generatedKeys).toBeUndefined();
    const shown = new Set(exceptions.active.map((entry) => entry.key));
    const hiddenKey = Array.from({ length: 30 }, (_, i) => `low_stock:${101 + i}`)
      .find((key) => !shown.has(key));
    expect(hiddenKey).toBeDefined();
    await expect(svc.authorizeExceptionSnooze(db, {
      restaurant: restaurantRow(), userId: OWNER_ID, exceptionKey: hiddenKey, deps,
    })).resolves.toMatchObject({ parsed: { key: hiddenKey } });

    // Domain permission without the section view gate still authorizes:
    // inventory.manage alone (no inventory.view) can snooze low stock.
    const domainOnlyDeps = {
      ...deps,
      getRestaurantPermissions: async () => new Set(['inventory.manage']),
    };
    await expect(svc.authorizeExceptionSnooze(db, {
      restaurant: restaurantRow(), userId: OWNER_ID,
      exceptionKey: 'low_stock:7', deps: domainOnlyDeps,
    })).resolves.toMatchObject({ parsed: { key: 'low_stock:7' } });
    // And a caller without the domain permission still cannot.
    await expect(svc.authorizeExceptionSnooze(db, {
      restaurant: restaurantRow(), userId: OWNER_ID,
      exceptionKey: 'low_stock:7',
      deps: { ...deps, getRestaurantPermissions: async () => new Set(['inventory.view']) },
    })).rejects.toMatchObject({ code: 'forbidden' });
  });

  test('round2 L2: archived store rows in the aggregate are labeled', async () => {
    await db.query(`
      INSERT INTO restaurant_locations (id, restaurant_id, name, status)
      VALUES (9, 3, 'Old Store', 'archived');
      INSERT INTO food_orders (restaurant_id, business_id, location_id, status, payment_status, order_source, total_cents, queue_number)
      VALUES (3, 42, 9, 'completed', 'paid', 'mobile', 7000, 99);
    `);
    const payload = await svc.getMerchantHome(db, {
      restaurant: restaurantRow(), userId: OWNER_ID, deps,
    });
    expect(payload.scope.archivedStoreIds).toEqual([9]);
    expect(payload.scope.aggregateIncludesArchived).toBe(true);
    expect(payload.scope.stores.map((store) => store.locationId)).toEqual([7, 8]);
    // Labeled, not excluded: base USD sales 17900 (incl. open paid
    // orders) + archived 7000.
    expect(payload.sections.kpis.data.salesCents).toBe(24900);
  });
});
