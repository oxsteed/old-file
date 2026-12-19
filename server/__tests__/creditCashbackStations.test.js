'use strict';
// Credit cashback + Stations pure money math (spec 2026-12-15).
const { computeBonus, eligibleBase, allocateSpend, tierFor, journalKey } = require('../services/creditCashbackService');
const { wholesalePrice, cashOutCash, hashPin, verifyPinHash, convertMinor, amlCapsMinor } = require('../services/creditStationsService');

describe('cashback rate cap', () => {
  test('full 5% when commission is 15% or more', () => {
    // base 100.00, commission 15.00 -> min(5.00, 4.9995 floor) = 499
    expect(computeBonus({ eligibleBaseMinor: 10000, commissionMinor: 1500 }).bonusMinor).toBe(499);
    expect(computeBonus({ eligibleBaseMinor: 10000, commissionMinor: 2000 }).bonusMinor).toBe(500);
  });
  test('thin commission scales rate down, never above one third', () => {
    const r = computeBonus({ eligibleBaseMinor: 10000, commissionMinor: 600 });
    expect(r.bonusMinor).toBe(199);
    expect(r.cappedByCommission).toBe(true);
    expect(r.bonusMinor * 3).toBeLessThanOrEqual(600);
  });
  test('JPY zero-decimal minor units floor correctly', () => {
    expect(computeBonus({ eligibleBaseMinor: 1000, commissionMinor: 200 }).bonusMinor).toBe(50);
    expect(computeBonus({ eligibleBaseMinor: 19, commissionMinor: 100 }).bonusMinor).toBe(0);
  });
  test('KWD three-decimal minor units floor correctly', () => {
    expect(computeBonus({ eligibleBaseMinor: 10000, commissionMinor: 3000 }).bonusMinor).toBe(500);
    expect(computeBonus({ eligibleBaseMinor: 199, commissionMinor: 10000 }).bonusMinor).toBe(9);
  });
  test('zero base or commission earns zero', () => {
    expect(computeBonus({ eligibleBaseMinor: 0, commissionMinor: 1000 }).bonusMinor).toBe(0);
    expect(computeBonus({ eligibleBaseMinor: 10000, commissionMinor: 0 }).bonusMinor).toBe(0);
  });
});

describe('eligible base and spend order', () => {
  test('tax, tip, third-party fee, bonus-paid and cash-paid never earn', () => {
    expect(eligibleBase({ totalMinor: 12000, taxMinor: 800, tipMinor: 1500, thirdPartyFeeMinor: 300, bonusPaidMinor: 1000, cashPaidMinor: 0 })).toBe(8400);
    expect(eligibleBase({ totalMinor: 1000, cashPaidMinor: 1000 })).toBe(0);
  });
  test('bonus spends first, then cashable', () => {
    expect(allocateSpend({ amountMinor: 1000, bonusBalanceMinor: 300 })).toEqual({ bonusMinor: 300, cashableMinor: 700 });
    expect(allocateSpend({ amountMinor: 1000, bonusBalanceMinor: 5000 })).toEqual({ bonusMinor: 1000, cashableMinor: 0 });
  });
  test('loyalty tiers by trailing spend', () => {
    expect(tierFor(0).name).toBe('base');
    expect(tierFor(60000).name).toBe('mid');
    expect(tierFor(999999).name).toBe('top');
  });
});

describe('station pricing', () => {
  test('wholesale 97 for 100, Haiti launch 96 for 100', () => {
    expect(wholesalePrice({ amountMinor: 10000, discountBps: 300 })).toBe(9700);
    expect(wholesalePrice({ amountMinor: 10000, discountBps: 400 })).toBe(9600);
  });
  test('cash-out spread inside 1% band, outside refused', () => {
    expect(cashOutCash({ amountMinor: 10000, spreadBps: 100 })).toBe(9900);
    expect(cashOutCash({ amountMinor: 10000, spreadBps: 0 })).toBe(10000);
    expect(() => cashOutCash({ amountMinor: 10000, spreadBps: 101 })).toThrow();
  });
  test('PIN hash verifies and rejects wrong PIN', () => {
    const h = hashPin('1234');
    expect(verifyPinHash(h, '1234')).toBe(true);
    expect(verifyPinHash(h, '9999')).toBe(false);
    // Salted scrypt format proves the PIN is not stored in plaintext.
    // (A substring check is flaky: random hex can contain '1234' by chance.)
    expect(h).toMatch(/^scrypt:[0-9a-f]{32}:[0-9a-f]{128}$/);
  });
});

