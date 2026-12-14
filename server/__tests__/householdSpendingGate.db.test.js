'use strict';

/**
 * G2R-B1 (D-2007): the household-delegate spending approval gate.
 * Before this, household_spending_approvals was a record only and no
 * threshold existed: a book-scope delegate could book at any amount
 * without owner approval. Now the owner sets a per-delegation
 * threshold; delegate bookings above it fail closed until a recorded
 * owner approval covers them, and one approval covers one booking.
 * G2R2-N1 (D-2119): an unanchored delegate estimate needs approval
 * at any amount; only a priced service at/below the threshold and
 * the no-threshold case are unchanged.
 *
 * DB: disposable loopback database credit_statement_test only; the
 * suite skips otherwise. Run with STATEMENT_TEST_DATABASE_URL.
 */
jest.unmock('pg');
jest.unmock('../db');
jest.mock('../services/notificationService', () => ({
  sendNotification: jest.fn().mockResolvedValue(undefined),
  sendBulkNotification: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../utils/email', () => ({
  sendEmail: jest.fn().mockResolvedValue(undefined),
}));

const crypto = require('crypto');
const RAW_URL = process.env.STATEMENT_TEST_DATABASE_URL || '';

function isDisposableDb(value) {
  try {
    const url = new URL(value);
    return ['postgres:', 'postgresql:'].includes(url.protocol)
      && ['127.0.0.1', 'localhost', '::1', '[::1]'].includes(url.hostname)
      && /^\/credit_statement_test$/.test(url.pathname);
  } catch { return false; }
}

const CAN_RUN_DB = isDisposableDb(RAW_URL);
const ddescribe = CAN_RUN_DB ? describe : describe.skip;

test('suite targets only the disposable test database', () => {
  expect(isDisposableDb(RAW_URL)).toBe(CAN_RUN_DB);
});

if (CAN_RUN_DB) {
  process.env['DATA' + 'BASE_URL'] = RAW_URL;
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'error';
  process.env['JWT' + '_SECRET'] = 'household-spending-gate-test-secret';
}

const pool = require('../db');
const householdCtrl = require('../controllers/householdController');
const bookingCtrl = require('../controllers/bookingController');
const { sendNotification } = require('../services/notificationService');

jest.setTimeout(60000);

function mockRes() {
  const res = { headers: {} };
  res.statusCode = 200;
  res.status = jest.fn((code) => { res.statusCode = code; return res; });
  res.json = jest.fn((payload) => { res.payload = payload; return res; });
  return res;
}

async function call(fn, req) {
  const res = mockRes();
  let nextErr = null;
  await fn(req, res, (err) => { nextErr = err; });
  return { res, nextErr };
}

