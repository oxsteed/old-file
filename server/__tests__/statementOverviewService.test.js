'use strict';

jest.mock('../services/statementCenterService', () => ({ getStatementCenter: jest.fn() }));
jest.mock('../services/customerSpendingSummaryService', () => ({
  getCustomerSpendingSummary: jest.fn(async () => ({ period: '2026-08', currencies: [] })),
  periodBounds: jest.requireActual('../services/customerSpendingSummaryService').periodBounds,
}));

const { getStatementCenter } = require('../services/statementCenterService');
const { getMonthlyOverview, ownerKey } = require('../services/statementOverviewService');

describe('monthly overview readiness', () => {
  beforeEach(() => getStatementCenter.mockReset());

  test('requires every expected scope before the PDF is ready', async () => {
    getStatementCenter.mockResolvedValue({ products: {
      oxsteedCredit: { scopes: [{ scopeKey: 'ox', currency: 'USD', firstPeriod: '2026-01', months: [{ period: '2026-08', figures: { closing: 100 } }] }] },
      restaurantCredit: { scopes: [{ scopeKey: 'rest', currency: 'EUR', firstPeriod: '2026-01', months: [] }] },
    } });
    const pending = await getMonthlyOverview('customer-1', { period: '2026-08', owner: 'personal' });
    expect(pending.expectedCount).toBe(2);
    expect(pending.readyCount).toBe(1);
    expect(pending.pdfReady).toBe(false);
  });

  test('validates personal and business owner keys', () => {
    expect(ownerKey('personal')).toBe('personal');
    expect(ownerKey('business:42')).toBe('business:42');
    expect(() => ownerKey('work:business:42')).toThrow();
  });
});
