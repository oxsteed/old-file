'use strict';

/**
 * Clinic Phase 1 schema gate (goal_9dcda01bcd86) against a real migrated
 * disposable PostgreSQL: the clinic migration's constraints hold (roles,
 * currencies, visit state enums, per-clinic patient codes, one queue
 * token per clinic per day). Explicit opt-in via a loopback
 * credit_statement_test URL, same helper as the statement suites.
 */

jest.unmock('pg');
const { disposableDatabaseOptIn } = require('./helpers/statementTestDatabase');

const database = disposableDatabaseOptIn('CLINIC_TEST_DATABASE_URL');
if (database) process.env.DATABASE_URL = database;

const describeDatabase = database ? describe : describe.skip;

jest.setTimeout(60000);

test('clinic DB tests require an explicit disposable database opt-in', () => {
  expect(database === '' || database.includes('/credit_statement_test')).toBe(true);
});

describeDatabase('clinic core schema (real DB)', () => {
  let pool;
  let ownerId;
  let clinicId;
  const runId = `clinic-${Date.now().toString(36)}`;

  beforeAll(async () => {
    pool = require('../db');
    const { rows } = await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name)
       VALUES ($1, 'x', 'Clinic', 'Owner') RETURNING id`,
      [`${runId}@example.invalid`]
    );
    ownerId = rows[0].id;
    const clinic = await pool.query(
      `INSERT INTO clinics (owner_user_id, name) VALUES ($1, $2) RETURNING id`,
      [ownerId, `Clinic ${runId}`]
    );
    clinicId = clinic.rows[0].id;
  });

  afterAll(async () => {
    await pool.query('DELETE FROM clinic_visits WHERE clinic_id = $1', [clinicId]);
    await pool.query('DELETE FROM clinic_patients WHERE clinic_id = $1', [clinicId]);
    await pool.query('DELETE FROM clinic_daily_counters WHERE clinic_id = $1', [clinicId]);
    await pool.query('DELETE FROM clinics WHERE id = $1', [clinicId]);
    await pool.query('DELETE FROM users WHERE id = $1', [ownerId]);
    await pool.end();
  });

  test('clinic defaults to HTG and the Port-au-Prince timezone', async () => {
    const { rows } = await pool.query(
      'SELECT default_currency, timezone FROM clinics WHERE id = $1', [clinicId]);
    expect(rows[0].default_currency).toBe('HTG');
    expect(rows[0].timezone).toBe('America/Port-au-Prince');
  });

  test('a currency outside HTG/USD is refused', async () => {
    await expect(pool.query(
      `INSERT INTO clinics (owner_user_id, name, default_currency)
       VALUES ($1, 'Bad', 'EUR')`, [ownerId]
    )).rejects.toThrow();
  });

  test('an unknown staff role is refused', async () => {
    await expect(pool.query(
      `INSERT INTO clinic_staff (clinic_id, user_id, role)
       VALUES ($1, $2, 'surgeon')`, [clinicId, ownerId]
    )).rejects.toThrow();
  });

  test('patient codes are unique per clinic and queue tokens per day', async () => {
    const patient = await pool.query(
      `INSERT INTO clinic_patients (clinic_id, patient_code, identity_encrypted)
       VALUES ($1, 'P-00001', 'enc:payload') RETURNING id`, [clinicId]);
    const patientId = patient.rows[0].id;
    await expect(pool.query(
      `INSERT INTO clinic_patients (clinic_id, patient_code, identity_encrypted)
       VALUES ($1, 'P-00001', 'enc:payload')`, [clinicId]
    )).rejects.toThrow();

    await pool.query(
      `INSERT INTO clinic_visits (clinic_id, patient_id, visit_date, queue_token)
       VALUES ($1, $2, CURRENT_DATE, 1)`, [clinicId, patientId]);
    await expect(pool.query(
      `INSERT INTO clinic_visits (clinic_id, patient_id, visit_date, queue_token)
       VALUES ($1, $2, CURRENT_DATE, 1)`, [clinicId, patientId]
    )).rejects.toThrow();
    // The same token tomorrow is a different queue.
    await pool.query(
      `INSERT INTO clinic_visits (clinic_id, patient_id, visit_date, queue_token)
       VALUES ($1, $2, CURRENT_DATE + 1, 1)`, [clinicId, patientId]);
  });

  test('an unknown visit status is refused', async () => {
    const { rows } = await pool.query(
      'SELECT id FROM clinic_patients WHERE clinic_id = $1 LIMIT 1', [clinicId]);
    await expect(pool.query(
      `INSERT INTO clinic_visits (clinic_id, patient_id, visit_date, queue_token, status)
       VALUES ($1, $2, CURRENT_DATE, 9, 'done')`, [clinicId, rows[0].id]
    )).rejects.toThrow();
  });
});
