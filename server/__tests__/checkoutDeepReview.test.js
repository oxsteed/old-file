'use strict';

require('./setup');

const { calculateCheckoutTax } = require('../services/taxService');
const { calculateCheckoutShipping } = require('../services/shippingService');
const { parseFulfillment } = require('../services/checkoutFulfillment');
const tender = require('../services/marketplaceCreditTender');

describe('D-3169 checkout tax/shipping fail closed', () => {
  test('known US state prices tax; unknown state/country refuses', () => {
    expect(calculateCheckoutTax(10000, { country: 'US', state: 'OH' })).toBe(575);
    expect(calculateCheckoutTax(10000, { country: 'US', state: 'OR' })).toBe(0);
    expect(() => calculateCheckoutTax(10000, { country: 'US', state: 'XX' }))
      .toThrow(expect.objectContaining({ code: 'checkout_tax_unavailable' }));
    // Haiti with no proven domestic seller is an estimate only;
    // the collectible-only wrapper refuses it (batch A).
    expect(() => calculateCheckoutTax(10000, { country: 'HT', state: '' }))
      .toThrow(expect.objectContaining({ code: 'checkout_tax_estimate_only' }));
    expect(calculateCheckoutTax(10000, {
      country: 'HT', sellerCountry: 'HT', sellerTcaRegistered: true,
    })).toBe(1000);
    expect(() => calculateCheckoutTax(10000, {}))
      .toThrow(expect.objectContaining({ code: 'checkout_tax_unavailable' }));
  });

  test('shipping prices US only', () => {
    expect(calculateCheckoutShipping({ country: 'US', state: 'OH' }, 1)).toBe(500);
    expect(() => calculateCheckoutShipping({ country: 'HT' }, 1))
      .toThrow(expect.objectContaining({ code: 'checkout_shipping_unavailable' }));
  });
});

describe('checkout fulfillment validation', () => {
  const base = {
    fulfillmentMethod: 'shipping',
    shippingAddress: {
      street: '1 Main St', unit: 'Apt 4', city: 'Springfield',
      state: 'oh', zip: '45501-1234', country: 'us',
    },
  };
  test('unit retained, state/country normalized', () => {
    const parsed = parseFulfillment(base);
    expect(parsed.error).toBeUndefined();
    expect(parsed.shippingAddress.unit).toBe('Apt 4');
    expect(parsed.shippingAddress.state).toBe('OH');
    expect(parsed.shippingAddress.country).toBe('US');
  });
  test('non-US shipping, bad ZIP, bad state refuse', () => {
    expect(parseFulfillment({
      ...base, shippingAddress: { ...base.shippingAddress, country: 'HT' },
    }).error).toBeTruthy();
    expect(parseFulfillment({
      ...base, shippingAddress: { ...base.shippingAddress, zip: '4550' },
    }).error).toBeTruthy();
    expect(parseFulfillment({
      ...base, shippingAddress: { ...base.shippingAddress, state: 'Ohio' },
    }).error).toBeTruthy();
  });
  test('past pickup window refuses', () => {
    const parsed = parseFulfillment({
      fulfillmentMethod: 'pickup',
      pickupWindowStart: new Date(Date.now() - 7200e3).toISOString(),
      pickupWindowEnd: new Date(Date.now() - 3600e3).toISOString(),
    });
    expect(parsed.error.pickupWindow).toMatch(/future/);
  });
});

describe('D-3167/D-3168 credit tender lifecycle (fake client)', () => {
  function fakeClient({ hold = null, purchase = null, restored = 0 } = {}) {
    const calls = [];
    return {
      calls,
      query: jest.fn(async (sql, params) => {
        calls.push({ sql: String(sql), params });
        if (/oxsteed_credit_holds/.test(sql) && /reference_type/.test(sql)) {
          return { rows: hold ? [hold] : [] };
        }
        if (/transaction_type = 'purchase'/.test(sql)) {
          return { rows: purchase ? [purchase] : [] };
        }
        if (/transaction_type = 'refund'/.test(sql) && /SUM/.test(sql)) {
          return { rows: [{ restored }] };
        }
        return { rows: [], rowCount: 0 };
      }),
    };
  }

  test('capture with neither hold nor purchase fails closed', async () => {
    const client = fakeClient();
    await expect(tender.captureCreditTenderInTransaction(client, {
      orderId: 1, amountMinor: 500,
    })).rejects.toMatchObject({ code: 'credit_tender_unverifiable' });
  });

  test('capture replays legacy debit purchase', async () => {
    const client = fakeClient({ purchase: { id: 9, amount_cents: 500 } });
    await expect(tender.captureCreditTenderInTransaction(client, {
      orderId: 1, amountMinor: 500,
    })).resolves.toMatchObject({ replayed: true, purchaseId: 9 });
  });

  test('partial restore before capture refuses; nothing held restores null', async () => {
    const held = fakeClient({ hold: { id: 3, status: 'active', amount_cents: 500 } });
    await expect(tender.restoreCreditTenderInTransaction(held, {
      orderId: 1, creditPaidMinor: 500, targetMinor: 250,
    })).rejects.toMatchObject({ code: 'credit_hold_not_captured' });

    const empty = fakeClient();
    await expect(tender.restoreCreditTenderInTransaction(empty, {
      orderId: 1, creditPaidMinor: 500,
    })).resolves.toBeNull();
  });

  test('cumulative restore at already-restored target is a no-op replay', async () => {
    const client = fakeClient({
      purchase: { id: 9, amount_cents: 500 }, restored: 250,
    });
    await expect(tender.restoreCreditTenderInTransaction(client, {
      orderId: 1, creditPaidMinor: 500, targetMinor: 250,
    })).resolves.toMatchObject({ replayed: true, restoredMinor: 250 });
  });

  test('released hold restore replays', async () => {
    const client = fakeClient({ hold: { id: 3, status: 'released', amount_cents: 500 } });
    await expect(tender.restoreCreditTenderInTransaction(client, {
      orderId: 1, creditPaidMinor: 500,
    })).resolves.toMatchObject({ replayed: true, holdId: 3 });
  });
});
