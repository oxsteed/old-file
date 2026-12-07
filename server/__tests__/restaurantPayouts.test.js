'use strict';

// Restaurant merchant payout routes (Stripe Connect per restaurant).
// Covers: owner/admin authorization gating, the connect / status /
// disconnect flow, and the response shapes the client panel consumes.
// Stripe and the database are fully mocked (see __tests__/setup.js).

const { mockQuery, resetMocks } = require('./setup');

// Skip the shared connect rate limiter in tests; limiter behavior has its own
// dedicated suite and the daily quota is not part of these assertions.
jest.mock('../middleware/rateLimiter', () => ({
  ...jest.requireActual('../middleware/rateLimiter'),
  connectAccountLimiter: (_req, _res, next) => next(),
}));

// R-5: admin connect/disconnect requests queue for a second admin through the
// real dual-approval contract; the queue itself is stubbed so these tests
// assert what the route hands it and that nothing else happens.
jest.mock('../services/dualApprovalService', () => ({
  ...jest.requireActual('../services/dualApprovalService'),
  requestMoneyMovementApproval: jest.fn(),
  getLatestDecidedApprovalId: jest.fn(),
}));
jest.mock('../services/auditService', () => ({
  ...jest.requireActual('../services/auditService'),
  logAdminAction: jest.fn().mockResolvedValue(undefined),
}));

// D-1435 (R-5): the wallet-payout mutations run through the payout service;
// stub its two write entry points so these tests assert the gate, not the
// service's balance/ledger SQL. No other test in this file hits those
// routes, so the stub changes nothing else here.
jest.mock('../services/restaurantPayoutService', () => ({
  ...jest.requireActual('../services/restaurantPayoutService'),
  requestPayout: jest.fn(),
  confirmDraftPayout: jest.fn(),
}));

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const dualApproval = require('../services/dualApprovalService');
const { logAdminAction } = require('../services/auditService');

const restaurantPayoutRoutes = require('../routes/restaurantPayouts');
const payoutService = require('../services/restaurantPayoutService');

const OWNER_TOKEN = jwt.sign({ typ: 'access', sid: 'test-session',  id: 1, email: 'owner@test.com', role: 'customer' }, process.env.JWT_SECRET);
const STAFF_TOKEN = jwt.sign({ typ: 'access', sid: 'test-session',  id: 2, email: 'staff@test.com', role: 'customer' }, process.env.JWT_SECRET);
const SUPER_TOKEN = jwt.sign({ typ: 'access', sid: 'test-session',  id: 3, email: 'super@test.com', role: 'super_admin' }, process.env.JWT_SECRET);
const ADMIN_TOKEN = jwt.sign({ typ: 'access', sid: 'test-session',  id: 4, email: 'admin@test.com', role: 'admin' }, process.env.JWT_SECRET);

function baseUser(overrides) {
  return {
    id: 1, first_name: 'Rita', last_name: 'Owner', email: 'owner@test.com',
    phone: null, role: 'customer', email_verified: true, is_verified: false, is_active: true,
    onboarding_status: 'active', onboarding_completed: true,
    contact_completed: true, profile_completed: true,
    tier_selected: true, w9_completed: false, terms_accepted: true,
    membership_tier: 'free', id_verified: false, background_check_passed: false,
    city: null, state: null, zip_code: null,
    display_name_preference: 'first_name', business_name: null,
    didit_status: 'verified', didit_verified_at: new Date(), didit_enforcement_required: false,
    ...overrides,
  };
}

const RESTAURANT_ID = 7;
const OWNER_ACCESS = { rows: [{ id: RESTAURANT_ID, business_id: 9, effective_role: 'owner' }] };
const STAFF_ACCESS = { rows: [{ id: RESTAURANT_ID, business_id: 9, effective_role: 'manager' }] };
const NO_ACCESS = { rows: [] };

const CONNECT_ROW = {
  restaurant_id: RESTAURANT_ID,
  stripe_account_id: 'acct_rest_7',
  charges_enabled: false,
  payouts_enabled: false,
  onboarding_complete: false,
};

const stripeMock = require('stripe')();
// The shared Stripe mock covers create/retrieve; disconnect also calls
// accounts.del, so add it locally without touching the shared fixture.
if (!stripeMock.accounts.del) stripeMock.accounts.del = jest.fn();

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/restaurants', restaurantPayoutRoutes);
  return app;
}

