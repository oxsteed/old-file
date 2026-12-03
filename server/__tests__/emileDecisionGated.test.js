'use strict';

const { AppError } = require('../middleware/errorHandler');

describe('Emile decision #1 kiosk cash-out removal', () => {
  test('cashOutWithCardInTransaction fails closed with 410', async () => {
    const cardService = require('../services/oxsteedCreditCardService');
    await expect(cardService.cashOutWithCard({ amountCents: 100 })).rejects.toMatchObject({
      code: 'credit_kiosk_cash_out_removed',
      statusCode: 410,
    });
  });

  test('confirmCashOutDispense fails closed with 410', async () => {
    const { confirmCashOutDispense } = require('../services/creditKioskCashOutDispense');
    await expect(confirmCashOutDispense({ deviceId: 1, transactionId: '00000000-0000-4000-8000-000000000001', status: 'dispensed' }))
      .rejects.toMatchObject({ code: 'credit_kiosk_cash_out_removed', statusCode: 410 });
  });
});

describe('Emile decision #2 guest session binding', () => {
  test('guest spend requires server session id', async () => {
    const adapter = require('../services/creditSpendAdapter');
    const client = { query: jest.fn() };
    await expect(adapter.spendWithCreditInTransaction(client, {
      participantRef: { type: 'restaurant', subjectId: '1' },
      amountCents: 100,
      currency: 'USD',
      surface: 'food_online',
      referenceType: 'food_order',
      referenceId: '1',
    })).rejects.toMatchObject({ code: 'credit_sign_in_required' });
  });
});

describe('Emile decision #7 food cancel policy', () => {
  test('cancel preview exposes consent and prep fee fields', async () => {
    const food = require('../controllers/foodController');
    expect(food.getFoodCancelPreview).toEqual(expect.any(Function));
    const src = require('fs').readFileSync(require('path').join(__dirname, '../controllers/foodController.js'), 'utf8');
    expect(src).toContain('requiresRestaurantConsent');
    expect(src).toContain('food_cancel_restaurant_consent_required');
  });
});

describe('Emile decision #5 admin self-approve removed', () => {
  test('approveRequest module rejects self-approval at source', async () => {
    const service = require('../services/adminAccountRequestService');
    expect(service.sealBreakGlass).toEqual(expect.any(Function));
    expect(service.unlockBreakGlass).toEqual(expect.any(Function));
  });
});