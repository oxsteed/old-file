'use strict';
// Fix12 slice D: pin the REAL shipped caps/defaults, not loose
// approximations. The seeded AML cap (500000) silently caps the
// station/master tier caps (2000000/10000000); nothing asserted that
// before. Seed values are parsed out of the migrations themselves so
// a seed edit breaks this suite, and the parsed seed object is then
// fed through the live cap functions.
const fs = require('fs');
const path = require('path');
const { DEFAULTS, tierFor } = require('../services/creditCashbackService');
const {
  amlCapsMinor, amlCheck, provisionalMonthlyUsedHtg, volumeBonusCapMinor,
  wholesalePrice, cashOutCash, TIER_DAILY_CAP,
} = require('../services/creditStationsService');

// Parse ('key', '<json>'::jsonb) seed rows from a migration file.
function seededConfig(file) {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'migrations', file), 'utf8');
  const cfg = {};
  const re = /\('([a-z0-9_]+)',\s*'([^']*)'::jsonb\)/g;
  let m;
  while ((m = re.exec(sql)) !== null) cfg[m[1]] = JSON.parse(m[2]);
  return cfg;
}
const SEEDED = {
  ...seededConfig('20261215230000_credit_cashback_stations.sql'),
  ...seededConfig('20261216020000_credit_cashback_stations_fix_round.sql'),
};

describe('config DEFAULTS are pinned to the shipped values', () => {
  test('headline, commission cap, payout boost, uncapped caps, vest, expiry', () => {
    expect(DEFAULTS.enabled).toBe(true);
    expect(DEFAULTS.headline_rate_bps).toBe(500);
    expect(DEFAULTS.commission_cap_fraction_bps).toBe(3333);
    expect(DEFAULTS.payout_boost_bps).toBe(200);
    // Null means uncapped for these two; a numeric default here would
    // silently start refusing payouts/bonus.
    expect(DEFAULTS.velocity_daily_cap_minor).toBeNull();
    expect(DEFAULTS.payout_boost_monthly_cap_minor).toBeNull();
    expect(DEFAULTS.velocity_daily_caps_minor).toBeNull();
    expect(DEFAULTS.payout_boost_monthly_caps_minor).toBeNull();
    expect(DEFAULTS.vest_delay_days_jobs).toBe(3);
    expect(DEFAULTS.vest_delay_days_food).toBe(1);
    expect(DEFAULTS.vest_delay_days_retail).toBe(14);
    expect(DEFAULTS.expiry_months).toBe(12);
    expect(DEFAULTS.expiry_warning_days).toEqual([60, 30, 7]);
    expect(DEFAULTS.verticals).toEqual({ jobs: true, food: true, retail: true, other: true });
    expect(DEFAULTS.loyalty_tiers).toEqual([
      { name: 'base', min_trailing_minor: 0, headline_bps: 500 },
      { name: 'mid', min_trailing_minor: 50000, headline_bps: 600 },
      { name: 'top', min_trailing_minor: 200000, headline_bps: 750 },
    ]);
  });
});

describe('migration seed values are pinned', () => {
  test('cashback + station seeds from 20261215230000 / 20261216020000', () => {
    expect(SEEDED.enabled).toBe(true);
    expect(SEEDED.headline_rate_bps).toBe(500);
    expect(SEEDED.commission_cap_fraction_bps).toBe(3333);
    expect(SEEDED.payout_boost_bps).toBe(200);
    expect(SEEDED.payout_boost_monthly_cap_minor).toBeNull();
    expect(SEEDED.velocity_daily_cap_minor).toBeNull();
    expect(SEEDED.expiry_months).toBe(12);
    expect(SEEDED.station_wholesale_discount_bps).toBe(300);
    expect(SEEDED.station_haiti_launch_discount_bps).toBe(400);
    expect(SEEDED.station_cashout_max_spread_bps).toBe(100);
    expect(SEEDED.station_pin_web_daily_cap_minor).toBe(50000);
    expect(SEEDED.station_provisional_monthly_cap_htg_minor).toBe(1500000);
    expect(SEEDED.station_provisional_caps_minor).toEqual({ HTG: 1500000 });
    expect(SEEDED.station_aml_daily_cap_minor).toBe(500000);
    expect(SEEDED.station_customer_daily_cap_minor).toBe(200000);
    expect(SEEDED.station_tier_daily_caps_minor).toEqual({
      starter: 200000, station: 2000000, master: 10000000,
    });
    expect(SEEDED.loyalty_tiers).toEqual(DEFAULTS.loyalty_tiers);
  });
});

