'use strict';

// G10-1 manual settlement leg (D-1449, Emile's call 2026-12-07), end to
// end against the real database: completing a session creates the payable
// atomically; the payable moves nothing until two distinct admins approve
// a mark-paid with a reference; the earnings report splits settled from
// computed-but-unsettled.

jest.unmock('pg');
jest.unmock('../utils/transaction');

const { randomUUID } = require('node:crypto');
const express = require('express');
const request = require('supertest');

const dbUrl = process.env.ACCESS_TEST_DATABASE_URL;
if (dbUrl) {
  const url = new URL(dbUrl);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)
    || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    || !/^\/(credit_statement_test|pa_t\d+)$/.test(url.pathname)) {
    throw new Error('Session payout DB tests require a loopback disposable database');
  }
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
      email: req.get('x-test-email') || `g10sp-${id}@example.invalid`,
      email_verified: true,
    };
    return next();
  };
  return { authenticate, authenticateIfPresent: (req, res, next) => (req.get('x-test-user') ? authenticate(req, res, next) : next()) };
});
jest.mock('../middleware/adminAuth', () => ({
  ...jest.requireActual('../middleware/adminAuth'),
  requireAdmin: (req, res, next) => {
    if (req.user?.role !== 'super_admin') return res.sendStatus(403);
    req.isSuper = true;
    return next();
  },
  requirePermission: () => (req, res, next) => next(),
}));
jest.mock('../utils/email', () => ({
  sendEmail: jest.fn().mockResolvedValue({ success: true }),
  sendEmailOrThrow: jest.fn().mockResolvedValue({ success: true }),
}));
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue({ success: true }),
}));

const describeDb = dbUrl ? describe : describe.skip;

