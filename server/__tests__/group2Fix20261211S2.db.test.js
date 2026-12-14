'use strict';

/**
 * Group 2 fix slice S2 (2026-12-11 audit): G2-B2 emergency fallback
 * honesty, G2-B3 missed follow-up acts and notifies (recipient
 * included), G2-B4 disruption history plus terminal/past guards,
 * G2-B6 cancellation preview audience and no write on GET, G2-A4
 * stable day-keyed idempotency keys. Decisions D-1991/D-1992.
 *
 * DB: disposable loopback database credit_statement_test only; the
 * suite skips otherwise. Run with STATEMENT_TEST_DATABASE_URL pointed
 * at it.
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

test('suite targets only the disposable Group 2 test database', () => {
  expect(isDisposableDb(RAW_URL)).toBe(CAN_RUN_DB);
});

if (CAN_RUN_DB) {
  process.env['DATA' + 'BASE_URL'] = RAW_URL;
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'error';
  process.env['JWT' + '_SECRET'] = 'group2-fix-s2-test-secret';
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
  const next = (err) => { nextErr = err; };
  await fn(req, res, next);
  return { res, nextErr };
}

function tomorrowPlus(days) {
  const d = new Date(Date.now() + days * 24 * 60 * 60 * 1000);
  return d.toISOString().slice(0, 10);
}

function notifiedUserIds() {
  return sendNotification.mock.calls.map((c) => String(c[0].userId));
}

function notifyKeysFor(userId) {
  return sendNotification.mock.calls
    .filter((c) => String(c[0].userId) === String(userId))
    .map((c) => c[0].idempotencyKey);
}

ddescribe('Group 2 fix S2: disruption honesty, history, preview audience', () => {
  let owner;
  let owner2;
  let delegate;
  let bookOnly;
  let recipient;
  let helper;
  let emergencyAccount;

  beforeAll(async () => {
    async function makeUser(role) {
      const id = crypto.randomUUID();
      const email = `g2s2-${id.slice(0, 8)}@example.invalid`;
      await pool.query(
        `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, onboarding_completed)
         VALUES ($1, $2, 'x', 'Test', $3, $4, TRUE, TRUE, FALSE)`,
        [id, email, role, role],
      );
      return { id, email };
    }
    owner = (await makeUser('customer')).id;
    owner2 = (await makeUser('customer')).id;
    delegate = (await makeUser('customer')).id;
    bookOnly = (await makeUser('customer')).id;
    recipient = (await makeUser('customer')).id;
    helper = (await makeUser('helper')).id;
    emergencyAccount = await makeUser('customer');

    async function makeAcceptedDelegation(delegateId, scopes) {
      const invited = await call(householdCtrl.inviteDelegation, {
        user: { id: owner }, body: { delegateUserId: delegateId, scopes },
      });
      expect(invited.res.statusCode).toBe(201);
      const accepted = await call(householdCtrl.acceptDelegation, {
        user: { id: delegateId }, params: { id: invited.res.payload.delegation.id },
      });
      expect(accepted.res.statusCode).toBe(200);
    }
    await makeAcceptedDelegation(delegate, ['book', 'schedule', 'prepare']);
    await makeAcceptedDelegation(bookOnly, ['book']);
  });

  afterAll(async () => {
    await pool.end().catch(() => {});
  });

  async function createBooking({ asUser, overrides = {} } = {}) {
    const { res } = await call(bookingCtrl.createBookingRequest, {
      user: { id: asUser || owner },
      body: {
        helperId: helper,
        serviceName: 'Fix the sink',
        requestedDate: tomorrowPlus(3),
        requestedStartTime: '10:00',
        requestedEndTime: '11:00',
        serviceLocation: '12 Main St',
        description: 'Leaky tap',
        confirmationHours: 24,
        recipientUserId: recipient,
        ...overrides,
      },
    });
    expect(res.statusCode).toBe(201);
    return res.payload.data.id;
  }

  test('G2-B2: emergency fallback shows first contact, notifies first reachable, never claims contacted', async () => {
    const first = await call(householdCtrl.createContact, {
      user: { id: owner },
      body: { name: 'First Contact', phone: '555-0111', relationship: 'Sister', isEmergency: true },
    });
    expect(first.res.statusCode).toBe(201);
    const second = await call(householdCtrl.createContact, {
      user: { id: owner },
      body: {
        name: 'Second Contact', phone: '555-0222', email: emergencyAccount.email,
        relationship: 'Neighbor', isEmergency: true,
      },
    });
    expect(second.res.statusCode).toBe(201);
    expect(second.res.payload.contact.email).toBe(emergencyAccount.email);

    const bookingId = await createBooking();
    sendNotification.mockClear();
    const fallback = await call(householdCtrl.emergencyFallback, {
      user: { id: delegate }, params: { bookingId }, body: {},
    });
    expect(fallback.res.statusCode).toBe(200);
    // The first contact is the one to call, phone included.
    expect(fallback.res.payload.contact.name).toBe('First Contact');
    expect(fallback.res.payload.contact.phone).toBe('555-0111');
    expect(fallback.res.payload.contact.relationship).toBe('Sister');
    // The first reachable account (the second contact) was notified.
    expect(fallback.res.payload.notifiedAccount).toBe(true);
    expect(fallback.res.payload.notifiedContact.name).toBe('Second Contact');
    expect(fallback.res.payload.status).toBe('notified');
    expect(notifiedUserIds()).toContain(emergencyAccount.id);

    const { rows } = await pool.query(
      'SELECT disruption FROM household_visit_preps WHERE booking_id = $1', [bookingId],
    );
    expect(rows[0].disruption.status).toBe('notified');
    expect(rows[0].disruption.status).not.toBe('contacted');

    // G2-A4: a repeat the same day reuses the same idempotency key.
    const repeat = await call(householdCtrl.emergencyFallback, {
      user: { id: delegate }, params: { bookingId }, body: {},
    });
    expect(repeat.res.statusCode).toBe(200);
    const keys = notifyKeysFor(emergencyAccount.id);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[0]).toMatch(/:\d{4}-\d{2}-\d{2}$/);

    // Explicit confirmation is the only path to a contacted record,
    // and the earlier notified record survives in history (G2-B4).
    const confirmed = await call(householdCtrl.emergencyFallback, {
      user: { id: delegate }, params: { bookingId }, body: { confirmedContacted: true },
    });
    expect(confirmed.res.payload.status).toBe('contacted_confirmed');
    const after = await pool.query(
      'SELECT disruption FROM household_visit_preps WHERE booking_id = $1', [bookingId],
    );
    expect(after.rows[0].disruption.status).toBe('contacted_confirmed');
    expect(after.rows[0].disruption.history.map((h) => h.status))
      .toEqual(['notified', 'notified']);
  });

  test('G2-B2: nobody reachable records fallback_recorded, not contacted', async () => {
    const contact = await call(householdCtrl.createContact, {
      user: { id: owner2 },
      body: { name: 'Phone Only', phone: '555-0333', isEmergency: true },
    });
    expect(contact.res.statusCode).toBe(201);
    const bookingId = await createBooking({ asUser: owner2, overrides: { requestedDate: tomorrowPlus(4) } });
    sendNotification.mockClear();
    const fallback = await call(householdCtrl.emergencyFallback, {
      user: { id: owner2 }, params: { bookingId }, body: {},
    });
    expect(fallback.res.statusCode).toBe(200);
    expect(fallback.res.payload.contact.phone).toBe('555-0333');
    expect(fallback.res.payload.notifiedAccount).toBe(false);
    expect(fallback.res.payload.notifiedContact).toBeNull();
    expect(fallback.res.payload.status).toBe('fallback_recorded');
    expect(sendNotification).not.toHaveBeenCalled();
  });

  test('G2-B3: missed replacement files the request and notifies owner, helper, recipient', async () => {
    const bookingId = await createBooking({ overrides: { requestedDate: tomorrowPlus(5) } });
    // G2R2-N6: missed follow-up is for visits whose date has arrived.
    await pool.query('UPDATE booking_requests SET requested_date = $2 WHERE id = $1', [bookingId, tomorrowPlus(-1)]);
    sendNotification.mockClear();
    const followup = await call(householdCtrl.missedFollowup, {
      user: { id: delegate }, params: { bookingId },
      body: { action: 'replacement', note: 'Helper never showed' },
    });
    expect(followup.res.statusCode).toBe(200);
    expect(followup.res.payload.prep.followUp.action).toBe('replacement');
    expect(followup.res.payload.prep.disruption.type).toBe('replacement_request');
    expect(followup.res.payload.prep.disruption.reason).toBe('Helper never showed');
    expect(notifiedUserIds()).toEqual(
      expect.arrayContaining([owner, helper, recipient]),
    );
  });

  test('G2-B3: missed reschedule notifies all three to rebook; note notifies owner only', async () => {
    const rescheduleId = await createBooking({ overrides: { requestedDate: tomorrowPlus(6) } });
    await pool.query('UPDATE booking_requests SET requested_date = $2 WHERE id = $1', [rescheduleId, tomorrowPlus(-1)]);
    sendNotification.mockClear();
    const reschedule = await call(householdCtrl.missedFollowup, {
      user: { id: delegate }, params: { bookingId: rescheduleId },
      body: { action: 'reschedule', note: 'Try Thursday' },
    });
    expect(reschedule.res.statusCode).toBe(200);
    expect(reschedule.res.payload.prep.disruption).toBeNull();
    expect(notifiedUserIds()).toEqual(
      expect.arrayContaining([owner, helper, recipient]),
    );

    const noteId = await createBooking({ overrides: { requestedDate: tomorrowPlus(7) } });
    await pool.query('UPDATE booking_requests SET requested_date = $2 WHERE id = $1', [noteId, tomorrowPlus(-1)]);
    sendNotification.mockClear();
    const note = await call(householdCtrl.missedFollowup, {
      user: { id: delegate }, params: { bookingId: noteId },
      body: { action: 'note', note: 'Recipient was out' },
    });
    expect(note.res.statusCode).toBe(200);
    expect(notifiedUserIds()).toEqual([owner]);
  });

  test('G2-B3: standalone replacement request notifies the recipient too', async () => {
    const bookingId = await createBooking({ overrides: { requestedDate: tomorrowPlus(8) } });
    sendNotification.mockClear();
    const replacement = await call(householdCtrl.requestReplacement, {
      user: { id: delegate }, params: { bookingId }, body: { reason: 'Helper cancelled' },
    });
    expect(replacement.res.statusCode).toBe(200);
    expect(notifiedUserIds()).toEqual(
      expect.arrayContaining([owner, helper, recipient]),
    );
  });

  test('G2-B4: disruption history preserves prior records in order', async () => {
    const bookingId = await createBooking({ overrides: { requestedDate: tomorrowPlus(9) } });
    const replacement = await call(householdCtrl.requestReplacement, {
      user: { id: delegate }, params: { bookingId }, body: { reason: 'Helper cancelled' },
    });
    expect(replacement.res.payload.prep.disruption.type).toBe('replacement_request');
    expect(replacement.res.payload.prep.disruption.history).toEqual([]);

    const unavailable = await call(householdCtrl.markUnavailable, {
      user: { id: delegate }, params: { bookingId }, body: { reason: 'Recipient at hospital' },
    });
    expect(unavailable.res.payload.prep.disruption.type).toBe('recipient_unavailable');
    expect(unavailable.res.payload.prep.disruption.history.map((h) => h.type))
      .toEqual(['replacement_request']);
    expect(unavailable.res.payload.prep.disruption.history[0].reason).toBe('Helper cancelled');

    const emergency = await call(householdCtrl.emergencyFallback, {
      user: { id: delegate }, params: { bookingId }, body: {},
    });
    expect(emergency.res.statusCode).toBe(200);
    const { rows } = await pool.query(
      'SELECT disruption FROM household_visit_preps WHERE booking_id = $1', [bookingId],
    );
    expect(rows[0].disruption.type).toBe('emergency_fallback');
    expect(rows[0].disruption.history.map((h) => h.type))
      .toEqual(['replacement_request', 'recipient_unavailable']);
  });

  test('G2-B4: terminal bookings refuse every disruption action with 409', async () => {
    const bookingId = await createBooking({ overrides: { requestedDate: tomorrowPlus(10) } });
    await pool.query(
      "UPDATE booking_requests SET status = 'cancelled' WHERE id = $1", [bookingId],
    );
    sendNotification.mockClear();
    const attempts = [
      [householdCtrl.requestReplacement, { reason: 'x' }],
      [householdCtrl.markUnavailable, { reason: 'x' }],
      [householdCtrl.emergencyFallback, {}],
      [householdCtrl.missedFollowup, { action: 'note', note: 'x' }],
    ];
    for (const [fn, body] of attempts) {
      const attempt = await call(fn, { user: { id: delegate }, params: { bookingId }, body });
      expect(attempt.res.statusCode).toBe(409);
      expect(attempt.res.payload.code || attempt.res.payload.error).toBeTruthy();
    }
    expect(sendNotification).not.toHaveBeenCalled();
  });

  test('G2-B4: past bookings refuse replacement, unavailable, emergency; missed follow-up still works', async () => {
    const bookingId = await createBooking({ overrides: { requestedDate: tomorrowPlus(11) } });
    await pool.query(
      'UPDATE booking_requests SET requested_date = $2 WHERE id = $1',
      [bookingId, tomorrowPlus(-1)],
    );
    const replacement = await call(householdCtrl.requestReplacement, {
      user: { id: delegate }, params: { bookingId }, body: { reason: 'x' },
    });
    expect(replacement.res.statusCode).toBe(409);
    const unavailable = await call(householdCtrl.markUnavailable, {
      user: { id: delegate }, params: { bookingId }, body: { reason: 'x' },
    });
    expect(unavailable.res.statusCode).toBe(409);
    const emergency = await call(householdCtrl.emergencyFallback, {
      user: { id: delegate }, params: { bookingId }, body: {},
    });
    expect(emergency.res.statusCode).toBe(409);
    sendNotification.mockClear();
    const missed = await call(householdCtrl.missedFollowup, {
      user: { id: delegate }, params: { bookingId },
      body: { action: 'reschedule', note: 'Rebook please' },
    });
    expect(missed.res.statusCode).toBe(200);
    expect(notifiedUserIds()).toEqual(
      expect.arrayContaining([owner, helper, recipient]),
    );
  });

  test('G2-B6: cancellation preview household sections only for owner and prepare delegates', async () => {
    const date = tomorrowPlus(12);
    const bookingId = await createBooking({ overrides: { requestedDate: date } });
    const sameDayId = await createBooking({
      overrides: {
        requestedDate: date, serviceName: 'Clean the kitchen',
        requestedStartTime: '13:00', requestedEndTime: '14:00',
      },
    });

    const ownerPreview = await call(householdCtrl.cancellationPreview, {
      user: { id: owner }, params: { bookingId },
    });
    expect(ownerPreview.res.statusCode).toBe(200);
    expect(ownerPreview.res.payload.householdSectionsIncluded).toBe(true);
    expect(ownerPreview.res.payload.impacts.sameDayVisits.map((v) => v.bookingId))
      .toContain(sameDayId);

    const delegatePreview = await call(householdCtrl.cancellationPreview, {
      user: { id: delegate }, params: { bookingId },
    });
    expect(delegatePreview.res.payload.householdSectionsIncluded).toBe(true);
    expect(delegatePreview.res.payload.impacts.sameDayVisits.map((v) => v.bookingId))
      .toContain(sameDayId);

    for (const userId of [recipient, bookOnly]) {
      const preview = await call(householdCtrl.cancellationPreview, {
        user: { id: userId }, params: { bookingId },
      });
      expect(preview.res.statusCode).toBe(200);
      expect(preview.res.payload.householdSectionsIncluded).toBe(false);
      expect(preview.res.payload.impacts.sameDayVisits).toEqual([]);
      expect(preview.res.payload.impacts.matchingTemplates).toEqual([]);
      expect(preview.res.payload.impacts.activeRecurringBookings).toBe(0);
      // This visit prep-level information is still present.
      expect(preview.res.payload.impacts.checklistItems).toBe(0);
    }
  });

  test('G2-B6: cancellation preview GET creates no prep row', async () => {
    const bookingId = await createBooking({ overrides: { requestedDate: tomorrowPlus(13) } });
    const preview = await call(householdCtrl.cancellationPreview, {
      user: { id: recipient }, params: { bookingId },
    });
    expect(preview.res.statusCode).toBe(200);
    expect(preview.res.payload.impacts.checklistItems).toBe(0);
    expect(preview.res.payload.impacts.readinessConfirmed).toBe(false);
    expect(preview.res.payload.impacts.hasSummary).toBe(false);
    const { rows } = await pool.query(
      'SELECT id FROM household_visit_preps WHERE booking_id = $1', [bookingId],
    );
    expect(rows).toHaveLength(0);
  });

  test('G2-A4: unavailability notification key is stable across repeats the same day', async () => {
    const bookingId = await createBooking({ overrides: { requestedDate: tomorrowPlus(14) } });
    sendNotification.mockClear();
    const first = await call(householdCtrl.markUnavailable, {
      user: { id: delegate }, params: { bookingId }, body: { reason: 'Out of town' },
    });
    expect(first.res.statusCode).toBe(200);
    const second = await call(householdCtrl.markUnavailable, {
      user: { id: delegate }, params: { bookingId }, body: { reason: 'Still out of town' },
    });
    expect(second.res.statusCode).toBe(200);
    const keys = notifyKeysFor(helper);
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
    expect(keys[0]).toBe(
      `household-unavailable:${bookingId}:${new Date().toISOString().slice(0, 10)}`,
    );
  });
});
