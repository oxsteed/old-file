'use strict';

const { mockQuery, resetMocks } = require('./setup');
jest.mock('../services/consultantSessionPayoutService', () => ({
  getSettlementTotals: jest.fn().mockResolvedValue({ settled_count: 1, pending_count: 2, currency: 'USD' }),
}));
const { getSettlementTotals } = require('../services/consultantSessionPayoutService');
const { getConsultantRevenue } = require('../controllers/consultingAnalyticsController');

const payment = (currency, overrides = {}) => ({
  currency, completed_payments: 0, pending_payments: 0, refunded_payments: 0,
  total_revenue_cents: '0', pending_revenue_cents: '0', refunded_revenue_cents: '0', ...overrides,
});
const month = (buckets, sessionsCount = 2) => ({
  month: '2026-11-01', service_tier: 'initial', sessions_count: sessionsCount, by_currency: buckets,
});
const bucket = (currency, gross, completed = 1) => ({ currency, gross_cents: gross, completed_payments: completed });
const response = () => ({ status: jest.fn().mockReturnThis(), json: jest.fn() });
async function request(currencyRows, monthlyRows = []) {
  mockQuery.mockImplementation(async (sql, args) => {
    expect(args).toEqual(['fixture-consultant']);
    const statement = String(sql);
    if (statement.includes('WITH scoped_payments AS')) return { rows: currencyRows };
    if (statement.includes('WITH completed_sessions AS')) return { rows: monthlyRows };
    if (statement.includes('GROUP BY cs.service_tier')) return { rows: [{ service_tier: 'initial', count: '2' }] };
    throw new Error('Unexpected SQL');
  });
  const res = response();
  await getConsultantRevenue({ params: { consultantId: 'fixture-consultant' } }, res);
  expect(res.status).not.toHaveBeenCalled();
  expect(res.json).toHaveBeenCalledTimes(1);
  return res.json.mock.calls[0][0];
}
beforeEach(() => { resetMocks(); jest.clearAllMocks(); });

test('different denominations across completed, pending and refunded payments never share an aggregate amount', async () => {
  const body = await request([
    payment('JPY', { completed_payments: 2, total_revenue_cents: '1234' }),
    payment('KWD', { pending_payments: 1, pending_revenue_cents: '1005' }),
    payment('USD', { refunded_payments: 1, refunded_revenue_cents: '101' }),
  ], [month([bucket('JPY', '1234', 2)], 1)]);
  expect(body.currency).toBeNull();
  expect(body.currencies).toEqual(['JPY', 'KWD', 'USD']);
  expect(body.totals).toEqual({
    completed_payments: 2, pending_payments: 1, refunded_payments: 1,
    total_revenue_cents: null, pending_revenue_cents: null, refunded_revenue_cents: null,
  });
  expect(body.by_currency).toEqual([
    { currency: 'JPY', completed_payments: 2, pending_payments: 0, refunded_payments: 0, total_revenue_cents: 1234, pending_revenue_cents: 0, refunded_revenue_cents: 0 },
    { currency: 'KWD', completed_payments: 0, pending_payments: 1, refunded_payments: 0, total_revenue_cents: 0, pending_revenue_cents: 1005, refunded_revenue_cents: 0 },
    { currency: 'USD', completed_payments: 0, pending_payments: 0, refunded_payments: 1, total_revenue_cents: 0, pending_revenue_cents: 0, refunded_revenue_cents: 101 },
  ]);
  expect(body.monthly_revenue).toEqual([{ month: '2026-11-01', service_tier: 'initial', sessions_count: 1, currency: 'JPY', gross_cents: 1234, unknown_currency_payments: 0 }]);
  expect(getSettlementTotals).toHaveBeenCalledWith({ consultantId: 'fixture-consultant' });
  expect(body.settlement).toEqual({ settled_count: 1, pending_count: 2, currency: 'USD' });
});

