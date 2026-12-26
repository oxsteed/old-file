'use strict';
// G8 slice S2 (findings 4-7, 9-12): ops read gates, menu history scope,
// downtime payload, escalation to nobody, locale price parse, dead panel
// routes, report labels/scope. Unit-level with mocked pool/access; the DB
// suite (group8Restaurant.db.test.js) covers the live paths.
const fs = require('fs');
const path = require('path');

const mockQuery = jest.fn();
jest.mock('../db', () => ({ query: (...a) => mockQuery(...a) }));
jest.mock('../utils/transaction', () => ({ withTransaction: async (pool, fn) => fn({ query: (...a) => mockQuery(...a) }) }));
jest.mock('../services/scopeModel', () => ({ resolveRestaurantAccess: jest.fn() }));
jest.mock('../services/restaurantLocationAccessService', () => ({ assertLocationAccess: jest.fn().mockResolvedValue(undefined) }));

const mockStoreManagers = jest.fn();
const mockNotify = jest.fn().mockResolvedValue(true);
jest.mock('../services/restaurantPersona/access', () => {
  const fail = (status, code, message) => { const e = new Error(message || code); e.status = status; e.statusCode = status; e.code = code; throw e; };
  const invalid = (field) => fail(400, 'validation_failed', field ? `Invalid ${field}` : 'Invalid input');
  const posInt = (v, field) => { const n = Number(v); if (!Number.isSafeInteger(n) || n <= 0) invalid(field); return n; };
  const optInt = (v, field, { min = 0, max = 1e9 } = {}) => { if (v == null || v === '') return null; const n = Number(v); if (!Number.isSafeInteger(n) || n < min || n > max) invalid(field); return n; };
  const str = (v, max, { required = true } = {}) => {
    if (v == null || v === '') { if (required) invalid(); return null; }
    if (typeof v !== 'string') invalid();
    const s = v.trim(); if (!s && required) invalid(); if (s.length > max) invalid();
    return s || null;
  };
  const oneOf = (v, list, field, dflt) => { if (v == null || v === '') { if (dflt !== undefined) return dflt; invalid(field); } if (!list.includes(v)) invalid(field); return v; };
  const iso = (v, field) => { if (typeof v !== 'string' || !Number.isFinite(Date.parse(v))) invalid(field); return new Date(v).toISOString(); };
  const can = (c, code) => c.role === 'owner' || c.perms.has('*') || c.perms.has(code);
  const need = (c, code) => { if (!can(c, code)) fail(403, 'permission_required', `Requires ${code}`); };
  return {
    fail, invalid, posInt, optInt, str, oneOf, iso, can, need,
    storeIds: (c) => (c.scope.mode === 'assigned' ? c.scope.location_ids : null),
    location: async (c, locationId) => ({ id: posInt(locationId, 'location_id'), name: 'Main', timezone: 'UTC' }),
    order: async (c, orderId) => ({ id: posInt(orderId, 'order_id'), location_id: 10, queue_number: 7, customer_id: null, status: 'accepted' }),
    storeManagers: (...a) => mockStoreManagers(...a),
    notify: (...a) => mockNotify(...a),
  };
});

const ops = require('../services/restaurantPersona/ownerService');
const team = require('../services/restaurantPersona/teamService');

const MANAGER_PERMS = ['business.manage_locations', 'business.manage_hours', 'menu.view', 'menu.manage', 'orders.view', 'orders.manage', 'kitchen.view', 'kitchen.update', 'analytics.view_ops', 'runner.update'];
const ctx = (perms, extra = {}) => ({
  userId: 'user-1', restaurantId: 5, restaurant: { business_id: 9 },
  role: 'manager', perms: new Set(perms), scope: { mode: 'all', location_ids: [] }, ...extra,
});
const member = () => ctx([], { role: 'employee' });
const manager = () => ctx(MANAGER_PERMS);

beforeEach(() => {
  mockQuery.mockReset();
  mockStoreManagers.mockReset().mockResolvedValue(['user-1']);
  mockNotify.mockClear();
  mockQuery.mockResolvedValue({ rows: [{ tz: 'UTC', d: '2026-12-13', currency_code: 'EUR' }], rowCount: 0 });
});

