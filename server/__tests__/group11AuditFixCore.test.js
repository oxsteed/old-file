'use strict';

// Group 11 audit fix batch (2026-12-13), core slice: A1 coords, A3/B1
// impersonation, A4 payment readiness, A5 pending expiry + date rules,
// A6 checkout evidence, A7 activation honesty, B3 cancel/return guards,
// B5 returned earnings. Mocked DB (setup.js); DB-backed acceptance
// suites cover the same flows against PostgreSQL.

process.env.ACCESS_TOOL_OWNER_ENFORCEMENT = 'off';

const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');

jest.mock('../middleware/auth', () => ({
  authenticate: (req, _res, next) => {
    req.user = { id: req.get('x-test-user') || 'owner-1', role: 'customer' };
    req.isImpersonated = req.get('x-test-impersonated') === '1';
    next();
  },
}));
jest.mock('../middleware/upload', () => ({
  single: () => (_req, _res, next) => next(),
  array: () => (_req, _res, next) => next(),
}));
jest.mock('../middleware/validateFileUpload', () => (_req, _res, next) => next());

const rules = require('../utils/toolRentalRules');
const { computeListingReadiness } = require('../services/toolListingReadiness');
const toolBookingsController = require('../controllers/toolBookingsController');
const equipmentOperations = require('../services/equipmentOperations');
const toolRentalRoutes = require('../routes/toolRentals');

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/tool-rentals', toolRentalRoutes);
  app.use((err, _req, res, _next) => res.status(err.status || err.statusCode || 500).json({ error: err.message, code: err.code, fields: err.fields }));
  return app;
}

const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const response = () => ({ status: jest.fn().mockReturnThis(), json: jest.fn() });

beforeEach(() => resetMocks());

describe('pure lifecycle rules', () => {
  test('A5: past start and over-long rentals are rejected, normal ranges pass', () => {
    expect(rules.validateBookingDates(day(-1), day(2))).toMatchObject({ field: 'startDate' });
    expect(rules.validateBookingDates(day(1), day(200))).toMatchObject({ field: 'endDate' });
    expect(rules.validateBookingDates(day(1), day(91))).toBeNull();
    expect(rules.validateBookingDates(day(0), day(2))).toBeNull();
  });

  test('A5: pending expires at 72h or past start; approved requests keep the start rule only', () => {
    const now = new Date();
    const old = new Date(now.getTime() - 73 * 3600000).toISOString();
    expect(rules.isPendingExpired({ status: 'pending', owner_approval: 'pending', created_at: old, start_date: day(5) }, now)).toBe(true);
    expect(rules.isPendingExpired({ status: 'pending', owner_approval: 'pending', created_at: now.toISOString(), start_date: day(5) }, now)).toBe(false);
    expect(rules.isPendingExpired({ status: 'pending', owner_approval: 'approved', created_at: old, start_date: day(5) }, now)).toBe(false);
    expect(rules.isPendingExpired({ status: 'pending', owner_approval: 'approved', created_at: now.toISOString(), start_date: day(-1) }, now)).toBe(true);
    expect(rules.isPendingExpired({ status: 'payment_confirmed', created_at: old, start_date: day(-1) }, now)).toBe(false);
  });

  test('A5: lazy expiry updates only stale pending rows and returns them for notices', async () => {
    const calls = [];
    const queryable = { query: async (sql, params) => { calls.push([sql, params]); return { rows: [{ id: 7 }] }; } };
    const rows = await rules.expireStalePendingBookings(queryable, { toolId: 3 });
    expect(rows).toEqual([{ id: 7 }]);
    expect(calls[0][0]).toMatch(/SET status = 'expired'/);
    expect(calls[0][0]).toMatch(/start_date < CURRENT_DATE/);
    expect(calls[0][1]).toEqual([72, 3]);
  });

  test('A6: checkout window is start-1d through end+1d', () => {
    const booking = { start_date: day(2), end_date: day(4) };
    expect(rules.checkoutWindowOpen(booking)).toBe(false);
    expect(rules.checkoutWindowOpen({ start_date: day(1), end_date: day(3) })).toBe(true);
    expect(rules.checkoutWindowOpen({ start_date: day(-3), end_date: day(-1) })).toBe(true);
    expect(rules.checkoutWindowOpen({ start_date: day(-5), end_date: day(-2) })).toBe(false);
  });

  test('B3: cancel blocks after ack or paid start; return needs start reached', () => {
    expect(rules.cancelBlockReason({ status: 'payment_confirmed', start_date: day(2), checkout_acknowledged_at: null })).toBeNull();
    expect(rules.cancelBlockReason({ status: 'payment_confirmed', start_date: day(2), checkout_acknowledged_at: 'x' })).toBe('checkout_acknowledged');
    expect(rules.cancelBlockReason({ status: 'payment_confirmed', start_date: day(0), checkout_acknowledged_at: null })).toBe('rental_started');
    expect(rules.cancelBlockReason({ status: 'pending', start_date: day(-1), checkout_acknowledged_at: null })).toBeNull();
    expect(rules.returnAllowed({ start_date: day(1) })).toBe(false);
    expect(rules.returnAllowed({ start_date: day(0) })).toBe(true);
  });

  test('A1/A7/A4: strip coords, activation reasons, readiness payment leg', () => {
    expect(rules.stripPublicToolLocation({ id: 1, location_lat: 1, location_lng: 2, location_city: 'Austin' }))
      .toEqual({ id: 1, location_city: 'Austin' });
    expect(rules.deriveActivation({ tool: { is_available: true }, paymentConfigured: false }))
      .toEqual({ status: 'blocked_setup', reason: 'payment_method_missing' });
    expect(rules.deriveActivation({ tool: { is_available: true }, emailVerified: false }).reason).toBe('email_not_verified');
    expect(rules.deriveActivation({ tool: { is_available: true }, onboardingCompleted: false }).reason).toBe('onboarding_incomplete');
    expect(rules.deriveActivation({ tool: { is_available: true }, grantAllowed: false }).status).toBe('blocked_access');
    expect(rules.deriveActivation({ tool: { is_available: true } })).toEqual({ status: 'published', reason: null });
    const base = {
      image_gallery: ['x'], name: 'Drill', category: 'Power', description: 'd', brand: 'b', model: 'm',
      condition: 'good', daily_rate: 10, pickup_only: true,
    };
    expect(computeListingReadiness(base).missing).toEqual(['paymentMethod']);
    expect(computeListingReadiness({ ...base, owner_payment_configured: true }).ready).toBe(true);
  });
});

