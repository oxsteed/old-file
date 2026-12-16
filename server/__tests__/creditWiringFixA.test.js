'use strict';
// PR1042 slice A regressions (HIGH2/HIGH7 pure math): reserved
// food-order metadata stripping and external-charge gross refund
// conversion. DB-backed HIGH1/HIGH5/HIGH8 coverage lives in
// creditCashbackStations.db.test.js and foodRetailCashback.db.test.js.
const {
  stripReservedFoodOrderMetadata, RESERVED_FOOD_ORDER_METADATA_KEYS,
} = require('../services/foodOrderRefundCounter');
const { grossRefundedFromCharge } = require('../services/foodCashbackService');

describe('reserved food order metadata (HIGH2)', () => {
  test('client-forged counters and top-up stamps are stripped', () => {
    const cleaned = stripReservedFoodOrderMetadata({
      refunded_cents: 11000,
      admin_refunded_cents: 11000,
      bonusTopupTransferId: 'tr_forged',
      bonusTopupReversedMinor: 500,
      bonusTopupReversalTargetMinor: 500,
      platformFee: { cents: 9999 },
      trackingToken: 'forged',
      stripeCheckout: { connectedAccountId: 'acct_forged' },
      cancelledTenderReconciledCents: 11000,
      externalDisputeIds: ['dp_forged'],
      kitchenNotes: 'no onions',
      allergenExclusions: ['peanuts'],
    });
    expect(cleaned).toEqual({
      kitchenNotes: 'no onions',
      allergenExclusions: ['peanuts'],
    });
  });

  test('every reserved key is removed and non-objects become empty', () => {
    const forged = Object.fromEntries(
      RESERVED_FOOD_ORDER_METADATA_KEYS.map((k) => [k, 'x']));
    expect(stripReservedFoodOrderMetadata(forged)).toEqual({});
    expect(stripReservedFoodOrderMetadata(null)).toEqual({});
    expect(stripReservedFoodOrderMetadata('nope')).toEqual({});
    expect(stripReservedFoodOrderMetadata([1, 2])).toEqual({});
  });
});

describe('external charge gross refund conversion', () => {
  test('cash-remainder charge fraction maps to gross total', () => {
    // Total 11000, bonus tender 1000, charge 10000, half refunded.
    expect(grossRefundedFromCharge({
      totalCents: 11000, chargeAmountMinor: 10000, amountRefundedMinor: 5000,
    })).toBe(5500);
    expect(grossRefundedFromCharge({
      totalCents: 11000, chargeAmountMinor: 10000, amountRefundedMinor: 10000,
    })).toBe(11000);
    expect(grossRefundedFromCharge({
      totalCents: 11000, chargeAmountMinor: 11000, amountRefundedMinor: 0,
    })).toBe(0);
    expect(grossRefundedFromCharge({
      totalCents: 0, chargeAmountMinor: 10000, amountRefundedMinor: 5000,
    })).toBe(0);
  });
});
