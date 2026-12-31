'use strict';

const { mockQuery, resetMocks } = require('./setup');
const { currentConsentRows } = require('./helpers/currentConsents');
const { TERMS_CONFIG } = require('../constants/termsConfig');
const { routeQueries } = require('./helpers/sqlRouter');

// Extra mocks needed for job controller
jest.mock('../services/matchService', () => ({
  scoreAndMatch: jest.fn().mockResolvedValue({ total: 0, notified: 0 }),
}));
jest.mock('../utils/storage', () => ({
  uploadFile:   jest.fn().mockResolvedValue('jobs/test-key.jpg'),
  getPublicUrl: jest.fn(key => `https://bucket.s3.amazonaws.com/${key}`),
  deleteFile:   jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../middleware/upload', () => ({
  array: () => (req, res, next) => { req.files = []; next(); },
}));

const express = require('express');
const request = require('supertest');
const jwt     = require('jsonwebtoken');

const jobRoutes = require('../routes/jobs');

const TOKEN_CUSTOMER = jwt.sign({ typ: 'access', sid: 'test-session',  id: 1, email: 'c@test.com', role: 'customer' }, process.env.JWT_SECRET);
const TOKEN_HELPER   = jwt.sign({ typ: 'access', sid: 'test-session',  id: 2, email: 'h@test.com', role: 'helper'   }, process.env.JWT_SECRET);

const stripe = require('stripe')();
const jobController = require('../controllers/jobController');
const storage = require('../utils/storage');

const MOCK_USER_CUSTOMER = {
  id: 1, first_name: 'Alice', last_name: 'Smith', email: 'c@test.com',
  phone: null, role: 'customer', email_verified: true, is_verified: false, is_active: true,
  onboarding_status: 'active', onboarding_completed: true,
  contact_completed: true, profile_completed: true,
  tier_selected: true, w9_completed: false, terms_accepted: true,
  membership_tier: 'free', id_verified: false, background_check_passed: false,
  city: 'Austin', state: 'TX', zip_code: '78701',
  display_name_preference: 'first_name', business_name: null,
  didit_status: 'verified', didit_verified_at: new Date(), didit_enforcement_required: false,
};

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/jobs', jobRoutes);
  return app;
}
const auth = (r, token = TOKEN_CUSTOMER) => r.set('Authorization', `Bearer ${token}`);

// Each authenticated request fires the middleware DB lookup first
// Route-based mocks for createJob: auth lookup + INSERT (inside a transaction).
function mockCreate(newJob) {
  return routeQueries(mockQuery, [
    [/FROM users u/, { rows: [MOCK_USER_CUSTOMER] }],
    [/FROM user_consents/, { rows: currentConsentRows() }],
    [/INSERT INTO jobs/, { rows: [newJob] }],
  ]);
}
const insertParams = (calls) => calls.find((c) => /INSERT INTO jobs/.test(c.sql)).params;

function mockAuth(user = MOCK_USER_CUSTOMER, ...extras) {
  mockQuery.mockResolvedValueOnce({ rows: [user] });
  extras.forEach(e => mockQuery.mockResolvedValueOnce(e));
}

beforeEach(() => {
  resetMocks();
  jest.clearAllMocks();
  storage.deleteFile.mockResolvedValue(undefined);
});

// ── GET /api/jobs ─────────────────────────────────────────────────────────────
describe('GET /api/jobs', () => {
  test('returns job list (public - no auth required)', async () => {
    mockQuery
      .mockResolvedValueOnce({ rows: [
        { id: 10, title: 'Fix my fence', status: 'published', location_city: 'Austin' },
      ] })
      .mockResolvedValueOnce({ rows: [{ count: '1' }] }); // COUNT query

    const res = await request(buildApp()).get('/api/jobs');
    expect(res.status).toBe(200);
    expect(res.body).toHaveProperty('jobs');
    expect(mockQuery.mock.calls[0][0]).toMatch(/u\.deleted_at IS NULL/);
    expect(mockQuery.mock.calls[0][0]).toMatch(/u\.email_verified = TRUE/);
    expect(mockQuery.mock.calls[0][0]).toMatch(/u\.onboarding_completed = TRUE/);
    expect(mockQuery.mock.calls[0][0]).toMatch(/j\.expires_at IS NULL OR j\.expires_at > NOW/);
  });
});

// ── GET /api/jobs/:id ─────────────────────────────────────────────────────────
describe('GET /api/jobs/:id', () => {
  test('returns 404 for unknown job', async () => {
    mockAuth();
    mockQuery.mockResolvedValueOnce({ rows: [] });
    const res = await auth(request(buildApp()).get('/api/jobs/999'));
    expect(res.status).toBe(404);
  });

  test('returns job details', async () => {
    mockAuth();
    mockQuery.mockResolvedValueOnce({ rows: [
      { id: 10, title: 'Fix my fence', status: 'published', client_id: 1 },
    ] });
    const res = await auth(request(buildApp()).get('/api/jobs/10'));
    expect(res.status).toBe(200);
  });
});

