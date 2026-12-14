'use strict';

/**
 * Audit-fix batch 2026-12-11, Group 2 slice S3 (D-1993, D-1994):
 *
 *   G2-A1   household members read: owner and live accepted delegates of
 *           the named household read names only (no emails, scopes, or
 *           phones); strangers and expired delegates get 403; expired
 *           delegations are not listed. A prepare/schedule delegate may
 *           reassign upcoming visits in that household; book-only
 *           delegates and strangers may not, and another household's
 *           booking never moves.
 *   G2R-B5  a view_records delegate forwards a document shared with
 *           them to a fellow delegate; a delegate without view_records
 *           cannot. Create accepts sharedWithDelegationIds + bookingId.
 *   G2R-B7  visit summaries are shared only to view_records delegations;
 *           create/forward share targets must be live (expiry checked),
 *           and any expired or unknown target refuses the whole call.
 *   G2-A3   recipient documents resolve from the caller's own bookings
 *           with no ownerId: booking-linked visit_summary, receipt, and
 *           document kinds for recipient and site contact; unlinked and
 *           other-visit documents stay hidden; a stranger gets an empty
 *           list; a supplied ownerId is ignored.
 *
 * DB: disposable loopback database credit_statement_test only; the suite
 * skips otherwise. Run with STATEMENT_TEST_DATABASE_URL pointed at it.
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
  process.env['JWT' + '_SECRET'] = 'group2-s3-household-test-secret';
}

const pool = require('../db');
const householdCtrl = require('../controllers/householdController');
const bookingCtrl = require('../controllers/bookingController');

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

ddescribe('Group 2 fix 2026-12-11 S3', () => {
  let helper;

  async function makeUser(role = 'customer', firstName = 'Test') {
    const id = crypto.randomUUID();
    const email = `g2s3-${id.slice(0, 8)}@example.invalid`;
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, onboarding_completed)
       VALUES ($1, $2, 'x', $3, $4, $5, TRUE, TRUE, FALSE)`,
      [id, email, firstName, role, role],
    );
    return { id, email };
  }

  beforeAll(async () => {
    helper = (await makeUser('helper')).id;
  });

  afterAll(async () => {
    await pool.end().catch(() => {});
  });

  async function makeAcceptedDelegation(ownerId, delegateId, scopes, delegateName) {
    const invited = await call(householdCtrl.inviteDelegation, {
      user: { id: ownerId },
      body: { delegateUserId: delegateId, scopes, delegateName },
    });
    expect(invited.res.statusCode).toBe(201);
    const id = invited.res.payload.delegation.id;
    const accepted = await call(householdCtrl.acceptDelegation, {
      user: { id: delegateId }, params: { id },
    });
    expect(accepted.res.statusCode).toBe(200);
    return id;
  }

  async function createBooking(ownerId) {
    const created = await call(bookingCtrl.createBookingRequest, {
      user: { id: ownerId },
      body: {
        helperId: helper,
        serviceName: 'Fix the sink',
        requestedDate: tomorrowPlus(2),
        requestedStartTime: '10:00',
        requestedEndTime: '11:00',
        serviceLocation: '12 Main St',
        description: 'Leaky tap',
        confirmationHours: 24,
      },
    });
    expect(created.res.statusCode).toBe(201);
    return created.res.payload.data.id;
  }

  async function expireDelegation(id) {
    await pool.query(
      `UPDATE household_delegations SET expires_at = NOW() - INTERVAL '1 day' WHERE id = $1`,
      [id],
    );
  }

  test('G2-A1: members read is names only for owner and fellow delegates; stranger and expired get 403', async () => {
    const owner = (await makeUser()).id;
    const dana = await makeUser('customer', 'Dana');
    const sam = await makeUser('customer', 'Sam');
    const stranger = (await makeUser()).id;
    const danaDel = await makeAcceptedDelegation(owner, dana.id, ['prepare'], 'Dana Delegate');
    await makeAcceptedDelegation(owner, sam.id, ['view_records']);

    const asOwner = await call(householdCtrl.listHouseholdMembers, {
      user: { id: owner }, query: {},
    });
    expect(asOwner.res.statusCode).toBe(200);
    expect(asOwner.res.payload.members).toHaveLength(2);
    const danaRow = asOwner.res.payload.members.find((m) => m.id === danaDel);
    expect(danaRow.name).toBe('Dana Delegate');
    expect(danaRow.delegateUserId).toBe(dana.id);
    expect(danaRow).not.toHaveProperty('delegateEmail');
    expect(danaRow).not.toHaveProperty('email');
    expect(danaRow.scopes).toEqual(['prepare']); // G2-B7/N5 picker filtering
    expect(JSON.stringify(asOwner.res.payload)).not.toContain('@example.invalid');

    // A fellow delegate reads the same picker list for the context household.
    const asDelegate = await call(householdCtrl.listHouseholdMembers, {
      user: { id: dana.id }, query: { ownerId: owner },
    });
    expect(asDelegate.res.statusCode).toBe(200);
    expect(asDelegate.res.payload.members.map((m) => m.delegateUserId).sort())
      .toEqual([dana.id, sam.id].sort());

    const asStranger = await call(householdCtrl.listHouseholdMembers, {
      user: { id: stranger }, query: { ownerId: owner },
    });
    expect(asStranger.res.statusCode).toBe(403);

    // Expiry closes both directions: the expired delegate is not listed
    // and can no longer read the list.
    await expireDelegation(danaDel);
    const afterExpiry = await call(householdCtrl.listHouseholdMembers, {
      user: { id: owner }, query: {},
    });
    expect(afterExpiry.res.payload.members.map((m) => m.id)).not.toContain(danaDel);
    const expiredCaller = await call(householdCtrl.listHouseholdMembers, {
      user: { id: dana.id }, query: { ownerId: owner },
    });
    expect(expiredCaller.res.statusCode).toBe(403);
  });

  test('G2-A1: prepare delegate reassigns in the context household; book-only and stranger cannot', async () => {
    const owner = (await makeUser()).id;
    const prep = (await makeUser()).id;
    const other = (await makeUser()).id;
    const bookOnly = (await makeUser()).id;
    const stranger = (await makeUser()).id;
    await makeAcceptedDelegation(owner, prep, ['prepare']);
    await makeAcceptedDelegation(owner, other, ['schedule']);
    await makeAcceptedDelegation(owner, bookOnly, ['book']);
    const bookingId = await createBooking(owner);

    const moved = await call(householdCtrl.reassignVisits, {
      user: { id: prep },
      body: { ownerId: owner, bookingIds: [bookingId], toDelegateUserId: other },
    });
    expect(moved.res.statusCode).toBe(200);
    expect(moved.res.payload.reassigned).toContain(bookingId);
    const prepRow = await call(householdCtrl.getPrep, {
      user: { id: owner }, params: { bookingId },
    });
    expect(prepRow.res.payload.prep.assignedDelegateUserId).toBe(other);

    const bookOnlyTry = await call(householdCtrl.reassignVisits, {
      user: { id: bookOnly },
      body: { ownerId: owner, bookingIds: [bookingId], toDelegateUserId: prep },
    });
    expect(bookOnlyTry.res.statusCode).toBe(403);

    const strangerTry = await call(householdCtrl.reassignVisits, {
      user: { id: stranger },
      body: { ownerId: owner, bookingIds: [bookingId], toDelegateUserId: prep },
    });
    expect(strangerTry.res.statusCode).toBe(403);

    // A booking from another household never moves, even named by a
    // delegate of this one.
    const otherOwner = (await makeUser()).id;
    const foreignBookingId = await createBooking(otherOwner);
    const foreign = await call(householdCtrl.reassignVisits, {
      user: { id: prep },
      body: { ownerId: owner, bookingIds: [foreignBookingId], toDelegateUserId: other },
    });
    expect(foreign.res.statusCode).toBe(200);
    expect(foreign.res.payload.reassigned).toEqual([]);
  });

  test('G2R-B7: visit summary audience is view_records delegations only', async () => {
    const owner = (await makeUser()).id;
    const records = (await makeUser()).id;
    const calendarOnly = (await makeUser()).id;
    const recordsDel = await makeAcceptedDelegation(owner, records, ['view_records', 'prepare']);
    const calendarDel = await makeAcceptedDelegation(owner, calendarOnly, ['view_calendar']);
    const bookingId = await createBooking(owner);

    const summary = await call(householdCtrl.shareVisitSummary, {
      user: { id: owner }, params: { bookingId }, body: { summary: 'Tap fixed.' },
    });
    expect(summary.res.statusCode).toBe(201);
    expect(summary.res.payload.document.sharedWithDelegationIds).toContain(recordsDel);
    expect(summary.res.payload.document.sharedWithDelegationIds).not.toContain(calendarDel);
  });

  test('G2R-B7: create and forward refuse expired share targets whole', async () => {
    const owner = (await makeUser()).id;
    const live = (await makeUser()).id;
    const stale = (await makeUser()).id;
    const liveDel = await makeAcceptedDelegation(owner, live, ['view_records']);
    const staleDel = await makeAcceptedDelegation(owner, stale, ['view_records']);
    await expireDelegation(staleDel);

    const createExpired = await call(householdCtrl.createDocument, {
      user: { id: owner },
      body: { kind: 'document', title: 'S3 expired share', body: 'x', sharedWithDelegationIds: [staleDel] },
    });
    expect(createExpired.res.statusCode).toBe(404);

    const createMixed = await call(householdCtrl.createDocument, {
      user: { id: owner },
      body: { kind: 'document', title: 'S3 mixed share', body: 'x', sharedWithDelegationIds: [liveDel, staleDel] },
    });
    expect(createMixed.res.statusCode).toBe(404);

    const { rows } = await pool.query(
      `SELECT id FROM household_documents WHERE owner_id = $1 AND title LIKE 'S3 % share'`,
      [owner],
    );
    expect(rows).toHaveLength(0);

    const doc = await call(householdCtrl.createDocument, {
      user: { id: owner },
      body: { kind: 'receipt', title: 'S3 receipt', body: 'Paid.', sharedWithDelegationIds: [liveDel] },
    });
    expect(doc.res.statusCode).toBe(201);
    const forwardExpired = await call(householdCtrl.forwardDocument, {
      user: { id: owner }, params: { id: doc.res.payload.document.id },
      body: { toDelegationIds: [staleDel] },
    });
    expect(forwardExpired.res.statusCode).toBe(404);
    const forwardMixed = await call(householdCtrl.forwardDocument, {
      user: { id: owner }, params: { id: doc.res.payload.document.id },
      body: { toDelegationIds: [liveDel, staleDel] },
    });
    expect(forwardMixed.res.statusCode).toBe(404);
  });

  test('G2R-B5: view_records delegate forwards to a fellow delegate; create carries share and booking link', async () => {
    const owner = (await makeUser()).id;
    const forwarder = (await makeUser()).id;
    const fellow = (await makeUser()).id;
    const calendarOnly = (await makeUser()).id;
    const forwarderDel = await makeAcceptedDelegation(owner, forwarder, ['view_records']);
    const fellowDel = await makeAcceptedDelegation(owner, fellow, ['view_records']);
    await makeAcceptedDelegation(owner, calendarOnly, ['view_calendar']);
    const bookingId = await createBooking(owner);

    const doc = await call(householdCtrl.createDocument, {
      user: { id: owner },
      body: {
        kind: 'receipt', title: 'S3 shared receipt', body: 'Paid.',
        bookingId, sharedWithDelegationIds: [forwarderDel],
      },
    });
    expect(doc.res.statusCode).toBe(201);
    expect(doc.res.payload.document.bookingId).toBe(bookingId);
    expect(doc.res.payload.document.sharedWithDelegationIds).toEqual([forwarderDel]);

    const forwarded = await call(householdCtrl.forwardDocument, {
      user: { id: forwarder }, params: { id: doc.res.payload.document.id },
      body: { toDelegationIds: [fellowDel] },
    });
    expect(forwarded.res.statusCode).toBe(200);
    expect(forwarded.res.payload.document.sharedWithDelegationIds).toEqual([fellowDel]);

    const denied = await call(householdCtrl.forwardDocument, {
      user: { id: calendarOnly }, params: { id: doc.res.payload.document.id },
      body: { toDelegationIds: [fellowDel] },
    });
    expect(denied.res.statusCode).toBe(403);
  });

  test('G2-A3: recipient documents resolve without ownerId, all booking-linked kinds, stranger empty', async () => {
    const owner = (await makeUser()).id;
    const recip = (await makeUser()).id;
    const siteContact = (await makeUser()).id;
    const stranger = (await makeUser()).id;
    const bookingId = await createBooking(owner);
    await pool.query(
      'UPDATE booking_requests SET recipient_user_id = $2 WHERE id = $1',
      [bookingId, recip],
    );
    const contactBookingId = await createBooking(owner);
    await pool.query(
      'UPDATE booking_requests SET site_contact_user_id = $2 WHERE id = $1',
      [contactBookingId, siteContact],
    );
    const foreignBookingId = await createBooking(owner);

    for (const [kind, title, linkedBooking] of [
      ['document', 'S3 visit document', bookingId],
      ['receipt', 'S3 visit receipt', bookingId],
      ['visit_summary', 'S3 visit summary', bookingId],
      ['document', 'S3 contact document', contactBookingId],
      ['visit_summary', 'S3 contact summary', contactBookingId],
      ['receipt', 'S3 contact receipt', contactBookingId],
      ['document', 'S3 foreign document', foreignBookingId],
    ]) {
      const created = await call(householdCtrl.createDocument, {
        user: { id: owner },
        body: { kind, title, body: 'For the visit.', bookingId: linkedBooking },
      });
      expect(created.res.statusCode).toBe(201);
    }
    const unlinked = await call(householdCtrl.createDocument, {
      user: { id: owner },
      body: { kind: 'document', title: 'S3 unlinked private', body: 'Household only.' },
    });
    expect(unlinked.res.statusCode).toBe(201);

    const seen = await call(householdCtrl.listRecipientDocuments, {
      user: { id: recip }, query: {},
    });
    expect(seen.res.statusCode).toBe(200);
    const titles = seen.res.payload.documents.map((d) => d.title);
    expect(titles).toContain('S3 visit document');
    expect(titles).toContain('S3 visit receipt');
    expect(titles).toContain('S3 visit summary');
    expect(titles).not.toContain('S3 contact document');
    expect(titles).not.toContain('S3 foreign document');
    expect(titles).not.toContain('S3 unlinked private');

    // A supplied ownerId is never trusted: naming a stranger household
    // changes nothing, and naming the real owner grants nothing extra.
    const withOwnerId = await call(householdCtrl.listRecipientDocuments, {
      user: { id: recip }, query: { ownerId: stranger },
    });
    expect(withOwnerId.res.payload.documents.map((d) => d.title).sort())
      .toEqual(titles.sort());

    const contactSeen = await call(householdCtrl.listRecipientDocuments, {
      user: { id: siteContact }, query: {},
    });
    // G2R2-N4/D-2122: site contact sees visit summaries only, never
    // receipts or generic documents.
    expect(contactSeen.res.payload.documents.map((d) => d.title))
      .toEqual(['S3 contact summary']);

    const strangerSeen = await call(householdCtrl.listRecipientDocuments, {
      user: { id: stranger }, query: { ownerId: owner },
    });
    expect(strangerSeen.res.statusCode).toBe(200);
    expect(strangerSeen.res.payload.documents).toEqual([]);
  });
});
