'use strict';

/**
 * Dec 1 audit batch (B15, D-1145): migration 20261202131200 adds
 * 'not_authorized' to the career_applications work-authorization CHECK and
 * corrects rows the old inference mislabelled (not authorized, not asking
 * for sponsorship, stored as visa_sponsorship). The test builds a minimal
 * stub of the table with the old CHECK (migration 531 is not
 * self-contained: it references businesses/users), applies the migration,
 * and proves the CHECK, the backfill and idempotency.
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const schema = `workauth_${crypto.randomBytes(6).toString('hex')}`;
const url = process.env.STATEMENT_TEST_DATABASE_URL;
if (url) {
  const target = new URL(url);
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/credit_statement_test') {
    throw new Error('Work-authorization fixtures require the disposable statement test database');
  }
  target.searchParams.set('options', `-c search_path=${schema},public`);
  process.env.STATEMENT_TEST_DATABASE_URL = target.toString();
  process.env.DATABASE_URL = target.toString();
}
jest.unmock('pg');
jest.unmock('../db');
const db = require('../db');

const describeDb = url ? describe : describe.skip;

function applyMigration(filename) {
  return db.query(fs.readFileSync(path.join(__dirname, '../migrations', filename), 'utf8'));
}

describeDb('work-authorization status migration (Dec 1 batch B15)', () => {
  beforeAll(async () => {
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`
      CREATE TABLE ${schema}.career_applications (
        id BIGSERIAL PRIMARY KEY,
        authorized_to_work BOOLEAN,
        needs_sponsorship BOOLEAN,
        work_authorization_status TEXT NOT NULL DEFAULT 'local_authorized'
          CONSTRAINT career_applications_work_authorization_status_check
          CHECK (work_authorization_status IN ('local_authorized', 'visa_sponsorship', 'any'))
      )`);
    // A row the old inference mislabelled: not authorized, not asking for
    // sponsorship, stored as visa_sponsorship.
    await db.query(
      `INSERT INTO ${schema}.career_applications (authorized_to_work, needs_sponsorship, work_authorization_status)
       VALUES (FALSE, FALSE, 'visa_sponsorship'), (TRUE, FALSE, 'local_authorized'), (FALSE, TRUE, 'visa_sponsorship')`,
    );
    await applyMigration('20261202131200_work_authorization_not_authorized.sql');
  });
  afterAll(async () => {
    await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await db.end();
  });

  test('the CHECK admits not_authorized', async () => {
    const { rows } = await db.query(
      `SELECT pg_get_constraintdef(oid) AS def FROM pg_constraint
        WHERE conrelid = $1::regclass AND conname = 'career_applications_work_authorization_status_check'`,
      [`${schema}.career_applications`],
    );
    expect(rows[0].def).toContain('not_authorized');
    await expect(db.query(
      `INSERT INTO ${schema}.career_applications (authorized_to_work, needs_sponsorship, work_authorization_status)
       VALUES (FALSE, FALSE, 'not_authorized')`,
    )).resolves.toBeDefined();
  });

  test('the backfill corrects only the mislabelled row', async () => {
    const { rows } = await db.query(
      `SELECT authorized_to_work, needs_sponsorship, work_authorization_status
         FROM ${schema}.career_applications ORDER BY id LIMIT 3`,
    );
    expect(rows.map((r) => r.work_authorization_status)).toEqual([
      'not_authorized',
      'local_authorized',
      'visa_sponsorship',
    ]);
  });

  test('the migration is idempotent on a second apply', async () => {
    await expect(
      applyMigration('20261202131200_work_authorization_not_authorized.sql'),
    ).resolves.toBeDefined();
  });
});