// ── POST /api/jobs ────────────────────────────────────────────────────────────
describe('POST /api/jobs', () => {
  const validBody = {
    title:        'Replace broken fence panel on north side of property',
    description:  'The fence panel on the north side fell over in the storm. Need it replaced with same cedar wood. About 8 feet wide.',
    location_city: 'Austin',
    location_country: 'US',
  };

  test('removes uploaded media when the job transaction fails', async () => {
    storage.getPublicUrl.mockImplementation((key) => `https://oxsteed.com/api/storage/public/${key}`);
    storage.uploadFile
      .mockResolvedValueOnce('jobs/first.jpg')
      .mockResolvedValueOnce('jobs/second.jpg');
    routeQueries(mockQuery, [
      [/INSERT INTO jobs/, new Error('job insert unavailable')],
    ]);

    const next = jest.fn();
    await jobController.createJob({
      user: MOCK_USER_CUSTOMER,
      body: validBody,
      files: [
        { buffer: Buffer.from('first'), originalname: 'first.jpg', mimetype: 'image/jpeg' },
        { buffer: Buffer.from('second'), originalname: 'second.jpg', mimetype: 'image/jpeg' },
      ],
    }, { status: jest.fn().mockReturnThis(), json: jest.fn() }, next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'job insert unavailable' }));
    expect(storage.deleteFile).toHaveBeenCalledWith('jobs/first.jpg');
    expect(storage.deleteFile).toHaveBeenCalledWith('jobs/second.jpg');
  });

  test('removes uploaded media when a public URL cannot be generated', async () => {
    storage.getPublicUrl.mockReturnValue(null);
    storage.uploadFile.mockResolvedValueOnce('jobs/no-url.jpg');

    const next = jest.fn();
    await jobController.createJob({
      user: MOCK_USER_CUSTOMER,
      body: validBody,
      files: [
        { buffer: Buffer.from('image'), originalname: 'no-url.jpg', mimetype: 'image/jpeg' },
      ],
    }, { status: jest.fn().mockReturnThis(), json: jest.fn() }, next);

    expect(next).toHaveBeenCalledWith(expect.objectContaining({ code: 'job_media_url_unavailable' }));
    expect(storage.deleteFile).toHaveBeenCalledWith('jobs/no-url.jpg');
  });

  test('returns 422 with a localizable code when title is too short', async () => {
    mockAuth(MOCK_USER_CUSTOMER, { rows: currentConsentRows() });
    const res = await auth(
      request(buildApp()).post('/api/jobs').send({ ...validBody, title: 'Short' })
    );
    expect(res.status).toBe(422);
    expect(res.body.fields.title).toBe('too_short');
  });

  test('returns 422 when description is too short', async () => {
    mockAuth(MOCK_USER_CUSTOMER, { rows: currentConsentRows() });
    const res = await auth(
      request(buildApp()).post('/api/jobs').send({ ...validBody, description: 'Too short' })
    );
    expect(res.status).toBe(422);
    expect(res.body.fields.description).toBe('too_short');
  });

  test('returns 422 when location_city is missing (legacy `location` key mirrored)', async () => {
    mockAuth(MOCK_USER_CUSTOMER, { rows: currentConsentRows() });
    const res = await auth(
      request(buildApp()).post('/api/jobs').send({ ...validBody, location_city: '' })
    );
    expect(res.status).toBe(422);
    expect(res.body.fields.location_city).toBe('required');
    expect(res.body.fields.location).toBe('required');
  });

  test('returns 422 when the budget range is inverted', async () => {
    mockAuth(MOCK_USER_CUSTOMER, { rows: currentConsentRows() });
    const res = await auth(
      request(buildApp()).post('/api/jobs').send({ ...validBody, budget_type: 'range', budget_min: 300, budget_max: 100 })
    );
    expect(res.status).toBe(422);
    expect(res.body.fields.budget_max_cents).toBe('budget_order');
  });

  test('creates job and returns 201', async () => {
    const newJob = { id: 42, title: validBody.title, status: 'published', client_id: 1 };
    const calls = mockCreate(newJob);
    const res = await auth(
      request(buildApp()).post('/api/jobs').send(validBody)
    );
    expect(res.status).toBe(201);
    expect(res.body).toHaveProperty('id');
    // The publish event commits with the insert (transactional outbox).
    expect(calls.some((c) => /INSERT INTO job_event_outbox/.test(c.sql) && c.params[1] === 'job.published')).toBe(true);
  });

  test('customer-first accounts can post without a helper role or grant', async () => {
    const newJob = { id: 43, title: validBody.title, status: 'published', client_id: 1 };
    mockCreate(newJob);
    const res = await auth(
      request(buildApp()).post('/api/jobs').send(validBody)
    );
    expect(res.status).toBe(201);
    expect(res.body.client_id).toBe(1);
    const insert = insertParams(mockQuery.mock.calls.map(([sql, params]) => ({ sql, params })));
    expect(insert[0]).toBe(1);
  });

  test('never returns exact coordinates', async () => {
    const newJob = { id: 46, title: validBody.title, status: 'published', client_id: 1, location_lat: 30.1, location_lng: -97.7, location_point: 'POINT', location_approx_lat: 30.12 };
    mockCreate(newJob);
    const res = await auth(request(buildApp()).post('/api/jobs').send({ ...validBody, location_lat: 30.1, location_lng: -97.7 }));
    expect(res.status).toBe(201);
    expect(res.body.location_lat).toBeUndefined();
    expect(res.body.location_lng).toBeUndefined();
    expect(res.body.location_point).toBeUndefined();
    expect(res.body.location_approx_lat).toBe(30.12);
  });

  test.each([
    [0, -73.5, 0, -73.5],
    [51.5, 0, 51.5, 0],
    [0, 0, 0, 0],
    ['0', '-73.5', 0, -73.5],
    ['51.5', '0', 51.5, 0],
  ])('valid paired coordinates %p/%p keep exact zero and fuzzed public pair', async (lat, lng, expectedLat, expectedLng) => {
    const calls = mockCreate({ id: 94, title: validBody.title, status: 'published', client_id: 1, location_lat: expectedLat, location_lng: expectedLng, location_point: 'POINT' });
    const res = await auth(request(buildApp()).post('/api/jobs').send({ ...validBody, location_lat: lat, location_lng: lng }));
    expect(res.status).toBe(201);
    const insert = calls.find((c) => /INSERT INTO jobs/.test(c.sql));
    expect(insert.sql).toContain('ST_MakePoint($20::float,$19::float)');
    expect(insert.params.slice(18, 20)).toEqual([expectedLat, expectedLng]);
    expect(Number.isFinite(insert.params[20])).toBe(true);
    expect(Number.isFinite(insert.params[21])).toBe(true);
    expect(Math.abs(insert.params[20] - expectedLat)).toBeLessThan(0.03);
    expect(Math.abs(insert.params[21] - expectedLng)).toBeLessThan(0.03);
    expect(res.body.location_lat).toBeUndefined();
    expect(res.body.location_lng).toBeUndefined();
  });

  test.each([{}, { location_lat: null, location_lng: null }, { location_lat: '', location_lng: ' ' }])(
    'missing paired coordinates %p stay absent without inventing a point or fuzzed location', async (coords) => {
      const calls = mockCreate({ id: 95, title: validBody.title, status: 'published', client_id: 1 });
      const res = await auth(request(buildApp()).post('/api/jobs').send({ ...validBody, ...coords }));
      expect(res.status).toBe(201);
      const insert = calls.find((c) => /INSERT INTO jobs/.test(c.sql));
      expect(insert.sql).not.toContain('ST_MakePoint');
      expect(insert.params.slice(18, 22)).toEqual([null, null, null, null]);
    }
  );

  test.each([
    { location_lat: 0 },
    { location_lng: 0 },
    { location_lat: 91, location_lng: 0 },
    { location_lat: 0, location_lng: 'bad' },
    { location_lat: false, location_lng: 0 },
    { location_lat: 0, location_lng: null },
  ])('invalid or lone coordinates %p fail schema before insert', async (coords) => {
    mockAuth(MOCK_USER_CUSTOMER, { rows: currentConsentRows() });
    const res = await auth(request(buildApp()).post('/api/jobs').send({ ...validBody, ...coords }));
    expect(res.status).toBe(422);
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO jobs/.test(sql))).toBe(false);
  });

  test('stores app budget payload with currency and canonical cents', async () => {
    const newJob = {
      id: 45,
      title: validBody.title,
      status: 'published',
      client_id: 1,
      currency_code: 'GHS',
      budget_min_cents: 8500,
      budget_max_cents: 8500,
    };
    const calls = mockCreate(newJob);

    const res = await auth(
      request(buildApp()).post('/api/jobs').send({
        ...validBody,
        budget: 85,
        currency_code: 'ghs',
      }),
    );

    expect(res.status).toBe(201);
    expect(insertParams(calls)[32]).toBe('GHS');
    expect(insertParams(calls)[33]).toBe(8500);
    expect(insertParams(calls)[34]).toBe(8500);
  });

  test.each([
    ['JPY', { budget: '1234' }, 1234, 1234],
    ['KWD', { budget: '1.234' }, 1234, 1.234],
    ['JPY', { budget_type: 'fixed', budget_min_cents: '1234', budget_max_cents: '1234' }, 1234, 1234],
    ['KWD', { budget_type: 'hourly', budget_min_cents: '1234' }, 1234, 1.234],
    ['CAD', { budget_type: 'fixed', budget_min_cents: '1234', budget_max: '12.34' }, 1234, 12.34],
  ])('explicit %s creation stores native minor units and mirrored native major value', async (currency, money, expectedMinor, expectedMajor) => {
    const calls = mockCreate({ id: 90, title: validBody.title, status: 'published', client_id: 1, currency_code: currency, budget_min_cents: expectedMinor });
    const res = await auth(request(buildApp()).post('/api/jobs').send({ ...validBody, currency_code: currency, ...money }));
    expect(res.status).toBe(201);
    const inserted = insertParams(calls);
    expect(inserted[32]).toBe(currency);
    expect(inserted[33]).toBe(expectedMinor);
    expect(inserted[6]).toBe(expectedMajor);
    if (money.budget_type === 'hourly') expect(inserted[34]).toBeNull();
    else expect(inserted[34]).toBe(expectedMinor);
  });

  test.each([
    [{ currency_code: 'USDxxx', budget: '10' }, 'currency_code'],
    [{ currency_code: 'ZZZ', budget: '10' }, 'currency_code'],
    [{ currency_code: 'JPY', budget: '1.5' }, 'budget_min_cents'],
    [{ currency_code: 'KWD', budget: '1.2345' }, 'budget_min_cents'],
    [{ currency_code: 'USD', budget: '1e2' }, 'budget_min_cents'],
    [{ currency_code: 'JPY', budget_type: 'fixed', budget_min_cents: '1e2' }, 'budget_min_cents'],
    [{ currency_code: 'USD', budget_type: 'fixed', budget_min_cents: 1500, budget_min: '16' }, 'budget_min_cents'],
    [{ currency_code: 'JPY', budget_type: 'fixed', budget_min_cents: 100000000 }, 'budget_min_cents'],
  ])('rejects invalid explicit budget %p before upload or insert', async (money, field) => {
    mockAuth(MOCK_USER_CUSTOMER, { rows: currentConsentRows() });
    const res = await auth(request(buildApp()).post('/api/jobs').send({ ...validBody, ...money }));
    expect([400, 422]).toContain(res.status);
    expect(res.body.fields[field]).toBeTruthy();
    expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO jobs/.test(sql))).toBe(false);
    expect(storage.uploadFile).not.toHaveBeenCalled();
  });

  test('omitted currency preserves two-decimal legacy default, rejects ambiguous country-derived JPY budget', async () => {
    const saved = process.env.FEATURE_PAYMENT_RAILS;
    try {
      process.env.FEATURE_PAYMENT_RAILS = 'true';
      const calls = mockCreate({ id: 91, title: validBody.title, status: 'published', client_id: 1, currency_code: 'CAD' });
      const res = await auth(request(buildApp()).post('/api/jobs').send({ ...validBody, location_country: 'CA', budget: '12.34' }));
      expect(res.status).toBe(201);
      expect(insertParams(calls).slice(32, 35)).toEqual(['CAD', 1234, 1234]);
      resetMocks();
      mockAuth(MOCK_USER_CUSTOMER, { rows: currentConsentRows() });
      const rejected = await auth(request(buildApp()).post('/api/jobs').send({ ...validBody, location_country: 'JP', budget: '1234' }));
      expect(rejected.status).toBe(422);
      expect(rejected.body.fields.currency_code).toBeTruthy();
      expect(mockQuery.mock.calls.some(([sql]) => /INSERT INTO jobs/.test(sql))).toBe(false);
    } finally {
      if (saved === undefined) delete process.env.FEATURE_PAYMENT_RAILS;
      else process.env.FEATURE_PAYMENT_RAILS = saved;
    }
  });

  test('open-to-bids accepts explicit supported non-two-decimal currency without budget', async () => {
    const calls = mockCreate({ id: 92, title: validBody.title, status: 'published', client_id: 1, currency_code: 'JPY' });
    const res = await auth(request(buildApp()).post('/api/jobs').send({ ...validBody, budget_type: 'open', currency_code: 'JPY' }));
    expect(res.status).toBe(201);
    expect(insertParams(calls).slice(32, 35)).toEqual(['JPY', null, null]);
  });

  test('creates job with uploaded media urls from the iOS payload', async () => {
    const mediaUrls = [
      'https://oxsteed.com/api/storage/public/jobs/fence-before.jpg',
      'https://oxsteed.com/api/storage/public/jobs/fence-closeup.jpg',
    ];
    const newJob = {
      id: 43,
      title: validBody.title,
      status: 'published',
      client_id: 1,
      media_urls: mediaUrls,
    };
    const calls = mockCreate(newJob);

    const res = await auth(
      request(buildApp()).post('/api/jobs').send({
        ...validBody,
        media_urls: mediaUrls,
      }),
    );

    expect(res.status).toBe(201);
    expect(res.body.media_urls).toEqual(mediaUrls);
    expect(insertParams(calls)[23]).toEqual(mediaUrls);
  });

  test('creates recurring job using recurrence from the mobile payload', async () => {
    const newJob = {
      id: 44,
      title: validBody.title,
      status: 'published',
      client_id: 1,
      recurrence: 'monthly',
    };
    const calls = mockCreate(newJob);

    const res = await auth(
      request(buildApp()).post('/api/jobs').send({
        ...validBody,
        recurrence: 'monthly',
      }),
    );

    expect(res.status).toBe(201);
    expect(res.body.recurrence).toBe('monthly');
    expect(insertParams(calls)[28]).toBe('monthly');
  });
});

