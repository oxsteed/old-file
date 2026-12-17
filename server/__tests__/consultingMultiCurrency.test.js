'use strict';

// D-1450..D-1452 (Emile's calls 2026-12-07): consulting is charged in the
// consultant's home currency when the package has a price in it, with an
// explicit USD fallback otherwise; refunds go back in the payment currency;
// a late payment's missing payout can be backfilled by an admin.

const { mockQuery, resetMocks } = require('./setup');
const stripeMock = require('stripe').__mockInstance;

jest.mock('../services/access/flags', () => ({
  consultantEnforcement: jest.fn().mockReturnValue('off'),
  requestsEnabled: jest.fn().mockReturnValue(true),
}));
jest.mock('../services/externalRefundService', () => ({
  processExternalRefund: jest.fn(),
}));
jest.mock('../services/auditService', () => ({
  logAdminAction: jest.fn().mockResolvedValue(undefined),
}));

const { processExternalRefund } = require('../services/externalRefundService');
const { logAdminAction } = require('../services/auditService');
const currency = require('../services/consultingCurrency');
const paymentCtrl = require('../controllers/consultingPaymentController');
const adminCtrl = require('../controllers/adminConsultingController');
const { backfillSessionPayout } = require('../services/consultantSessionPayoutService');

const OWNER = '11111111-1111-4111-8111-111111111111';
const CONSULTANT = '33333333-3333-4333-8333-333333333333';
const ADMIN = '22222222-2222-4222-8222-222222222222';
const PKG = { id: 2, service_tier: 'foundation', package_name: 'Foundation', base_price: 10000 };

function res() {
  const r = { statusCode: 200 };
  r.status = jest.fn((c) => { r.statusCode = c; return r; });
  r.json = jest.fn((b) => { r.body = b; return r; });
  return r;
}

function route(handlers) {
  mockQuery.mockImplementation(async (sql, params) => {
    const q = String(typeof sql === 'string' ? sql : sql?.text || '');
    for (const [pattern, result] of handlers) {
      if (pattern.test(q)) return typeof result === 'function' ? result(q, params) : result;
    }
    return { rows: [] };
  });
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  stripeMock.paymentIntents.create.mockReset();
});

describe('resolveSessionCharge', () => {
  const run = (homeCountry, priceRow) => {
    route([
      [/FROM consultant_contractor_profiles/, { rows: homeCountry ? [{ home_country: homeCountry }] : [] }],
      [/FROM consulting_package_prices/, { rows: priceRow ? [priceRow] : [] }],
    ]);
    return currency.resolveSessionCharge({ query: mockQuery }, { consultantId: CONSULTANT, pkg: PKG });
  };

  test('no consultant: USD base price, no fallback', async () => {
    const c = await currency.resolveSessionCharge({ query: mockQuery }, { consultantId: null, pkg: PKG });
    expect(c).toEqual({ amountMinor: 10000, currency: 'USD', requestedCurrency: null, fallbackReason: null });
  });
  test('French consultant with a EUR price is charged in EUR', async () => {
    expect(await run('FR', { amount_minor: '9000' })).toEqual({ amountMinor: 9000, currency: 'EUR', requestedCurrency: 'EUR', fallbackReason: null });
  });
  test('Japanese consultant: zero-decimal JPY amount is used as-is', async () => {
    expect(await run('JP', { amount_minor: 15000 })).toMatchObject({ amountMinor: 15000, currency: 'JPY' });
  });
  test('no price in the consultant currency falls back to USD with a reason', async () => {
    expect(await run('FR', null)).toEqual({ amountMinor: 10000, currency: 'USD', requestedCurrency: 'EUR', fallbackReason: 'no_price_in_currency' });
  });
  test('a currency whose Stripe unit differs from ISO (ISK) falls back as unsupported', async () => {
    jest.spyOn(require('../utils/countries'), 'getDefaultCurrency').mockReturnValueOnce('ISK');
    expect(await run('IS', { amount_minor: 1000 })).toMatchObject({ currency: 'USD', requestedCurrency: 'ISK', fallbackReason: 'currency_not_supported' });
  });
  test('a three-decimal price that Stripe cannot take is treated as missing', async () => {
    jest.spyOn(require('../utils/countries'), 'getDefaultCurrency').mockReturnValueOnce('KWD');
    expect(await run('KW', { amount_minor: 12345 })).toMatchObject({ currency: 'USD', fallbackReason: 'no_price_in_currency' });
  });
});

