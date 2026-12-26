'use strict';

// Public browse only. Default tests capture the real SQL/parameters via the
// repository pg mock. Optional actual SQL runs in an in-memory PGlite WASM
// instance (never a PostgreSQL socket/URL or production fixture).
process.env.ACCESS_TOOL_OWNER_ENFORCEMENT = 'enforce';
const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');

jest.mock('../middleware/auth', () => ({
  authenticate: (_req, _res, next) => next(),
}));
jest.mock('../middleware/upload', () => ({
  single: () => (_req, _res, next) => next(),
  array: () => (_req, _res, next) => next(),
}));
jest.mock('../middleware/validateFileUpload', () => (_req, _res, next) => next());
jest.mock('../utils/toolRentalNotifications', () => ({
  notifyRental: jest.fn().mockResolvedValue(undefined),
}));

const routes = require('../routes/toolRentals');
const app = express();
app.use('/api/tool-rentals', routes);
app.use(require('../middleware/errorHandler').errorHandler);
const browse = query => request(app).get('/api/tool-rentals/browse').query(query);
const calendar = id => request(app).get(`/api/tool-rentals/${id}/availability`);
const day = offset => {
  const date = new Date();
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
};
const readSql = () => mockQuery.mock.calls.find(([sql]) => /FROM tool_rentals t\s+JOIN users/.test(sql));
const expireCalls = () => mockQuery.mock.calls.filter(([sql]) => /UPDATE tool_rentals_bookings b/.test(sql));
const { notifyRental } = require('../utils/toolRentalNotifications');

beforeEach(() => {
  resetMocks();
  notifyRental.mockClear();
});

function configureMock() {
  mockQuery.mockImplementation(async sql => {
    if (/information_schema\.columns/.test(sql) && /tool_rentals/.test(sql)) {
      return { rows: ['avg_rating', 'review_count', 'moderation_hold', 'location_lat', 'location_lng'].map(column_name => ({ column_name })) };
    }
    return { rows: [] };
  });
}

