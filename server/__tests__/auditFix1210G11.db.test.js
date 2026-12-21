'use strict';

// Audit auto-fix 2026-12-10, Group 11 slice D: G11-A17 (price filter
// validation), G11-A18 (server-side sub-type filter), G11-B16 (monthly
// revenue bucketed by payment month), G11-B17 (extension today-floor).
// Runs against a dedicated fresh database (credit_statement_test_d) so
// batch fixtures never pollute the shared credit_statement_test DB.
// The suite skips otherwise (same pattern as the other disposable-DB
// suites); CI runs it in the unsharded job.

jest.unmock('pg');
jest.unmock('../db');
jest.unmock('../utils/transaction');

const { randomUUID } = require('node:crypto');
const express = require('express');
const request = require('supertest');

const dbUrl = process.env.STATEMENT_TEST_DATABASE_URL || '';

function isDisposableDb(value) {
  try {
    const url = new URL(value);
    return ['postgres:', 'postgresql:'].includes(url.protocol)
      && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
      && url.pathname === '/credit_statement_test_d';
  } catch { return false; }
}

const CAN_RUN_DB = isDisposableDb(dbUrl);
if (CAN_RUN_DB) {
  process.env.DATABASE_URL = dbUrl;
}

const mockRoles = new Map();
jest.mock('../middleware/auth', () => {
  const authenticate = (req, res, next) => {
    const id = req.get('x-test-user');
    if (!id) return res.sendStatus(401);
    req.user = {
      id,
      role: mockRoles.get(id) || 'customer',
      email: req.get('x-test-email') || `g11d-${id}@example.invalid`,
      email_verified: !req.get('x-test-unverified'),
    };
    return next();
  };
  return { authenticate, authenticateIfPresent: (req, res, next) => (
    req.get('x-test-user') ? authenticate(req, res, next) : next()
  ) };
});
jest.mock('../utils/email', () => ({
  sendEmail: jest.fn().mockResolvedValue({ success: true }),
  sendEmailOrThrow: jest.fn().mockResolvedValue({ success: true }),
}));
const mockSendNotification = jest.fn().mockResolvedValue({ success: true });
jest.mock('../services/notificationService', () => ({
  sendNotification: (...args) => mockSendNotification(...args),
}));
jest.mock('../services/bookingEmailService', () => ({
  sendBookingConfirmation: jest.fn(),
  sendBookingApproved: jest.fn(),
  sendBookingDeclined: jest.fn(),
  sendPaymentProofReceived: jest.fn(),
  sendPaymentConfirmed: jest.fn(),
  sendBookingCancelledToOwner: jest.fn(),
  sendPaymentConfirmedToOwner: jest.fn(),
}));
jest.mock('../growth/emit', () => ({
  emitDomainEvent: jest.fn().mockResolvedValue(undefined),
  commerceEventProps: (value) => value,
}));
jest.mock('../utils/invoiceEmail', () => ({
  sendInvoiceEmail: jest.fn().mockResolvedValue({ success: true }),
}));

const equipmentService = require('../services/equipmentOperations');

const describeDb = CAN_RUN_DB ? describe : describe.skip;

test('suite targets only the disposable G11 slice-D test database', () => {
  expect(isDisposableDb(dbUrl)).toBe(CAN_RUN_DB);
});

