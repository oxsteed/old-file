'use strict';

/**
 * Sentry OXSTEED-BACKEND-3A: `invalid input syntax for type uuid:
 * "undefined"` on GET /api/verification/badges/:userId (first seen
 * 2026-11-30T13:15:14Z, 1 event, 0 users).
 *
 * `getUserBadges` passed `req.params.userId` straight into a uuid-typed
 * query with no validation, so a request for /badges/undefined (a client
 * interpolating an undefined id, e.g. PublicProfile on /profile/undefined)
 * threw Postgres 22P02 and 500'd. The fix validates the id with the
 * codebase-standard isUuid check and returns 400 for anything that is not
 * a UUID, before the query runs.
 *
 * These tests hit the real route with supertest against the disposable
 * statement test database: an invalid id must 400 (pre-fix it 500s), a
 * well-formed UUID with no badges must 200 with an empty list, and a
 * well-formed UUID with a badge row must 200 with that badge.
 */

jest.unmock('pg');
jest.unmock('../db');
const crypto = require('crypto');
const express = require('express');
const request = require('supertest');
const { disposableDatabaseOptIn } = require('./helpers/statementTestDatabase');

const database = disposableDatabaseOptIn('STATEMENT_TEST_DATABASE_URL');
if (database) process.env.DATABASE_URL = database;
const describeDatabase = database ? describe : describe.skip;

jest.setTimeout(120000);

test('verification badges UUID test requires an explicit disposable database opt-in', () => {
  expect(database === '' || database.includes('/credit_statement_test')).toBe(true);
});

describeDatabase('GET /api/verification/badges/:userId', () => {
  let pool;
  let app;
  const userId = crypto.randomUUID();

  beforeAll(async () => {
    pool = require('../db');
    const { errorHandler } = require('../middleware/errorHandler');
    app = express();
    app.use(express.json());
    app.use('/api/verification', require('../routes/verification'));
    app.use(errorHandler);
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role)
       VALUES ($1, $2, 'x', 'Badge', 'Holder', 'customer')`,
      [userId, `badge-${userId}@example.invalid`]
    );
    await pool.query(
      `INSERT INTO badges (user_id, type, label) VALUES ($1, 'verified', 'Verified Helper')`,
      [userId]
    );
  });

  afterAll(async () => {
    // Deleting a users row trips the oxsteed_credit_partner_funding_records
    // RI check, whose query is rewritten by that table's no-delete RULE
    // ("gave unexpected result"). Clean up as replica, the established
    // idiom in the credit db tests, so the RI triggers are bypassed for
    // this fixture teardown only.
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL session_replication_role = replica');
      await client.query(`DELETE FROM badges WHERE user_id = $1`, [userId]);
      await client.query(`DELETE FROM users WHERE id = $1`, [userId]);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
    await pool.end();
  });

  test('the literal string "undefined" returns 400, not a 500', async () => {
    const res = await request(app).get('/api/verification/badges/undefined');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Invalid user id.' });
  });

  test('any other non-UUID id returns 400', async () => {
    const res = await request(app).get('/api/verification/badges/not-a-uuid');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'Invalid user id.' });
  });

  test('a well-formed UUID with no badges returns 200 with an empty list', async () => {
    const res = await request(app).get(`/api/verification/badges/${crypto.randomUUID()}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ badges: [] });
  });

  test('a well-formed UUID with badges returns them', async () => {
    const res = await request(app).get(`/api/verification/badges/${userId}`);
    expect(res.status).toBe(200);
    expect(res.body.badges).toHaveLength(1);
    expect(res.body.badges[0]).toMatchObject({ type: 'verified', label: 'Verified Helper' });
  });
});
