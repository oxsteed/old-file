'use strict';
// Food + retail cashback pure earn-input math (slice C, D-2227..D-2229).
const { foodEarnInputs, canonicalMode } = require('../services/foodCashbackService');
const { retailEarnInputs } = require('../services/retailCashbackService');

const foodOrder = (over = {}) => ({
  currency_code: 'USD', subtotal_cents: 10000, discount_cents: 1000,
  total_cents: 11000, platform_fee_cents: 0, bonus_paid_minor: null,
  payment_status: 'paid',
  metadata: { restaurantPaymentMode: 'card', paymentMode: 'card' },
  ...over,
});

describe('food earn inputs', () => {
  test('base is subtotal minus discount minus bonus tender; tax/tip/fees excluded', () => {
    const inputs = foodEarnInputs({ order: foodOrder({ bonus_paid_minor: 500 }) });
    expect(inputs.eligibleBaseMinor).toBe(8500);
    expect(inputs.commissionMinor).toBe(0);
    expect(inputs.platformZeroReason).toBe('no_platform_commission');
    expect(inputs.zeroReason).toBeNull();
  });

  test('persisted card application fee is the commission; legacy NULL is unknown zero', () => {
    const charged = foodEarnInputs({ order: foodOrder({ platform_fee_cents: 1500 }) });
    expect(charged.commissionMinor).toBe(1500);
    expect(charged.platformZeroReason).toBeNull();
    const legacy = foodEarnInputs({ order: foodOrder({ platform_fee_cents: null }) });
    expect(legacy.commissionMinor).toBe(0);
    expect(legacy.platformFeeKnown).toBe(false);
    expect(legacy.platformZeroReason).toBe('no_platform_commission');
  });

  test('cash modes and comped orders earn zero with honest reasons', () => {
    expect(foodEarnInputs({
      order: foodOrder({ metadata: { paymentMode: 'pay_at_counter' } }),
    }).zeroReason).toBe('cash_paid');
    expect(foodEarnInputs({
      order: foodOrder({ metadata: { restaurantPaymentMode: 'direct_payment' } }),
    }).zeroReason).toBe('cash_paid');
    expect(foodEarnInputs({
      order: foodOrder({ payment_status: 'comped' }),
    }).zeroReason).toBe('comped');
  });

  test('POS cash share leaves the base; fully cash-paid is a cash order', () => {
    const partial = foodEarnInputs({ order: foodOrder(), cashPaidCents: 5500 });
    // Half the total paid cash removes half the 9000 base.
    expect(partial.eligibleBaseMinor).toBe(4500);
    expect(partial.zeroReason).toBeNull();
    const full = foodEarnInputs({ order: foodOrder(), cashPaidCents: 11000 });
    expect(full.zeroReason).toBe('cash_paid');
  });

  test('legacy mode aliases canonicalize', () => {
    expect(canonicalMode({ metadata: { paymentMode: 'wallet_credit' } })).toBe('restaurant_credit');
    expect(canonicalMode({ metadata: { paymentMode: 'pay_at_counter' } })).toBe('pay_at_restaurant');
    expect(canonicalMode({ metadata: {} })).toBeNull();
  });
});

describe('retail earn inputs', () => {
  const retailOrder = (over = {}) => ({
    currency_code: 'USD', subtotal_cents: 10000, discount_cents: 1000,
    total_cents: 11000, platform_fee_cents: 0, bonus_paid_minor: 500,
    ...over,
  });

  test('base excludes discount, bonus tender, tax and shipping; zero fee is honest', () => {
    const inputs = retailEarnInputs({
      order: retailOrder(), transaction: { currency: 'usd' }, sellerBusinessIds: [7, 7],
    });
    expect(inputs.eligibleBaseMinor).toBe(8500);
    expect(inputs.commissionMinor).toBe(0);
    expect(inputs.platformZeroReason).toBe('no_platform_commission');
    expect(inputs.singleSellerBusinessId).toBe(7);
  });

  test('multi-seller and external lines get no merchant boost business', () => {
    expect(retailEarnInputs({
      order: retailOrder(), transaction: null, sellerBusinessIds: [7, 8],
    }).singleSellerBusinessId).toBeNull();
    expect(retailEarnInputs({
      order: retailOrder(), transaction: null, sellerBusinessIds: [7, null],
    }).singleSellerBusinessId).toBeNull();
    expect(retailEarnInputs({
      order: retailOrder(), transaction: null, sellerBusinessIds: [],
    }).singleSellerBusinessId).toBeNull();
  });

  test('currency falls back to the transaction currency actually charged', () => {
    const inputs = retailEarnInputs({
      order: retailOrder({ currency_code: null }),
      transaction: { currency: 'eur' }, sellerBusinessIds: [7],
    });
    expect(inputs.currencyCode).toBe('EUR');
  });
});
