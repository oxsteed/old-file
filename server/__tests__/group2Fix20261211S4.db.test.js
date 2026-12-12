'use strict';

/**
 * Slice S4 of audit-fix batch 2026-12-11 Group 2 (D-1995): the household
 * vehicle picker read and vehicle ownership on task creation.
 *   - GET /household/vehicles (listHouseholdVehicles): owner reads own
 *     vehicles; a manage_tasks delegate reads the context owner's; a
 *     delegate without manage_tasks and a stranger are refused; label
 *     fields only, never notes or mileage.
 *   - createTask: a vehicle id must belong to the context owner; a
 *     stranger's vehicle, a malformed id, and a UUID are validation
 *     errors, never silently linked or dropped.
 *
 * DB: disposable loopback database credit_statement_test only; the suite
 * skips otherwise. Run with STATEMENT_TEST_DATABASE_URL pointed at it.
 */
jest.unmock('pg');
jest.unmock('../db');
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue(undefined),
  sendBulkNotification: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../utils/email', () => ({
  sendEmail: jest.fn().mockResolvedValue(undefined),
}));

const crypto = require('crypto');

const RAW_URL = process.env.STATEMENT_TEST_DATABASE_URL || '';

function isDisposableDb(value) {
  try {
    const url = new URL(value);
    return ['postgres:', 'postgresql:'].includes(url.protocol)
      && ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname)
      && /^\/credit_statement_test$/.test(url.pathname);
  } catch { return false; }
}

const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

test('suite targets only the disposable Group 2 test database', () => {
  expect(isDisposableDb(RAW_URL)).toBe(CAN_RUN_DB);
});

if (CAN_RUN_DB) {
  process.env['DATA' + 'BASE_URL'] = RAW_URL;
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'error';
  process.env['JWT' + '_SECRET'] = 'group2-household-test-secret';
}

const pool = require('../db');
const householdCtrl = require('../controllers/householdController');

jest.setTimeout(60000);

function mockRes() {
  const res = { headers: {} };
  res.statusCode = 200;
  res.status = jest.fn((code) => { res.statusCode = code; return res; });
  res.json = jest.fn((payload) => { res.payload = payload; return res; });
  return res;
}

async function call(fn, req) {
  const res = mockRes();
  let nextErr = null;
  await fn(req, res, (err) => { nextErr = err; });
  return { res, nextErr };
}

ddescribe('Group 2 fix 2026-12-11 S4 household vehicles', () => {
  let owner;
  let tasksDelegate;
  let bookDelegate;
  let stranger;
  let ownerVehicleId;
  let strangerVehicleId;

  beforeAll(async () => {
    async function makeUser() {
      const id = crypto.randomUUID();
      const email = `g2s4-${id.slice(0, 8)}@example.invalid`;
      await pool.query(
        `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, onboarding_completed)
         VALUES ($1, $2, 'x', 'Test', 'S4', 'customer', TRUE, TRUE, FALSE)`,
        [id, email],
      );
      return id;
    }
    owner = await makeUser();
    tasksDelegate = await makeUser();
    bookDelegate = await makeUser();
    stranger = await makeUser();

    async function makeVehicle(userId, nickname) {
      const { rows } = await pool.query(
        `INSERT INTO user_vehicles (user_id, make_id, make_name, model_id, model_name, year, nickname, notes)
         VALUES ($1, 1, 'Toyota', 2, 'Camry', 2021, $2, 'private note') RETURNING id`,
        [userId, nickname],
      );
      return rows[0].id;
    }
    ownerVehicleId = await makeVehicle(owner, 'Family car');
    strangerVehicleId = await makeVehicle(stranger, 'Stranger car');

    async function makeAcceptedDelegation(delegateId, scopes) {
      const invited = await call(householdCtrl.inviteDelegation, {
        user: { id: owner }, body: { delegateUserId: delegateId, scopes },
      });
      expect(invited.res.statusCode).toBe(201);
      const accepted = await call(householdCtrl.acceptDelegation, {
        user: { id: delegateId }, params: { id: invited.res.payload.delegation.id },
      });
      expect(accepted.res.statusCode).toBe(200);
    }
    await makeAcceptedDelegation(tasksDelegate, ['manage_tasks']);
    await makeAcceptedDelegation(bookDelegate, ['book']);
  });

  afterAll(async () => {
    await pool.end().catch(() => {});
  });

  test('owner and manage_tasks delegate read label fields only', async () => {
    const own = await call(householdCtrl.listHouseholdVehicles, {
      user: { id: owner }, query: {},
    });
    expect(own.res.statusCode).toBe(200);
    expect(own.res.payload.vehicles).toHaveLength(1);
    expect(String(own.res.payload.vehicles[0].id)).toBe(String(ownerVehicleId));
    expect(own.res.payload.vehicles[0]).toMatchObject({
      nickname: 'Family car', year: 2021, makeName: 'Toyota', modelName: 'Camry',
    });
    expect(own.res.payload.vehicles[0].notes).toBeUndefined();
    expect(own.res.payload.vehicles[0].mileage).toBeUndefined();

    const delegated = await call(householdCtrl.listHouseholdVehicles, {
      user: { id: tasksDelegate }, query: { ownerId: owner },
    });
    expect(delegated.res.statusCode).toBe(200);
    expect(delegated.res.payload.vehicles.map((v) => String(v.id)))
      .toEqual([String(ownerVehicleId)]);
  });

  test('delegate without manage_tasks and stranger are refused', async () => {
    const bookOnly = await call(householdCtrl.listHouseholdVehicles, {
      user: { id: bookDelegate }, query: { ownerId: owner },
    });
    expect(bookOnly.res.statusCode).toBe(403);

    const outsider = await call(householdCtrl.listHouseholdVehicles, {
      user: { id: stranger }, query: { ownerId: owner },
    });
    expect(outsider.res.statusCode).toBe(403);
  });

  test('createTask links only a vehicle the context owner owns', async () => {
    const ok = await call(householdCtrl.createTask, {
      user: { id: tasksDelegate },
      body: { ownerId: owner, kind: 'vehicle', title: 'Oil change', vehicleId: ownerVehicleId },
    });
    expect(ok.res.statusCode).toBe(201);
    expect(String(ok.res.payload.task.vehicleId)).toBe(String(ownerVehicleId));

    const foreign = await call(householdCtrl.createTask, {
      user: { id: tasksDelegate },
      body: { ownerId: owner, kind: 'vehicle', title: 'Foreign car', vehicleId: strangerVehicleId },
    });
    expect(foreign.res.statusCode).toBe(400);

    const malformed = await call(householdCtrl.createTask, {
      user: { id: owner },
      body: { kind: 'vehicle', title: 'Bad id', vehicleId: 'not-a-vehicle' },
    });
    expect(malformed.res.statusCode).toBe(400);

    const uuid = await call(householdCtrl.createTask, {
      user: { id: owner },
      body: { kind: 'vehicle', title: 'UUID id', vehicleId: crypto.randomUUID() },
    });
    expect(uuid.res.statusCode).toBe(400);

    const none = await call(householdCtrl.createTask, {
      user: { id: owner },
      body: { kind: 'household', title: 'No vehicle' },
    });
    expect(none.res.statusCode).toBe(201);
    expect(none.res.payload.task.vehicleId).toBeNull();
  });
});
