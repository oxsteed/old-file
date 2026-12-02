'use strict';

const { queuePayoutRelease } = require('../services/lender/payoutService');

jest.mock('../db', () => ({
  query: jest.fn(),
  connect: jest.fn(),
}));

jest.mock('../utils/transaction', () => ({
  withTransaction: async (_pool, fn) => fn({ query: require('../db').query }),
}));

describe('lender principal payout queue guard', () => {
  test('rejects principal rows before queue insert', async () => {
    const db = require('../db');
    db.query.mockImplementation(async (sql) => {
      if (sql.includes('FROM lender_scheduled_payouts sp')) {
        return {
          rows: [{
            id: 'p1',
            kind: 'principal',
            status: 'scheduled',
            commitment_id: 'c1',
            commitment_status: 'active',
            lender_user_id: 'u1',
            amount_cents: 5000,
          }],
        };
      }
      return { rows: [] };
    });
    await expect(queuePayoutRelease({ scheduledPayoutId: 'p1', requesterId: 'admin' }))
      .rejects.toMatchObject({ code: 'lender_principal_via_withdrawal' });
  });
});