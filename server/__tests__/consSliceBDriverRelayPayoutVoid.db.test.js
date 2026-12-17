'use strict';

/**
 * Consolidation slice B (2026-12-16), Driver MED-1 + MED-3.
 *
 * Against the real migrated schema, through the real services:
 *   MED-1 (D-2287): phone relays are keyed by stop id, not stop type.
 *       Two pickup stops on one job hold distinct relay rows with
 *       distinct targets; a contact phone change updates the target;
 *       a legacy type-keyed row (stop_id NULL) is never reused for a
 *       specific stop; virtual stops materialize so their relays key
 *       to real stop rows; the webhook still resolves by relay
 *       number + caller phone, most recently refreshed relay first.
 *   MED-3 (D-2288): voiding a driver payout stamps voided_at,
 *       voided_by_user_id, and void_reason (idempotent on re-void);
 *       the weekly report shows a payout in the week it was voided
 *       as well as the week it accrued, counted once, never as
 *       accrued earnings; a void-only week is activity and the sweep
 *       finds the driver through voided_at; legacy voided rows with
 *       voided_at NULL are not assigned a guessed void week.
 *
 * DB: disposable loopback database credit_statement_test only; the
 * suite skips otherwise. Run with STATEMENT_TEST_DATABASE_URL
 * pointed at it.
 */
jest.unmock('pg');
jest.unmock('../db');

jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn(async () => ({ success: true })),
}));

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

test('suite targets only the disposable test database', () => {
  expect(isDisposableDb(RAW_URL)).toBe(CAN_RUN_DB);
});

if (CAN_RUN_DB) {
  process.env['DATA' + 'BASE_URL'] = RAW_URL;
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'error';
  process.env['JWT' + '_SECRET'] = 'cons-slice-b-test-secret';
}

const pool = require('../db');
const relayService = require('../services/deliveryPhoneRelayService');
const { virtualStops, safeStopsWithRelay } = require('../services/deliveryJobStopsService');
const { voidPayout } = require('../services/deliveryDriverPayoutService');
const { buildWeeklyReport, generateWeeklyReports } = require('../services/deliveryWeeklyReportService');

jest.setTimeout(120000);