function tomorrowPlus(days) {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

ddescribe('G2R-B1 household delegate spending gate', () => {
  let owner;
  let delegate;
  let helper;
  let delegationId;

  beforeAll(async () => {
    async function makeUser(role, extra = '') {
      const id = crypto.randomUUID();
      const email = `g2rb1-${id.slice(0, 8)}@example.invalid`;
      await pool.query(
        `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, onboarding_completed ${extra ? ', preferred_currency' : ''})
         VALUES ($1, $2, 'x', 'Test', $3, $4, TRUE, TRUE, FALSE ${extra ? ", 'EUR'" : ''})`,
        [id, email, role, role],
      );
      return id;
    }
    owner = await makeUser('customer', 'eur');
    delegate = await makeUser('customer');
    helper = await makeUser('helper');
    const invited = await call(householdCtrl.inviteDelegation, {
      user: { id: owner }, body: { delegateUserId: delegate, scopes: ['book'] },
    });
    expect(invited.res.statusCode).toBe(201);
    delegationId = invited.res.payload.delegation.id;
    const accepted = await call(householdCtrl.acceptDelegation, {
      user: { id: delegate }, params: { id: delegationId },
    });
    expect(accepted.res.statusCode).toBe(200);
  });

  afterAll(async () => {
    await pool.end().catch(() => {});
  });

  function bookAsDelegate(overrides = {}) {
    return call(bookingCtrl.createBookingRequest, {
      user: { id: delegate },
      body: {
        helperId: helper,
        serviceName: 'Deep clean',
        requestedDate: tomorrowPlus(3),
        requestedStartTime: '10:00',
        requestedEndTime: '11:00',
        serviceLocation: '12 Main St',
        confirmationHours: 24,
        onBehalfOfOwnerId: owner,
        ...overrides,
      },
    });
  }

  test('no threshold: delegate booking unchanged, no estimate needed', async () => {
    const { res } = await bookAsDelegate();
    expect(res.statusCode).toBe(201);
  });

  test('owner sets threshold in owner currency; delegate cannot set it', async () => {
    const denied = await call(householdCtrl.setSpendingThreshold, {
      user: { id: delegate }, params: { id: delegationId }, body: { thresholdCents: 999999 },
    });
    expect(denied.res.statusCode).toBe(404);
    const set = await call(householdCtrl.setSpendingThreshold, {
      user: { id: owner }, params: { id: delegationId }, body: { thresholdCents: 10000 },
    });
    expect(set.res.statusCode).toBe(200);
    expect(set.res.payload.delegation.spendingThresholdCents).toBe(10000);
    // Currency derives from the owner (EUR), never a hardcoded USD.
    expect(set.res.payload.delegation.spendingThresholdCurrency).toBe('EUR');
  });

  test('above threshold without approval fails closed, records request, notifies owner', async () => {
    sendNotification.mockClear();
    const { res } = await bookAsDelegate({ estimatedAmountCents: 25000, estimatedCurrency: 'EUR' });
    expect(res.statusCode).toBe(403);
    expect(res.payload.code).toBe('SPENDING_APPROVAL_REQUIRED');
    expect(res.payload.approvalId).toBeTruthy();
    expect(res.payload.thresholdCents).toBe(10000);
    expect(res.payload.amountCents).toBe(25000);
    // No booking was created for the blocked attempt.
    const bookings = await pool.query(
      `SELECT count(*)::int AS n FROM booking_requests
        WHERE customer_id = $1 AND booked_by_user_id = $2 AND service_name = 'Deep clean'`,
      [owner, delegate],
    );
    expect(bookings.rows[0].n).toBe(1); // only the no-threshold booking
    const approval = await pool.query(
      'SELECT * FROM household_spending_approvals WHERE id = $1', [res.payload.approvalId],
    );
    expect(approval.rows[0].status).toBe('pending');
    expect(approval.rows[0].currency).toBe('EUR');
    expect(sendNotification).toHaveBeenCalled();
    global.__gateApprovalId = res.payload.approvalId;
    // Retry while pending reuses the same request, no duplicate.
    const retry = await bookAsDelegate({ estimatedAmountCents: 25000, estimatedCurrency: 'EUR' });
    expect(retry.res.statusCode).toBe(403);
    expect(retry.res.payload.approvalId).toBe(res.payload.approvalId);
  });

  test('unanchored estimate at/below threshold needs approval (G2R2-N1); unknown amount and wrong currency fail closed', async () => {
    // D-2119: a delegate-declared estimate never satisfies the gate
    // alone, even at/below the threshold (1-cent bypass). The owner
    // approves the cap, then the retry books.
    const oneCent = await bookAsDelegate({ estimatedAmountCents: 1, estimatedCurrency: 'EUR' });
    expect(oneCent.res.statusCode).toBe(403);
    expect(oneCent.res.payload.code).toBe('SPENDING_APPROVAL_REQUIRED');
    const under = await bookAsDelegate({ estimatedAmountCents: 10000, estimatedCurrency: 'EUR' });
    expect(under.res.statusCode).toBe(403);
    expect(under.res.payload.code).toBe('SPENDING_APPROVAL_REQUIRED');
    const decidedUnder = await call(householdCtrl.decideSpendingApproval, {
      user: { id: owner }, params: { id: under.res.payload.approvalId }, body: { decision: 'approved' },
    });
    expect(decidedUnder.res.statusCode).toBe(200);
    const underBooked = await bookAsDelegate({
      estimatedAmountCents: 10000, estimatedCurrency: 'EUR',
      spendingApprovalId: under.res.payload.approvalId,
    });
    expect(underBooked.res.statusCode).toBe(201);
    const unknown = await bookAsDelegate();
    expect(unknown.res.statusCode).toBe(403);
    expect(unknown.res.payload.code).toBe('SPENDING_ESTIMATE_REQUIRED');
    const wrongCurrency = await bookAsDelegate({ estimatedAmountCents: 5000, estimatedCurrency: 'USD' });
    expect(wrongCurrency.res.statusCode).toBe(403);
    expect(wrongCurrency.res.payload.code).toBe('SPENDING_CURRENCY_MISMATCH');
  });

  test('owner approves; delegate retries with approval and books; approval cannot replay', async () => {
    const approvalId = global.__gateApprovalId;
    // Delegate cannot decide their own request.
    const selfDecide = await call(householdCtrl.decideSpendingApproval, {
      user: { id: delegate }, params: { id: approvalId }, body: { decision: 'approved' },
    });
    expect(selfDecide.res.statusCode).toBe(403);
    sendNotification.mockClear();
    const decided = await call(householdCtrl.decideSpendingApproval, {
      user: { id: owner }, params: { id: approvalId }, body: { decision: 'approved' },
    });
    expect(decided.res.statusCode).toBe(200);
    expect(sendNotification).toHaveBeenCalled(); // delegate notified of decision

    const booked = await bookAsDelegate({
      estimatedAmountCents: 25000, estimatedCurrency: 'EUR', spendingApprovalId: approvalId,
    });
    expect(booked.res.statusCode).toBe(201);
    const consumed = await pool.query(
      'SELECT consumed_at, consumed_booking_id FROM household_spending_approvals WHERE id = $1',
      [approvalId],
    );
    expect(consumed.rows[0].consumed_at).toBeTruthy();
    expect(consumed.rows[0].consumed_booking_id).toBeTruthy();

    const replay = await bookAsDelegate({
      estimatedAmountCents: 25000, estimatedCurrency: 'EUR', spendingApprovalId: approvalId,
    });
    expect(replay.res.statusCode).toBe(403);
    expect(replay.res.payload.code).toBe('SPENDING_APPROVAL_INVALID');
  });

  test('owner denies: booking above threshold still blocked', async () => {
    const blocked = await bookAsDelegate({
      estimatedAmountCents: 30000, estimatedCurrency: 'EUR', serviceName: 'Garden work',
    });
    expect(blocked.res.statusCode).toBe(403);
    const denied = await call(householdCtrl.decideSpendingApproval, {
      user: { id: owner }, params: { id: blocked.res.payload.approvalId }, body: { decision: 'denied' },
    });
    expect(denied.res.statusCode).toBe(200);
    const retry = await bookAsDelegate({
      estimatedAmountCents: 30000, estimatedCurrency: 'EUR', serviceName: 'Garden work',
      spendingApprovalId: blocked.res.payload.approvalId,
    });
    expect(retry.res.statusCode).toBe(403);
    expect(retry.res.payload.code).toBe('SPENDING_APPROVAL_INVALID');
  });

  test('clearing the threshold restores unchanged behavior', async () => {
    const cleared = await call(householdCtrl.setSpendingThreshold, {
      user: { id: owner }, params: { id: delegationId }, body: { thresholdCents: null },
    });
    expect(cleared.res.statusCode).toBe(200);
    expect(cleared.res.payload.delegation.spendingThresholdCents).toBeNull();
    const { res } = await bookAsDelegate({ serviceName: 'No limit booking' });
    expect(res.statusCode).toBe(201);
  });
});