describe('seeded AML cap effectively caps station and master tiers', () => {
  test('tier caps alone are 200000 / 2000000 / 10000000', () => {
    expect(TIER_DAILY_CAP).toEqual({ starter: 200000, station: 2000000, master: 10000000 });
    // No AML cap in config: the tier cap is the station cap.
    expect(amlCapsMinor({}, { tier: 'station', currencyCode: 'USD' }).stationCap).toBe(2000000);
    expect(amlCapsMinor({}, { tier: 'master', currencyCode: 'USD' }).stationCap).toBe(10000000);
  });
  test('with the seeded 500000 AML cap, station and master both cap at 500000', () => {
    const cfg = { station_aml_daily_cap_minor: 500000 };
    expect(amlCapsMinor(cfg, { tier: 'station', currencyCode: 'USD' }).stationCap).toBe(500000);
    expect(amlCapsMinor(cfg, { tier: 'master', currencyCode: 'USD' }).stationCap).toBe(500000);
    // Starter tier cap (200000) sits below the AML cap and still wins.
    expect(amlCapsMinor(cfg, { tier: 'starter', currencyCode: 'USD' }).stationCap).toBe(200000);
    // Same through the actual parsed seed object.
    expect(amlCapsMinor(SEEDED, { tier: 'station', currencyCode: 'USD' }).stationCap).toBe(500000);
    expect(amlCapsMinor(SEEDED, { tier: 'master', currencyCode: 'USD' }).stationCap).toBe(500000);
    expect(amlCapsMinor(SEEDED, { tier: 'starter', currencyCode: 'USD' }).stationCap).toBe(200000);
  });
  test('seeded AML cap is exponent-scaled: 5000 JPY, 5000000 KWD fils', () => {
    expect(amlCapsMinor(SEEDED, { tier: 'station', currencyCode: 'JPY' }).stationCap).toBe(5000);
    expect(amlCapsMinor(SEEDED, { tier: 'master', currencyCode: 'KWD' }).stationCap).toBe(5000000);
  });
  test('customer caps: 200000 USD non-PIN-web, 50000 PIN-web', () => {
    expect(amlCapsMinor(SEEDED, { tier: 'station', currencyCode: 'USD' }).customerCap).toBe(200000);
    expect(amlCapsMinor(SEEDED, { tier: 'station', currencyCode: 'USD', pinWeb: true }).customerCap).toBe(50000);
    // Code fallbacks agree with the seeds when config rows are absent.
    expect(amlCapsMinor({}, { tier: 'station', currencyCode: 'USD' }).customerCap).toBe(200000);
    expect(amlCapsMinor({}, { tier: 'station', currencyCode: 'USD', pinWeb: true }).customerCap).toBe(50000);
  });
});

describe('station vs customer daily-limit errors are distinct', () => {
  // Fake client: station-sum query vs customer-sum query.
  function fakeClient({ stationTotal, customerTotal }) {
    return {
      query: async (sql) => ({
        rows: [{ total: sql.includes('customer_user_id=$1') ? customerTotal : stationTotal }],
      }),
    };
  }
  const station = { id: 'station-1', tier: 'station' };
  test('exactly at both caps passes', async () => {
    // Station cap 500000 (seeded AML), customer cap 200000.
    await expect(amlCheck(fakeClient({ stationTotal: 499999, customerTotal: 199999 }),
      { station, customerUserId: 'cust-1', amountMinor: 1, currencyCode: 'USD', cfg: SEEDED }))
      .resolves.toBeUndefined();
  });
  test('one minor over the station cap: station_daily_limit, cap 500000', async () => {
    const err = await amlCheck(fakeClient({ stationTotal: 500000, customerTotal: 0 }),
      { station, customerUserId: 'cust-1', amountMinor: 1, currencyCode: 'USD', cfg: SEEDED })
      .catch((e) => e);
    expect(err.code).toBe('station_daily_limit');
    expect(err.status).toBe(409);
    expect(err.amlFlag.reasonCode).toBe('station_daily_cap');
    expect(err.amlFlag.detail.cap).toBe(500000);
  });
  test('one minor over the customer cap: station_customer_daily_limit, cap 200000', async () => {
    const err = await amlCheck(fakeClient({ stationTotal: 0, customerTotal: 200000 }),
      { station, customerUserId: 'cust-1', amountMinor: 1, currencyCode: 'USD', cfg: SEEDED })
      .catch((e) => e);
    expect(err.code).toBe('station_customer_daily_limit');
    expect(err.status).toBe(409);
    expect(err.amlFlag.reasonCode).toBe('customer_daily_cap');
    expect(err.amlFlag.detail.cap).toBe(200000);
  });
  test('PIN-web customer cap bites at 50000, not 200000', async () => {
    const err = await amlCheck(fakeClient({ stationTotal: 0, customerTotal: 50000 }),
      { station, customerUserId: 'cust-1', amountMinor: 1, currencyCode: 'USD', cfg: SEEDED, pinWeb: true })
      .catch((e) => e);
    expect(err.code).toBe('station_customer_daily_limit');
    expect(err.amlFlag.detail.cap).toBe(50000);
    expect(err.amlFlag.detail.pinWeb).toBe(true);
  });
});

