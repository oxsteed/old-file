'use strict';

// G14 (D-1928/D-1929): the investor KPI freshness stamp (721) and the
// missing-data signal (722), at the controller level with a mocked pool.
// The DB suite (investorKpisGmv.db.test.js) pins the partial paths that
// a real database can produce (a missing source table, a skipped query);
// this file pins the `current` state, which no real test database can
// reach because no migration creates a bare `payouts` table, so the
// payouts source is always missing there.

jest.mock('../db', () => ({ query: jest.fn() }));
jest.mock('../analytics/metricsRegistry', () => ({
  PERIOD_INTERVAL: {
    '7d': { interval: '7 days', prev: '14 days', trunc: 'day' },
    '30d': { interval: '30 days', prev: '60 days', trunc: 'day' },
    '90d': { interval: '90 days', prev: '180 days', trunc: 'week' },
    '1y': { interval: '1 year', prev: '2 years', trunc: 'month' },
  },
  platformRevenue: jest.fn(),
  investorGmvCents: jest.fn(),
  investorTakeRatePct: jest.fn(),
}));
jest.mock('../analytics/operationalMetrics', () => ({
  jobCompletionRate: jest.fn(),
  jobCompletionRateAllTime: jest.fn(),
}));

const pool = require('../db');
const metricsRegistry = require('../analytics/metricsRegistry');
const operationalMetrics = require('../analytics/operationalMetrics');
const { getKpis } = require('../controllers/investorController');

let failJobsQuery = false;

function callKpis(period = '30d') {
  return new Promise((resolve, reject) => {
    const req = { query: { period } };
    const res = { json: (body) => resolve(body), status: () => res };
    Promise.resolve(getKpis(req, res)).catch(reject);
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  failJobsQuery = false;
  metricsRegistry.platformRevenue.mockResolvedValue({
    total_cents: 1000, period_cents: 500, prev_cents: 400, mtd_cents: 100,
    subscription_period_cents: 50, refunds_period_cents: 10,
  });
  metricsRegistry.investorGmvCents.mockResolvedValue(5000);
  metricsRegistry.investorTakeRatePct.mockResolvedValue(20);
  operationalMetrics.jobCompletionRate.mockResolvedValue({ completion_rate_pct: 50 });
  operationalMetrics.jobCompletionRateAllTime.mockResolvedValue({ completion_rate_pct: 60 });
  pool.query.mockImplementation(async (sql) => {
    if (String(sql).includes('information_schema.tables')) return { rows: [{ '1': 1 }] };
    if (String(sql).includes('FROM users')) {
      return { rows: [{
        total_users: 2, total_customers: 1, total_helpers: 1,
        new_users_cur: 1, new_users_prev: 0, verified_users: 1,
      }] };
    }
    if (String(sql).includes('FROM helper_profiles')) {
      return { rows: [{ verified: 1, avg_rating: 4.5 }] };
    }
    if (String(sql).includes('FROM jobs')) {
      if (failJobsQuery) throw new Error('jobs unavailable');
      return { rows: [{
        open_jobs: 1, active_jobs: 0, completed_jobs: 1, cancelled_jobs: 0,
        new_jobs_cur: 1, new_jobs_prev: 0, avg_bids: 2.5,
      }] };
    }
    if (String(sql).includes('FROM subscriptions')) return { rows: [{ cnt: 1 }] };
    if (String(sql).includes('FROM payouts')) return { rows: [{ total: 2500 }] };
    return { rows: [] };
  });
});

test('all sources present: freshness is current and the KPIs carry real values', async () => {
  const before = Date.now();
  const body = await callKpis('30d');
  expect(body.freshness.state).toBe('current');
  expect(body.freshness.unavailableSources).toEqual([]);
  const computedAt = Date.parse(body.freshness.computedAt);
  expect(Number.isFinite(computedAt)).toBe(true);
  expect(computedAt).toBeGreaterThanOrEqual(before - 1000);
  expect(computedAt).toBeLessThanOrEqual(Date.now() + 1000);
  expect(body.kpis.total_users).toBe(2);
  expect(body.kpis.completed_jobs).toBe(1);
  expect(body.kpis.gmv_cents).toBe(5000);
  expect(body.kpis.pending_payouts_cents).toBe(2500);
});

test('a skipped jobs query: freshness is partial, jobs is named, its zeros are flagged', async () => {
  failJobsQuery = true;
  const body = await callKpis('30d');
  expect(body.freshness.state).toBe('partial');
  expect(body.freshness.unavailableSources).toEqual(['jobs']);
  // The fail-open zeros are still served, but flagged, not silent.
  expect(body.kpis.completed_jobs).toBe(0);
  expect(body.kpis.open_jobs).toBe(0);
  // Sources that did run keep their values.
  expect(body.kpis.total_users).toBe(2);
  expect(body.kpis.pending_payouts_cents).toBe(2500);
});
