'use strict';

jest.mock('../services/notificationService', () => ({ sendNotification: jest.fn().mockResolvedValue({ success: true }) }));

const notificationService = require('../services/notificationService');
const { notifyRestaurantOwner, EVENTS } = require('../services/restaurantCreditOwnerNotices');
const { tNotif } = require('../utils/i18n');

describe('R-6: restaurant owner Credit notices', () => {
  beforeEach(() => jest.clearAllMocks());

  test('every event has localized copy in the five shipped locales', () => {
    const types = {
      credit_approved: 'restaurant_credit_approved', credit_suspended: 'restaurant_credit_suspended',
      credit_revoked: 'restaurant_credit_revoked', funding_verified: 'restaurant_credit_funding_verified',
      funding_rejected: 'restaurant_credit_funding_rejected', topup_credited: 'restaurant_credit_topup_credited',
    };
    expect(EVENTS.sort()).toEqual(Object.keys(types).sort());
    for (const type of Object.values(types)) {
      const english = tNotif(type, 'en');
      expect(english.title).toBeTruthy();
      for (const lang of ['es', 'fr', 'ht', 'ar']) {
        const copy = tNotif(type, lang);
        expect(copy.title).toBeTruthy();
        expect(copy.body).toBeTruthy();
        expect(copy.title).not.toBe(english.title);
      }
    }
  });

  test('sends one idempotent notice to the restaurant owner', async () => {
    const db = { query: jest.fn().mockResolvedValue({ rows: [{ id: 3, owner_user_id: 'owner-1', business_owner_id: 'biz-owner' }] }) };
    const result = await notifyRestaurantOwner({ restaurantId: 3, event: 'funding_verified', referenceId: 'submission-9', db });
    expect(result).toEqual({ sent: true });
    expect(notificationService.sendNotification).toHaveBeenCalledWith(expect.objectContaining({
      userId: 'owner-1',
      type: 'restaurant_credit_funding_verified',
      idempotencyKey: 'restaurant-credit-funding_verified:3:submission-9',
      action_url: '/restaurant-credit',
    }));
  });

  test('a failing notification never throws into the money decision', async () => {
    notificationService.sendNotification.mockRejectedValueOnce(new Error('smtp down'));
    const db = { query: jest.fn().mockResolvedValue({ rows: [{ id: 3, owner_user_id: 'owner-1' }] }) };
    await expect(notifyRestaurantOwner({ restaurantId: 3, event: 'credit_revoked', db })).resolves.toEqual({ sent: false, reason: 'error' });
  });

  test('unknown events and ownerless restaurants send nothing', async () => {
    const db = { query: jest.fn().mockResolvedValue({ rows: [{ id: 3, owner_user_id: null, business_owner_id: null }] }) };
    expect(await notifyRestaurantOwner({ restaurantId: 3, event: 'nope', db })).toMatchObject({ sent: false });
    expect(await notifyRestaurantOwner({ restaurantId: 3, event: 'credit_approved', db })).toMatchObject({ sent: false, reason: 'no_owner' });
    expect(notificationService.sendNotification).not.toHaveBeenCalled();
  });
});