describeDb('G10-1 manual session settlement leg (D-1449)', () => {
  let db;
  let app;

  beforeAll(async () => {
    db = require('../db');
    app = express();
    app.use(express.json());
    app.use('/api/consulting/admin', require('../routes/consultingAdmin'));
    app.use('/api/consulting/analytics', require('../routes/consultingAnalytics'));
  });

  afterAll(async () => { await db?.end(); });

  async function addUser(role = 'customer') {
    const id = randomUUID();
    await db.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, default_mode, email_verified, is_active, onboarding_completed)
       VALUES ($1, $2, 'x', 'Test', 'Fixture', $3, $4, TRUE, TRUE, TRUE)`,
      [id, `g10sp-user-${id}@example.invalid`, role, role === 'super_admin' ? 'admin' : 'customer'],
    );
    mockRoles.set(id, role);
    return id;
  }

  async function addApprovedConsultant() {
    const id = await addUser();
    await db.query(`UPDATE users SET default_mode = 'consultant' WHERE id = $1`, [id]);
    await db.query(
      `INSERT INTO consultant_contractor_profiles (user_id, approval_status, is_active, default_oxsteed_cut_bps, timezone)
       VALUES ($1, 'approved', TRUE, 2000, 'America/New_York')`,
      [id],
    );
    return id;
  }

  // A past (yesterday) completed appointment with a completed payment.
  async function addCompletedSessionWithPayment(client, consultant, amountCents = 50000) {
    const target = new Date(Date.now() - 864e5);
    const date = target.toISOString().slice(0, 10);
    const { rows: [session] } = await db.query(
      `INSERT INTO consulting_sessions (user_id, email, first_name, last_name, consultant_assigned_id, status)
       VALUES ($1, $2, 'Casey', 'Client', $3, 'scheduled') RETURNING id`,
      [client, `g10sp-client-${client}@example.invalid`, consultant],
    );
    const { rows: [scheduled] } = await db.query(
      `INSERT INTO consulting_sessions_scheduled
         (session_id, scheduled_date, scheduled_time, duration_minutes, consultant_assigned_id, status, timezone)
       VALUES ($1, $2, '09:00', 120, $3, 'completed', 'America/New_York')
       RETURNING id`,
      [session.id, date, consultant],
    );
    await db.query(
      `INSERT INTO consulting_payments (session_scheduled_id, amount_cents, service_tier, status)
       VALUES ($1, $2, 'initial', 'completed')`,
      [scheduled.id, amountCents],
    );
    return { sessionId: session.id, scheduledId: scheduled.id };
  }

  async function addPastSessionWithoutPayment(client, consultant) {
    const target = new Date(Date.now() - 864e5);
    const date = target.toISOString().slice(0, 10);
    const { rows: [session] } = await db.query(
      `INSERT INTO consulting_sessions (user_id, email, first_name, last_name, consultant_assigned_id, status)
       VALUES ($1, $2, 'Casey', 'Client', $3, 'scheduled') RETURNING id`,
      [client, `g10sp-client-${client}@example.invalid`, consultant],
    );
    await db.query(
      `INSERT INTO consulting_sessions_scheduled
         (session_id, scheduled_date, scheduled_time, duration_minutes, consultant_assigned_id, status, timezone)
       VALUES ($1, $2, '09:00', 120, $3, 'completed', 'America/New_York')`,
      [session.id, date, consultant],
    );
    return session.id;
  }

  test('completing a paid session creates one pending manual payable (gross 50000, cut 20%, share 40000)', async () => {
    const consultant = await addApprovedConsultant();
    const client = await addUser();
    const admin = await addUser('super_admin');
    const { sessionId } = await addCompletedSessionWithPayment(client, consultant);

    const completed = await request(app)
      .patch(`/api/consulting/admin/sessions/${sessionId}/complete`)
      .set('x-test-user', admin)
      .expect(200);
    expect(completed.body.sessionPayout).toMatchObject({
      session_id: Number(sessionId),
      consultant_user_id: consultant,
      gross_cents: 50000,
      oxsteed_cut_bps: 2000,
      consultant_share_cents: 40000,
      currency_code: 'USD',
      status: 'pending',
      settlement_type: 'manual',
      approvals: 0,
    });

    const { rows } = await db.query(
      'SELECT * FROM consulting_session_payouts WHERE session_id = $1', [sessionId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].credit_transaction_id).toBeUndefined();
  });

  test('re-completing the same session creates no second payable', async () => {
    const consultant = await addApprovedConsultant();
    const client = await addUser();
    const admin = await addUser('super_admin');
    const { sessionId } = await addCompletedSessionWithPayment(client, consultant);

    await request(app).patch(`/api/consulting/admin/sessions/${sessionId}/complete`).set('x-test-user', admin).expect(200);
    // D-2066: re-completing an already-completed session is an honest
    // 409, and it must not mint a second payable.
    const again = await request(app).patch(`/api/consulting/admin/sessions/${sessionId}/complete`).set('x-test-user', admin);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('session_not_completable');

    const { rows } = await db.query(
      'SELECT * FROM consulting_session_payouts WHERE session_id = $1', [sessionId],
    );
    expect(rows).toHaveLength(1);
  });

  test('completing a session with no completed payment creates no payable', async () => {
    const consultant = await addApprovedConsultant();
    const client = await addUser();
    const admin = await addUser('super_admin');
    const sessionId = await addPastSessionWithoutPayment(client, consultant);

    const completed = await request(app)
      .patch(`/api/consulting/admin/sessions/${sessionId}/complete`)
      .set('x-test-user', admin)
      .expect(200);
    expect(completed.body.sessionPayout).toBeNull();

    const { rows } = await db.query(
      'SELECT * FROM consulting_session_payouts WHERE session_id = $1', [sessionId],
    );
    expect(rows).toHaveLength(0);
  });

  test('two-approver mark-paid settles the payable and the revenue report splits settled from pending', async () => {
    const consultant = await addApprovedConsultant();
    const client = await addUser();
    const adminA = await addUser('super_admin');
    const adminB = await addUser('super_admin');
    const { sessionId } = await addCompletedSessionWithPayment(client, consultant);

    await request(app).patch(`/api/consulting/admin/sessions/${sessionId}/complete`).set('x-test-user', adminA).expect(200);
    const { rows: [payout] } = await db.query(
      'SELECT id FROM consulting_session_payouts WHERE session_id = $1', [sessionId],
    );

    // One approval is not enough.
    await request(app)
      .post(`/api/consulting/admin/session-payouts/${payout.id}/approve-mark-paid`)
      .set('x-test-user', adminA)
      .expect(200);
    const tooEarly = await request(app)
      .patch(`/api/consulting/admin/session-payouts/${payout.id}/mark-paid`)
      .set('x-test-user', adminB)
      .send({ method: 'bank_transfer', reference: 'WIRE-2026-001' });
    expect(tooEarly.status).toBe(409);
    expect(tooEarly.body.code).toBe('mark_paid_not_approved');

    // The same admin cannot be the second approver.
    const sameAdmin = await request(app)
      .post(`/api/consulting/admin/session-payouts/${payout.id}/approve-mark-paid`)
      .set('x-test-user', adminA);
    expect(sameAdmin.status).toBe(409);
    expect(sameAdmin.body.code).toBe('second_approver_required');

    // A different second admin completes the approval; the reference is required.
    await request(app)
      .post(`/api/consulting/admin/session-payouts/${payout.id}/approve-mark-paid`)
      .set('x-test-user', adminB)
      .expect(200);
    const noRef = await request(app)
      .patch(`/api/consulting/admin/session-payouts/${payout.id}/mark-paid`)
      .set('x-test-user', adminB)
      .send({ method: 'bank_transfer', reference: ' ' });
    expect(noRef.status).toBe(400);
    expect(noRef.body.code).toBe('reference_required');

    const paid = await request(app)
      .patch(`/api/consulting/admin/session-payouts/${payout.id}/mark-paid`)
      .set('x-test-user', adminB)
      .send({ method: 'bank_transfer', reference: 'WIRE-2026-001' })
      .expect(200);
    expect(paid.body).toMatchObject({ id: payout.id, status: 'paid', paid_reference: 'WIRE-2026-001' });

    // The audit row is in the log.
    const { rows: auditRows } = await db.query(
      `SELECT action FROM admin_audit_log WHERE target_type = 'consulting_session_payout' AND target_id = $1 ORDER BY created_at DESC`,
      [String(payout.id)],
    );
    expect(auditRows.map((row) => row.action)).toContain('consulting_session_payout_marked_paid');

    // A second mark-paid is refused.
    const again = await request(app)
      .patch(`/api/consulting/admin/session-payouts/${payout.id}/mark-paid`)
      .set('x-test-user', adminB)
      .send({ method: 'bank_transfer', reference: 'WIRE-2026-002' });
    expect(again.status).toBe(409);

    // The admin list and the revenue report now show the settled share,
    // and a second pending payable for the same consultant shows as
    // computed-but-unsettled, never as earnings.
    const second = await addCompletedSessionWithPayment(client, consultant, 25000);
    await request(app).patch(`/api/consulting/admin/sessions/${second.sessionId}/complete`).set('x-test-user', adminA).expect(200);

    const listed = await request(app)
      .get('/api/consulting/admin/session-payouts')
      .set('x-test-user', adminA)
      .expect(200);
    const mine = listed.body.filter((row) => row.consultant_user_id === consultant);
    expect(mine).toHaveLength(2);
    expect(mine.map((row) => row.status).sort()).toEqual(['paid', 'pending']);

    const revenue = await request(app)
      .get(`/api/consulting/analytics/consultants/${consultant}/revenue`)
      .set('x-test-user', adminA)
      .expect(200);
    expect(revenue.body.settlement).toMatchObject({
      settled_count: 1,
      settled_cents: 40000,
      pending_count: 1,
      pending_cents: 20000,
    });
    // Gross client payments stay gross: 50000 + 25000.
    expect(revenue.body.totals.total_revenue_cents).toBe(75000);

    const stats = await request(app)
      .get('/api/consulting/admin/dashboard-stats')
      .set('x-test-user', adminA)
      .expect(200);
    expect(stats.body.settled_session_payout_cents).toBeGreaterThanOrEqual(40000);
    expect(stats.body.pending_session_payout_cents).toBeGreaterThanOrEqual(20000);
  });

  test('admin revenue is grouped by all payment denominations and counts each completed appointment once', async () => {
    const consultant = await addApprovedConsultant();
    const otherConsultant = await addApprovedConsultant();
    const client = await addUser();
    const admin = await addUser('super_admin');
    const paid = await addCompletedSessionWithPayment(client, consultant, 1200);
    const unpaid = await addPastSessionWithoutPayment(client, consultant);
    await addCompletedSessionWithPayment(client, otherConsultant, 98765);
    await db.query(
      `UPDATE consulting_sessions SET service_tier = 'initial' WHERE id IN ($1, $2)`,
      [paid.sessionId, unpaid],
    );
    await db.query(
      `UPDATE consulting_sessions_scheduled SET updated_at = '2026-11-15T12:00:00Z' WHERE session_id IN ($1, $2)`,
      [paid.sessionId, unpaid],
    );
    await db.query(
      `INSERT INTO consulting_payments (session_scheduled_id, amount_cents, service_tier, status, currency)
       VALUES ($1, 1005, 'initial', 'completed', 'KWD'),
              ($1, 1234, 'initial', 'pending', 'JPY'),
              ($1, 101, 'initial', 'refunded', 'EUR'),
              ($1, 7777, 'initial', 'failed', 'USD')`,
      [paid.scheduledId],
    );
    const { body } = await request(app)
      .get(`/api/consulting/analytics/consultants/${consultant}/revenue`)
      .set('x-test-user', admin)
      .expect(200);
    expect(body.currency).toBeNull();
    expect(body.currencies).toEqual(['EUR', 'JPY', 'KWD', 'USD']);
    expect(body.totals).toEqual({
      completed_payments: 2, pending_payments: 1, refunded_payments: 1,
      total_revenue_cents: null, pending_revenue_cents: null, refunded_revenue_cents: null,
    });
    expect(body.by_currency).toMatchObject([
      { currency: 'EUR', refunded_revenue_cents: 101 },
      { currency: 'JPY', pending_revenue_cents: 1234 },
      { currency: 'KWD', total_revenue_cents: 1005 },
      { currency: 'USD', total_revenue_cents: 1200 },
    ]);
    expect(body.monthly_revenue).toHaveLength(1);
    expect(body.monthly_revenue[0]).toMatchObject({
      sessions_count: 2, currency: null, gross_cents: null,
    });
    expect(body.monthly_revenue_by_currency).toMatchObject([
      { currency: 'KWD', gross_cents: 1005, completed_payments: 1 },
      { currency: 'USD', gross_cents: 1200, completed_payments: 1 },
    ]);
  });


  test('manual scheduled creation mirrors the instant in UTC and the generic alias cannot move it afterward', async () => {
    const admin = await addUser('super_admin');
    const created = await request(app)
      .post('/api/consulting/admin/sessions/create')
      .set('x-test-user', admin)
      .send({ email: 'g10-scheduler-fixture@example.invalid', first_name: 'Fixture', last_name: 'Admin', status: 'scheduled', scheduled_at: '2026-11-20T10:30:00-05:00' })
      .expect(201);
    const { rows: [before] } = await db.query(
      'SELECT scheduled_date::text, scheduled_time::text, timezone, status FROM consulting_sessions_scheduled WHERE session_id = $1',
      [created.body.id],
    );
    expect(before).toEqual({ scheduled_date: '2026-11-20', scheduled_time: '15:30:00', timezone: 'UTC', status: 'confirmed' });
    await request(app)
      .patch(`/api/consulting/admin/requests/${created.body.id}/status`)
      .set('x-test-user', admin)
      .send({ status: 'scheduled', scheduled_at: '2026-11-21T15:30:00.000Z' })
      .expect(400);
    const { rows: [after] } = await db.query(
      'SELECT scheduled_date::text, scheduled_time::text, timezone, status FROM consulting_sessions_scheduled WHERE session_id = $1',
      [created.body.id],
    );
    expect(after).toEqual(before);
  });

  test('competing initial scheduling requests create exactly one canonical appointment and never overwrite a winner', async () => {
    const admin = await addUser('super_admin');
    const created = await request(app)
      .post('/api/consulting/admin/requests/create')
      .set('x-test-user', admin)
      .send({ email: 'g10-scheduler-race-fixture@example.invalid', first_name: 'Fixture', last_name: 'Race' })
      .expect(201);
    const dates = ['2026-11-22T15:30:00.000Z', '2026-11-23T15:30:00.000Z'];
    const outcomes = await Promise.all(dates.map(scheduled_at => request(app)
      .patch(`/api/consulting/admin/requests/${created.body.id}/status`)
      .set('x-test-user', admin).send({ status: 'scheduled', scheduled_at })));
    expect(outcomes.map(result => result.status).sort()).toEqual([200, 400]);
    const winner = outcomes.findIndex(result => result.status === 200);
    const { rows } = await db.query(
      'SELECT scheduled_date::text, scheduled_time::text, timezone, status FROM consulting_sessions_scheduled WHERE session_id = $1',
      [created.body.id],
    );
    expect(rows).toEqual([{ scheduled_date: dates[winner].slice(0, 10), scheduled_time: '15:30:00', timezone: 'UTC', status: 'confirmed' }]);
  });

});
