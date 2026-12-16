'use strict';

const { mockQuery, resetMocks } = require('./setup');
const { currentConsentRows } = require('./helpers/currentConsents');
const { routeQueries } = require('./helpers/sqlRouter');

jest.mock('../utils/feeCalculator', () => {
  const actual = jest.requireActual('../utils/feeCalculator');
  return {
    calculateTier3Fees: jest.fn().mockReturnValue({
      application_fee_cents: 710,
      platform_fee_cents:    710,
    }),
    // P2-6-F09: the controller funds referral discounts from the platform
    // fee via this helper; exercise the real implementation here.
    applyPlatformFundedDiscount: actual.applyPlatformFundedDiscount,
  };
});

// Exercise controller retries without spending the shared five-link daily quota.
// Production limiter behavior remains covered by its dedicated middleware tests.
jest.mock('../middleware/rateLimiter', () => ({
  ...jest.requireActual('../middleware/rateLimiter'),
  connectAccountLimiter: (_req, _res, next) => next(),
}));

const express = require('express');
const request = require('supertest');
const jwt     = require('jsonwebtoken');

const paymentRoutes = require('../routes/payments');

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

// Domain 6 enforce contract (ACCESS_HELPER_ENFORCEMENT=enforce): POST
// /connect runs requireHelperSetupCapability, which calls
// accessService.can() -> loadFacts (users, access_grants, businesses)
// before the handler. The fixture user holds an active
// helper.offer_services grant with the provenance the legacy backfill
// writes (services/access/legacyMapping.js), so the gate passes and these
// tests keep proving Connect onboarding, not access. (The grant is
// capability-based: users.role is deliberately not an input to the resolver,
// so a customer-role fixture user can hold it.)
const ACCESS_GRANT = {
  id: 1, capability: 'helper.offer_services', subject_type: 'self', subject_id: null,
  status: 'active', expires_at: null, provenance: 'legacy_backfill', version: 1,
};

// Auth lookup + gate facts, then the handler's own mock sequence. Use for
// gated routes only (POST /connect); the other payment routes have no
// helper gate and keep plain mockAuth.
function mockGatedAuth(...extras) {
  mockGatedAuthAs(MOCK_AUTH_USER, ...extras);
}

// Same chain as mockGatedAuth but the gate evaluates `user`: used for the
// G-1 carve-out test, where the fixture must be activation_incomplete.
function mockGatedAuthAs(user, ...extras) {
  mockQuery.mockResolvedValueOnce({ rows: [user] });
  mockQuery.mockResolvedValueOnce({ rows: [user] }); // loadFacts users
  mockQuery.mockResolvedValueOnce({ rows: [ACCESS_GRANT] }); // loadFacts access_grants
  mockQuery.mockResolvedValueOnce({ rows: [] }); // loadFacts businesses
  mockQuery.mockResolvedValueOnce({ rows: [] }); // loadFacts restaurant locations
  mockQuery.mockResolvedValueOnce({ rows: [user] }); // activation evidence
  mockQuery.mockResolvedValueOnce({ rows: [] }); // active restaurants
  mockQuery.mockResolvedValueOnce({ rows: [] }); // launched franchises
  mockQuery.mockResolvedValueOnce({ rows: [] }); // lender_profiles (activation evidence)
  extras.forEach(e => mockQuery.mockResolvedValueOnce(e));
}

function mockPaymentAuth(...extras) {
  mockAuth({ rows: currentConsentRows() }, ...extras);
}

// Pull the stripe mock instance for asserting calls
const stripe = require('stripe')();
const paymentController = require('../controllers/paymentController');

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  // The Connect status TTL cache is module-level; reset it so tests stay isolated.
  paymentController._clearConnectAccountStatusCache();
});

