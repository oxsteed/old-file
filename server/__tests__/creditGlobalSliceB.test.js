'use strict';

/**
 * Global capabilities batch, slice B (D-1584..D-1593): the member's
 * verified country threaded through restaurant top-ups and retries, the
 * redirect return_url stored on the top-up rows and set on the Stripe
 * intent, and the resolved-currency reads the client aligns to.
 * Mock-based: no Stripe keys, no live database.
 */

const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({}),
}));
jest.mock('../services/incidentStore', () => ({
  recordIncident: jest.fn().mockResolvedValue({ persisted: true }),
}));
jest.mock('../services/access/featureRegistry', () => {
  const actual = jest.requireActual('../services/access/featureRegistry');
  return { ...actual, verifiedCountry: jest.fn() };
});
jest.mock('../services/fiatComplianceService', () => {
  const actual = jest.requireActual('../services/fiatComplianceService');
  return { ...actual, evaluateFundingCompliance: jest.fn().mockResolvedValue({ allowed: true }) };
});
jest.mock('../utils/businessOwnership', () => {
  const actual = jest.requireActual('../utils/businessOwnership');
  return { ...actual, canManageBusinessFinance: jest.fn() };
});

const featureRegistry = require('../services/access/featureRegistry');
const { canManageBusinessFinance } = require('../utils/businessOwnership');
const restaurantService = require('../services/restaurantTopupService');
const restaurantController = require('../controllers/restaurantTopupController');
const topupService = require('../services/oxsteedCreditTopupService');
const savedMethods = require('../services/creditPaymentMethodService');
const topupController = require('../controllers/oxsteedCreditTopupController');

const USER = '11111111-1111-4111-8111-111111111111';
const MEMBER = '22222222-2222-4222-8222-222222222222';
const RETURN_URL = 'https://oxsteed.com/restaurant-credit?restaurantId=7&topup_return=1';
const CREDIT_RETURN_URL = 'https://oxsteed.com/oxsteed-credit?topup_return=1';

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
  { match: 'FROM oxsteed_credit_direction_freezes', rows: [] },
];

function restaurantRoute({ currency = 'EUR', policy = 'both', eligibility = 'approved', status = 'active' } = {}) {
  return [
    ...RAIL_OPEN,
    { match: 'SELECT credit_load_policy FROM food_restaurants', rows: [{ credit_load_policy: policy }] },
    { match: 'FROM food_restaurants', rows: [{ id: 7, business_id: 3, status, currency_code: currency, display_name: 'Testaurant' }] },
    { match: 'FROM restaurant_topup_eligibility', rows: [{ restaurant_id: 7, status: eligibility }] },
    { match: 'SUM(amount_cents)', rows: [{ spent_cents: '0' }] },
    {
      match: 'INSERT INTO restaurant_topups',
      rows: (p) => [{
        id: 'rt-1', restaurant_id: 7, user_id: USER, amount_cents: '2500', currency, status: 'pending',
        idempotency_key: p[4], stripe_payment_intent_id: null, return_url: p[6] || null,
        expires_at: new Date().toISOString(),
      }],
    },
    { match: 'FROM restaurant_topups WHERE id = $1', rows: [{ id: 'rt-1', restaurant_id: 7, user_id: USER, amount_cents: '2500', currency, status: 'pending', stripe_payment_intent_id: 'pi_rt', return_url: RETURN_URL }] },
  ];
}

function stripeCreateDouble() {
  const create = jest.fn().mockResolvedValue({ id: 'pi_rt', client_secret: 'secret_rt' });
  return { create, getStripe: () => ({ paymentIntents: { create, retrieve: jest.fn() } }) };
}