describe('browse availability SQL and wire contract', () => {
  test('absent and false keep listing-only calendar behavior while retaining public gates', async () => {
    configureMock();
    await browse({}).expect(200);
    const [sql, params] = readSql();
    expect(sql).not.toContain('b.end_date < CURRENT_DATE');
    expect(sql).not.toContain('tool_rental_maintenance_events');
    expect(sql).toMatch(/t\.is_available = \$1/);
    expect(sql).toMatch(/AND NOT t\.moderation_hold/);
    expect(sql).toContain('tool_owner.list_equipment');
    expect(sql).toContain('owner_payment_methods');
    expect(sql).toContain('tool_rental_damage_claims');
    expect(sql).toContain('equipment_missing_accessories');
    expect(sql).toContain('u.email_verified = TRUE');
    expect(sql).toContain('u.onboarding_completed = TRUE');
    expect(params).toEqual([true, 30, 0]);
    expect(expireCalls()).toHaveLength(0);
    mockQuery.mockClear();
    await browse({ availableNow: 'false' }).expect(200);
    expect(readSql()).toEqual([sql, params]);
    expect(expireCalls()).toHaveLength(0);
  });

  test('availableNow checks inclusive current day, overdue paid, and scheduled maintenance; no changed parameters', async () => {
    configureMock();
    await browse({ availableNow: true, limit: 10, offset: 20 }).expect(200);
    const [sql, params] = readSql();
    expect(sql).toContain("b.status = 'payment_confirmed'");
    expect(sql).toContain('b.end_date < CURRENT_DATE');
    expect(sql).toContain("b.status IN ('pending', 'invoice_sent', 'payment_confirmed')");
    expect(sql).toContain('b.start_date <= CURRENT_DATE');
    expect(sql).toContain('b.end_date >= CURRENT_DATE');
    expect(sql).toContain("me.status = 'scheduled'");
    expect(sql).toContain('me.scheduled_date >= CURRENT_DATE');
    expect(sql).toContain('me.scheduled_date <= CURRENT_DATE');
    expect(params).toEqual([true, 10, 20]);
    expect(expireCalls()).toHaveLength(1);
    expect(notifyRental).not.toHaveBeenCalled();
  });

  test('range rejects overdue across any dates and both filters accumulate with correct bindings', async () => {
    configureMock();
    const startDate = day(3), endDate = day(5);
    await browse({ startDate, endDate, currency: 'USD' }).expect(200);
    const [sql, params] = readSql();
    expect(sql).toContain('b.end_date < CURRENT_DATE');
    expect(sql).toContain('b.start_date <= $3');
    expect(sql).toContain('b.end_date >= $4');
    expect(sql).toContain('me.scheduled_date >= $5');
    expect(sql).toContain('me.scheduled_date <= $6');
    expect(params).toEqual([true, 'USD', endDate, startDate, startDate, endDate, 30, 0]);
    expect(sql).not.toContain('b.start_date <= CURRENT_DATE');
    mockQuery.mockClear();
    await browse({ startDate, endDate, currency: 'USD', availableNow: true }).expect(200);
    const [combined, combinedParams] = readSql();
    expect(combined).toContain('b.start_date <= CURRENT_DATE');
    expect(combined).toContain('b.start_date <= $3');
    expect(combinedParams).toEqual(params);
    expect(expireCalls()).toHaveLength(1);
  });

  test.each(['invalid', '2', ['true', 'false']])('rejects malformed availableNow %j', async availableNow => {
    configureMock();
    const res = await browse({ availableNow }).expect(400);
    expect(res.body).toMatchObject({ code: 'validation_failed', fields: { availableNow: expect.any(String) } });
    expect(readSql()).toBeUndefined();
    expect(expireCalls()).toHaveLength(0);
  });

  test.each([
    ['most-popular', 'COALESCE(t.review_count, 0) DESC'],
    ['highest-rated', 'COALESCE(t.avg_rating, 0) DESC'],
  ])('%s uses persisted aggregate before pagination and deterministic tie', async (sort, order) => {
    configureMock();
    await browse({ sort, limit: 2, offset: 2 }).expect(200);
    const [sql, params] = readSql();
    expect(sql).toContain(`ORDER BY ${order}, t.created_at DESC, t.id DESC`);
    expect(params).toEqual([true, 2, 2]);
  });

  test('comparison ids retain requested id order even when sort is supplied', async () => {
    configureMock();
    await browse({ ids: '3,1,2', sort: 'highest-rated' }).expect(200);
    expect(readSql()[0]).toContain('ORDER BY array_position($2::int[], t.id)');
    expect(readSql()[1]).toEqual([true, [3, 1, 2], 30, 0]);
  });
});

describe('public calendar contract', () => {
  function configureCalendar({ failMaintenance = false, visible = true, overdue = false } = {}) {
    mockQuery.mockImplementation(async sql => {
      if (/SELECT t.id, EXISTS/.test(sql)) return { rows: visible ? [{ id: 9, overdue_unreturned: overdue }] : [] };
      if (/FROM tool_rentals_bookings\s+WHERE tool_id/.test(sql)) return { rows: [{ start_date: '2099-01-02', end_date: '2099-01-04', status: 'payment_confirmed' }] };
      if (/FROM tool_rental_maintenance_events/.test(sql)) {
        if (failMaintenance) throw Error('Synthetic maintenance read failure');
        return { rows: [{ start_date: '2099-01-05', end_date: '2099-01-05', status: 'maintenance' }] };
      }
      return { rows: [] };
    });
  }
  test('date-only fields, additive actual overdue flag, existing public gates and exact tool bindings', async () => {
    configureCalendar({ overdue: true });
    const res = await calendar(9).expect(200);
    expect(res.body).toEqual({
      booked_dates: [
        { start_date: '2099-01-02', end_date: '2099-01-04', status: 'payment_confirmed' },
        { start_date: '2099-01-05', end_date: '2099-01-05', status: 'maintenance' },
      ],
      maintenance_dates: [{ start_date: '2099-01-05', end_date: '2099-01-05', status: 'maintenance' }],
      overdue_unreturned: true,
    });
    const visible = mockQuery.mock.calls.find(([sql]) => /SELECT t.id, EXISTS/.test(sql));
    expect(visible[0]).toContain("b.status = 'payment_confirmed'");
    expect(visible[0]).toContain('b.end_date < CURRENT_DATE');
    expect(visible[0]).toContain('tool_owner.list_equipment');
    expect(visible[0]).toContain('owner_payment_methods');
    expect(visible[0]).toContain('tool_rental_damage_claims');
    const booked = mockQuery.mock.calls.find(([sql]) => /FROM tool_rentals_bookings\s+WHERE tool_id/.test(sql));
    expect(booked[0]).toContain("to_char(start_date, 'YYYY-MM-DD') AS start_date");
    expect(booked[0]).toContain("to_char(end_date, 'YYYY-MM-DD') AS end_date");
    const maintenance = mockQuery.mock.calls.find(([sql]) => /FROM tool_rental_maintenance_events/.test(sql));
    expect(maintenance[0]).toContain("to_char(scheduled_date, 'YYYY-MM-DD') AS start_date");
    expect(maintenance[0]).toContain("to_char(scheduled_date, 'YYYY-MM-DD') AS end_date");
    for (const [, params] of [visible, booked, maintenance]) expect(params).toEqual(['9']);
  });
  test('maintenance read error returns an error, never a misleading calendar', async () => {
    configureCalendar({ failMaintenance: true });
    const res = await calendar(9).expect(500);
    expect(res.body).not.toHaveProperty('booked_dates');
    expect(res.body).not.toHaveProperty('maintenance_dates');
  });
  test('hidden tool cannot expose its calendar', async () => {
    configureCalendar({ visible: false });
    const res = await calendar(9).expect(404);
    expect(res.body).not.toHaveProperty('booked_dates');
    expect(mockQuery.mock.calls.some(([sql]) => /FROM tool_rental_maintenance_events/.test(sql))).toBe(false);
  });
});