describe('price validation', () => {
  test('chargeAmountError', () => {
    expect(currency.chargeAmountError(12340, 'KWD')).toBeNull();
    expect(currency.chargeAmountError(12345, 'KWD')).toBe('three_decimal_amount_must_end_in_zero');
    expect(currency.chargeAmountError(0, 'EUR')).toBe('invalid_amount');
    expect(currency.chargeAmountError(100, 'UGX')).toBe('currency_not_supported');
  });
  test('parsePriceMap', () => {
    expect(currency.parsePriceMap({ eur: 9000, GBP: null })).toEqual({ entries: [{ currency: 'EUR', amountMinor: 9000 }, { currency: 'GBP', amountMinor: null }] });
    expect(currency.parsePriceMap({ USD: 100 }).error).toMatch(/base_price/);
    expect(currency.parsePriceMap({ EUR: 1.5 }).error).toMatch(/Invalid EUR amount/);
    expect(currency.parsePriceMap([]).error).toBeTruthy();
  });
  test('formatConsultingMoney is precision- and locale-aware', () => {
    expect(currency.formatConsultingMoney(100500, 'JPY', 'en')).toBe('¥100,500');
    expect(currency.formatConsultingMoney(12340, 'KWD', 'en')).toMatch(/12\.340/);
    expect(currency.formatConsultingMoney(9000, 'EUR', 'fr')).toMatch(/^90,00\s€$/);
  });
});

