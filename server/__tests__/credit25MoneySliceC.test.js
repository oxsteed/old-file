'use strict';

/**
 * Slice C (25-item Credit build, D-1567..D-1574): money in and out.
 *
 * #1 explicit Stripe methods, #2 ACH processing, #4 bank returns and
 * disputes, #5 saved methods, #13 payout security cool-down, #17/#18
 * restaurant card/bank loads and load policy, #19 private proof uploads,
 * #52 load cooling. Mock-based: no Stripe keys, no live database.
 */

const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({}),
}));
jest.mock('../services/incidentStore', () => ({
  recordIncident: jest.fn().mockResolvedValue({ persisted: true }),
}));

const cooling = require('../services/creditCompliance/creditCooling');
const methods = require('../services/stripePaymentMethodTypes');
const topupService = require('../services/oxsteedCreditTopupService');
const restaurantTopups = require('../services/restaurantTopupService');
const savedMethods = require('../services/creditPaymentMethodService');
const proofs = require('../services/foodWalletProofService');
const { ingestStripeChargeback } = require('../services/oxsteedCreditChargebackService');
const { sendNotification } = require('../services/notificationService');
const { recordIncident } = require('../services/incidentStore');

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const ENTITY = '33333333-3333-4333-8333-333333333333';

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

function fakeClient(handlers) {
  const calls = [];
  return {
    calls,
    query: jest.fn(async (sql, params) => {
      calls.push([String(sql), params]);
      for (const h of handlers) {
        if (String(sql).includes(h.match)) {
          if (h.throws) throw h.throws;
          return { rows: typeof h.rows === 'function' ? h.rows(params) : h.rows };
        }
      }
      return { rows: [] };
    }),
  };
}

const daysAgo = (n) => new Date(Date.now() - n * 86_400_000).toISOString();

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

describe('D-1573/D-1574 load cooling and payout security cool-down', () => {
  test('tiers grow with tenure, identity, KYC and a clean chargeback record', () => {
    expect(cooling.tierFromFacts({ createdAt: daysAgo(5), diditVerified: true, kycTier: 3 })).toBe('starter');
    expect(cooling.tierFromFacts({ createdAt: daysAgo(400), diditVerified: false, kycTier: 3 })).toBe('starter');
    expect(cooling.tierFromFacts({ createdAt: daysAgo(45), diditVerified: true, kycTier: 3 })).toBe('growing');
    expect(cooling.tierFromFacts({ createdAt: daysAgo(120), diditVerified: true, kycTier: 1 })).toBe('growing');
    expect(cooling.tierFromFacts({ createdAt: daysAgo(120), diditVerified: true, kycTier: 2, recentChargebacks: 1 })).toBe('growing');
    expect(cooling.tierFromFacts({ createdAt: daysAgo(120), diditVerified: true, kycTier: 2 })).toBe('established');
  });

  test('recently loaded money cannot be sent until it cools', async () => {
    const client = fakeClient([
      { match: 'FROM users', rows: [{ created_at: daysAgo(2), didit_status: 'verified' }] },
      { match: 'FROM oxsteed_credit_topups', rows: [{ n: '5000', free_at: new Date(Date.now() + 3600e3).toISOString() }] },
      { match: 'FROM oxsteed_credit_accounts', rows: [{ n: '6000' }] },
    ]);
    await expect(cooling.assertLoadCooled(client, { customerId: USER, amountCents: 2000, currencyCode: 'USD' }))
      .rejects.toMatchObject({ code: 'credit_recent_load_cooling', fields: expect.objectContaining({ movableCents: '1000' }) });
    await expect(cooling.assertLoadCooled(client, { customerId: USER, amountCents: 1000, currencyCode: 'USD' })).resolves.toBeUndefined();
  });

  test('bank loads use the longer bank window (168 h)', async () => {
    const client = fakeClient([
      { match: 'FROM users', rows: [] },
      { match: 'FROM oxsteed_credit_topups', rows: [{ n: '0', free_at: null }] },
    ]);
    await cooling.assertLoadCooled(client, { customerId: USER, amountCents: 1, currencyCode: 'USD' });
    const call = client.calls.find(([sql]) => sql.includes('FROM oxsteed_credit_topups'));
    // D-1598 (slice C): the long window covers every bank debit in the
    // Slice A method table, not just ACH.
    expect(call[0]).toContain('payment_method_type = ANY($5::text[])');
    expect(call[1][3]).toBe(168);
    expect([...call[1][4]].sort()).toEqual(
      ['acss_debit', 'au_becs_debit', 'bacs_debit', 'sepa_debit', 'us_bank_account']);
  });

  test('tier cooling hours are 72/48/24 by tier', () => {
    expect(cooling.config().coolingHours).toEqual({ starter: 72, growing: 48, established: 24 });
    expect(cooling.config().bankCoolingHours).toBe(168);
    expect(cooling.config().securityCooldownHours).toBe(24);
  });

  test('cash-out waits after a payout account is added', async () => {
    const until = new Date(Date.now() + 3600e3).toISOString();
    await expect(cooling.assertPayoutSecurityCooldown(fakeClient([{ match: 'credit_payout_destinations', rows: [{ until }] }]), { userId: USER }))
      .rejects.toMatchObject({ code: 'cashout_security_cooldown', status: 409 });
    await expect(cooling.assertPayoutSecurityCooldown(fakeClient([{ match: 'credit_payout_destinations', rows: [{ until: null }] }]), { userId: USER }))
      .resolves.toBeUndefined();
  });
});

