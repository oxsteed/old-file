'use strict';

const express = require('express');
const request = require('supertest');
const { mockQuery, resetMocks } = require('./setup');
const { TERMS_CONFIG } = require('../constants/termsConfig');

jest.mock('../middleware/auth', () => ({
  authenticate: (req, _res, next) => {
    req.user = { id: 'helper-1', role: 'helper' };
    next();
  },
}));

jest.mock('../middleware/requireRole', () => () => (_req, _res, next) => next());
jest.mock('../middleware/rateLimiter', () => ({ generalLimiter: (_req, _res, next) => next() }));
jest.mock('../services/helperContext', () => ({ invalidateHelperContext: jest.fn() }));

const helperProfileRoutes = require('../routes/helperProfile');

// Domain 6 enforce contract (ACCESS_HELPER_ENFORCEMENT=enforce): the
// helper-profile routes run requireHelperCapability, which calls
// accessService.can() -> loadFacts (users, access_grants, businesses)
// before the handler. The fixture helper holds an active
// helper.offer_services grant with the provenance the legacy backfill
// writes (services/access/legacyMapping.js), so the gate passes and these
// tests keep proving booking-buffer behaviour, not access.
const HELPER_USER = {
  id: 'helper-1', role: 'helper', is_active: true,
  id_verified: true, terms_accepted: true,
  terms_accepted_at: new Date(), terms_version: TERMS_CONFIG.terms_of_service.version,
  // G-1 (Emile decision, 2026-11-19): helper-profile routes run the full
  // gate, which now activates on identity + terms. The fixture keeps W-9,
  // fresh Didit, and Connect as a fully-provisioned helper; payout_setup
  // is no longer a gate requirement.
  w9_completed: true, didit_status: 'verified', didit_verified_at: new Date(),
  connect_charges_enabled: true, connect_payouts_enabled: true,
};
const ACCESS_GRANT = {
  id: 1, capability: 'helper.offer_services', subject_type: 'self', subject_id: null,
  status: 'active', expires_at: null, provenance: 'legacy_backfill', version: 1,
};

// Queue the four loadFacts answers (users, access_grants, businesses,
// restaurant locations) for
// one gate evaluation, in the order accessService.loadFacts issues them.
function mockGrantFacts() {
  mockQuery.mockResolvedValueOnce({ rows: [HELPER_USER] });
  mockQuery.mockResolvedValueOnce({ rows: [ACCESS_GRANT] });
  mockQuery.mockResolvedValueOnce({ rows: [] });
  mockQuery.mockResolvedValueOnce({ rows: [] });
  mockQuery.mockResolvedValueOnce({ rows: [HELPER_USER] }); // activation evidence
  mockQuery.mockResolvedValueOnce({ rows: [] }); // active restaurants
  mockQuery.mockResolvedValueOnce({ rows: [] }); // launched franchises
  mockQuery.mockResolvedValueOnce({ rows: [] }); // lender_profiles (activation evidence)
}

// Route pool queries to the gate answers, falling back to `fallback` for
// the handler's own queries.
function mockGateThen(fallback) {
  mockGateThenAs(HELPER_USER, fallback);
}

// Same routing as mockGateThen but the gate evaluates `user`: used for the
// G-1 activation_incomplete case.
function mockGateThenAs(user, fallback) {
  mockQuery.mockImplementation(async (sql) => {
    if (/FROM helper_profiles/.test(sql)) return fallback;
    if (/FROM users(?: u)?/.test(sql)) return { rows: [user] };
    if (/FROM access_grants/.test(sql)) return { rows: [ACCESS_GRANT] };
    if (/FROM businesses b/.test(sql)) return { rows: [] };
    if (/FROM food_restaurants|FROM franchise_applications/.test(sql)) return { rows: [] };
    return fallback;
  });
}

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/helper-profile', helperProfileRoutes);
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ error: err.message, fields: err.fields }));
  return app;
}

beforeEach(() => resetMocks());

describe('helper profile booking buffer setting', () => {
  test('GET /me returns persisted booking_buffer_minutes', async () => {
    mockGrantFacts();
    mockQuery
      .mockResolvedValueOnce({
        rows: [{
          profile_headline: 'Local helper',
          booking_buffer_minutes: 30,
        }],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(buildApp()).get('/api/helper-profile/me');

    expect(res.status).toBe(200);
    expect(res.body.booking_buffer_minutes).toBe(30);
  });

  test('PUT /core persists booking_buffer_minutes', async () => {
    mockGateThen({ rows: [], rowCount: 1 });

    const res = await request(buildApp())
      .put('/api/helper-profile/core')
      .send({ booking_buffer_minutes: 45 });

    expect(res.status).toBe(200);
    expect(res.body.ok).toBe(true);

    // The gate's four SELECTs run first; the update is no longer call 0.
    const updateCall = mockQuery.mock.calls.find(([sql]) => /INSERT INTO helper_profiles/i.test(sql));
    expect(updateCall[0]).toMatch(/booking_buffer_minutes/);
    // availability_json was retired from the write; the buffer is now $17.
    expect(updateCall[1]).toContain(45);
  });

  test('PUT /core rejects invalid booking buffer values', async () => {
    mockGateThen({ rows: [], rowCount: 1 });

    const res = await request(buildApp())
      .put('/api/helper-profile/core')
      .send({ booking_buffer_minutes: 999 });

    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/booking_buffer_minutes/);
    // The gate's three read-only SELECTs now run before the handler by
    // design (the grant is re-read from the DB on every request), so the
    // old "no query at all" assertion cannot hold. What this test still
    // proves is unchanged: an invalid value never reaches a write.
    expect(mockQuery.mock.calls.some(([sql]) => /^\s*(UPDATE|INSERT|DELETE)/i.test(sql))).toBe(false);
  });

  // G-1 (Emile decision, 2026-11-19): profile routes are offering-services
  // surface, not money movement, so they run the full gate — and the gate
  // now activates on identity + terms. A helper with identity + terms but
  // no payout_setup reads their own profile here; the payout for their
  // work defaults to OxSteed Credit instead.
  test('GET /me succeeds when payout_setup is missing (identity + terms activate)', async () => {
    const incomplete = {
      ...HELPER_USER,
      w9_completed: false,
      connect_charges_enabled: false,
      connect_payouts_enabled: false,
    };
    mockGateThenAs(incomplete, { rows: [{ profile_headline: 'Fixer', booking_buffer_minutes: 30, is_listed: false }] });

    const res = await request(buildApp()).get('/api/helper-profile/me');

    expect(res.status).toBe(200);
    expect(res.body.profile_headline).toBe('Fixer');
    expect(res.body.code).toBeUndefined();
  });

  // Slice B (helper profile edit redesign): the Qualifications verified
  // callout and the Visibility trust card render from the real flags, so
  // /me must carry them. The columns already exist on helper_profiles
  // (the recommendation engine reads them server-side); this pins the
  // response surface, not the columns.
  test('GET /me returns identity and background check flags', async () => {
    mockGrantFacts();
    mockQuery
      .mockResolvedValueOnce({
        rows: [{
          profile_headline: 'Local helper',
          booking_buffer_minutes: 30,
          is_identity_verified: true,
          is_background_checked: false,
        }],
      })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });

    const res = await request(buildApp()).get('/api/helper-profile/me');

    expect(res.status).toBe(200);
    expect(res.body.is_identity_verified).toBe(true);
    expect(res.body.is_background_checked).toBe(false);
  });
});