// Actual Postgres engine is deliberately optional to avoid introducing a
// production/runtime dependency. Set this to a local PGlite module path;
// the suite uses no external connection settings and creates a fresh RAM DB.
const modulePath = process.env.TOOL_RENTAL_TEST_PGLITE_PATH;
const sqlDescribe = modulePath ? describe : describe.skip;

sqlDescribe('actual isolated PostgreSQL browse fixture', () => {
  let pg;
  jest.setTimeout(30000);
  beforeAll(async () => {
    const { PGlite } = require(modulePath);
    pg = new PGlite();
    await pg.exec(`
      SET TIME ZONE 'UTC';
      CREATE TABLE users (id int PRIMARY KEY, first_name text, last_name text, display_name_preference text,
        is_active boolean DEFAULT true, deleted_at timestamptz, email_verified boolean DEFAULT true,
        onboarding_completed boolean DEFAULT true);
      CREATE TABLE businesses (user_id int, business_name text, is_primary boolean, is_active boolean);
      CREATE TABLE tool_rentals (
        id int PRIMARY KEY, user_id int, name text, category text, description text, daily_rate numeric DEFAULT 10,
        hourly_rate numeric, deposit_amount numeric, condition text, brand text, model text,
        is_available boolean DEFAULT true, requires_deposit boolean DEFAULT false, delivery_available boolean,
        pickup_only boolean, location_city text, location_state text, owner_rules text, owner_custom_terms text,
        owner_custom_terms_hash text, replacement_value numeric, owner_attested_at timestamptz,
        owner_attestation_version text, created_at timestamptz DEFAULT NOW(), updated_at timestamptz DEFAULT NOW(),
        accessories jsonb, condition_checklist jsonb, equipment_version int DEFAULT 1,
        avg_rating numeric DEFAULT 0, review_count int DEFAULT 0, moderation_hold boolean DEFAULT false,
        location_lat numeric DEFAULT 40, location_lng numeric DEFAULT -74, currency text DEFAULT 'USD'
      );
      CREATE TABLE access_grants (user_id int, capability text, status text, expires_at timestamptz);
      CREATE TABLE owner_payment_methods (owner_id int, is_active boolean);
      CREATE TABLE tool_rentals_bookings (
        id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY, tool_id int, customer_id int DEFAULT 99,
        owner_id int DEFAULT 1, status text, start_date date, end_date date, created_at timestamptz DEFAULT NOW(),
        owner_approval text, owner_approval_at timestamptz, invoice_sent_at timestamptz, expired_at timestamptz
      );
      CREATE TABLE tool_rental_invoices (booking_id int, payment_proof_submitted_at timestamptz);
      CREATE TABLE tool_rental_maintenance_events (tool_id int, status text, scheduled_date date);
      CREATE TABLE tool_rental_damage_claims (tool_id int, status text);
      CREATE TABLE equipment_reports (id int, booking_id int);
      CREATE TABLE equipment_missing_accessories (report_id int, resolved_at timestamptz);
      INSERT INTO users(id,first_name,last_name) VALUES (1,'Fixture','Owner'),(2,'No grant','Owner'),(3,'No payment','Owner'),(4,'Inactive','Owner'),(5,'Unverified','Owner');
      UPDATE users SET is_active=false WHERE id=4;
      UPDATE users SET email_verified=false WHERE id=5;
      INSERT INTO access_grants(user_id,capability,status) SELECT id,'tool_owner.list_equipment','active' FROM users WHERE id<>2;
      INSERT INTO owner_payment_methods(owner_id,is_active) SELECT id,true FROM users WHERE id<>3;
      INSERT INTO tool_rentals(id,user_id,name,category,created_at)
        SELECT n,1,'Calendar fixture '||n,'Fixture tools',NOW() - n*INTERVAL '1 day' FROM generate_series(1,20) n;
      UPDATE tool_rentals SET user_id=2 WHERE id=13;
      UPDATE tool_rentals SET user_id=3 WHERE id=14;
      UPDATE tool_rentals SET user_id=4 WHERE id=15;
      UPDATE tool_rentals SET user_id=5 WHERE id=16;
      UPDATE tool_rentals SET moderation_hold=true WHERE id=17;
      UPDATE tool_rentals SET is_available=false WHERE id=20;
      INSERT INTO tool_rental_damage_claims VALUES(18,'open');
      INSERT INTO tool_rentals_bookings(tool_id,status,start_date,end_date,invoice_sent_at) VALUES
        (2,'payment_confirmed',CURRENT_DATE-3,CURRENT_DATE-1,NULL),
        (3,'payment_confirmed',CURRENT_DATE-1,CURRENT_DATE,NULL),
        (4,'pending',CURRENT_DATE,CURRENT_DATE+1,NULL),
        (5,'invoice_sent',CURRENT_DATE,CURRENT_DATE+1,NOW()),
        (7,'pending',CURRENT_DATE+5,CURRENT_DATE+6,NULL),
        (9,'returned',CURRENT_DATE-3,CURRENT_DATE-1,NULL),
        (10,'pending',CURRENT_DATE,CURRENT_DATE+1,NULL),
        (12,'invoice_sent',CURRENT_DATE-3,CURRENT_DATE-1,NOW()),
        (19,'returned',CURRENT_DATE-5,CURRENT_DATE-3,NULL);
      UPDATE tool_rentals_bookings SET created_at=NOW()-INTERVAL '96 hours' WHERE tool_id=10;
      INSERT INTO tool_rental_invoices SELECT id,NOW() FROM tool_rentals_bookings WHERE tool_id=12;
      INSERT INTO equipment_reports SELECT 1,id FROM tool_rentals_bookings WHERE tool_id=19;
      INSERT INTO equipment_missing_accessories VALUES (1,NULL);
      INSERT INTO tool_rental_maintenance_events VALUES
        (6,'scheduled',CURRENT_DATE),(8,'scheduled',CURRENT_DATE+5),
        (11,'completed',CURRENT_DATE),(11,'cancelled',CURRENT_DATE);
      INSERT INTO tool_rentals(id,user_id,name,category,review_count,avg_rating,created_at) VALUES
        (31,1,'Ranking fixture 31','Fixture tools',12,4.5,NOW()),
        (32,1,'Ranking fixture 32','Fixture tools',12,4.7,NOW()),
        (33,1,'Ranking fixture 33','Fixture tools',1,4.9,NOW()),
        (34,1,'Ranking fixture 34','Fixture tools',9,4.9,NOW());
    `);
  });
  beforeEach(() => mockQuery.mockImplementation((sql, params) => pg.query(sql, params || [])));
  afterAll(async () => { await pg?.close(); });
  const ids = res => res.body.tools.map(t => Number(t.id));

  test('actual inclusive date/calendar/public visibility rules and normal list mode', async () => {
    const catalog = { name: 'Calendar fixture', limit: 50, sort: 'newest' };
    expect(ids(await browse(catalog).expect(200))).toEqual([1,2,3,4,5,6,7,8,9,10,11,12]);
    expect(ids(await browse({ ...catalog, availableNow: false }).expect(200))).toEqual([1,2,3,4,5,6,7,8,9,10,11,12]);
    // Today blocks active bookings that end today; stale pending is expired,
    // returned/cancelled/completed statuses do not hold today's calendar.
    expect(ids(await browse({ ...catalog, availableNow: true }).expect(200))).toEqual([1,7,8,9,10,11,12]);
    const dateRange = { startDate: day(3), endDate: day(5) };
    // Overdue 2 is excluded even though the old rental does not overlap;
    // current-day return 3 does not block the future range. Start on the
    // requested end day and maintenance on the end day both block.
    expect(ids(await browse({ ...catalog, ...dateRange }).expect(200))).toEqual([1,3,4,5,6,9,10,11,12]);
    expect(ids(await browse({ ...catalog, ...dateRange, availableNow: true }).expect(200))).toEqual([1,9,10,11,12]);
    // PostgreSQL date strings remain the same even with a non-ISO DB
    // date style and positive-offset timezone; no JS Date serialization.
    await pg.exec("SET DateStyle TO 'SQL, DMY'; SET TIME ZONE 'Pacific/Auckland';");
    const overdue = await calendar(2).expect(200);
    expect(overdue.body.overdue_unreturned).toBe(true);
    expect(overdue.body.booked_dates[0].start_date).toBe(day(-3));
    expect(overdue.body.booked_dates[0].end_date).toBe(day(-1));
    // Use a future maintenance day to avoid any timezone-boundary ambiguity.
    const maintenance = await calendar(8).expect(200);
    expect(maintenance.body.overdue_unreturned).toBe(false);
    expect(maintenance.body.maintenance_dates).toEqual([{ start_date: day(5), end_date: day(5), status: 'maintenance' }]);
    expect(maintenance.body.booked_dates).toEqual(maintenance.body.maintenance_dates);
    await calendar(17).expect(404); // moderation-held tool
    await pg.exec("SET DateStyle TO 'ISO, MDY'; SET TIME ZONE 'UTC';");
    // Completing a return releases overdue exclusion, without toggling
    // the listing. Exact coordinates remain private in all public rows.
    await pg.query("UPDATE tool_rentals_bookings SET status='returned' WHERE tool_id=2");
    const released = await browse({ ...catalog, ...dateRange, availableNow: true }).expect(200);
    expect(ids(released)).toContain(2);
    expect((await calendar(2).expect(200)).body.overdue_unreturned).toBe(false);
    expect(released.body.tools.every(t => !('location_lat' in t) && !('location_lng' in t))).toBe(true);
    // Only the synthetic stale pending row should be lazily expired.
    const status = await pg.query('SELECT status FROM tool_rentals_bookings WHERE tool_id=10');
    expect(status.rows[0].status).toBe('expired');
  });

  test('actual persisted popularity/rating order is global across pages', async () => {
    const filter = { name: 'Ranking fixture', limit: 2 };
    expect(ids(await browse({ ...filter, sort: 'most-popular' }).expect(200))).toEqual([32,31]);
    expect(ids(await browse({ ...filter, sort: 'most-popular', offset: 2 }).expect(200))).toEqual([34,33]);
    expect(ids(await browse({ ...filter, sort: 'highest-rated' }).expect(200))).toEqual([34,33]);
    expect(ids(await browse({ ...filter, sort: 'highest-rated', offset: 2 }).expect(200))).toEqual([32,31]);
  });
  test('actual maintenance SQL failure fails closed', async () => {
    // Only the isolated in-memory fixture relation is temporarily renamed.
    await pg.exec('ALTER TABLE tool_rental_maintenance_events RENAME TO maintenance_unavailable');
    try {
      const failed = await calendar(1).expect(500);
      expect(failed.body).not.toHaveProperty('booked_dates');
      expect(failed.body).not.toHaveProperty('maintenance_dates');
    } finally {
      await pg.exec('ALTER TABLE maintenance_unavailable RENAME TO tool_rental_maintenance_events');
    }
  });

});
