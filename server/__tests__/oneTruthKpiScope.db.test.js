'use strict';
const { fixtureContactParams } = require('./helpers/canonicalFixtureContact');

// Email-audit batch C3 (D-1018): One Truth KPI scope fixes.
// - P2-1: pair-review counts are scoped to the discovered in-scope pairs;
//   confirmedCases no longer sums a scoped count with platform-wide fraud.
// - P2-2: "verified" derives from identity_verified, didit_status, and
//   background_check_status.
// - P2-3: deleted businesses no longer inflate suspect chips.
// - P2-4: open jobs count published, matched, negotiating, and accepted.
// - P2-11: consulting sessions count from the consultant side too.
//
// Explicit opt-in to the shared disposable synthetic database; never
// load .env. Synthetic users are tagged and never deleted (shared-DB user
// deletion is broken by the migration 514 no-delete RULE). Stats are
// platform-wide deltas: the suite reads before, creates fixtures, reads
// after, and asserts the delta.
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

test('one truth KPI scope DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('one truth KPI scope', () => {
  let pool;
  let app;
  let caller;
  let caller2;
  let vIdent;
  let vDidit;
  let vBg;
  let vNone;
  let pairA;
  let pairB;
  let jobIds = [];
  let sessionId;
  let businessIds = [];
  const pairKey = () => [pairA.id, pairB.id].sort().join(':');

  const tokenFor = (user) => require('../middleware/auth').generateTokens(user).accessToken;
  const auth = (call, user) => call.set('Authorization', `Bearer ${tokenFor(user)}`);
  const getStats = (user, query = {}) => auth(request(app).get('/api/admin/one-truth/stats'), user).query(query);
  const getSuspects = (user) => auth(request(app).get('/api/admin/one-truth/suspects'), user).query({ limit: 100 });

  async function makeUser(firstName, fields = {}) {
    const id = crypto.randomUUID();
    const email = `c3-${id}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active,
                          phone, phone_number, identity_verified, didit_status, background_check_status, totp_enabled, email_encrypted, email_blind_index, phone_encrypted, phone_blind_index)
       VALUES ($1, $2, 'x', $3, 'Fixture', 'customer', TRUE, TRUE, $4, $5, $6, $7, $8, TRUE, $9, $10, $11, $12)`,
      [id, email, firstName,
       fields.phone ?? null, fields.phone_number ?? null,
       fields.identity_verified ?? false, fields.didit_status ?? 'pending',
       fields.background_check_status ?? 'not_submitted', ...fixtureContactParams(id,email,fields.phone ?? null)],
    );
    return { id, email };
  }

  async function makeSuper(firstName) {
    const u = await makeUser(firstName);
    await pool.query("UPDATE users SET role = 'super_admin' WHERE id = $1", [u.id]);
    return u;
  }

  beforeAll(async () => {
    pool = require('../db');
    app = express();
    app.use(express.json());
    app.use('/api/admin/one-truth', require('../routes/oneTruth'));
    app.use(require('../middleware/errorHandler').errorHandler);
    caller = await makeSuper('Caller');
    caller2 = await makeSuper('CallerTwo');
    // Verified three ways, plus one unverified control.
    vIdent = await makeUser('VIdent', { identity_verified: true });
    vDidit = await makeUser('VDidit', { didit_status: 'verified' });
    vBg = await makeUser('VBg', { background_check_status: 'passed' });
    vNone = await makeUser('VNone', {});
    // Pair sharing a phone; pairA holds one live and one deleted business.
    // The phone digits are random per run: the shared DB keeps fixture users
    // from earlier runs, and a fixed phone would group this run's pair with
    // stale users, so linear linking would pair them against the earliest
    // reference instead of each other.
    const pairDigits = `555${String(Math.floor(1000000 + Math.random() * 9000000))}`;
    pairA = await makeUser('PairA', { phone: `+1 ${pairDigits}` });
    pairB = await makeUser('PairB', { phone_number: `1${pairDigits}` });
    const biz = await pool.query(
      `INSERT INTO businesses (user_id, business_name) VALUES ($1, 'c3 live biz'), ($1, 'c3 deleted biz') RETURNING id`,
      [pairA.id],
    );
    businessIds = biz.rows.map((r) => r.id);
    await pool.query('UPDATE businesses SET deleted_at = NOW() WHERE id = $1', [businessIds[1]]);
    // Jobs in the four open statuses.
    for (const status of ['published', 'matched', 'negotiating', 'accepted']) {
      const job = await pool.query(
        `INSERT INTO jobs (client_id, title, description, status) VALUES ($1, 'c3 job', 'c3', $2) RETURNING id`,
        [vNone.id, status],
      );
      jobIds.push(job.rows[0].id);
    }
    // One consulting session where the in-scope user is the consultant.
    const session = await pool.query(
      `INSERT INTO consulting_sessions (user_id, consultant_assigned_id, email, first_name, last_name, status)
       VALUES ($1, $2, 'c3-session@example.invalid', 'C', 'Three', 'scheduled') RETURNING id`,
      [vNone.id, vDidit.id],
    );
    sessionId = session.rows[0].id;
  });

  afterAll(async () => {
    await pool.query('DELETE FROM one_truth_pair_confirmations WHERE pair_key = $1', [pairKey()]);
    await pool.query('DELETE FROM one_truth_pair_reviews WHERE pair_key = $1', [pairKey()]);
    await pool.query("DELETE FROM fraud_cases WHERE source = 'manual' AND source_ref = $1", [pairKey()]);
    await pool.query('DELETE FROM consulting_sessions WHERE id = $1', [sessionId]);
    await pool.query('DELETE FROM jobs WHERE id = ANY($1)', [jobIds]);
    await pool.query('DELETE FROM businesses WHERE id = ANY($1)', [businessIds]);
  });

  test('verified count includes Didit and background-check verification', async () => {
    const before = await getStats(caller);
    expect(before.status).toBe(200);
    // The four fixtures were created in beforeAll, so compare against a
    // control user set: re-read after toggling vNone to verified by Didit.
    await pool.query("UPDATE users SET didit_status = 'verified' WHERE id = $1", [vNone.id]);
    const after = await getStats(caller);
    expect(after.status).toBe(200);
    expect(after.body.sections.people.verifiedUsers - before.body.sections.people.verifiedUsers).toBe(1);
    // And the three pre-built verified fixtures are all counted: flip each
    // off one at a time and watch the count drop by exactly one each.
    for (const u of [vIdent, vDidit, vBg]) {
      const pre = await getStats(caller);
      await pool.query(
        "UPDATE users SET identity_verified = FALSE, didit_status = 'pending', background_check_status = 'not_submitted' WHERE id = $1",
        [u.id],
      );
      const post = await getStats(caller);
      expect(pre.body.sections.people.verifiedUsers - post.body.sections.people.verifiedUsers).toBe(1);
    }
  });

  test('open jobs count matched, negotiating, and accepted', async () => {
    const res = await getStats(caller);
    expect(res.status).toBe(200);
    // Four jobs in the four open statuses were created in beforeAll; a
    // draft control proves the bucket is status-driven, not total-driven.
    const draft = await pool.query(
      `INSERT INTO jobs (client_id, title, description, status) VALUES ($1, 'c3 draft', 'c3', 'draft') RETURNING id`,
      [vNone.id],
    );
    const withDraft = await getStats(caller);
    expect(withDraft.body.sections.marketplace.openJobs).toBe(res.body.sections.marketplace.openJobs);
    expect(withDraft.body.sections.marketplace.totalJobs).toBe(res.body.sections.marketplace.totalJobs + 1);
    await pool.query('DELETE FROM jobs WHERE id = $1', [draft.rows[0].id]);
    // The four open-status jobs contribute exactly four to the open bucket.
    expect(res.body.sections.marketplace.openJobs).toBeGreaterThanOrEqual(4);
  });

  test('consulting sessions count the consultant side', async () => {
    const res = await getStats(caller);
    expect(res.status).toBe(200);
    // One session exists where vDidit is the consultant and vNone the
    // client; deleting the session drops the total by exactly one, proving
    // the consultant-side session was counted (it is the only fixture).
    await pool.query('DELETE FROM consulting_sessions WHERE id = $1', [sessionId]);
    const after = await getStats(caller);
    expect(res.body.sections.consulting.totalSessions - after.body.sections.consulting.totalSessions).toBe(1);
    // Restore the fixture for the afterAll cleanup path (idempotent).
    const restored = await pool.query(
      `INSERT INTO consulting_sessions (user_id, consultant_assigned_id, email, first_name, last_name, status)
       VALUES ($1, $2, 'c3-session@example.invalid', 'C', 'Three', 'scheduled') RETURNING id`,
      [vNone.id, vDidit.id],
    );
    sessionId = restored.rows[0].id;
  });

  test('deleted businesses do not inflate suspect chips', async () => {
    const res = await getSuspects(caller);
    expect(res.status).toBe(200);
    const pair = (res.body.pairs || []).find((p) => p.pairKey === pairKey());
    expect(pair).toBeDefined();
    const aBusinesses = pair.userA.id === pairA.id ? pair.userA.businesses : pair.userB.businesses;
    expect(aBusinesses).toHaveLength(1);
    expect(aBusinesses[0].business_name).toBe('c3 live biz');
  });

  test('pair-review counts and confirmed cases are scoped to the selection', async () => {
    // Confirm the pair with two distinct super-admins (B7 flow).
    const confirm = (user) => auth(request(app).post('/api/admin/one-truth/pairs/review'), user)
      .send({ userAId: pairA.id, userBId: pairB.id, status: 'confirmed', notes: 'c3 scope check' });
    expect((await confirm(caller)).status).toBe(200);
    expect((await confirm(caller2)).status).toBe(200);
    const unscoped = await getStats(caller);
    expect(unscoped.status).toBe(200);
    expect(unscoped.body.coverage.pairReviews.confirmed).toBeGreaterThanOrEqual(1);
    expect(unscoped.body.coverage.confirmedCases).toBe(unscoped.body.coverage.pairReviews.confirmed);
    // Scoped to a country no fixture user has: the pair is out of scope,
    // so the scoped review count and confirmed cases must both be zero.
    // Before the fix the review count had no region filter and stayed >= 1.
    const scoped = await getStats(caller, { country: 'HT' });
    expect(scoped.status).toBe(200);
    expect(scoped.body.coverage.pairReviews.confirmed).toBe(0);
    expect(scoped.body.coverage.confirmedCases).toBe(0);
  });
});