function resDouble() {
  const res = {
    statusCode: 200, body: null,
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
  return res;
}

beforeEach(() => {
  resetMocks();
  mockQuery.mockReset();
  jest.clearAllMocks();
});

describe('D-1584 member country threaded through restaurant top-ups', () => {
  test('a Dutch member at a EUR restaurant is offered card, SEPA and iDEAL', async () => {
    const { create, getStripe } = stripeCreateDouble();
    route(restaurantRoute({ currency: 'EUR' }));
    const result = await restaurantService.createTopupIntent({
      userId: USER, restaurantId: 7, amountCents: 2500, idempotencyKey: 'k-rt-nl',
      countryCode: 'NL', returnUrl: RETURN_URL, getStripe,
    });
    expect(result.clientSecret).toBe('secret_rt');
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ payment_method_types: ['card', 'sepa_debit', 'ideal'], currency: 'eur' }),
      expect.anything(),
    );
  });

  test('a US member at the same EUR restaurant is offered card only', async () => {
    const { create, getStripe } = stripeCreateDouble();
    route(restaurantRoute({ currency: 'EUR' }));
    await restaurantService.createTopupIntent({
      userId: USER, restaurantId: 7, amountCents: 2500, idempotencyKey: 'k-rt-us',
      countryCode: 'US', getStripe,
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ payment_method_types: ['card'] }),
      expect.anything(),
    );
  });

  test('a Canadian member at a CAD restaurant is offered ACSS with the mandate options', async () => {
    const { create, getStripe } = stripeCreateDouble();
    route(restaurantRoute({ currency: 'CAD' }));
    await restaurantService.createTopupIntent({
      userId: USER, restaurantId: 7, amountCents: 2500, idempotencyKey: 'k-rt-ca',
      countryCode: 'CA', getStripe,
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        payment_method_types: ['card', 'acss_debit'],
        payment_method_options: {
          acss_debit: expect.objectContaining({ mandate_options: { payment_schedule: 'sporadic', transaction_type: 'personal' } }),
        },
      }),
      expect.anything(),
    );
  });

  test('an unverified member falls back to the currency-only row, exactly as before', async () => {
    const { create, getStripe } = stripeCreateDouble();
    route(restaurantRoute({ currency: 'EUR' }));
    await restaurantService.createTopupIntent({
      userId: USER, restaurantId: 7, amountCents: 2500, idempotencyKey: 'k-rt-none',
      countryCode: null, getStripe,
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ payment_method_types: ['card', 'sepa_debit'] }),
      expect.anything(),
    );
  });

  test('the controller resolves the member country and passes it to the service', async () => {
    // Spy only the intent creation: the rest of the controller + service
    // wiring stays real, and no Stripe call is made at all.
    const createSpy = jest.spyOn(restaurantService, 'createTopupIntent')
      .mockResolvedValue({
        topup: {
          id: 'rt-1', restaurant_id: 7, user_id: USER, amount_cents: 2500, currency: 'EUR',
          status: 'pending', payment_method_type: null, processing_at: null, failure_code: null,
          stripe_payment_intent_id: 'pi_rt', return_url: RETURN_URL,
          expires_at: new Date().toISOString(), created_at: new Date().toISOString(), updated_at: new Date().toISOString(),
        },
        clientSecret: 'secret_ctrl',
        replayed: false,
      });
    try {
      route(restaurantRoute({ currency: 'EUR' }));
      featureRegistry.verifiedCountry.mockResolvedValue({ country: 'NL', source: 'identity_document' });
      const req = {
        user: { id: USER },
        params: { restaurantId: '7' },
        restaurantId: 7,
        body: { amountCents: 2500 },
        get: () => 'k-ctrl-nl',
        ip: '127.0.0.1',
        correlationId: 'corr-1',
      };
      const res = resDouble();
      const next = jest.fn();
      await restaurantController.createTopup(req, res, next);
      expect(next).not.toHaveBeenCalled();
      expect(res.statusCode).toBe(201);
      expect(featureRegistry.verifiedCountry).toHaveBeenCalledWith(USER);
      expect(createSpy).toHaveBeenCalledWith(expect.objectContaining({
        userId: USER,
        restaurantId: 7,
        amountCents: 2500,
        countryCode: 'NL',
        returnUrl: RETURN_URL,
      }));
      expect(res.body.topup.returnUrl).toBe(RETURN_URL);
      expect(res.body.clientSecret).toBe('secret_ctrl');
    } finally {
      createSpy.mockRestore();
    }
  });

  test('a blank restaurant currency still fails closed (D-1583) before Stripe', async () => {
    const { create, getStripe } = stripeCreateDouble();
    route(restaurantRoute({ currency: '' }));
    await expect(restaurantService.createTopupIntent({
      userId: USER, restaurantId: 7, amountCents: 2500, idempotencyKey: 'k-rt-blank',
      countryCode: 'NL', getStripe,
    })).rejects.toMatchObject({ code: 'restaurant_topup_currency_unresolved', statusCode: 400 });
    expect(create).not.toHaveBeenCalled();
  });

  test('a manual-only restaurant refuses card checkout (D-1571 intact)', async () => {
    const { create, getStripe } = stripeCreateDouble();
    route(restaurantRoute({ currency: 'EUR', policy: 'manual' }));
    await expect(restaurantService.createTopupIntent({
      userId: USER, restaurantId: 7, amountCents: 2500, idempotencyKey: 'k-rt-manual',
      countryCode: 'NL', getStripe,
    })).rejects.toMatchObject({ code: 'restaurant_topup_card_not_offered', statusCode: 409 });
    expect(create).not.toHaveBeenCalled();
  });

  test('an unknown restaurant 404s', async () => {
    const { getStripe } = stripeCreateDouble();
    route([
      ...RAIL_OPEN,
      { match: 'FROM food_restaurants', rows: [] },
    ]);
    await expect(restaurantService.createTopupIntent({
      userId: USER, restaurantId: 999, amountCents: 2500, idempotencyKey: 'k-rt-missing',
      countryCode: 'NL', getStripe,
    })).rejects.toMatchObject({ code: 'restaurant_not_found', statusCode: 404 });
  });
});