describe('bonus notification copy and amounts', () => {
  const { formatBonusAmount } = require('../services/creditBonusNotifications');
  const { tNotif } = require('../utils/i18n');
  test('amount formatting is exponent-correct per currency', () => {
    expect(formatBonusAmount(500, 'USD', 'en')).toContain('5.00');
    expect(formatBonusAmount(500, 'JPY', 'en')).toContain('500');
    expect(formatBonusAmount(500, 'JPY', 'en')).not.toContain('.00');
    expect(formatBonusAmount(123456, 'KWD', 'en')).toContain('123.456');
  });
  test('bonus templates exist in all five locales with no em dashes', () => {
    for (const key of ['credit_bonus_earned', 'credit_bonus_vested', 'credit_bonus_expiring', 'credit_bonus_clawed']) {
      for (const lang of ['en', 'es', 'fr', 'ht', 'ar']) {
        const t = tNotif(key, lang, { amount: '5.00', days: 7 });
        expect(t.title).toBeTruthy();
        expect(t.body).toBeTruthy();
        expect(t.body).not.toContain('{amount}');
        expect(`${t.title} ${t.body}`).not.toContain('—');
      }
    }
  });
});


describe('station FX conversion (slice E)', () => {
  test('exponent-correct across 0dp and 3dp currencies', () => {
    // 1000 JPY (0dp) at 0.87 HTG/JPY = 870.00 HTG = 87000 minor.
    expect(convertMinor(1000, 'JPY', 'HTG', 870000)).toBe(87000);
    // 1000 KWD fils (3dp) = 1 KWD at 3.25 USD = 325 cents.
    expect(convertMinor(1000, 'KWD', 'USD', 3250000)).toBe(325);
    // $100.00 at 130 HTG/USD = 13,000.00 HTG.
    expect(convertMinor(10000, 'USD', 'HTG', 130000000)).toBe(1300000);
  });
  test('quotes floor, cap conversions ceil', () => {
    // $0.01 at 150 JPY/USD = 1.5 JPY.
    expect(convertMinor(1, 'USD', 'JPY', 150000000)).toBe(1);
    expect(convertMinor(1, 'USD', 'JPY', 150000000, { ceil: true })).toBe(2);
  });
});

describe('journal idempotency keys (HIGH9)', () => {
  test('short keys pass through unchanged for replay compatibility', () => {
    expect(journalKey('station-wholesale:abc')).toBe('station-wholesale:abc');
    expect(journalKey('x'.repeat(160))).toBe('x'.repeat(160));
  });
  test('long keys sharing a 160-char prefix hash to distinct journal keys', () => {
    const shared = `station-wholesale:${'k'.repeat(150)}`;
    const a = journalKey(`${shared}-alpha`);
    const b = journalKey(`${shared}-beta`);
    expect(a).not.toBe(b);
    expect(a.length).toBeLessThanOrEqual(160);
    expect(b.length).toBeLessThanOrEqual(160);
    // Deterministic: the same full key always replays itself.
    expect(journalKey(`${shared}-alpha`)).toBe(a);
  });
});

describe('crafted hashed journal keys and station AML caps (fix round 2 slice A)', () => {
  const crypto = require('crypto');
  test('short key spelling the hashed form cannot collide with the long key', () => {
    const longKey = `circle-contrib:${'k'.repeat(170)}`;
    const hashed = journalKey(longKey);
    expect(hashed).toMatch(/^circle-contrib:h:[0-9a-f]{64}$/);
    // The crafted short key is exactly that hashed spelling.
    const crafted = `circle-contrib:h:${crypto.createHash('sha256').update(longKey).digest('hex')}`;
    expect(crafted).toBe(hashed);
    expect(journalKey(crafted)).not.toBe(hashed);
    // Deterministic for its own replay, distinct from the long key.
    expect(journalKey(crafted)).toBe(journalKey(crafted));
    expect(journalKey(`h:${'a'.repeat(64)}`)).not.toBe(`h:${'a'.repeat(64)}`);
  });
  test('AML caps are exponent-scaled per currency, map entry wins', () => {
    // Starter scalar 200000 USD-minor: 2,000 major in every exponent.
    expect(amlCapsMinor({}, { tier: 'starter', currencyCode: 'USD' }).stationCap).toBe(200000);
    expect(amlCapsMinor({}, { tier: 'starter', currencyCode: 'JPY' }).stationCap).toBe(2000);
    expect(amlCapsMinor({}, { tier: 'starter', currencyCode: 'KWD' }).stationCap).toBe(2000000);
    expect(amlCapsMinor({}, { tier: 'starter', currencyCode: 'HTG' }).stationCap).toBe(200000);
    expect(amlCapsMinor({}, { tier: 'starter', currencyCode: 'JPY', pinWeb: true }).customerCap).toBe(500);
    const cfg = { station_tier_daily_caps_by_currency_minor: { starter: { JPY: 5000 } },
      station_customer_daily_caps_minor: { JPY: 7000 } };
    expect(amlCapsMinor(cfg, { tier: 'starter', currencyCode: 'JPY' }))
      .toEqual({ stationCap: 5000, customerCap: 7000 });
  });
});
