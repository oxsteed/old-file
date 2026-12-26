'use strict';

// Exercise the real controller and metric registry with a disposable mock
// pool: metadata only, no new queries or data source, no real report reads.
jest.mock('../db', () => ({ query: jest.fn() }));
const pool = require('../db');
const { getRevenueChart, getFranchisePipeline, getSupplyDemand } = require('../controllers/investorController');

const present = { rows: [{ '?column?': 1 }] };
const empty = { rows: [] };
const platform = { type: 'platform_wide' };
const audience = { entity_ids: [17, 42], opportunity_ids: ['position-fixture'] };
const scope = { type: 'position', entityIds: [17, 42], opportunityIds: ['position-fixture'] };
const totals = { job_fee: 0, subscription: 0, refunds: 0 };

async function invoke(handler, query = {}, investorAudience) {
  const before = Date.now();
  const req = { query, investorAudience };
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn().mockReturnThis() };
  await handler(req, res);
  const body = res.json.mock.calls[0][0];
  if (body.freshness) {
    const stamp = Date.parse(body.freshness.computedAt);
    expect(stamp).toBeGreaterThanOrEqual(before);
    expect(stamp).toBeLessThanOrEqual(Date.now());
  }
  return { body, res };
}
const freshness = (state, unavailableSources) => ({ state, unavailableSources, computedAt: expect.any(String) });
beforeEach(() => pool.query.mockReset());

describe('revenue chart freshness', () => {
  test('true empty revenue read is current and remains platform-wide even for position audience', async () => {
    pool.query.mockResolvedValueOnce(present).mockResolvedValueOnce(empty);
    const { body } = await invoke(getRevenueChart, { currency: 'JPY', period: '90d' }, audience);
    expect(body).toEqual({ chart: [], totals, period: '90d', currency: 'JPY', scope: platform, freshness: freshness('current', []) });
    const [[probe, probeParams], [sql, params]] = pool.query.mock.calls;
    expect(probe).toMatch(/information_schema\.tables/);
    expect(probeParams).toEqual(['platform_ledger']);
    expect(sql).toMatch(/UPPER\(currency\) = UPPER\(\$3\)/);
    expect(params.slice(0, 3)).toEqual(['week', '90 days', 'JPY']);
  });
  test('stored revenue buckets and total calculations unchanged', async () => {
    const rows = [{ period: '2026-12-01', job_fee_cents: '100', subscription_cents: '50', refunds_cents: '10' }];
    pool.query.mockResolvedValueOnce(present).mockResolvedValueOnce({ rows });
    const { body } = await invoke(getRevenueChart);
    expect(body).toEqual({
      chart: [{ period: '2026-12-01', job_fee_cents: 100, subscription_cents: 50, refunds_cents: 10 }],
      totals: { job_fee: 100, subscription: 50, refunds: 10 }, period: '30d', currency: 'USD', scope: platform, freshness: freshness('current', []),
    });
  });
  test.each(['missing', 'probe-failure'])('ledger %s preserves legacy early return and marks partial', async mode => {
    if (mode === 'missing') pool.query.mockResolvedValueOnce(empty);
    else pool.query.mockRejectedValueOnce(new Error('probe failed'));
    const { body } = await invoke(getRevenueChart, { period: '7d' });
    expect(body).toEqual({ chart: [], period: '7d', currency: 'USD', freshness: freshness('partial', ['platform_ledger']) });
    expect(pool.query).toHaveBeenCalledTimes(1);
  });
  test('ledger query exception preserves existing fail-open totals and platform scope, marks partial', async () => {
    pool.query.mockResolvedValueOnce(present).mockRejectedValueOnce(new Error('ledger unavailable'));
    const { body } = await invoke(getRevenueChart, { currency: 'KWD' }, audience);
    expect(body).toEqual({ chart: [], totals, period: '30d', currency: 'KWD', scope: platform, freshness: freshness('partial', ['platform_ledger']) });
    expect(pool.query).toHaveBeenCalledTimes(2);
  });
  test('invalid currency still rejects before any read', async () => {
    const { body, res } = await invoke(getRevenueChart, { currency: 'USD,JPY' });
    expect(res.status).toHaveBeenCalledWith(400);
    expect(body).toEqual({ error: 'Invalid currency. Use a 3-letter ISO code.' });
    expect(pool.query).not.toHaveBeenCalled();
  });
});