// ── POST /api/payments/intent ─────────────────────────────────────────────────
describe('POST /api/payments/intent', () => {
  test('returns 400 when job_id is missing', async () => {
    mockPaymentAuth();
    const res = await auth(request(buildApp()).post('/api/payments/intent').send({}));
    expect(res.status).toBe(400);
    expect(res.body.fields).toHaveProperty('job_id');
  });

  test('returns 404 when job does not exist', async () => {
    mockPaymentAuth({ rows: [] });
    const res = await auth(
      request(buildApp()).post('/api/payments/intent').send({ job_id: 999 })
    );
    expect(res.status).toBe(404);
  });

  test('returns 403 when user is not the job owner', async () => {
    mockPaymentAuth({ rows: [{ id: 10, client_id: 99, job_value: 100, assigned_helper_id: 2 }] });
    const res = await auth(
      request(buildApp()).post('/api/payments/intent').send({ job_id: 10 })
    );
    expect(res.status).toBe(403);
  });

  test('returns 400 when no agreed price set', async () => {
    mockPaymentAuth({ rows: [{ id: 10, client_id: 1, job_value: null, assigned_helper_id: 2 }] });
    const res = await auth(
      request(buildApp()).post('/api/payments/intent').send({ job_id: 10 })
    );
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/price/i);
  });

  test('returns 400 when helper payment account not ready', async () => {
    mockPaymentAuth(
      { rows: [{ id: 10, client_id: 1, job_value: 100, assigned_helper_id: 2 }] }, // job
      { rows: [{ stripe_account_id: 'acct_x', charges_enabled: false }] }           // connect
    );
    const res = await auth(
      request(buildApp()).post('/api/payments/intent').send({ job_id: 10 })
    );
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/not ready/i);
  });

  test('reuses cached connect status within TTL instead of a live retrieve per intent', async () => {
    stripe.accounts.retrieve.mockResolvedValue({
      id: 'acct_x', charges_enabled: true, payouts_enabled: true, details_submitted: true,
    });
    stripe.paymentIntents.create.mockResolvedValue({ id: 'pi_cached', client_secret: 'secret_cached' });
    const jobRow = { rows: [{ id: 10, client_id: 1, job_value: 100, assigned_helper_id: 2, title: 'Job' }] };
    const connectRow = { rows: [{ stripe_account_id: 'acct_x', charges_enabled: true, payouts_enabled: true, onboarding_complete: true }] };
    const txTail = [
      { rows: [] },                 // advisory lock
      jobRow,                       // job FOR UPDATE (fix round 7 gate)
      { rows: [{ t: null }] },      // pending-leg table check
      { rows: [{ balance_cents: 0 }] }, // customer credit balance
      { rows: [{ t: null }] },      // allocations table check (net bind)
      { rows: [] },                 // existing payment check
      { rows: [{ attempt_count: 0 }] }, // payment attempt count
      { rows: [{ id: 1 }] },        // INSERT payment RETURNING id
    ];
    // First intent: live retrieve populates the TTL cache.
    mockPaymentAuth(jobRow, connectRow, { rowCount: 0 }, ...txTail);
    const first = await auth(request(buildApp()).post('/api/payments/intent').send({ job_id: 10 }));
    expect(first.status).toBe(200);
    expect(stripe.accounts.retrieve).toHaveBeenCalledTimes(1);
    // Second intent: served from cache, no live retrieve and no status-sync writes.
    mockPaymentAuth(jobRow, connectRow, ...txTail);
    const second = await auth(request(buildApp()).post('/api/payments/intent').send({ job_id: 10 }));
    expect(second.status).toBe(200);
    expect(stripe.accounts.retrieve).toHaveBeenCalledTimes(1);
    expect(mockQuery.mock.calls.filter(([sql]) => sql.includes('UPDATE connect_accounts'))).toHaveLength(0);
  });

  test('creates payment intent and returns client_secret', async () => {
    stripe.accounts.retrieve.mockResolvedValueOnce({
      id: 'acct_x', charges_enabled: true, payouts_enabled: true, details_submitted: true,
    });
    stripe.paymentIntents.create.mockResolvedValueOnce({
      id: 'pi_test123',
      client_secret: 'pi_test123_secret_abc',
    });
    mockPaymentAuth(
      { rows: [{ id: 10, client_id: 1, job_value: 100, assigned_helper_id: 2, title: 'Job' }] }, // job
      { rows: [{ stripe_account_id: 'acct_x', charges_enabled: true, payouts_enabled: true, onboarding_complete: true }] }, // connect
      { rowCount: 0 },                                                                             // sync helper_profiles from connect_accounts
      { rows: [] },                                                                                // advisory lock
      { rows: [{ id: 10, client_id: 1, job_value: 100, assigned_helper_id: 2, title: 'Job' }] }, // job FOR UPDATE
      { rows: [{ t: null }] }, // pending-leg table check
{ rows: [{ balance_cents: 0 }] },                                                           // customer credit balance
      { rows: [{ t: null }] }, // allocations table check (net bind)
      { rows: [] },                                                                                // existing payment check
      { rows: [{ attempt_count: 0 }] },                                                           // payment attempt count
      { rows: [{ id: 1 }] }                                                                          // INSERT payment RETURNING id
    );
    const res = await auth(
      request(buildApp()).post('/api/payments/intent').send({ job_id: 10 })
    );
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('client_secret');
    expect(res.body).toHaveProperty('payment_intent_id', 'pi_test123');
    expect(stripe.paymentIntents.create.mock.calls[0][0].receipt_email).toBe('c@test.com');
  });

  test('fails closed and cancels when Stripe returns an unusable payment intent', async () => {
    stripe.accounts.retrieve.mockResolvedValueOnce({
      id: 'acct_x', charges_enabled: true, payouts_enabled: true, details_submitted: true,
    });
    stripe.paymentIntents.create.mockResolvedValueOnce({ id: 'pi_missing_secret', client_secret: null });
    stripe.paymentIntents.cancel = jest.fn().mockResolvedValueOnce({ id: 'pi_missing_secret', status: 'canceled' });
    mockPaymentAuth(
      { rows: [{ id: 12, client_id: 1, job_value: 100, assigned_helper_id: 2, title: 'Job' }] },
      { rows: [{ stripe_account_id: 'acct_x', charges_enabled: true, payouts_enabled: true, onboarding_complete: true }] },
      { rowCount: 0 },
      { rows: [] },
      { rows: [{ id: 12, client_id: 1, job_value: 100, assigned_helper_id: 2, title: 'Job' }] },
      { rows: [{ t: null }] },
      { rows: [{ balance_cents: 0 }] },
      { rows: [{ t: null }] },
      { rows: [] },
      { rows: [{ attempt_count: 0 }] },
    );

    const res = await auth(request(buildApp()).post('/api/payments/intent').send({ job_id: 12 }));
    expect(res.status).toBe(502);
    expect(res.body.code).toBe('payment_intent_unavailable');
    expect(stripe.paymentIntents.cancel).toHaveBeenCalledWith('pi_missing_secret', expect.anything());
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO payments/.test(sql))).toBe(false);
  });

  test('retires a pending replay when the existing intent has no client secret', async () => {
    stripe.accounts.retrieve.mockResolvedValueOnce({
      id: 'acct_x', charges_enabled: true, payouts_enabled: true, details_submitted: true,
    });
    stripe.paymentIntents.retrieve.mockResolvedValueOnce({ id: 'pi_replay_bad', status: 'requires_payment_method', client_secret: null });
    stripe.paymentIntents.cancel = jest.fn().mockResolvedValueOnce({ id: 'pi_replay_bad', status: 'canceled' });
    mockPaymentAuth(
      { rows: [{ id: 13, client_id: 1, job_value: 100, assigned_helper_id: 2, title: 'Job' }] },
      { rows: [{ stripe_account_id: 'acct_x', charges_enabled: true, payouts_enabled: true, onboarding_complete: true }] },
      { rowCount: 0 },
      { rows: [] },
      { rows: [{ id: 13, client_id: 1, job_value: 100, assigned_helper_id: 2, title: 'Job' }] },
      { rows: [{ t: null }] },
      { rows: [{ balance_cents: 0 }] },
      { rows: [{ t: null }] },
      { rows: [{ id: 7, status: 'pending', stripe_payment_intent_id: 'pi_replay_bad', stripe_account_id: 'acct_x', charge_model: 'direct' }] },
      { rows: [] },
    );

    const res = await auth(request(buildApp()).post('/api/payments/intent').send({ job_id: 13 }));
    expect(res.status).toBe(502);
    expect(res.body.code).toBe('payment_intent_unavailable');
    expect(stripe.paymentIntents.cancel).toHaveBeenCalledWith('pi_replay_bad', expect.objectContaining({ stripeAccount: 'acct_x' }));
    expect(mockQuery.mock.calls.some(([sql]) => /UPDATE payments SET status = 'failed'/.test(sql))).toBe(true);
    expect(stripe.paymentIntents.create).not.toHaveBeenCalled();
  });

  test('P2-6-F09: referral discount is funded by the platform fee, not the helper', async () => {
    stripe.accounts.retrieve.mockResolvedValueOnce({
      id: 'acct_x', charges_enabled: true, payouts_enabled: true, details_submitted: true,
    });
    stripe.paymentIntents.create.mockResolvedValueOnce({
      id: 'pi_discount',
      client_secret: 'secret_discount',
    });
    mockPaymentAuth(
      { rows: [{ id: 11, client_id: 1, job_value: 100, assigned_helper_id: 2, title: 'Job' }] },
      { rows: [{ stripe_account_id: 'acct_x', charges_enabled: true, payouts_enabled: true, onboarding_complete: true }] },
      { rowCount: 0 },
      { rows: [] },                 // advisory lock
      { rows: [{ id: 10, client_id: 1, job_value: 100, assigned_helper_id: 2, title: 'Job' }] }, // job FOR UPDATE
      { rows: [{ t: null }] }, // pending-leg table check
{ rows: [{ balance_cents: 500 }] }, // $5 referral credit
      { rows: [{ t: null }] }, // allocations table check (net bind)
      { rows: [] },                 // existing payment check
      { rows: [{ attempt_count: 0 }] },
      { rows: [{ id: 2 }] }
    );
    const res = await auth(
      request(buildApp()).post('/api/payments/intent').send({ job_id: 11 })
    );
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('applied_credit_cents', 500);
    const createArgs = stripe.paymentIntents.create.mock.calls[0][0];
    // Customer charged $95; the $7.10 mocked fee minus the $5 discount = $2.10 application fee.
    expect(createArgs.amount).toBe(9500);
    expect(createArgs.application_fee_amount).toBe(210);
    expect(createArgs.metadata.platform_fee_cents).toBe('210');
    expect(createArgs.metadata.gross_platform_fee_cents).toBe('710');
  });
});