describe('A3/B1: impersonated sessions cannot mutate', () => {
  test.each([
    ['post', '/api/tool-rentals/bookings'],
    ['post', '/api/tool-rentals/bookings/1/approve'],
    ['post', '/api/tool-rentals/bookings/1/checkout-acknowledge'],
    ['put', '/api/tool-rentals/bookings/1'],
    ['post', '/api/tool-rentals/invoices'],
    ['post', '/api/tool-rentals/invoices/1/record-payment'],
    ['post', '/api/tool-rentals/invoices/1/confirm-payment'],
    ['post', '/api/tool-rentals/bookings/1/deposit/resolve'],
    ['post', '/api/tool-rentals/terms/accept'],
    ['post', '/api/tool-rentals/payment-method'],
    ['delete', '/api/tool-rentals/1'],
  ])('%s %s is 403 impersonation_blocked', async (method, path) => {
    const res = await request(buildApp())[method](path).set('x-test-impersonated', '1').send({});
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('impersonation_blocked');
  });
});

describe('A1/A4: public payloads strip coords and hide unorderable listings', () => {
  const toolRow = {
    id: 5, user_id: 'owner-1', name: 'Drill', location_city: 'Austin', location_state: 'TX',
    location_lat: '30.2672', location_lng: '-97.7431', distance_miles: 2.5,
    first_name: 'Owner', last_name: 'One', display_name_preference: null, primary_business_name: null,
  };

  test('browse returns distance and city, never exact coordinates, and filters payment setup', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [] }) // tool_rentals optional columns
      .mockResolvedValueOnce({ rows: [] }) // users optional columns
      .mockResolvedValueOnce({ rows: [toolRow] });
    const res = await request(buildApp()).get('/api/tool-rentals/browse');
    expect(res.status).toBe(200);
    expect(res.body.tools[0].location_lat).toBeUndefined();
    expect(res.body.tools[0].location_lng).toBeUndefined();
    expect(res.body.tools[0].location_city).toBe('Austin');
    const browseSql = mockQuery.mock.calls[2][0];
    expect(browseSql).toMatch(/owner_payment_methods/);
    expect(browseSql).toMatch(/opm\.is_active = TRUE/);
  });

  test('public detail strips coordinates', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [toolRow] })
      .mockResolvedValueOnce({ rows: [] }); // safety documents
    const res = await request(buildApp()).get('/api/tool-rentals/public/5');
    expect(res.status).toBe(200);
    expect(res.body.tool.location_lat).toBeUndefined();
    expect(res.body.tool.location_lng).toBeUndefined();
    expect(mockQuery.mock.calls[0][0]).toMatch(/owner_payment_methods/);
  });

  test('GET /me folds payment setup into activation and readiness', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{
        id: 5, name: 'Drill', category: 'Power', description: 'd', brand: 'b', model: 'm', condition: 'good',
        daily_rate: 10, pickup_only: true, is_available: true, moderation_hold: false,
        image_gallery: ['x'], location_lat: '30.2672', location_lng: '-97.7431',
      }] })
      .mockResolvedValueOnce({ rows: [{ email_verified: true, onboarding_completed: true, owner_payment_configured: false, grant_active: true }] })
      .mockResolvedValueOnce({ rows: [] }); // safety documents
    const res = await request(buildApp()).get('/api/tool-rentals/me');
    expect(res.status).toBe(200);
    const tool = res.body.tools[0];
    expect(tool.activation_status).toBe('blocked_setup');
    expect(tool.activation_reason).toBe('payment_method_missing');
    expect(tool.readiness.missing).toEqual(['paymentMethod']);
    // The owner still sees their own coordinates.
    expect(tool.location_lat).toBe('30.2672');
  });
});

