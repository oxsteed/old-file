'use strict';

const policy = require('../services/paymentRailPolicy');
const stripeRail = require('../services/paymentRails/stripeRail');
const rails = require('../services/paymentRails');

const FLAG_NAMES = ['FEATURE_RAIL_STRIPE_INTL', 'FEATURE_PLATFORM_HOLD', 'FEATURE_COUNTRY_FEES', 'FEATURE_PAYMENT_RAILS'];
let saved;
beforeEach(() => {
  saved = Object.fromEntries(FLAG_NAMES.map(key => [key, process.env[key]]));
  FLAG_NAMES.forEach(key => { process.env[key] = 'false'; });
  policy.clearPolicyCache();
});
afterEach(() => {
  for (const key of FLAG_NAMES) {
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  }
  policy.clearPolicyCache();
});

const nativeJob = { id: 'synthetic', currency_code: 'HTG', settlement_currency: 'HTG',
  location_country_code: 'HT', job_value_cents: 100000, job_value: '1000.00' };
const usdJob = { ...nativeJob, currency_code: 'USD', settlement_currency: 'USD',
  location_country_code: 'US', job_value_cents: 10000, job_value: '100.00' };

test('legacy plan cannot nominally reinterpret HTG, JPY or three-decimal job amount as USD', async () => {
  for (const currency of ['HTG', 'JPY', 'KWD']) {
    const db = { query: jest.fn() };
    await expect(stripeRail.planIntent(db, { job: { ...nativeJob, currency_code: currency, settlement_currency: currency },
      amountMinor: 100000 })).rejects.toMatchObject({ code: 'international_not_enabled' });
    expect(db.query).not.toHaveBeenCalled();
  }
});

test('country-fee or platform-hold flags do not independently enable native Stripe currency', async () => {
  process.env.FEATURE_COUNTRY_FEES = 'true';
  process.env.FEATURE_PLATFORM_HOLD = 'true';
  const db = { query: jest.fn() };
  await expect(stripeRail.planIntent(db, { job: nativeJob, amountMinor: 100000 })).rejects.toMatchObject({ code: 'international_not_enabled' });
  expect(db.query).not.toHaveBeenCalled();
});

test('old USD rows with no explicit currency/minor amount still use exact original USD decimal', async () => {
  const db = { query: jest.fn() };
  const legacy = { job_value: '100.25' };
  expect(stripeRail.jobCardFacts(legacy)).toEqual({ currency: 'USD', amountMinor: 10025, country: 'US' });
  await expect(stripeRail.planIntent(db, { job: legacy, amountMinor: 10025 })).resolves.toMatchObject({
    currency: 'USD', amountMinor: 10025, model: 'direct',
    paymentMethodTypes: ['card'], feeCountry: null,
  });
  await expect(stripeRail.planIntent(db, { job: usdJob, amountMinor: 10000 })).resolves.toMatchObject({
    currency: 'USD', amountMinor: 10000, fees: { platform_fee_minor: 710 },
  });
  expect(db.query).not.toHaveBeenCalled();
});

test.each([
  { currency_code: 'HTG', settlement_currency: 'USD' },
  { currency_code: 'USD', settlement_currency: 'XXX' },
  { currency_code: ' ', settlement_currency: null },
])('declared conflicting/malformed currency must not fall back: %p', async currency => {
  process.env.FEATURE_RAIL_STRIPE_INTL = 'true';
  const db = { query: jest.fn() };
  await expect(stripeRail.planIntent(db, { job: { ...nativeJob, ...currency }, amountMinor: 100000 })).rejects.toMatchObject({ code: 'payment_currency_mismatch' });
  expect(db.query).not.toHaveBeenCalled();
});

test('native jobs require exact persisted integer minor amount, never decimal fallback', async () => {
  process.env.FEATURE_RAIL_STRIPE_INTL = 'true';
  const db = { query: jest.fn() };
  for (const amount of [null, '100.5', '1e5', '', -1, Infinity, '9007199254740992']) {
    await expect(stripeRail.planIntent(db, { job: { ...nativeJob, job_value_cents: amount }, amountMinor: 100000 })).rejects.toMatchObject({ code: 'payment_amount_unavailable' });
  }
  expect(db.query).not.toHaveBeenCalled();
});

test('supplied amount cannot differ from agreed job amount', async () => {
  const db = { query: jest.fn() };
  await expect(stripeRail.planIntent(db, { job: usdJob, amountMinor: 9999 })).rejects.toMatchObject({ code: 'payment_intent_mismatch' });
  expect(db.query).not.toHaveBeenCalled();
});

test('synthetically enabled native card rail keeps exact amount/currency and country policy fee', async () => {
  process.env.FEATURE_RAIL_STRIPE_INTL = 'true';
  process.env.FEATURE_PAYMENT_RAILS = 'true';
  process.env.FEATURE_COUNTRY_FEES = 'true';
  const row = { country_code: 'HT', default_currency: 'HTG', enabled: true, tax_review_cleared: true,
    stripe_rail_enabled: true, stripe_connect_supported: true, platform_fee_bps: 900, platform_fee_min_minor: 500,
    credit_fee_discount_bps: 100 };
  const db = { query: jest.fn(async () => ({ rows: [row] })) };
  const plan = await stripeRail.planIntent(db, { job: nativeJob, helper: { country: 'HT' }, amountMinor: 100000 });
  expect(plan).toMatchObject({ model: 'destination', currency: 'HTG', amountMinor: 100000,
    feeCountry: 'HT', fees: { platform_fee_minor: 9000, application_fee_minor: 9000 } });
});

test('legacy option and acceptance both refuse native card before any tender query', async () => {
  const db = { query: jest.fn() };
  const options = await policy.railOptions(db, { job: nativeJob, amountMinor: 100000 });
  expect(options).toMatchObject({ settlement_currency: 'HTG', rails: [
    expect.objectContaining({ rail: 'stripe', available: false, reason: 'international_not_enabled' }),
    expect.objectContaining({ rail: 'offline', available: true }),
  ] });
  await expect(rails.applyAcceptance(db, { job: nativeJob, bid: { amount_cents: 100000, currency_code: 'HTG', helper_id: 'synthetic-helper' },
    customerId: 'synthetic-customer', paymentMethod: 'oxsteed' })).rejects.toMatchObject({ code: 'international_not_enabled' });
  expect(db.query).not.toHaveBeenCalled();
});
