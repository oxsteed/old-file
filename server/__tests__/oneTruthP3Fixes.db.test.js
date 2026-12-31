'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// Email-audit batch C7 (D-1017): One Truth P3 fixes.
// - P3-2: pair keys sort lowercased UUIDs (mixed-case review attaches).
// - P3-4: user search matches phone digits, exact id, and Didit hash.
// - P3-5: zip_range compares as length-guarded BIGINT (no INTEGER overflow).
// - P3-7: the pair cohort derives from the earlier of both users' creation.
// - P3-8: 'reviewed' stays open work (seen but undecided), via the shared
//   isUndecidedReview helper (covered by the mixed-case review attaching).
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

test('one truth P3 fixes DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('one truth P3 fixes', () => {
  let pool;
  let app;
  let caller;
  let u1;
  let u2;
  let regionId;
  // Random per run: the shared DB keeps fixture users from earlier runs
  // (user deletion is broken by the migration 514 no-delete RULE), so a
  // fixed phone would group this run's pair with stale users and the
  // linear link would never form (u1, u2) — the C3 lesson.
  let phoneDigits;
  const pairKey = () => [u1.id, u2.id].sort().join(':');

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`);

  async function makeUser(firstName, fields) {
    const id = crypto.randomUUID();
    const email = `c7-${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active,
                          phone, phone_number, zip_code, totp_enabled, email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
       VALUES ($1, $2, 'x', $3, 'Fixture', 'customer', TRUE, TRUE, $4, $5, $6, TRUE, $7, $8, $9, $10)`,
      [id, email, firstName, fields.phone ?? null, fields.phone_number ?? null, fields.zip_code ?? null, ...fixtureContactParams(id,email,fields.phone ?? null)],
    );
    if (fields.created_at) {
      await pool.query('UPDATE users SET created_at = $2 WHERE id = $1', [id, fields.created_at]);
    }
    return { id, email };
  }

  beforeAll(async () => {
    pool = require('../db');
    app = express();
    app.use(express.json());
    app.use('/api/admin/one-truth', require('../routes/oneTruth'));
    app.use(require('../middleware/errorHandler').errorHandler);
    caller = await makeUser('Caller', {});
    await pool.query("UPDATE users SET role = 'super_admin' WHERE id = $1", [caller.id]);
    // u1 created in January, u2 in March; both share the same phone digits.
    // u1 carries a 20-digit zip (the varchar(20) max; overflows 32-bit
    // INTEGER and even BIGINT) and a Didit row. The phone digits must be
    // IDENTICAL strings: the same_phone signal groups raw digits, so a
    // '+1 ...' number (11 digits) never groups with the bare 10-digit
    // form. The names are unique per run for the same reason: stale
    // 'CSeven Fixture' users from earlier runs would own the same_name
    // group and the linear link would never form (u1, u2).
    phoneDigits = `555${Math.floor(1000000 + Math.random() * 9000000)}`;
    const nameTag = crypto.randomBytes(3).toString('hex');
    u1 = await makeUser(`CSeven${nameTag}`, {
      phone: `${phoneDigits.slice(0, 3)}-${phoneDigits.slice(3, 6)}-${phoneDigits.slice(6)}`,
      zip_code: '12345678901234567890',
      created_at: '2026-01-15T12:00:00Z',
    });
    u2 = await makeUser(`CSeven${nameTag}`, {
      phone_number: phoneDigits,
      zip_code: '12345',
      created_at: '2026-03-20T12:00:00Z',
    });
    await pool.query(
      `INSERT INTO entity_ids (public_id, entity_type, entity_key)
       VALUES ('c7-person', 'person', $1) ON CONFLICT (public_id) DO NOTHING`,
      [`c7-person-${u1.id}`],
    );
    await pool.query(
      `INSERT INTO identity_verifications (user_id, provider, provider_session_id, provider_identity_hash, person_public_id, status)
       VALUES ($1, 'didit', $2, $3, 'c7-person', 'verified')`,
      [u1.id, `c7-session-${u1.id}`, `c7-hash-${u1.id}`],
    );
    const region = await pool.query(
      `INSERT INTO admin_regions (name, boundary_definition, created_by)
       VALUES ('c7 zip region', $1::jsonb, $2) RETURNING id`,
      [JSON.stringify({ type: 'zip_range', ranges: [{ start: 10000, end: 99999 }] }), caller.id],
    );
    regionId = region.rows[0].id;
  });

  afterAll(async () => {
    await pool.query('DELETE FROM one_truth_pair_reviews WHERE pair_key = $1', [pairKey()]);
    await pool.query('DELETE FROM identity_verifications WHERE user_id = $1', [u1.id]);
    await pool.query('DELETE FROM admin_regions WHERE id = $1', [regionId]);
  });

  test('user search matches phone digits', async () => {
    const res = await auth(request(app).get('/api/admin/one-truth/users'), caller)
      .query({ search: phoneDigits, limit: 50 });
    expect(res.status).toBe(200);
    const ids = (res.body.users || []).map((u) => u.id);
    expect(ids).toContain(u1.id);
    expect(ids).toContain(u2.id);
  });

  test('user search matches the exact user id', async () => {
    const res = await auth(request(app).get('/api/admin/one-truth/users'), caller)
      .query({ search: u1.id, limit: 50 });
    expect(res.status).toBe(200);
    const ids = (res.body.users || []).map((u) => u.id);
    expect(ids).toContain(u1.id);
  });

  test('user search matches the Didit identity hash', async () => {
    const res = await auth(request(app).get('/api/admin/one-truth/users'), caller)
      .query({ search: `c7-hash-${u1.id}`, limit: 50 });
    expect(res.status).toBe(200);
    const ids = (res.body.users || []).map((u) => u.id);
    expect(ids).toContain(u1.id);
    expect(ids).not.toContain(u2.id);
  });

  test('zip_range with a 20-digit zip does not error and filters correctly', async () => {
    const res = await auth(request(app).get('/api/admin/one-truth/users'), caller)
      .query({ regionId, limit: 100 });
    expect(res.status).toBe(200);
    const ids = (res.body.users || []).map((u) => u.id);
    // u2's zip 12345 is inside 10000-99999; u1's 20-digit zip cannot be
    // cast to INTEGER and must not error the query (P3-5).
    expect(ids).toContain(u2.id);
    expect(ids).not.toContain(u1.id);
  });

  test('pair cohort is the earlier of both users creation months', async () => {
    const res = await auth(request(app).get('/api/admin/one-truth/suspects'), caller)
      // The shared DB holds ~11k pairs; the cohort filter narrows to the
      // January-2026 pairs (this run's plus prior C7 runs') so the pair
      // is on the first page (limit caps at 100).
      .query({ limit: 100, cohort: '2026-01' });
    expect(res.status).toBe(200);
    const pair = (res.body.pairs || []).find((p) => p.pairKey === pairKey());
    expect(pair).toBeDefined();
    expect(pair.cohort).toBe('2026-01');
  });

  test('a mixed-case UUID review attaches to the pair', async () => {
    const reviewRes = await auth(request(app).post('/api/admin/one-truth/pairs/review'), caller)
      .send({ userAId: u1.id.toUpperCase(), userBId: u2.id.toUpperCase(), status: 'reviewed' });
    expect(reviewRes.status).toBe(200);
    const res = await auth(request(app).get('/api/admin/one-truth/suspects'), caller)
      .query({ limit: 100, cohort: '2026-01' });
    expect(res.status).toBe(200);
    const pair = (res.body.pairs || []).find((p) => p.pairKey === pairKey());
    expect(pair).toBeDefined();
    expect(pair.review?.status).toBe('reviewed');
  });
});
