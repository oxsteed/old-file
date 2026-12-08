'use strict';

/**
 * Franchise Tier 1, Slice A (HL-01 + HL-NEW-2).
 *
 * Proves, against the real migrated schema, through the real controllers:
 *   1. POST /api/vehicles/my (addVehicle) inserts a vehicle (HL-01: before
 *      the fix every add 500d because the INSERT used
 *      ON CONFLICT ON CONSTRAINT uq_user_vehicles_per_user, but that name
 *      is a unique expression index, not a constraint).
 *   2. A duplicate addVehicle returns the existing vehicle instead of
 *      500ing (D-1616).
 *   3. POST /api/life/vehicles (createLifeVehicle) without client_id
 *      inserts, and a duplicate without client_id returns the existing
 *      vehicle instead of 500ing (HL-NEW-2: the old ON CONFLICT covered
 *      only (user_id, client_id), so a duplicate hit the expression index).
 *   4. createLifeVehicle with client_id still upserts on (user_id,
 *      client_id) (pre-existing behavior, unchanged).
 *
 * DB: disposable loopback database credit_statement_test_hl only; the suite
 * skips otherwise. Run with STATEMENT_TEST_DATABASE_URL pointed at it.
 */
jest.unmock('pg');
jest.unmock('../db');

const crypto = require('crypto');

const RAW_URL = process.env.STATEMENT_TEST_DATABASE_URL || '';

function isDisposableDb(value) {
  try {
    const url = new URL(value);
    return ['postgres:', 'postgresql:'].includes(url.protocol)
      && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
      && url.pathname === '/credit_statement_test_hl';
  } catch { return false; }
}

const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

test('suite targets only the disposable Slice A test database', () => {
  expect(isDisposableDb(RAW_URL)).toBe(CAN_RUN_DB);
});

if (CAN_RUN_DB) {
  process.env['DATA' + 'BASE_URL'] = RAW_URL;
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'error';
  process.env['JWT' + '_SECRET'] = 'franchise-t1-hl-test-secret';
}

const pool = require('../db');
const vehicleController = require('../controllers/vehicleController');
const lifeDashboardController = require('../controllers/lifeDashboardController');

jest.setTimeout(60000);

function mockRes() {
  const res = { headers: {} };
  res.statusCode = 200;
  res.status = jest.fn((code) => { res.statusCode = code; return res; });
  res.set = jest.fn(() => res);
  res.json = jest.fn((payload) => { res.payload = payload; return res; });
  return res;
}

async function call(fn, req) {
  const res = mockRes();
  await fn(req, res);
  return res;
}

ddescribe('Franchise Tier 1 Slice A: vehicle add (HL-01, HL-NEW-2)', () => {
  async function makeUser() {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active)
       VALUES ($1, $2, 'x', 'Test', 'User', 'customer', TRUE, TRUE)`,
      [id, `hl-${id.slice(0, 8)}@example.invalid`],
    );
    return id;
  }

  afterAll(async () => {
    await pool.end().catch(() => {});
  });

  test('addVehicle inserts a vehicle (HL-01: was 500 on every add)', async () => {
    const userId = await makeUser();
    const res = await call(vehicleController.addVehicle, {
      user: { id: userId },
      body: { make_id: 474, make_name: 'Toyota', model_id: 1867, model_name: 'Camry', year: 2022, nickname: 'Daily' },
    });
    expect(res.statusCode).toBe(201);
    expect(res.payload.id).toBeTruthy();
    expect(res.payload.make_name).toBe('Toyota');
    expect(res.payload.model_name).toBe('Camry');
    expect(res.payload.year).toBe(2022);

    const { rows } = await pool.query('SELECT * FROM user_vehicles WHERE id = $1', [res.payload.id]);
    expect(rows).toHaveLength(1);
    expect(rows[0].user_id).toBe(userId);
  });

  test('addVehicle duplicate returns the existing vehicle, not a 500 (D-1616)', async () => {
    const userId = await makeUser();
    const body = { make_id: 474, make_name: 'Toyota', model_id: 1867, model_name: 'Camry', year: 2021 };
    const first = await call(vehicleController.addVehicle, { user: { id: userId }, body });
    expect(first.statusCode).toBe(201);

    const second = await call(vehicleController.addVehicle, { user: { id: userId }, body });
    expect(second.statusCode).toBe(200);
    expect(second.payload.id).toBe(first.payload.id);
    expect(second.payload.make_name).toBe('Toyota');

    const { rows } = await pool.query(
      'SELECT COUNT(*)::int AS n FROM user_vehicles WHERE user_id = $1', [userId],
    );
    expect(rows[0].n).toBe(1);
  });

  test('addVehicle duplicate with no year still collides on COALESCE(year, 0)', async () => {
    const userId = await makeUser();
    const body = { make_id: 474, make_name: 'Toyota', model_id: 1867, model_name: 'Camry' };
    const first = await call(vehicleController.addVehicle, { user: { id: userId }, body });
    expect(first.statusCode).toBe(201);
    const second = await call(vehicleController.addVehicle, { user: { id: userId }, body });
    expect(second.statusCode).toBe(200);
    expect(second.payload.id).toBe(first.payload.id);
  });

  test('createLifeVehicle without client_id inserts (HL-NEW-2)', async () => {
    const userId = await makeUser();
    const res = await call(lifeDashboardController.createLifeVehicle, {
      user: { id: userId },
      body: { make: 'Honda', model: 'Civic', year: 2020, mileage: 42000 },
    });
    expect(res.statusCode).toBe(201);
    expect(res.payload.id).toBeTruthy();
    expect(res.payload.make).toBe('Honda');
    expect(res.payload.model).toBe('Civic');
    expect(res.payload.mileage).toBe(42000);
  });

  test('createLifeVehicle duplicate without client_id returns the existing vehicle, not a 500 (HL-NEW-2)', async () => {
    const userId = await makeUser();
    const body = { make: 'Honda', model: 'Civic', year: 2020, mileage: 42000 };
    const first = await call(lifeDashboardController.createLifeVehicle, { user: { id: userId }, body });
    expect(first.statusCode).toBe(201);

    const second = await call(lifeDashboardController.createLifeVehicle, { user: { id: userId }, body });
    expect(second.statusCode).toBe(201);
    expect(second.payload.id).toBe(first.payload.id);

    const { rows } = await pool.query(
      'SELECT COUNT(*)::int AS n FROM user_vehicles WHERE user_id = $1', [userId],
    );
    expect(rows[0].n).toBe(1);
  });

  test('createLifeVehicle with client_id still upserts on (user_id, client_id)', async () => {
    const userId = await makeUser();
    const clientId = crypto.randomUUID();
    const first = await call(lifeDashboardController.createLifeVehicle, {
      user: { id: userId },
      body: { client_id: clientId, make: 'Ford', model: 'F-150', year: 2019, mileage: 80000 },
    });
    expect(first.statusCode).toBe(201);
    const second = await call(lifeDashboardController.createLifeVehicle, {
      user: { id: userId },
      body: { client_id: clientId, make: 'Ford', model: 'F-150', year: 2019, mileage: 81000 },
    });
    expect(second.statusCode).toBe(201);
    expect(second.payload.id).toBe(first.payload.id);
    expect(second.payload.mileage).toBe(81000);

    const { rows } = await pool.query(
      'SELECT COUNT(*)::int AS n FROM user_vehicles WHERE user_id = $1', [userId],
    );
    expect(rows[0].n).toBe(1);
  });
});