describe('finding 6: ops reads are permission gated', () => {
  const reads = [
    ['readiness', (c) => ops.readiness(c, 10)],
    ['opsSettings', (c) => ops.opsSettings(c, 10)],
    ['specialHours', (c) => ops.specialHours(c, 10)],
    ['scheduledChanges', (c) => ops.scheduledChanges(c)],
    ['menuHistory', (c) => ops.menuHistory(c, {})],
    ['unclaimed', (c) => ops.unclaimed(c, {})],
    ['downtimeList', (c) => ops.downtimeList(c, {})],
    ['transfers', (c) => ops.transfers(c)],
    ['currentClosure', (c) => ops.currentClosure(c, 10)],
    ['kitchenTickets', (c) => ops.kitchenTickets(c, { location_id: 10 })],
    ['prepTrends', (c) => ops.prepTrends(c, {})],
    ['unavailability', (c) => ops.unavailability(c, {})],
    ['peakLoad', (c) => ops.peakLoad(c, {})],
    ['repeatIssues', (c) => ops.repeatIssues(c, {})],
    ['capacityForecast', (c) => ops.capacityForecast(c, { location_id: 10 })],
  ];
  test.each(reads)('%s denies a member with no permissions before querying', async (name, call) => {
    await expect(call(member())).rejects.toMatchObject({ status: 403, code: 'permission_required' });
    expect(mockQuery).not.toHaveBeenCalled();
  });
  test.each(reads)('%s allows a manager with role-default permissions', async (name, call) => {
    await expect(call(manager())).resolves.toBeDefined();
  });
  test('unclaimed payload no longer selects the pickup contact phone', async () => {
    await ops.unclaimed(manager(), {});
    const sql = mockQuery.mock.calls.map((c) => String(c[0])).join('\n');
    expect(sql).not.toContain('pickup_contact_phone');
  });
});

describe('finding 4: menu history includes restaurant-wide rows', () => {
  test('location filter matches NULL location_id rows', async () => {
    await ops.menuHistory(manager(), { location_id: 10 });
    const sql = String(mockQuery.mock.calls[0][0]);
    expect(sql).toMatch(/h\.location_id IS NULL OR h\.location_id=\$3/);
  });
});

describe('findings 11/12: report scope and location names', () => {
  test('unavailability HAVING EXISTS is store scoped', async () => {
    await ops.unavailability(manager(), {});
    const sql = String(mockQuery.mock.calls[0][0]);
    const having = sql.slice(sql.indexOf('HAVING'));
    expect(having).toContain('o.restaurant_id=i.restaurant_id');
    expect(having).toMatch(/\$3::bigint\[\] IS NULL OR o\.location_id = ANY\(\$3\)/);
  });
  test('prep trends by_location carries the location name', async () => {
    await ops.prepTrends(manager(), {});
    const sqls = mockQuery.mock.calls.map((c) => String(c[0]));
    expect(sqls.some((s) => s.includes('location_name') && s.includes('restaurant_locations'))).toBe(true);
  });
  test('downtime list returns stations for the picker', async () => {
    mockQuery.mockImplementation(async (sql) => (
      String(sql).includes('restaurant_kitchen_stations')
        ? { rows: [{ id: 3, name: 'Fryer station', location_id: 10 }], rowCount: 1 }
        : { rows: [], rowCount: 0 }
    ));
    const out = await ops.downtimeList(manager(), { location_id: 10 });
    expect(out.stations).toEqual([{ id: 3, name: 'Fryer station', location_id: 10 }]);
  });
});