describe('D-1585 return_url stored on the row and set on the intent', () => {
  test('a self-service create stores the return URL and sets it on the PaymentIntent', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'pi_de', client_secret: 'secret_de' });
    const getStripe = () => ({ paymentIntents: { create, retrieve: jest.fn() } });
    route([
      ...RAIL_OPEN,
      {
        match: 'INSERT INTO oxsteed_credit_topups',
        rows: (p) => [{
          id: 't-de', customer_id: USER, amount_cents: '2500', currency_code: 'EUR', status: 'pending',
          idempotency_key: p[3], stripe_payment_intent_id: null, expires_at: new Date().toISOString(),
          saved_payment_method_id: null, payment_method_type: null, return_url: p[11] || null,
        }],
      },
      { match: 'FROM oxsteed_credit_topups WHERE id = $1', rows: [{ id: 't-de', customer_id: USER, amount_cents: '2500', currency_code: 'EUR', status: 'pending', stripe_payment_intent_id: 'pi_de', return_url: CREDIT_RETURN_URL }] },
    ]);
    const result = await topupService.createTopup({
      customerId: USER, amountCents: 2500, currencyCode: 'EUR', countryCode: 'DE',
      idempotencyKey: 'k-de', returnUrl: CREDIT_RETURN_URL, getStripe,
    });
    expect(result.clientSecret).toBe('secret_de');
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ payment_method_types: ['card', 'sepa_debit'], return_url: CREDIT_RETURN_URL }),
      expect.anything(),
    );
    const insert = mockQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO oxsteed_credit_topups'));
    expect(insert[1][11]).toBe(CREDIT_RETURN_URL);
    expect(result.topup.return_url).toBe(CREDIT_RETURN_URL);
  });

  test('a restaurant create stores the return URL and sets it on the PaymentIntent', async () => {
    const { create, getStripe } = stripeCreateDouble();
    route(restaurantRoute({ currency: 'EUR' }));
    await restaurantService.createTopupIntent({
      userId: USER, restaurantId: 7, amountCents: 2500, idempotencyKey: 'k-rt-url',
      countryCode: 'NL', returnUrl: RETURN_URL, getStripe,
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ return_url: RETURN_URL }),
      expect.anything(),
    );
    const insert = mockQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO restaurant_topups'));
    expect(insert[1][6]).toBe(RETURN_URL);
  });

  test('a saved-method top-up carries the return URL on its server-confirmed intent', async () => {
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
          saved_payment_method_id: p[9], payment_method_type: p[10], return_url: p[11] || null,
        }],
      },
      { match: 'FROM oxsteed_credit_topups WHERE id = $1', rows: [{ id: 't-sepa', customer_id: USER, amount_cents: '5000', currency_code: 'EUR', status: 'pending', stripe_payment_intent_id: 'pi_sepa' }] },
    ]);
    await topupService.createTopup({
      customerId: USER, amountCents: 5000, currencyCode: 'EUR', countryCode: 'DE', idempotencyKey: 'k-sepa-url',
      savedPaymentMethodId: '7', returnUrl: CREDIT_RETURN_URL, getStripe,
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ confirm: true, return_url: CREDIT_RETURN_URL }),
      expect.anything(),
    );
  });
});

