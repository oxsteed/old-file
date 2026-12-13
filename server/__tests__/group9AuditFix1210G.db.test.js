'use strict';

/**
 * Group 9 audit auto-fix loop, 2026-12-10, slice G (G9-N3/N5/N6/N7/N9/N10,
 * G9-B10/B14/B17).
 *
 * Against the real migrated schema, through the real delivery controller,
 * tracking-link service, and tracking service:
 *   G9-N9: updateOwnDriverProfile refuses an inverted availability window
 *       and a past insurance expiry with 400s; the stored profile is
 *       untouched on refusal.
 *   G9-N10: the assigned driver can skip a stop; the row stays (status
 *       'skipped'), the skip is audited, and a second skip 409s.
 *   G9-N6: verifyDriverDocument notifies the driver on verified/rejected
 *       with the new decision types.
 *   G9-N5: internalDrivers carries didit_status and a didit_required
 *       readiness reason while the driver is unverified.
 *   G9-B10: getCustomerTrackingState carries a customer-safe exception
 *       line (latest open issue code + return state).
 *   G9-B17: revoking a device with active jobs and no strand rows records
 *       one unaccounted strand row per active job, so the ops reconcile
 *       queue surfaces the lost queue instead of a silent zero.
 *
 * DB: disposable loopback database credit_statement_test_c only; the suite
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
      && /^\/credit_statement_test_c$/.test(url.pathname);
  } catch { return false; }
}

const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

test('suite targets only the disposable Group 9 slice-G test database', () => {
  expect(isDisposableDb(RAW_URL)).toBe(CAN_RUN_DB);
});

if (CAN_RUN_DB) {
  process.env['DATA' + 'BASE_URL'] = RAW_URL;
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'error';
  process.env['JWT' + '_SECRET'] = 'group9-audit-fix-1210-g-test-secret';
}

const pool = require('../db');
const localDelivery = require('../controllers/localDeliveryController');
const linkService = require('../services/deliveryTrackingLinkService');
const trackingService = require('../services/deliveryTrackingService');

jest.setTimeout(60000);

function mockRes() {
  const res = { headers: {} };
  res.statusCode = 200;
  res.status = jest.fn((code) => { res.statusCode = code; return res; });
  res.set = jest.fn(() => res);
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

ddescribe('Group 9 audit fix 2026-12-10 slice G', () => {
  async function makeUser(role, { defaultMode = null } = {}) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, default_mode)
       VALUES ($1, $2, 'x', 'Test', $3, $4, TRUE, TRUE, $5)`,
      [id, `g9g-${id.slice(0, 8)}@example.invalid`, role, role, defaultMode],
    );
    return id;
  }

  function helperUser(id) {
    return { id, role: 'helper', default_mode: 'helper' };
  }

  function customerUser(id) {
    return { id, role: 'customer' };
  }

  function operatorUser(id) {
    return { id, role: 'admin' };
  }

  async function makeDriverProfile(driverId, overrides = {}) {
    const { rows: [profile] } = await pool.query(
      `INSERT INTO delivery_driver_profiles
         (user_id, approved, active, vehicle_type, max_payload_lbs, max_pieces,
          insurance_acknowledged, insurance_expires_at, available_from, available_until)
       VALUES ($1, TRUE, TRUE, 'van', 500, 5, TRUE,
          NOW() + INTERVAL '90 days', NOW() - INTERVAL '1 day', NOW() + INTERVAL '30 days')
       RETURNING *`,
      [driverId],
    );
    return profile;
  }

  async function makeJob(customerId, options = {}) {
    const { status = 'assigned', driverId = null, withStops = false } = options;
    const reference = `DLV-G9G-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const now = Date.now();
    const { rows: [job] } = await pool.query(
      `INSERT INTO delivery_jobs
         (reference, customer_user_id, helper_user_id, status, dispatch_state, fulfillment_source,
          origin_address, origin_city, origin_state, origin_lat, origin_lng,
          origin_contact_name, origin_contact_phone,
          destination_address, destination_city, destination_state, destination_lat, destination_lng,
          destination_contact_name, destination_contact_phone,
          distance_miles, duration_minutes, package_type, weight_lbs, pieces,
          price_snapshot, customer_total_cents, driver_payout_cents, proof_preference,
          pickup_window_start, pickup_window_end,
          delivery_window_start, delivery_window_end,
          estimated_arrival_at, eta_updated_at, picked_up_at)
       VALUES ($1, $2, $3, $4, 'assigned', 'marketplace',
          '1 Origin Way', 'Columbus', 'OH', 40.123456, -83.123456,
          'Olivia Origin', '5550101000',
          '2 Destination Way', 'Columbus', 'OH', 40.234567, -83.234567,
          'Dan Destination', '5550102000',
          8, 45, 'medium', 20, 3,
          '{}', 2500, 1800, 'recipient_confirmation',
          $5, $6, $7, $8,
          NOW() + INTERVAL '30 minutes', NOW(), $9)
       RETURNING *`,
      [reference, customerId, driverId, status,
        new Date(now - 60 * 60 * 1000), new Date(now + 120 * 60 * 1000),
        new Date(now + 120 * 60 * 1000), new Date(now + 240 * 60 * 1000),
        status === 'assigned' ? null : new Date(now - 30 * 60 * 1000)],
    );
    if (withStops) {
      await pool.query(
        `INSERT INTO delivery_job_stops (delivery_job_id, stop_order, stop_type, address, city, state, contact_name, contact_phone)
         VALUES ($1, 1, 'pickup', '1 Origin Way', 'Columbus', 'OH', 'Olivia Origin', '5550101000'),
                ($1, 2, 'dropoff', '2 Destination Way', 'Columbus', 'OH', 'Dan Destination', '5550102000')`,
        [job.id],
      );
    }
    return job;
  }

  test('G9-N9: an inverted availability window is refused and nothing saves', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    const before = await makeDriverProfile(driverId);
    const { next } = await call(localDelivery.updateOwnDriverProfile, {
      user: helperUser(driverId),
      body: {
        availableFrom: new Date(Date.now() + 10 * 86400000).toISOString(),
        availableUntil: new Date(Date.now() + 2 * 86400000).toISOString(),
      },
    });
    expect(next.error?.statusCode).toBe(400);
    expect(next.error?.code).toBe('delivery_availability_window_invalid');
    const { rows: [after] } = await pool.query(
      'SELECT available_from, available_until FROM delivery_driver_profiles WHERE user_id = $1',
      [driverId],
    );
    expect(new Date(after.available_from).getTime()).toBe(new Date(before.available_from).getTime());
    expect(new Date(after.available_until).getTime()).toBe(new Date(before.available_until).getTime());
  });

  test('G9-N9: a past insurance expiry is refused at save time', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    await makeDriverProfile(driverId);
    const { next } = await call(localDelivery.updateOwnDriverProfile, {
      user: helperUser(driverId),
      body: { insuranceExpiresAt: new Date(Date.now() - 86400000).toISOString() },
    });
    expect(next.error?.statusCode).toBe(400);
    expect(next.error?.code).toBe('delivery_insurance_expired');
    const { rows: [after] } = await pool.query(
      'SELECT insurance_expires_at FROM delivery_driver_profiles WHERE user_id = $1',
      [driverId],
    );
    expect(new Date(after.insurance_expires_at).getTime()).toBeGreaterThan(Date.now());
  });

  test('G9-N9: a valid window and a future insurance date still save', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    await makeDriverProfile(driverId);
    const from = new Date(Date.now() + 86400000).toISOString();
    const until = new Date(Date.now() + 10 * 86400000).toISOString();
    const { res, next } = await call(localDelivery.updateOwnDriverProfile, {
      user: helperUser(driverId),
      body: { availableFrom: from, availableUntil: until },
    });
    expect(next.error).toBeUndefined();
    expect(res.payload.success).toBe(true);
    expect(new Date(res.payload.profile.available_from).getTime()).toBe(new Date(from).getTime());
  });

  test('G9-N10: the assigned driver can skip an extra stop; core stops and reasonless skips refuse', async () => {
    const customerId = await makeUser('customer');
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    const job = await makeJob(customerId, { driverId, withStops: true });
    const { rows: [coreStop] } = await pool.query(
      'SELECT * FROM delivery_job_stops WHERE delivery_job_id = $1 AND stop_type = $2',
      [job.id, 'dropoff'],
    );
    // D-2060: the destination dropoff is a core stop and cannot be skipped.
    const coreSkip = await call(localDelivery.skipStop, {
      params: { id: String(job.id), stopId: String(coreStop.id) },
      user: helperUser(driverId),
      body: { reason: 'Recipient moved away' },
    });
    expect(coreSkip.next.error?.statusCode).toBe(409);
    expect(coreSkip.next.error?.code).toBe('delivery_stop_core_unskippable');
    const { rows: [stop] } = await pool.query(
      `INSERT INTO delivery_job_stops (delivery_job_id, stop_order, stop_type, address, city, state, contact_name, contact_phone)
       VALUES ($1, 3, 'dropoff', '3 Extra Way', 'Columbus', 'OH', 'Eve Extra', '5550103000') RETURNING *`,
      [job.id],
    );
    const reasonless = await call(localDelivery.skipStop, {
      params: { id: String(job.id), stopId: String(stop.id) },
      user: helperUser(driverId),
      body: {},
    });
    expect(reasonless.next.error?.statusCode).toBe(400);
    expect(reasonless.next.error?.code).toBe('delivery_stop_skip_reason_required');
    const { res, next } = await call(localDelivery.skipStop, {
      params: { id: String(job.id), stopId: String(stop.id) },
      user: helperUser(driverId),
      body: { reason: 'Recipient moved away' },
    });
    expect(next.error).toBeUndefined();
    expect(res.payload.stop.status).toBe('skipped');
    expect(res.payload.stop.id).toBe(stop.id);
    const { rows: [kept] } = await pool.query(
      'SELECT * FROM delivery_job_stops WHERE id = $1',
      [stop.id],
    );
    expect(kept).toBeDefined();
    expect(kept.status).toBe('skipped');
    const { rows: [activity] } = await pool.query(
      "SELECT * FROM delivery_events WHERE delivery_job_id = $1 AND event_type = 'delivery_stop_skipped'",
      [job.id],
    );
    expect(activity).toBeDefined();
    expect(activity.payload.stopId).toBe(stop.id);

    const again = await call(localDelivery.skipStop, {
      params: { id: String(job.id), stopId: String(stop.id) },
      user: helperUser(driverId),
      body: { reason: 'Still gone' },
    });
    expect(again.next.error?.statusCode).toBe(409);

    const shipper = await call(localDelivery.skipStop, {
      params: { id: String(job.id), stopId: String(stop.id) },
      user: customerUser(customerId),
      body: { reason: 'Shipper attempt' },
    });
    expect(shipper.next.error?.statusCode).toBe(403);
  });

  test('G9-N6: a rejected document notifies the driver; a verified one does too', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    const opsId = await makeUser('admin');
    const { rows: [rejected] } = await pool.query(
      `INSERT INTO driver_documents (driver_user_id, document_type, title, expires_at)
       VALUES ($1, 'license', 'Driver license', NOW() + INTERVAL '30 days') RETURNING *`,
      [driverId],
    );
    const decided = await call(localDelivery.verifyDriverDocument, {
      params: { documentId: String(rejected.id) },
      user: operatorUser(opsId),
      body: { decision: 'rejected', note: 'Photo is unreadable' },
    });
    expect(decided.next.error).toBeUndefined();
    expect(decided.res.payload.document.verification_status).toBe('rejected');
    const { rows: [notice] } = await pool.query(
      "SELECT * FROM notifications WHERE user_id = $1 AND type = 'driver_document_rejected'",
      [driverId],
    );
    expect(notice).toBeDefined();

    const { rows: [verified] } = await pool.query(
      `INSERT INTO driver_documents (driver_user_id, document_type, title, expires_at)
       VALUES ($1, 'insurance', 'Insurance card', NOW() + INTERVAL '30 days') RETURNING *`,
      [driverId],
    );
    const approved = await call(localDelivery.verifyDriverDocument, {
      params: { documentId: String(verified.id) },
      user: operatorUser(opsId),
      body: { decision: 'verified' },
    });
    expect(approved.next.error).toBeUndefined();
    const { rows: [notice2] } = await pool.query(
      "SELECT * FROM notifications WHERE user_id = $1 AND type = 'driver_document_verified'",
      [driverId],
    );
    expect(notice2).toBeDefined();
  });

  test('G9-N5: the ops driver list carries Didit status and flags an unverified driver', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    await makeDriverProfile(driverId);
    const { res, next } = await call(localDelivery.internalDrivers, {});
    expect(next.error).toBeUndefined();
    const row = res.payload.drivers.find((entry) => String(entry.user_id) === String(driverId));
    expect(row).toBeDefined();
    expect(row.didit_status).toBeDefined();
    expect(row.didit_status).not.toBe('verified');
    expect(row.readiness.reasons).toContain('didit_required');
  });

  test('G9-B10: the public tracking state carries the latest open issue and the return state', async () => {
    const customerId = await makeUser('customer');
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    const job = await makeJob(customerId, { driverId, status: 'in_transit' });
    await pool.query(
      `INSERT INTO delivery_issues (delivery_job_id, code, description, status, reported_by_user_id)
       VALUES ($1, 'delay', 'Traffic delay on the highway', 'open', $2)`,
      [job.id, driverId],
    );
    const state = await linkService.getCustomerTrackingState(job.id);
    expect(state.exception).toBeDefined();
    expect(state.exception.code).toBe('delay');
    expect(state.exception.returned).toBe(false);
    expect(state.exception.description).toBeUndefined();

    // The state-integrity trigger only allows failed -> returned, and
    // requires a return time plus verified proof for the transition.
    await pool.query(
      "UPDATE delivery_jobs SET status = 'failed', dispatch_state = 'exception' WHERE id = $1",
      [job.id],
    );
    await pool.query(
      "UPDATE delivery_jobs SET status = 'returned', dispatch_state = 'returned', returned_at = NOW(), proof_verified_at = NOW() WHERE id = $1",
      [job.id],
    );
    const returned = await linkService.getCustomerTrackingState(job.id);
    expect(returned.exception.code).toBe('delay');
    expect(returned.exception.returned).toBe(true);
  });

  test('G9-B10: no open issue means no exception line', async () => {
    const customerId = await makeUser('customer');
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    const job = await makeJob(customerId, { driverId, status: 'in_transit' });
    const state = await linkService.getCustomerTrackingState(job.id);
    expect(state.exception).toBeNull();
  });

  test('G9-B17: revoking a device with active jobs and no strand rows flags the unaccounted queue', async () => {
    const customerId = await makeUser('customer');
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    const job = await makeJob(customerId, { driverId, status: 'assigned' });
    const { rows: [device] } = await pool.query(
      `INSERT INTO delivery_tracking_devices (kind, driver_user_id, device_label, status)
       VALUES ('driver_phone', $1, 'Old phone', 'active') RETURNING *`,
      [driverId],
    );
    const updated = await trackingService.setDeviceStatus({
      deviceId: device.id, actorUserId: driverId, status: 'revoked',
    });
    expect(updated.status).toBe('revoked');
    const { rows: strands } = await pool.query(
      'SELECT * FROM delivery_device_transfer_strands WHERE old_device_id = $1',
      [device.id],
    );
    expect(strands).toHaveLength(1);
    expect(strands[0].delivery_job_id).toBe(job.id);
    expect(strands[0].source).toBe('lost');
    expect(strands[0].queued_actions).toBe(0);
    expect(strands[0].unsynced_points).toBe(0);
    expect(strands[0].status).toBe('pending');

    // A second revoke records nothing twice.
    await trackingService.setDeviceStatus({
      deviceId: device.id, actorUserId: driverId, status: 'revoked',
    });
    const { rows: again } = await pool.query(
      'SELECT * FROM delivery_device_transfer_strands WHERE old_device_id = $1',
      [device.id],
    );
    expect(again).toHaveLength(1);
  });

  test('G9-B17: revoking a device with no active jobs records no strand rows', async () => {
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    const { rows: [device] } = await pool.query(
      `INSERT INTO delivery_tracking_devices (kind, driver_user_id, device_label, status)
       VALUES ('driver_phone', $1, 'Spare phone', 'active') RETURNING *`,
      [driverId],
    );
    await trackingService.setDeviceStatus({
      deviceId: device.id, actorUserId: driverId, status: 'revoked',
    });
    const { rows: strands } = await pool.query(
      'SELECT * FROM delivery_device_transfer_strands WHERE old_device_id = $1',
      [device.id],
    );
    expect(strands).toHaveLength(0);
  });
});