describe('D-1567 explicit payment methods', () => {
  test('USD offers card (wallets) and US bank; other currencies card only', () => {
    expect(methods.intentMethodParams('USD')).toEqual({
      payment_method_types: ['card', 'us_bank_account'],
      payment_method_options: { us_bank_account: { verification_method: 'instant' } },
    });
    expect(methods.intentMethodParams('EUR')).toEqual({ payment_method_types: ['card', 'sepa_debit'] });
    expect(methods.intentMethodParams('EUR', 'NL')).toEqual({ payment_method_types: ['card', 'sepa_debit', 'ideal'] });
    expect(methods.paymentMethodOptionsFor('usd', { verification: 'automatic' }).us_bank_account.verification_method).toBe('automatic');
  });

  test('method type from a webhook object', () => {
    expect(methods.methodTypeFromIntent({ payment_method_types: ['card', 'us_bank_account'] }, { processing: true })).toBe('us_bank_account');
    expect(methods.methodTypeFromIntent({ payment_method_types: ['card'] })).toBe('card');
    expect(methods.methodTypeFromIntent({ payment_method_types: ['card', 'us_bank_account'], processing: { type: 'card' } }, { processing: true })).toBe('card');
  });

  test('a new top-up names its methods on the PaymentIntent', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'pi_1', client_secret: 'secret_1' });
    const getStripe = () => ({ paymentIntents: { create, retrieve: jest.fn() } });
    route([
      ...RAIL_OPEN,
      {
        match: 'INSERT INTO oxsteed_credit_topups',
        rows: (p) => [{
          id: 't1', customer_id: USER, amount_cents: '2500', currency_code: 'USD', status: 'pending',
          idempotency_key: p[3], stripe_payment_intent_id: null, expires_at: new Date().toISOString(),
          saved_payment_method_id: null, payment_method_type: null,
        }],
      },
      { match: 'FROM oxsteed_credit_topups WHERE id = $1', rows: [{ id: 't1', customer_id: USER, amount_cents: '2500', currency_code: 'USD', status: 'pending', stripe_payment_intent_id: 'pi_1' }] },
    ]);
    const result = await topupService.createTopup({
      customerId: USER, amountCents: 2500, currencyCode: 'USD', idempotencyKey: 'k-1', getStripe,
    });
    expect(result.clientSecret).toBe('secret_1');
    expect(result.confirmedServerSide).toBe(false);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        payment_method_types: ['card', 'us_bank_account'],
        payment_method_options: { us_bank_account: { verification_method: 'instant' } },
      }),
      expect.anything(),
    );
  });
});