describeDb('audit fix 2026-12-10 group 11 slice D', () => {
  let db;
  let app;

  beforeAll(async () => {
    process.env.ACCESS_REQUESTS_ENABLED = 'true';
    db = require('../db');
    app = express();
    app.use(express.json());
    app.use('/api/tool-rentals', require('../routes/toolRentals'));
    app.use(require('../middleware/errorHandler').errorHandler);
  });

  afterAll(async () => { await db?.end(); });

  async function addUser(role = 'customer') {
    const id = randomUUID();
    await db.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, default_mode, email_verified, is_active, onboarding_completed)
       VALUES ($1, $2, 'x', 'Equipment', 'Fixture', $3, $4, TRUE, TRUE, TRUE)`,
      [id, `g11d-${id}@example.invalid`, role, role === 'super_admin' ? 'admin' : 'customer'],
    );
    mockRoles.set(id, role);
    return id;
  }

  async function grantToolOwner(userId) {
    await db.query(
      `INSERT INTO access_grants (user_id, capability, subject_type, subject_key, status, provenance, policy_version)
       VALUES ($1, 'tool_owner.list_equipment', 'self', 'self', 'active', 'legacy_backfill', 'tool-owner-policy-2')
       ON CONFLICT DO NOTHING`,
      [userId],
    );
  }

  async function insertTool(ownerId, overrides = {}) {
    // G11R-A4: browse hides listings whose owner has no active payment method.
    await db.query(
      `INSERT INTO owner_payment_methods (owner_id, payment_type, payment_identifier)
       VALUES ($1, 'venmo', '@owner') ON CONFLICT (owner_id) DO NOTHING`,
      [ownerId],
    );
    const row = {
      name: 'Cordless drill',
      category: 'Power Tools',
      description: '18V cordless drill with two batteries.',
      daily_rate: 18,
      condition: 'good',
      brand: 'DeWalt',
      model: 'DCD771',
      is_available: true,
      location_city: 'Austin',
      location_state: 'TX',
      created_at: null,
      ...overrides,
    };
    const cols = ['user_id', 'name', 'category', 'description', 'daily_rate', 'condition',
      'brand', 'model', 'is_available', 'location_city', 'location_state'];
    const vals = [ownerId, row.name, row.category, row.description, row.daily_rate,
      row.condition, row.brand, row.model, row.is_available, row.location_city, row.location_state];
    if (row.created_at) {
      cols.push('created_at');
      vals.push(row.created_at);
    }
    const placeholders = vals.map((_, i) => `$${i + 1}`).join(',');
    const { rows } = await db.query(
      `INSERT INTO tool_rentals (${cols.join(', ')}) VALUES (${placeholders}) RETURNING *`,
      vals,
    );
    return rows[0];
  }

  async function insertBooking(toolId, customerId, ownerId, startDate, endDate, status = 'pending', extra = {}) {
    const base = { tool_id: toolId, customer_id: customerId, owner_id: ownerId,
      start_date: startDate, end_date: endDate, total_price: 36, status };
    const merged = { ...base, ...extra };
    const cols = Object.keys(merged);
    const vals = Object.values(merged);
    const placeholders = vals.map((_, i) => `$${i + 1}`).join(',');
    const { rows } = await db.query(
      `INSERT INTO tool_rentals_bookings (${cols.join(', ')}) VALUES (${placeholders}) RETURNING *`,
      vals,
    );
    return rows[0];
  }

  describe('G11-A17: invalid price filter is a 400, not an empty list', () => {
    test('?priceMin=abc is rejected like the invalid date filter', async () => {
      const res = await request(app).get('/api/tool-rentals/browse?priceMin=abc').expect(400);
      expect(res.body.code).toBe('validation_failed');
      expect(res.body.fields.priceMin).toBeTruthy();
    });

    test('?priceMax=xyz is rejected', async () => {
      const res = await request(app).get('/api/tool-rentals/browse?priceMax=xyz').expect(400);
      expect(res.body.code).toBe('validation_failed');
      expect(res.body.fields.priceMax).toBeTruthy();
    });

    test('a negative price is rejected', async () => {
      const res = await request(app).get('/api/tool-rentals/browse?priceMin=-5').expect(400);
      expect(res.body.code).toBe('validation_failed');
      expect(res.body.fields.priceMin).toBeTruthy();
    });

    test('a valid range still filters', async () => {
      const owner = await addUser();
      const renter = await addUser();
      void renter;
      await grantToolOwner(owner);
      // Unique names: browse is global, so tools left by earlier runs
      // of this file must not pollute the assertion.
      const tag = randomUUID().slice(0, 8);
      const cheap = await insertTool(owner, { name: `Cheap saw ${tag}`, daily_rate: 10 });
      const mid = await insertTool(owner, { name: `Mid drill ${tag}`, daily_rate: 18 });
      const dear = await insertTool(owner, { name: `Dear mixer ${tag}`, daily_rate: 30 });
      // G11S-A4: a price range is currency-scoped; stamp USD and ask in USD.
      await db.query('UPDATE tool_rentals SET currency = $1 WHERE id = ANY($2::int[])',
        ['USD', [cheap.id, mid.id, dear.id]]);
      const noCurrency = await request(app).get('/api/tool-rentals/browse?priceMin=15&priceMax=20').expect(400);
      expect(noCurrency.body.fields.currency).toBeTruthy();
      const res = await request(app).get('/api/tool-rentals/browse?priceMin=15&priceMax=20&currency=USD').expect(200);
      const names = res.body.tools.map((t) => t.name).filter((n) => n.includes(tag));
      expect(names).toEqual([`Mid drill ${tag}`]);
    });
  });

  describe('G11-A18: sub-type matching is server-side', () => {
    test('a match below the loaded page is still returned', async () => {
      const owner = await addUser();
      await grantToolOwner(owner);
      const tag = randomUUID().slice(0, 8);
      // Newest first: the matching drill is the oldest row, so with
      // limit=1 an unfiltered first page holds only the mower. The old
      // client-side filter saw zero matches; the server must return the
      // drill anyway.
      await insertTool(owner, {
        name: `Cordless Drill ${tag}`, brand: 'DeWalt', model: 'DCD771',
        description: '18V cordless drill with two batteries.',
        created_at: '2026-12-07T10:00:00Z',
      });
      await insertTool(owner, {
        name: `Claw Hammer ${tag}`, category: 'Hand Tools', brand: 'Stanley', model: 'STHT',
        description: '16 oz claw hammer.',
        created_at: '2026-12-08T10:00:00Z',
      });
      await insertTool(owner, {
        name: `Lawn Mower ${tag}`, category: 'Landscaping & Outdoor', brand: 'GreenWorks', model: 'GW250',
        description: 'Electric push mower.',
        created_at: '2026-12-09T10:00:00Z',
      });
      const res = await request(app)
        .get(`/api/tool-rentals/browse?subTypes=Cordless%20Drill%20${tag}&limit=1`)
        .expect(200);
      expect(res.body.tools).toHaveLength(1);
      expect(res.body.tools[0].name).toBe(`Cordless Drill ${tag}`);
    });

    test('multiple sub-types match as OR, case-insensitively', async () => {
      const owner = await addUser();
      await grantToolOwner(owner);
      const tag = randomUUID().slice(0, 8);
      await insertTool(owner, { name: `Cordless Drill ${tag}`, description: '18V drill.' });
      await insertTool(owner, {
        name: `Lawn Mower ${tag}`, category: 'Landscaping & Outdoor',
        description: 'Electric push mower.',
      });
      await insertTool(owner, {
        name: `Pipe Wrench ${tag}`, category: 'Plumbing Tools',
        description: 'Heavy pipe wrench.',
      });
      const res = await request(app)
        .get('/api/tool-rentals/browse?subTypes=cordless%20drill,Lawn%20Mower')
        .expect(200);
      const names = res.body.tools.map((t) => t.name).filter((n) => n.includes(tag)).sort();
      expect(names).toEqual([`Cordless Drill ${tag}`, `Lawn Mower ${tag}`]);
    });

    test('an unknown sub-type returns an empty list, not an error', async () => {
      const owner = await addUser();
      await grantToolOwner(owner);
      await insertTool(owner, { name: 'Cordless Drill', description: '18V drill.' });
      const res = await request(app)
        .get('/api/tool-rentals/browse?subTypes=Plasma%20Cutter')
        .expect(200);
      expect(res.body.tools).toHaveLength(0);
    });

    test('sub-type composes with the category filter', async () => {
      const owner = await addUser();
      await grantToolOwner(owner);
      const tag = randomUUID().slice(0, 8);
      await insertTool(owner, {
        name: `Circular Saw ${tag}`, category: 'Cutting Tools',
        description: '7-1/4 in circular saw.',
      });
      await insertTool(owner, {
        name: `Circular Saw ${tag}`, category: 'Power Tools',
        description: '7-1/4 in circular saw.',
      });
      const res = await request(app)
        .get('/api/tool-rentals/browse?category=Power%20Tools&subTypes=Circular%20Saw')
        .expect(200);
      const mine = res.body.tools.filter((t) => t.name.includes(tag));
      expect(mine).toHaveLength(1);
      expect(mine[0].category).toBe('Power Tools');
    });
  });

  describe('G11-B16: monthly revenue is bucketed by payment month', () => {
    test('a December booking paid in January credits January, not December', async () => {
      const owner = await addUser();
      const renter = await addUser();
      await grantToolOwner(owner);
      const tool = await insertTool(owner, { name: 'December drill' });
      const tool2 = await insertTool(owner, { name: 'December drill 2' });
      const tool3 = await insertTool(owner, { name: 'December drill 3' });
      // Created Dec 28, paid Jan 5: revenue belongs to January.
      // Separate tools: the overdue-unreturned trigger rejects a second
      // booking on one tool once the earlier window is in the past.
      await insertBooking(tool.id, renter, owner, '2026-12-28', '2026-12-30', 'payment_confirmed', {
        created_at: '2026-12-28T10:00:00Z',
        payment_confirmed_at: '2027-01-05T10:00:00Z',
        total_price: 36,
      });
      // Created Dec 15, confirmed but never stamped: falls back to its
      // creation month so it stays in the series instead of vanishing.
      await insertBooking(tool2.id, renter, owner, '2026-12-15', '2026-12-17', 'payment_confirmed', {
        created_at: '2026-12-15T10:00:00Z',
        payment_confirmed_at: null,
        total_price: 20,
      });
      // Invoiced but unpaid: invoiced in its creation month.
      await insertBooking(tool3.id, renter, owner, '2026-12-20', '2026-12-22', 'invoice_sent', {
        created_at: '2026-12-20T10:00:00Z',
        total_price: 50,
      });
      const res = await request(app)
        .get('/api/tool-rentals/analytics/dashboard')
        .set('x-test-user', owner)
        .expect(200);
      expect(res.body.totalRevenue).toBe(56);
      const byMonth = Object.fromEntries(
        res.body.monthlyRevenue.map((row) => [String(row.month).slice(0, 10), row]),
      );
      expect(Number(byMonth['2027-01-01'].revenue)).toBe(36);
      expect(Number(byMonth['2026-12-01'].revenue)).toBe(20);
      expect(Number(byMonth['2026-12-01'].invoiced)).toBe(50);
    });
  });

  describe('G11-B17: an extension cannot land on a still-past date', () => {
    let owner;
    let renter;
    let tool;

    beforeAll(async () => {
      owner = await addUser();
      renter = await addUser();
      await grantToolOwner(owner);
      tool = await insertTool(owner, { name: 'Extension drill' });
    });

    async function overdueBooking() {
      // A fresh tool per booking: the calendar trigger rejects a second
      // live booking overlapping the first on the same tool.
      const freshTool = await insertTool(owner, { name: 'Extension drill' });
      // Due Dec 1, still out on Dec 10: the booking is overdue and still
      // payment_confirmed, so the old code accepted a past extension.
      return insertBooking(freshTool.id, renter, owner, '2026-11-28', '2026-12-01', 'payment_confirmed');
    }

    test('proposing an end date before today is refused', async () => {
      const booking = await overdueBooking();
      await expect(equipmentService.extend(booking.id, renter, {
        end_date: '2026-12-05',
        requestId: randomUUID(),
        no_additional_charge: true,
      })).rejects.toMatchObject({ statusCode: 400, code: 'validation_failed' });
    });

    test('approving a request whose date went past while it waited is refused, declining still works', async () => {
      const booking = await overdueBooking();
      const { rows: [extension] } = await db.query(
        `INSERT INTO equipment_extensions (booking_id, requested_by, old_end, requested_end, request_id)
         VALUES ($1, $2, '2026-12-01', '2026-12-05', $3) RETURNING *`,
        [booking.id, renter, randomUUID()],
      );
      await expect(equipmentService.decideExtension(booking.id, owner, extension.id, {
        status: 'approved',
        no_additional_charge: true,
      })).rejects.toMatchObject({ statusCode: 400, code: 'validation_failed' });
      // The request itself is not the problem: declining it still works.
      const declined = await equipmentService.decideExtension(booking.id, owner, extension.id, {
        status: 'declined',
      });
      expect(declined.status).toBe('declined');
    });

    test('today is not in the past: proposing and approving today still works', async () => {
      const booking = await overdueBooking();
      const today = new Date().toISOString().slice(0, 10);
      const extension = await equipmentService.extend(booking.id, renter, {
        end_date: today,
        requestId: randomUUID(),
        no_additional_charge: true,
      });
      expect(extension.status).toBe('pending');
      const decided = await equipmentService.decideExtension(booking.id, owner, extension.id, {
        status: 'approved',
        no_additional_charge: true,
      });
      expect(decided.status).toBe('approved');
      const { rows } = await db.query('SELECT end_date::text AS end_date FROM tool_rentals_bookings WHERE id = $1', [booking.id]);
      expect(rows[0].end_date).toBe(today);
    });
  });
});