describe('A4/A5: booking creation gates', () => {
  test('past start is a validation error before any query', async () => {
    const next = jest.fn();
    await toolBookingsController.createBooking(
      { user: { id: 'renter-1' }, body: { toolId: 1, startDate: day(-1), endDate: day(1), renterAgreementAccepted: true } },
      response(), next,
    );
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ code: 'validation_failed' }));
    // Only the catch-path ROLLBACK touches the DB.
    expect(mockQuery.mock.calls.map(([sql]) => sql)).toEqual(['ROLLBACK']);
  });

  test('owner without a payment method cannot be booked', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 'renter-1', email_verified: true, is_active: true, deleted_at: null }] })
      .mockResolvedValueOnce({ rows: [{
        id: 1, owner_id: 'owner-1', is_available: true, moderation_hold: false,
        pickup_only: true, delivery_available: false, daily_rate: 10, owner_payment_configured: false,
      }] });
    const next = jest.fn();
    await toolBookingsController.createBooking(
      { user: { id: 'renter-1' }, body: { toolId: 1, startDate: day(1), endDate: day(3), renterAgreementAccepted: true } },
      response(), next,
    );
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ code: 'owner_payment_not_configured' }));
  });
});

describe('A6/B3: checkout, cancel and return guards', () => {
  const bookingRow = (overrides = {}) => ({
    id: 9, tool_id: 5, customer_id: 'renter-1', owner_id: 'owner-1',
    status: 'payment_confirmed', start_date: day(0), end_date: day(2),
    checkout_acknowledged_at: null, ...overrides,
  });

  test('checkout ack outside the window is refused', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [bookingRow({ start_date: day(10), end_date: day(12) })] });
    const next = jest.fn();
    await toolBookingsController.acknowledgeCheckout(
      { user: { id: 'renter-1' }, params: { bookingId: 9 } }, response(), next,
    );
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ code: 'checkout_window_closed' }));
  });

  test("checkout ack requires the renter's own pickup report", async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [bookingRow()] })
      .mockResolvedValueOnce({ rows: [{ didit_status: 'verified', didit_verified_at: new Date().toISOString() }] })
      .mockResolvedValueOnce({ rows: [] }); // no report by this actor
    const next = jest.fn();
    await toolBookingsController.acknowledgeCheckout(
      { user: { id: 'renter-1' }, params: { bookingId: 9 } }, response(), next,
    );
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ code: 'pickup_report_required' }));
    expect(mockQuery.mock.calls[2][0]).toMatch(/actor_id = \$2/);
  });

  test('cancel after checkout acknowledgment is refused', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [bookingRow({ checkout_acknowledged_at: new Date().toISOString() })] });
    const next = jest.fn();
    await toolBookingsController.updateBookingStatus(
      { user: { id: 'renter-1' }, params: { bookingId: 9 }, body: { status: 'cancelled' } }, response(), next,
    );
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ code: 'cancel_after_pickup' }));
  });

  test('returned before the start date is refused', async () => {
    mockQuery.mockResolvedValueOnce({ rows: [bookingRow({ start_date: day(3), end_date: day(5) })] });
    const next = jest.fn();
    await toolBookingsController.updateBookingStatus(
      { user: { id: 'owner-1' }, params: { bookingId: 9 }, body: { status: 'returned' } }, response(), next,
    );
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ code: 'return_before_start' }));
  });

  test('all-unchecked pickup checklist is rejected', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ tool_id: 5 }] })
      .mockResolvedValueOnce({ rows: [{
        id: 9, tool_id: 5, customer_id: 'renter-1', owner_id: 'owner-1', status: 'payment_confirmed',
        start_date: day(0), end_date: day(2),
        equipment_snapshot: { accessories: [], checklist: ['Housing intact'] },
      }] })
      .mockResolvedValueOnce({ rows: [] }); // advisory lock
    await expect(equipmentOperations.report(9, 'renter-1', {
      phase: 'pickup', counts: [], checklist: [false], notes: 'looked', expectedVersion: 0,
    })).rejects.toMatchObject({ code: 'checklist_unchecked' });
  });
});

describe('B5: returned bookings stay in earnings', () => {
  test('owner dashboard revenue queries include returned', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [{ id: 5, name: 'Drill', daily_rate: 10 }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ total: 1, completed: 0, revenue: 30, invoiced: 0 }] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    const res = await request(buildApp()).get('/api/tool-rentals/analytics/dashboard');
    expect(res.status).toBe(200);
    expect(res.body.totalRevenue).toBe(30);
    const sql = mockQuery.mock.calls.map(([q]) => q).join('\n');
    expect(sql).toMatch(/status IN \('payment_confirmed', 'returned', 'completed'\) THEN total_price/);
    expect(sql).toMatch(/FILTER \(WHERE status IN \('payment_confirmed', 'returned', 'completed'\)\)/);
  });
});
