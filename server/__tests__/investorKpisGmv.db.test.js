'use strict';

// Controller-layer pin for investor GMV: GET /api/investor/kpis reports
// kpis.gmv_cents equal to the registry value, hardcoded to the USD slice,
// and identical for ?period=7d and ?period=1y (GMV is all-time; the period
// parameter moves revenue/completion-rate windows, not GMV). A soft-deleted
// completed job must not count at this layer either. The controller reads
// through the shared pool, so the tables below are the minimal columns its
// queries touch (users, helper_profiles, jobs, platform_ledger,
// subscriptions, payouts); unrelated KPI sections stay zero-valued.

const crypto = require('crypto');
const schema = `investor_kpis_${crypto.randomBytes(6).toString('hex')}`;
const url = process.env.STATEMENT_TEST_DATABASE_URL;
if (url) {
  const target = new URL(url);
  if (!['127.0.0.1', 'localhost'].includes(target.hostname) || target.pathname !== '/credit_statement_test') {
    throw new Error('fixtures require the disposable statement test database');
  }
  target.searchParams.set('options', `-c search_path=${schema},public`);
  process.env.DATABASE_URL = target.toString();
}
jest.unmock('pg');
jest.unmock('../db');

const db = require('../db');
const { investorGmvCents } = require('../analytics/metricsRegistry');
const { getKpis } = require('../controllers/investorController');

const describeDb = url ? describe : describe.skip;

function callKpis(period) {
  return new Promise((resolve, reject) => {
    const req = { query: { period } };
    const res = {
      json: (body) => resolve(body),
      status: () => res,
    };
    Promise.resolve(getKpis(req, res)).catch(reject);
  });
}

