'use strict';

/**
 * Global capabilities batch, slice A (D-1579..D-1583): per-country
 * payment-method table, verified-country currency resolution, and the
 * fail-closed money-in wiring. Mock-based: no Stripe keys, no live database.
 */

const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({}),
}));
jest.mock('../services/incidentStore', () => ({
  recordIncident: jest.fn().mockResolvedValue({ persisted: true }),
}));

const methods = require('../services/stripePaymentMethodTypes');
const resolver = require('../services/creditCurrencyResolver');
const { verifiedCountryOf } = require('../services/access/countryRules');
const topupService = require('../services/oxsteedCreditTopupService');
const savedMethods = require('../services/creditPaymentMethodService');

const USER = '11111111-1111-4111-8111-111111111111';

/** Routes SQL to canned results; unmatched SQL returns no rows. */
function route(handlers) {
  mockQuery.mockImplementation(async (sql, params) => {
    const text = String(sql);
    for (const h of handlers) {
      if (text.includes(h.match)) return typeof h.rows === 'function' ? { rows: h.rows(params), rowCount: 1 } : { rows: h.rows, rowCount: h.rowCount ?? h.rows.length };
    }
    return { rows: [], rowCount: 0 };
  });
}

/** Rail-open routing for flows that assert the credit rail. */
const RAIL_OPEN = [
  { match: 'FROM feature_flags', rows: [{ is_enabled: true }] },
  { match: 'FROM oxsteed_credit_rail_freezes', rows: [] },
];

beforeEach(() => {
  resetMocks();
  mockQuery.mockReset();
  jest.clearAllMocks();
});

describe('D-1579 per-country/per-currency payment-method table', () => {
  test('US/USD keeps card plus ACH exactly as before', () => {
    expect(methods.paymentMethodTypesFor('USD', 'US')).toEqual(['card', 'us_bank_account']);
    expect(methods.paymentMethodTypesFor('usd')).toEqual(['card', 'us_bank_account']);
    expect(methods.intentMethodParams('USD', 'US')).toEqual({
      payment_method_types: ['card', 'us_bank_account'],
      payment_method_options: { us_bank_account: { verification_method: 'instant' } },
    });
    expect(methods.paymentMethodOptionsFor('usd', { verification: 'automatic' }).us_bank_account.verification_method).toBe('automatic');
  });

  test('USD outside the US is card only', () => {
    expect(methods.paymentMethodTypesFor('USD', 'CA')).toEqual(['card']);
    expect(methods.paymentMethodTypesFor('USD', 'GB')).toEqual(['card']);
    expect(methods.paymentMethodTypesFor('USD', 'EC')).toEqual(['card']);
  });

  test('EUR offers SEPA in the SEPA zone, plus iDEAL in NL and Bancontact in BE', () => {
    expect(methods.paymentMethodTypesFor('EUR', 'DE')).toEqual(['card', 'sepa_debit']);
    expect(methods.paymentMethodTypesFor('EUR', 'FR')).toEqual(['card', 'sepa_debit']);
    expect(methods.paymentMethodTypesFor('EUR', 'NL')).toEqual(['card', 'sepa_debit', 'ideal']);
    expect(methods.paymentMethodTypesFor('EUR', 'BE')).toEqual(['card', 'sepa_debit', 'bancontact']);
    expect(methods.paymentMethodTypesFor('EUR', 'NLD')).toEqual(['card', 'sepa_debit', 'ideal']);
    expect(methods.paymentMethodTypesFor('EUR', 'GB')).toEqual(['card', 'sepa_debit']);
    expect(methods.paymentMethodTypesFor('EUR')).toEqual(['card', 'sepa_debit']);
    expect(methods.intentMethodParams('EUR', 'DE')).toEqual({ payment_method_types: ['card', 'sepa_debit'] });
  });

  test('EUR outside the SEPA zone is card only', () => {
    expect(methods.paymentMethodTypesFor('EUR', 'US')).toEqual(['card']);
    expect(methods.paymentMethodTypesFor('EUR', 'JP')).toEqual(['card']);
  });

  test('CAD offers ACSS in Canada, GBP offers Bacs in the UK, AUD offers BECS in Australia', () => {
    expect(methods.paymentMethodTypesFor('CAD', 'CA')).toEqual(['card', 'acss_debit']);
    expect(methods.paymentMethodTypesFor('CAD')).toEqual(['card', 'acss_debit']);
    expect(methods.paymentMethodTypesFor('CAD', 'US')).toEqual(['card']);
    expect(methods.paymentMethodTypesFor('GBP', 'GB')).toEqual(['card', 'bacs_debit']);
    expect(methods.paymentMethodTypesFor('GBP', 'UK')).toEqual(['card', 'bacs_debit']);
    expect(methods.paymentMethodTypesFor('GBP')).toEqual(['card', 'bacs_debit']);
    expect(methods.paymentMethodTypesFor('GBP', 'FR')).toEqual(['card']);
    expect(methods.paymentMethodTypesFor('AUD', 'AU')).toEqual(['card', 'au_becs_debit']);
    expect(methods.paymentMethodTypesFor('AUD')).toEqual(['card', 'au_becs_debit']);
    expect(methods.paymentMethodTypesFor('AUD', 'NZ')).toEqual(['card']);
  });

  test('currencies with no bank debit are card only', () => {
    expect(methods.paymentMethodTypesFor('HTG', 'HT')).toEqual(['card']);
    expect(methods.paymentMethodTypesFor('JPY', 'JP')).toEqual(['card']);
    expect(methods.paymentMethodTypesFor('CHF', 'CH')).toEqual(['card']);
    expect(methods.paymentMethodTypesFor('XXX', 'US')).toEqual(['card']);
    expect(methods.paymentMethodTypesFor(null, null)).toEqual(['card']);
  });

  test('ACSS carries the sporadic personal mandate options Stripe requires', () => {
    expect(methods.paymentMethodOptionsFor('CAD')).toEqual({
      acss_debit: {
        currency: 'cad',
        verification_method: 'instant',
        mandate_options: { payment_schedule: 'sporadic', transaction_type: 'personal' },
      },
    });
    expect(methods.paymentMethodOptionsFor('cad', { verification: 'automatic' }).acss_debit.verification_method).toBe('automatic');
    expect(methods.paymentMethodOptionsFor('EUR')).toBeUndefined();
    expect(methods.paymentMethodOptionsFor('GBP')).toBeUndefined();
  });

  test('every bank debit in the table passes through processing; redirects resolve by type', () => {
    for (const type of ['us_bank_account', 'sepa_debit', 'acss_debit', 'bacs_debit', 'au_becs_debit']) {
      expect(methods.methodTypeFromIntent({ payment_method_types: ['card', type] }, { processing: true })).toBe(type);
    }
    expect(methods.methodTypeFromIntent({ payment_method_types: ['card', 'ideal'] })).toBe('ideal');
    expect(methods.methodTypeFromIntent({ payment_method_types: ['card', 'bancontact'] })).toBe('bancontact');
    expect(methods.methodTypeFromIntent({ payment_method_types: ['card'] })).toBe('card');
    expect(methods.methodTypeFromIntent({ payment_method_types: ['card', 'us_bank_account'], processing: { type: 'card' } }, { processing: true })).toBe('card');
    expect(methods.methodTypeFromIntent({ payment_method_types: ['card', 'ideal', 'bancontact'] })).toBeNull();
    expect(methods.methodTypeFromIntent({})).toBeNull();
  });
});