describe('D-1590 retries keep the country and the return URL', () => {
  function retryRoute({ child = null } = {}) {
    return [
      ...RAIL_OPEN,
      {
        match: 'FROM oxsteed_credit_topups t',
        rows: [{
          id: 't-orig', customer_id: USER, amount_cents: '2500', currency_code: 'EUR', status: 'failed',
          funded_by_business_id: null, funded_by_user_id: null, funding_reason: null,
          saved_payment_method_id: null, payment_method_type: null, return_url: null,
          idempotency_key: 'k-orig',
        }],
      },
      { match: 'retried_from_topup_id = $1', rows: child ? [child] : [] },
      {
        match: 'INSERT INTO oxsteed_credit_topups',
        // The child's own key conflicts (ON CONFLICT DO NOTHING) so a
        // replayed retry inserts nothing and falls through to the
        // idempotency-key select; any other key inserts the new row.
        rows: (p) => (p[3] === 'k-retry-1' ? [] : [{
          id: 't-retry', customer_id: USER, amount_cents: '2500', currency_code: 'EUR', status: 'pending',
          idempotency_key: p[3], stripe_payment_intent_id: null, expires_at: new Date().toISOString(),
          saved_payment_method_id: null, payment_method_type: null, return_url: p[11] || null,
          retried_from_topup_id: 't-orig',
        }]),
      },
      { match: 'FROM oxsteed_credit_topups WHERE idempotency_key = $1', rows: child ? [child] : [{ id: 't-retry', customer_id: USER, amount_cents: '2500', currency_code: 'EUR', status: 'pending', stripe_payment_intent_id: 'pi_retry', return_url: CREDIT_RETURN_URL }] },
      { match: 'FROM oxsteed_credit_topups WHERE id = $1', rows: child ? [child] : [{ id: 't-retry', customer_id: USER, amount_cents: '2500', currency_code: 'EUR', status: 'pending', stripe_payment_intent_id: 'pi_retry', return_url: CREDIT_RETURN_URL }] },
    ];
  }

  test('a fresh retry names methods by the current country and carries the return URL', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'pi_retry', client_secret: 'secret_retry' });
    const getStripe = () => ({ paymentIntents: { create, retrieve: jest.fn() } });
    route(retryRoute());
    const result = await topupService.retryTopup({
      customerId: USER, topupId: 't-orig', idempotencyKey: 'k-retry-fresh',
      countryCode: 'NL', returnUrl: CREDIT_RETURN_URL, getStripe,
    });
    expect(result.clientSecret).toBe('secret_retry');
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ payment_method_types: ['card', 'sepa_debit', 'ideal'], return_url: CREDIT_RETURN_URL }),
      expect.anything(),
    );
    const insert = mockQuery.mock.calls.find(([sql]) => String(sql).includes('INSERT INTO oxsteed_credit_topups'));
    expect(insert[1][11]).toBe(CREDIT_RETURN_URL);
  });

  test('a replayed retry child reuses its stored return URL and never re-creates the intent', async () => {
    const create = jest.fn();
    const retrieve = jest.fn().mockResolvedValue({ id: 'pi_child', client_secret: 'secret_child' });
    const getStripe = () => ({ paymentIntents: { create, retrieve } });
    const child = {
      id: 't-child', customer_id: USER, amount_cents: '2500', currency_code: 'EUR', status: 'pending',
      stripe_payment_intent_id: 'pi_child', return_url: CREDIT_RETURN_URL,
      idempotency_key: 'k-retry-1', saved_payment_method_id: null,
    };
    route(retryRoute({ child }));
    const result = await topupService.retryTopup({
      customerId: USER, topupId: 't-orig', idempotencyKey: 'k-retry-2',
      countryCode: 'NL', returnUrl: CREDIT_RETURN_URL, getStripe,
    });
    expect(create).not.toHaveBeenCalled();
    expect(retrieve).toHaveBeenCalledWith('pi_child');
    expect(result.clientSecret).toBe('secret_child');
    expect(result.topup.return_url).toBe(CREDIT_RETURN_URL);
  });
});

