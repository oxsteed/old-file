'use strict';

/**
 * G1-D5 — vehicle reminder sweep starves every vehicle past the first 500.
 *
 * server/jobs/vehicleServiceReminderNotices.js scanned
 * `ORDER BY id ASC LIMIT 500` with no cursor, so the same first 500
 * vehicles were scanned every Monday tick and any vehicle past them was
 * never reminded. The fix rotates the window with a persisted keyset
 * cursor (job_sweep_cursors): each tick scans the next 500 by id and
 * wraps to the start when the window reaches the end.
 *
 * DB-backed; runs only against this slice's own database
 * credit_statement_test_a (STATEMENT_TEST_DATABASE_URL), never the
 * shared credit_statement_test DB. 505 not-due vehicles (mileage 100,
 * no service date: scanned but never notified) prove the rotation:
 * tick 1 checks 500 and persists the cursor at the 500th id, tick 2
 * checks the remaining 5 and wraps the cursor to 0, tick 3 checks 500
 * again from the start. The suite skips otherwise (same pattern as the
 * other disposable-DB suites); CI runs it in the unsharded job.
 */

const RAW_URL = process.env.STATEMENT_TEST_DATABASE_URL || '';

function isDisposableDb(value) {
  try {
    const url = new URL(value);
    return ['postgres:', 'postgresql:'].includes(url.protocol)
      && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
      && /^\/credit_statement_test_a$/.test(url.pathname);
  } catch { return false; }
}

const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

test('suite targets only the disposable G1-D5 test database', () => {
  expect(isDisposableDb(RAW_URL)).toBe(CAN_RUN_DB);
});

if (CAN_RUN_DB) {
  process.env.DATABASE_URL = RAW_URL;
}

jest.unmock('pg');
jest.unmock('../db');

const crypto = require('crypto');
const pool = require('../db');
const { runVehicleServiceReminderJob } = require('../jobs/vehicleServiceReminderNotices');

jest.setTimeout(120000);

const JOB_NAME = 'vehicle-service-reminder-notices';
const VEHICLE_COUNT = 505;

let ownerId;
let vehicleIds = [];

async function readCursor() {
  try {
    const { rows } = await pool.query(
      'SELECT last_id FROM job_sweep_cursors WHERE job_name = $1',
      [JOB_NAME],
    );
    // pg returns BIGINT as a string; coerce so the comparison is numeric.
    return rows.length && rows[0].last_id !== null ? Number(rows[0].last_id) : null;
  } catch (err) {
    // Pre-fix the cursor table does not exist: report "no cursor" instead
    // of failing setup, so the rotation assertions below are the repro.
    if (err && err.code === '42P01') return null;
    throw err;
  }
}

ddescribe('G1-D5 vehicle reminder sweep rotation', () => {
  beforeAll(async () => {
    ownerId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active)
       VALUES ($1, $2, 'x', 'Test', 'Customer', 'customer', TRUE, TRUE)`,
      [ownerId, `g1d5-${ownerId.slice(0, 8)}@example.invalid`],
    );
    // Distinct years satisfy uq_user_vehicles_per_user for one owner.
    await pool.query(
      `INSERT INTO user_vehicles
         (user_id, make_id, make_name, model_id, model_name, year, nickname,
          mileage, last_oil_change_mile, last_service_date)
       SELECT $1, 1, 'Toyota', 1, 'Camry', 1500 + g, 'G1-D5 ' || g, 100, 0, NULL
         FROM generate_series(0, $2) AS g`,
      [ownerId, VEHICLE_COUNT - 1],
    );
    const { rows } = await pool.query(
      `SELECT id FROM user_vehicles WHERE user_id = $1 ORDER BY id`,
      [ownerId],
    );
    vehicleIds = rows.map((r) => Number(r.id));
    expect(vehicleIds).toHaveLength(VEHICLE_COUNT);
    // Start from a clean cursor so the run is deterministic. Pre-fix the
    // table does not exist yet; that is the repro, not a setup error.
    await pool.query('DELETE FROM job_sweep_cursors WHERE job_name = $1', [JOB_NAME]).catch((err) => {
      if (!err || err.code !== '42P01') throw err;
    });
  });

  afterAll(async () => {
    if (vehicleIds.length) {
      await pool.query('DELETE FROM user_vehicles WHERE id = ANY($1::bigint[])', [vehicleIds]);
    }
    await pool.query('DELETE FROM job_sweep_cursors WHERE job_name = $1', [JOB_NAME]).catch(() => {});
    await pool.end().catch(() => {});
  });

  test('the sweep rotates past the first 500 and wraps to the start', async () => {
    const first = await runVehicleServiceReminderJob();
    expect(first.checked).toBe(500);
    expect(first.notified).toBe(0);
    // Cursor persisted at the last id of the first window.
    expect(await readCursor()).toBe(vehicleIds[499]);

    const second = await runVehicleServiceReminderJob();
    expect(second.checked).toBe(5);
    expect(second.notified).toBe(0);
    // Window reached the end: the cursor wraps so the next tick restarts.
    expect(await readCursor()).toBe(0);

    const third = await runVehicleServiceReminderJob();
    expect(third.checked).toBe(500);
    expect(await readCursor()).toBe(vehicleIds[499]);
  });
});