describe('D-1568/D-1569 bank debit processing and returns (Credit top-ups)', () => {
  test('payment_intent.processing moves a pending top-up to processing', async () => {
    route([{ match: "SET status = 'processing'", rows: [{ id: 't1', customer_id: USER }] }]);
    const handled = await topupService.applyCreditTopupWebhookEvent({
      type: 'payment_intent.processing',
      object: { id: 'pi_1', metadata: { oxsteed_credit_topup_id: 't1' }, payment_method_types: ['card', 'us_bank_account'] },
    });
    expect(handled).toBe(true);
    const update = mockQuery.mock.calls.find(([sql]) => String(sql).includes("SET status = 'processing'"));
    expect(update[1]).toEqual(['pi_1', 'us_bank_account']);
    expect(String(update[0])).toContain("status = 'pending'");
  });

  test('a failure after processing is a bank return: failed, audited and the member is told', async () => {
    route([
      { match: 'FROM oxsteed_credit_topups WHERE stripe_payment_intent_id', rows: [{ id: 't1', status: 'processing', customer_id: USER, amount_cents: '2500', currency_code: 'USD' }] },
    ]);
    await topupService.applyCreditTopupWebhookEvent({
      type: 'payment_intent.payment_failed',
      object: { id: 'pi_1', metadata: { oxsteed_credit_topup_id: 't1' }, last_payment_error: { code: 'insufficient_funds' } },
    });
    const update = mockQuery.mock.calls.find(([sql]) => String(sql).includes("SET status = 'failed', failure_code"));
    expect(update[1]).toEqual(['t1', 'insufficient_funds']);
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes("'credit.topup.bank_returned'"))).toBe(true);
    expect(sendNotification).toHaveBeenCalledWith(expect.objectContaining({ userId: USER, type: 'payment_failed' }));
  });

  test('a card decline on a pending top-up fails quietly (no bank-return notice)', async () => {
    route([
      { match: 'FROM oxsteed_credit_topups WHERE stripe_payment_intent_id', rows: [{ id: 't2', status: 'pending', customer_id: USER, amount_cents: '2500', currency_code: 'USD' }] },
    ]);
    await topupService.applyCreditTopupWebhookEvent({
      type: 'payment_intent.payment_failed',
      object: { id: 'pi_2', metadata: { oxsteed_credit_topup_id: 't2' } },
    });
    expect(sendNotification).not.toHaveBeenCalled();
  });

  test('a dispute against a top-up PaymentIntent flows through ingestStripeChargeback', async () => {
    route([
      ...RAIL_OPEN,
      { match: 'FROM oxsteed_credit_topups', rows: [{ id: 't1', customer_id: USER, journal_transaction_id: null, stripe_payment_intent_id: 'pi_9', amount_cents: '2500', currency_code: 'USD', status: 'completed' }] },
    ]);
    const result = await ingestStripeChargeback({
      eventType: 'charge.dispute.created',
      dispute: { id: 'dp_1', status: 'needs_response', amount: 2500, reason: 'fraudulent', payment_intent: 'pi_9' },
    });
    // No journal transaction exists for the top-up, so ingestion records
    // the unlinked incident instead of opening a dispute on nothing.
    expect(result).toEqual({ outcome: 'unlinked' });
    expect(recordIncident).toHaveBeenCalledWith(expect.objectContaining({ type: 'oxsteed_credit_chargeback_unlinked' }));
  });

  test('a dispute that is not a credit top-up is ignored without touching the rail', async () => {
    route([
      { match: 'FROM oxsteed_credit_topups', rows: [] },
    ]);
    const result = await ingestStripeChargeback({
      eventType: 'charge.dispute.created',
      dispute: { id: 'dp_2', status: 'needs_response', amount: 100, payment_intent: 'pi_other' },
    });
    expect(result).toEqual({ outcome: 'ignored', reason: 'not_a_credit_topup' });
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('FROM feature_flags'))).toBe(false);
  });
});