describe('createPaymentIntent in the consultant currency', () => {
  function wire({ homeCountry = 'FR', price = { amount_minor: 9000 } } = {}) {
    route([
      [/FROM consulting_sessions cs/, { rows: [{ id: 1, user_id: OWNER, scheduled_id: 99, assigned_consultant_id: CONSULTANT }] }],
      [/status IN \('pending', 'processing'\)/, (q) => (/INSERT INTO consulting_payments/.test(q)
        ? { rows: [{ id: 55, session_scheduled_id: 99, currency: 'X' }] }
        : { rows: [] })],
      [/FROM consulting_packages/, { rows: [PKG] }],
      [/FROM consultant_contractor_profiles/, { rows: [{ home_country: homeCountry }] }],
      [/FROM consulting_package_prices/, { rows: price ? [price] : [] }],
    ]);
  }
  const call = async () => {
    const r = res();
    await paymentCtrl.createPaymentIntent({ user: { id: OWNER, role: 'customer' }, body: { sessionId: 1, packageId: 2 } }, r);
    return r;
  };

  test('charges EUR at the package EUR price and records EUR', async () => {
    wire();
    stripeMock.paymentIntents.create.mockResolvedValueOnce({ id: 'pi_1', client_secret: 'sec' });
    const r = await call();
    expect(r.statusCode).toBe(200);
    const [params, opts] = stripeMock.paymentIntents.create.mock.calls[0];
    expect(params).toMatchObject({ amount: 9000, currency: 'eur' });
    expect(opts.idempotencyKey).toBe('consulting:99:2:EUR');
    const insert = mockQuery.mock.calls.find(([q]) => /INSERT INTO consulting_payments/.test(q));
    expect(insert[1]).toEqual([99, 9000, 'foundation', 'pi_1', 'EUR', null]);
    expect(r.body.charge).toEqual({ amount_minor: 9000, currency: 'EUR', requested_currency: 'EUR', fallback_reason: null });
  });

  test('no EUR price: USD with the reason returned and stored; USD key unchanged', async () => {
    wire({ price: null });
    stripeMock.paymentIntents.create.mockResolvedValueOnce({ id: 'pi_1', client_secret: 'sec' });
    const r = await call();
    expect(stripeMock.paymentIntents.create.mock.calls[0][0]).toMatchObject({ amount: 10000, currency: 'usd' });
    expect(stripeMock.paymentIntents.create.mock.calls[0][1].idempotencyKey).toBe('consulting:99:2');
    const insert = mockQuery.mock.calls.find(([q]) => /INSERT INTO consulting_payments/.test(q));
    expect(insert[1].slice(4)).toEqual(['USD', 'no_price_in_currency']);
    expect(r.body.charge.fallback_reason).toBe('no_price_in_currency');
  });

  test('Stripe refusing the currency retries once in USD with a clear reason', async () => {
    wire();
    stripeMock.paymentIntents.create
      .mockRejectedValueOnce(Object.assign(new Error('Invalid currency: eur'), { type: 'StripeInvalidRequestError', param: 'currency' }))
      .mockResolvedValueOnce({ id: 'pi_2', client_secret: 'sec2' });
    const r = await call();
    expect(r.statusCode).toBe(200);
    expect(stripeMock.paymentIntents.create).toHaveBeenCalledTimes(2);
    expect(stripeMock.paymentIntents.create.mock.calls[1][0]).toMatchObject({ amount: 10000, currency: 'usd' });
    expect(r.body.charge).toMatchObject({ currency: 'USD', requested_currency: 'EUR', fallback_reason: 'stripe_rejected_currency' });
  });

  test('any other Stripe error is not retried', async () => {
    wire();
    stripeMock.paymentIntents.create.mockRejectedValueOnce(Object.assign(new Error('card network down'), { type: 'StripeAPIError' }));
    const r = await call();
    expect(r.statusCode).toBe(500);
    expect(stripeMock.paymentIntents.create).toHaveBeenCalledTimes(1);
  });
});

test('refunds go back in the payment currency', async () => {
  route([[/FROM consulting_payments cp/, { rows: [{ id: 7, status: 'completed', amount_cents: 15000, currency: 'JPY', stripe_payment_intent_id: 'pi_1', payer_user_id: OWNER }] }]]);
  processExternalRefund.mockResolvedValueOnce({ attempt: { status: 'pending', id: 'a1' } });
  const r = res();
  await paymentCtrl.refundPayment({ user: { id: ADMIN, role: 'admin' }, body: { paymentId: 7, reason: 'x' } }, r);
  expect(processExternalRefund.mock.calls[0][0]).toMatchObject({ amountCents: 15000, currency: 'JPY' });
  expect(r.statusCode).toBe(202);
});

describe('admin package prices', () => {
  test('rejects an invalid price map', async () => {
    const r = res();
    await adminCtrl.updatePackage({ params: { id: '2' }, body: { prices: { KWD: 12345 } }, user: { id: ADMIN } }, r);
    expect(r.statusCode).toBe(400);
    expect(r.body.code).toBe('invalid_package_prices');
  });
  test('upserts and removes prices in one audited transaction', async () => {
    route([
      [/FOR UPDATE/, { rows: [{ id: 2, name: 'Foundation' }] }],
      [/SELECT currency, amount_minor FROM consulting_package_prices/, { rows: [{ currency: 'EUR', amount_minor: '9000' }] }],
    ]);
    const r = res();
    await adminCtrl.updatePackage({ params: { id: '2' }, body: { prices: { EUR: 9000, GBP: null } }, user: { id: ADMIN } }, r);
    expect(r.statusCode).toBe(200);
    expect(r.body.prices).toEqual([{ currency: 'EUR', amount_minor: 9000 }]);
    expect(mockQuery.mock.calls.some(([q]) => /INSERT INTO consulting_package_prices/.test(q))).toBe(true);
    expect(mockQuery.mock.calls.some(([q]) => /DELETE FROM consulting_package_prices/.test(q))).toBe(true);
    expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({ action: 'consulting_package_prices_updated' }));
  });
});