describe('seeded station pricing through the live functions', () => {
  test('wholesale 300 bps = 97 for 100, Haiti launch 400 bps = 96 for 100', () => {
    expect(wholesalePrice({ amountMinor: 10000, discountBps: SEEDED.station_wholesale_discount_bps })).toBe(9700);
    expect(wholesalePrice({ amountMinor: 10000, discountBps: SEEDED.station_haiti_launch_discount_bps })).toBe(9600);
  });
  test('cash-out spread band tops out at the seeded 100 bps', () => {
    const maxSpreadBps = SEEDED.station_cashout_max_spread_bps;
    expect(cashOutCash({ amountMinor: 10000, spreadBps: 100, maxSpreadBps })).toBe(9900);
    expect(() => cashOutCash({ amountMinor: 10000, spreadBps: 101, maxSpreadBps }))
      .toThrow(expect.objectContaining({ code: 'station_spread_out_of_band' }));
  });
});

describe('volume bonus cap: 500 major units, exponent-correct', () => {
  test('default cap is 500 JPY / 50000 USD / 500000 KWD minor', () => {
    expect(volumeBonusCapMinor({}, 'JPY')).toBe(500);
    expect(volumeBonusCapMinor({}, 'USD')).toBe(50000);
    expect(volumeBonusCapMinor({}, 'KWD')).toBe(500000);
    // Explicit null config means the shipped default, never uncapped.
    expect(volumeBonusCapMinor({ station_volume_bonus_monthly_cap_minor: null }, 'JPY')).toBe(500);
    expect(volumeBonusCapMinor({ station_volume_bonus_monthly_cap_minor: null }, 'KWD')).toBe(500000);
  });
  test('explicit config overrides the default, including 0', () => {
    expect(volumeBonusCapMinor({ station_volume_bonus_monthly_cap_minor: 12345 }, 'USD')).toBe(12345);
    expect(volumeBonusCapMinor({ station_volume_bonus_monthly_cap_minor: 0 }, 'USD')).toBe(0);
  });
});

describe('loyalty tier boundaries are exact', () => {
  test('49999 base, 50000 mid, 199999 mid, 200000 top', () => {
    expect(tierFor(0)).toEqual({ name: 'base', min_trailing_minor: 0, headline_bps: 500 });
    expect(tierFor(49999).name).toBe('base');
    expect(tierFor(49999).headline_bps).toBe(500);
    expect(tierFor(50000).name).toBe('mid');
    expect(tierFor(50000).headline_bps).toBe(600);
    expect(tierFor(199999).name).toBe('mid');
    expect(tierFor(200000).name).toBe('top');
    expect(tierFor(200000).headline_bps).toBe(750);
  });
});

describe('provisional HTG ceiling: 1500000 minor (HTG 15,000/month)', () => {
  // The ceiling comparison itself lives inline in confirmSession
  // (usedHtg + amountHtg > capHtg, cap from the seeded config pinned
  // above); the used-amount leg is pinned here at the exact boundary.
  function fakeClient(rows) {
    return { query: async () => ({ rows }) };
  }
  test('used amount is exact at the ceiling boundary', async () => {
    const cap = SEEDED.station_provisional_monthly_cap_htg_minor;
    expect(cap).toBe(1500000);
    await expect(provisionalMonthlyUsedHtg(
      fakeClient([{ currency_code: 'HTG', total: cap - 1 }]), 'cust-1')).resolves.toBe(1499999);
    // One more minor reaches the ceiling exactly; the next exceeds it.
    await expect(provisionalMonthlyUsedHtg(
      fakeClient([{ currency_code: 'HTG', total: cap }]), 'cust-1')).resolves.toBe(1500000);
    await expect(provisionalMonthlyUsedHtg(
      fakeClient([{ currency_code: 'HTG', total: cap + 1 }]), 'cust-1')).resolves.toBe(1500001);
    // Multi-currency HTG rows sum without scale error.
    await expect(provisionalMonthlyUsedHtg(fakeClient([
      { currency_code: 'HTG', total: 1000000 },
      { currency_code: 'HTG', total: 500000 },
    ]), 'cust-1')).resolves.toBe(1500000);
  });
});
