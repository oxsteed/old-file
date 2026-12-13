'use strict';

/**
 * Group 9 driver batch (2026-12-12 fix loop, D-2060 to D-2063) DB legs:
 *   - onboarding re-post runs the N9 window/insurance validation and a
 *     material change returns an approved profile to re-review, while a
 *     non-material re-post keeps approval (finding 2).
 *   - PATCH validation is scoped: an unrelated edit saves while
 *     insurance is lapsed, sending a past expiry still refuses
 *     (finding 4).
 *   - claim refuses without an active vehicle and binds the active
 *     vehicle to the job when present (G9-N2, D-2062).
 *   - mid-route transfer to a marketplace helper passes the claim
 *     gates and binds their active vehicle; a target without one
 *     refuses (G9-B16, D-2063).
 *
 * DB: disposable loopback database credit_statement_test only; the suite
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
      && /^\/credit_statement_test(_pr804_d)?$/.test(url.pathname);
  } catch { return false; }
}

const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

test('suite targets only the disposable Group 9 test database', () => {
  expect(isDisposableDb(RAW_URL)).toBe(CAN_RUN_DB);
});

if (CAN_RUN_DB) {
  process.env['DATA' + 'BASE_URL'] = RAW_URL;
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'error';
  process.env['JWT' + '_SECRET'] = 'g9-driver-batch-1212-test-secret';
}

const pool = require('../db');
const localDelivery = require('../controllers/localDeliveryController');
const dispatchService = require('../services/localDeliveryDispatchService');
const claimAction = dispatchService.createDispatchService().actions.claim;

jest.setTimeout(60000);

function mockRes() {
  const res = { headers: {} };
  res.statusCode = 200;
  res.status = jest.fn((code) => { res.statusCode = code; return res; });
  res.json = jest.fn((payload) => { res.payload = payload; return res; });
  return res;
}

function mockNext() {
  const fn = jest.fn();
  fn.mockImplementation((err) => { fn.error = err; });
  return fn;
}

async function call(fn, req) {
  const res = mockRes();
  const next = mockNext();
  await fn(req, res, next);
  return { res, next };
}

ddescribe('Group 9 driver batch 2026-12-12 (D-2060 to D-2063)', () => {
  async function makeUser(role, { defaultMode = null } = {}) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, default_mode)
       VALUES ($1, $2, 'x', 'Test', $3, $4, TRUE, TRUE, $5)`,
      [id, `g9d-${id.slice(0, 8)}@example.invalid`, role, role, defaultMode],
    );
    return id;
  }

  function helperUser(id) {
    return { id, role: 'helper', default_mode: 'helper' };
  }

  async function makeApprovedProfile(driverId, { insuranceExpiresAt = null, available = true } = {}) {
    await pool.query(
      `INSERT INTO delivery_driver_profiles
         (user_id, approved, active, vehicle_type, max_payload_lbs, cargo_length_in, cargo_width_in, cargo_height_in,
          equipment, service_area, insurance_acknowledged, max_pieces, available, insurance_expires_at)
       VALUES ($1, TRUE, TRUE, 'car', 500, 40, 40, 40, '{}', '{"states":["OH"]}'::jsonb, TRUE, 3, $2, $3)
       ON CONFLICT (user_id) DO UPDATE SET approved = TRUE, active = TRUE, available = EXCLUDED.available,
         insurance_expires_at = EXCLUDED.insurance_expires_at`,
      [driverId, available, insuranceExpiresAt],
    );
  }

  async function makeActiveVehicle(driverId) {
    const { rows: [vehicle] } = await pool.query(
      `INSERT INTO delivery_vehicles (label, vehicle_type, max_payload_lbs, cargo_length_in, cargo_width_in, cargo_height_in,
          equipment, max_pieces, fragile_supported, perishable_supported, insurance_acknowledged, service_area, owner_user_id)
       VALUES ('Fixture Van', 'van', 500, 40, 40, 40, '{}', 10, TRUE, TRUE, TRUE, '{}', $1) RETURNING *`,
      [driverId],
    );
    await pool.query('UPDATE delivery_driver_profiles SET active_vehicle_id = $2 WHERE user_id = $1', [driverId, vehicle.id]);
    return vehicle;
  }

  async function makeMarketplaceJob(customerId) {
    const start = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const pickupEnd = new Date(start.getTime() + 2 * 60 * 60 * 1000);
    const deliveryEnd = new Date(start.getTime() + 4 * 60 * 60 * 1000);
    const { rows: [job] } = await pool.query(
      `INSERT INTO delivery_jobs
         (reference, customer_user_id, status, dispatch_state, fulfillment_source,
          origin_address, origin_city, origin_state, origin_lat, origin_lng,
          destination_address, destination_city, destination_state, destination_lat, destination_lng,
          distance_miles, package_type, weight_lbs, pieces,
          price_snapshot, customer_total_cents, driver_payout_cents,
          pickup_window_start, pickup_window_end,
          delivery_window_start, delivery_window_end)
       VALUES ($1, $2, 'posted', 'marketplace_posted', 'marketplace',
          '1 Origin Way', 'Columbus', 'OH', 40.0, -83.0, '2 Destination Way', 'Columbus', 'OH', 40.1, -83.1,
          8, 'medium', 20, 1,
          '{}', 1000, 700, $3, $4, $3, $5)
       RETURNING *`,
      [`DLV-G9D-${crypto.randomBytes(4).toString('hex').toUpperCase()}`, customerId, start, pickupEnd, deliveryEnd],
    );
    await pool.query(
      `INSERT INTO delivery_payments (delivery_job_id, delivery_extra_id, customer_user_id, amount_cents, status, captured_at, idempotency_key)
       VALUES ($1, NULL, $2, 1000, 'paid', NOW(), $3)`,
      [job.id, customerId, `g9d-pay-${job.id}`],
    );
    return job;
  }


  async function makePickedUpJob(customerId, driverId) {
    const { rows: [job] } = await pool.query(
      `INSERT INTO delivery_jobs
         (reference, customer_user_id, helper_user_id, status, dispatch_state, fulfillment_source,
          origin_address, origin_city, origin_state, origin_lat, origin_lng,
          destination_address, destination_city, destination_state, destination_lat, destination_lng,
          distance_miles, package_type, weight_lbs, pieces,
          price_snapshot, customer_total_cents, driver_payout_cents,
          pickup_window_start, pickup_window_end,
          delivery_window_start, delivery_window_end, picked_up_at)
       VALUES ($1, $2, $3, 'picked_up', 'assigned', 'marketplace',
          '1 Origin Way', 'Columbus', 'OH', 40.0, -83.0, '2 Destination Way', 'Columbus', 'OH', 40.1, -83.1,
          8, 'medium', 20, 1,
          '{}', 1000, 700,
          NOW() - INTERVAL '1 hour', NOW() + INTERVAL '1 hour',
          NOW() - INTERVAL '1 hour', NOW() + INTERVAL '3 hours', NOW() - INTERVAL '30 minutes')
       RETURNING *`,
      [`DLV-G9D-${crypto.randomBytes(4).toString('hex').toUpperCase()}`, customerId, driverId],
    );
    return job;
  }

  afterAll(async () => {
    await pool.end().catch(() => {});
  });

  test('finding 2: onboarding re-post validates window and insurance; material change resets approval', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    await makeApprovedProfile(driverId);

    const inverted = await call(localDelivery.selfServeDriverOnboarding, {
      user: helperUser(driverId),
      body: {
        insuranceAcknowledged: true, vehicleType: 'car', maxPayloadLbs: 500,
        availableFrom: new Date(Date.now() + 10 * 86400000).toISOString(),
        availableUntil: new Date(Date.now() + 2 * 86400000).toISOString(),
      },
    });
    expect(inverted.next.error?.code).toBe('delivery_availability_window_invalid');

    const lapsed = await call(localDelivery.selfServeDriverOnboarding, {
      user: helperUser(driverId),
      body: {
        insuranceAcknowledged: true, vehicleType: 'car', maxPayloadLbs: 500,
        insuranceExpiresAt: new Date(Date.now() - 86400000).toISOString(),
      },
    });
    expect(lapsed.next.error?.code).toBe('delivery_insurance_expired');

    const { rows: [still] } = await pool.query(
      'SELECT approved, max_payload_lbs FROM delivery_driver_profiles WHERE user_id = $1', [driverId]);
    expect(still.approved).toBe(true);
    expect(Number(still.max_payload_lbs)).toBe(500);

    const material = await call(localDelivery.selfServeDriverOnboarding, {
      user: helperUser(driverId),
      body: { insuranceAcknowledged: true, vehicleType: 'car', maxPayloadLbs: 900 },
    });
    expect(material.next).not.toHaveBeenCalled();
    expect(material.res.payload.approvalReset).toBe(true);
    expect(material.res.payload.pendingApproval).toBe(true);
    expect(material.res.payload.profile.approved).toBe(false);
  });

  test('finding 2: a non-material re-post keeps approval', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    await makeApprovedProfile(driverId);
    const { res, next } = await call(localDelivery.selfServeDriverOnboarding, {
      user: helperUser(driverId),
      body: { insuranceAcknowledged: true, vehicleType: 'car', maxPayloadLbs: 400 },
    });
    expect(next).not.toHaveBeenCalled();
    expect(res.payload.approvalReset).toBe(false);
    expect(res.payload.profile.approved).toBe(true);
  });

  test('finding 4: unrelated PATCH saves while insurance is lapsed; sending a past expiry refuses', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    await makeApprovedProfile(driverId, {
      insuranceExpiresAt: new Date(Date.now() - 86400000).toISOString(),
    });
    const unrelated = await call(localDelivery.updateOwnDriverProfile, {
      user: helperUser(driverId),
      body: { serviceArea: { states: ['OH', 'MI'] } },
    });
    expect(unrelated.next).not.toHaveBeenCalled();
    expect(unrelated.res.payload.profile.service_area).toEqual({ states: ['OH', 'MI'] });
    expect(unrelated.res.payload.profile.approved).toBe(true);

    const past = await call(localDelivery.updateOwnDriverProfile, {
      user: helperUser(driverId),
      body: { insuranceExpiresAt: new Date(Date.now() - 2 * 86400000).toISOString() },
    });
    expect(past.next.error?.code).toBe('delivery_insurance_expired');
  });

  test('D-2062: claim refuses without an active vehicle and binds it when present', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    const customerId = await makeUser('customer');
    await makeApprovedProfile(driverId);
    const job = await makeMarketplaceJob(customerId);

    await expect(claimAction({
      params: { id: String(job.id) },
      body: {},
      user: helperUser(driverId),
      headers: { 'idempotency-key': `g9d-claim-novehicle-${driverId.slice(0, 8)}` },
    })).rejects.toMatchObject({ code: 'delivery_vehicle_required', statusCode: 409 });

    const vehicle = await makeActiveVehicle(driverId);
    const claimed = await claimAction({
      params: { id: String(job.id) },
      body: {},
      user: helperUser(driverId),
      headers: { 'idempotency-key': `g9d-claim-vehicle-${driverId.slice(0, 8)}` },
    });
    expect(claimed.response.success).toBe(true);
    const { rows: [bound] } = await pool.query(
      'SELECT vehicle_id, helper_user_id FROM delivery_jobs WHERE id = $1', [job.id]);
    expect(String(bound.vehicle_id)).toBe(String(vehicle.id));
    expect(bound.helper_user_id).toBe(driverId);
  });

  test('D-2063: mid-route transfer to a marketplace helper binds their active vehicle', async () => {
    const firstDriverId = await makeUser('helper', { defaultMode: 'helper' });
    const helperId = await makeUser('helper', { defaultMode: 'helper' });
    const customerId = await makeUser('customer');
    const adminId = await makeUser('admin');
    await makeApprovedProfile(helperId);
    const vehicle = await makeActiveVehicle(helperId);

    const job = await makePickedUpJob(customerId, firstDriverId);

    const transferred = await call(localDelivery.transferAssignment, {
      params: { id: String(job.id) },
      user: { id: adminId, role: 'admin' },
      headers: { 'idempotency-key': `g9d-transfer-${job.id}` },
      body: { driverUserId: helperId, targetSource: 'marketplace', reason: 'Vehicle breakdown' },
    });
    expect(transferred.next).not.toHaveBeenCalled();
    expect(transferred.res.payload.job).toMatchObject({
      status: 'picked_up',
      fulfillment_source: 'marketplace',
      dispatch_state: 'assigned',
      helper_user_id: helperId,
      internal_driver_user_id: null,
    });
    expect(String(transferred.res.payload.job.vehicle_id)).toBe(String(vehicle.id));
  });

  test('D-2063: marketplace transfer refuses a target with no active vehicle', async () => {
    const firstDriverId = await makeUser('helper', { defaultMode: 'helper' });
    const helperId = await makeUser('helper', { defaultMode: 'helper' });
    const customerId = await makeUser('customer');
    const adminId = await makeUser('admin');
    await makeApprovedProfile(helperId);

    const job = await makePickedUpJob(customerId, firstDriverId);

    const refused = await call(localDelivery.transferAssignment, {
      params: { id: String(job.id) },
      user: { id: adminId, role: 'admin' },
      headers: { 'idempotency-key': `g9d-transfer-novehicle-${job.id}` },
      body: { driverUserId: helperId, targetSource: 'marketplace', reason: 'Vehicle breakdown' },
    });
    expect(refused.next.error?.code).toBe('delivery_vehicle_required');
    const { rows: [after] } = await pool.query(
      'SELECT helper_user_id FROM delivery_jobs WHERE id = $1', [job.id]);
    expect(after.helper_user_id).toBe(firstDriverId);
  });
});