describe('D-1568/D-1571 restaurant top-ups', () => {
  test('processing and returns', async () => {
    route([{ match: "SET status = 'processing'", rows: [{ id: 'r1' }] }]);
    await restaurantTopups.applyRestaurantTopupWebhookEvent({
      type: 'payment_intent.processing',
      object: { id: 'pi_r', metadata: { restaurant_topup_id: 'r1' }, payment_method_types: ['card', 'us_bank_account'] },
    });
    expect(mockQuery.mock.calls.some(([sql]) => String(sql).includes('UPDATE restaurant_topups') && String(sql).includes("'processing'"))).toBe(true);

    mockQuery.mockReset();
    route([{ match: 'SELECT id, status FROM restaurant_topups', rows: [{ id: 'r1', status: 'processing' }] }]);
    const result = await restaurantTopups.failRestaurantTopupFromWebhook({ paymentIntentId: 'pi_r' });
    expect(result).toEqual({ outcome: 'failed', bankReturned: true });
  });

  test('load policy rules', () => {
    expect(restaurantTopups.normalizeLoadPolicy('BOTH')).toBe('both');
    expect(restaurantTopups.normalizeLoadPolicy('cash')).toBeNull();
    expect(restaurantTopups.policyAllowsCard('manual')).toBe(false);
    expect(restaurantTopups.policyAllowsCard('card')).toBe(true);
    expect(restaurantTopups.policyAllowsManual('card')).toBe(false);
    expect(restaurantTopups.policyAllowsManual('both')).toBe(true);
  });

  test('card checkout needs approved eligibility before it can be chosen', async () => {
    route([
      { match: 'FROM food_restaurants WHERE id = $1 FOR UPDATE', rows: [{ id: 7, business_id: 9, credit_load_policy: 'manual' }] },
      { match: 'restaurant_topup_eligibility', rows: [] },
    ]);
    await expect(restaurantTopups.setLoadPolicy({ restaurantId: 7, actorUserId: USER, policy: 'both' }))
      .rejects.toMatchObject({ code: 'restaurant_topup_not_eligible' });
    await expect(restaurantTopups.setLoadPolicy({ restaurantId: 7, actorUserId: USER, policy: 'nope' }))
      .rejects.toMatchObject({ code: 'restaurant_load_policy_invalid' });
  });

  test('a policy change is written and audited', async () => {
    route([
      { match: 'FROM food_restaurants WHERE id = $1 FOR UPDATE', rows: [{ id: 7, business_id: 9, credit_load_policy: 'manual' }] },
      { match: 'restaurant_topup_eligibility', rows: [{ restaurant_id: 7, status: 'approved' }] },
      { match: 'INSERT INTO food_customer_wallet_operator_audit_events', rows: [{ id: 1 }] },
    ]);
    const result = await restaurantTopups.setLoadPolicy({ restaurantId: 7, actorUserId: USER, policy: 'card' });
    expect(result).toEqual({ restaurantId: '7', loadPolicy: 'card', changed: true });
    const audit = mockQuery.mock.calls.find(([sql]) => String(sql).includes('food_customer_wallet_operator_audit_events'));
    expect(audit[1]).toContain('credit_load_policy_changed');
  });
});