function mockAuth(user, ...extras) {
  mockQuery.mockResolvedValueOnce({ rows: [user] });
  extras.forEach((e) => mockQuery.mockResolvedValueOnce(e));
}

function queuedGate(movementType, overrides = {}) {
  return {
    queued: true,
    replay: false,
    approval: {
      id: 900, movement_type: movementType, reference_key: `restaurant-payout:${RESTAURANT_ID}`,
      amount_cents: 1, currency_code: 'USD', status: 'pending', requested_by: 3,
      ...overrides,
    },
  };
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  dualApproval.getLatestDecidedApprovalId.mockResolvedValue('0');
  dualApproval.requestMoneyMovementApproval.mockReset();
  stripeMock.accounts.create.mockReset();
  stripeMock.accounts.retrieve.mockReset();
  stripeMock.accounts.del.mockReset();
});

// ── POST /api/restaurants/:id/payouts/connect ────────────────────────────────
describe('POST /api/restaurants/:id/payouts/connect', () => {
  test('returns 401 without a token', async () => {
    const res = await request(buildApp()).post(`/api/restaurants/${RESTAURANT_ID}/payouts/connect`).send({});
    expect(res.status).toBe(401);
  });

  test('returns 404 when the restaurant does not exist', async () => {
    mockAuth(baseUser(), NO_ACCESS);
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/payouts/connect`)
      .set('Authorization', `Bearer ${OWNER_TOKEN}`)
      .send({});
    expect(res.status).toBe(404);
  });

  test('returns 403 for staff who are not the owner and not admins', async () => {
    mockAuth(baseUser({ id: 2, email: 'staff@test.com' }), STAFF_ACCESS);
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/payouts/connect`)
      .set('Authorization', `Bearer ${STAFF_TOKEN}`)
      .send({});
    expect(res.status).toBe(403);
  });

  test('returns 503 when Stripe is not configured', async () => {
    const saved = process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_SECRET_KEY;
    try {
      mockAuth(baseUser(), OWNER_ACCESS);
      const res = await request(buildApp())
        .post(`/api/restaurants/${RESTAURANT_ID}/payouts/connect`)
        .set('Authorization', `Bearer ${OWNER_TOKEN}`)
        .send({});
      expect(res.status).toBe(503);
      expect(res.body.code).toBe('stripe_not_configured');
    } finally {
      process.env.STRIPE_SECRET_KEY = saved;
    }
  });

  test('owner with no account creates an Express account and gets an onboarding link', async () => {
    stripeMock.accounts.create.mockResolvedValue({ id: 'acct_rest_7' });
    mockAuth(baseUser(), OWNER_ACCESS, { rows: [] }, { rows: [{ stripe_account_id: 'acct_rest_7' }] });
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/payouts/connect`)
      .set('Authorization', `Bearer ${OWNER_TOKEN}`)
      .send({ return_path: '/food/merchant' });
    expect(res.status).toBe(200);
    expect(res.body.url).toBe('https://stripe.com/onboard');
    expect(res.body.account_id).toBe('acct_rest_7');
    expect(stripeMock.accounts.create).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'express', country: 'US' }),
      expect.objectContaining({ idempotencyKey: `oxsteed-restaurant-connect-account:${RESTAURANT_ID}` })
    );
  });

  test('owner with an incomplete account gets a fresh onboarding link', async () => {
    stripeMock.accounts.retrieve.mockResolvedValue({
      charges_enabled: false,
      payouts_enabled: false,
      details_submitted: false,
      requirements: { currently_due: ['business_profile.url'], past_due: [] },
      country: 'US',
      default_currency: 'usd',
    });
    mockAuth(baseUser(), OWNER_ACCESS, { rows: [CONNECT_ROW] });
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/payouts/connect`)
      .set('Authorization', `Bearer ${OWNER_TOKEN}`)
      .send({});
    expect(res.status).toBe(200);
    expect(res.body.onboarding_url).toBe('https://stripe.com/onboard');
    expect(res.body.account_id).toBe('acct_rest_7');
  });

  test.each([
    ['/restaurants/merchant?business=3&tab=payouts&redirect=https://evil.test', '/restaurants/merchant?business=3&tab=payouts'],
    ['//evil.test/path', '/food/merchant'],
    ['/restaurants/merchant?business=invalid', '/restaurants/merchant?tab=payouts'],
  ])('Stripe return preserves only safe merchant context: %s', async (returnPath, expectedPath) => {
    stripeMock.accounts.create.mockResolvedValue({ id: 'acct_rest_7' });
    mockAuth(baseUser(), OWNER_ACCESS, { rows: [] }, { rows: [{ stripe_account_id: 'acct_rest_7' }] });
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/payouts/connect`)
      .set('Authorization', `Bearer ${OWNER_TOKEN}`)
      .send({ return_path: returnPath });
    expect(res.status).toBe(200);
    const options = stripeMock.accountLinks.create.mock.calls.at(-1)[0];
    const target = new URL(options.return_url);
    const refresh = new URL(options.refresh_url);
    expect(target.origin).toBe(new URL(process.env.APP_URL || process.env.CLIENT_URL || 'https://oxsteed.com').origin);
    expect(target.searchParams.get('onboarding')).toBe('complete');
    expect(refresh.searchParams.get('refresh')).toBe('true');
    target.searchParams.delete('onboarding');
    expect(target.pathname + target.search).toBe(expectedPath);
    expect(target.searchParams.has('redirect')).toBe(false);
  });

  test('owner with a complete account gets "already set up"', async () => {
    stripeMock.accounts.retrieve.mockResolvedValue({
      charges_enabled: true,
      payouts_enabled: true,
      details_submitted: true,
      requirements: { currently_due: [], past_due: [] },
      country: 'US',
      default_currency: 'usd',
    });
    mockAuth(
      baseUser(),
      OWNER_ACCESS,
      { rows: [{ ...CONNECT_ROW, charges_enabled: true, payouts_enabled: true, onboarding_complete: true }] }
    );
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/payouts/connect`)
      .set('Authorization', `Bearer ${OWNER_TOKEN}`)
      .send({});
    expect(res.status).toBe(200);
    expect(res.body.message).toBe('Account already set up');
  });

  test('super_admin connect only QUEUES a second-admin approval and never touches Stripe (R-5)', async () => {
    dualApproval.requestMoneyMovementApproval.mockResolvedValue(queuedGate('restaurant_payout_connect'));
    mockAuth(
      baseUser({ id: 3, email: 'super@test.com', role: 'super_admin' }),
      { rows: [{ id: RESTAURANT_ID }] }
    );
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/payouts/connect`)
      .set('Authorization', `Bearer ${SUPER_TOKEN}`)
      .set('Idempotency-Key', 'payout-connect-7-a')
      .send({ reason: 'owner asked support to connect' });
    expect(res.status).toBe(202);
    expect(res.body.code).toBe('money_movement_pending_approval');
    expect(res.body.approval).toMatchObject({ id: 900, movementType: 'restaurant_payout_connect', status: 'pending' });
    expect(dualApproval.requestMoneyMovementApproval).toHaveBeenCalledWith(expect.objectContaining({
      movementType: 'restaurant_payout_connect',
      forceQueue: true,
      referenceKey: `restaurant-payout-connect:${RESTAURANT_ID}`,
      requestedBy: 3,
      idempotencyKey: 'payout-connect-7-a',
      payload: expect.objectContaining({ restaurantId: RESTAURANT_ID, action: 'connect', makerAdminId: 3 }),
    }));
    expect(stripeMock.accounts.create).not.toHaveBeenCalled();
    const sqlText = mockQuery.mock.calls.map(([sql]) => String(sql)).join('\n');
    expect(sqlText).not.toContain('INSERT INTO restaurant_connect_accounts');
    expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({
      adminId: 3, action: 'restaurant_payout_connect_requested', throwOnError: true,
    }));
  });

  test('admin connect default idempotency key folds in the latest decided approval so a new request queues afresh', async () => {
    dualApproval.getLatestDecidedApprovalId.mockResolvedValue('55');
    dualApproval.requestMoneyMovementApproval.mockResolvedValue(queuedGate('restaurant_payout_connect'));
    mockAuth(baseUser({ id: 3, email: 'super@test.com', role: 'super_admin' }), { rows: [{ id: RESTAURANT_ID }] });
    await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/payouts/connect`)
      .set('Authorization', `Bearer ${SUPER_TOKEN}`)
      .send({});
    expect(dualApproval.requestMoneyMovementApproval).toHaveBeenCalledWith(expect.objectContaining({
      idempotencyKey: `restaurant-payout-connect:${RESTAURANT_ID}:55`,
    }));
  });

  test('a replayed admin connect request does not write a second audit row', async () => {
    dualApproval.requestMoneyMovementApproval.mockResolvedValue({ ...queuedGate('restaurant_payout_connect'), replay: true });
    mockAuth(baseUser({ id: 3, email: 'super@test.com', role: 'super_admin' }), { rows: [{ id: RESTAURANT_ID }] });
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/payouts/connect`)
      .set('Authorization', `Bearer ${SUPER_TOKEN}`)
      .send({});
    expect(res.status).toBe(202);
    expect(res.body.replay).toBe(true);
    expect(logAdminAction).not.toHaveBeenCalled();
  });

  test('admin connect fails closed when the approval was not queued', async () => {
    dualApproval.requestMoneyMovementApproval.mockResolvedValue({ queued: false });
    mockAuth(baseUser({ id: 3, email: 'super@test.com', role: 'super_admin' }), { rows: [{ id: RESTAURANT_ID }] });
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/payouts/connect`)
      .set('Authorization', `Bearer ${SUPER_TOKEN}`)
      .send({});
    expect(res.status).toBe(500);
    expect(res.body.code).toBe('payout_connection_not_queued');
    expect(stripeMock.accounts.create).not.toHaveBeenCalled();
  });

  test('an admin holding only view_financials (not manage_financials) is rejected', async () => {
    mockAuth(
      baseUser({ id: 4, email: 'admin@test.com', role: 'admin' }),
      { rows: [{ id: RESTAURANT_ID }] },
      { rows: [] }
    );
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/payouts/connect`)
      .set('Authorization', `Bearer ${ADMIN_TOKEN}`)
      .send({});
    expect(res.status).toBe(403);
    const grantLookup = mockQuery.mock.calls.find(([, params]) => Array.isArray(params) && params.includes('manage_financials'));
    expect(grantLookup).toBeTruthy();
    expect(dualApproval.requestMoneyMovementApproval).not.toHaveBeenCalled();
  });

  test('an admin with manage_financials queues; the grant row is what unlocks the request', async () => {
    dualApproval.requestMoneyMovementApproval.mockResolvedValue(queuedGate('restaurant_payout_connect', { requested_by: 4 }));
    mockAuth(
      baseUser({ id: 4, email: 'admin@test.com', role: 'admin' }),
      { rows: [{ id: RESTAURANT_ID }] },
      { rows: [{ region_id: null, grant_source: 'direct' }] }
    );
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/payouts/connect`)
      .set('Authorization', `Bearer ${ADMIN_TOKEN}`)
      .send({});
    expect(res.status).toBe(202);
    expect(dualApproval.requestMoneyMovementApproval).toHaveBeenCalledWith(expect.objectContaining({ requestedBy: 4 }));
  });

  test('impersonated sessions cannot connect, even as the owner', async () => {
    const impersonatedOwner = jwt.sign(
      { typ: 'access', sid: 'test-session', id: 1, email: 'owner@test.com', role: 'customer', impersonated_by: 'admin-9' },
      process.env.JWT_SECRET
    );
    mockAuth(baseUser(), OWNER_ACCESS);
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/payouts/connect`)
      .set('Authorization', `Bearer ${impersonatedOwner}`)
      .send({});
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('impersonation_blocked');
    expect(stripeMock.accounts.create).not.toHaveBeenCalled();
  });

  test('regular admin without the grant is rejected', async () => {
    mockAuth(
      baseUser({ id: 4, email: 'admin@test.com', role: 'admin' }),
      { rows: [{ id: RESTAURANT_ID }] },
      { rows: [] } // no grant row
    );
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/payouts/connect`)
      .set('Authorization', `Bearer ${ADMIN_TOKEN}`)
      .send({});
    expect(res.status).toBe(403);
  });
});

