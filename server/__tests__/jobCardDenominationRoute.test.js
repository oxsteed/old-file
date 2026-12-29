'use strict';
const { mockQuery, resetMocks } = require('./setup');
const { currentConsentRows } = require('./helpers/currentConsents');
const { routeQueries } = require('./helpers/sqlRouter');
const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const paymentRoutes = require('../routes/payments');
const paymentController = require('../controllers/paymentController');
const stripe = require('stripe')();
const railPolicy = require('../services/paymentRailPolicy');
const TOKEN = jwt.sign({ typ: 'access', sid: 'test-session',  id: 1, email: 'c@test.com', role: 'customer' }, process.env.JWT_SECRET);

const MOCK_AUTH_USER = {
  id: 1, first_name: 'Alice', last_name: 'Smith', email: 'c@test.com',
  phone: null, role: 'customer', email_verified: true, is_verified: false, is_active: true,
  onboarding_status: 'active', onboarding_completed: true,
  contact_completed: true, profile_completed: true,
  tier_selected: true, w9_completed: false, terms_accepted: true,
  membership_tier: 'free', id_verified: false, background_check_passed: false,
  city: null, state: null, zip_code: null,
  display_name_preference: 'first_name', business_name: null,
  didit_status: 'verified', didit_verified_at: new Date(), didit_enforcement_required: false,
  identity_verified: true, terms_accepted_at: new Date(), terms_version: 'test-v1',
};

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/payments', paymentRoutes);
  return app;
}
const auth = r => r.set('Authorization', `Bearer ${TOKEN}`);

function mockAuth(...extras) {
  mockQuery.mockResolvedValueOnce({ rows: [MOCK_AUTH_USER] });
  extras.forEach(e => mockQuery.mockResolvedValueOnce(e));
}