describeDb('investor KPIs controller: GMV', () => {
  beforeAll(async () => {
    await db.query(`CREATE SCHEMA ${schema}`);
    await db.query(`CREATE TABLE ${schema}.users (id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      role TEXT, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), email_verified BOOLEAN DEFAULT FALSE)`);
    await db.query(`CREATE TABLE ${schema}.helper_profiles (user_id UUID PRIMARY KEY,
      is_identity_verified BOOLEAN DEFAULT FALSE, is_background_checked BOOLEAN DEFAULT FALSE,
      avg_rating NUMERIC, total_reviews INT)`);
    await db.query(`CREATE TABLE ${schema}.jobs (id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      status TEXT NOT NULL DEFAULT 'published', created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      bid_count INT DEFAULT 0, deleted_at TIMESTAMPTZ, currency_code TEXT DEFAULT 'USD',
      final_price_cents BIGINT, budget_max NUMERIC(10,2), client_id UUID)`);
    await db.query(`CREATE TABLE ${schema}.platform_ledger (id BIGSERIAL PRIMARY KEY,
      job_id UUID, user_id UUID, source_type TEXT, currency TEXT DEFAULT 'USD', amount_cents BIGINT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
    await db.query(`CREATE TABLE ${schema}.subscriptions (id BIGSERIAL PRIMARY KEY, status TEXT, user_id UUID)`);
    await db.query(`CREATE TABLE ${schema}.businesses (id INT PRIMARY KEY, user_id UUID)`);
    await db.query(`CREATE TABLE ${schema}.payouts (id BIGSERIAL PRIMARY KEY, status TEXT,
      amount_cents BIGINT, amount NUMERIC, user_id UUID)`);
  });
  // G-45 (D-1320): this describe shares its schema with the
  // position-scope describe below (the pool's search_path is fixed to
  // this schema at module load), so the schema is dropped by the last
  // describe's afterAll, not here.
  afterAll(async () => {});
  beforeEach(async () => {
    await db.query(`TRUNCATE ${schema}.users, ${schema}.helper_profiles, ${schema}.jobs,
      ${schema}.platform_ledger, ${schema}.subscriptions, ${schema}.payouts, ${schema}.businesses`);
  });

  test('gmv_cents matches the registry USD value and is identical for 7d and 1y', async () => {
    await db.query(`INSERT INTO jobs (status, currency_code, final_price_cents, created_at) VALUES
      ('completed', 'USD', 5000, NOW()),
      ('completed', 'USD', 7000, NOW()),
      ('completed', 'USD', 3000, NOW() - INTERVAL '5 years'),
      ('completed', 'USD', NULL, NOW()),
      ('in_progress', 'USD', 99999, NOW()),
      ('cancelled', 'USD', 88888, NOW()),
      ('completed', 'EUR', 60000, NOW())`);
    await db.query(`INSERT INTO jobs (status, currency_code, final_price_cents) VALUES
      ('completed', 'USD', 44444)`);
    await db.query(`UPDATE jobs SET deleted_at = NOW() WHERE final_price_cents = 44444`);

    const registryValue = await investorGmvCents(db, 'USD');
    expect(registryValue).toBe(15000);

    const short = await callKpis('7d');
    const long = await callKpis('1y');
    expect(short.kpis.gmv_cents).toBe(registryValue);
    expect(long.kpis.gmv_cents).toBe(registryValue);
    expect(long.kpis.gmv_cents).toBe(short.kpis.gmv_cents);
    expect(short.period).toBe('7d');
    expect(long.period).toBe('1y');
  });
});

// G14 (D-1928/D-1929): the KPI freshness stamp (721) and the
// missing-data signal (722). Every source present means the numbers are
// live as of computedAt; a missing source table means the read is partial
// and the affected zeros are flagged, never presented as real values.
// This describe sits before the G-45 describe, whose afterAll drops the
// shared schema and closes the pool as the last describe in the file.
describeDb('investor KPIs controller: freshness stamp and missing-data warning', () => {
  beforeEach(async () => {
    await db.query(`TRUNCATE ${schema}.users, ${schema}.helper_profiles, ${schema}.jobs,
      ${schema}.platform_ledger, ${schema}.subscriptions, ${schema}.payouts, ${schema}.businesses`);
  });

  test('a missing source table is reported: freshness is partial and names the source', async () => {
    // No migration creates a bare `payouts` table (see the G-45 note
    // above), so in this test database the payouts source is always
    // missing: the read is partial and says so, instead of serving the
    // fail-open zero silently. computedAt is still a valid recent stamp.
    await db.query(`INSERT INTO ${schema}.users (role) VALUES ('customer')`);
    const before = Date.now();
    const body = await callKpis('30d');
    expect(body.freshness.state).toBe('partial');
    expect(body.freshness.unavailableSources).toContain('payouts');
    expect(body.kpis.pending_payouts_cents).toBe(0);
    const computedAt = Date.parse(body.freshness.computedAt);
    expect(Number.isFinite(computedAt)).toBe(true);
    expect(computedAt).toBeGreaterThanOrEqual(before - 1000);
    expect(computedAt).toBeLessThanOrEqual(Date.now() + 1000);
  });

  test('a skipped KPI query is reported: the jobs source joins the unavailable list', async () => {
    await db.query(`INSERT INTO ${schema}.users (role) VALUES ('customer')`);
    await db.query(`INSERT INTO ${schema}.jobs (status, currency_code, final_price_cents) VALUES ('completed', 'USD', 5000)`);
    // Drop a column the jobs KPI query needs, so the query is skipped
    // (fail-open) instead of running; the jobs zero is then flagged.
    try {
      await db.query(`ALTER TABLE ${schema}.jobs DROP COLUMN bid_count`);
      const body = await callKpis('30d');
      expect(body.freshness.state).toBe('partial');
      expect(body.freshness.unavailableSources).toContain('jobs');
      expect(body.kpis.completed_jobs).toBe(0);
    } finally {
      await db.query(`ALTER TABLE ${schema}.jobs ADD COLUMN bid_count INT DEFAULT 0`);
    }
    // The restored column takes jobs back out of the unavailable list.
    const after = await callKpis('30d');
    expect(after.freshness.unavailableSources).not.toContain('jobs');
  });
});

// G-45 (D-1320): a position-scoped caller sees their positions' numbers
// where attribution exists (jobs by client, ledger rows tied to the owner
// or their jobs, subscriptions and payouts of the owner) and keeps the
// platform-wide label only for the keys with no per-position attribution
// (users, helpers). A caller with no entities sees scoped zeros.
// This describe shares the first describe's schema: the pool's
// search_path is fixed to it at module load, so tables created in any
// other schema would be invisible to the controller.
function callKpisScoped(period, audience) {
  return new Promise((resolve, reject) => {
    const req = { query: { period }, investorAudience: audience };
    const res = { json: (body) => resolve(body), status: () => res };
    Promise.resolve(getKpis(req, res)).catch(reject);
  });
}

describeDb('investor KPIs controller: G-45 position scope', () => {
  const ownerA = crypto.randomUUID();
  const ownerB = crypto.randomUUID();
  const stranger = crypto.randomUUID();
  const helper = crypto.randomUUID();
  let businessA;
  let businessB;

  beforeEach(async () => {
    await db.query(`TRUNCATE ${schema}.users, ${schema}.helper_profiles, ${schema}.jobs,
      ${schema}.platform_ledger, ${schema}.subscriptions, ${schema}.payouts, ${schema}.businesses`);
    const { rows } = await db.query(`INSERT INTO ${schema}.businesses (id, user_id) VALUES (1, $1), (2, $2) RETURNING id`,
      [ownerA, ownerB]);
    businessA = rows[0].id;
    businessB = rows[1].id;
  });
  afterAll(async () => {
    await db.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    // Last describe in the file: close the shared pool here.
    try { await db.end(); } catch { /* already closed */ }
  });

  test('position-scoped caller sees only their positions numbers; users/helpers stay platform-wide', async () => {
    await db.query(`INSERT INTO ${schema}.users (id, role) VALUES
      ($1, 'customer'), ($2, 'customer'), ($3, 'customer'), ($4, 'helper')`,
      [ownerA, ownerB, stranger, helper]);
    await db.query(`INSERT INTO ${schema}.helper_profiles (user_id, is_identity_verified, is_background_checked, avg_rating, total_reviews)
      VALUES ($1, TRUE, TRUE, 4.5, 10)`, [helper]);
    // Owner A: one completed (5000), one published, one cancelled.
    // Owner B: one completed (7000), one in progress. A soft-deleted
    // completed job of owner A must not count.
    const { rows: [jobA] } = await db.query(`INSERT INTO ${schema}.jobs (status, currency_code, final_price_cents, client_id) VALUES
      ('completed', 'USD', 5000, $1) RETURNING id`, [ownerA]);
    const { rows: [jobB] } = await db.query(`INSERT INTO ${schema}.jobs (status, currency_code, final_price_cents, client_id) VALUES
      ('completed', 'USD', 7000, $1) RETURNING id`, [ownerB]);
    await db.query(`INSERT INTO ${schema}.jobs (status, currency_code, final_price_cents, client_id) VALUES
      ('published', 'USD', NULL, $1),
      ('cancelled', 'USD', NULL, $1),
      ('in_progress', 'USD', NULL, $2)`, [ownerA, ownerB]);
    const { rows: [deletedJob] } = await db.query(`INSERT INTO ${schema}.jobs
      (status, currency_code, final_price_cents, client_id) VALUES
      ('completed', 'USD', 9999, $1) RETURNING id`, [ownerA]);
    await db.query(`UPDATE ${schema}.jobs SET deleted_at = NOW() WHERE id = $1`, [deletedJob.id]);
    // Ledger: owner A job fee 1000 (linked to A's completed job, so the
    // take-rate join sees it) + subscription 500 + refund 300; owner B
    // job fee 2000 linked to B's completed job; an unattributed fee 9999
    // belongs to no one.
    await db.query(`INSERT INTO ${schema}.platform_ledger (source_type, currency, amount_cents, user_id, job_id) VALUES
      ('job_fee', 'USD', 1000, $1, $3),
      ('subscription', 'USD', 500, $1, NULL),
      ('refund', 'USD', -300, $1, NULL),
      ('job_fee', 'USD', 2000, $2, $4),
      ('job_fee', 'USD', 9999, NULL, NULL)`, [ownerA, ownerB, jobA.id, jobB.id]);
    await db.query(`INSERT INTO ${schema}.subscriptions (status, user_id) VALUES
      ('active', $1), ('active', $2), ('active', $3)`, [ownerA, ownerB, stranger]);
    // No payouts fixture: no migration creates a bare `payouts` table,
    // so the controller's fail-open tableExists guard skips the pending
    // payouts block entirely (pre-existing, platform-wide too — the
    // platform path reads the same 0). The scoped filter on that block
    // mirrors the subscriptions filter above, which is covered here.
    // A bare payouts table would need a migration of its own, out of
    // this slice's scope.

    const body = await callKpisScoped('30d', { entity_ids: [businessA], opportunity_ids: [] });
    expect(body.scope.type).toBe('position');
    expect(body.scope.entityIds).toEqual([businessA]);
    expect(body.scope.scoped).toContain('gmv_cents');
    expect(body.scope.platformWide).toContain('total_users');

    const k = body.kpis;
    expect(k.gmv_cents).toBe(5000);
    expect(k.completed_jobs).toBe(1);
    expect(k.open_jobs).toBe(1);
    expect(k.cancelled_jobs).toBe(1);
    expect(k.active_jobs).toBe(0);
    expect(k.completion_rate).toBe(50);
    expect(k.revenue_total_cents).toBe(1500);
    expect(k.refunds_cur_cents).toBe(300);
    expect(k.active_subscriptions).toBe(1);
    expect(k.take_rate_pct).toBe(20);
    // No per-position attribution: platform-wide totals, labeled as such.
    expect(k.total_users).toBe(4);
    expect(k.total_helpers).toBe(1);
    expect(k.verified_helpers).toBe(1);
  });

  test('position-scoped caller with no entities sees scoped zeros', async () => {
    await db.query(`INSERT INTO ${schema}.users (id, role) VALUES ($1, 'customer')`, [ownerB]);
    await db.query(`INSERT INTO ${schema}.jobs (status, currency_code, final_price_cents, client_id) VALUES
      ('completed', 'USD', 7000, $1)`, [ownerB]);
    const body = await callKpisScoped('30d', { entity_ids: [], opportunity_ids: [] });
    expect(body.scope.type).toBe('position');
    expect(body.kpis.gmv_cents).toBe(0);
    expect(body.kpis.completed_jobs).toBe(0);
    expect(body.kpis.total_users).toBe(1);
  });
});