// ── POST /api/payments/capture ────────────────────────────────────────────────
describe('POST /api/payments/capture', () => {
  test('returns 400 when job is not completed', async () => {
    mockPaymentAuth({ rows: [{ id: 10, status: 'published' }] });
    const res = await auth(
      request(buildApp()).post('/api/payments/capture').send({ job_id: 10 })
    );
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/completed/i);
  });

  test('returns 404 when no authorized payment found', async () => {
    mockPaymentAuth(
      { rows: [{ id: 10, status: 'completed', assigned_helper_id: 2, title: 'Job', client_id: 1 }] },
      { rows: [] } // no payment
    );
    const res = await auth(
      request(buildApp()).post('/api/payments/capture').send({ job_id: 10 })
    );
    expect(res.status).toBe(404);
  });

  // Fix round 8: capture re-reads the payment FOR UPDATE and
  // refuses refunded holds / refund attempts before Stripe, and
  // the guarded capture UPDATE must match one row. Route by SQL
  // so the lock and refund-attempt queries get faithful answers
  // (the attempt table exists, migration 597, with no attempts)
  // instead of shifting a blind once-queue. The API-layer dispute
  // check (status IN (...)) and the capture service's fresh check
  // (status = ANY(...), P3-1-F08) are distinct queries.
  function mockCaptureRoutes({ serviceDisputeRows = [] } = {}) {
    const authorizedPayment = {
      id: 5, job_id: 10, amount: 100, currency: 'usd',
      stripe_payment_intent_id: 'pi_test123', stripe_account_id: 'acct_x',
      destination_account_id: null, status: 'authorized',
      charge_model: 'direct', capture_amount_cents: null,
      pending_increase_cents: 0, refunded_amount: 0,
      payment_hold_status: null, metadata: {},
    };
    return routeQueries(mockQuery, [
      [/FROM users u/, { rows: [MOCK_AUTH_USER] }],
      [/FROM user_consents/, { rows: currentConsentRows() }],
      [/SELECT \* FROM jobs WHERE id = \$1/,
        { rows: [{ id: 10, status: 'completed', assigned_helper_id: 2, title: 'Fence repair', client_id: 1 }] }],
      [/SELECT \* FROM payments WHERE job_id = \$1 AND status IN/,
        { rows: [authorizedPayment] }], // payment (controller, FOR UPDATE)
      [/FROM disputes WHERE job_id = \$1 AND status IN/, { rows: [] }], // API layer
      [/SELECT id, job_id FROM payments WHERE id = \$1/,
        { rows: [{ id: 5, job_id: 10 }] }], // capture pre-read (lock ordering)
      [/SELECT \* FROM payments WHERE id = \$1 FOR UPDATE/,
        { rows: [authorizedPayment] }], // locked fresh row (fix round 8)
      [/to_regclass\('payment_refund_attempts'\)/,
        { rows: [{ t: 'payment_refund_attempts' }] }],
      [/FROM payment_refund_attempts/, { rows: [] }],
      [/FROM disputes WHERE job_id = \$1 AND status = ANY/,
        { rows: serviceDisputeRows }], // fresh check before Stripe (P3-1-F08)
      [/UPDATE payments\s+SET status = \$1/, { rows: [], rowCount: 1 }],
      [/UPDATE jobs SET payout_status/, { rows: [], rowCount: 1 }],
      [/INSERT INTO admin_audit_log/, { rows: [], rowCount: 1 }],
    ]);
  }

  test('captures payment synchronously and returns 200 by default', async () => {
    stripe.paymentIntents.capture.mockResolvedValueOnce({
      charges: { data: [{ id: 'ch_test1' }] },
      amount_received: 10000,
    });
    const calls = mockCaptureRoutes();
    const res = await auth(
      request(buildApp()).post('/api/payments/capture').send({ job_id: 10 })
    );
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('captured');
    expect(res.body.payment_id).toBe(5);
    expect(res.body.job_id).toBe(10);
    expect(stripe.paymentIntents.capture).toHaveBeenCalled();
    // The refund gate ran on the locked row before Stripe: lock
    // read precedes the refund-attempt check, which precedes the
    // guarded capture UPDATE.
    const lockIdx = calls.findIndex(c => /SELECT \* FROM payments WHERE id = \$1 FOR UPDATE/.test(c.sql));
    const attemptIdx = calls.findIndex(c => /FROM payment_refund_attempts/.test(c.sql));
    const updateIdx = calls.findIndex(c => /UPDATE payments\s+SET status = \$1/.test(c.sql));
    expect(lockIdx).toBeGreaterThanOrEqual(0);
    expect(attemptIdx).toBeGreaterThan(lockIdx);
    expect(updateIdx).toBeGreaterThan(attemptIdx);
  });

  test('queues capture and returns 202 when PAYMENT_CAPTURE_ASYNC=true and a worker process runs', async () => {
    process.env.PAYMENT_CAPTURE_ASYNC = 'true';
    process.env.DEDICATED_WORKER_PROCESS = 'true';
    mockPaymentAuth(
      { rows: [{ id: 10, status: 'completed', assigned_helper_id: 2, title: 'Fence repair', client_id: 1 }] },
      { rows: [] }, // BEGIN (tx)
      { rows: [{ id: 5, stripe_payment_intent_id: 'pi_test123', stripe_account_id: 'acct_x', amount: 100, status: 'authorized' }] },
      { rows: [] },
      { rows: [] }, // COMMIT (tx)
    );
    const res = await auth(
      request(buildApp()).post('/api/payments/capture').send({ job_id: 10 })
    );
    expect(res.status).toBe(202);
    expect(res.body.status).toBe('processing');
    delete process.env.PAYMENT_CAPTURE_ASYNC;
    delete process.env.DEDICATED_WORKER_PROCESS;
  });

  test('blocks capture when a dispute opens after the API-layer check (P3-1-F08)', async () => {
    // API-layer check sees no dispute; the capture service's
    // fresh check (after the fix-round-8 locked re-read of a
    // legitimate authorized hold) sees the one opened in the
    // gap, so the dispute error surfaces, not a hold-state error.
    mockCaptureRoutes({ serviceDisputeRows: [{ id: 9 }] });
    const res = await auth(
      request(buildApp()).post('/api/payments/capture').send({ job_id: 10 })
    );
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('dispute_open');
    expect(stripe.paymentIntents.capture).not.toHaveBeenCalled();
  });
});