// ── POST /api/jobs/assign ─────────────────────────────────────────────────────
describe('POST /api/jobs/assign', () => {
  const reviewed={expected_bid_amount_cents:25000,expected_bid_currency:'USD',expected_bid_updated_at:'2026-12-01T10:00:00.000Z'};
  const JOB = {
    id: '10', client_id: 1, status: 'published', version: 4, revision: 2, title: 'Fix my fence',
    location_city: 'Austin', location_state: 'TX', scheduled_start_at: null, deleted_at: null,
  };
  const PENDING_BID = { id: 20, job_id: '10', helper_id: 2, status: 'pending', eta_hours: 2, amount: '250.00', amount_cents: 25000, currency_code:'USD',updated_at:'2026-12-01T10:00:00.000Z',job_revision: 2, needs_reconfirm: false, expires_at: new Date(Date.now() + 3600e3) };
  // Domain 6 enforce contract (ACCESS_HELPER_ENFORCEMENT=enforce):
  // assignHelper calls assertHelperCanBeHired, which calls
  // accessService.can(helperId, 'helper.offer_services') -> loadFacts
  // (users, access_grants, businesses). Without a grant the assign 409s
  // with helper_access_inactive even though the bid itself is fine. The
  // fixture helper holds an active grant with the provenance the legacy
  // backfill writes (services/access/legacyMapping.js).
  const ACCESS_GRANT = {
    id: 1, capability: 'helper.offer_services', subject_type: 'self', subject_id: null,
    status: 'active', expires_at: null, provenance: 'legacy_backfill', version: 1,
  };
  const HELPER_EVIDENCE = {
    id: 2, role: 'helper', is_active: true, id_verified: true,
    terms_accepted: true, terms_accepted_at: new Date(), terms_version: TERMS_CONFIG.terms_of_service.version,
    // G-1 (Emile decision, 2026-11-19): assignHelper calls
    // assertHelperCanBeHired, which requires the helper to be activated
    // on identity + terms. payout_setup is no longer an activation
    // requirement: the fixture helper may carry W-9 + Connect, but the
    // success-path tests do not depend on them.
    w9_completed: true, didit_status: 'verified', didit_verified_at: new Date(),
    connect_charges_enabled: true, connect_payouts_enabled: true,
  };
  // G-1 (Emile decision, 2026-11-19): identity + terms only, no
  // payout_setup. Assigning to this helper now succeeds: the helper is
  // activated, and the payout for the work defaults to OxSteed Credit.
  const INCOMPLETE_HELPER_EVIDENCE = {
    ...HELPER_EVIDENCE,
    w9_completed: false,
    connect_charges_enabled: false,
    connect_payouts_enabled: false,
  };
  const ACCESS_FACT_ROUTES = (evidence = HELPER_EVIDENCE) => [
    [/FROM users WHERE id = \$1/, { rows: [evidence] }],
    [/FROM access_grants WHERE user_id = \$1/, { rows: [ACCESS_GRANT] }],
    [/FROM businesses b/, { rows: [] }],
    [/FROM restaurant_locations rl/, { rows: [] }],
    [/SELECT u\.id, u\.terms_accepted[\s\S]*LEFT JOIN connect_accounts ca/, { rows: [evidence] }],
    [/FROM food_restaurants WHERE owner_user_id/, { rows: [] }],
    [/FROM franchise_applications/, { rows: [] }],
  ];
  const assignRoutes = ({ job = JOB, bid = PENDING_BID, evidence = HELPER_EVIDENCE } = {}) => [
    ...ACCESS_FACT_ROUTES(evidence),
    [/FROM users u/, { rows: [MOCK_USER_CUSTOMER] }],
    [/FROM user_consents/, { rows: currentConsentRows() }],
    [/SELECT job_id FROM bids WHERE id = \$1/, { rows: [{ job_id: '10' }] }],
    [/SELECT \* FROM jobs WHERE id = \$1 FOR UPDATE/, { rows: [job] }],
    [/FROM bids WHERE id = \$1 AND job_id = \$2 FOR UPDATE/, { rows: [bid] }],
    [/UPDATE bids SET status = 'accepted'/, { rows: [{ ...bid, status: 'accepted' }] }],
    [/FROM helper_cancellation_policies/, { rows: [{ helper_id: 2, oxsteed_enabled: false, custom_enabled: true, custom_policy: { payment_mode: 'direct' } }] }],
    [/UPDATE jobs SET\s+assigned_helper_id/, { rows: [{ ...job, assigned_helper_id: 2, status: 'accepted', version: job.version + 1, location_lat: 30.1, location_lng: -97.7 }] }],
  ];

  test('customer accepts a pending bid with direct payment and assigns the job', async () => {
    const calls = routeQueries(mockQuery, assignRoutes());

    const res = await auth(
      request(buildApp()).post('/api/jobs/assign').send({ ...reviewed,bid_id: 20, payment_method: 'off_platform' })
    );

    expect(res.status).toBe(200);
    expect(res.body.job.status).toBe('accepted');
    expect(res.body.job.assigned_helper_id).toBe(2);
    expect(res.body.job.location_lat).toBeUndefined();
    expect(res.body.bid.status).toBe('accepted');
    expect(res.headers.etag).toBe('W/"job-10-v5"');
    const acceptBidCall = calls.find(({ sql }) => String(sql).includes('payment_method = $1'));
    expect(acceptBidCall.params[0]).toBe('off_platform');
    expect(JSON.parse(acceptBidCall.params[1]).type).toBe('custom');
    // Lock order jobs → bids.
    const jobLock = calls.findIndex((c) => /FROM jobs WHERE id = \$1 FOR UPDATE/.test(c.sql));
    const bidLock = calls.findIndex((c) => /FROM bids WHERE id = \$1 AND job_id = \$2 FOR UPDATE/.test(c.sql));
    expect(jobLock).toBeGreaterThan(-1);
    expect(jobLock).toBeLessThan(bidLock);
  });

  test('accepts from negotiating status', async () => {
    routeQueries(mockQuery, assignRoutes({ job: { ...JOB, status: 'negotiating' } }));
    const res = await auth(request(buildApp()).post('/api/jobs/assign').send({ ...reviewed,bid_id: 20, payment_method: 'off_platform' }));
    expect(res.status).toBe(200);
  });

  // G-1 (Emile decision, 2026-11-19): a customer CAN assign a job to a
  // helper who has not completed payout_setup. assertHelperCanBeHired
  // passes on identity + terms; the payout defaults to OxSteed Credit.
  test('assigns to a helper missing payout_setup (payout defaults to Credit)', async () => {
    routeQueries(mockQuery, assignRoutes({ evidence: INCOMPLETE_HELPER_EVIDENCE }));
    const res = await auth(request(buildApp()).post('/api/jobs/assign').send({ ...reviewed,bid_id: 20, payment_method: 'off_platform' }));
    expect(res.status).toBe(200);
    expect(res.body.job.status).toBe('accepted');
    expect(res.body.job.assigned_helper_id).toBe(2);
    expect(res.body.bid.status).toBe('accepted');
  });

  test('missing reviewed fields reject before assignment; owner can reload and retry',async()=>{
    const calls=routeQueries(mockQuery,assignRoutes());
    const res=await auth(request(buildApp()).post('/api/jobs/assign').send({bid_id:20,payment_method:'off_platform'}));
    expect(res.status).toBe(409);expect(res.body.code).toBe('bid_changed');
    expect(calls.some(c=>/UPDATE bids SET status = 'accepted'/.test(c.sql))).toBe(false);
  });
  test('changed bid revision rejects even unchanged amount and currency',async()=>{
    const calls=routeQueries(mockQuery,assignRoutes({bid:{...PENDING_BID,updated_at:'2026-12-01T10:00:00.001Z'}}));
    const res=await auth(request(buildApp()).post('/api/jobs/assign').send({...reviewed,bid_id:20,payment_method:'off_platform'}));
    expect(res.status).toBe(409);expect(res.body.code).toBe('bid_changed');
    expect(calls.some(c=>/UPDATE bids SET status = 'accepted'/.test(c.sql))).toBe(false);
  });
  test('rejects hire when the displayed bid amount changed before acceptance',async()=>{
    const calls=routeQueries(mockQuery,assignRoutes({bid:{...PENDING_BID,amount:300,amount_cents:30000,currency_code:'USD'}}));
    const res=await auth(request(buildApp()).post('/api/jobs/assign').send({bid_id:20,payment_method:'off_platform',...reviewed}));
    expect(res.status).toBe(409);expect(res.body.code).toBe('bid_changed');
    expect(calls.some(c=>/UPDATE bids SET status = 'accepted'/.test(c.sql))).toBe(false);
  });
  test('refuses a bid that must be reconfirmed after a material edit', async () => {
    routeQueries(mockQuery, assignRoutes({ job: { ...JOB, revision: 3 }, bid: { ...PENDING_BID, job_revision: 2, needs_reconfirm: true } }));
    const res = await auth(request(buildApp()).post('/api/jobs/assign').send({ ...reviewed,bid_id: 20, payment_method: 'off_platform' }));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('bid_needs_reconfirm');
  });

  test('refuses an expired bid', async () => {
    routeQueries(mockQuery, assignRoutes({ bid: { ...PENDING_BID, expires_at: new Date(Date.now() - 1000) } }));
    const res = await auth(request(buildApp()).post('/api/jobs/assign').send({ ...reviewed,bid_id: 20, payment_method: 'off_platform' }));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('bid_expired');
  });

  test('race guard: the customer\'s stale job version fails with 412 under If-Match', async () => {
    routeQueries(mockQuery, assignRoutes());
    const res = await auth(request(buildApp()).post('/api/jobs/assign')
      .set('If-Match', 'W/"job-10-v3"')
      .send({ ...reviewed,bid_id: 20, payment_method: 'off_platform' }));
    expect(res.status).toBe(412);
    expect(res.body.code).toBe('precondition_failed');
    expect(res.headers.etag).toBe('W/"job-10-v4"');
  });

  test('race guard: expected_job_version mismatch is a 409', async () => {
    routeQueries(mockQuery, assignRoutes());
    const res = await auth(request(buildApp()).post('/api/jobs/assign').send({ ...reviewed,bid_id: 20, payment_method: 'off_platform', expected_job_version: 2 }));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('version_conflict');
  });

  test('non-owners cannot accept bids', async () => {
    routeQueries(mockQuery, assignRoutes({ job: { ...JOB, client_id: 99 } }));
    const res = await auth(request(buildApp()).post('/api/jobs/assign').send({ ...reviewed,bid_id: 20, payment_method: 'off_platform' }));
    expect(res.status).toBe(403);
  });

  test('rejects protected OxSteed job payment while platform job payments are coming soon', async () => {
    mockAuth(MOCK_USER_CUSTOMER);
    // This test exercises the coming-soon gate, so the feature flag must be
    // off even though the shared setup enables it for other suites.
    const previous = process.env.FEATURE_PAYMENTS_ENABLED;
    process.env.FEATURE_PAYMENTS_ENABLED = 'false';
    try {
      const res = await auth(
        request(buildApp()).post('/api/jobs/assign').send({ bid_id: 20, payment_method: 'oxsteed' })
      );

      expect(res.status).toBe(503);
      expect(res.body.code).toBe('platform_job_payments_coming_soon');
    } finally {
      if (previous === undefined) delete process.env.FEATURE_PAYMENTS_ENABLED;
      else process.env.FEATURE_PAYMENTS_ENABLED = previous;
    }
  });
});