describe('D-1581 verified-country currency resolution', () => {
  test('every mapped country resolves to its currency', () => {
    const expected = {
      US: 'USD', EC: 'USD', CA: 'CAD', GB: 'GBP', AU: 'AUD', NZ: 'NZD',
      HT: 'HTG', JP: 'JPY', KR: 'KRW', IN: 'INR', CH: 'CHF', LI: 'CHF',
      SE: 'SEK', DK: 'DKK', NO: 'NOK', IS: 'ISK', PL: 'PLN', CZ: 'CZK',
      HU: 'HUF', RO: 'RON', BR: 'BRL', MX: 'MXN', CL: 'CLP', DO: 'DOP',
      HK: 'HKD', SG: 'SGD', TH: 'THB', PH: 'PHP', VN: 'VND', EG: 'EGP',
      IL: 'ILS', SA: 'SAR', TR: 'TRY', NG: 'NGN', ZA: 'ZAR',
    };
    for (const [country, currency] of Object.entries(expected)) {
      expect(resolver.currencyForCountry(country)).toBe(currency);
    }
    // The whole eurozone, alpha-2 and alpha-3 spellings alike.
    for (const country of ['AT', 'BE', 'CY', 'DE', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PT', 'SI', 'SK', 'AD', 'MC', 'SM', 'VA']) {
      expect(resolver.currencyForCountry(country)).toBe('EUR');
    }
    expect(resolver.currencyForCountry('FRA')).toBe('EUR');
    expect(resolver.currencyForCountry('UK')).toBe('GBP');
    expect(resolver.currencyForCountry('usa')).toBe('USD');
  });

  test('unmapped countries return null and never default to USD', () => {
    for (const country of ['KE', 'AR', 'CO', 'CR', 'PA', 'PE', 'MY', 'ID', 'ZZ', '', null, undefined]) {
      expect(resolver.currencyForCountry(country)).toBeNull();
    }
    expect(resolver.resolveTopupCurrency).toBeDefined();
  });

  test('Didit document country wins over the confirmed service area (D-1555 precedence)', () => {
    const diditFirst = verifiedCountryOf({
      diditStatus: 'verified', documentCountry: 'DE',
      profileCountry: 'HT', profileCountryConfirmed: true,
    });
    expect(diditFirst).toEqual({ country: 'DE', source: 'identity_document' });
    expect(resolver.resolveTopupCurrency({ verifiedCountry: diditFirst })).toEqual(
      { currencyCode: 'EUR', country: 'DE', source: 'identity_document' },
    );

    const serviceArea = verifiedCountryOf({
      diditStatus: 'pending', documentCountry: 'DE',
      profileCountry: 'HT', profileCountryConfirmed: true,
    });
    expect(serviceArea).toEqual({ country: 'HT', source: 'service_area' });
    expect(resolver.resolveTopupCurrency({ verifiedCountry: serviceArea }).currencyCode).toBe('HTG');

    expect(verifiedCountryOf({
      diditStatus: 'verified', documentCountry: 'DE',
      profileCountry: 'HT', profileCountryConfirmed: false,
    })).toEqual({ country: 'DE', source: 'identity_document' });
  });

  test('no verified country, or an unmapped one, fails closed', () => {
    expect(() => resolver.resolveTopupCurrency({ verifiedCountry: null }))
      .toThrow(expect.objectContaining({ code: 'credit_currency_unresolved' }));
    expect(() => resolver.resolveTopupCurrency({ verifiedCountry: { country: null, source: null } }))
      .toThrow(expect.objectContaining({ code: 'credit_currency_unresolved' }));
    expect(() => resolver.resolveTopupCurrency({ verifiedCountry: { country: 'KE', source: 'identity_document' } }))
      .toThrow(expect.objectContaining({ code: 'credit_currency_unresolved' }));
  });

  test('a requested currency must match the resolved one', () => {
    const verified = { country: 'FR', source: 'identity_document' };
    expect(resolver.resolveTopupCurrency({ verifiedCountry: verified, requestedCurrency: 'EUR' }).currencyCode).toBe('EUR');
    expect(resolver.resolveTopupCurrency({ verifiedCountry: verified, requestedCurrency: 'eur' }).currencyCode).toBe('EUR');
    expect(() => resolver.resolveTopupCurrency({ verifiedCountry: verified, requestedCurrency: 'USD' }))
      .toThrow(expect.objectContaining({ code: 'credit_currency_mismatch' }));
    expect(resolver.resolveTopupCurrency({ verifiedCountry: 'HT', requestedCurrency: 'HTG' }).currencyCode).toBe('HTG');
  });
});

describe('D-1581 fail-closed money-in wiring', () => {
  test('createTopup without a currency fails closed before any database call', async () => {
    await expect(topupService.createTopup({
      customerId: USER, amountCents: 5000, idempotencyKey: 'k-nocurrency',
      getStripe: () => { throw new Error('Stripe must not be called'); },
    })).rejects.toMatchObject({ code: 'credit_currency_unresolved', statusCode: 400 });
    expect(mockQuery).not.toHaveBeenCalled();
  });

  test('a EUR top-up for a German member names card plus SEPA on the PaymentIntent', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'pi_eur', client_secret: 'secret_eur' });
    const getStripe = () => ({ paymentIntents: { create, retrieve: jest.fn() } });
    route([
      ...RAIL_OPEN,
      {
        match: 'INSERT INTO oxsteed_credit_topups',
        rows: (p) => [{
          id: 't-eur', customer_id: USER, amount_cents: '2500', currency_code: 'EUR', status: 'pending',
          idempotency_key: p[3], stripe_payment_intent_id: null, expires_at: new Date().toISOString(),
          saved_payment_method_id: null, payment_method_type: null,
        }],
      },
      { match: 'FROM oxsteed_credit_topups WHERE id = $1', rows: [{ id: 't-eur', customer_id: USER, amount_cents: '2500', currency_code: 'EUR', status: 'pending', stripe_payment_intent_id: 'pi_eur' }] },
    ]);
    const result = await topupService.createTopup({
      customerId: USER, amountCents: 2500, currencyCode: 'EUR', countryCode: 'DE', idempotencyKey: 'k-eur', getStripe,
    });
    expect(result.clientSecret).toBe('secret_eur');
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ payment_method_types: ['card', 'sepa_debit'], currency: 'eur' }),
      expect.anything(),
    );
    expect(create.mock.calls[0][0]).not.toHaveProperty('payment_method_options');
  });

  test('a SEPA processing webhook records sepa_debit, never us_bank_account', async () => {
    route([{ match: "SET status = 'processing'", rows: [{ id: 't-eur', customer_id: USER }] }]);
    const handled = await topupService.applyCreditTopupWebhookEvent({
      type: 'payment_intent.processing',
      object: { id: 'pi_eur', metadata: { oxsteed_credit_topup_id: 't-eur' }, payment_method_types: ['card', 'sepa_debit'] },
    });
    expect(handled).toBe(true);
    const update = mockQuery.mock.calls.find(([sql]) => String(sql).includes("SET status = 'processing'"));
    expect(update[1]).toEqual(['pi_eur', 'sepa_debit']);
    expect(String(update[0])).not.toContain('us_bank_account');
  });
});