describe('franchise pipeline freshness', () => {
  test('position-scoped successful pipeline retains exact ids and totals', async () => {
    const rows = [{ status: 'approved', count: '2', oldest: '2026-12-01', latest_activity: '2026-12-20' }];
    pool.query.mockResolvedValueOnce(present).mockResolvedValueOnce({ rows });
    const { body } = await invoke(getFranchisePipeline, {}, audience);
    expect(body).toEqual({ pipeline: rows, total: 2, scope, freshness: freshness('current', []) });
    expect(pool.query.mock.calls[1]).toEqual([expect.stringMatching(/WHERE linked_business_id = ANY\(\$1::bigint\[\]\)/), [[17, 42]]]);
  });
  test('true empty platform pipeline lacks position filter, current freshness', async () => {
    pool.query.mockResolvedValueOnce(present).mockResolvedValueOnce(empty);
    const { body } = await invoke(getFranchisePipeline);
    expect(body).toEqual({ pipeline: [], total: 0, scope: platform, freshness: freshness('current', []) });
    expect(pool.query.mock.calls[1][0]).not.toContain('linked_business_id = ANY');
    expect(pool.query.mock.calls[1][1]).toEqual([]);
  });
  test('empty authorized position scope never reads platform pipeline', async () => {
    pool.query.mockResolvedValueOnce(present);
    const { body } = await invoke(getFranchisePipeline, {}, { entity_ids: [], opportunity_ids: [] });
    expect(body).toEqual({ pipeline: [], total: 0, scope: { type: 'position', entityIds: [], opportunityIds: [] }, freshness: freshness('current', []) });
    expect(pool.query).toHaveBeenCalledTimes(1);
  });
  test.each(['missing','probe-failure'])('franchise table %s stays legacy early return, source unavailable', async mode => {
    if (mode === 'missing') pool.query.mockResolvedValueOnce(empty);
    else pool.query.mockRejectedValueOnce(new Error('probe failed'));
    const { body } = await invoke(getFranchisePipeline, {}, audience);
    expect(body).toEqual({ pipeline: [], total: 0, freshness: freshness('partial', ['franchise_applications']) });
    expect(pool.query).toHaveBeenCalledTimes(1);
  });
  test('failed scoped query is partial and does not widen scope', async () => {
    pool.query.mockResolvedValueOnce(present).mockRejectedValueOnce(new Error('franchise read failed'));
    const { body } = await invoke(getFranchisePipeline, {}, audience);
    expect(body).toEqual({ pipeline: [], total: 0, scope, freshness: freshness('partial', ['franchise_applications']) });
    expect(pool.query.mock.calls[1]).toEqual([expect.stringMatching(/WHERE linked_business_id = ANY\(\$1::bigint\[\]\)/), [[17, 42]]]);
    expect(pool.query).toHaveBeenCalledTimes(2);
  });
});

describe('supply and demand freshness', () => {
  const available = { rows: [{ available_now: '3', listed: '8' }] };
  const weekly = [{ week: '2026-12-01', jobs_posted: '7', jobs_completed: '2' }];
  const categories = [{ category: 'fixture', total: '7', completed: '2', avg_bids: '1.5' }];
  test('all present with true zeros and empty arrays is current', async () => {
    pool.query.mockResolvedValueOnce(present).mockResolvedValueOnce(present).mockResolvedValueOnce(empty).mockResolvedValueOnce(empty).mockResolvedValueOnce({ rows: [{ available_now: '0', listed: '0' }] });
    const { body } = await invoke(getSupplyDemand, {}, audience);
    expect(body).toEqual({ weekly: [], categories: [], helpers_available: 0, helpers_listed: 0, scope: platform, freshness: freshness('current', []) });
    expect(pool.query.mock.calls[2][0]).toContain("interval '8 weeks'");
    expect(pool.query.mock.calls[3][0]).toContain("interval '90 days'");
    expect(pool.query.mock.calls[2][1]).toEqual([]);
    expect(pool.query.mock.calls[3][1]).toEqual([]);
    expect(pool.query.mock.calls[4][1]).toEqual([]);
  });
  test('missing jobs still returns actual helper availability with partial freshness', async () => {
    pool.query.mockResolvedValueOnce(empty).mockResolvedValueOnce(present).mockResolvedValueOnce(available);
    const { body } = await invoke(getSupplyDemand);
    expect(body).toEqual({ weekly: [], categories: [], helpers_available: 3, helpers_listed: 8, scope: platform, freshness: freshness('partial', ['jobs']) });
    expect(pool.query).toHaveBeenCalledTimes(3);
  });
  test('missing helpers still returns actual trend and breakdown', async () => {
    pool.query.mockResolvedValueOnce(present).mockResolvedValueOnce(empty).mockResolvedValueOnce({rows: weekly}).mockResolvedValueOnce({rows: categories});
    const { body } = await invoke(getSupplyDemand);
    expect(body).toEqual({ weekly, categories, helpers_available: 0, helpers_listed: 0, scope: platform, freshness: freshness('partial', ['helper_profiles']) });
    expect(pool.query).toHaveBeenCalledTimes(4);
  });
  test.each(['weekly','categories'])('failed %s query keeps other actual values and names jobs once', async mode => {
    pool.query.mockResolvedValueOnce(present).mockResolvedValueOnce(present);
    if (mode === 'weekly') pool.query.mockRejectedValueOnce(new Error('weekly failed')).mockResolvedValueOnce({ rows: categories });
    else pool.query.mockResolvedValueOnce({ rows: weekly }).mockRejectedValueOnce(new Error('categories failed'));
    pool.query.mockResolvedValueOnce(available);
    const { body } = await invoke(getSupplyDemand);
    expect(body).toEqual({ weekly: mode === 'weekly' ? [] : weekly, categories: mode === 'categories' ? [] : categories, helpers_available: 3, helpers_listed: 8, scope: platform, freshness: freshness('partial', ['jobs']) });
  });
  test('both jobs queries and helper query fail, deduplicated taxonomy', async () => {
    pool.query.mockResolvedValueOnce(present).mockResolvedValueOnce(present).mockRejectedValueOnce(new Error('weekly failed')).mockRejectedValueOnce(new Error('categories failed')).mockRejectedValueOnce(new Error('helpers failed'));
    const { body } = await invoke(getSupplyDemand);
    expect(body).toEqual({ weekly: [], categories: [], helpers_available: 0, helpers_listed: 0, scope: platform, freshness: freshness('partial', ['jobs','helper_profiles']) });
    expect(pool.query).toHaveBeenCalledTimes(5);
  });
});