test('one known currency preserves safe legacy numbers, exact oversized integer strings and real zero', async () => {
  const body = await request([payment('USD', { completed_payments: 3, total_revenue_cents: '9007199254740993', pending_payments: 1, pending_revenue_cents: '0' })],
    [month([bucket('USD', '9007199254740993', 3)], 2)]);
  expect(body.currency).toBe('USD');
  expect(body.totals).toEqual({ completed_payments: 3, pending_payments: 1, refunded_payments: 0, total_revenue_cents: '9007199254740993', pending_revenue_cents: 0, refunded_revenue_cents: 0 });
  expect(body.monthly_revenue[0]).toMatchObject({ sessions_count: 2, currency: 'USD', gross_cents: '9007199254740993' });
  expect(body.monthly_revenue_by_currency[0]).toMatchObject({ completed_payments: 3, currency: 'USD', gross_cents: '9007199254740993' });
});

test('unattributed stored currencies contribute counts only and suppress the legacy aggregate', async () => {
  const body = await request([
    payment('USD', { completed_payments: 1, total_revenue_cents: '500' }),
    payment(null, { completed_payments: 1, pending_payments: 2, refunded_payments: 3, total_revenue_cents: null, pending_revenue_cents: null, refunded_revenue_cents: null }),
  ], [month([bucket('USD', '500'), bucket(null, null, 1)], 2)]);
  expect(body.currency).toBeNull();
  expect(body.currencies).toEqual(['USD']);
  expect(body.totals).toMatchObject({ completed_payments: 2, pending_payments: 2, refunded_payments: 3, total_revenue_cents: null, pending_revenue_cents: null, refunded_revenue_cents: null });
  expect(body.unknown_currency_counts).toEqual({ completed_payments: 1, pending_payments: 2, refunded_payments: 3 });
  expect(body.by_currency).toHaveLength(1);
  expect(body.monthly_revenue[0]).toMatchObject({ sessions_count: 2, gross_cents: null, currency: null, unknown_currency_payments: 1 });
  expect(body.monthly_revenue_by_currency).toHaveLength(1);
});

test('empty or mixed monthly denomination has no fabricated gross scalar and does not duplicate sessions', async () => {
  const body = await request([], [month([], 3), { ...month([bucket('EUR', '0', 1), bucket('USD', '1000', 2)], 2), month: '2026-10-01' }]);
  expect(body.currency).toBeNull();
  expect(body.currencies).toEqual([]);
  expect(body.totals).toEqual({ completed_payments: 0, pending_payments: 0, refunded_payments: 0, total_revenue_cents: null, pending_revenue_cents: null, refunded_revenue_cents: null });
  expect(body.monthly_revenue.map(r => [r.sessions_count, r.gross_cents, r.currency])).toEqual([[3, null, null], [2, null, null]]);
  expect(body.monthly_revenue_by_currency.map(r => [r.currency, r.gross_cents, r.completed_payments])).toEqual([['EUR', 0, 1], ['USD', 1000, 2]]);
});

test('consultant ID is bound in both queries; monthly count is independent of the payment join', async () => {
  await request([], []);
  const monthlySql = String(mockQuery.mock.calls.find(([sql]) => String(sql).includes('WITH completed_sessions AS'))[0]);
  const totalsSql = String(mockQuery.mock.calls.find(([sql]) => String(sql).includes('WITH scoped_payments AS'))[0]);
  expect(monthlySql).toMatch(/month_counts AS \([\s\S]*?COUNT\(\*\)::int AS sessions_count[\s\S]*?FROM completed_sessions/);
  expect(monthlySql).toContain("WHERE cp.status = 'completed'");
  expect(monthlySql).toContain("UPPER(BTRIM(cp.currency)) ~ '^[A-Z]{3}$'");
  expect(totalsSql).toContain("cp.status IN ('completed', 'pending', 'processing', 'refunded')");
  expect(totalsSql).toContain('GROUP BY currency');
  expect(totalsSql).toContain('SUM(amount_cents::numeric)');
});