// ── GET /api/payments/me ──────────────────────────────────────────────────────
describe('GET /api/payments/me', () => {
  test('returns user payment history', async () => {
    mockPaymentAuth({ rows: [{ id: 5, amount: 100, status: 'captured' }] });
    const res = await auth(request(buildApp()).get('/api/payments/me'));
    expect(res.status).toBe(200);
  });
});

// ── GET /api/payments/connect/status ─────────────────────────────────────────
describe('GET /api/payments/connect/status', () => {
  test('returns connected:false when no account', async () => {
    mockAuth({ rows: [] });
    const res = await auth(request(buildApp()).get('/api/payments/connect/status'));
    expect(res.status).toBe(200);
    expect(res.body.connected).toBe(false);
  });

  test('returns connected:true when account exists', async () => {
    mockAuth({ rows: [{ stripe_account_id: 'acct_x', onboarding_complete: true }] });
    const res = await auth(request(buildApp()).get('/api/payments/connect/status'));
    expect(res.status).toBe(200);
    expect(res.body.connected).toBe(true);
    expect(res.body.stripe_account_id).toBe('acct_x');
  });

  test('refreshes connect status from Stripe before responding', async () => {
    stripe.accounts.retrieve.mockResolvedValueOnce({
      id: 'acct_x',
      charges_enabled: true,
      payouts_enabled: true,
      details_submitted: true,
      requirements: { currently_due: [] },
      country: 'US',
      default_currency: 'usd',
    });

    mockAuth(
      { rows: [{ user_id: 1, stripe_account_id: 'acct_x', charges_enabled: false, payouts_enabled: false, onboarding_complete: false }] },
      { rows: [] }, // UPDATE connect_accounts
      { rowCount: 0 }, // sync helper_profiles from connect_accounts
    );

    const res = await auth(request(buildApp()).get('/api/payments/connect/status'));

    expect(res.status).toBe(200);
    expect(res.body.connected).toBe(true);
    expect(res.body.charges_enabled).toBe(true);
    expect(res.body.onboarding_complete).toBe(true);
    expect(mockQuery.mock.calls[2][0]).toContain('UPDATE connect_accounts');
    expect(mockQuery.mock.calls[2][1]).toEqual([1, true, true, true, 'acct_x']);
    expect(res.body.stripe_connect_payouts_ready).toBe(true);
  });

  test('does not present cached readiness as verified during a Stripe outage', async () => {
    stripe.accounts.retrieve.mockRejectedValueOnce(new Error('provider unavailable'));
    mockAuth({ rows: [{ stripe_account_id: 'acct_x', charges_enabled: true, payouts_enabled: true, onboarding_complete: true }] });
    const res = await auth(request(buildApp()).get('/api/payments/connect/status'));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ connected: true, status_verified: false, status_unavailable: true,
      stripe_connect_ready: false, stripe_connect_payouts_ready: false, last_known_charges_enabled: true });
    expect(mockQuery.mock.calls.some(([sql]) => sql.includes('UPDATE connect_accounts'))).toBe(false);
  });
});