// ── GET /api/restaurants/:id/payouts/status ──────────────────────────────────
describe('GET /api/restaurants/:id/payouts/status', () => {
  test('allows a restaurant manager to read payout status without owner-only connect controls', async () => {
    mockAuth(baseUser({ id: 2, email: 'staff@test.com' }), STAFF_ACCESS, { rows: [] });
    const res = await request(buildApp())
      .get(`/api/restaurants/${RESTAURANT_ID}/payouts/status`)
      .set('Authorization', `Bearer ${STAFF_TOKEN}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ connected: false });
  });

  test('returns connected:false when no account exists', async () => {
    mockAuth(baseUser(), OWNER_ACCESS, { rows: [] });
    const res = await request(buildApp())
      .get(`/api/restaurants/${RESTAURANT_ID}/payouts/status`)
      .set('Authorization', `Bearer ${OWNER_TOKEN}`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ connected: false });
  });

  test('returns the full status shape for a connected account', async () => {
    stripeMock.accounts.retrieve.mockResolvedValue({
      charges_enabled: true,
      payouts_enabled: false,
      details_submitted: true,
      requirements: { currently_due: [], past_due: [] },
      country: 'US',
      default_currency: 'usd',
    });
    mockAuth(baseUser(), OWNER_ACCESS, { rows: [CONNECT_ROW] });
    const res = await request(buildApp())
      .get(`/api/restaurants/${RESTAURANT_ID}/payouts/status`)
      .set('Authorization', `Bearer ${OWNER_TOKEN}`);
    expect(res.status).toBe(200);
    expect(res.body.connected).toBe(true);
    expect(res.body.stripe_account_id).toBe('acct_rest_7');
    expect(res.body.status_verified).toBe(true);
    expect(res.body.stripe_connect_ready).toBe(true);
    expect(res.body.stripe_connect_payouts_ready).toBe(false);
    expect(res.body.stripe_connect_onboarded).toBe(true);
    expect(res.body.next_payout).toBeNull();
  });
});

// ── POST /api/restaurants/:id/payouts/disconnect ─────────────────────────────
describe('POST /api/restaurants/:id/payouts/disconnect', () => {
  test('returns 403 for staff who are not the owner', async () => {
    mockAuth(baseUser({ id: 2, email: 'staff@test.com' }), STAFF_ACCESS);
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/payouts/disconnect`)
      .set('Authorization', `Bearer ${STAFF_TOKEN}`)
      .send({});
    expect(res.status).toBe(403);
  });

  test('owner disconnect removes the local link and returns success', async () => {
    stripeMock.accounts.del.mockResolvedValue({});
    mockAuth(baseUser(), OWNER_ACCESS, { rows: [CONNECT_ROW] }, { rows: [] });
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/payouts/disconnect`)
      .set('Authorization', `Bearer ${OWNER_TOKEN}`)
      .send({});
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(stripeMock.accounts.del).toHaveBeenCalledWith('acct_rest_7');
  });

  test('disconnect with no account is a no-op success', async () => {
    mockAuth(baseUser(), OWNER_ACCESS, { rows: [] });
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/payouts/disconnect`)
      .set('Authorization', `Bearer ${OWNER_TOKEN}`)
      .send({});
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(stripeMock.accounts.del).not.toHaveBeenCalled();
  });
});