// ── POST /api/jobs/:id/cancel ─────────────────────────────────────────────────
describe('POST /api/jobs/:id/cancel', () => {
  test('returns 404 when job not found', async () => {
    mockAuth(MOCK_USER_CUSTOMER, { rows: [] });
    const res = await auth(request(buildApp()).post('/api/jobs/999/cancel'));
    expect(res.status).toBe(404);
  });

  test('returns 404 when user does not own the job', async () => {
    // cancelJob does a single UPDATE WHERE client_id = $2; returns empty when not owner
    mockAuth(MOCK_USER_CUSTOMER, { rows: [] });
    const res = await auth(request(buildApp()).post('/api/jobs/10/cancel'));
    expect(res.status).toBe(404);
  });
});

// ── GET /api/jobs/me/list ─────────────────────────────────────────────────────
describe('GET /api/jobs/me/list', () => {
  test('returns authenticated user\'s jobs', async () => {
    mockAuth(MOCK_USER_CUSTOMER, { rows: [{ id: 10, title: 'My Job', client_id: 1 }] });
    const res = await auth(request(buildApp()).get('/api/jobs/me/list'));
    expect(res.status).toBe(200);
  });

  test('returns 401 without auth', async () => {
    const res = await request(buildApp()).get('/api/jobs/me/list');
    expect(res.status).toBe(401);
  });
});