function mockPaymentAuth(...extras) { mockAuth({ rows: currentConsentRows() }, ...extras); }
beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  paymentController._clearConnectAccountStatusCache();
  railPolicy.clearPolicyCache();
});
describe('job-card denomination fence at the actual intent route', () => {
  const flags = ['FEATURE_RAIL_STRIPE_INTL', 'FEATURE_PAYMENT_RAILS', 'FEATURE_COUNTRY_FEES', 'FEATURE_PLATFORM_HOLD'];
  let previous;
  beforeEach(() => {
    previous = Object.fromEntries(flags.map(key => [key, process.env[key]]));
    flags.forEach(key => { process.env[key] = 'false'; });
  });
  afterEach(() => {
    for (const key of flags) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
  const job = { id: 10, client_id: 1, status: 'accepted', payment_rail: 'stripe',
    job_value: '100.00', job_value_cents: 10000, currency_code: 'USD', settlement_currency: 'USD', assigned_helper_id: 2 };
  const connect = { stripe_account_id: 'acct_x', charges_enabled: true, payouts_enabled: true, onboarding_complete: true };

  test('explicit HTG job is refused before provider account lookup or charge', async () => {
    mockPaymentAuth({ rows: [{ ...job, currency_code: 'HTG', settlement_currency: 'HTG',
      job_value: '1000.00', job_value_cents: 100000 }] });
    const res = await auth(request(buildApp()).post('/api/payments/intent').send({ job_id: 10 }));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('international_not_enabled');
    expect(stripe.accounts.retrieve).not.toHaveBeenCalled();
    expect(stripe.paymentIntents.create).not.toHaveBeenCalled();
    expect(mockQuery.mock.calls.some(([sql]) => sql.includes('FROM connect_accounts'))).toBe(false);
  });

  test.each([
    [{ currency_code: 'HTG', settlement_currency: 'HTG' }, 'international_not_enabled'],
    [{ job_value: '101.00', job_value_cents: 10100 }, 'payment_intent_mismatch'],
    [{ assigned_helper_id: 3 }, 'payment_intent_mismatch'],
    [{ location_country_code: 'HT' }, 'payment_intent_mismatch'],
  ])('locked job changing after plan cannot create or apply tender: %p', async (change, code) => {
    stripe.accounts.retrieve.mockResolvedValueOnce({ id: 'acct_x', charges_enabled: true, payouts_enabled: true, details_submitted: true });
    mockPaymentAuth(
      { rows: [job] }, { rows: [connect] }, { rowCount: 0 }, { rows: [] }, { rows: [{ ...job, ...change }] },
    );
    const res = await auth(request(buildApp()).post('/api/payments/intent').send({ job_id: 10 }));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe(code);
    expect(stripe.paymentIntents.create).not.toHaveBeenCalled();
    expect(stripe.paymentIntents.retrieve).not.toHaveBeenCalled();
    expect(mockQuery.mock.calls.some(([sql]) => sql.includes('INSERT INTO payments'))).toBe(false);
  });

  test('legitimate synthetically enabled HTG route sends exact native amount and policy fee to mocked Stripe', async () => {
    process.env.FEATURE_RAIL_STRIPE_INTL = 'true';
    process.env.FEATURE_PAYMENT_RAILS = 'true';
    process.env.FEATURE_COUNTRY_FEES = 'true';
    const native = { ...job, currency_code: 'HTG', settlement_currency: 'HTG', location_country_code: 'HT',
      job_value: '1000.00', job_value_cents: 100000 };
    const countryPolicy = { country_code: 'HT', default_currency: 'HTG', enabled: true, tax_review_cleared: true,
      stripe_rail_enabled: true, stripe_connect_supported: true, platform_fee_bps: 900, platform_fee_min_minor: 500 };
    stripe.accounts.retrieve.mockResolvedValueOnce({ id: 'acct_x', charges_enabled: true, payouts_enabled: true, details_submitted: true });
    stripe.paymentIntents.create.mockResolvedValueOnce({ id: 'pi_native', client_secret: 'native-synthetic-secret' });
    const calls = routeQueries(mockQuery, [
      [/FROM users u/, { rows: [MOCK_AUTH_USER] }],
      [/FROM user_consents/, { rows: currentConsentRows() }],
      [/SELECT \* FROM jobs WHERE id = \$1/, { rows: [native] }],
      [/SELECT \* FROM connect_accounts/, { rows: [connect] }],
      [/SELECT id, country, tier, membership_tier, subscription_status, didit_status FROM users/, { rows: [{ id: 2, country: 'HT' }] }],
      [/FROM payment_country_policies/, { rows: [countryPolicy] }],
      [/to_regclass/, { rows: [{ t: null }] }],
      [/balance_cents/, { rows: [{ balance_cents: 0 }] }],
      [/FROM payments WHERE job_id = \$1 AND status IN/, { rows: [] }],
      [/COUNT\(\*\)::int AS attempt_count/, { rows: [{ attempt_count: 0 }] }],
      [/INSERT INTO payments/, { rows: [{ id: 8 }] }],
    ]);
    const res = await auth(request(buildApp()).post('/api/payments/intent').send({ job_id: 10 }));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ currency: 'HTG', amount_cents: 100000, charge_model: 'destination' });
    expect(stripe.paymentIntents.create).toHaveBeenCalledWith(expect.objectContaining({
      currency: 'htg', amount: 100000, application_fee_amount: 9000, on_behalf_of: 'acct_x',
    }), expect.objectContaining({ idempotencyKey: expect.any(String) }));
    const persisted = calls.find(call => call.sql.includes('INSERT INTO payments'));
    expect(persisted.params[4]).toBe(1000);
    expect(persisted.params[5]).toBe(90);
    expect(persisted.params[8]).toBe('htg');
    expect(persisted.params[11]).toBe('HT');
  });

  test.each([
    ['USD', 'htg'], ['HTG', 'usd'],
  ])('existing provider intent / stored payment mismatch never returns its secret: %s/%s', async (providerCurrency, storedCurrency) => {
    stripe.accounts.retrieve.mockResolvedValueOnce({ id: 'acct_x', charges_enabled: true, payouts_enabled: true, details_submitted: true });
    stripe.paymentIntents.retrieve.mockResolvedValueOnce({ id: 'pi_wrong', client_secret: 'wrong-secret',
      status: 'requires_confirmation', currency: providerCurrency.toLowerCase(), amount: 10000 });
    mockPaymentAuth(
      { rows: [job] }, { rows: [connect] }, { rowCount: 0 }, { rows: [] }, { rows: [job] },
      { rows: [{ t: null }] }, { rows: [{ balance_cents: 0 }] }, { rows: [{ t: null }] },
      { rows: [{ id: 7, status: 'pending', stripe_payment_intent_id: 'pi_wrong',
        stripe_account_id: 'acct_x', charge_model: 'direct', amount: '100.00', currency: storedCurrency, metadata: {} }] },
    );
    const res = await auth(request(buildApp()).post('/api/payments/intent').send({ job_id: 10 }));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('payment_intent_mismatch');
    expect(res.body.client_secret).toBeUndefined();
    expect(stripe.paymentIntents.create).not.toHaveBeenCalled();
  });
});