describe('finding 9: locale-aware import price parse and currency', () => {
  test.each([
    ['12,50', 12.5], ['12.50', 12.5], ['1.234,56', 1234.56], ['1,234.56', 1234.56],
    ['1 234,56', 1234.56], ['$12.50', 12.5], ['12,50 €', 12.5], ['0,50', 0.5],
    ['1234,56', 1234.56], ['9', 9], [3.5, 3.5],
  ])('parses %s as %s', (input, expected) => {
    expect(ops.parseMenuPrice(input)).toBeCloseTo(expected, 6);
  });
  test.each(['1,234', '1.234', 'abc', '', '-5', '12,34,56', '1.23.45', null, undefined])(
    'rejects ambiguous or invalid %s', (input) => {
      expect(ops.parseMenuPrice(input)).toBeNull();
    });
  test('import dry run prices decimal commas and reports restaurant currency', async () => {
    mockQuery.mockImplementation(async (sql) => {
      const s = String(sql);
      if (s.includes('currency_code FROM food_restaurants')) return { rows: [{ currency_code: 'EUR' }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });
    const out = await ops.importMenu(manager(), { csv: 'name,price\nSoup,"12,50"\nSteak,"1.234,56"' });
    expect(out.currency_code).toBe('EUR');
    expect(out.rows.map((r) => r.price_cents)).toEqual([1250, 123456]);
    expect(out.create).toBe(2);
  });
  test('import create stamps the restaurant currency, never a USD fallback', async () => {
    const inserts = [];
    mockQuery.mockImplementation(async (sql, args) => {
      const s = String(sql);
      if (s.includes('currency_code FROM food_restaurants')) return { rows: [{ currency_code: 'EUR' }], rowCount: 1 };
      if (s.includes('INSERT INTO food_menu_items')) { inserts.push(args); return { rows: [], rowCount: 1 }; }
      return { rows: [], rowCount: 0 };
    });
    const out = await ops.importMenu(manager(), { csv: 'name,price\nSoup,"12,50"', dry_run: false });
    expect(out.created).toBe(1);
    expect(inserts[0]).toContain('EUR');
    expect(inserts[0]).not.toContain('USD');
  });
});

describe('finding 7: escalation never stamps escalated-to-nobody', () => {
  test('escalateIssue refuses when the caller is the only manager', async () => {
    mockStoreManagers.mockResolvedValue(['user-1']);
    mockQuery.mockImplementation(async (sql) => {
      const s = String(sql);
      if (s.includes('FROM restaurant_order_issues')) return { rows: [{ id: 4, status: 'open', location_id: 10, order_id: 8 }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });
    await expect(team.escalateIssue(manager(), 4)).rejects.toMatchObject({ status: 409, code: 'no_escalation_target' });
    expect(mockQuery.mock.calls.some((c) => String(c[0]).includes("status='escalated'"))).toBe(false);
    expect(mockNotify).not.toHaveBeenCalled();
  });
  test('escalateIssue notifies the other manager', async () => {
    mockStoreManagers.mockResolvedValue(['user-1', 'boss-2']);
    mockQuery.mockImplementation(async (sql, args) => {
      const s = String(sql);
      if (s.includes('FROM restaurant_order_issues')) return { rows: [{ id: 4, status: 'open', location_id: 10, order_id: 8 }], rowCount: 1 };
      if (s.includes("status='escalated'")) return { rows: [{ id: 4, status: 'escalated', escalated_to: args[1], order_id: 8 }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });
    const out = await team.escalateIssue(manager(), 4);
    expect(out.escalated_to).toBe('boss-2');
    expect(mockNotify).toHaveBeenCalledWith('boss-2', 'restaurant_order_issue_escalated', expect.anything(), expect.anything(), expect.anything());
  });
  test('wrong_order stays open when there is no other manager', async () => {
    mockStoreManagers.mockResolvedValue(['user-1']);
    let inserted;
    mockQuery.mockImplementation(async (sql, args) => {
      const s = String(sql);
      if (s.includes('substitution_policy')) return { rows: [{ substitution_policy: 'contact_customer' }], rowCount: 1 };
      if (s.includes('INSERT INTO restaurant_order_issues')) {
        inserted = args;
        return { rows: [{ id: 9, kind: 'wrong_order', status: args[8], escalated_to: args[9] }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    });
    const out = await team.reportIssue(manager(), 8, { kind: 'wrong_order', detail: 'wrong bag' });
    expect(inserted[8]).toBe('open');
    expect(out.escalated_to).toBeNull();
    expect(mockNotify).not.toHaveBeenCalled();
  });
});

describe('findings 5/10/11: ops panel wiring contract', () => {
  const panel = fs.readFileSync(path.join(__dirname, '../../client/src/components/businessHub/g56/RestaurantOpsPanel.jsx'), 'utf8');
  test('panel calls the real ops routes (no dead route family)', () => {
    for (const dead of ['menu/scheduled-changes', 'reports/unclaimed', 'reports/cancellations', 'locations/${locationId}/special-hours/${row.id}']) {
      expect(panel).not.toContain(dead);
    }
    expect(panel).toContain('${base}/menu/scheduled`');
    expect(panel).toContain("send('delete', `${base}/menu/scheduled/${c.id}`)");
    expect(panel).toContain('${base}/unclaimed-pickups`');
    expect(panel).toContain('${base}/cancellations`');
    expect(panel).toContain('${base}/cancellations/${o.id}/follow-up`');
    expect(panel).toContain("send('put', `${base}/locations/${locationId}/special-hours`");
    expect(panel).toContain("send('delete', `${base}/special-hours/${row.id}`)");
    expect(panel).toContain('/food/restaurants/${restaurantId}/locations`');
  });
  test('downtime form sends affected items and station; restore sends real checks', () => {
    expect(panel).toContain('affected_item_ids');
    expect(panel).toContain('station_id');
    expect(panel).toContain('{ checks }');
    expect(panel).not.toContain('cleaned: true, tested: true, temperature_ok: true');
  });
  test('scheduled change form is an item picker, not a raw id input', () => {
    expect(panel).not.toContain("tr('menuItemId')");
    expect(panel).toContain('/food/restaurants/${restaurantId}/menu/manage`');
  });
  test('panel formats money with currency and labels late deliveries honestly', () => {
    expect(panel).not.toContain('$${(');
    // The exact minor-unit formatter replaces the legacy two-decimal moneyFmt.
    // Both stored item denomination and authoritative preview denomination
    // must be passed to it; unknown currency must remain unknown, not USD.
    expect(panel).toContain("import {moneyMinor} from '../../../lib/moneyExact'");
    expect(panel).toContain('isValidCurrencyCode(currency)?moneyMinor(value,currency,');
    expect(panel).toContain('exactPrice(c.price_cents,menuItems.allItems.find(item=>String(item.id)===String(c.menu_item_id))?.currency_code)');
    expect(panel).toContain('exactPrice(row.price_cents, preview.currency_code)');
    expect(panel).toContain("tr('lateDeliveries')");
    expect(panel).toContain('times_unavailable');
    expect(panel).toContain('location_name ||');
  });
});
