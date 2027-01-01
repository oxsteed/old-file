'use strict';

/**
 * Group 9 Slice A (items 451-455), Driver/shipper enroll-and-prepare.
 *
 * Against the real migrated schema, through the real delivery controller
 * and dispatch service:
 *   451 (verify only): self-serve onboarding creates a pending profile,
 *       GET returns it, and a claim with a pending profile fails with
 *       delivery_driver_pending_approval.
 *   452: free-text equipment ("dolly, liftgate") no longer 400s
 *       onboarding; driver-owned vehicles carry plate/make/model/year,
 *       can be listed/activated, and the active vehicle shows on the
 *       profile; another driver cannot touch them.
 *   453: driver documents record expiry dates; the renewal sweep
 *       notifies once per window (30/7/1 days) and never repeats a
 *       window; expired documents get no reminder.
 *   454: onboarding stores a structured service-area object (a bare
 *       string is coerced to {}), a stored string area never fails the
 *       dispatch gate, and upsertDriver persists the dispatch form's
 *       serviceArea/capacity fields instead of dropping them.
 *   455: the readiness endpoint renders the capabilityFailures gate as
 *       a driver-facing checklist (pass/fail/warn/na), with and without
 *       a job.
 *
 * DB: disposable loopback database credit_statement_test only; the suite
 * skips otherwise. Run with STATEMENT_TEST_DATABASE_URL pointed at it.
 */
jest.unmock('pg');
jest.unmock('../db');

// G9-B8 (D-745): mark-paid verifies the reference against Stripe, so this
// file mocks the stripe module (the affiliate payout tests' pattern).
// Only the 451e test drives a transfer retrieve; the other tests never
// touch Stripe.
const mockTransfersRetrieve = jest.fn();
jest.mock('stripe', () => () => ({ transfers: { create: jest.fn(), retrieve: mockTransfersRetrieve } }));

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
  process.env['JWT' + '_SECRET'] = 'group9-slice-a-test-secret';
}

const pool = require('../db');
const {seedCapturedDeliveryPayment}=require('./helpers/seedCapturedDeliveryPayment');
const localDelivery = require('../controllers/localDeliveryController');
const dispatchService = require('../services/localDeliveryDispatchService');
const { capabilityFailures } = dispatchService;
const claimAction = dispatchService.createDispatchService().actions.claim;
const { sweepDriverDocumentRenewalReminders } = require('../services/driverDocumentRenewalService');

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