// ── POST /api/jobs/:id/complete ───────────────────────────────────────────────
describe('POST /api/jobs/:id/complete', () => {
  test('helper completes in_progress job (no escrow capture)', async () => {
    const helperUser = {
      ...MOCK_USER_CUSTOMER,
      id: 2,
      email: 'h@test.com',
      role: 'helper',
    };
    // Fix round 8: completion locks the job row first (canonical
    // job -> payment order), so route by SQL instead of a blind
    // once-queue the lock query would shift by one.
    routeQueries(mockQuery, [
      [/FROM users u/, { rows: [helperUser] }],
      [/SELECT \* FROM jobs WHERE id = \$1 FOR UPDATE/, { rows: [{ id: 10, client_id: 1, assigned_helper_id: 2, status: 'in_progress', job_type: 'one_time', transaction_mode: 'guided_protected', metadata: {} }] }],
      [/FROM work_agreement_change_orders/, { rows: [] }], // no proposed change order
      // D-472 gate: no site, exempt
      [/SELECT location_address, attendance_confirmed_at, arrived_at FROM jobs/,
        { rows: [{ location_address: null, attendance_confirmed_at: null, arrived_at: null }] }],
      [/UPDATE jobs SET\s+status = 'completed'/,
        { rows: [{ id: 10, status: 'completed', client_id: 1, assigned_helper_id: 2 }], rowCount: 1 }],
      [/FROM jobs/, { rows: [{
        id: 10,
        client_id: 1,
        assigned_helper_id: 2,
        status: 'in_progress',
        job_type: 'one_time',
        job_type_label: 'One-Time',
      }] }],
    ]);
    const res = await auth(
      request(buildApp()).post('/api/jobs/10/complete').send({}),
      TOKEN_HELPER,
    );
    expect(res.status).toBe(200);
    expect(res.body.job.status).toBe('completed');
  });

  test('customer completes tier-3 escrow job and captures authorized payment', async () => {
    stripe.paymentIntents.retrieve.mockResolvedValueOnce({
      id: 'pi_t3',
      status: 'requires_capture',
    });
    stripe.paymentIntents.capture.mockResolvedValueOnce({
      charges: { data: [{ id: 'ch_job_complete' }] },
      amount_received: 10000,
    });
    // Fix round 8: completion locks job -> payment and capture
    // re-reads the payment FOR UPDATE, refusing refunded holds
    // and refund attempts before Stripe. Route each real query:
    // the locked row is the same authorized direct-charge row
    // the authorized lookup returns, the refund-attempt table
    // exists (migration 597) with no attempts, and the guarded
    // capture UPDATE matches exactly one row.
    const authorizedPayment = {
      id: 5, job_id: 10, amount: 100, currency: 'usd',
      stripe_payment_intent_id: 'pi_t3', stripe_account_id: 'acct_x',
      destination_account_id: null, status: 'authorized',
      charge_model: 'direct', capture_amount_cents: null,
      pending_increase_cents: 0, refunded_amount: 0,
      payment_hold_status: null, metadata: {},
    };
    const calls = routeQueries(mockQuery, [
      [/FROM users u/, { rows: [MOCK_USER_CUSTOMER] }],
      [/SELECT \* FROM jobs WHERE id = \$1 FOR UPDATE/, { rows: [{ id: 10, client_id: 1, assigned_helper_id: 2, status: 'in_progress', job_type: 'one_time', transaction_mode: 'guided_protected', metadata: {} }] }],
      [/FROM work_agreement_change_orders/, { rows: [] }],
      [/SELECT location_address, attendance_confirmed_at, arrived_at FROM jobs/,
        { rows: [{ location_address: null, attendance_confirmed_at: null, arrived_at: null }] }],
      [/FROM payments WHERE job_id = \$1 AND status = 'authorized'/,
        { rows: [authorizedPayment] }],
      [/SELECT \* FROM payments WHERE id = \$1 FOR UPDATE/,
        { rows: [authorizedPayment] }],
      [/to_regclass\('payment_refund_attempts'\)/,
        { rows: [{ t: 'payment_refund_attempts' }] }],
      [/FROM payment_refund_attempts/, { rows: [] }],
      [/FROM disputes/, { rows: [] }],
      [/UPDATE payments\s+SET status = \$1/, { rows: [], rowCount: 1 }],
      [/UPDATE jobs SET payout_status/, { rows: [], rowCount: 1 }],
      [/INSERT INTO admin_audit_log/, { rows: [], rowCount: 1 }],
      [/UPDATE jobs SET\s+status = 'completed'/,
        { rows: [{ id: 10, status: 'completed', client_id: 1, assigned_helper_id: 2 }], rowCount: 1 }],
      [/FROM jobs/, { rows: [{ id: 10, client_id: 1, assigned_helper_id: 2,
        status: 'in_progress', job_type: 'one_time', job_type_label: 'One-Time',
        transaction_mode: 'guided_protected' }] }],
    ]);
    const res = await auth(request(buildApp()).post('/api/jobs/10/complete').send({}));
    expect(res.status).toBe(200);
    expect(stripe.paymentIntents.capture).toHaveBeenCalled();
    expect(res.body.job.status).toBe('completed');
    expect(calls.some(c => /INSERT INTO admin_audit_log/.test(c.sql))).toBe(true);
    // Canonical lock order: job row before payment row.
    const jobLockIdx = calls.findIndex(c => /SELECT \* FROM jobs WHERE id = \$1 FOR UPDATE/.test(c.sql));
    const payLockIdx = calls.findIndex(c => /SELECT \* FROM payments WHERE id = \$1 FOR UPDATE/.test(c.sql));
    expect(jobLockIdx).toBeGreaterThanOrEqual(0);
    expect(payLockIdx).toBeGreaterThan(jobLockIdx);
  });

  test('tier-looking labels alone do not trigger escrow capture (fail closed)', async () => {
    stripe.paymentIntents.capture.mockClear();
    // Routed by SQL for the same fix-round-8 job lock as above;
    // the lock must not turn a non-tier-3 job into a capture.
    routeQueries(mockQuery, [
      [/FROM users u/, { rows: [MOCK_USER_CUSTOMER] }],
      [/SELECT \* FROM jobs WHERE id = \$1 FOR UPDATE/, { rows: [{ id: 10, client_id: 1, assigned_helper_id: 2, status: 'in_progress', job_type: 'tier3_escrow', job_type_label: 'Escrow Protected', transaction_mode: 'direct', metadata: {} }] }],
      [/FROM work_agreement_change_orders/, { rows: [] }], // no proposed change order
      [/SELECT location_address, attendance_confirmed_at, arrived_at FROM jobs/,
        { rows: [{ location_address: null, attendance_confirmed_at: null, arrived_at: null }] }],
      [/UPDATE jobs SET\s+status = 'completed'/,
        { rows: [{ id: 10, status: 'completed', client_id: 1, assigned_helper_id: 2 }], rowCount: 1 }],
      [/FROM jobs/, { rows: [{
        id: 10,
        client_id: 1,
        assigned_helper_id: 2,
        status: 'in_progress',
        // Legacy substring bait: must NOT count as tier-3 without the enum.
        job_type: 'tier3_escrow',
        job_type_label: 'Escrow Protected',
        transaction_mode: 'direct',
      }] }],
    ]);
    const res = await auth(request(buildApp()).post('/api/jobs/10/complete').send({}));
    expect(res.status).toBe(200);
    expect(res.body.job.status).toBe('completed');
    expect(stripe.paymentIntents.capture).not.toHaveBeenCalled();
  });
});