describe('admin disconnect (R-5)', () => {
  test('super_admin disconnect queues a second-admin approval bound to the linked account; nothing is deleted', async () => {
    dualApproval.requestMoneyMovementApproval.mockResolvedValue(queuedGate('restaurant_payout_disconnect'));
    mockAuth(
      baseUser({ id: 3, email: 'super@test.com', role: 'super_admin' }),
      { rows: [{ id: RESTAURANT_ID }] },
      { rows: [CONNECT_ROW] }
    );
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/payouts/disconnect`)
      .set('Authorization', `Bearer ${SUPER_TOKEN}`)
      .set('Idempotency-Key', 'payout-disconnect-7-a')
      .send({ reason: 'fraud review' });
    expect(res.status).toBe(202);
    expect(res.body.approval).toMatchObject({ movementType: 'restaurant_payout_disconnect', status: 'pending' });
    expect(dualApproval.requestMoneyMovementApproval).toHaveBeenCalledWith(expect.objectContaining({
      movementType: 'restaurant_payout_disconnect',
      forceQueue: true,
      referenceKey: `restaurant-payout-disconnect:${RESTAURANT_ID}`,
      idempotencyKey: 'payout-disconnect-7-a',
      payload: expect.objectContaining({ stripeAccountId: 'acct_rest_7', action: 'disconnect', makerAdminId: 3, reason: 'fraud review' }),
    }));
    expect(stripeMock.accounts.del).not.toHaveBeenCalled();
    const sqlText = mockQuery.mock.calls.map(([sql]) => String(sql)).join('\n');
    expect(sqlText).not.toContain('DELETE FROM restaurant_connect_accounts');
    expect(sqlText).not.toContain('UPDATE restaurant_payouts');
    expect(logAdminAction).toHaveBeenCalledWith(expect.objectContaining({
      adminId: 3, action: 'restaurant_payout_disconnect_requested', throwOnError: true,
    }));
  });

  test('admin disconnect with no linked account is a no-op and queues nothing', async () => {
    mockAuth(
      baseUser({ id: 3, email: 'super@test.com', role: 'super_admin' }),
      { rows: [{ id: RESTAURANT_ID }] },
      { rows: [] }
    );
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/payouts/disconnect`)
      .set('Authorization', `Bearer ${SUPER_TOKEN}`)
      .send({});
    expect(res.status).toBe(200);
    expect(dualApproval.requestMoneyMovementApproval).not.toHaveBeenCalled();
  });

  test('an admin without manage_financials is rejected before anything is queued', async () => {
    mockAuth(
      baseUser({ id: 4, email: 'admin@test.com', role: 'admin' }),
      { rows: [{ id: RESTAURANT_ID }] },
      { rows: [] }
    );
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/payouts/disconnect`)
      .set('Authorization', `Bearer ${ADMIN_TOKEN}`)
      .send({});
    expect(res.status).toBe(403);
    expect(dualApproval.requestMoneyMovementApproval).not.toHaveBeenCalled();
    expect(stripeMock.accounts.del).not.toHaveBeenCalled();
  });

  test('impersonated sessions cannot disconnect', async () => {
    const impersonatedOwner = jwt.sign(
      { typ: 'access', sid: 'test-session', id: 1, email: 'owner@test.com', role: 'customer', impersonated_by: 'admin-9' },
      process.env.JWT_SECRET
    );
    mockAuth(baseUser(), OWNER_ACCESS, { rows: [CONNECT_ROW] });
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/payouts/disconnect`)
      .set('Authorization', `Bearer ${impersonatedOwner}`)
      .send({});
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('impersonation_blocked');
    expect(stripeMock.accounts.del).not.toHaveBeenCalled();
  });
});

