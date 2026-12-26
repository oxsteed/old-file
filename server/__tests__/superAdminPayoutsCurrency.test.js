'use strict';

// 2026-11-02 admin-ops audit item 16: super-admin Payouts stats must be
// grouped per currency, and rows must carry their currency. Summing cents
// from different currencies into one total is a reporting defect.

const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/auditService', () => ({
  logAdminAction: jest.fn().mockResolvedValue(undefined),
  logUserAction: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../services/paymentRefundService', () => ({
  processPaymentRefund: jest.fn(),
}));
jest.mock('../services/stepupChallengeService', () => ({
  issueStepupChallenge: jest.fn(),
  verifyStepupChallenge: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../utils/schemaProbe', () => ({
  tableExists: jest.fn().mockResolvedValue(true),
  columnExists: jest.fn().mockResolvedValue(true),
  probeSchema: jest.fn().mockResolvedValue({}),
  userIdEq: jest.fn(),
  ACTIVE_JOB_STATUS_SQL_IN: '',
}));

const ctrl = require('../controllers/superAdminController');

const mockRes = () => {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
};

beforeEach(() => {
  resetMocks();
});

describe('getPayouts per-currency stats', () => {
  test('returns one stats group per currency and currency on rows', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 'p1', currency: 'usd', helper_payout: 100 }] })
      .mockResolvedValueOnce({ rows: [
        { currency: 'EUR', pending: 10, processing: 0, completed: 20, failed: 0, totalPaid: 20 },
        { currency: 'USD', pending: 5, processing: 0, completed: 30, failed: 0, totalPaid: 30 },
      ] })
      .mockResolvedValueOnce({ rows: [{ total: 1 }] });
    const res = mockRes();
    await ctrl.getPayouts({ query: {} }, res);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      stats: [
        { currency: 'EUR', pending: 10, processing: 0, completed: 20, failed: 0, totalPaid: 20 },
        { currency: 'USD', pending: 5, processing: 0, completed: 30, failed: 0, totalPaid: 30 },
      ],
    }));
    const payload = res.json.mock.calls[0][0];
    expect(Array.isArray(payload.stats)).toBe(true);
    expect(payload.stats.some((g) => g.currency === 'EUR' && g.totalPaid === 20)).toBe(true);
    expect(payload.stats.some((g) => g.currency === 'USD' && g.totalPaid === 30)).toBe(true);
    // No single mixed total: the two currencies are never added together.
    expect(payload.stats).not.toEqual(expect.objectContaining({ totalPaid: 50 }));
  });

  test('row query selects currency and stats query groups by currency', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ total: 0 }] });
    const res = mockRes();
    await ctrl.getPayouts({ query: {} }, res);
    const listSql = mockQuery.mock.calls[0][0];
    expect(listSql).toMatch(/p\.currency/);
    const statsSql = mockQuery.mock.calls[1][0];
    expect(statsSql).toMatch(/GROUP BY/);
    expect(statsSql).toMatch(/UPPER\(COALESCE\(currency/);
    expect(statsSql).not.toMatch(/'refunded'/);
    expect(statsSql).not.toMatch(/'disputed'/);
  });
});

describe('getPayouts additive stored row fields', () => {
  const rows = [
    { id: 'p1', amount: '1200.00', helper_payout: '1000.00', platform_fee: '200.00', currency: 'jpy', status: 'captured', payment_hold_status: 'released' },
    { id: 'p2', amount: '9.12', helper_payout: '8.00', platform_fee: '1.12', currency: 'KWD', status: 'captured', payment_hold_status: 'held' },
    { id: 'p3', amount: '5.00', helper_payout: '4.00', platform_fee: '1.00', currency: null, status: 'captured', payment_hold_status: null },
  ];
  test('preserves independent charge, hold state, actual amounts and null currency for scoped processing rows', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ total: 53 }] });
    const res = mockRes();
    await ctrl.getPayouts({ query: { status: 'processing', payee_id: 'payee-1', page: '2', limit: '25' } }, res);
    expect(res.json).toHaveBeenCalledWith({ payouts: rows, stats: [], total: 53, page: 2, limit: 25 });
    const [[listSql, listParams], [statsSql], [countSql, countParams]] = mockQuery.mock.calls;
    expect(listSql).toMatch(/SELECT p\.id, p\.amount, p\.platform_fee, p\.helper_payout, p\.status,\s+p\.currency, p\.payment_hold_status,/);
    expect(listSql).toMatch(/WHERE p\.helper_payout > 0 AND \(p\.status = 'captured'\) AND p\.payee_id = \$3/);
    expect(listSql).toMatch(/ORDER BY p\.created_at DESC, p\.id DESC\s+LIMIT \$1 OFFSET \$2/);
    expect(countSql).toMatch(/WHERE p\.helper_payout > 0 AND \(p\.status = 'captured'\) AND p\.payee_id = \$1/);
    expect(listParams).toEqual([25, 25, 'payee-1']);
    expect(countParams).toEqual(['payee-1']);
    expect(statsSql).toMatch(/GROUP BY UPPER\(COALESCE\(currency, 'USD'\)\)/);
  });
  test('completed tab still requires the actual released hold status rather than charge status', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [rows[0]] }).mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [{ total: 1 }] });
    const res = mockRes();
    await ctrl.getPayouts({ query: { status: 'completed' } }, res);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ payouts: [rows[0]] }));
    expect(mockQuery.mock.calls[0][0]).toMatch(/WHERE p\.helper_payout > 0 AND \(p\.payment_hold_status = 'released'\)/);
    expect(mockQuery.mock.calls[2][0]).toMatch(/WHERE p\.helper_payout > 0 AND \(p\.payment_hold_status = 'released'\)/);
  });
});
