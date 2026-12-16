'use strict';
// Bonus tender pure math (slice D, D-2232..D-2235).
const {
  computeBonusTender, parseBonusRequest,
  cashPortionOfGrossRefund, bonusPortionOfGrossRefund,
} = require('../services/bonusTenderService');

describe('computeBonusTender caps', () => {
  test('default applies the maximum up to balance and total', () => {
    expect(computeBonusTender({ spendableMinor: 500, totalMinor: 10000 })).toBe(500);
    expect(computeBonusTender({ spendableMinor: 20000, totalMinor: 10000 })).toBe(10000);
  });
  test('opt-out applies nothing', () => {
    expect(computeBonusTender({ spendableMinor: 500, totalMinor: 10000, useBonus: false })).toBe(0);
  });
  test('requested amount is capped, never honoured above balance or total', () => {
    expect(computeBonusTender({ spendableMinor: 500, totalMinor: 10000, requestedMinor: 300 })).toBe(300);
    expect(computeBonusTender({ spendableMinor: 500, totalMinor: 10000, requestedMinor: 99999 })).toBe(500);
    expect(computeBonusTender({ spendableMinor: 50000, totalMinor: 10000, requestedMinor: 99999 })).toBe(10000);
  });
  test('min charge keeps a real charge alive on Stripe rails', () => {
    expect(computeBonusTender({ spendableMinor: 50000, totalMinor: 10000, minChargeMinor: 50 })).toBe(9950);
    expect(computeBonusTender({ spendableMinor: 50000, totalMinor: 40, minChargeMinor: 50 })).toBe(0);
  });
  test('zero balance or zero total applies nothing', () => {
    expect(computeBonusTender({ spendableMinor: 0, totalMinor: 10000 })).toBe(0);
    expect(computeBonusTender({ spendableMinor: 500, totalMinor: 0 })).toBe(0);
  });
});

describe('parseBonusRequest', () => {
  test('defaults on; only explicit false opts out', () => {
    expect(parseBonusRequest({})).toEqual({ useBonus: true, requestedMinor: null });
    expect(parseBonusRequest({ useBonus: false }).useBonus).toBe(false);
    expect(parseBonusRequest({ use_bonus: 'false' }).useBonus).toBe(false);
    expect(parseBonusRequest({ bonusAmountMinor: 250 }).requestedMinor).toBe(250);
  });
  test('malformed amount fails closed', () => {
    expect(() => parseBonusRequest({ bonusAmountMinor: -5 })).toThrow();
    expect(() => parseBonusRequest({ bonusAmountMinor: 1.5 })).toThrow();
    expect(() => parseBonusRequest({ bonusAmountMinor: 'x' })).toThrow();
  });
});

describe('gross refund cash portion', () => {
  test('full refund moves exactly the cash total', () => {
    expect(cashPortionOfGrossRefund({
      totalMinor: 11000, bonusMinor: 4000, refundGrossMinor: 11000,
    })).toBe(7000);
    expect(bonusPortionOfGrossRefund({
      totalMinor: 11000, bonusMinor: 4000, refundGrossMinor: 11000,
    })).toBe(4000);
  });
  test('partial then full is cumulative-exact', () => {
    const first = cashPortionOfGrossRefund({
      totalMinor: 10000, bonusMinor: 3333, refundGrossMinor: 5000,
    });
    const second = cashPortionOfGrossRefund({
      totalMinor: 10000, bonusMinor: 3333,
      alreadyRefundedGrossMinor: 5000, refundGrossMinor: 5000,
    });
    expect(first + second).toBe(6667);
  });
  test('bonus-only order refunds zero cash', () => {
    expect(cashPortionOfGrossRefund({
      totalMinor: 5000, bonusMinor: 5000, refundGrossMinor: 5000,
    })).toBe(0);
  });
  test('no bonus refunds the whole gross amount', () => {
    expect(cashPortionOfGrossRefund({
      totalMinor: 5000, bonusMinor: 0, refundGrossMinor: 2000,
    })).toBe(2000);
  });
});