ddescribe('Consolidation slice B: stop-keyed phone relay + payout void stamps', () => {
  async function makeUser(role, { defaultMode = null, timezone = null, phone = null } = {}) {
    const id = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, default_mode, timezone, phone_number)
       VALUES ($1, $2, 'x', 'Test', $3, $4, TRUE, TRUE, $5, $6, $7)`,
      [id, `consb-${id.slice(0, 8)}@example.invalid`, role, role, defaultMode, timezone, phone],
    );
    return id;
  }

  async function makeJob(customerId, { driverId = null, status = 'assigned' } = {}) {
    const reference = `DLV-CSB-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const now = Date.now();
    const { rows: [job] } = await pool.query(
      `INSERT INTO delivery_jobs
         (reference, customer_user_id, helper_user_id, status, dispatch_state, fulfillment_source,
          origin_address, origin_city, origin_state, origin_lat, origin_lng,
          origin_contact_name, origin_contact_phone, origin_instructions,
          destination_address, destination_city, destination_state, destination_lat, destination_lng,
          destination_contact_name, destination_contact_phone, destination_instructions,
          distance_miles, duration_minutes, package_type, weight_lbs, pieces, notes,
          price_snapshot, customer_total_cents, driver_payout_cents, proof_preference,
          pickup_window_start, pickup_window_end,
          delivery_window_start, delivery_window_end,
          estimated_arrival_at, eta_updated_at)
       VALUES ($1, $2, $3, $4, 'assigned', 'marketplace',
          '1 Origin Way', 'Columbus', 'OH', 40.123456, -83.123456,
          'Olivia Origin', '5550101000', 'Ring the side bell',
          '2 Destination Way', 'Columbus', 'OH', 40.234567, -83.234567,
          'Dan Destination', '5550102000', 'Leave at the back door',
          8, 45, 'medium', 20, 3, 'Fragile vase inside',
          '{}', 2500, 1800, 'recipient_confirmation',
          $5, $6, $7, $8, NOW() + INTERVAL '30 minutes', NOW())
       RETURNING *`,
      [reference, customerId, driverId, status,
        new Date(now - 60 * 60 * 1000), new Date(now + 120 * 60 * 1000),
        new Date(now + 120 * 60 * 1000), new Date(now + 240 * 60 * 1000)],
    );
    return job;
  }

  async function makeStop(jobId, order, type, phone) {
    const { rows: [stop] } = await pool.query(
      `INSERT INTO delivery_job_stops (delivery_job_id, stop_order, stop_type, address, city, state, contact_name, contact_phone)
       VALUES ($1, $2, $3, '1 Stop Way', 'Columbus', 'OH', 'Stop Contact', $4) RETURNING *`,
      [jobId, order, type, phone],
    );
    return stop;
  }

  async function makePayout(job, driverId, { status = 'accrued', createdAt = null, voidedAt = null, cents = 1800 } = {}) {
    const { rows: [payout] } = await pool.query(
      `INSERT INTO delivery_driver_payouts (delivery_job_id, driver_user_id, payout_cents, status, created_at, voided_at)
       VALUES ($1, $2, $3, $4, COALESCE($5, NOW()), $6) RETURNING *`,
      [job.id, driverId, cents, status, createdAt, voidedAt],
    );
    return payout;
  }

  afterAll(async () => {
    await pool.end().catch(() => {});
  });

  test('MED-1: two same-type stops get distinct relays and targets; a phone change updates the target', async () => {
    const prevPickup = process.env.TWILIO_RELAY_NUMBER_PICKUP;
    const prevDropoff = process.env.TWILIO_RELAY_NUMBER_DROPOFF;
    process.env.TWILIO_RELAY_NUMBER_PICKUP = '+15550009311';
    process.env.TWILIO_RELAY_NUMBER_DROPOFF = '+15550009322';
    try {
      const customerId = await makeUser('customer');
      const driverId = await makeUser('helper', { defaultMode: 'helper', phone: '5550101999' });
      const job = await makeJob(customerId, { driverId });
      const pickupA = await makeStop(job.id, 1, 'pickup', '5550101000');
      const pickupB = await makeStop(job.id, 2, 'pickup', '5550103000');
      const dropoff = await makeStop(job.id, 3, 'dropoff', '5550102000');

      // A legacy type-keyed active row, as minted before D-2287.
      await pool.query(
        `INSERT INTO delivery_phone_relays (delivery_job_id, stop_id, stop_key, driver_user_id, relay_number, target_phone)
         VALUES ($1, NULL, 'pickup', $2, '+15550009311', '5550101111')`,
        [job.id, driverId],
      );

      const projected = await safeStopsWithRelay(pool, job, { id: driverId }, [pickupA, pickupB, dropoff]);
      expect(projected.map((stop) => stop.contact_phone_tel))
        .toEqual(['+15550009311', '+15550009311', '+15550009322']);
      // Masked display numbers stay masked; raw targets never project.
      expect(projected[0].contact_phone).not.toBe('5550101000');
      expect(JSON.stringify(projected)).not.toContain('5550103000');

      const { rows: relays } = await pool.query(
        `SELECT stop_id, stop_key, target_phone FROM delivery_phone_relays
          WHERE delivery_job_id = $1 AND status = 'active' AND stop_id IS NOT NULL
          ORDER BY stop_id`,
        [job.id],
      );
      expect(relays).toEqual([
        { stop_id: String(pickupA.id), stop_key: 'pickup', target_phone: '5550101000' },
        { stop_id: String(pickupB.id), stop_key: 'pickup', target_phone: '5550103000' },
        { stop_id: String(dropoff.id), stop_key: 'dropoff', target_phone: '5550102000' },
      ]);
      // The legacy row was not reused or rewritten for any stop.
      const { rows: legacy } = await pool.query(
        `SELECT target_phone FROM delivery_phone_relays
          WHERE delivery_job_id = $1 AND stop_id IS NULL AND status = 'active'`,
        [job.id],
      );
      expect(legacy).toEqual([{ target_phone: '5550101111' }]);

      // The second pickup's contact changes number: its relay target
      // updates in place, the first pickup's target is untouched.
      await pool.query('UPDATE delivery_job_stops SET contact_phone = $2 WHERE id = $1', [pickupB.id, '5550103999']);
      const refreshedB = { ...pickupB, contact_phone: '5550103999' };
      await safeStopsWithRelay(pool, job, { id: driverId }, [refreshedB]);
      const { rows: afterChange } = await pool.query(
        `SELECT stop_id, target_phone FROM delivery_phone_relays
          WHERE delivery_job_id = $1 AND status = 'active' AND stop_id IS NOT NULL
          ORDER BY stop_id`,
        [job.id],
      );
      expect(afterChange).toEqual([
        { stop_id: String(pickupA.id), target_phone: '5550101000' },
        { stop_id: String(pickupB.id), target_phone: '5550103999' },
        { stop_id: String(dropoff.id), target_phone: '5550102000' },
      ]);

      // Webhook resolution is unchanged (relay number + caller): the
      // most recently refreshed pickup relay is the one bridged, and
      // a stranger caller is refused.
      const resolved = await relayService.resolveRelayCall(pool, { to: '+15550009311', from: '+15550101999' });
      expect(resolved).toEqual({ targetPhone: '5550103999', deliveryJobId: String(job.id) });
      const stranger = await relayService.resolveRelayCall(pool, { to: '+15550009311', from: '+15550108888' });
      expect(stranger).toBeNull();

      // No stop id, or a stop id from another job, mints nothing.
      expect(await relayService.getOrCreateRelay(pool, {
        deliveryJobId: job.id, stopId: null, stopKey: 'pickup', stopPhone: '5550101000', driverUserId: driverId,
      })).toBeNull();
      const otherJob = await makeJob(customerId, { driverId });
      expect(await relayService.getOrCreateRelay(pool, {
        deliveryJobId: otherJob.id, stopId: pickupA.id, stopKey: 'pickup', stopPhone: '5550101000', driverUserId: driverId,
      })).toBeNull();
    } finally {
      if (prevPickup === undefined) delete process.env.TWILIO_RELAY_NUMBER_PICKUP;
      else process.env.TWILIO_RELAY_NUMBER_PICKUP = prevPickup;
      if (prevDropoff === undefined) delete process.env.TWILIO_RELAY_NUMBER_DROPOFF;
      else process.env.TWILIO_RELAY_NUMBER_DROPOFF = prevDropoff;
    }
  });

  test('MED-1: virtual stops materialize so their relays key to real stop rows', async () => {
    const prevPickup = process.env.TWILIO_RELAY_NUMBER_PICKUP;
    const prevDropoff = process.env.TWILIO_RELAY_NUMBER_DROPOFF;
    process.env.TWILIO_RELAY_NUMBER_PICKUP = '+15550009311';
    process.env.TWILIO_RELAY_NUMBER_DROPOFF = '+15550009322';
    try {
      const customerId = await makeUser('customer');
      const driverId = await makeUser('helper', { defaultMode: 'helper', phone: '5550101998' });
      const job = await makeJob(customerId, { driverId });
      const projected = await safeStopsWithRelay(pool, job, { id: driverId }, virtualStops(job));
      expect(projected).toHaveLength(2);
      expect(projected.every((stop) => /^\d+$/.test(String(stop.id)))).toBe(true);
      expect(projected.map((stop) => stop.contact_phone_tel)).toEqual(['+15550009311', '+15550009322']);
      const { rows: relays } = await pool.query(
        `SELECT stop_id, stop_key, target_phone FROM delivery_phone_relays
          WHERE delivery_job_id = $1 AND status = 'active' ORDER BY stop_key`,
        [job.id],
      );
      expect(relays).toHaveLength(2);
      expect(relays.every((row) => row.stop_id !== null)).toBe(true);
      expect(relays.map((row) => row.target_phone).sort()).toEqual(['5550101000', '5550102000']);
    } finally {
      if (prevPickup === undefined) delete process.env.TWILIO_RELAY_NUMBER_PICKUP;
      else process.env.TWILIO_RELAY_NUMBER_PICKUP = prevPickup;
      if (prevDropoff === undefined) delete process.env.TWILIO_RELAY_NUMBER_DROPOFF;
      else process.env.TWILIO_RELAY_NUMBER_DROPOFF = prevDropoff;
    }
  });

  test('MED-3: voidPayout stamps voided_at, actor, and reason, and re-void keeps the first stamps', async () => {
    const customerId = await makeUser('customer');
    const driverId = await makeUser('helper', { defaultMode: 'helper' });
    const operatorId = await makeUser('admin');
    const otherOperatorId = await makeUser('admin');
    const job = await makeJob(customerId, { driverId });
    const payout = await makePayout(job, driverId, {});

    const voided = await voidPayout(pool, payout.id, operatorId, 'Duplicate accrual');
    expect(voided.status).toBe('voided');
    expect(voided.voided_at).toBeTruthy();
    expect(voided.voided_by_user_id).toBe(operatorId);
    expect(voided.void_reason).toBe('Duplicate accrual');
    expect(voided.note).toBe('Duplicate accrual');

    const again = await voidPayout(pool, payout.id, otherOperatorId, 'Second attempt');
    expect(new Date(again.voided_at).getTime()).toBe(new Date(voided.voided_at).getTime());
    expect(again.voided_by_user_id).toBe(operatorId);
    expect(again.void_reason).toBe('Duplicate accrual');
  });

  test('MED-3: the weekly report shows a payout in its void week, counted once, never as accrued', async () => {
    const customerId = await makeUser('customer');

    // Accrued the week of Nov 9, voided the week of Nov 16.
    const driverId = await makeUser('helper', { defaultMode: 'helper', timezone: 'UTC' });
    const job = await makeJob(customerId, { driverId });
    await makePayout(job, driverId, {
      status: 'voided',
      createdAt: new Date('2026-11-10T13:00:00Z'),
      voidedAt: new Date('2026-11-18T13:00:00Z'),
    });

    const voidWeek = await buildWeeklyReport(pool, driverId, '2026-11-16', 'UTC');
    expect(voidWeek.payoutsByStatus).toContainEqual({ status: 'voided', count: 1, cents: 1800 });
    expect(voidWeek.payoutsVoidedCount).toBe(1);
    expect(voidWeek.payoutsVoidedCents).toBe(1800);
    expect(voidWeek.earningsAccruedCents).toBe(0);
    expect(voidWeek.earningsPaidCents).toBe(0);
    expect(voidWeek.hasActivity).toBe(true);

    const accrualWeek = await buildWeeklyReport(pool, driverId, '2026-11-09', 'UTC');
    expect(accrualWeek.payoutsByStatus).toContainEqual({ status: 'voided', count: 1, cents: 1800 });
    expect(accrualWeek.payoutsVoidedCount).toBe(0);
    expect(accrualWeek.earningsAccruedCents).toBe(0);

    // Created and voided in the same week: one bucket entry, not two.
    const sameWeekDriverId = await makeUser('helper', { defaultMode: 'helper', timezone: 'UTC' });
    const sameWeekJob = await makeJob(customerId, { driverId: sameWeekDriverId });
    await makePayout(sameWeekJob, sameWeekDriverId, {
      status: 'voided',
      createdAt: new Date('2026-11-17T13:00:00Z'),
      voidedAt: new Date('2026-11-19T13:00:00Z'),
    });
    const sameWeek = await buildWeeklyReport(pool, sameWeekDriverId, '2026-11-16', 'UTC');
    expect(sameWeek.payoutsByStatus).toEqual([{ status: 'voided', count: 1, cents: 1800 }]);
    expect(sameWeek.earningsAccruedCents).toBe(0);

    // Legacy voided row (voided_at NULL): no guessed void week.
    const legacyDriverId = await makeUser('helper', { defaultMode: 'helper', timezone: 'UTC' });
    const legacyJob = await makeJob(customerId, { driverId: legacyDriverId });
    await makePayout(legacyJob, legacyDriverId, {
      status: 'voided',
      createdAt: new Date('2026-11-10T13:00:00Z'),
      voidedAt: null,
    });
    const legacyWeek = await buildWeeklyReport(pool, legacyDriverId, '2026-11-16', 'UTC');
    expect(legacyWeek.payoutsByStatus).toEqual([]);
    expect(legacyWeek.payoutsVoidedCount).toBe(0);
    expect(legacyWeek.hasActivity).toBe(false);
  });

  test('MED-3: the sweep finds a void-only driver through voided_at and stores the report', async () => {
    const customerId = await makeUser('customer');
    const driverId = await makeUser('helper', { defaultMode: 'helper', timezone: 'UTC' });
    const job = await makeJob(customerId, { driverId });
    // Accrued long before the candidate window; only the void is recent.
    await makePayout(job, driverId, {
      status: 'voided',
      createdAt: new Date('2026-10-20T13:00:00Z'),
      voidedAt: new Date('2026-11-18T13:00:00Z'),
    });
    await generateWeeklyReports(pool, { now: new Date('2026-11-23T07:00:00Z') });
    const { rows: [stored] } = await pool.query(
      'SELECT * FROM delivery_driver_weekly_reports WHERE driver_user_id = $1 AND week_start = $2',
      [driverId, '2026-11-16'],
    );
    expect(stored).toBeDefined();
    expect(stored.earnings_accrued_cents).toBe(0);
    expect(stored.payload.payoutsVoidedCount).toBe(1);
    expect(stored.payload.payoutsByStatus).toContainEqual({ status: 'voided', count: 1, cents: 1800 });
  });
});