describe('POST /api/payments/connect', () => {
  // G-1 carve-out: the fixture user is activation_incomplete (identity
  // not verified, so identity_verified is missing; terms are satisfied and
  // payout_setup is no longer an activation requirement). The Connect
  // onboarding route must still succeed, or the helper could never
  // complete payout setup: no circular gate.
  test('succeeds while activation is incomplete (no circular gate)', async () => {
    stripe.accounts.create.mockResolvedValueOnce({ id: 'acct_new' });
    stripe.accountLinks.create.mockResolvedValueOnce({ url: 'https://stripe.test/onboard' });
    mockGatedAuthAs(
      { ...MOCK_AUTH_USER, id_verified: false, identity_verified: false, didit_status: 'pending' },
      { rows: [] }, // existing connect account lookup
      { rows: [{ stripe_account_id: 'acct_new' }] }, // persisted account
    );

    const res = await auth(request(buildApp()).post('/api/payments/connect'));

    expect(res.status).toBe(200);
    expect(res.body.url).toBe('https://stripe.test/onboard');
  });

  test('creates an onboarding link using APP_URL fallback when CLIENT_URL is absent', async () => {
    const prevAppUrl = process.env.APP_URL;
    const prevClientUrl = process.env.CLIENT_URL;
    try {
      process.env.APP_URL = 'https://oxsteed.com';
      delete process.env.CLIENT_URL;

      stripe.accounts.create.mockResolvedValueOnce({ id: 'acct_new' });
      stripe.accountLinks.create.mockResolvedValueOnce({ url: 'https://stripe.test/onboard' });

      mockGatedAuth(
        { rows: [] }, // existing connect account lookup
        { rows: [{ stripe_account_id: 'acct_new' }] }, // persisted account
      );

      const res = await auth(request(buildApp()).post('/api/payments/connect'));

      expect(res.status).toBe(200);
      expect(res.body.url).toBe('https://stripe.test/onboard');
      expect(stripe.accounts.create).toHaveBeenCalledWith(expect.objectContaining({
        type: 'express', metadata: { oxsteed_user_id: '1' },
      }), { idempotencyKey: 'oxsteed-connect-account:1' });
      expect(stripe.accountLinks.create).toHaveBeenCalledWith(expect.objectContaining({
        refresh_url: expect.stringMatching(/\/helper-dashboard\?refresh=true$/),
        return_url: expect.stringMatching(/\/helper-dashboard\?onboarding=complete$/),
      }));
    } finally {
      process.env.APP_URL = prevAppUrl;
      process.env.CLIENT_URL = prevClientUrl;
    }
  });

  test('links the persisted winner and ignores untrusted redirect headers', async () => {
    stripe.accounts.create.mockResolvedValueOnce({ id: 'acct_candidate' });
    stripe.accountLinks.create.mockResolvedValueOnce({ url: 'https://stripe.test/onboard' });
    mockGatedAuth({ rows: [] }, { rows: [{ stripe_account_id: 'acct_winner' }] });
    const res = await auth(request(buildApp()).post('/api/payments/connect')
      .set('Origin', 'https://attacker.invalid').set('Referer', 'https://attacker.invalid/path').set('Host', 'attacker.invalid'));
    expect(res.status).toBe(200);
    expect(res.body.account_id).toBe('acct_winner');
    const upsert = mockQuery.mock.calls.find(([sql]) => /INSERT INTO connect_accounts/i.test(sql));
    expect(upsert[0]).toContain('ON CONFLICT (user_id)');
    expect(stripe.accountLinks.create).toHaveBeenCalledWith({ account: 'acct_winner', type: 'account_onboarding',
      refresh_url: 'https://oxsteed.com/helper-dashboard?refresh=true',
      return_url: 'https://oxsteed.com/helper-dashboard?onboarding=complete' });
  });

  test.each([
    { charges_enabled: true, payouts_enabled: false, requirements: {} },
    { charges_enabled: true, payouts_enabled: true, requirements: { currently_due: ['external_account'] } },
    { charges_enabled: true, payouts_enabled: true, requirements: { past_due: ['individual.verification.document'] } },
  ])('resumes submitted onboarding when capabilities or requirements remain: %j', async account => {
    stripe.accounts.retrieve.mockResolvedValueOnce({ id: 'acct_resume', details_submitted: true, ...account });
    stripe.accountLinks.create.mockResolvedValueOnce({ url: 'https://stripe.test/resume' });
    mockGatedAuth({ rows: [{ stripe_account_id: 'acct_resume', onboarding_complete: true,
      charges_enabled: account.charges_enabled, payouts_enabled: account.payouts_enabled }] });
    const res = await auth(request(buildApp()).post('/api/payments/connect'));
    expect(res.status).toBe(200);
    expect(res.body.url).toBe('https://stripe.test/resume');
    expect(stripe.accounts.create).not.toHaveBeenCalled();
    expect(stripe.accountLinks.create).toHaveBeenCalledWith(expect.objectContaining({ account: 'acct_resume' }));
  });

  test('honors a same-origin return_path for the onboarding round-trip', async () => {
    stripe.accounts.create.mockResolvedValueOnce({ id: 'acct_qr' });
    stripe.accountLinks.create.mockResolvedValueOnce({ url: 'https://stripe.test/onboard' });
    mockGatedAuth({ rows: [] }, { rows: [{ stripe_account_id: 'acct_qr' }] });

    const res = await auth(request(buildApp()).post('/api/payments/connect').send({ return_path: '/qr-payments' }));

    expect(res.status).toBe(200);
    expect(stripe.accountLinks.create).toHaveBeenCalledWith(expect.objectContaining({
      refresh_url: expect.stringMatching(/\/qr-payments\?refresh=true$/),
      return_url: expect.stringMatching(/\/qr-payments\?onboarding=complete$/),
    }));
  });

  test('falls back to the helper dashboard for off-origin or malformed return_path', async () => {
    for (const return_path of ['https://attacker.invalid/evil', '//evil.invalid', '/\\evil', '/ok?x=1#frag']) {
      stripe.accounts.create.mockResolvedValueOnce({ id: 'acct_qr2' });
      stripe.accountLinks.create.mockResolvedValueOnce({ url: 'https://stripe.test/onboard' });
      mockGatedAuth({ rows: [] }, { rows: [{ stripe_account_id: 'acct_qr2' }] });

      const res = await auth(request(buildApp()).post('/api/payments/connect').send({ return_path }));

      expect(res.status).toBe(200);
      const lastCall = stripe.accountLinks.create.mock.calls.at(-1)[0];
      if (return_path === '/ok?x=1#frag') {
        expect(lastCall.return_url).toMatch(/\/ok\?onboarding=complete$/);
      } else {
        expect(lastCall.return_url).toMatch(/\/helper-dashboard\?onboarding=complete$/);
      }
    }
  });

  test('provider status failure is retryable and does not create a duplicate account', async () => {
    stripe.accounts.retrieve.mockRejectedValueOnce(new Error('provider unavailable'));
    mockGatedAuth({ rows: [{ stripe_account_id: 'acct_x', onboarding_complete: true }] });
    const res = await auth(request(buildApp()).post('/api/payments/connect'));
    expect(res.status).toBe(503);
    expect(stripe.accounts.create).not.toHaveBeenCalled();
    expect(stripe.accountLinks.create).not.toHaveBeenCalled();
  });

  test('failed persistence never produces an onboarding link', async () => {
    stripe.accounts.create.mockResolvedValueOnce({ id: 'acct_candidate' });
    mockGatedAuth({ rows: [] }, { rows: [] });
    const res = await auth(request(buildApp()).post('/api/payments/connect'));
    expect(res.status).toBe(503);
    expect(stripe.accountLinks.create).not.toHaveBeenCalled();
  });
});

describe('GET /api/payments/me role filtering', () => {
  test('uses payee_id when role=payee so earners see payout history', async () => {
    mockAuth(
      { rows: [{ id: 6, amount: 125, status: 'captured', payee_id: 1 }] },
      { rows: [{ count: '1' }] },
    );

    const res = await auth(request(buildApp()).get('/api/payments/me?role=payee'));

    expect(res.status).toBe(200);
    expect(res.body.payments[0].id).toBe(6);
    expect(mockQuery.mock.calls[1][0]).toContain('WHERE p.payee_id = $1');
    expect(mockQuery.mock.calls[2][0]).toContain('WHERE payee_id = $1');
  });
});
