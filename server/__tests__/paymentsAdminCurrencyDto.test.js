'use strict';

const { mockQuery, resetMocks } = require('./setup');
const ctrl = require('../controllers/paymentsAdminController');
const mockRes = () => {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
};

beforeEach(resetMocks);

test('admin payment list returns exact stored currency including legacy null, without changing money, dates or page scope', async () => {
  const rows = [
    { id: 1, amount: '1200.00', platform_fee: '30.00', helper_payout: '1170.00', currency: 'jpy', status: 'captured' },
    { id: 2, amount: '9.12', platform_fee: '1.00', helper_payout: '8.12', currency: 'KWD', status: 'captured' },
    { id: 3, amount: '7.00', platform_fee: '0.00', helper_payout: '7.00', currency: null, status: 'captured' },
  ];
  mockQuery.mockResolvedValueOnce({ rows }).mockResolvedValueOnce({ rows: [{ count: '53' }] });
  const res = mockRes();
  await ctrl.listPayments({ query: { page: '2', limit: '25', status: 'captured', date_from: '2026-12-01', date_to: '2026-12-25' } }, res);
  expect(res.json).toHaveBeenCalledWith({ payments: rows, total: 53, page: 2, limit: 25, pages: 3 });
  expect(mockQuery).toHaveBeenCalledTimes(2);
  const [[listSql, listParams], [countSql, countParams]] = mockQuery.mock.calls;
  expect(listSql).toMatch(/SELECT p\.id, p\.amount, p\.platform_fee, p\.helper_payout, p\.status, p\.currency,/);
  expect(listSql).toMatch(/JOIN users payer ON p\.payer_id = payer\.id\s+JOIN users payee ON p\.payee_id = payee\.id/);
  const filter = /WHERE p\.status = \$1 AND p\.created_at >= \$2 AND p\.created_at < \(\$3::date \+ interval '1 day'\)/;
  expect(listSql).toMatch(filter);
  expect(countSql).toMatch(filter);
  expect(listSql).toMatch(/ORDER BY p\.created_at DESC\s+LIMIT \$4 OFFSET \$5/);
  expect(listParams).toEqual(['captured', '2026-12-01', '2026-12-25', 25, 25]);
  expect(countParams).toEqual(listParams.slice(0, 3));
});
