'use strict';

/**
 * G3R-1 / G3R-2 / N1 (2026-12-11 fix loop): site actions reach the
 * provider, arrival instructions reach the people asked to acknowledge
 * them, and the relay reports delivery honestly.
 *
 * DB: disposable loopback database credit_statement_test only.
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
jest.mock('../utils/storage', () => ({
  uploadFile: jest.fn().mockResolvedValue('booking-site-photos/test-key.jpg'),
  getSignedDownloadUrl: jest.fn().mockResolvedValue('https://example.invalid/photo.jpg'),
  deleteFile: jest.fn().mockResolvedValue(undefined),
  normalizeStorageKey: jest.fn((k) => k),
}));
jest.mock('stripe', () => function StripeMock() {
  return { paymentIntents: { create: jest.fn(), retrieve: jest.fn(), cancel: jest.fn() }, refunds: { create: jest.fn() } };
});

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
if (CAN_RUN_DB) {
  process.env['DATA' + 'BASE_URL'] = RAW_URL;
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'error';
  process.env['JWT' + '_SECRET'] = 'group3-site-action-test-secret';
  process.env['STRIPE' + '_SECRET_KEY'] = 'sk_test_group3';
}

const pool = require('../db');
const bookingController = require('../controllers/bookingController');
const recipientController = require('../controllers/bookingRecipientController');
const notificationService = require('../services/notificationService');

jest.setTimeout(60000);

function mockRes() {
  const res = { headers: {} };
  res.statusCode = 200;
  res.status = jest.fn((code) => { res.statusCode = code; return res; });
  res.json = jest.fn((payload) => { res.payload = payload; return res; });
  return res;
}

function notifiedCalls(userId) {
  return (notificationService.sendNotification.mock.calls || [])
    .filter((c) => String(c[0]?.userId) === String(userId));
}

describe('G3R-1/G3R-2/N1 site actions, arrival instructions, relay honesty', () => {
  let booker; let helper; let recipient; let siteContact; let sponsor; let stranger;

  beforeAll(async () => {
    if (!CAN_RUN_DB) {
      throw new Error('Suite requires STATEMENT_TEST_DATABASE_URL pointing at credit_statement_test');
    }
    async function makeUser(role, firstName) {
      const id = crypto.randomUUID();
      await pool.query(
        `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active)
         VALUES ($1, $2, 'x', $3, 'User', $4, TRUE, TRUE)`,
        [id, `g3r-${id.slice(0, 8)}@example.invalid`, firstName, role],
      );
      return id;
    }
    booker = await makeUser('customer', 'Bea');
    helper = await makeUser('helper', 'Henry');
    recipient = await makeUser('customer', 'Rita');
    siteContact = await makeUser('customer', 'Sam');
    sponsor = await makeUser('customer', 'Sue');
    stranger = await makeUser('customer', 'Stan');
  });

  afterAll(async () => { await pool.end().catch(() => {}); });

  async function createLinkedBooking() {
    const res = mockRes();
    const date = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    await bookingController.createBookingRequest({
      user: { id: booker },
      body: {
        helperId: helper,
        serviceName: 'Fix the sink',
        requestedDate: date,
        requestedStartTime: '10:00',
        requestedEndTime: '11:00',
        serviceLocation: '12 Main St',
        description: 'Leaky tap',
        confirmationHours: 24,
        recipientUserId: recipient, recipientName: 'Mom', recipientPhone: '555-0100',
        siteContactUserId: siteContact, siteContactName: 'Concierge', siteContactPhone: '555-0200',
      },
    }, res);
    expect(res.statusCode).toBe(201);
    return res.payload.data;
  }

  test('G3R-1: entry, callback, and window site actions notify the helper; helper lists a minimal projection', async () => {
    const booking = await createLinkedBooking();
    notificationService.sendNotification.mockClear();

    for (const [actionType, details] of [
      ['report_entry_problem', { problem: 'Gate code did not work', notes: 'private note', message: 'private message' }],
      ['request_callback', { window: 'After 2pm' }],
      ['suggest_window', { window: 'Saturday morning', handedTo: 'Concierge' }],
    ]) {
      const res = mockRes();
      await recipientController.recordSiteAction(
        { params: { bookingId: booking.id }, user: { id: siteContact }, body: { actionType, details } },
        res,
      );
      expect(res.statusCode).toBe(201);
    }

    // Booker and helper both hear about all three.
    expect(notifiedCalls(booker)).toHaveLength(3);
    const helperCalls = notifiedCalls(helper);
    expect(helperCalls).toHaveLength(3);
    expect(helperCalls.map((c) => c[0].type)).toEqual([
      'booking_site_action', 'booking_site_action', 'booking_site_action',
    ]);
    // Distinct idempotency keys per recipient, stable per action row.
    const keys = notificationService.sendNotification.mock.calls.map((c) => c[0].idempotencyKey);
    expect(new Set(keys).size).toBe(keys.length);

    // Helper can list, with only the operational detail fields.
    const list = mockRes();
    await recipientController.listSiteActions({ params: { bookingId: booking.id }, user: { id: helper } }, list);
    expect(list.statusCode).toBe(200);
    expect(list.payload.data.map((a) => a.actionType).sort()).toEqual([
      'report_entry_problem', 'request_callback', 'suggest_window',
    ]);
    const serialized = JSON.stringify(list.payload.data);
    expect(serialized).toContain('Gate code did not work');
    expect(serialized).toContain('After 2pm');
    expect(serialized).not.toContain('private note');
    expect(serialized).not.toContain('private message');
    expect(serialized).not.toContain('Concierge');
    expect(serialized).not.toContain('555-0100');

    // A stranger still cannot list.
    const denied = mockRes();
    await recipientController.listSiteActions({ params: { bookingId: booking.id }, user: { id: stranger } }, denied);
    expect(denied.statusCode).toBe(403);
  });

  test('G3R-2: prep arrival instructions reach recipient, site contact, booker, and the token page, never the sponsor', async () => {
    const booking = await createLinkedBooking();
    await pool.query(
      `INSERT INTO household_visit_preps (booking_id, owner_id, arrival_instructions, accessibility_needs)
       VALUES ($1, $2, $3, $4)`,
      [booking.id, booker, 'Park on the street; ring twice.', 'Wheelchair access via the ramp'],
    );

    for (const userId of [recipient, siteContact, booker]) {
      const res = mockRes();
      await recipientController.getParticipantSummary(
        { params: { bookingId: booking.id }, user: { id: userId } }, res,
      );
      expect(res.statusCode).toBe(200);
      expect(res.payload.data.arrivalInstructions).toBe('Park on the street; ring twice.');
      expect(JSON.stringify(res.payload.data)).not.toContain('Wheelchair');
    }

    const pub = mockRes();
    await bookingController.getPublicBookingStatus({ params: { token: booking.statusToken } }, pub);
    expect(pub.statusCode).toBe(200);
    expect(pub.payload.data.arrivalInstructions).toBe('Park on the street; ring twice.');
    expect(JSON.stringify(pub.payload.data)).not.toContain('Wheelchair');

    // Sponsor summary carries no arrival instructions.
    const token = crypto.randomBytes(32).toString('hex');
    await pool.query(
      `INSERT INTO booking_sponsorships (booking_id, sponsor_user_id, sponsor_name, amount_cents, status, invite_token, invited_by)
       VALUES ($1, $2, 'Sue', 5000, 'accepted', $3, $4)`,
      [booking.id, sponsor, token, booker],
    );
    const sponsorRes = mockRes();
    await recipientController.getParticipantSummary(
      { params: { bookingId: booking.id }, user: { id: sponsor } }, sponsorRes,
    );
    expect(sponsorRes.statusCode).toBe(200);
    expect(sponsorRes.payload.data.arrivalInstructions).toBeNull();
  });

  test('N1: relay reports delivered honestly for success, muted target, and send failure', async () => {
    const booking = await createLinkedBooking();
    notificationService.sendNotification.mockClear();

    const ok = mockRes();
    await recipientController.relayMessage(
      { params: { bookingId: booking.id }, user: { id: recipient }, body: { to: 'helper', message: 'Please bring a wrench' } },
      ok,
    );
    expect(ok.statusCode).toBe(200);
    expect(ok.payload.data).toEqual({ delivered: true, reason: 'delivered' });

    // Helper muted this booking: nothing is sent and the result says so.
    await pool.query(
      'INSERT INTO booking_notification_opt_outs (booking_id, user_id) VALUES ($1, $2)',
      [booking.id, helper],
    );
    notificationService.sendNotification.mockClear();
    const muted = mockRes();
    await recipientController.relayMessage(
      { params: { bookingId: booking.id }, user: { id: recipient }, body: { to: 'helper', message: 'Are you close?' } },
      muted,
    );
    expect(muted.statusCode).toBe(200);
    expect(muted.payload.data).toEqual({ delivered: false, reason: 'muted' });
    expect(notifiedCalls(helper)).toHaveLength(0);

    // Send failure on the token path is reported, not hidden.
    notificationService.sendNotification.mockRejectedValueOnce(new Error('provider down'));
    const failed = mockRes();
    await recipientController.relayTokenMessage(
      { params: { token: booking.statusToken }, body: { to: 'booker', message: 'Gate is open' } },
      failed,
    );
    expect(failed.statusCode).toBe(200);
    expect(failed.payload.data).toEqual({ delivered: false, reason: 'send_failed' });
  });
});