describe('D-1582 SetupIntent keeps the country threading (slice B regression)', () => {
  test('a EUR SetupIntent for a Belgian member offers card, SEPA and Bancontact', async () => {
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
    await savedMethods.createSetupIntent(USER, { currency: 'EUR', countryCode: 'BE', getStripe });
    expect(create).toHaveBeenCalledWith(expect.objectContaining({
      payment_method_types: ['card', 'sepa_debit', 'bancontact'],
    }));
  });
});

describe('D-1587/D-1588 resolved-currency reads', () => {
  test('GET /topups/currency returns the member resolved currency', async () => {
    featureRegistry.verifiedCountry.mockResolvedValue({ country: 'FR', source: 'identity_document' });
    const res = resDouble();
    const next = jest.fn();
    await topupController.getTopupCurrency({ user: { id: USER } }, res, next);
    expect(next).not.toHaveBeenCalled();
    expect(res.body).toEqual({ currencyCode: 'EUR', country: 'FR', source: 'identity_document' });
    expect(featureRegistry.verifiedCountry).toHaveBeenCalledWith(USER);
  });

  test('GET /topups/currency fails closed when the country is unresolvable', async () => {
    featureRegistry.verifiedCountry.mockResolvedValue(null);
    const res = resDouble();
    const next = jest.fn();
    await topupController.getTopupCurrency({ user: { id: USER } }, res, next);
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ code: 'credit_currency_unresolved' }));
  });

  test('GET /businesses/:id/credit-topups/currency returns the RECIPIENT resolved currency', async () => {
    canManageBusinessFinance.mockResolvedValue(true);
    featureRegistry.verifiedCountry.mockResolvedValue({ country: 'JP', source: 'service_area' });
    route([
      { match: 'FROM business_members', rows: [{ member_id: MEMBER, user_id: MEMBER }] },
    ]);
    const res = resDouble();
    const next = jest.fn();
    await topupController.getBusinessMemberTopupCurrency(
      { params: { businessId: '42' }, query: { memberId: MEMBER }, user: { id: USER } },
      res, next,
    );
    expect(next).not.toHaveBeenCalled();
    expect(res.body).toEqual({ currencyCode: 'JPY', country: 'JP', source: 'service_area' });
    expect(featureRegistry.verifiedCountry).toHaveBeenCalledWith(MEMBER);
  });

  test('the business member currency read refuses a non-funder', async () => {
    canManageBusinessFinance.mockResolvedValue(false);
    const res = resDouble();
    const next = jest.fn();
    await topupController.getBusinessMemberTopupCurrency(
      { params: { businessId: '42' }, query: { memberId: MEMBER }, user: { id: USER } },
      res, next,
    );
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ code: 'business_credit_fund_required' }));
  });

  test('the business member currency read 404s for a non-member', async () => {
    canManageBusinessFinance.mockResolvedValue(true);
    route([{ match: 'FROM business_members', rows: [] }]);
    const res = resDouble();
    const next = jest.fn();
    await topupController.getBusinessMemberTopupCurrency(
      { params: { businessId: '42' }, query: { memberId: MEMBER }, user: { id: USER } },
      res, next,
    );
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ code: 'credit_topup_member_not_found' }));
  });
});