describe('D-1582 saved bank debits beyond ACH', () => {
  function stripeWith(intent, pm) {
    return () => ({
      customers: { create: jest.fn().mockResolvedValue({ id: 'cus_1' }) },
      setupIntents: { retrieve: jest.fn().mockResolvedValue(intent), create: jest.fn().mockResolvedValue({ id: 'seti_1', client_secret: 'seti_1_secret' }) },
      paymentMethods: { retrieve: jest.fn().mockResolvedValue(pm), detach: jest.fn().mockResolvedValue({}) },
    });
  }

  test('setup without a currency fails closed', async () => {
    await expect(savedMethods.createSetupIntent(USER, { getStripe: stripeWith({}) }))
      .rejects.toMatchObject({ code: 'credit_currency_unresolved' });
  });

  test('a EUR SetupIntent for a Dutch member offers card, SEPA and iDEAL', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'seti_1', client_secret: 'seti_1_secret' });
    route([
      { match: 'COUNT(*)::int AS n FROM credit_saved_payment_methods', rows: [{ n: 0 }] },
      { match: 'FROM credit_stripe_customers', rows: [{ stripe_customer_id: 'cus_1' }] },
    ]);
    const getStripe = () => ({
      customers: { create: jest.fn().mockResolvedValue({ id: 'cus_1' }) },
      setupIntents: { create, retrieve: jest.fn() },
      paymentMethods: { retrieve: jest.fn() },
    });
    await savedMethods.createSetupIntent(USER, { currency: 'EUR', countryCode: 'NL', getStripe });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      payment_method_types: ['card', 'sepa_debit', 'ideal'],
    }));
  });

  test('a saved SEPA debit keeps its type and last4 instead of becoming a card', async () => {
    route([
      { match: 'FROM credit_stripe_customers', rows: [{ stripe_customer_id: 'cus_1' }] },
      { match: 'INSERT INTO credit_saved_payment_methods', rows: (p) => [{ id: 7, method_type: p[3], brand: p[4], last4: p[5], bank_name: p[6], created_at: 'now' }] },
    ]);
    const getStripe = stripeWith(
      { id: 'seti_1', customer: 'cus_1', status: 'succeeded', payment_method: 'pm_sepa', mandate: 'mand_sepa', metadata: { oxsteed_user_id: USER } },
      { id: 'pm_sepa', type: 'sepa_debit', sepa_debit: { last4: '3000', country: 'DE' } },
    );
    const method = await savedMethods.confirmSetupIntent(USER, 'seti_1', { getStripe });
    expect(method).toMatchObject({ id: '7', type: 'sepa_debit', last4: '3000' });
  });

  test('a saved SEPA method is charged server-side with its mandate', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'pi_sepa', client_secret: 'secret_sepa' });
    const getStripe = () => ({ paymentIntents: { create, retrieve: jest.fn() } });
    route([
      ...RAIL_OPEN,
      { match: 'FROM credit_saved_payment_methods', rows: [{ id: 7, user_id: USER, stripe_customer_id: 'cus_1', stripe_payment_method_id: 'pm_sepa', method_type: 'sepa_debit', stripe_mandate_id: 'mand_sepa' }] },
      {
        match: 'INSERT INTO oxsteed_credit_topups',
        rows: (p) => [{
          id: 't-sepa', customer_id: USER, amount_cents: '5000', currency_code: 'EUR', status: 'pending',
          idempotency_key: p[3], stripe_payment_intent_id: null, expires_at: new Date().toISOString(),
          saved_payment_method_id: p[9], payment_method_type: p[10],
        }],
      },
      { match: 'FROM oxsteed_credit_topups WHERE id = $1', rows: [{ id: 't-sepa', customer_id: USER, amount_cents: '5000', currency_code: 'EUR', status: 'pending', stripe_payment_intent_id: 'pi_sepa' }] },
    ]);
    const result = await topupService.createTopup({
      customerId: USER, amountCents: 5000, currencyCode: 'EUR', countryCode: 'DE', idempotencyKey: 'k-sepa',
      savedPaymentMethodId: '7', returnUrl: 'https://oxsteed.com/oxsteed-credit?topup_return=1', getStripe,
    });
    expect(result.confirmedServerSide).toBe(true);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        customer: 'cus_1',
        payment_method: 'pm_sepa',
        payment_method_types: ['sepa_debit'],
        mandate: 'mand_sepa',
        confirm: true,
      }),
      expect.anything(),
    );
  });
});