ddescribe('Group 9 Slice A: driver enroll and prepare (451-455)', () => {
  async function makeUser(role, { defaultMode = null } = {}) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, default_mode)
       VALUES ($1, $2, 'x', 'Test', $3, $4, TRUE, TRUE, $5)`,
      [id, `g9a-${id.slice(0, 8)}@example.invalid`, role, role, defaultMode],
    );
    return id;
  }

  // D-1: driver approval requires a fresh Didit verification.
  async function makeVerifiedDriver() {
    const id = await makeUser('helper', { defaultMode: 'helper' });
    await pool.query(
      `UPDATE users SET didit_status = 'verified', didit_verified_at = NOW() WHERE id = $1`,
      [id],
    );
    return id;
  }

  // D-1: approval is two distinct operators; the first records the request.
  async function approveDriver(firstOpsId, secondOpsId, body) {
    const first = await call(localDelivery.upsertDriver, { user: { id: firstOpsId, role: 'admin' }, body });
    expect(first.next).not.toHaveBeenCalled();
    expect(first.res.statusCode).toBe(202);
    return call(localDelivery.upsertDriver, { user: { id: secondOpsId, role: 'admin' }, body });
  }

  function helperUser(id) {
    return { id, role: 'helper', default_mode: 'helper' };
  }

  async function makeMarketplaceJob(customerId, { originState = 'OH', destinationState = 'OH' } = {}) {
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
          '1 Origin Way', 'Columbus', $3, 40.0, -83.0, '2 Destination Way', 'Columbus', $4, 40.1, -83.1,
          8, 'medium', 20, 1,
          '{}', 1000, 700, $5, $6, $5, $7)
       RETURNING *`,
      [`DLV-G9A-${crypto.randomBytes(4).toString('hex').toUpperCase()}`, customerId, originState, destinationState, start, pickupEnd, deliveryEnd],
    );
    await seedCapturedDeliveryPayment(pool,job);
    return job;
  }

  afterAll(async () => {
    await pool.end().catch(() => {});
  });

  test('451 (verify): onboarding creates a pending profile, GET returns it, pending claim 409s to onboarding', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    const customerId = await makeUser('customer');
    const { res, next } = await call(localDelivery.selfServeDriverOnboarding, {
      user: helperUser(driverId),
      body: { insuranceAcknowledged: true, vehicleType: 'car', maxPayloadLbs: 100 },
    });
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(201);
    expect(res.payload.pendingApproval).toBe(true);
    expect(res.payload.profile.approved).toBe(false);

    const got = await call(localDelivery.getDriverProfile, { user: helperUser(driverId) });
    expect(got.next).not.toHaveBeenCalled();
    expect(got.res.payload.profile.approved).toBe(false);
    expect(got.res.payload.profile.vehicle_type).toBe('car');

    const job = await makeMarketplaceJob(customerId);
    await expect(claimAction({
      params: { id: String(job.id) },
      body: {},
      user: helperUser(driverId),
      headers: { 'idempotency-key': `g9a-claim-pending-${driverId.slice(0, 8)}` },
    })).rejects.toMatchObject({ code: 'delivery_driver_pending_approval' });
  });

  test('452: free-text equipment no longer 400s; it parses into the allowed object', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    const { res, next } = await call(localDelivery.selfServeDriverOnboarding, {
      user: helperUser(driverId),
      body: {
        insuranceAcknowledged: true, vehicleType: 'van', maxPayloadLbs: 500,
        equipment: 'dolly, liftgate, straps',
      },
    });
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(201);
    expect(res.payload.profile.equipment).toEqual({ dolly: true, liftgate: true });
  });

  test('452: driver vehicles carry identity, activate, and show on the profile; other drivers are locked out', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    const otherId = await makeUser('helper', { defaultMode: 'helper' });
    await call(localDelivery.selfServeDriverOnboarding, {
      user: helperUser(driverId),
      body: { insuranceAcknowledged: true, vehicleType: 'van', maxPayloadLbs: 500 },
    });
    const created = await call(localDelivery.createDriverVehicle, {
      user: helperUser(driverId),
      body: {
        vehicleType: 'van', maxPayloadLbs: 1200, plate: 'ABC-1234',
        make: 'Ford', model: 'Transit', year: 2022, maxPieces: 4,
      },
    });
    expect(created.next).not.toHaveBeenCalled();
    expect(created.res.statusCode).toBe(201);
    expect(created.res.payload.vehicle.plate).toBe('ABC-1234');
    expect(created.res.payload.vehicle.make).toBe('Ford');
    expect(created.res.payload.vehicle.model).toBe('Transit');
    expect(created.res.payload.vehicle.year).toBe(2022);
    const vehicleId = created.res.payload.vehicle.id;

    const listed = await call(localDelivery.listDriverVehicles, { user: helperUser(driverId) });
    expect(listed.res.payload.vehicles).toHaveLength(1);

    const activated = await call(localDelivery.activateDriverVehicle, {
      user: helperUser(driverId), params: { vehicleId: String(vehicleId) },
    });
    expect(activated.next).not.toHaveBeenCalled();
    expect(String(activated.res.payload.profile.active_vehicle_id)).toBe(String(vehicleId));

    const profile = await call(localDelivery.getDriverProfile, { user: helperUser(driverId) });
    expect(profile.res.payload.activeVehicle).toBeTruthy();
    expect(profile.res.payload.activeVehicle.plate).toBe('ABC-1234');

    const foreign = await call(localDelivery.updateDriverVehicle, {
      user: helperUser(otherId), params: { vehicleId: String(vehicleId) },
      body: { plate: 'STOLEN-1' },
    });
    expect(foreign.next).toHaveBeenCalled();
    expect(foreign.next.error.status).toBe(404);
    const foreignList = await call(localDelivery.listDriverVehicles, { user: helperUser(otherId) });
    expect(foreignList.res.payload.vehicles).toHaveLength(0);
  });

  test('453: documents record expiry; the renewal sweep notifies once per window and never repeats', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    const in5Days = new Date(Date.now() + 5 * 86400000).toISOString();
    const in25Days = new Date(Date.now() + 25 * 86400000).toISOString();
    const yesterday = new Date(Date.now() - 86400000).toISOString();

    const created = await call(localDelivery.createDriverDocument, {
      user: helperUser(driverId),
      body: { documentType: 'license', title: 'Driver licence', expiresAt: in5Days },
    });
    expect(created.next).not.toHaveBeenCalled();
    expect(created.res.statusCode).toBe(201);
    await call(localDelivery.createDriverDocument, {
      user: helperUser(driverId),
      body: { documentType: 'insurance', title: 'Auto insurance', expiresAt: in25Days },
    });
    await call(localDelivery.createDriverDocument, {
      user: helperUser(driverId),
      body: { documentType: 'registration', title: 'Old registration', expiresAt: yesterday },
    });

    const listed = await call(localDelivery.listDriverDocuments, { user: helperUser(driverId) });
    expect(listed.res.payload.documents).toHaveLength(3);
    const licence = listed.res.payload.documents.find((doc) => doc.title === 'Driver licence');
    expect(licence.days_until_expiry).toBeGreaterThan(0);
    expect(licence.days_until_expiry).toBeLessThanOrEqual(5);

    const sent = [];
    const first = await sweepDriverDocumentRenewalReminders(pool, {
      send: async (notification) => { sent.push(notification); return { success: true }; },
    });
    // 5-day doc -> 7-day window; 25-day doc -> 30-day window; expired doc -> none.
    // The sweep covers every driver, so scope the assertions to this
    // test's driver (other suites leave rows in the shared test DB).
    const mine = sent.filter((n) => n.userId === driverId);
    expect(first.notified).toBeGreaterThanOrEqual(2);
    expect(mine).toHaveLength(2);
    expect(mine.map((n) => n.type)).toEqual(['driver_document_renewal', 'driver_document_renewal']);
    expect(mine.map((n) => n.data.windowDays).sort((a, b) => a - b)).toEqual([7, 30]);

    const sentAgain = [];
    const second = await sweepDriverDocumentRenewalReminders(pool, {
      send: async (notification) => { sentAgain.push(notification); return { success: true }; },
    });
    expect(second.notified).toBe(0);
    expect(sentAgain.filter((n) => n.userId === driverId)).toHaveLength(0);
  });

  test('D-56 (D-966): a new upload starts pending; ops verifies or rejects with a note, and re-deciding 409s', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    const opsId = await makeUser('admin');
    const in30Days = new Date(Date.now() + 30 * 86400000).toISOString();
    const created = await call(localDelivery.createDriverDocument, {
      user: helperUser(driverId),
      body: { documentType: 'license', title: 'New licence', expiresAt: in30Days },
    });
    expect(created.res.payload.document.verification_status).toBe('pending');

    const queue = await call(localDelivery.listDriverDocumentsForOps, { user: { id: opsId }, query: {} });
    expect(queue.next).not.toHaveBeenCalled();
    expect(queue.res.payload.documents.map((doc) => doc.id)).toContain(created.res.payload.document.id);

    const decided = await call(localDelivery.verifyDriverDocument, {
      user: { id: opsId }, params: { documentId: String(created.res.payload.document.id) },
      body: { decision: 'verified', note: 'Matches the licence on file.' },
    });
    expect(decided.next).not.toHaveBeenCalled();
    expect(decided.res.payload.document).toMatchObject({
      verification_status: 'verified', verified_by_user_id: opsId, verification_note: 'Matches the licence on file.',
    });
    expect(decided.res.payload.document.verified_at).toBeTruthy();

    const again = await call(localDelivery.verifyDriverDocument, {
      user: { id: opsId }, params: { documentId: String(created.res.payload.document.id) },
      body: { decision: 'rejected' },
    });
    expect(again.next.error).toMatchObject({ code: 'delivery_document_already_decided', statusCode: 409 });

    const second = await call(localDelivery.createDriverDocument, {
      user: helperUser(driverId),
      body: { documentType: 'insurance', title: 'Blurry scan', expiresAt: in30Days },
    });
    const rejected = await call(localDelivery.verifyDriverDocument, {
      user: { id: opsId }, params: { documentId: String(second.res.payload.document.id) },
      body: { decision: 'rejected', note: 'Unreadable; upload a clearer photo.' },
    });
    expect(rejected.res.payload.document).toMatchObject({
      verification_status: 'rejected', verification_note: 'Unreadable; upload a clearer photo.',
    });

    const bad = await call(localDelivery.verifyDriverDocument, {
      user: { id: opsId }, params: { documentId: '999999999' }, body: { decision: 'verified' },
    });
    expect(bad.next.error).toMatchObject({ code: 'delivery_not_found', statusCode: 404 });
  });

  test('454: structured service area persists; a bare string coerces to {}; a stored string never fails the gate', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    const structured = await call(localDelivery.selfServeDriverOnboarding, {
      user: helperUser(driverId),
      body: {
        insuranceAcknowledged: true, vehicleType: 'car', maxPayloadLbs: 100,
        serviceArea: { states: ['OH'], cities: ['Columbus'] },
      },
    });
    expect(structured.next).not.toHaveBeenCalled();
    expect(structured.res.payload.profile.service_area).toEqual({ states: ['OH'], cities: ['Columbus'] });

    const bare = await makeUser('helper', { defaultMode: 'helper' });
    const coerced = await call(localDelivery.selfServeDriverOnboarding, {
      user: helperUser(bare),
      body: { insuranceAcknowledged: true, vehicleType: 'car', serviceArea: 'Columbus, OH' },
    });
    expect(coerced.next).not.toHaveBeenCalled();
    expect(coerced.res.payload.profile.service_area).toEqual({});

    // A pre-fix row stored as a JSON string: read coerces it, and the
    // dispatch gate treats it as everywhere.
    const legacyId = await makeUser('helper', { defaultMode: 'helper' });
    await pool.query(
      `INSERT INTO delivery_driver_profiles
         (user_id, approved, active, vehicle_type, max_payload_lbs, equipment, service_area, insurance_acknowledged)
       VALUES ($1, TRUE, TRUE, 'car', 500, '{}', '"Columbus, OH"'::jsonb, TRUE)`,
      [legacyId],
    );
    const read = await call(localDelivery.getDriverProfile, { user: helperUser(legacyId) });
    expect(read.res.payload.profile.service_area).toEqual({});
    const legacyProfile = (await pool.query('SELECT * FROM delivery_driver_profiles WHERE user_id = $1', [legacyId])).rows[0];
    const customerId = await makeUser('customer');
    const job = await makeMarketplaceJob(customerId);
    const reasons = capabilityFailures(legacyProfile, job, { driver: true });
    expect(reasons).not.toContain('service_area');

    // A structured area passes jobs inside it and fails jobs outside it.
    const profile = (await pool.query('SELECT * FROM delivery_driver_profiles WHERE user_id = $1', [driverId])).rows[0];
    expect(capabilityFailures(profile, job, { driver: true })).not.toContain('service_area');
    const farJob = await makeMarketplaceJob(customerId, { originState: 'CA', destinationState: 'CA' });
    expect(capabilityFailures(profile, farJob, { driver: true })).toContain('service_area');
  });

  test('454b: upsertDriver persists the dispatch form fields it used to drop', async () => {
    const opsId = await makeUser('admin');
    const secondOpsId = await makeUser('admin');
    const driverId = await makeVerifiedDriver();
    const insuranceExpires = new Date(Date.now() + 90 * 86400000).toISOString();
    const availableFrom = new Date(Date.now() + 86400000).toISOString();
    const availableUntil = new Date(Date.now() + 30 * 86400000).toISOString();
    const { res, next } = await approveDriver(opsId, secondOpsId, {
      userId: driverId, vehicleType: 'van', maxPayloadLbs: 800,
      serviceArea: { states: ['OH'] }, maxPieces: 6,
      fragileSupported: true, perishableSupported: false,
      insuranceExpiresAt: insuranceExpires, availableFrom, availableUntil,
      insuranceAcknowledged: true,
    });
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(201);
    expect(res.payload.driver.service_area).toEqual({ states: ['OH'] });
    expect(res.payload.driver.max_pieces).toBe(6);
    expect(res.payload.driver.fragile_supported).toBe(true);
    expect(new Date(res.payload.driver.insurance_expires_at).getTime())
      .toBe(new Date(insuranceExpires).getTime());
    expect(new Date(res.payload.driver.available_from).getTime())
      .toBe(new Date(availableFrom).getTime());
    expect(new Date(res.payload.driver.available_until).getTime())
      .toBe(new Date(availableUntil).getTime());
  });

  test('454c: PATCH driver-profile updates only the fields sent and keeps approval', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    await pool.query(
      `INSERT INTO delivery_driver_profiles
         (user_id, approved, active, vehicle_type, max_payload_lbs, equipment, service_area, insurance_acknowledged, max_pieces)
       VALUES ($1, TRUE, TRUE, 'car', 300, '{}', '{"states":["OH"]}'::jsonb, TRUE, 2)`,
      [driverId],
    );
    const { res, next } = await call(localDelivery.updateOwnDriverProfile, {
      user: helperUser(driverId),
      body: { serviceArea: { states: ['OH', 'PA'] } },
    });
    expect(next).not.toHaveBeenCalled();
    expect(res.payload.profile.approved).toBe(true);
    expect(res.payload.profile.service_area).toEqual({ states: ['OH', 'PA'] });
    expect(res.payload.profile.vehicle_type).toBe('car');
    expect(res.payload.profile.max_pieces).toBe(2);
  });

  test('455: readiness checklist renders the gate as pass/fail/warn, with and without a job', async () => {
    // No profile at all: everything fails.
    const nobodyId = await makeUser('helper', { defaultMode: 'helper' });
    const none = await call(localDelivery.getDriverReadiness, {
      user: helperUser(nobodyId), query: {},
    });
    expect(none.next).not.toHaveBeenCalled();
    const noneByKey = Object.fromEntries(none.res.payload.checklist.map((item) => [item.key, item.status]));
    expect(noneByKey.approval).toBe('fail');
    expect(noneByKey.documents).toBe('fail');
    expect(noneByKey.vehicle).toBe('fail');

    // Pending profile: approval fails; everything else is profile-scoped.
    const pendingId = await makeUser('helper', { defaultMode: 'helper' });
    await call(localDelivery.selfServeDriverOnboarding, {
      user: helperUser(pendingId),
      body: { insuranceAcknowledged: true, vehicleType: 'car', maxPayloadLbs: 500, maxPieces: 3 },
    });
    const pending = await call(localDelivery.getDriverReadiness, {
      user: helperUser(pendingId), query: {},
    });
    const pendingByKey = Object.fromEntries(pending.res.payload.checklist.map((item) => [item.key, item.status]));
    expect(pendingByKey.approval).toBe('fail');
    expect(pendingByKey.insurance).toBe('pass');
    expect(pendingByKey.pieces).toBe('pass');

    // Approved profile, OH area, expiring licence: documents warn,
    // approval passes; a CA job fails serviceArea, an OH job passes it.
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    await pool.query(
      `INSERT INTO delivery_driver_profiles
         (user_id, approved, active, vehicle_type, max_payload_lbs, cargo_length_in, cargo_width_in, cargo_height_in,
          equipment, service_area, insurance_acknowledged, max_pieces, insurance_expires_at)
       VALUES ($1, TRUE, TRUE, 'car', 500, 40, 40, 40, '{}', '{"states":["OH"]}'::jsonb, TRUE, 3, NOW() + INTERVAL '90 days')`,
      [driverId],
    );
    await call(localDelivery.createDriverDocument, {
      user: helperUser(driverId),
      body: { documentType: 'license', title: 'Licence', expiresAt: new Date(Date.now() + 5 * 86400000).toISOString() },
    });
    const customerId = await makeUser('customer');
    const ohJob = await makeMarketplaceJob(customerId);
    const caJob = await makeMarketplaceJob(customerId, { originState: 'CA', destinationState: 'CA' });

    const ready = await call(localDelivery.getDriverReadiness, {
      user: helperUser(driverId), query: { jobId: String(ohJob.id) },
    });
    const readyByKey = Object.fromEntries(ready.res.payload.checklist.map((item) => [item.key, item.status]));
    expect(readyByKey.approval).toBe('pass');
    expect(readyByKey.serviceArea).toBe('pass');
    expect(readyByKey.documents).toBe('warn');

    const far = await call(localDelivery.getDriverReadiness, {
      user: helperUser(driverId), query: { jobId: String(caJob.id) },
    });
    const farByKey = Object.fromEntries(far.res.payload.checklist.map((item) => [item.key, item.status]));
    expect(farByKey.serviceArea).toBe('fail');
    expect(far.res.payload.checklist.find((item) => item.key === 'serviceArea').fix).toBe('service-area');
  });

  test('455b (G9-A1): the insurance-expiry fix points at the profile editor, not documents', async () => {
    // The claim gate reads profile.insurance_expires_at and never reads
    // driver_documents, so a documents fix link cannot fix this row.
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    await pool.query(
      `INSERT INTO delivery_driver_profiles
         (user_id, approved, active, vehicle_type, max_payload_lbs, cargo_length_in, cargo_width_in, cargo_height_in,
          equipment, service_area, insurance_acknowledged, max_pieces, insurance_expires_at)
       VALUES ($1, TRUE, TRUE, 'car', 500, 40, 40, 40, '{}', '{"states":["OH"]}'::jsonb, TRUE, 3, NOW() - INTERVAL '5 days')`,
      [driverId],
    );
    const customerId = await makeUser('customer');
    const job = await makeMarketplaceJob(customerId);
    const withJob = await call(localDelivery.getDriverReadiness, {
      user: helperUser(driverId), query: { jobId: String(job.id) },
    });
    const expiryRow = withJob.res.payload.checklist.find((item) => item.key === 'insuranceExpiry');
    expect(expiryRow.status).toBe('fail');
    expect(expiryRow.fix).toBe('profile');

    // No expiry recorded at all: the warn row points at the profile too.
    const noExpiryId = await makeUser('helper', { defaultMode: 'helper' });
    await pool.query(
      `INSERT INTO delivery_driver_profiles
         (user_id, approved, active, vehicle_type, max_payload_lbs, equipment, service_area, insurance_acknowledged, max_pieces)
       VALUES ($1, TRUE, TRUE, 'car', 500, '{}', '{"states":["OH"]}'::jsonb, TRUE, 3)`,
      [noExpiryId],
    );
    const noExpiry = await call(localDelivery.getDriverReadiness, {
      user: helperUser(noExpiryId), query: {},
    });
    const warnRow = noExpiry.res.payload.checklist.find((item) => item.key === 'insuranceExpiry');
    expect(warnRow.status).toBe('warn');
    expect(warnRow.detail).toBe('no_expiry_recorded');
    expect(warnRow.fix).toBe('profile');
  });

  test('451b (G9-A1, D-2061): PATCH driver-profile updates capacity, insurance expiry, and the availability window, and material changes return approval to re-review', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    await pool.query(
      `INSERT INTO delivery_driver_profiles
         (user_id, approved, active, vehicle_type, max_payload_lbs, equipment, service_area, insurance_acknowledged, max_pieces)
       VALUES ($1, TRUE, TRUE, 'car', 300, '{}', '{"states":["OH"]}'::jsonb, TRUE, 2)`,
      [driverId],
    );
    const insuranceExpires = new Date(Date.now() + 180 * 86400000).toISOString();
    const availableFrom = new Date(Date.now() + 86400000).toISOString();
    const availableUntil = new Date(Date.now() + 60 * 86400000).toISOString();
    const { res, next } = await call(localDelivery.updateOwnDriverProfile, {
      user: helperUser(driverId),
      body: {
        maxPayloadLbs: 900, maxPieces: 5, insuranceExpiresAt: insuranceExpires,
        availableFrom, availableUntil, fragileSupported: true,
      },
    });
    expect(next).not.toHaveBeenCalled();
    expect(res.payload.profile.approved).toBe(false);
    expect(res.payload.pendingApproval).toBe(true);
    expect(res.payload.approvalReset).toBe(true);
    expect(Number(res.payload.profile.max_payload_lbs)).toBe(900);
    expect(res.payload.profile.max_pieces).toBe(5);
    expect(res.payload.profile.fragile_supported).toBe(true);
    expect(new Date(res.payload.profile.insurance_expires_at).getTime())
      .toBe(new Date(insuranceExpires).getTime());
    expect(new Date(res.payload.profile.available_from).getTime())
      .toBe(new Date(availableFrom).getTime());
    expect(new Date(res.payload.profile.available_until).getTime())
      .toBe(new Date(availableUntil).getTime());
    // Untouched fields survive the PATCH.
    expect(res.payload.profile.vehicle_type).toBe('car');
    expect(res.payload.profile.service_area).toEqual({ states: ['OH'] });
  });

  test('451c (G9-A1): onboarding collects the availability window', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    const availableFrom = new Date(Date.now() + 86400000).toISOString();
    const availableUntil = new Date(Date.now() + 30 * 86400000).toISOString();
    const { res, next } = await call(localDelivery.selfServeDriverOnboarding, {
      user: helperUser(driverId),
      body: {
        insuranceAcknowledged: true, vehicleType: 'car', maxPayloadLbs: 100,
        availableFrom, availableUntil,
      },
    });
    expect(next).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(201);
    expect(new Date(res.payload.profile.available_from).getTime())
      .toBe(new Date(availableFrom).getTime());
    expect(new Date(res.payload.profile.available_until).getTime())
      .toBe(new Date(availableUntil).getTime());
  });

  test('452b (G9-A12): vehicle PATCH fixes a plate typo and keeps the active vehicle', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    await call(localDelivery.selfServeDriverOnboarding, {
      user: helperUser(driverId),
      body: { insuranceAcknowledged: true, vehicleType: 'van', maxPayloadLbs: 500 },
    });
    const created = await call(localDelivery.createDriverVehicle, {
      user: helperUser(driverId),
      body: { vehicleType: 'van', maxPayloadLbs: 1200, plate: 'ABC-123', make: 'Ford', model: 'Transit', year: 2022 },
    });
    const vehicleId = created.res.payload.vehicle.id;
    await call(localDelivery.activateDriverVehicle, {
      user: helperUser(driverId), params: { vehicleId: String(vehicleId) },
    });
    const edited = await call(localDelivery.updateDriverVehicle, {
      user: helperUser(driverId), params: { vehicleId: String(vehicleId) },
      body: { plate: 'ABC-1234' },
    });
    expect(edited.next).not.toHaveBeenCalled();
    expect(edited.res.payload.vehicle.plate).toBe('ABC-1234');
    expect(edited.res.payload.vehicle.make).toBe('Ford');
    const profile = await call(localDelivery.getDriverProfile, { user: helperUser(driverId) });
    expect(String(profile.res.payload.profile.active_vehicle_id)).toBe(String(vehicleId));
  });

  test('453b (G9-A12): document PATCH changes an expiry and resets reminder stamps', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    const created = await call(localDelivery.createDriverDocument, {
      user: helperUser(driverId),
      body: { documentType: 'license', title: 'Licence', expiresAt: new Date(Date.now() + 5 * 86400000).toISOString() },
    });
    const docId = created.res.payload.document.id;
    // The 30-day reminder already went out for this document.
    await pool.query('UPDATE driver_documents SET reminder_30_sent_at = NOW() WHERE id = $1', [docId]);
    const titleOnly = await call(localDelivery.updateDriverDocument, {
      user: helperUser(driverId), params: { documentId: String(docId) },
      body: { title: 'Licence (renamed)' },
    });
    expect(titleOnly.next).not.toHaveBeenCalled();
    expect(titleOnly.res.payload.document.reminder_30_sent_at).not.toBeNull();
    const newExpiry = new Date(Date.now() + 400 * 86400000).toISOString();
    const edited = await call(localDelivery.updateDriverDocument, {
      user: helperUser(driverId), params: { documentId: String(docId) },
      body: { expiresAt: newExpiry, title: 'Licence (renewed)' },
    });
    expect(edited.next).not.toHaveBeenCalled();
    expect(new Date(edited.res.payload.document.expires_at).getTime())
      .toBe(new Date(newExpiry).getTime());
    const { rows: [stored] } = await pool.query('SELECT reminder_30_sent_at FROM driver_documents WHERE id = $1', [docId]);
    expect(stored.reminder_30_sent_at).toBeNull();
  });

  test('451d (G9-A8): approval notifies the driver once, with a non-empty localized title', async () => {
    const opsId = await makeUser('admin');
    const secondOpsId = await makeUser('admin');
    const driverId = await makeVerifiedDriver();
    await call(localDelivery.selfServeDriverOnboarding, {
      user: helperUser(driverId),
      body: { insuranceAcknowledged: true, vehicleType: 'car', maxPayloadLbs: 100 },
    });
    const approved = await approveDriver(opsId, secondOpsId, {
      userId: driverId, vehicleType: 'car', maxPayloadLbs: 100, insuranceAcknowledged: true,
    });
    expect(approved.next).not.toHaveBeenCalled();
    const { rows } = await pool.query(
      `SELECT type, title, body FROM notifications WHERE user_id = $1 AND type = 'driver_approved'`,
      [driverId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].title).toBeTruthy();
    expect(rows[0].title).toBe('Driver profile approved');
    expect(rows[0].body).toContain('claim deliveries');
    // A repeat upsert (ops updating fields on an approved profile) stays silent.
    await call(localDelivery.upsertDriver, {
      user: { id: opsId, role: 'admin' },
      body: { userId: driverId, vehicleType: 'van', maxPayloadLbs: 200, insuranceAcknowledged: true },
    });
    const { rows: again } = await pool.query(
      `SELECT id FROM notifications WHERE user_id = $1 AND type = 'driver_approved'`,
      [driverId],
    );
    expect(again).toHaveLength(1);
  });

  test('451e (G9-A8): payout approve and mark-paid notify the driver, in order', async () => {
    const approverId = await makeUser('admin');
    const payerId = await makeUser('admin');
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    const customerId = await makeUser('customer');
    const job = await makeMarketplaceJob(customerId);
    // The shared fixture has a canonical capture/ledger. Exercise the
    // legal custody transitions; merely posting a job cannot earn payout.
    await pool.query("UPDATE delivery_jobs SET status='assigned',dispatch_state='assigned',helper_user_id=$2,assigned_at=NOW() WHERE id=$1",[job.id,driverId]);
    await pool.query("UPDATE delivery_jobs SET status='picked_up',picked_up_at=NOW() WHERE id=$1",[job.id]);
    await pool.query("UPDATE delivery_jobs SET status='in_transit' WHERE id=$1",[job.id]);
    await pool.query("UPDATE delivery_jobs SET status='delivered',dispatch_state='completed',delivered_at=NOW(),proof_verified_at=NOW() WHERE id=$1",[job.id]);
    const { rows: [payout] } = await pool.query(
      `INSERT INTO delivery_driver_payouts (delivery_job_id, driver_user_id, payout_cents, status)
       VALUES ($1, $2, 700, 'accrued') RETURNING *`,
      [job.id, driverId],
    );
    const approved = await call(localDelivery.approveDriverPayout, {
      user: { id: approverId, role: 'admin' }, params: { payoutId: String(payout.id) }, body: {},
    });
    expect(approved.next).not.toHaveBeenCalled();
    expect(approved.res.payload.payout.status).toBe('approved');
    const { rows: approvedNotes } = await pool.query(
      `SELECT type, title FROM notifications WHERE user_id = $1 AND type = 'driver_payout_approved'`,
      [driverId],
    );
    expect(approvedNotes).toHaveLength(1);
    expect(approvedNotes[0].title).toBe('Driver payout approved');

    // G9-B8 (D-745): the rail gate reads the credit flag, and another
    // suite in a full run can delete the flag row — ensure it is on (the
    // pattern investSettlement/creditCashoutLifecycle use). The mocked
    // Stripe retrieve returns the transfer that paid this payout (700
    // USD cents, not reversed).
    await pool.query(`UPDATE feature_flags SET is_enabled = true WHERE key = 'oxsteed_credit_enabled'`);
    await pool.query(`INSERT INTO feature_flags (key, is_enabled) SELECT 'oxsteed_credit_enabled', true WHERE NOT EXISTS (SELECT 1 FROM feature_flags WHERE key = 'oxsteed_credit_enabled')`);
    // D-2115: mark-paid fails closed without a recorded destination, so
    // the driver carries a recorded connect account and the mock
    // transfer names it. Unique ids per run: stripe_account_id is
    // UNIQUE and the shared disposable DB keeps rows from earlier runs.
    const destinationAccountId = `acct_g9a_${crypto.randomUUID().replace(/-/g, '')}`;
    await pool.query(
      `INSERT INTO connect_accounts (user_id, stripe_account_id, payouts_enabled, charges_enabled)
       VALUES ($1, $2, TRUE, TRUE)`,
      [driverId, destinationAccountId],
    );
    const transferId = `tr_test${crypto.randomUUID().replace(/-/g, '')}`;
    mockTransfersRetrieve.mockResolvedValue({ id: transferId, amount: 700, currency: 'usd', reversed: false, amount_reversed: 0, destination: destinationAccountId });
    const self = await call(localDelivery.markDriverPayoutPaid, {
      user: { id: approverId, role: 'admin' },
      params:{payoutId:String(payout.id)}, body:{paymentReference:transferId},
    });
    expect(self.next.error).toMatchObject({code:'driver_payout_self_mark_paid',status:403});
    expect(mockTransfersRetrieve).not.toHaveBeenCalled();
    mockTransfersRetrieve.mockResolvedValueOnce({id:transferId,amount:701,currency:'usd',reversed:false,amount_reversed:0,destination:destinationAccountId});
    const mismatch=await call(localDelivery.markDriverPayoutPaid,{
      user:{id:payerId,role:'admin'},params:{payoutId:String(payout.id)},body:{paymentReference:transferId},
    });
    expect(mismatch.next.error).toMatchObject({code:'driver_payout_reference_amount_mismatch'});
    expect((await pool.query('SELECT status FROM delivery_driver_payouts WHERE id=$1',[payout.id])).rows[0].status).toBe('approved');
    mockTransfersRetrieve.mockResolvedValueOnce({id:transferId,amount:700,currency:'usd',reversed:false,amount_reversed:1,destination:destinationAccountId});
    const partialReversal=await call(localDelivery.markDriverPayoutPaid,{
      user:{id:payerId,role:'admin'},params:{payoutId:String(payout.id)},body:{paymentReference:transferId},
    });
    expect(partialReversal.next.error).toMatchObject({code:'driver_payout_reference_reversed'});
    expect((await pool.query('SELECT status FROM delivery_driver_payouts WHERE id=$1',[payout.id])).rows[0].status).toBe('approved');
    const paid = await call(localDelivery.markDriverPayoutPaid, {
      user: { id: payerId, role: 'admin' },
      params: { payoutId: String(payout.id) },
      body: { paymentReference: transferId },
    });
    expect(paid.next).not.toHaveBeenCalled();
    expect(paid.res.payload.payout.status).toBe('paid');
    const { rows: paidNotes } = await pool.query(
      `SELECT type, title FROM notifications WHERE user_id = $1 AND type = 'driver_payout_paid'`,
      [driverId],
    );
    expect(paidNotes).toHaveLength(1);
    expect(paidNotes[0].title).toBe('Driver payout paid');
  });

  test('451f (N16 remainder, D-651): voiding a payout notifies the driver once', async () => {
    const voiderId = await makeUser('admin');
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    const customerId = await makeUser('customer');
    const job = await makeMarketplaceJob(customerId);
    const { rows: [payout] } = await pool.query(
      `INSERT INTO delivery_driver_payouts (delivery_job_id, driver_user_id, payout_cents, status)
       VALUES ($1, $2, 700, 'accrued') RETURNING *`,
      [job.id, driverId],
    );
    const voided = await call(localDelivery.voidDriverPayout, {
      user: { id: voiderId, role: 'admin' }, params: { payoutId: String(payout.id) }, body: {},
    });
    expect(voided.next).not.toHaveBeenCalled();
    expect(voided.res.payload.payout.status).toBe('voided');
    const { rows: voidedNotes } = await pool.query(
      `SELECT type, title FROM notifications WHERE user_id = $1 AND type = 'driver_payout_voided'`,
      [driverId],
    );
    expect(voidedNotes).toHaveLength(1);
    expect(voidedNotes[0].title).toBe('Driver payout voided');
    // A repeat void stays silent: the same idempotency key covers it.
    await call(localDelivery.voidDriverPayout, {
      user: { id: voiderId, role: 'admin' }, params: { payoutId: String(payout.id) }, body: {},
    });
    const { rows: again } = await pool.query(
      `SELECT id FROM notifications WHERE user_id = $1 AND type = 'driver_payout_voided'`,
      [driverId],
    );
    expect(again).toHaveLength(1);
  });

  test('455c (G9-A15): a failed claim carries the server reasons for the client to render', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    await pool.query(
      `INSERT INTO delivery_driver_profiles
         (user_id, approved, active, vehicle_type, max_payload_lbs, cargo_length_in, cargo_width_in, cargo_height_in,
          equipment, service_area, insurance_acknowledged, max_pieces, insurance_expires_at, available)
       VALUES ($1, TRUE, TRUE, 'car', 500, 40, 40, 40, '{}', '{"states":["OH"]}'::jsonb, TRUE, 1, NOW() + INTERVAL '90 days', TRUE)`,
      [driverId],
    );
    // D-2062: claim binds the active vehicle; give one that fits so the
    // profile pieces limit is the refusal under test.
    const { rows: [vehicle] } = await pool.query(
      `INSERT INTO delivery_vehicles (label, vehicle_type, max_payload_lbs, cargo_length_in, cargo_width_in, cargo_height_in,
          equipment, max_pieces, fragile_supported, perishable_supported, insurance_acknowledged, service_area, owner_user_id)
       VALUES ('Fixture Van', 'van', 500, 40, 40, 40, '{}', 10, TRUE, TRUE, TRUE, '{}', $1) RETURNING id`,
      [driverId],
    );
    await pool.query('UPDATE delivery_driver_profiles SET active_vehicle_id = $2 WHERE user_id = $1', [driverId, vehicle.id]);
    const customerId = await makeUser('customer');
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
          8, 'medium', 20, 5,
          '{}', 1000, 700, NOW() + INTERVAL '24 hours', NOW() + INTERVAL '26 hours',
          NOW() + INTERVAL '24 hours', NOW() + INTERVAL '28 hours')
       RETURNING *`,
      [`DLV-G9A-${crypto.randomBytes(4).toString('hex').toUpperCase()}`, customerId],
    );
    await seedCapturedDeliveryPayment(pool,job);
    await expect(claimAction({
      params: { id: String(job.id) },
      body: {},
      user: helperUser(driverId),
      headers: { 'idempotency-key': `g9a-claim-capacity-${driverId.slice(0, 8)}` },
    })).rejects.toMatchObject({
      code: 'delivery_capacity_mismatch',
      fields: { reasons: expect.arrayContaining(['pieces']) },
    });
  });
});
