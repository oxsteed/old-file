'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// Email-audit batch B7 (D-1014): One Truth pair verdicts need two distinct
// admins, notes are required for verdicts, the reviewer cannot be a pair
// member, and a confirmed pair opens (or links) a fraud_cases row.
//
// Explicit opt-in to the shared disposable synthetic database; never
// load .env. Synthetic users are tagged and never deleted (shared-DB user
// deletion is broken by the migration 514 no-delete RULE).
jest.unmock('pg');
const databaseUrl = process.env.STATEMENT_TEST_DATABASE_URL;
const permitted = (() => {
  try {
    const u = new URL(databaseUrl);
    return ['postgres:', 'postgresql:'].includes(u.protocol)
      && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
      && u.pathname === '/credit_statement_test';
  } catch { return false; }
})();
if (permitted) process.env.DATABASE_URL = databaseUrl;
const dbDescribe = permitted ? describe : describe.skip;
const crypto = require('crypto');
const express = require('express');
const request = require('supertest');

jest.setTimeout(60000);

test('one truth pair confirmation DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('one truth pair confirmation', () => {
  let pool;
  let app;
  let super1;
  let super2;
  let userA;
  let userB;

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`);

  async function makeUser(firstName, role) {
    const id = crypto.randomUUID();
    const email = `b7-${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, totp_enabled, email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
       VALUES ($1, $2, 'x', $3, 'Fixture', $4, TRUE, TRUE, TRUE, $5, $6, $7, $8)`,
      [id, email, firstName, role, ...fixtureContactParams(id,email)],
    );
    return { id, email };
  }

  const review = (user, status, notes) => auth(
    request(app).post('/api/admin/one-truth/pairs/review'),
    user,
  ).send({ userAId: userA.id, userBId: userB.id, status, notes });

  beforeAll(async () => {
    pool = require('../db');
    app = express();
    app.use(express.json());
    app.use('/api/admin/one-truth', require('../routes/oneTruth'));
    app.use(require('../middleware/errorHandler').errorHandler);
    super1 = await makeUser('SuperOne', 'super_admin');
    super2 = await makeUser('SuperTwo', 'super_admin');
    userA = await makeUser('UserA', 'customer');
    userB = await makeUser('UserB', 'customer');
  });

  afterAll(async () => {
    // Shared-DB hygiene: remove the pair rows this suite created so later
    // suites see a clean queue (users themselves are never deleted).
    const pairKey = [userA.id, userB.id].sort().join(':');
    await pool.query('DELETE FROM one_truth_pair_confirmations WHERE pair_key = $1', [pairKey]);
    await pool.query('DELETE FROM one_truth_pair_reviews WHERE pair_key = $1', [pairKey]);
    await pool.query("DELETE FROM fraud_cases WHERE source = 'manual' AND source_ref = $1", [pairKey]);
  });

  test('confirming without notes is refused', async () => {
    const res = await review(super1, 'confirmed');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('notes_required');
  });

  test('dismissing without notes is refused', async () => {
    const res = await review(super1, 'dismissed', '  ');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('notes_required');
  });

  test('the first confirm vote leaves the pair pending, not confirmed', async () => {
    const res = await review(super1, 'confirmed', 'Same device fingerprint on both accounts.');
    expect(res.status).toBe(200);
    expect(res.body.review.status).toBe('reviewed');
    expect(res.body.confirmation).toEqual({ action: 'confirm', received: 1, required: 2, pending: true });
    expect(res.body.fraudCaseId).toBeNull();
    const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM fraud_cases WHERE source_ref = $1', [[userA.id, userB.id].sort().join(':')]);
    expect(rows[0].n).toBe(0);
  });

  test('the same admin confirming twice does not count as the second vote', async () => {
    const res = await review(super1, 'confirmed', 'Same device fingerprint on both accounts.');
    expect(res.status).toBe(200);
    expect(res.body.review.status).toBe('reviewed');
    expect(res.body.confirmation.received).toBe(1);
  });

  test('the second distinct admin confirm flips the pair to confirmed and opens a fraud case', async () => {
    const res = await review(super2, 'confirmed', 'Corroborated: same IP and creation day.');
    expect(res.status).toBe(200);
    expect(res.body.review.status).toBe('confirmed');
    expect(res.body.confirmation).toBeNull();
    expect(res.body.fraudCaseId).toBeTruthy();
    const { rows } = await pool.query(
      "SELECT id, category, status, source FROM fraud_cases WHERE source = 'manual' AND source_ref = $1",
      [[userA.id, userB.id].sort().join(':')],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].category).toBe('collusion');
    expect(rows[0].status).toBe('open');
    expect(rows[0].id).toBe(res.body.fraudCaseId);
  });

  test('a single dismiss cannot unwind the two-admin confirm', async () => {
    const res = await review(super1, 'dismissed', 'Second look: different households.');
    expect(res.status).toBe(200);
    expect(res.body.review.status).toBe('confirmed');
    expect(res.body.confirmation).toEqual({ action: 'dismiss', received: 1, required: 2, pending: true });
  });

  test('a reviewer who is one of the pair cannot review it', async () => {
    const res = await auth(
      request(app).post('/api/admin/one-truth/pairs/review'),
      super1,
    ).send({ userAId: super1.id, userBId: userB.id, status: 'reviewed', notes: 'Self-review probe.' });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('reviewer_is_subject');
  });

  test('the second distinct dismiss flips the confirmed pair to dismissed', async () => {
    const res = await review(super2, 'dismissed', 'Agreed: evidence does not hold up.');
    expect(res.status).toBe(200);
    expect(res.body.review.status).toBe('dismissed');
    expect(res.body.confirmation).toBeNull();
  });
});