test('a manual invoice in an unsupported currency is refused', async () => {
  const r = res();
  await adminCtrl.generateManualInvoice({ body: { client_email: 'a@b.co', client_name: 'A', amount_cents: 100, currency: 'ISK' }, user: { id: ADMIN } }, r);
  expect(r.statusCode).toBe(400);
});

describe('late payout backfill (D-1451)', () => {
  const svcRoute = ({ status = 'completed', existing = null, payments = [{ id: 7, amount_cents: 9000, currency_code: 'EUR' }] } = {}) => route([
    [/FROM consulting_sessions WHERE id = \$1 FOR UPDATE/, { rows: [{ id: 5, status, consultant_assigned_id: CONSULTANT }] }],
    [/FROM consulting_session_payouts\s+WHERE session_id/, { rows: existing ? [existing] : [] }],
    [/FROM consulting_payments cp/, { rows: payments }],
    [/FROM consultant_contractor_profiles/, { rows: [{ default_oxsteed_cut_bps: 2000, cut_below_floor_approved_bps: null }] }],
    [/INSERT INTO consulting_session_payouts/, (q, p) => ({ rows: [{ id: 'po1', session_id: p[0], consulting_payment_id: p[1], consultant_user_id: p[2], gross_cents: p[3], oxsteed_cut_bps: p[4], consultant_share_cents: p[5], currency_code: p[6], status: 'pending', created_by: p[7] }] })],
  ]);

  test('creates the payable with created_by = the acting admin', async () => {
    svcRoute();
    const out = await backfillSessionPayout({ query: mockQuery }, { sessionId: '5', adminUserId: ADMIN });
    expect(out.created).toBe(true);
    expect(out.payout).toMatchObject({ consultant_share_cents: 7200, currency_code: 'EUR', created_by: ADMIN });
  });
  test('is idempotent: an existing payout is returned, nothing inserted', async () => {
    svcRoute({ existing: { id: 'po0', session_id: 5, status: 'pending', consultant_user_id: CONSULTANT, consultant_share_cents: 7200, currency_code: 'EUR', created_at: new Date() } });
    const out = await backfillSessionPayout({ query: mockQuery }, { sessionId: '5', adminUserId: ADMIN });
    expect(out.created).toBe(false);
    expect(mockQuery.mock.calls.some(([q]) => /INSERT INTO consulting_session_payouts/.test(q))).toBe(false);
  });
  test('refuses a session that is not completed', async () => {
    svcRoute({ status: 'scheduled' });
    await expect(backfillSessionPayout({ query: mockQuery }, { sessionId: '5', adminUserId: ADMIN }))
      .rejects.toMatchObject({ status: 409, code: 'session_not_completed' });
  });
  test('says why when nothing is payable yet', async () => {
    svcRoute({ payments: [] });
    await expect(backfillSessionPayout({ query: mockQuery }, { sessionId: '5', adminUserId: ADMIN }))
      .rejects.toMatchObject({ status: 409, code: 'payout_backfill_no_completed_payment' });
  });
  test('the endpoint audits a created payout inside the transaction', async () => {
    svcRoute();
    const r = res();
    await adminCtrl.backfillSessionPayout({ params: { sessionId: '5' }, user: { id: ADMIN } }, r);
    expect(r.statusCode).toBe(201);
    expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({
      action: 'consulting_session_payout_backfilled', client: expect.anything(),
    }));
  });
  test('the endpoint rejects a malformed session id', async () => {
    const r = res();
    await adminCtrl.backfillSessionPayout({ params: { sessionId: 'abc' }, user: { id: ADMIN } }, r);
    expect(r.statusCode).toBe(400);
  });
});