describe('D-1570 saved payment methods', () => {
  function stripeWith(intent, pm = { id: 'pm_1', type: 'card', card: { brand: 'visa', last4: '4242', exp_month: 1, exp_year: 2030 } }) {
    return () => ({
      customers: { create: jest.fn().mockResolvedValue({ id: 'cus_1' }) },
      setupIntents: { retrieve: jest.fn().mockResolvedValue(intent), create: jest.fn().mockResolvedValue({ id: 'seti_1', client_secret: 'seti_1_secret' }) },
      paymentMethods: { retrieve: jest.fn().mockResolvedValue(pm), detach: jest.fn().mockResolvedValue({}) },
    });
  }

  test('a SetupIntent that belongs to someone else is not found', async () => {
    route([{ match: 'FROM credit_stripe_customers', rows: [{ stripe_customer_id: 'cus_1' }] }]);
    const getStripe = stripeWith({ id: 'seti_1', customer: 'cus_other', status: 'succeeded', metadata: { oxsteed_user_id: OTHER } });
    await expect(savedMethods.confirmSetupIntent(USER, 'seti_1', { getStripe })).rejects.toMatchObject({ code: 'credit_setup_not_found' });
  });

  test('a succeeded SetupIntent saves display data only', async () => {
    route([
      { match: 'FROM credit_stripe_customers', rows: [{ stripe_customer_id: 'cus_1' }] },
      { match: 'INSERT INTO credit_saved_payment_methods', rows: (p) => [{ id: 5, method_type: p[3], brand: p[4], last4: p[5], exp_month: p[7], exp_year: p[8], created_at: 'now' }] },
    ]);
    const getStripe = stripeWith({ id: 'seti_1', customer: 'cus_1', status: 'succeeded', payment_method: 'pm_1', metadata: { oxsteed_user_id: USER } });
    const method = await savedMethods.confirmSetupIntent(USER, 'seti_1', { getStripe });
    expect(method).toMatchObject({ id: '5', type: 'card', brand: 'visa', last4: '4242' });
  });

  test('setup is refused once five methods are saved', async () => {
    route([{ match: 'COUNT(*)::int AS n FROM credit_saved_payment_methods', rows: [{ n: 5 }] }]);
    await expect(savedMethods.createSetupIntent(USER, { currency: 'USD', getStripe: stripeWith({}) })).rejects.toMatchObject({ code: 'credit_saved_methods_full' });
  });

  test('removing another member\'s method is not found', async () => {
    route([{ match: 'UPDATE credit_saved_payment_methods SET removed_at', rows: [] }]);
    await expect(savedMethods.removeMethod(USER, '9', { getStripe: stripeWith({}) })).rejects.toMatchObject({ code: 'credit_saved_method_not_found' });
  });

  test('a saved bank method is charged server-side with its mandate', async () => {
    const create = jest.fn().mockResolvedValue({ id: 'pi_2', client_secret: 'secret_2' });
    const getStripe = () => ({ paymentIntents: { create, retrieve: jest.fn() } });
    route([
      ...RAIL_OPEN,
      { match: 'FROM credit_saved_payment_methods', rows: [{ id: 5, user_id: USER, stripe_customer_id: 'cus_1', stripe_payment_method_id: 'pm_bank', method_type: 'us_bank_account', stripe_mandate_id: 'mand_1' }] },
      {
        match: 'INSERT INTO oxsteed_credit_topups',
        rows: (p) => [{
          id: 't2', customer_id: USER, amount_cents: '5000', currency_code: 'USD', status: 'pending',
          idempotency_key: p[3], stripe_payment_intent_id: null, expires_at: new Date().toISOString(),
          saved_payment_method_id: p[9], payment_method_type: p[10],
        }],
      },
      { match: 'FROM oxsteed_credit_topups WHERE id = $1', rows: [{ id: 't2', customer_id: USER, amount_cents: '5000', currency_code: 'USD', status: 'pending', stripe_payment_intent_id: 'pi_2' }] },
    ]);
    const result = await topupService.createTopup({
      customerId: USER, amountCents: 5000, currencyCode: 'USD', idempotencyKey: 'k-2',
      savedPaymentMethodId: '5', returnUrl: 'https://oxsteed.com/oxsteed-credit?topup_return=1', getStripe,
    });
    expect(result.confirmedServerSide).toBe(true);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        customer: 'cus_1',
        payment_method: 'pm_bank',
        payment_method_types: ['us_bank_account'],
        mandate: 'mand_1',
        confirm: true,
      }),
      expect.anything(),
    );
  });
});

describe('D-1572 private proof uploads', () => {
  test('only images and PDFs up to 10 MB', () => {
    expect(() => proofs.assertProofFile(null)).toThrow();
    expect(() => proofs.assertProofFile({ buffer: Buffer.from('x'), size: 1, mimetype: 'text/html', originalname: 'a.html' })).toThrow();
    expect(() => proofs.assertProofFile({ buffer: Buffer.alloc(11 * 1024 * 1024), size: 11 * 1024 * 1024, mimetype: 'image/png', originalname: 'a.png' })).toThrow();
    expect(proofs.assertProofFile({ buffer: Buffer.from('x'), size: 1, mimetype: 'image/png', detectedMime: 'image/png', originalname: 'r.png' })).toBe('image/png');
  });

  test('a proof can only be used by its owner at its restaurant', async () => {
    await expect(proofs.assertClaimableProof(fakeClient([]), { proofId: 'not-a-uuid', customerId: USER, restaurantId: 7 }))
      .rejects.toMatchObject({ code: 'proof_upload_not_found' });
    await expect(proofs.assertClaimableProof(fakeClient([{ match: 'food_wallet_load_proofs', rows: [] }]), { proofId: ENTITY, customerId: USER, restaurantId: 7 }))
      .rejects.toMatchObject({ code: 'proof_upload_not_found' });
  });

  test('a proof already bound to another request cannot be reused', async () => {
    const client = { query: jest.fn().mockResolvedValue({ rowCount: 0 }) };
    await expect(proofs.bindProofToRequest(client, { proofId: ENTITY, requestId: 3 })).rejects.toMatchObject({ code: 'proof_upload_in_use' });
  });
});
