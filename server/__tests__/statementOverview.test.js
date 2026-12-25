'use strict';

jest.mock('../db', () => ({ query: jest.fn() }));

const db = require('../db');
const { getCustomerSpendingSummary } = require('../services/customerSpendingSummaryService');

function rows(value) { return { rows: value }; }

describe('customer spending monthly overview', () => {
  beforeEach(() => db.query.mockReset());

  test('keeps currencies separate and applies refunds in their arrival month', async () => {
    db.query
      .mockResolvedValueOnce(rows([{ currency_code: 'USD', gross_cents: '2500', refunds_cents: '700', transaction_count: 2 }]))
      .mockResolvedValueOnce(rows([{ currency_code: 'EUR', gross_cents: '1200', refunds_cents: '200', transaction_count: 1 }]))
      .mockResolvedValueOnce(rows([]))
      .mockResolvedValueOnce(rows([]))
      .mockResolvedValueOnce(rows([]))
      .mockResolvedValueOnce(rows([]));

    const result = await getCustomerSpendingSummary('customer-1', { period: '2026-08' });
    expect(result.period).toBe('2026-08');
    expect(result.currencies).toEqual(expect.arrayContaining([
      expect.objectContaining({ currency: 'USD', grossCents: 2500, refundsCents: 700, netCents: 1800 }),
      expect.objectContaining({ currency: 'EUR', grossCents: 1200, refundsCents: 200, netCents: 1000 }),
    ]));
    expect(db.query.mock.calls[0][1]).toEqual(['customer-1', '2026-08-01T00:00:00.000Z', '2026-09-01T00:00:00.000Z']);
    expect(db.query.mock.calls[3][0]).toMatch(/created_at >= \$2::timestamptz/);
  });

  test('rejects an invalid period before querying financial tables', async () => {
    await expect(getCustomerSpendingSummary('customer-1', { period: '2026-13' }))
      .rejects.toMatchObject({ code: 'statement_invalid_period', status: 400 });
    expect(db.query).not.toHaveBeenCalled();
  });
});