// ── D-1435 (R-5): wallet-payout mutations need the money-write grant ────────
// The read grant (view_financials) fronted these writes: an admin holding
// only view_financials could request a wallet payout and confirm a
// manager-drafted payout. The mutation gates now require manage_financials
// for admins; owners pass on the membership path, and managers may still
// draft a request (G-18) but cannot confirm one.
describe('POST /api/restaurants/:id/wallet-payouts (D-1435)', () => {
  const PAYOUT_ROW = { id: 55, restaurant_id: RESTAURANT_ID, status: 'requested', amount_cents: 5000, currency_code: 'USD' };

  test('an admin holding only view_financials is rejected before the service runs', async () => {
    mockAuth(
      baseUser({ id: 4, email: 'admin@test.com', role: 'admin' }),
      { rows: [{ id: RESTAURANT_ID }] },
      { rows: [] }
    );
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/wallet-payouts`)
      .set('Authorization', `Bearer ${ADMIN_TOKEN}`)
      .set('Idempotency-Key', 'r5-request-view-only')
      .send({ amountCents: 5000, currencyCode: 'USD' });
    expect(res.status).toBe(403);
    const grantLookup = mockQuery.mock.calls.find(([, params]) => Array.isArray(params) && params.includes('manage_financials'));
    expect(grantLookup).toBeTruthy();
    expect(payoutService.requestPayout).not.toHaveBeenCalled();
  });

  test('an admin with manage_financials passes the gate', async () => {
    payoutService.requestPayout.mockResolvedValue({ ...PAYOUT_ROW, status: 'draft' });
    mockAuth(
      baseUser({ id: 4, email: 'admin@test.com', role: 'admin' }),
      { rows: [{ id: RESTAURANT_ID }] },
      { rows: [{ region_id: null, grant_source: 'direct' }] }
    );
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/wallet-payouts`)
      .set('Authorization', `Bearer ${ADMIN_TOKEN}`)
      .set('Idempotency-Key', 'r5-request-manage')
      .send({ amountCents: 5000, currencyCode: 'USD' });
    expect(res.status).toBe(201);
    expect(payoutService.requestPayout).toHaveBeenCalledWith(expect.objectContaining({ restaurantId: RESTAURANT_ID }));
  });

  test('the owner requests (initialStatus requested) without any grant', async () => {
    payoutService.requestPayout.mockResolvedValue(PAYOUT_ROW);
    mockAuth(baseUser(), OWNER_ACCESS);
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/wallet-payouts`)
      .set('Authorization', `Bearer ${OWNER_TOKEN}`)
      .set('Idempotency-Key', 'r5-request-owner')
      .send({ amountCents: 5000, currencyCode: 'USD' });
    expect(res.status).toBe(201);
    expect(payoutService.requestPayout).toHaveBeenCalledWith(expect.objectContaining({ initialStatus: 'requested' }));
  });

  test('a manager still drafts a request (initialStatus draft)', async () => {
    payoutService.requestPayout.mockResolvedValue({ ...PAYOUT_ROW, status: 'draft' });
    mockAuth(baseUser({ id: 2, email: 'staff@test.com' }), STAFF_ACCESS);
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/wallet-payouts`)
      .set('Authorization', `Bearer ${STAFF_TOKEN}`)
      .set('Idempotency-Key', 'r5-request-manager')
      .send({ amountCents: 5000, currencyCode: 'USD' });
    expect(res.status).toBe(201);
    expect(payoutService.requestPayout).toHaveBeenCalledWith(expect.objectContaining({ initialStatus: 'draft' }));
  });
});

