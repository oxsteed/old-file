'use strict';
const registry = require('../pricing/pricingRegistry');
const service = require('../pricing/pricingService');
const rail = require('../services/paymentRailPolicy');

const previous = process.env.FEATURE_COUNTRY_FEES;
afterEach(() => {
  if (previous === undefined) delete process.env.FEATURE_COUNTRY_FEES;
  else process.env.FEATURE_COUNTRY_FEES = previous;
  rail.clearPolicyCache();
});
const policy = { country_code: 'HT', default_currency: 'HTG', platform_fee_bps: 900, credit_fee_discount_bps: 100, platform_fee_min_minor: '500' };
const db = (row, fails = false) => ({ query: jest.fn(async (sql) => {
  if (sql.includes('pricing_rules')) return { rows: [] };
  if (sql.includes('payment_country_policies')) {
    if (fails) throw new Error('policy unavailable');
    return { rows: row ? [row] : [] };
  }
  throw new Error('Unexpected query');
}) });
test('safe large integer fee, cap and cashback are exact; unsafe customer total is rejected', () => {
  const amountMinor = 9007199254740964;
  const q = registry.quote({ channel: 'job', amountMinor });
  expect(q.feeMinor).toBe(639511147086608);
  expect(q.cashbackMinor).toBe(Number(BigInt(q.feeMinor) / 3n));
  expect(q.sellerReceivesMinor + q.feeMinor).toBe(amountMinor);
  expect(() => registry.quote({ channel: 'delivery', amountMinor })).toThrow(/amount/i);
});
test.each([null, true, false, '', [], {}, '1e3', '1.5'])('reject malformed amount %p without coercion', amountMinor => {
  expect(() => registry.quote({ channel: 'job', amountMinor })).toThrow(/amountMinor/);
});
test('integer string remains supported, zero cap and actual bound currency preserved', () => {
  const base = registry.SEED_RULES.find(r => r.channel === 'job');
  const rules = [{ ...base, country: 'HT', currency: 'HTG', minMinorUsd: 20, maxMinorUsd: 500, maxRateBps: 0 }];
  expect(registry.quote({ channel: 'job', amountMinor: '500', currency: 'HTG', country: 'HT', rules })).toMatchObject({
    feeMinor: 0, maxRateBps: 0, capRateBps: 0, minimumFeeMinor: 20, minimumFeeCurrency: 'HTG', maximumFeeMinor: 500, maximumFeeCurrency: 'HTG'
  });
  expect(registry.publicRegistry(rules).rules[0].maxRateBps).toBe(0);
  expect(registry.quote({ channel: 'job', amountMinor: 100, currency: 'HTG' })).toMatchObject({minimumFeeMinor: null, minimumFeeCurrency: null});
});
test('country-policy estimate agrees with actual rail, including non-default denomination and credit', async () => {
  process.env.FEATURE_COUNTRY_FEES = 'true';
  for (const currency of ['USD', 'HTG', 'JPY']) {
    for (const [paymentMethod, paymentRail] of [['card', 'stripe'], ['oxsteed_credit', 'credit']]) {
      for (const amountMinor of [100, 10000]) {
        const q = await service.quoteWithDb(db(policy), {channel: 'job', amountMinor, currency, country: 'HT', paymentMethod});
        const charged = rail.computeFees({amountMinor, currency, policy, rail: paymentRail});
        expect(q.feeMinor).toBe(charged.platform_fee_minor);
        expect(q.rateBps).toBe(charged.fee_bps);
        expect(q.minimumFeeMinor).toBe(currency === 'HTG' ? 500 : null);
        expect(q.minimumFeeCurrency).toBe(currency === 'HTG' ? 'HTG' : null);
        expect(q.capRateBps).toBeNull();
      }
    }
  }
});
test('country policy read failure cannot silently publish global fee; absent policy retains registry', async () => {
  process.env.FEATURE_COUNTRY_FEES = 'true';
  const input = {channel: 'job', amountMinor: 10000, currency: 'HTG', country: 'HT'};
  await expect(service.quoteWithDb(db(null, true), input)).rejects.toMatchObject({code: 'pricing_registry_unavailable'});
  await expect(service.quoteWithDb(db(null), input)).resolves.toMatchObject({feeMinor: 710});
});
test('approved zero rate ceiling is preserved when drafting the existing station band', async () => {
  const connection = { release: jest.fn(), query: jest.fn(async (sql, args) => {
    if (sql.includes('clock_timestamp() AS now')) return { rows: [{now: new Date()}] };
    if (sql.includes('MAX(version)')) return { rows: [{v: 2}] };
    if (sql.includes('INSERT INTO pricing_rules')) {
      expect(args[6]).toBe(0);
      return { rows: [{id: 'synthetic-rule', channel: 'station_cashout', max_rate_bps: args[6]}] };
    }
    return { rows: [] };
  }) };
  const database = {...db(null), connect: async () => connection};
  await expect(service.createDraft(database, {channel: 'station_cashout', changes: {maxRateBps: 0}, createdBy: 'synthetic-admin'})).resolves.toMatchObject({maxRateBps: 0});
});
test('country flag off preserves registry and unrecognized country is never relabeled as US policy', async () => {
  const input = {channel: 'job', amountMinor: 10000, currency: 'USD', country: 'HT'};
  process.env.FEATURE_COUNTRY_FEES = 'false';
  const database = db(policy);
  await expect(service.quoteWithDb(database,input)).resolves.toMatchObject({feeMinor:710});
  expect(database.query).toHaveBeenCalledTimes(1);
  process.env.FEATURE_COUNTRY_FEES = 'true';
  await expect(service.quoteWithDb(database,{...input,country:'ZZ'})).resolves.toMatchObject({feeMinor:710});
  expect(database.query).toHaveBeenCalledTimes(2);
  await expect(service.quoteWithDb(database,{...input,country:'USA'})).rejects.toMatchObject({code:'pricing_unknown_country'});
});
