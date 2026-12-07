'use strict';

// D-1435 (R-5): the top-up eligibility apply route is a payout mutation, so
// an admin needs the money-write grant (manage_financials), not the read
// grant (view_financials). The owner passes on the membership path.
// Unlike restaurantTopups.test.js, adminAuth is NOT mocked here: the real
// grant lookup runs against the mocked DB, so the gate itself is exercised.
const { mockQuery, resetMocks } = require('./setup');

jest.mock('../services/restaurantTopupService', () => ({
  ...jest.requireActual('../services/restaurantTopupService'),
  applyForEligibility: jest.fn(),
}));

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const topupService = require('../services/restaurantTopupService');
const restaurantTopupRoutes = require('../routes/restaurantTopups');

const RESTAURANT_ID = 7;
const ADMIN_TOKEN = jwt.sign(
  { typ: 'access', sid: 'test-session', id: 4, email: 'admin@test.com', role: 'admin' },
  process.env.JWT_SECRET
);
const OWNER_TOKEN = jwt.sign(
  { typ: 'access', sid: 'test-session', id: 1, email: 'owner@test.com', role: 'customer' },
  process.env.JWT_SECRET
);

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

const OWNER_ACCESS = { rows: [{ id: RESTAURANT_ID, business_id: 9, effective_role: 'owner' }] };

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/restaurants', restaurantTopupRoutes);
  return app;
}

function mockAuth(user, ...extras) {
  mockQuery.mockResolvedValueOnce({ rows: [user] });
  extras.forEach((e) => mockQuery.mockResolvedValueOnce(e));
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
});

describe('POST /api/restaurants/:id/topup-eligibility/apply (D-1435)', () => {
  test('an admin holding only view_financials is rejected before the service runs', async () => {
    mockAuth(
      baseUser({ id: 4, email: 'admin@test.com', role: 'admin' }),
      { rows: [{ id: RESTAURANT_ID }] },
      { rows: [] }
    );
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/topup-eligibility/apply`)
      .set('Authorization', `Bearer ${ADMIN_TOKEN}`)
      .send({});
    expect(res.status).toBe(403);
    const grantLookup = mockQuery.mock.calls.find(([, params]) => Array.isArray(params) && params.includes('manage_financials'));
    expect(grantLookup).toBeTruthy();
    expect(topupService.applyForEligibility).not.toHaveBeenCalled();
  });

  test('an admin with manage_financials passes the gate', async () => {
    topupService.applyForEligibility.mockResolvedValue({
      restaurant: { id: RESTAURANT_ID, display_name: 'Test Kitchen', status: 'active', currency_code: 'USD' },
      eligibility: {
        restaurant_id: RESTAURANT_ID, status: 'pending', applied_at: '2026-10-01T10:00:00.000Z',
        decided_at: null, decided_by: null, decision_reason: null, updated_at: '2026-10-01T10:00:00.000Z',
      },
    });
    mockAuth(
      baseUser({ id: 4, email: 'admin@test.com', role: 'admin' }),
      { rows: [{ id: RESTAURANT_ID }] },
      { rows: [{ region_id: null, grant_source: 'direct' }] }
    );
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/topup-eligibility/apply`)
      .set('Authorization', `Bearer ${ADMIN_TOKEN}`)
      .send({});
    expect(res.status).toBe(201);
    expect(res.body.eligibility.status).toBe('pending');
    expect(topupService.applyForEligibility).toHaveBeenCalledWith(
      expect.objectContaining({ restaurantId: RESTAURANT_ID }));
  });

  test('the owner applies without any grant', async () => {
    topupService.applyForEligibility.mockResolvedValue({
      restaurant: { id: RESTAURANT_ID, display_name: 'Test Kitchen', status: 'active', currency_code: 'USD' },
      eligibility: {
        restaurant_id: RESTAURANT_ID, status: 'pending', applied_at: '2026-10-01T10:00:00.000Z',
        decided_at: null, decided_by: null, decision_reason: null, updated_at: '2026-10-01T10:00:00.000Z',
      },
    });
    mockAuth(baseUser(), OWNER_ACCESS);
    const res = await request(buildApp())
      .post(`/api/restaurants/${RESTAURANT_ID}/topup-eligibility/apply`)
      .set('Authorization', `Bearer ${OWNER_TOKEN}`)
      .send({});
    expect(res.status).toBe(201);
    expect(topupService.applyForEligibility).toHaveBeenCalled();
  });
});