describe('POST /api/restaurants/:id/wallet-payouts/:payoutId/confirm (D-1435)', () => {
  test('an admin holding only view_financials is rejected before the service runs', async () => {
    mockAuth(
      baseUser({ id: 4, email: 'admin@test.com', role: 'admin' }),
      { rows: [{ id: RESTAURANT_ID }] },
      { rows: [] }
    );
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/wallet-payouts/55/confirm`)
      .set('Authorization', `Bearer ${ADMIN_TOKEN}`)
      .send({});
    expect(res.status).toBe(403);
    const grantLookup = mockQuery.mock.calls.find(([, params]) => Array.isArray(params) && params.includes('manage_financials'));
    expect(grantLookup).toBeTruthy();
    expect(payoutService.confirmDraftPayout).not.toHaveBeenCalled();
  });

  test('an admin with manage_financials passes the gate', async () => {
    payoutService.confirmDraftPayout.mockResolvedValue({ id: 55, restaurant_id: RESTAURANT_ID, status: 'requested' });
    mockAuth(
      baseUser({ id: 4, email: 'admin@test.com', role: 'admin' }),
      { rows: [{ id: RESTAURANT_ID }] },
      { rows: [{ region_id: null, grant_source: 'direct' }] }
    );
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/wallet-payouts/55/confirm`)
      .set('Authorization', `Bearer ${ADMIN_TOKEN}`)
      .send({});
    expect(res.status).toBe(200);
    expect(payoutService.confirmDraftPayout).toHaveBeenCalledWith(
      expect.objectContaining({ restaurantId: RESTAURANT_ID, payoutId: '55' }));
  });

  test('the owner confirms without any grant', async () => {
    payoutService.confirmDraftPayout.mockResolvedValue({ id: 55, restaurant_id: RESTAURANT_ID, status: 'requested' });
    mockAuth(baseUser(), OWNER_ACCESS);
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/wallet-payouts/55/confirm`)
      .set('Authorization', `Bearer ${OWNER_TOKEN}`)
      .send({});
    expect(res.status).toBe(200);
    expect(payoutService.confirmDraftPayout).toHaveBeenCalled();
  });

  test('a manager cannot confirm a draft (owner-only)', async () => {
    mockAuth(baseUser({ id: 2, email: 'staff@test.com' }), STAFF_ACCESS);
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/wallet-payouts/55/confirm`)
      .set('Authorization', `Bearer ${STAFF_TOKEN}`)
      .send({});
    expect(res.status).toBe(403);
    expect(payoutService.confirmDraftPayout).not.toHaveBeenCalled();
  });
});
