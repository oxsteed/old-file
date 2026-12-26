'use strict';

const { mockQuery, resetMocks } = require('./setup');
const { listReceipts } = require('../controllers/receiptsController');

beforeEach(() => resetMocks());

function mockRes() {
  const res = {};
  res.status = jest.fn(() => res);
  res.json = jest.fn(() => res);
  return res;
}

test('paid rental archive projects booking currency exactly, including legacy null', async () => {
  const rows = [
    { id: 1, currency: 'JPY', total_price: '1200.00' },
    { id: 2, currency: 'KWD', total_price: '9.25' },
    { id: 3, currency: 'USD', total_price: '0.00' },
    { id: 4, currency: null, total_price: '25.00' },
  ].map(row => ({ ...row, tool_name: 'Tool', status: 'payment_confirmed', payment_confirmed_at: '2026-01-02T00:00:00Z' }));
  mockQuery.mockResolvedValueOnce({ rows });
  const res = mockRes();
  await listReceipts({ user: { id: 'customer-1' }, query: { kind: 'tool_rental', year: '2026' } }, res);
  expect(mockQuery).toHaveBeenCalledTimes(1);
  const [sql, params] = mockQuery.mock.calls[0];
  expect(sql).toMatch(/SELECT b\.id, b\.total_price, b\.currency,/);
  expect(sql).toMatch(/WHERE b\.customer_id = \$1\s+AND b\.status = ANY\(\$2::text\[\]\)/);
  expect(params).toEqual(['customer-1', ['payment_confirmed', 'returned', 'completed'], '2026-01-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z']);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
    total: 4,
    data: rows.map(row => expect.objectContaining({ bookingId: String(row.id), currency: row.currency, amount: Number(row.total_price), status: row.status })),
  }));
});
test('another customer receives an empty archive without a foreign-currency amount', async () => {
  mockQuery.mockResolvedValueOnce({ rows: [] });
  const res = mockRes();
  await listReceipts({ user: { id: 'other-customer' }, query: { kind: 'tool_rental' } }, res);
  expect(mockQuery.mock.calls[0][1][0]).toBe('other-customer');
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ total: 0, data: [] }));
});
