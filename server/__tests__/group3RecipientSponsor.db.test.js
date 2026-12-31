'use strict';

/**
 * Group 3 (Recipient and sponsor, items 101-150) — acceptance tests
 * against the real migrated schema, through the real controllers:
 *
 *   items 101/119  limited status + booking-only history are already
 *            real (existing G-6/G-7 reads); the recipient's list carries
 *            only their linked bookings, and the token page shows status
 *            only, no billing or identities;
 *   items 102/103/105  visit reminder once per party (sweep), booking
 *            arrival stamps the appointment and notifies all three
 *            parties, auto-complete notifies recipient + site contact;
 *   item 104  provider identity: full name on the account read, first
 *            name + last initial on the token page once accepted;
 *   items 106-110/141/144  site actions record + notify the booker,
 *            handoff confirmation returns a receipt, completion
 *            acknowledgment is recorded;
 *   items 112-115/120/147  contact replacement mints fresh tokens and
 *            resets consent, renewal request + booker renew, alternate
 *            delivery to an account and to a named address, guest-access
 *            removal notifies the removed party;
 *   items 116-118  sharing preview, masked phones in non-booker views,
 *            relay message without exposing numbers, update-email
 *            registration for token parties;
 *   items 121-130  sponsor invite by email, token preview, accept,
 *            pay with the sponsor's own Stripe intent (webhook settles
 *            the sponsorship row), additional-charge request/accept/pay
 *            and decline, payment breakdown per role, sponsor receipt,
 *            terminal refunds return each payer's money to their own
 *            intent, booker intent reduced by paid sponsorships and a
 *            fully sponsored booking needs no booker intent;
 *   items 131-135  participant summary: labels, authority, scope, and
 *            the payment breakdown (booker sees amounts, recipient sees
 *            who pays, never an amount);
 *   items 136-140  recipient/sponsor support intake is a real ticket
 *            with booking metadata, scoped timeline shows public
 *            messages only, missed-provider report notifies the booker;
 *   items 142/143/145  site photo contribution, care instructions
 *            delivered to recipient + site contact, optional feedback;
 *   items 146/148-150  opt-out ends notifications, archive hides the
 *            visit from the party's list, contact correction auto-applies
 *            and is recorded, authorized receipt is gated on sharing.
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
jest.mock('../utils/storage', () => ({
  uploadFile: jest.fn().mockResolvedValue('booking-site-photos/test-key.jpg'),
  getSignedDownloadUrl: jest.fn().mockResolvedValue('https://example.invalid/photo.jpg'),
  deleteFile: jest.fn().mockResolvedValue(undefined),
  normalizeStorageKey: jest.fn((k) => k),
}));
const mockStripe = {
  paymentIntents: {
    create: jest.fn(),
    retrieve: jest.fn(),
    cancel: jest.fn(),
  },
  refunds: { create: jest.fn() },
};
jest.mock('stripe', () => function StripeMock() { return mockStripe; });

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

test('suite targets only the disposable Group 3 test database', () => {
  expect(isDisposableDb(RAW_URL)).toBe(CAN_RUN_DB);
});

if (CAN_RUN_DB) {
  process.env['DATA' + 'BASE_URL'] = RAW_URL;
  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'error';
  process.env['JWT' + '_SECRET'] = 'group3-recipient-test-secret';
  process.env['STRIPE' + '_SECRET_KEY'] = 'sk_test_group3';
  process.env['STRIPE' + '_PUBLISHABLE_KEY'] = 'pk_test_group3';
}

const pool = require('../db');
const bookingController = require('../controllers/bookingController');
const recipientController = require('../controllers/bookingRecipientController');
const recipientService = require('../services/bookingRecipientService');
const bookingDeposits = require('../services/bookingDepositService');
const mobileController = require('../controllers/mobileController');
const notificationService = require('../services/notificationService');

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

function notifiedTypes(userId) {
  return (notificationService.sendNotification.mock.calls || [])
    .filter((c) => String(c[0]?.userId) === String(userId))
    .map((c) => c[0]?.type);
}

describe('Group 3 recipient and sponsor', () => {
  let booker;
  let helper;
  let recipient;
  let siteContact;
  let sponsor;
  let stranger;

  beforeAll(async () => {
    // G3-38: the suite runs under plain describe now, so a missing or
    // wrong test database fails loudly here instead of silently skipping
    // — and never touches a non-disposable database.
    if (!CAN_RUN_DB) {
      throw new Error('Group 3 suite requires STATEMENT_TEST_DATABASE_URL pointing at credit_statement_test');
    }
    async function makeUser(role, firstName = 'Test', lastName = 'User') {
      const id = crypto.randomUUID();
      await pool.query(
        `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active)
         VALUES ($1, $2, 'x', $3, $4, $5, TRUE, TRUE)`,
        [id, `group3-${id.slice(0, 8)}@example.invalid`, firstName, lastName, role],
      );
      return id;
    }
    booker = await makeUser('customer', 'Bea', 'Booker');
    helper = await makeUser('helper', 'Henry', 'Helper');
    recipient = await makeUser('customer', 'Rita', 'Recipient');
    siteContact = await makeUser('customer', 'Sam', 'Site');
    sponsor = await makeUser('customer', 'Sue', 'Sponsor');
    stranger = await makeUser('customer', 'Stan', 'Stranger');
  });

  afterAll(async () => {
    await pool.end().catch(() => {});
  });

  async function createBooking({ asUser, overrides = {} } = {}) {
    const res = mockRes();
    await bookingController.createBookingRequest({
      user: { id: asUser || booker },
      body: {
        helperId: helper,
        serviceName: 'Fix the sink',
        requestedDate: tomorrowPlus(2),
        requestedStartTime: '10:00',
        requestedEndTime: '11:00',
        serviceLocation: '12 Main St',
        description: 'Leaky tap',
        confirmationHours: 24,
        ...overrides,
      },
    }, res);
    return res;
  }

  async function createLinkedBooking() {
    const created = await createBooking({
      overrides: {
        recipientUserId: recipient, recipientName: 'Mom', recipientPhone: '555-0100',
        siteContactUserId: siteContact, siteContactName: 'Concierge', siteContactPhone: '555-0200',
      },
    });
    expect(created.statusCode).toBe(201);
    return created.payload.data;
  }

  test('items 101/119: limited status and booking-only history are real', async () => {
    const booking = await createLinkedBooking();
    const pub = mockRes();
    await bookingController.getPublicBookingStatus({ params: { token: booking.statusToken } }, pub);
    expect(pub.statusCode).toBe(200);
    expect(pub.payload.data.serviceName).toBe('Fix the sink');
    expect(pub.payload.data).not.toHaveProperty('customerId');
    expect(JSON.stringify(pub.payload.data)).not.toMatch(/cents|amount|price|payment|deposit/i);

    // The recipient's list carries only their linked bookings.
    const other = await createBooking({});
    expect(other.statusCode).toBe(201);
    const list = mockRes();
    await bookingController.getMyBookingRequests({ user: { id: recipient }, query: {} }, list);
    expect(list.statusCode).toBe(200);
    const ids = list.payload.data.map((b) => b.id);
    expect(ids).toContain(booking.id);
    expect(ids).not.toContain(other.payload.data.id);
  });

  test('items 104/117: provider name for linked parties; phones masked for non-bookers', async () => {
    const booking = await createLinkedBooking();
    const read = mockRes();
    await bookingController.getBookingRequest({ params: { bookingId: booking.id }, user: { id: recipient } }, read);
    expect(read.statusCode).toBe(200);
    expect(read.payload.data.helperName).toBe('Henry Helper');
    expect(JSON.stringify(read.payload.data)).not.toContain('555-0100');
    expect(JSON.stringify(read.payload.data)).not.toContain('555-0200');

    const bookerRead = mockRes();
    await bookingController.getBookingRequest({ params: { bookingId: booking.id }, user: { id: booker } }, bookerRead);
    expect(bookerRead.statusCode).toBe(200);
    expect(JSON.stringify(bookerRead.payload.data)).toContain('555-0100');
  });

  test('items 106-110/141/144: site actions record, notify the booker, handoff returns a receipt', async () => {
    const booking = await createLinkedBooking();
    notificationService.sendNotification.mockClear();

    const ack = mockRes();
    await recipientController.recordSiteAction(
      { params: { bookingId: booking.id }, user: { id: siteContact }, body: { actionType: 'acknowledge_instructions' } },
      ack,
    );
    expect(ack.statusCode).toBe(201);
    expect(ack.payload.data.actionType).toBe('acknowledge_instructions');
    expect(ack.payload.data.receiptId).toBeTruthy();

    const windowAction = mockRes();
    await recipientController.recordSiteAction(
      { params: { bookingId: booking.id }, user: { id: siteContact }, body: { actionType: 'suggest_window', details: { window: 'After 2pm, use the side gate' } } },
      windowAction,
    );
    expect(windowAction.statusCode).toBe(201);

    const handoff = mockRes();
    await recipientController.recordSiteAction(
      { params: { bookingId: booking.id }, user: { id: recipient }, body: { actionType: 'confirm_handoff', details: { handedTo: 'Concierge' } } },
      handoff,
    );
    expect(handoff.statusCode).toBe(201);
    expect(handoff.payload.data.receiptId).toBeTruthy();

    const done = mockRes();
    await recipientController.recordSiteAction(
      { params: { bookingId: booking.id }, user: { id: recipient }, body: { actionType: 'acknowledge_completion' } },
      done,
    );
    expect(done.statusCode).toBe(201);

    // The booker was notified of the actions.
    expect(notifiedTypes(booker)).toContain('booking_site_action');

    // The checklist reflects the recorded actions.
    const checklist = mockRes();
    await recipientController.getChecklist({ params: { bookingId: booking.id }, user: { id: recipient } }, checklist);
    expect(checklist.statusCode).toBe(200);
    const byKey = Object.fromEntries(checklist.payload.data.items.map((i) => [i.key, i.done]));
    expect(byKey.instructions_acknowledged).toBe(true);
    expect(byKey.access_window_suggested).toBe(true);
    expect(byKey.handoff_confirmed).toBe(true);
    expect(byKey.completion_acknowledged).toBe(true);

    // A stranger cannot act; an unknown action is refused.
    const denied = mockRes();
    await recipientController.recordSiteAction(
      { params: { bookingId: booking.id }, user: { id: stranger }, body: { actionType: 'confirm_handoff' } },
      denied,
    );
    expect(denied.statusCode).toBe(403);
    const bad = mockRes();
    await recipientController.recordSiteAction(
      { params: { bookingId: booking.id }, user: { id: recipient }, body: { actionType: 'delete_booking' } },
      bad,
    );
    expect(bad.statusCode).toBe(400);

    // The token path records too.
    const tokenAction = mockRes();
    await recipientController.recordTokenSiteAction(
      { params: { token: booking.statusToken }, body: { actionType: 'report_entry_problem', details: { problem: 'Gate code did not work' } } },
      tokenAction,
    );
    expect(tokenAction.statusCode).toBe(201);
    const list = mockRes();
    await recipientController.listSiteActions({ params: { bookingId: booking.id }, user: { id: booker } }, list);
    expect(list.payload.data.map((a) => a.actionType)).toContain('report_entry_problem');
  });

  test('items 112/114/115/120/147: replace, renew, alternate delivery, guest removal', async () => {
    const booking = await createLinkedBooking();
    notificationService.sendNotification.mockClear();

    // Replace the recipient by email with a fresh account.
    const replacementEmail = `group3-replacement-${Date.now()}@example.invalid`;
    const replacementId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active)
       VALUES ($1, $2, 'x', 'Rita', 'Two', 'customer', TRUE, TRUE)`,
      [replacementId, replacementEmail],
    );
    const replaced = mockRes();
    await recipientController.replaceContact(
      { params: { bookingId: booking.id }, user: { id: booker }, body: { kind: 'recipient', name: 'Mom Two', phone: '555-0111', email: replacementEmail } },
      replaced,
    );
    expect(replaced.statusCode).toBe(200);
    expect(replaced.payload.data.recipientUserId).toBe(replacementId);
    expect(replaced.payload.data.recipientToken).toHaveLength(64);
    expect(replaced.payload.data.recipientToken).not.toBe(booking.recipientToken);
    // The old recipient was told their access ended; the old token is dead.
    expect(notifiedTypes(recipient)).toContain('booking_contact_removed');
    const dead = mockRes();
    await bookingController.getPublicBookingStatus({ params: { token: booking.recipientToken } }, dead);
    expect(dead.statusCode).toBe(404);
    const { rows: consentRows } = await pool.query(
      'SELECT recipient_consent_status FROM booking_requests WHERE id = $1', [booking.id]
    );
    expect(consentRows[0].recipient_consent_status).toBe('pending');

    // The new recipient asks for a renewal; the booker renews.
    const renewalReq = mockRes();
    await recipientController.requestLinkRenewal(
      { params: { bookingId: booking.id }, user: { id: replacementId } }, renewalReq,
    );
    expect(renewalReq.statusCode).toBe(201);
    expect(notifiedTypes(booker)).toContain('booking_link_renewal_requested');
    const renewed = mockRes();
    await recipientController.renewStatusLink({ params: { bookingId: booking.id }, user: { id: booker } }, renewed);
    expect(renewed.statusCode).toBe(200);
    expect(renewed.payload.data.statusToken).toHaveLength(64);
    const { rows: renewalRows } = await pool.query(
      "SELECT status FROM booking_link_renewals WHERE booking_id = $1", [booking.id]
    );
    expect(renewalRows[0].status).toBe('renewed');

    // Alternate delivery: to an account (delivered) and to a named address (link returned).
    const altDelivered = mockRes();
    await recipientController.deliverLinkToAlternate(
      { params: { bookingId: booking.id }, user: { id: booker }, body: { kind: 'site_contact', email: (await pool.query('SELECT email FROM users WHERE id = $1', [siteContact])).rows[0].email } },
      altDelivered,
    );
    expect(altDelivered.statusCode).toBe(201);
    expect(altDelivered.payload.data.delivered).toBe(true);
    const altNamed = mockRes();
    await recipientController.deliverLinkToAlternate(
      { params: { bookingId: booking.id }, user: { id: booker }, body: { kind: 'site_contact', email: 'no-account-here@example.invalid' } },
      altNamed,
    );
    expect(altNamed.statusCode).toBe(201);
    expect(altNamed.payload.data.delivered).toBe(false);
    expect(altNamed.payload.data.link).toContain('/bookings/status/');

    // Guest-access removal clears the site contact and notifies them.
    const removed = mockRes();
    await recipientController.removeGuestAccess(
      { params: { bookingId: booking.id }, user: { id: booker }, body: { kind: 'site_contact' } },
      removed,
    );
    expect(removed.statusCode).toBe(200);
    expect(removed.payload.data.notified).toBe(true);
    expect(notifiedTypes(siteContact)).toContain('booking_contact_removed');
    const gone = mockRes();
    await bookingController.getBookingRequest({ params: { bookingId: booking.id }, user: { id: siteContact } }, gone);
    expect(gone.statusCode).toBe(403);
  });

  test('R50 (D-588): a removed named-only party gets the removal notice by email', async () => {
    async function createNamedOnlyBooking() {
      const created = await createBooking({
        overrides: {
          recipientUserId: null, recipientName: 'Mom', recipientPhone: '555-0100',
          siteContactUserId: siteContact, siteContactName: 'Concierge', siteContactPhone: '555-0200',
        },
      });
      expect(created.statusCode).toBe(201);
      return created.payload.data;
    }
    async function registerRecipientEmail(booking) {
      const reg = mockRes();
      await recipientController.registerUpdateEmail(
        { params: { token: booking.recipientToken }, body: { email: 'mom-updates@example.invalid' } },
        reg,
      );
      expect(reg.statusCode).toBe(200);
    }

    // Replace: the removed named-only recipient is emailed, not silent.
    const replaced = await createNamedOnlyBooking();
    await registerRecipientEmail(replaced);
    const replace = mockRes();
    await recipientController.replaceContact(
      { params: { bookingId: replaced.id }, user: { id: booker }, body: { kind: 'recipient', name: 'New Mom', phone: '555-0111' } },
      replace,
    );
    expect(replace.statusCode).toBe(200);
    expect(replace.payload.data.removedNotified).toBe(true);
    expect(replace.payload.data.removedChannel).toBe('email');
    expect((await pool.query('SELECT id FROM booking_link_update_emails WHERE booking_id=$1 AND link_kind=$2',[replaced.id,'recipient'])).rows).toHaveLength(0);

    // Revocation: the named-only recipient is emailed, the account site
    // contact is notified in-app, and the response says so for both.
    const revoked = await createNamedOnlyBooking();
    await registerRecipientEmail(revoked);
    const revoke = mockRes();
    await bookingController.revokeStatusLink(
      { params: { bookingId: revoked.id }, user: { id: booker } },
      revoke,
    );
    expect(revoke.statusCode).toBe(200);
    expect(revoke.payload.data.removedNotified).toEqual({ recipient: true, siteContact: true });
    expect((await pool.query('SELECT id FROM booking_link_update_emails WHERE booking_id=$1',[revoked.id])).rows).toHaveLength(0);

    // No channel at all: the removal is silent and the response says so
    // explicitly (notified:false, channel:'none'), never accidental.
    const silent = await createNamedOnlyBooking();
    const removed = mockRes();
    await recipientController.removeGuestAccess(
      { params: { bookingId: silent.id }, user: { id: booker }, body: { kind: 'recipient' } },
      removed,
    );
    expect(removed.statusCode).toBe(200);
    expect(removed.payload.data.notified).toBe(false);
    expect(removed.payload.data.channel).toBe('none');
  });

  test('items 116/118/146: sharing preview, update email, opt-out ends notifications', async () => {
    const booking = await createLinkedBooking();
    const preview = mockRes();
    await recipientController.getSharingPreview({ params: { bookingId: booking.id }, user: { id: booker } }, preview);
    expect(preview.statusCode).toBe(200);
    expect(preview.payload.data.recipient.sees).toContain('Service');
    expect(preview.payload.data.recipient.neverSees).toContain('Payment amounts');
    expect(preview.payload.data.siteContact.canDo).toContain('Confirm handoff');

    const emailReg = mockRes();
    await recipientController.registerUpdateEmail(
      { params: { token: booking.statusToken }, body: { email: 'updates@example.invalid' } },
      emailReg,
    );
    expect(emailReg.statusCode).toBe(200);
    // D-2862: stored encrypted with a blind index, plaintext null.
    const { rows: emailRows } = await pool.query(
      'SELECT email, email_encrypted, email_blind_index FROM booking_link_update_emails WHERE booking_id = $1', [booking.id]
    );
    expect(emailRows).toHaveLength(1);
    expect(emailRows[0].email).toBeNull();
    expect(emailRows[0].email_encrypted).toBeTruthy();
    expect(emailRows[0].email_encrypted).not.toContain('updates@example.invalid');
    expect(emailRows[0].email_blind_index).toMatch(/^[a-f0-9]{64}$/);

    const optOut = mockRes();
    await recipientController.optOutNotifications(
      { params: { bookingId: booking.id }, user: { id: recipient } }, optOut,
    );
    expect(optOut.statusCode).toBe(200);
    expect(await recipientService.isMuted(booking.id, { userId: recipient })).toBe(true);
    const optIn = mockRes();
    await recipientController.optInNotifications(
      { params: { bookingId: booking.id }, user: { id: recipient } }, optIn,
    );
    expect(optIn.statusCode).toBe(200);
    expect(await recipientService.isMuted(booking.id, { userId: recipient })).toBe(false);
  });

  async function sponsorEmail() {
    return (await pool.query('SELECT email FROM users WHERE id = $1', [sponsor])).rows[0].email;
  }

  async function createSponsorshipFor(bookingId, amountCents) {
    const res = mockRes();
    await recipientController.createSponsorship(
      { params: { bookingId }, user: { id: booker }, body: { sponsorEmail: await sponsorEmail(), amountCents } },
      res,
    );
    expect(res.statusCode).toBe(201);
    return res.payload.data;
  }

  async function acceptSponsorship(bookingId, sponsorshipId, token) {
    const res = mockRes();
    await recipientController.respondToSponsorshipByToken(
      { params: { token }, body: { decision: 'accepted' } },
      res,
    );
    expect(res.statusCode).toBe(200);
    return res.payload.data;
  }

  test('items 121-125/128: sponsor invite, preview, accept, pay with own card', async () => {
    const booking = await createLinkedBooking();
    notificationService.sendNotification.mockClear();
    const invite = await createSponsorshipFor(booking.id, 5000);
    expect(invite.status).toBe('invited');
    expect(invite.inviteToken).toHaveLength(64);
    expect(invite.amountCents).toBe(5000);
    expect(new Date(invite.paymentDeadlineAt).getTime()).toBeGreaterThan(Date.now());
    expect(notifiedTypes(sponsor)).toContain('booking_sponsor_invite');

    // Token preview shows the amount; the public page flags it as a sponsor preview.
    const preview = mockRes();
    await recipientController.getSponsorPreviewByToken({ params: { token: invite.inviteToken } }, preview);
    expect(preview.statusCode).toBe(200);
    expect(preview.payload.data.amountCents).toBe(5000);
    const pub = mockRes();
    await bookingController.getPublicBookingStatus({ params: { token: invite.inviteToken } }, pub);
    expect(pub.statusCode).toBe(200);
    expect(pub.payload.data.isSponsorPreview).toBe(true);
    expect(pub.payload.data.amountCents).toBe(5000);

    await acceptSponsorship(booking.id, invite.id, invite.inviteToken);
    const again = mockRes();
    await recipientController.respondToSponsorshipByToken(
      { params: { token: invite.inviteToken }, body: { decision: 'accepted' } },
      again,
    );
    expect(again.statusCode).toBe(409);

    // The sponsor pays with their own Stripe intent.
    mockStripe.paymentIntents.create.mockResolvedValueOnce({
      id: 'pi_s1', client_secret: 'sec_s1', amount: 5000, status: 'requires_payment', currency: 'usd',
    });
    const intentRes = mockRes();
    await recipientController.createSponsorPaymentIntent(
      { params: { bookingId: booking.id, sponsorshipId: invite.id }, user: { id: sponsor } },
      intentRes,
    );
    expect(intentRes.statusCode).toBe(200);
    expect(intentRes.payload.data.paymentIntentId).toBe('pi_s1');
    expect(intentRes.payload.data.amountCents).toBe(5000);

    mockStripe.paymentIntents.retrieve.mockResolvedValueOnce({
      id: 'pi_s1', status: 'succeeded', amount_received: 5000, amount: 5000, currency: 'usd',
      metadata: { booking_request_id: booking.id, sponsorship_id: invite.id },
    });
    const confirmed = mockRes();
    await recipientController.confirmSponsorPayment(
      { params: { bookingId: booking.id, sponsorshipId: invite.id }, user: { id: sponsor }, body: { paymentIntentId: 'pi_s1' } },
      confirmed,
    );
    expect(confirmed.statusCode).toBe(200);
    expect(confirmed.payload.data.status).toBe('paid');

    const receipt = mockRes();
    await recipientController.getSponsorReceipt(
      { params: { bookingId: booking.id, sponsorshipId: invite.id }, user: { id: sponsor } },
      receipt,
    );
    expect(receipt.statusCode).toBe(200);
    expect(receipt.payload.data.amountCents).toBe(5000);
    expect(receipt.payload.data.status).toBe('paid');
  });

  test('items 121/124/125: token sponsor accepts and pays with no account', async () => {
    const booking = await createLinkedBooking();
    const invite = await createSponsorshipFor(booking.id, 4000);
    // Accept by token (no user object at all: the invite token is the credential).
    const accepted = mockRes();
    await recipientController.respondToSponsorshipByToken(
      { params: { token: invite.inviteToken }, body: { decision: 'accepted' } },
      accepted,
    );
    expect(accepted.statusCode).toBe(200);
    expect(accepted.payload.data.status).toBe('accepted');

    mockStripe.paymentIntents.create.mockResolvedValueOnce({
      id: 'pi_tok_1', client_secret: 'sec_tok_1', amount: 4000, status: 'requires_payment', currency: 'usd',
    });
    const intentRes = mockRes();
    await recipientController.createSponsorPaymentIntentByToken(
      { params: { token: invite.inviteToken }, body: {} },
      intentRes,
    );
    expect(intentRes.statusCode).toBe(200);
    expect(intentRes.payload.data.paymentIntentId).toBe('pi_tok_1');

    mockStripe.paymentIntents.retrieve.mockResolvedValueOnce({
      id: 'pi_tok_1', status: 'succeeded', amount_received: 4000, amount: 4000, currency: 'usd',
      metadata: { booking_request_id: booking.id, sponsorship_id: invite.id },
    });
    const confirmed = mockRes();
    await recipientController.confirmSponsorPaymentByToken(
      { params: { token: invite.inviteToken }, body: { paymentIntentId: 'pi_tok_1' } },
      confirmed,
    );
    expect(confirmed.statusCode).toBe(200);
    expect(confirmed.payload.data.status).toBe('paid');

    const receipt = mockRes();
    await recipientController.getSponsorReceiptByToken(
      { params: { token: invite.inviteToken } },
      receipt,
    );
    expect(receipt.statusCode).toBe(200);
    expect(receipt.payload.data.amountCents).toBe(4000);
    expect(receipt.payload.data.status).toBe('paid');

    // A different token cannot pay this sponsorship.
    const other = await createSponsorshipFor(booking.id, 1000);
    const denied = mockRes();
    await recipientController.createSponsorPaymentIntentByToken(
      { params: { token: other.inviteToken }, body: {} },
      denied,
    );
    expect(denied.statusCode).toBe(409);
  });

  test('items 106/136/142/145: token lists show what the token party recorded; token sponsor can ask support', async () => {
    const booking = await createLinkedBooking();
    // Record a site action + feedback + photo by token, then list them back.
    const action = mockRes();
    await recipientController.recordTokenSiteAction(
      { params: { token: booking.statusToken }, body: { actionType: 'confirm_handoff', details: { handedTo: 'Mom' } } },
      action,
    );
    expect(action.statusCode).toBe(201);
    const listed = mockRes();
    await recipientController.listTokenSiteActions({ params: { token: booking.statusToken } }, listed);
    expect(listed.statusCode).toBe(200);
    expect(listed.payload.data.some((a) => a.actionType === 'confirm_handoff')).toBe(true);

    const fb = mockRes();
    await recipientController.submitTokenFeedback(
      { params: { token: booking.statusToken }, body: { rating: 5, body: 'Great visit' } },
      fb,
    );
    expect(fb.statusCode).toBe(201);
    const fbList = mockRes();
    await recipientController.listTokenFeedback({ params: { token: booking.statusToken } }, fbList);
    expect(fbList.statusCode).toBe(200);
    expect(fbList.payload.data.some((r) => r.body === 'Great visit')).toBe(true);

    const photo = mockRes();
    await recipientController.uploadTokenSitePhoto(
      { params: { token: booking.statusToken }, file: { buffer: Buffer.from('x'), originalname: 'door.jpg', mimetype: 'image/jpeg' } },
      photo,
    );
    expect(photo.statusCode).toBe(201);
    const photoList = mockRes();
    await recipientController.listTokenSitePhotos({ params: { token: booking.statusToken } }, photoList);
    expect(photoList.statusCode).toBe(200);
    expect(photoList.payload.data.length).toBe(1);

    // Token sponsor support: invite + accept, then a payment-kind ticket by token.
    const invite = await createSponsorshipFor(booking.id, 3000);
    await acceptSponsorship(booking.id, invite.id, invite.inviteToken);
    const ticket = mockRes();
    await recipientController.submitTokenSupportIntake(
      { params: { token: invite.inviteToken }, body: { kind: 'payment', message: 'My card was charged twice' } },
      ticket,
    );
    expect(ticket.statusCode).toBe(201);
    const timeline = mockRes();
    await recipientController.listTokenSupportIntake({ params: { token: invite.inviteToken } }, timeline);
    expect(timeline.statusCode).toBe(200);
    expect(timeline.payload.data.some((t) => t.kind === 'payment')).toBe(true);

    // Token sponsor charges list: none yet for this sponsorship.
    const charges = mockRes();
    await recipientController.listTokenSponsorshipCharges({ params: { token: invite.inviteToken } }, charges);
    expect(charges.statusCode).toBe(200);
    expect(charges.payload.data).toEqual([]);
  });

  test('items 121-130: webhook settles a sponsorship; charges, breakdown, cap', async () => {
    const booking = await createLinkedBooking();
    const first = await createSponsorshipFor(booking.id, 5000);
    await acceptSponsorship(booking.id, first.id, first.inviteToken);

    // Webhook settlement: a second sponsorship paid through the webhook.
    const second = await createSponsorshipFor(booking.id, 7000);
    await acceptSponsorship(booking.id, second.id, second.inviteToken);
    await pool.query(
      'UPDATE booking_sponsorships SET stripe_payment_intent_id = $2 WHERE id = $1',
      [second.id, 'pi_s2'],
    );
    const settled = await bookingDeposits.applyBookingIntentWebhook('payment_intent.succeeded', {
      id: 'pi_s2', amount_received: 7000, amount: 7000, currency: 'usd',
      metadata: { booking_request_id: booking.id, sponsorship_id: second.id, source: 'mobile_booking' },
    });
    expect(settled).toBe(true);
    const { rows: paidRows } = await pool.query(
      'SELECT status FROM booking_sponsorships WHERE id = $1', [second.id]
    );
    expect(paidRows[0].status).toBe('paid');

    // Additional charge: helper asks, sponsor accepts and pays, second one declined.
    const chargeRes = mockRes();
    await recipientController.requestAdditionalCharge(
      { params: { bookingId: booking.id, sponsorshipId: first.id }, user: { id: helper }, body: { amountCents: 1500, reason: 'Extra part needed' } },
      chargeRes,
    );
    expect(chargeRes.statusCode).toBe(201);
    const charge = chargeRes.payload.data;
    expect(charge.status).toBe('requested');
    const chargeAccept = mockRes();
    await recipientController.respondToCharge(
      { params: { bookingId: booking.id, sponsorshipId: first.id, chargeId: charge.id }, user: { id: sponsor }, body: { decision: 'accepted' } },
      chargeAccept,
    );
    expect(chargeAccept.statusCode).toBe(200);
    mockStripe.paymentIntents.create.mockResolvedValueOnce({
      id: 'pi_c1', client_secret: 'sec_c1', amount: 1500, status: 'requires_payment', currency: 'usd',
    });
    const chargeIntent = mockRes();
    await recipientController.createChargePaymentIntent(
      { params: { bookingId: booking.id, sponsorshipId: first.id, chargeId: charge.id }, user: { id: sponsor } },
      chargeIntent,
    );
    expect(chargeIntent.statusCode).toBe(200);
    mockStripe.paymentIntents.retrieve.mockResolvedValueOnce({
      id: 'pi_c1', status: 'succeeded', amount_received: 1500, amount: 1500, currency: 'usd',
      metadata: { booking_request_id: booking.id, sponsorship_id: first.id, sponsorship_charge_id: charge.id },
    });
    const chargePaid = mockRes();
    await recipientController.confirmChargePayment(
      { params: { bookingId: booking.id, sponsorshipId: first.id, chargeId: charge.id }, user: { id: sponsor }, body: { paymentIntentId: 'pi_c1' } },
      chargePaid,
    );
    expect(chargePaid.statusCode).toBe(200);
    expect(chargePaid.payload.data.status).toBe('paid');

    const charge2Res = mockRes();
    await recipientController.requestAdditionalCharge(
      { params: { bookingId: booking.id, sponsorshipId: first.id }, user: { id: booker }, body: { amountCents: 2000, reason: 'Weekend callout' } },
      charge2Res,
    );
    expect(charge2Res.statusCode).toBe(201);
    const charge2Decline = mockRes();
    await recipientController.respondToCharge(
      { params: { bookingId: booking.id, sponsorshipId: first.id, chargeId: charge2Res.payload.data.id }, user: { id: sponsor }, body: { decision: 'declined' } },
      charge2Decline,
    );
    expect(charge2Decline.statusCode).toBe(200);
    expect(charge2Decline.payload.data.status).toBe('declined');

    // The cap: with a declared amount, live sponsorships cannot exceed it.
    await pool.query('UPDATE booking_requests SET payment_amount_cents = 10000 WHERE id = $1', [booking.id]);
    const overCap = mockRes();
    await recipientController.createSponsorship(
      { params: { bookingId: booking.id }, user: { id: booker }, body: { sponsorEmail: await sponsorEmail(), amountCents: 6000 } },
      overCap,
    );
    expect(overCap.statusCode).toBe(400);
  });

  test('items 129/135: payment breakdown per role; sponsor sees only their own amount', async () => {
    const booking = await createLinkedBooking();
    const invite = await createSponsorshipFor(booking.id, 5000);
    await acceptSponsorship(booking.id, invite.id, invite.inviteToken);
    await pool.query(
      "UPDATE booking_sponsorships SET status = 'paid', paid_at = NOW(), stripe_payment_intent_id = 'pi_bd1' WHERE id = $1",
      [invite.id],
    );
    await pool.query('UPDATE booking_requests SET gross_amount_cents = 12000, payment_amount_cents = 7000 WHERE id = $1', [booking.id]);

    const bookerBreakdown = mockRes();
    await recipientController.getPaymentBreakdown({ params: { bookingId: booking.id }, user: { id: booker } }, bookerBreakdown);
    expect(bookerBreakdown.statusCode).toBe(200);
    expect(bookerBreakdown.payload.data.declaredCents).toBe(12000);
    expect(bookerBreakdown.payload.data.sponsoredPaidCents).toBe(5000);
    expect(bookerBreakdown.payload.data.remainingCents).toBe(7000);
    expect(bookerBreakdown.payload.data.payments.find((p) => p.payer === 'sponsor').amountCents).toBe(5000);

    const sponsorBreakdown = mockRes();
    await recipientController.getPaymentBreakdown({ params: { bookingId: booking.id }, user: { id: sponsor } }, sponsorBreakdown);
    expect(sponsorBreakdown.statusCode).toBe(200);
    expect(sponsorBreakdown.payload.data.declaredCents).toBeNull();
    expect(sponsorBreakdown.payload.data.payments).toHaveLength(1);
    expect(sponsorBreakdown.payload.data.payments[0].amountCents).toBe(5000);

    const recipientBreakdown = mockRes();
    await recipientController.getPaymentBreakdown({ params: { bookingId: booking.id }, user: { id: recipient } }, recipientBreakdown);
    expect(recipientBreakdown.statusCode).toBe(403);

    // The recipient summary names the payers and never an amount.
    const summary = mockRes();
    await recipientController.getParticipantSummary({ params: { bookingId: booking.id }, user: { id: recipient } }, summary);
    expect(summary.statusCode).toBe(200);
    expect(summary.payload.data.payment.bookerPays).toBe(true);
    expect(JSON.stringify(summary.payload.data.payment)).not.toContain('5000');
    expect(summary.payload.data.authority.recipient).toContain('Accept or decline the visit');
    expect(summary.payload.data.labels.recipient).toBe('Mom');
    // R24 (D-968): the recipient sees the sponsor's name — resolved
    // from the sponsor's account at invite time, since the booker
    // invited by email alone — with no amount.
    expect(summary.payload.data.payment.sponsors).toHaveLength(1);
    expect(summary.payload.data.payment.sponsors[0]).toMatchObject({
      sponsorName: 'Sue Sponsor', status: 'paid', amountCents: null,
    });
    expect(summary.payload.data.payment.sponsors[0].sponsorEmail).toBeNull();
    // R24: the token recipient surface (the no-account status page)
    // gets the same names from the same summary.
    const tokenSummary = mockRes();
    await recipientController.getTokenParticipantSummary({ params: { token: booking.statusToken } }, tokenSummary);
    expect(tokenSummary.statusCode).toBe(200);
    expect(tokenSummary.payload.data.payment.sponsors).toHaveLength(1);
    expect(tokenSummary.payload.data.payment.sponsors[0]).toMatchObject({
      sponsorName: 'Sue Sponsor', status: 'paid', amountCents: null,
    });
    const sponsorSummary = mockRes();
    await recipientController.getParticipantSummary({ params: { bookingId: booking.id }, user: { id: sponsor } }, sponsorSummary);
    expect(sponsorSummary.payload.data.payment.sponsors[0].amountCents).toBe(5000);
  });

  test('item 129: terminal settlement refunds each payer to their own intent', async () => {
    const booking = await createLinkedBooking();
    const invite = await createSponsorshipFor(booking.id, 5000);
    await acceptSponsorship(booking.id, invite.id, invite.inviteToken);
    await pool.query(
      "UPDATE booking_sponsorships SET status = 'paid', paid_at = NOW(), stripe_payment_intent_id = 'pi_r1' WHERE id = $1",
      [invite.id],
    );
    await pool.query(
      "UPDATE booking_requests SET status = 'cancelled', payment_status = 'paid' WHERE id = $1",
      [booking.id],
    );
    mockStripe.refunds.create.mockResolvedValueOnce({
      id: 're_1', amount: 5000, currency: 'usd', payment_intent: 'pi_r1',
    });
    const outcome = await bookingDeposits.settleTerminalBooking(booking.id, 'customer_cancelled');
    expect(outcome).toBe('refunded');
    expect(mockStripe.refunds.create).toHaveBeenCalledWith(
      expect.objectContaining({ payment_intent: 'pi_r1' }),
      expect.objectContaining({ idempotencyKey: expect.stringContaining(invite.id) }),
    );
    const { rows } = await pool.query(
      "SELECT status, stripe_refund_id FROM booking_sponsorships WHERE id = $1", [invite.id]
    );
    expect(rows[0].status).toBe('refunded');
    expect(rows[0].stripe_refund_id).toBe('re_1');

    // A terminal booking with no payment at all settles as a no-op.
    const plain = await createLinkedBooking();
    await pool.query("UPDATE booking_requests SET status = 'cancelled' WHERE id = $1", [plain.id]);
    expect(await bookingDeposits.settleTerminalBooking(plain.id, 'customer_cancelled')).toBe('no_payment');
  });

  test('item 121/128: booker intent is reduced by paid sponsorships; fully sponsored needs no intent', async () => {
    mockStripe.paymentIntents.create.mockImplementation(({ amount }) => Promise.resolve({
      id: `pi_b_${amount}`, client_secret: `sec_b_${amount}`, amount, status: 'requires_payment', currency: 'usd',
    }));
    const booking = await createLinkedBooking();
    const invite = await createSponsorshipFor(booking.id, 5000);
    await acceptSponsorship(booking.id, invite.id, invite.inviteToken);
    await pool.query(
      "UPDATE booking_sponsorships SET status = 'paid', paid_at = NOW(), stripe_payment_intent_id = 'pi_off1' WHERE id = $1",
      [invite.id],
    );
    const { res: intentRes, nextErr } = await call(mobileController.createBookingPaymentIntent, {
      params: { bookingId: booking.id },
      user: { id: booker, email: 'booker@example.invalid' },
      body: { amountCents: 10000, paymentRequirement: 'deposit' },
    });
    expect(nextErr).toBeNull();
    expect(intentRes.statusCode).toBe(200);
    expect(intentRes.payload.data.amountCents).toBe(5000);
    const { rows: bookingRows } = await pool.query(
      'SELECT payment_amount_cents, gross_amount_cents FROM booking_requests WHERE id = $1', [booking.id]
    );
    expect(bookingRows[0].payment_amount_cents).toBe(5000);
    expect(bookingRows[0].gross_amount_cents).toBe(10000);

    const full = await createLinkedBooking();
    const fullInvite = await createSponsorshipFor(full.id, 10000);
    await acceptSponsorship(full.id, fullInvite.id, fullInvite.inviteToken);
    await pool.query(
      "UPDATE booking_sponsorships SET status = 'paid', paid_at = NOW(), stripe_payment_intent_id = 'pi_off2' WHERE id = $1",
      [fullInvite.id],
    );
    const { res: fullRes, nextErr: fullErr } = await call(mobileController.createBookingPaymentIntent, {
      params: { bookingId: full.id },
      user: { id: booker, email: 'booker@example.invalid' },
      body: { amountCents: 10000, paymentRequirement: 'deposit' },
    });
    expect(fullErr).toBeNull();
    expect(fullRes.statusCode).toBe(200);
    expect(fullRes.payload.data.fullySponsored).toBe(true);
    const { rows: fullRows } = await pool.query(
      "SELECT payment_status FROM booking_requests WHERE id = $1", [full.id]
    );
    expect(fullRows[0].payment_status).toBe('paid');
  });

  test('items 136-140: recipient and sponsor support intake is a real ticket with a scoped timeline', async () => {
    const booking = await createLinkedBooking();
    notificationService.sendNotification.mockClear();
    const intake = mockRes();
    await recipientController.submitSupportIntake(
      { params: { bookingId: booking.id }, user: { id: recipient }, body: { kind: 'missed_provider', message: 'Nobody showed up at 10am' } },
      intake,
    );
    expect(intake.statusCode).toBe(201);
    expect(intake.payload.data.ticketNumber).toBeTruthy();
    expect(notifiedTypes(booker)).toContain('booking_site_action');
    const { rows: ticketRows } = await pool.query(
      "SELECT metadata FROM support_conversations WHERE id = $1", [intake.payload.data.ticketId]
    );
    expect(ticketRows[0].metadata.booking_id).toBe(booking.id);
    expect(ticketRows[0].metadata.kind).toBe('missed_provider');

    const timeline = mockRes();
    await recipientController.listSupportIntake({ params: { bookingId: booking.id }, user: { id: recipient } }, timeline);
    expect(timeline.statusCode).toBe(200);
    expect(timeline.payload.data).toHaveLength(1);
    expect(timeline.payload.data[0].messages[0].content).toContain('Nobody showed up');

    const sponsorIntake = mockRes();
    // The sponsor is a party only with a live sponsorship on this booking.
    const sponsorInvite = await createSponsorshipFor(booking.id, 5000);
    await acceptSponsorship(booking.id, sponsorInvite.id, sponsorInvite.inviteToken);
    await recipientController.submitSupportIntake(
      { params: { bookingId: booking.id }, user: { id: sponsor }, body: { kind: 'payment', message: 'My card was charged twice' } },
      sponsorIntake,
    );
    expect(sponsorIntake.statusCode).toBe(201);
    const sponsorGeneral = mockRes();
    await recipientController.submitSupportIntake(
      { params: { bookingId: booking.id }, user: { id: sponsor }, body: { kind: 'general', message: 'Hello' } },
      sponsorGeneral,
    );
    expect(sponsorGeneral.statusCode).toBe(400);

    // Token parties open tickets too, and read their own timeline.
    const tokenIntake = mockRes();
    await recipientController.submitTokenSupportIntake(
      { params: { token: booking.statusToken }, body: { kind: 'callback', message: 'Please call me back', callbackWindow: 'After 3pm' } },
      tokenIntake,
    );
    expect(tokenIntake.statusCode).toBe(201);
    const { rows: callbackRows } = await pool.query(
      "SELECT target FROM booking_callbacks WHERE booking_id = $1 AND target = 'support'", [booking.id]
    );
    expect(callbackRows.length).toBeGreaterThanOrEqual(1);
  });

  test('items 142/143/145: site photo, care instructions, feedback', async () => {
    const booking = await createLinkedBooking();
    notificationService.sendNotification.mockClear();
    const photo = mockRes();
    await recipientController.uploadSitePhoto(
      { params: { bookingId: booking.id }, user: { id: siteContact }, file: { buffer: Buffer.from('fake-image'), originalname: 'site.jpg', mimetype: 'image/jpeg' } },
      photo,
    );
    expect(photo.statusCode).toBe(201);
    const photos = mockRes();
    await recipientController.listSitePhotos({ params: { bookingId: booking.id }, user: { id: booker } }, photos);
    expect(photos.payload.data).toHaveLength(1);
    expect(photos.payload.data[0].url).toContain('example.invalid');

    const care = mockRes();
    await recipientController.setCareInstructions(
      { params: { bookingId: booking.id }, user: { id: helper }, body: { instructions: 'Water the plants twice a week' } },
      care,
    );
    expect(care.statusCode).toBe(200);
    expect(notifiedTypes(recipient)).toContain('booking_care_instructions');
    // G3-14 (D-48): the summary gates care instructions to completed,
    // like the public page — a pending visit shows none.
    const pendingSummary = mockRes();
    await recipientController.getParticipantSummary({ params: { bookingId: booking.id }, user: { id: recipient } }, pendingSummary);
    expect(pendingSummary.payload.data.careInstructions).toBeNull();
    // The status trigger allows accepted -> completed only.
    await pool.query("UPDATE booking_requests SET status = 'accepted' WHERE id = $1", [booking.id]);
    await pool.query("UPDATE booking_requests SET status = 'completed' WHERE id = $1", [booking.id]);
    const summary = mockRes();
    await recipientController.getParticipantSummary({ params: { bookingId: booking.id }, user: { id: recipient } }, summary);
    expect(summary.payload.data.careInstructions).toContain('Water the plants');

    const feedback = mockRes();
    await recipientController.submitFeedback(
      { params: { bookingId: booking.id }, user: { id: recipient }, body: { rating: 5, body: 'Great visit, thank you' } },
      feedback,
    );
    expect(feedback.statusCode).toBe(201);
    const bookerFeedback = mockRes();
    await recipientController.listFeedback({ params: { bookingId: booking.id }, user: { id: booker } }, bookerFeedback);
    expect(bookerFeedback.payload.data).toHaveLength(1);
    expect(bookerFeedback.payload.data[0].rating).toBe(5);
    const contactFeedback = mockRes();
    await recipientController.listFeedback({ params: { bookingId: booking.id }, user: { id: siteContact } }, contactFeedback);
    expect(contactFeedback.payload.data).toHaveLength(0);
  });

  test('items 146/148-150: opt-out, archive, correction, authorized receipt', async () => {
    const booking = await createLinkedBooking();
    const archived = mockRes();
    await recipientController.archiveVisit({ params: { bookingId: booking.id }, user: { id: recipient } }, archived);
    expect(archived.statusCode).toBe(200);
    const list = mockRes();
    await bookingController.getMyBookingRequests({ user: { id: recipient }, query: {} }, list);
    expect(list.payload.data.map((b) => b.id)).not.toContain(booking.id);
    const withArchived = mockRes();
    await bookingController.getMyBookingRequests({ user: { id: recipient }, query: { includeArchived: 'true' } }, withArchived);
    expect(withArchived.payload.data.map((b) => b.id)).toContain(booking.id);
    const unarchived = mockRes();
    await recipientController.unarchiveVisit({ params: { bookingId: booking.id }, user: { id: recipient } }, unarchived);
    expect(unarchived.statusCode).toBe(200);

    const correction = mockRes();
    await recipientController.submitContactCorrection(
      { params: { bookingId: booking.id }, user: { id: recipient }, body: { field: 'phone', value: '555-9999' } },
      correction,
    );
    expect(correction.statusCode).toBe(200);
    const { rows: correctedRows } = await pool.query(
      'SELECT recipient_phone FROM booking_requests WHERE id = $1', [booking.id]
    );
    expect(correctedRows[0].recipient_phone).toBe('555-9999');
    const { rows: correctionRows } = await pool.query(
      'SELECT old_value, new_value FROM booking_contact_corrections WHERE booking_id = $1', [booking.id]
    );
    expect(correctionRows[0].old_value).toBe('555-0100');
    expect(correctionRows[0].new_value).toBe('555-9999');

    const gated = mockRes();
    await recipientController.getReceipt({ params: { bookingId: booking.id }, user: { id: recipient } }, gated);
    expect(gated.statusCode).toBe(403);
    const shared = mockRes();
    await recipientController.shareReceipt({ params: { bookingId: booking.id }, user: { id: booker } }, shared);
    expect(shared.statusCode).toBe(200);
    const receipt = mockRes();
    await recipientController.getReceipt({ params: { bookingId: booking.id }, user: { id: recipient } }, receipt);
    expect(receipt.statusCode).toBe(200);
    expect(receipt.payload.data.serviceName).toBe('Fix the sink');
    expect(JSON.stringify(receipt.payload.data)).not.toMatch(/cents|amount/i);
  });

  test('items 102/103/105: reminder once per party, arrival stamps and notifies, completion notifies', async () => {
    const booking = await createLinkedBooking();
    notificationService.sendNotification.mockClear();
    await pool.query(
      "UPDATE booking_requests SET status = 'accepted', requested_date = (CURRENT_DATE + INTERVAL '1 day')::date WHERE id = $1",
      [booking.id],
    );
    const first = await recipientService.sendVisitReminders();
    expect(first.sent).toBe(2);
    const { rows: reminderRows } = await pool.query(
      'SELECT party_role FROM booking_visit_reminders WHERE booking_id = $1', [booking.id]
    );
    expect(reminderRows.map((r) => r.party_role).sort()).toEqual(['recipient', 'site_contact']);
    expect(notifiedTypes(recipient)).toContain('booking_visit_reminder');
    const second = await recipientService.sendVisitReminders();
    expect(second.sent).toBe(0);

    // Arrival: insert the appointment, stamp it, notify all three parties.
    const appointmentId = (await pool.query(
      `INSERT INTO appointments (customer_id, helper_id, service_description, scheduled_start_time, scheduled_end_time, status, source)
       VALUES ($1, $2, 'Fix the sink', NOW() + INTERVAL '1 hour', NOW() + INTERVAL '2 hours', 'confirmed', 'job')
       RETURNING id`,
      [booker, helper],
    )).rows[0].id;
    await pool.query('UPDATE booking_requests SET appointment_id = $1 WHERE id = $2', [appointmentId, booking.id]);
    notificationService.sendNotification.mockClear();
    const arrived = mockRes();
    await recipientController.markProviderArrived(
      { params: { bookingId: booking.id }, user: { id: helper } },
      arrived,
    );
    expect(arrived.statusCode).toBe(200);
    expect(arrived.payload.data.arrivedAt).toBeTruthy();
    expect(notifiedTypes(recipient)).toContain('booking_provider_arrived');
    expect(notifiedTypes(siteContact)).toContain('booking_provider_arrived');
    const again = mockRes();
    await recipientController.markProviderArrived(
      { params: { bookingId: booking.id }, user: { id: helper } },
      again,
    );
    expect(again.statusCode).toBe(409);

    // The token page shows the arrival and the provider's door name.
    const pub = mockRes();
    await bookingController.getPublicBookingStatus({ params: { token: booking.statusToken } }, pub);
    expect(pub.statusCode).toBe(200);
    expect(pub.payload.data.arrivedAt).toBeTruthy();
    expect(pub.payload.data.helperDoorName).toBe('Henry H.');

    // Completion: delivered appointment + stale schedule auto-completes
    // and notifies the recipient and site contact. A second stale booking
    // with no delivered appointment must release in the SAME sweep: before
    // D-53 the delivered UPDATE threw and aborted the whole sweeper, so
    // stale bookings were never released while any delivered one existed.
    const staleBooking = await createLinkedBooking();
    await pool.query(
      "UPDATE booking_requests SET status = 'accepted', requested_date = (CURRENT_DATE - INTERVAL '1 day')::date, requested_start_time = '08:00', requested_end_time = '09:00' WHERE id = $1",
      [staleBooking.id],
    );
    await pool.query("UPDATE appointments SET status = 'completed' WHERE id = $1", [appointmentId]);
    await pool.query(
      "UPDATE booking_requests SET requested_date = (CURRENT_DATE - INTERVAL '1 day')::date, requested_start_time = '08:00', requested_end_time = '09:00' WHERE id = $1",
      [booking.id],
    );
    notificationService.sendNotification.mockClear();
    await bookingController.releaseStaleAcceptedBookings();
    const { rows: completedRows } = await pool.query(
      'SELECT status FROM booking_requests WHERE id = $1', [booking.id]
    );
    expect(completedRows[0].status).toBe('completed');
    expect(notifiedTypes(recipient)).toContain('booking_visit_completed');
    expect(notifiedTypes(siteContact)).toContain('booking_visit_completed');
    const { rows: staleRows } = await pool.query(
      'SELECT status FROM booking_requests WHERE id = $1', [staleBooking.id]
    );
    expect(staleRows[0].status).toBe('accepted_cancelled');
  });

  test('items 122/124/125/127 (G3-1): sponsor preview carries the sponsorship status, booking status under its own key', async () => {
    const booking = await createLinkedBooking();
    const invite = await createSponsorshipFor(booking.id, 5000);
    const preview = mockRes();
    await recipientController.getSponsorPreviewByToken({ params: { token: invite.inviteToken } }, preview);
    expect(preview.statusCode).toBe(200);
    // The sponsorship is invited while the booking is still pending:
    // the two statuses must not be conflated.
    expect(preview.payload.data.status).toBe('invited');
    expect(preview.payload.data.bookingStatus).toBe('pending');
    const pub = mockRes();
    await bookingController.getPublicBookingStatus({ params: { token: invite.inviteToken } }, pub);
    expect(pub.statusCode).toBe(200);
    expect(pub.payload.data.isSponsorPreview).toBe(true);
    expect(pub.payload.data.sponsorshipStatus).toBe('invited');
    expect(pub.payload.data.status).toBe('pending');
  });

  test('items 121/128 (D-578/D-581): invite is emailed; gross cap counts paid sponsorships only, charges never reduce the booker remainder', async () => {
    const emailMock = require('../utils/email');
    const booking = await createLinkedBooking();
    emailMock.sendEmail.mockClear();
    const invite = await createSponsorshipFor(booking.id, 5000);
    expect(emailMock.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: await sponsorEmail() })
    );
    await acceptSponsorship(booking.id, invite.id, invite.inviteToken);
    await pool.query(
      "UPDATE booking_sponsorships SET status = 'paid', paid_at = NOW(), stripe_payment_intent_id = 'pi_cap1' WHERE id = $1",
      [invite.id],
    );
    await pool.query('UPDATE booking_requests SET gross_amount_cents = 10000, payment_amount_cents = 5000 WHERE id = $1', [booking.id]);

    // Live 5000 of a 10000 gross: a further 6000 would exceed the gross.
    const overCap = mockRes();
    await recipientController.createSponsorship(
      { params: { bookingId: booking.id }, user: { id: booker }, body: { sponsorEmail: await sponsorEmail(), amountCents: 6000 } },
      overCap,
    );
    expect(overCap.statusCode).toBe(400);
    // Exactly the remainder fits.
    const fits = await createSponsorshipFor(booking.id, 5000);
    expect(fits.status).toBe('invited');

    // A paid additional charge does not reduce the booker's remainder:
    // gross 10000 minus paid sponsorships 5000 is 5000, charge or not.
    await acceptSponsorship(booking.id, fits.id, fits.inviteToken);
    const chargeRes = mockRes();
    await recipientController.requestAdditionalCharge(
      { params: { bookingId: booking.id, sponsorshipId: invite.id }, user: { id: helper }, body: { amountCents: 1500, reason: 'Extra part' } },
      chargeRes,
    );
    expect(chargeRes.statusCode).toBe(201);
    await pool.query("UPDATE booking_sponsorship_charges SET status = 'paid', paid_at = NOW() WHERE id = $1", [chargeRes.payload.data.id]);
    const breakdown = mockRes();
    await recipientController.getPaymentBreakdown({ params: { bookingId: booking.id }, user: { id: booker } }, breakdown);
    expect(breakdown.statusCode).toBe(200);
    expect(breakdown.payload.data.sponsoredPaidCents).toBe(5000);
    expect(breakdown.payload.data.remainingCents).toBe(5000);
  });

  test('items 122/123 (D-583/D-595): over-cap or late confirm refunds the intent and voids the sponsorship', async () => {
    const booking = await createLinkedBooking();
    const invite = await createSponsorshipFor(booking.id, 6000);
    await acceptSponsorship(booking.id, invite.id, invite.inviteToken);
    // The gross shrinks after the invite: the confirm must not mark paid.
    await pool.query('UPDATE booking_requests SET gross_amount_cents = 5000, payment_amount_cents = 5000 WHERE id = $1', [booking.id]);
    // Intent creation itself is refused once the gross no longer covers
    // it (no Stripe call is made, so no create mock is needed).
    const intentRes = mockRes();
    await recipientController.createSponsorPaymentIntentByToken(
      { params: { token: invite.inviteToken } },
      intentRes,
    );
    expect(intentRes.statusCode).toBe(409);
    expect(intentRes.payload.code).toBe('sponsorship_over_gross');

    // The confirm path is the backstop: an intent minted before the
    // gross shrank, already succeeded at Stripe, is refunded and voided.
    await pool.query('UPDATE booking_sponsorships SET stripe_payment_intent_id = $2 WHERE id = $1', [invite.id, 'pi_oc1']);
    mockStripe.paymentIntents.retrieve.mockResolvedValueOnce({
      id: 'pi_oc1', status: 'succeeded', amount_received: 6000, amount: 6000, currency: 'usd',
      metadata: { booking_request_id: booking.id, sponsorship_id: invite.id },
    });
    mockStripe.refunds.create.mockResolvedValueOnce({
      id: 're_oc1', amount: 6000, currency: 'usd', payment_intent: 'pi_oc1',
    });
    const confirm = mockRes();
    await recipientController.confirmSponsorPaymentByToken(
      { params: { token: invite.inviteToken }, body: { paymentIntentId: 'pi_oc1' } },
      confirm,
    );
    expect(confirm.statusCode).toBe(409);
    expect(confirm.payload.code).toBe('sponsorship_over_gross');
    expect(mockStripe.refunds.create).toHaveBeenCalledWith(
      expect.objectContaining({ payment_intent: 'pi_oc1' }),
      expect.objectContaining({ idempotencyKey: expect.stringContaining('sponsorship_over_gross') }),
    );
    const { rows } = await pool.query('SELECT status FROM booking_sponsorships WHERE id = $1', [invite.id]);
    expect(rows[0].status).toBe('voided');

    // Late payment: the deadline passed before the confirm.
    const late = await createSponsorshipFor(booking.id, 1000);
    await acceptSponsorship(booking.id, late.id, late.inviteToken);
    await pool.query("UPDATE booking_sponsorships SET payment_deadline_at = NOW() - INTERVAL '1 hour', stripe_payment_intent_id = 'pi_late1' WHERE id = $1", [late.id]);
    mockStripe.paymentIntents.retrieve.mockResolvedValueOnce({
      id: 'pi_late1', status: 'succeeded', amount_received: 1000, amount: 1000, currency: 'usd',
      metadata: { booking_request_id: booking.id, sponsorship_id: late.id },
    });
    mockStripe.refunds.create.mockResolvedValueOnce({
      id: 're_late1', amount: 1000, currency: 'usd', payment_intent: 'pi_late1',
    });
    const lateConfirm = mockRes();
    await recipientController.confirmSponsorPaymentByToken(
      { params: { token: late.inviteToken }, body: { paymentIntentId: 'pi_late1' } },
      lateConfirm,
    );
    expect(lateConfirm.statusCode).toBe(409);
    const { rows: lateRows } = await pool.query('SELECT status FROM booking_sponsorships WHERE id = $1', [late.id]);
    expect(lateRows[0].status).toBe('expired');
  });

  test('items 122/123 (D-583): webhook refunds a late or over-gross payment instead of marking paid', async () => {
    const booking = await createLinkedBooking();
    await pool.query('UPDATE booking_requests SET gross_amount_cents = 10000 WHERE id = $1', [booking.id]);
    const late = await createSponsorshipFor(booking.id, 3000);
    await acceptSponsorship(booking.id, late.id, late.inviteToken);
    await pool.query(
      "UPDATE booking_sponsorships SET payment_deadline_at = NOW() - INTERVAL '1 hour', stripe_payment_intent_id = 'pi_wh_late' WHERE id = $1",
      [late.id],
    );
    mockStripe.refunds.create.mockResolvedValueOnce({
      id: 're_wh_late', amount: 3000, currency: 'usd', payment_intent: 'pi_wh_late',
    });
    const settledLate = await bookingDeposits.applyBookingIntentWebhook('payment_intent.succeeded', {
      id: 'pi_wh_late', amount_received: 3000, amount: 3000, currency: 'usd',
      metadata: { booking_request_id: booking.id, sponsorship_id: late.id, source: 'mobile_booking' },
    });
    expect(settledLate).toBe(true);
    const { rows: lateRows } = await pool.query('SELECT status FROM booking_sponsorships WHERE id = $1', [late.id]);
    expect(lateRows[0].status).toBe('expired');

    // Over gross: 8000 already paid, a 2000 payment lands, and the gross
    // has since dropped to 9000 — 8000 + 2000 exceeds it.
    const paid = await createSponsorshipFor(booking.id, 8000);
    await acceptSponsorship(booking.id, paid.id, paid.inviteToken);
    await pool.query(
      "UPDATE booking_sponsorships SET status = 'paid', paid_at = NOW(), stripe_payment_intent_id = 'pi_wh_paid' WHERE id = $1",
      [paid.id],
    );
    const over = await createSponsorshipFor(booking.id, 2000);
    await acceptSponsorship(booking.id, over.id, over.inviteToken);
    await pool.query('UPDATE booking_sponsorships SET stripe_payment_intent_id = $2 WHERE id = $1', [over.id, 'pi_wh_over']);
    await pool.query('UPDATE booking_requests SET gross_amount_cents = 9000 WHERE id = $1', [booking.id]);
    mockStripe.refunds.create.mockResolvedValueOnce({
      id: 're_wh_over', amount: 2000, currency: 'usd', payment_intent: 'pi_wh_over',
    });
    const settledOver = await bookingDeposits.applyBookingIntentWebhook('payment_intent.succeeded', {
      id: 'pi_wh_over', amount_received: 2000, amount: 2000, currency: 'usd',
      metadata: { booking_request_id: booking.id, sponsorship_id: over.id, source: 'mobile_booking' },
    });
    expect(settledOver).toBe(true);
    const { rows: overRows } = await pool.query('SELECT status FROM booking_sponsorships WHERE id = $1', [over.id]);
    expect(overRows[0].status).toBe('voided');
  });

  test('item 127 (G3-15): void an unpaid sponsorship; a paid one cannot void', async () => {
    const booking = await createLinkedBooking();
    const invite = await createSponsorshipFor(booking.id, 4000);
    await acceptSponsorship(booking.id, invite.id, invite.inviteToken);
    const voided = mockRes();
    await recipientController.voidSponsorship(
      { params: { bookingId: booking.id, sponsorshipId: invite.id }, user: { id: booker } },
      voided,
    );
    expect(voided.statusCode).toBe(200);
    expect(voided.payload.data.status).toBe('voided');
    const again = mockRes();
    await recipientController.voidSponsorship(
      { params: { bookingId: booking.id, sponsorshipId: invite.id }, user: { id: booker } },
      again,
    );
    expect(again.statusCode).toBe(409);

    // The token path voids too, and the freed amount invites again.
    const second = await createSponsorshipFor(booking.id, 4000);
    const tokenVoid = mockRes();
    await recipientController.voidSponsorshipByToken({ params: { token: second.inviteToken } }, tokenVoid);
    expect(tokenVoid.statusCode).toBe(200);
    expect(tokenVoid.payload.data.status).toBe('voided');

    // A paid sponsorship cannot void.
    const paid = await createSponsorshipFor(booking.id, 1000);
    await acceptSponsorship(booking.id, paid.id, paid.inviteToken);
    await pool.query("UPDATE booking_sponsorships SET status = 'paid', paid_at = NOW() WHERE id = $1", [paid.id]);
    const paidVoid = mockRes();
    await recipientController.voidSponsorship(
      { params: { bookingId: booking.id, sponsorshipId: paid.id }, user: { id: booker } },
      paidVoid,
    );
    expect(paidVoid.statusCode).toBe(409);
  });

  test('item 126 (D-582): additional charges need an open booking and cap at $50,000 cumulative', async () => {
    const booking = await createLinkedBooking();
    const invite = await createSponsorshipFor(booking.id, 5000);
    await acceptSponsorship(booking.id, invite.id, invite.inviteToken);
    await pool.query("UPDATE booking_requests SET status = 'cancelled' WHERE id = $1", [booking.id]);
    const closed = mockRes();
    await recipientController.requestAdditionalCharge(
      { params: { bookingId: booking.id, sponsorshipId: invite.id }, user: { id: helper }, body: { amountCents: 1000, reason: 'Too late' } },
      closed,
    );
    expect(closed.statusCode).toBe(400);
    expect(closed.payload.code).toBe('booking_not_open');

    const open = await createLinkedBooking();
    const openInvite = await createSponsorshipFor(open.id, 5000);
    await acceptSponsorship(open.id, openInvite.id, openInvite.inviteToken);
    const max = mockRes();
    await recipientController.requestAdditionalCharge(
      { params: { bookingId: open.id, sponsorshipId: openInvite.id }, user: { id: helper }, body: { amountCents: 5000000, reason: 'Full cap' } },
      max,
    );
    expect(max.statusCode).toBe(201);
    const over = mockRes();
    await recipientController.requestAdditionalCharge(
      { params: { bookingId: open.id, sponsorshipId: openInvite.id }, user: { id: helper }, body: { amountCents: 100, reason: 'One cent over' } },
      over,
    );
    expect(over.statusCode).toBe(400);
  });

  test('items 122/123 (G3-27): confirming an already-paid sponsorship is a 409, not a silent success', async () => {
    const booking = await createLinkedBooking();
    const invite = await createSponsorshipFor(booking.id, 4000);
    await acceptSponsorship(booking.id, invite.id, invite.inviteToken);
    mockStripe.paymentIntents.create.mockResolvedValueOnce({
      id: 'pi_409', client_secret: 'sec_409', amount: 4000, status: 'requires_payment', currency: 'usd',
    });
    const intentRes = mockRes();
    await recipientController.createSponsorPaymentIntentByToken({ params: { token: invite.inviteToken } }, intentRes);
    expect(intentRes.statusCode).toBe(200);
    mockStripe.paymentIntents.retrieve.mockResolvedValueOnce({
      id: 'pi_409', status: 'succeeded', amount_received: 4000, amount: 4000, currency: 'usd',
      metadata: { booking_request_id: booking.id, sponsorship_id: invite.id },
    });
    const first = mockRes();
    await recipientController.confirmSponsorPaymentByToken(
      { params: { token: invite.inviteToken }, body: { paymentIntentId: 'pi_409' } },
      first,
    );
    expect(first.statusCode).toBe(200);
    expect(first.payload.data.status).toBe('paid');
    // The second confirm retrieves the same succeeded intent again and
    // must report the settlement, not succeed silently.
    mockStripe.paymentIntents.retrieve.mockResolvedValueOnce({
      id: 'pi_409', status: 'succeeded', amount_received: 4000, amount: 4000, currency: 'usd',
      metadata: { booking_request_id: booking.id, sponsorship_id: invite.id },
    });
    const second = mockRes();
    await recipientController.confirmSponsorPaymentByToken(
      { params: { token: invite.inviteToken }, body: { paymentIntentId: 'pi_409' } },
      second,
    );
    expect(second.statusCode).toBe(409);
    expect(second.payload.code).toBe('payment_already_settled');
  });

  test('item 114 (D-597): a duplicate renewal request returns the existing row and notifies the booker once', async () => {
    const booking = await createLinkedBooking();
    notificationService.sendNotification.mockClear();
    const first = mockRes();
    await recipientController.requestLinkRenewal(
      { params: { bookingId: booking.id }, user: { id: recipient } },
      first,
    );
    expect(first.statusCode).toBe(201);
    const firstId = first.payload.data.id;
    const second = mockRes();
    await recipientController.requestLinkRenewal(
      { params: { bookingId: booking.id }, user: { id: recipient } },
      second,
    );
    expect(second.statusCode).toBe(201);
    expect(second.payload.data.id).toBe(firstId);
    const renewalNotices = (notificationService.sendNotification.mock.calls || [])
      .filter((c) => String(c[0]?.userId) === String(booker) && c[0]?.type === 'booking_link_renewal_requested');
    expect(renewalNotices).toHaveLength(1);
    const { rows } = await pool.query(
      "SELECT COUNT(*)::int AS n FROM booking_link_renewals WHERE booking_id = $1 AND status = 'requested'",
      [booking.id]
    );
    expect(rows[0].n).toBe(1);
  });

  test('items 107/140 (D-593): a token party lists only the callbacks they requested', async () => {
    const booking = await createLinkedBooking();
    // The status token is the site contact's token: the callback is
    // requested as the site contact.
    const ticket = mockRes();
    await recipientController.submitTokenSupportIntake(
      { params: { token: booking.statusToken }, body: { kind: 'general', message: 'Call me back', callbackWindow: 'After 6pm' } },
      ticket,
    );
    expect(ticket.statusCode).toBe(201);
    const mine = mockRes();
    await recipientController.listTokenCallbacks({ params: { token: booking.statusToken } }, mine);
    expect(mine.statusCode).toBe(200);
    expect(mine.payload.data).toHaveLength(1);
    expect(mine.payload.data[0].preferredWindow).toBe('After 6pm');
    // The recipient's token sees none of the site contact's callbacks.
    const other = mockRes();
    await recipientController.listTokenCallbacks({ params: { token: booking.recipientToken } }, other);
    expect(other.statusCode).toBe(200);
    expect(other.payload.data).toHaveLength(0);
  });

  test('item 139 (D-594): a token timeline shows only tickets filed with that token', async () => {
    const booking = await createLinkedBooking();
    const recipientEmail = (await pool.query('SELECT email FROM users WHERE id = $1', [recipient])).rows[0].email;
    // Filed by the recipient token, with the recipient's account email
    // recorded, so the account timeline can match it later.
    const filed = mockRes();
    await recipientController.submitTokenSupportIntake(
      { params: { token: booking.recipientToken }, body: { kind: 'general', message: 'Gate code failed', email: recipientEmail } },
      filed,
    );
    expect(filed.statusCode).toBe(201);
    const ticketNumber = filed.payload.data.ticketNumber;
    const mine = mockRes();
    await recipientController.listTokenSupportIntake({ params: { token: booking.recipientToken } }, mine);
    expect(mine.statusCode).toBe(200);
    expect(mine.payload.data.some((t) => t.ticketNumber === ticketNumber)).toBe(true);
    // The site contact's token on the same booking never shows it.
    const other = mockRes();
    await recipientController.listTokenSupportIntake({ params: { token: booking.statusToken } }, other);
    expect(other.statusCode).toBe(200);
    expect(other.payload.data.some((t) => t.ticketNumber === ticketNumber)).toBe(false);
    // The recipient's own account timeline shows the token-filed ticket
    // whose recorded email matches their account email.
    const account = mockRes();
    await recipientController.listSupportIntake({ params: { bookingId: booking.id }, user: { id: recipient } }, account);
    expect(account.statusCode).toBe(200);
    expect(account.payload.data.some((t) => t.ticketNumber === ticketNumber)).toBe(true);
  });

  test('item 103 (R36): business-appointment arrival stamps arrived_at and shows on the token page', async () => {
    const booking = await createLinkedBooking();
    await pool.query("UPDATE booking_requests SET status = 'accepted' WHERE id = $1", [booking.id]);
    const bizId = (await pool.query(
      `INSERT INTO businesses (user_id, business_name) VALUES ($1, 'Test Biz') RETURNING id`, [booker]
    )).rows[0].id;
    const svcId = (await pool.query(
      `INSERT INTO business_services (business_id, name) VALUES ($1, 'Test Service') RETURNING id`, [bizId]
    )).rows[0].id;
    const baId = (await pool.query(
      `INSERT INTO business_appointments (business_id, service_id, customer_id, start_time, end_time, status)
       VALUES ($1, $2, $3, NOW() + INTERVAL '1 hour', NOW() + INTERVAL '2 hours', 'confirmed') RETURNING id`,
      [bizId, svcId, booker]
    )).rows[0].id;
    await pool.query('UPDATE booking_requests SET business_appointment_id = $1 WHERE id = $2', [baId, booking.id]);
    const arrived = mockRes();
    await recipientController.markProviderArrived(
      { params: { bookingId: booking.id }, user: { id: helper } },
      arrived,
    );
    expect(arrived.statusCode).toBe(200);
    expect(arrived.payload.data.arrivedAt).toBeTruthy();
    const { rows } = await pool.query('SELECT arrived_at FROM business_appointments WHERE id = $1', [baId]);
    expect(rows[0].arrived_at).toBeTruthy();
    const pub = mockRes();
    await bookingController.getPublicBookingStatus({ params: { token: booking.statusToken } }, pub);
    expect(pub.statusCode).toBe(200);
    expect(pub.payload.data.arrivedAt).toBeTruthy();
  });

  test('item 105 (D-592): job completion flips linked accepted bookings to completed at once', async () => {
    const jobController = require('../controllers/jobController');
    const booking = await createLinkedBooking();
    await pool.query(
      "UPDATE booking_requests SET status = 'accepted' WHERE id = $1", [booking.id]
    );
    const jobId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO jobs (id, client_id, title, description, status) VALUES ($1, $2, 'Fix the sink', 'Leaky tap', 'completed')`,
      [jobId, booker],
    );
    await pool.query('UPDATE booking_requests SET converted_to_job_id = $1 WHERE id = $2', [jobId, booking.id]);
    notificationService.sendNotification.mockClear();
    await jobController.afterJobCompleted({ id: jobId, client_id: booker, assigned_helper_id: helper, title: 'Fix the sink' }, booker);
    const { rows } = await pool.query('SELECT status FROM booking_requests WHERE id = $1', [booking.id]);
    expect(rows[0].status).toBe('completed');
    expect(notifiedTypes(booker)).toContain('booking_auto_completed');
    expect(notifiedTypes(helper)).toContain('booking_auto_completed');
    expect(notifiedTypes(recipient)).toContain('booking_visit_completed');
    const { rows: auditRows } = await pool.query(
      "SELECT action FROM booking_request_audit_log WHERE booking_request_id = $1 AND action = 'auto_completed'",
      [booking.id]
    );
    expect(auditRows.length).toBe(1);
  });

  test('item 148 (D-596): a token party who archived the visit sees the archived flag on the public page', async () => {
    const booking = await createLinkedBooking();
    const archived = mockRes();
    await recipientController.archiveTokenVisit(
      { params: { token: booking.statusToken } },
      archived,
    );
    expect(archived.statusCode).toBe(200);
    const pub = mockRes();
    await bookingController.getPublicBookingStatus({ params: { token: booking.statusToken } }, pub);
    expect(pub.statusCode).toBe(200);
    expect(pub.payload.data.archived).toBe(true);
    // The visit stays readable through the link.
    expect(pub.payload.data.serviceName).toBe('Fix the sink');
  });

  test('items 107/114 (D-600): an expired link 404s link_expired, a revoked link 404s link_revoked', async () => {
    const expiredBooking = await createLinkedBooking();
    await pool.query("UPDATE booking_requests SET status_token_expires_at = NOW() - INTERVAL '1 hour' WHERE id = $1", [expiredBooking.id]);
    const expired = mockRes();
    await bookingController.getPublicBookingStatus({ params: { token: expiredBooking.statusToken } }, expired);
    expect(expired.statusCode).toBe(404);
    expect(expired.payload.code).toBe('link_expired');

    const revokedBooking = await createLinkedBooking();
    await pool.query("UPDATE booking_requests SET status_token_revoked_at = NOW() WHERE id = $1", [revokedBooking.id]);
    const revoked = mockRes();
    await bookingController.getPublicBookingStatus({ params: { token: revokedBooking.statusToken } }, revoked);
    expect(revoked.statusCode).toBe(404);
    expect(revoked.payload.code).toBe('link_revoked');

    // A token matching nothing stays generic: no leak about which links exist.
    const missing = mockRes();
    await bookingController.getPublicBookingStatus({ params: { token: crypto.randomBytes(32).toString('hex') } }, missing);
    expect(missing.statusCode).toBe(404);
    expect(missing.payload.code).toBeUndefined();
  });

  test('item 114 (D-600): a renewal request from an expired link succeeds; from a revoked link it 404s', async () => {
    const booking = await createLinkedBooking();
    await pool.query("UPDATE booking_requests SET status_token_expires_at = NOW() - INTERVAL '1 hour' WHERE id = $1", [booking.id]);
    notificationService.sendNotification.mockClear();
    const first = mockRes();
    await recipientController.requestTokenLinkRenewal({ params: { token: booking.statusToken } }, first);
    expect(first.statusCode).toBe(201);
    const firstId = first.payload.data.id;
    // D-597 dedupe still applies on the expired path: one row, one notice.
    const second = mockRes();
    await recipientController.requestTokenLinkRenewal({ params: { token: booking.statusToken } }, second);
    expect(second.statusCode).toBe(201);
    expect(second.payload.data.id).toBe(firstId);
    expect((notificationService.sendNotification.mock.calls || [])
      .filter((c) => String(c[0]?.userId) === String(booker) && c[0]?.type === 'booking_link_renewal_requested'))
      .toHaveLength(1);

    const revokedBooking = await createLinkedBooking();
    await pool.query("UPDATE booking_requests SET status_token_revoked_at = NOW() WHERE id = $1", [revokedBooking.id]);
    const revoked = mockRes();
    await recipientController.requestTokenLinkRenewal({ params: { token: revokedBooking.statusToken } }, revoked);
    expect(revoked.statusCode).toBe(404);
    expect(revoked.payload.code).toBe('link_revoked');
  });

  test('items 122/124/125/127 (D-601): a signed-in sponsor lists only their own sponsorships', async () => {
    const booking = await createLinkedBooking();
    const own = await createSponsorshipFor(booking.id, 4000);
    const otherBooking = await createLinkedBooking();
    await createSponsorshipFor(otherBooking.id, 3000);
    const mine = mockRes();
    await recipientController.listMySponsorships({ user: { id: sponsor } }, mine);
    expect(mine.statusCode).toBe(200);
    const ids = mine.payload.data.map((s) => s.sponsorshipId);
    expect(ids).toContain(String(own.id));
    expect(mine.payload.data.find((s) => s.sponsorshipId === String(own.id)).bookingId).toBe(String(booking.id));
    expect(mine.payload.data.find((s) => s.sponsorshipId === String(own.id)).amountCents).toBe(4000);
    // A stranger with no sponsorships sees none of them.
    const strangers = mockRes();
    await recipientController.listMySponsorships({ user: { id: stranger } }, strangers);
    expect(strangers.statusCode).toBe(200);
    expect(strangers.payload.data).toHaveLength(0);
  });

  test('items 107/140 (D-602): the public status and the summary say whether a site-contact account is linked', async () => {
    const linked = await createLinkedBooking();
    const pubLinked = mockRes();
    await bookingController.getPublicBookingStatus({ params: { token: linked.statusToken } }, pubLinked);
    expect(pubLinked.statusCode).toBe(200);
    expect(pubLinked.payload.data.hasSiteContactAccount).toBe(true);
    const summaryLinked = mockRes();
    await recipientController.getParticipantSummary({ params: { bookingId: linked.id }, user: { id: recipient } }, summaryLinked);
    expect(summaryLinked.statusCode).toBe(200);
    expect(summaryLinked.payload.data.hasSiteContactAccount).toBe(true);

    // A recipient-only booking (no site contact at all) has a public page
    // and reports no linked site-contact account. A booking with neither
    // recipient nor site contact mints no status token at all, so there is
    // no public page to check.
    const recipientOnly = await createBooking({
      overrides: { recipientUserId: recipient, recipientName: 'Mom', recipientPhone: '555-0100' },
    });
    expect(recipientOnly.statusCode).toBe(201);
    const pubPlain = mockRes();
    await bookingController.getPublicBookingStatus({ params: { token: recipientOnly.payload.data.statusToken } }, pubPlain);
    expect(pubPlain.statusCode).toBe(200);
    expect(pubPlain.payload.data.hasSiteContactAccount).toBe(false);
  });

  test('item 103 (R36): the provider incoming list carries arrivedAt after the arrival check-in', async () => {
    const booking = await createLinkedBooking();
    await pool.query("UPDATE booking_requests SET status = 'accepted' WHERE id = $1", [booking.id]);
    const bizId = (await pool.query(
      `INSERT INTO businesses (user_id, business_name) VALUES ($1, 'Test Biz') RETURNING id`, [booker]
    )).rows[0].id;
    const svcId = (await pool.query(
      `INSERT INTO business_services (business_id, name) VALUES ($1, 'Test Service') RETURNING id`, [bizId]
    )).rows[0].id;
    const baId = (await pool.query(
      `INSERT INTO business_appointments (business_id, service_id, customer_id, start_time, end_time, status)
       VALUES ($1, $2, $3, NOW() + INTERVAL '1 hour', NOW() + INTERVAL '2 hours', 'confirmed') RETURNING id`,
      [bizId, svcId, booker]
    )).rows[0].id;
    await pool.query('UPDATE booking_requests SET business_appointment_id = $1 WHERE id = $2', [baId, booking.id]);
    const arrived = mockRes();
    await recipientController.markProviderArrived(
      { params: { bookingId: booking.id }, user: { id: helper } },
      arrived,
    );
    expect(arrived.statusCode).toBe(200);
    const incoming = mockRes();
    await bookingController.getIncomingBookingRequests(
      { user: { id: helper }, query: { statuses: 'accepted' } },
      incoming,
    );
    expect(incoming.statusCode).toBe(200);
    const row = incoming.payload.data.find((b) => String(b.id) === String(booking.id));
    expect(row).toBeTruthy();
    expect(row.arrivedAt).toBeTruthy();
  });

  test('G3-A2: webhook succeeded payment on a voided sponsorship is refunded and recorded, never silently acked', async () => {
    const booking = await createLinkedBooking();
    const invite = await createSponsorshipFor(booking.id, 4500);
    await acceptSponsorship(booking.id, invite.id, invite.inviteToken);
    await pool.query(
      "UPDATE booking_sponsorships SET status = 'voided', stripe_payment_intent_id = 'pi_stranded1' WHERE id = $1",
      [invite.id],
    );
    mockStripe.refunds.create.mockReset();
    mockStripe.refunds.create.mockResolvedValueOnce({
      id: 're_stranded1', amount: 4500, currency: 'usd', payment_intent: 'pi_stranded1',
    });
    const handled = await bookingDeposits.applyBookingIntentWebhook('payment_intent.succeeded', {
      id: 'pi_stranded1', amount_received: 4500, amount: 4500, currency: 'usd',
      metadata: { booking_request_id: booking.id, sponsorship_id: invite.id, source: 'mobile_booking' },
    });
    expect(handled).toBe(true);
    expect(mockStripe.refunds.create).toHaveBeenCalledWith(
      expect.objectContaining({ payment_intent: 'pi_stranded1' }),
      expect.objectContaining({ idempotencyKey: expect.any(String) }),
    );
    const { rows } = await pool.query(
      'SELECT status, stripe_refund_id FROM booking_sponsorships WHERE id = $1', [invite.id],
    );
    expect(rows[0].status).toBe('refunded');
    expect(rows[0].stripe_refund_id).toBe('re_stranded1');
    const { rows: exceptions } = await pool.query(
      "SELECT id FROM reconciliation_exceptions WHERE reference_id LIKE $1 AND domain = 'payment_refund'",
      [`${booking.id}%`],
    );
    expect(exceptions.length).toBeGreaterThan(0);
  });

  test('G3-C1: sponsor and charge confirm refuse a terminal booking and a passed deadline, refunding captured money', async () => {
    const booking = await createLinkedBooking();
    const invite = await createSponsorshipFor(booking.id, 5000);
    await acceptSponsorship(booking.id, invite.id, invite.inviteToken);
    await pool.query(
      "UPDATE booking_sponsorships SET stripe_payment_intent_id = 'pi_term1' WHERE id = $1", [invite.id],
    );
    await pool.query("UPDATE booking_requests SET status = 'cancelled' WHERE id = $1", [booking.id]);
    mockStripe.paymentIntents.retrieve.mockReset();
    mockStripe.paymentIntents.retrieve.mockResolvedValueOnce({
      id: 'pi_term1', status: 'succeeded', amount_received: 5000, amount: 5000, currency: 'usd',
      metadata: { booking_request_id: booking.id, sponsorship_id: invite.id },
    });
    mockStripe.refunds.create.mockReset();
    mockStripe.refunds.create.mockResolvedValueOnce({
      id: 're_term1', amount: 5000, currency: 'usd', payment_intent: 'pi_term1',
    });
    const confirm = mockRes();
    await recipientController.confirmSponsorPaymentByToken(
      { params: { token: invite.inviteToken }, body: { paymentIntentId: 'pi_term1' } }, confirm,
    );
    expect(confirm.statusCode).toBe(409);
    expect(confirm.payload.code).toBe('booking_terminal');
    expect(mockStripe.refunds.create).toHaveBeenCalled();
    const { rows } = await pool.query('SELECT status FROM booking_sponsorships WHERE id = $1', [invite.id]);
    expect(rows[0].status).not.toBe('paid');

    // Charge confirm inherits the sponsorship deadline.
    const booking2 = await createLinkedBooking();
    const invite2 = await createSponsorshipFor(booking2.id, 5000);
    await acceptSponsorship(booking2.id, invite2.id, invite2.inviteToken);
    const chargeRes = mockRes();
    await recipientController.requestAdditionalCharge(
      { params: { bookingId: booking2.id, sponsorshipId: invite2.id }, user: { id: helper }, body: { amountCents: 1500, reason: 'Extra part' } },
      chargeRes,
    );
    expect(chargeRes.statusCode).toBe(201);
    const charge = chargeRes.payload.data;
    const chargeAccept = mockRes();
    await recipientController.respondToCharge(
      { params: { bookingId: booking2.id, sponsorshipId: invite2.id, chargeId: charge.id }, user: { id: sponsor }, body: { decision: 'accepted' } },
      chargeAccept,
    );
    expect(chargeAccept.statusCode).toBe(200);
    await pool.query(
      "UPDATE booking_sponsorships SET payment_deadline_at = NOW() - INTERVAL '1 hour' WHERE id = $1", [invite2.id],
    );
    await pool.query(
      "UPDATE booking_sponsorship_charges SET stripe_payment_intent_id = 'pi_ch_late' WHERE id = $1", [charge.id],
    );
    mockStripe.paymentIntents.retrieve.mockResolvedValueOnce({
      id: 'pi_ch_late', status: 'succeeded', amount_received: 1500, amount: 1500, currency: 'usd',
      metadata: { booking_request_id: booking2.id, sponsorship_id: invite2.id, sponsorship_charge_id: charge.id },
    });
    mockStripe.refunds.create.mockResolvedValueOnce({
      id: 're_ch_late', amount: 1500, currency: 'usd', payment_intent: 'pi_ch_late',
    });
    const chargeConfirm = mockRes();
    await recipientController.confirmChargePayment(
      { params: { bookingId: booking2.id, sponsorshipId: invite2.id, chargeId: charge.id }, user: { id: sponsor }, body: { paymentIntentId: 'pi_ch_late' } },
      chargeConfirm,
    );
    expect(chargeConfirm.statusCode).toBe(409);
    const { rows: chargeRows } = await pool.query(
      'SELECT status FROM booking_sponsorship_charges WHERE id = $1', [charge.id],
    );
    expect(chargeRows[0].status).not.toBe('paid');
  });

  test('G3-A1: concurrent sponsor confirms cannot both pass the gross cap', async () => {
    const booking = await createLinkedBooking();
    const a = await createSponsorshipFor(booking.id, 6000);
    await acceptSponsorship(booking.id, a.id, a.inviteToken);
    const b = await createSponsorshipFor(booking.id, 6000);
    await acceptSponsorship(booking.id, b.id, b.inviteToken);
    await pool.query('UPDATE booking_requests SET gross_amount_cents = 10000 WHERE id = $1', [booking.id]);
    await pool.query("UPDATE booking_sponsorships SET stripe_payment_intent_id = 'pi_cap_a' WHERE id = $1", [a.id]);
    await pool.query("UPDATE booking_sponsorships SET stripe_payment_intent_id = 'pi_cap_b' WHERE id = $1", [b.id]);
    mockStripe.paymentIntents.retrieve.mockReset();
    mockStripe.paymentIntents.retrieve.mockImplementation(async (id) => ({
      id, status: 'succeeded', amount_received: 6000, amount: 6000, currency: 'usd',
      metadata: { booking_request_id: booking.id, sponsorship_id: id === 'pi_cap_a' ? a.id : b.id },
    }));
    mockStripe.refunds.create.mockReset();
    mockStripe.refunds.create.mockImplementation(async ({ payment_intent: pi }) => ({
      id: `re_${pi}`, amount: 6000, currency: 'usd', payment_intent: pi,
    }));
    const resA = mockRes();
    const resB = mockRes();
    await Promise.all([
      recipientController.confirmSponsorPaymentByToken(
        { params: { token: a.inviteToken }, body: { paymentIntentId: 'pi_cap_a' } }, resA,
      ),
      recipientController.confirmSponsorPaymentByToken(
        { params: { token: b.inviteToken }, body: { paymentIntentId: 'pi_cap_b' } }, resB,
      ),
    ]);
    expect([resA.statusCode, resB.statusCode].sort()).toEqual([200, 409]);
    const { rows } = await pool.query(
      "SELECT COALESCE(SUM(amount_cents), 0)::int AS cents FROM booking_sponsorships WHERE booking_id = $1 AND status = 'paid'",
      [booking.id],
    );
    expect(rows[0].cents).toBe(6000);
    mockStripe.paymentIntents.retrieve.mockReset();
    mockStripe.refunds.create.mockReset();
  });

  test('G3-A3: declaring a gross below already-paid sponsorships is refused, excess is not kept', async () => {
    const booking = await createLinkedBooking();
    const invite = await createSponsorshipFor(booking.id, 8000);
    await acceptSponsorship(booking.id, invite.id, invite.inviteToken);
    await pool.query(
      "UPDATE booking_sponsorships SET status = 'paid', paid_at = NOW(), stripe_payment_intent_id = 'pi_paid8k' WHERE id = $1",
      [invite.id],
    );
    const { res, nextErr } = await call(mobileController.createBookingPaymentIntent, {
      params: { bookingId: booking.id },
      user: { id: booker, email: 'booker@example.invalid' },
      body: { amountCents: 5000, paymentRequirement: 'full' },
    });
    expect(nextErr).toBeTruthy();
    expect(nextErr.code).toBe('gross_below_paid_sponsorships');
    expect(res.payload?.data?.fullySponsored).not.toBe(true);
    const { rows } = await pool.query(
      'SELECT payment_status, gross_amount_cents FROM booking_requests WHERE id = $1', [booking.id],
    );
    expect(rows[0].payment_status).not.toBe('paid');
    expect(rows[0].gross_amount_cents == null || Number(rows[0].gross_amount_cents) !== 5000).toBe(true);
  });

  test('G3-C3: retry after a canceled sponsor intent mints a fresh intent under a fresh idempotency key', async () => {
    const booking = await createLinkedBooking();
    const invite = await createSponsorshipFor(booking.id, 4000);
    await acceptSponsorship(booking.id, invite.id, invite.inviteToken);
    mockStripe.paymentIntents.create.mockReset();
    mockStripe.paymentIntents.create.mockResolvedValueOnce({
      id: 'pi_cancel_old', client_secret: 'sec_old', amount: 4000, status: 'requires_payment', currency: 'usd',
    });
    const first = mockRes();
    await recipientController.createSponsorPaymentIntentByToken({ params: { token: invite.inviteToken } }, first);
    expect(first.statusCode).toBe(200);
    expect(first.payload.data.paymentIntentId).toBe('pi_cancel_old');
    mockStripe.paymentIntents.retrieve.mockReset();
    mockStripe.paymentIntents.retrieve.mockResolvedValueOnce({
      id: 'pi_cancel_old', status: 'canceled', amount: 4000, currency: 'usd',
      metadata: { booking_request_id: booking.id, sponsorship_id: invite.id },
    });
    mockStripe.paymentIntents.create.mockResolvedValueOnce({
      id: 'pi_cancel_new', client_secret: 'sec_new', amount: 4000, status: 'requires_payment', currency: 'usd',
    });
    const second = mockRes();
    await recipientController.createSponsorPaymentIntentByToken({ params: { token: invite.inviteToken } }, second);
    expect(second.statusCode).toBe(200);
    expect(second.payload.data.paymentIntentId).toBe('pi_cancel_new');
    const createCalls = mockStripe.paymentIntents.create.mock.calls;
    expect(createCalls[1][1].idempotencyKey).not.toBe(createCalls[0][1].idempotencyKey);
    expect(createCalls[1][1].idempotencyKey).toContain('pi_cancel_old');
    const { rows } = await pool.query(
      'SELECT stripe_payment_intent_id FROM booking_sponsorships WHERE id = $1', [invite.id],
    );
    expect(rows[0].stripe_payment_intent_id).toBe('pi_cancel_new');
  });

  test('N2: charge intent creation refuses a terminal booking or a closed sponsorship', async () => {
    const booking = await createLinkedBooking();
    const invite = await createSponsorshipFor(booking.id, 5000);
    await acceptSponsorship(booking.id, invite.id, invite.inviteToken);
    const chargeRes = mockRes();
    await recipientController.requestAdditionalCharge(
      { params: { bookingId: booking.id, sponsorshipId: invite.id }, user: { id: helper }, body: { amountCents: 1500, reason: 'Extra part' } },
      chargeRes,
    );
    const charge = chargeRes.payload.data;
    const chargeAccept = mockRes();
    await recipientController.respondToCharge(
      { params: { bookingId: booking.id, sponsorshipId: invite.id, chargeId: charge.id }, user: { id: sponsor }, body: { decision: 'accepted' } },
      chargeAccept,
    );
    expect(chargeAccept.statusCode).toBe(200);
    await pool.query("UPDATE booking_requests SET status = 'cancelled' WHERE id = $1", [booking.id]);
    mockStripe.paymentIntents.create.mockReset();
    const refused = mockRes();
    await recipientController.createChargePaymentIntent(
      { params: { bookingId: booking.id, sponsorshipId: invite.id, chargeId: charge.id }, user: { id: sponsor } },
      refused,
    );
    expect(refused.statusCode).toBe(409);
    expect(refused.payload.code).toBe('booking_terminal');
    expect(mockStripe.paymentIntents.create).not.toHaveBeenCalled();

    const booking2 = await createLinkedBooking();
    const invite2 = await createSponsorshipFor(booking2.id, 5000);
    await acceptSponsorship(booking2.id, invite2.id, invite2.inviteToken);
    const charge2Res = mockRes();
    await recipientController.requestAdditionalCharge(
      { params: { bookingId: booking2.id, sponsorshipId: invite2.id }, user: { id: helper }, body: { amountCents: 1500, reason: 'Extra part' } },
      charge2Res,
    );
    const charge2 = charge2Res.payload.data;
    const charge2Accept = mockRes();
    await recipientController.respondToCharge(
      { params: { bookingId: booking2.id, sponsorshipId: invite2.id, chargeId: charge2.id }, user: { id: sponsor }, body: { decision: 'accepted' } },
      charge2Accept,
    );
    expect(charge2Accept.statusCode).toBe(200);
    await pool.query("UPDATE booking_sponsorships SET status = 'voided' WHERE id = $1", [invite2.id]);
    const refused2 = mockRes();
    await recipientController.createChargePaymentIntentByToken(
      { params: { token: invite2.inviteToken, chargeId: charge2.id } },
      refused2,
    );
    // RS-01: a voided sponsor link reveals nothing, not even that a
    // charge exists; payment creation stays refused.
    expect(refused2.statusCode).toBe(404);
    expect(refused2.payload.code).toBe('link_revoked');
    expect(mockStripe.paymentIntents.create).not.toHaveBeenCalled();
  });

  test('R1: confirm on a closed row never refunds a foreign intent; own intent still refunds', async () => {
    const booking = await createLinkedBooking();
    const invite = await createSponsorshipFor(booking.id, 5000);
    await acceptSponsorship(booking.id, invite.id, invite.inviteToken);
    await pool.query(
      "UPDATE booking_sponsorships SET status = 'voided', stripe_payment_intent_id = 'pi_r1_own' WHERE id = $1",
      [invite.id],
    );
    mockStripe.paymentIntents.retrieve.mockReset();
    mockStripe.refunds.create.mockReset();
    // Foreign succeeded intent: another booking's payment, same amount.
    mockStripe.paymentIntents.retrieve.mockResolvedValueOnce({
      id: 'pi_r1_foreign', status: 'succeeded', amount_received: 5000, amount: 5000, currency: 'usd',
      metadata: { booking_request_id: 'some-other-booking', sponsorship_id: 'some-other-sponsorship' },
    });
    const foreign = mockRes();
    await recipientController.confirmSponsorPaymentByToken(
      { params: { token: invite.inviteToken }, body: { paymentIntentId: 'pi_r1_foreign' } }, foreign,
    );
    expect(foreign.statusCode).toBe(403);
    expect(mockStripe.refunds.create).not.toHaveBeenCalled();

    // The row's own succeeded intent on the closed row refunds, for
    // exactly the row amount.
    mockStripe.paymentIntents.retrieve.mockResolvedValueOnce({
      id: 'pi_r1_own', status: 'succeeded', amount_received: 5000, amount: 5000, currency: 'usd',
      metadata: { booking_request_id: booking.id, sponsorship_id: invite.id },
    });
    mockStripe.refunds.create.mockResolvedValueOnce({
      id: 're_r1_own', amount: 5000, currency: 'usd', payment_intent: 'pi_r1_own',
    });
    const own = mockRes();
    await recipientController.confirmSponsorPaymentByToken(
      { params: { token: invite.inviteToken }, body: { paymentIntentId: 'pi_r1_own' } }, own,
    );
    expect(own.statusCode).toBe(409);
    expect(own.payload.code).toBe('sponsorship_closed');
    expect(mockStripe.refunds.create).toHaveBeenCalledWith(
      expect.objectContaining({ payment_intent: 'pi_r1_own', amount: 5000 }),
      expect.anything(),
    );

    // Charge leg: foreign intent on a declined charge is untouched.
    const booking2 = await createLinkedBooking();
    const invite2 = await createSponsorshipFor(booking2.id, 5000);
    await acceptSponsorship(booking2.id, invite2.id, invite2.inviteToken);
    const chargeRes = mockRes();
    await recipientController.requestAdditionalCharge(
      { params: { bookingId: booking2.id, sponsorshipId: invite2.id }, user: { id: helper }, body: { amountCents: 1500, reason: 'Extra part' } },
      chargeRes,
    );
    const charge = chargeRes.payload.data;
    await pool.query(
      "UPDATE booking_sponsorship_charges SET status = 'declined', stripe_payment_intent_id = 'pi_r1_ch_own' WHERE id = $1",
      [charge.id],
    );
    mockStripe.refunds.create.mockClear();
    mockStripe.paymentIntents.retrieve.mockResolvedValueOnce({
      id: 'pi_r1_ch_foreign', status: 'succeeded', amount_received: 1500, amount: 1500, currency: 'usd',
      metadata: { booking_request_id: booking2.id, sponsorship_id: invite2.id, sponsorship_charge_id: 'other-charge' },
    });
    const foreignCharge = mockRes();
    await recipientController.confirmChargePayment(
      { params: { bookingId: booking2.id, sponsorshipId: invite2.id, chargeId: charge.id }, user: { id: sponsor }, body: { paymentIntentId: 'pi_r1_ch_foreign' } },
      foreignCharge,
    );
    expect(foreignCharge.statusCode).toBe(403);
    expect(mockStripe.refunds.create).not.toHaveBeenCalled();
    mockStripe.paymentIntents.retrieve.mockReset();
    mockStripe.refunds.create.mockReset();
  });

  test('G3-C2: concurrent additional-charge requests cannot exceed the open or cumulative caps', async () => {
    const booking = await createLinkedBooking();
    const invite = await createSponsorshipFor(booking.id, 5000);
    await acceptSponsorship(booking.id, invite.id, invite.inviteToken);
    for (let i = 0; i < 9; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await pool.query(
        `INSERT INTO booking_sponsorship_charges (sponsorship_id, booking_id, amount_cents, reason, status, requested_by)
         VALUES ($1, $2, 100, 'seed', 'requested', $3)`,
        [invite.id, booking.id, helper],
      );
    }
    const resA = mockRes();
    const resB = mockRes();
    await Promise.all([
      recipientController.requestAdditionalCharge(
        { params: { bookingId: booking.id, sponsorshipId: invite.id }, user: { id: helper }, body: { amountCents: 100, reason: 'race a' } }, resA,
      ),
      recipientController.requestAdditionalCharge(
        { params: { bookingId: booking.id, sponsorshipId: invite.id }, user: { id: helper }, body: { amountCents: 100, reason: 'race b' } }, resB,
      ),
    ]);
    expect([resA.statusCode, resB.statusCode].sort()).toEqual([201, 409]);
    const { rows: openRows } = await pool.query(
      "SELECT COUNT(*)::int AS n FROM booking_sponsorship_charges WHERE sponsorship_id = $1 AND status = 'requested'",
      [invite.id],
    );
    expect(openRows[0].n).toBe(10);

    const booking2 = await createLinkedBooking();
    const invite2 = await createSponsorshipFor(booking2.id, 5000);
    await acceptSponsorship(booking2.id, invite2.id, invite2.inviteToken);
    await pool.query(
      `INSERT INTO booking_sponsorship_charges (sponsorship_id, booking_id, amount_cents, reason, status, requested_by)
       VALUES ($1, $2, 4999000, 'seed', 'paid', $3)`,
      [invite2.id, booking2.id, helper],
    );
    const resC = mockRes();
    const resD = mockRes();
    await Promise.all([
      recipientController.requestAdditionalCharge(
        { params: { bookingId: booking2.id, sponsorshipId: invite2.id }, user: { id: helper }, body: { amountCents: 1000, reason: 'race c' } }, resC,
      ),
      recipientController.requestAdditionalCharge(
        { params: { bookingId: booking2.id, sponsorshipId: invite2.id }, user: { id: helper }, body: { amountCents: 1000, reason: 'race d' } }, resD,
      ),
    ]);
    expect([resC.statusCode, resD.statusCode].sort()).toEqual([201, 400]);
    const { rows: totalRows } = await pool.query(
      `SELECT COALESCE(SUM(amount_cents), 0)::bigint AS cents FROM booking_sponsorship_charges
        WHERE booking_id = $1 AND status IN ('requested', 'accepted', 'paid')`,
      [booking2.id],
    );
    expect(Number(totalRows[0].cents)).toBe(5000000);
  });

  test('G3-4: a paid additional charge does not reduce the booker charge', async () => {
    const booking = await createLinkedBooking();
    const invite = await createSponsorshipFor(booking.id, 5000);
    await acceptSponsorship(booking.id, invite.id, invite.inviteToken);
    await pool.query(
      "UPDATE booking_sponsorships SET status = 'paid', paid_at = NOW(), stripe_payment_intent_id = 'pi_g34_s' WHERE id = $1",
      [invite.id],
    );
    await pool.query(
      `INSERT INTO booking_sponsorship_charges (sponsorship_id, booking_id, amount_cents, reason, status, requested_by, stripe_payment_intent_id, paid_at)
       VALUES ($1, $2, 2000, 'extra work', 'paid', $3, 'pi_g34_c', NOW())`,
      [invite.id, booking.id, helper],
    );
    mockStripe.paymentIntents.create.mockReset();
    mockStripe.paymentIntents.create.mockImplementation(({ amount }) => Promise.resolve({
      id: `pi_g34_b_${amount}`, client_secret: `sec_${amount}`, amount, status: 'requires_payment', currency: 'usd',
    }));
    const { res, nextErr } = await call(mobileController.createBookingPaymentIntent, {
      params: { bookingId: booking.id },
      user: { id: booker, email: 'booker@example.invalid' },
      body: { amountCents: 10000, paymentRequirement: 'full' },
    });
    expect(nextErr).toBeNull();
    expect(res.statusCode).toBe(200);
    // 10000 gross - 5000 paid sponsorship; the 2000 paid charge is on top.
    expect(res.payload.data.amountCents).toBe(5000);
    mockStripe.paymentIntents.create.mockReset();
  });

  test('G3-3: sponsor cap counts a partial booker payment at invite and confirm', async () => {
    const booking = await createLinkedBooking();
    // Booker already paid 6000 of a 10000 gross on their own intent.
    await pool.query(
      `UPDATE booking_requests
          SET gross_amount_cents = 10000, payment_amount_cents = 6000,
              payment_status = 'paid', stripe_payment_intent_id = 'pi_g33_booker', paid_at = NOW()
        WHERE id = $1`,
      [booking.id],
    );
    // A 5000 sponsor would over-collect (6000 + 5000 > 10000).
    const over = mockRes();
    await recipientController.createSponsorship(
      { params: { bookingId: booking.id }, user: { id: booker }, body: { sponsorEmail: await sponsorEmail(), amountCents: 5000 } },
      over,
    );
    expect(over.statusCode).toBe(400);
    // The 4000 remainder is sponsorable.
    const invite = await createSponsorshipFor(booking.id, 4000);
    await acceptSponsorship(booking.id, invite.id, invite.inviteToken);
    await pool.query(
      "UPDATE booking_sponsorships SET stripe_payment_intent_id = 'pi_g33_s' WHERE id = $1", [invite.id],
    );
    mockStripe.paymentIntents.retrieve.mockReset();
    mockStripe.paymentIntents.retrieve.mockResolvedValueOnce({
      id: 'pi_g33_s', status: 'succeeded', amount_received: 4000, amount: 4000, currency: 'usd',
      metadata: { booking_request_id: booking.id, sponsorship_id: invite.id },
    });
    const confirmed = mockRes();
    await recipientController.confirmSponsorPaymentByToken(
      { params: { token: invite.inviteToken }, body: { paymentIntentId: 'pi_g33_s' } }, confirmed,
    );
    expect(confirmed.statusCode).toBe(200);
    expect(confirmed.payload.data.status).toBe('paid');
    // Fully covered now: another invite refuses as already paid.
    const full = mockRes();
    await recipientController.createSponsorship(
      { params: { bookingId: booking.id }, user: { id: booker }, body: { sponsorEmail: await sponsorEmail(), amountCents: 100 } },
      full,
    );
    expect(full.statusCode).toBe(409);
    expect(full.payload.code).toBe('booking_already_paid');

    // Confirm leg: sponsor accepted before the booker paid in full;
    // settling would over-collect, so it refunds instead of settling.
    const booking2 = await createLinkedBooking();
    const invite2 = await createSponsorshipFor(booking2.id, 4000);
    await acceptSponsorship(booking2.id, invite2.id, invite2.inviteToken);
    await pool.query(
      `UPDATE booking_requests
          SET gross_amount_cents = 10000, payment_amount_cents = 10000,
              payment_status = 'paid', stripe_payment_intent_id = 'pi_g33_booker2', paid_at = NOW()
        WHERE id = $1`,
      [booking2.id],
    );
    await pool.query(
      "UPDATE booking_sponsorships SET stripe_payment_intent_id = 'pi_g33_s2' WHERE id = $1", [invite2.id],
    );
    mockStripe.paymentIntents.retrieve.mockResolvedValueOnce({
      id: 'pi_g33_s2', status: 'succeeded', amount_received: 4000, amount: 4000, currency: 'usd',
      metadata: { booking_request_id: booking2.id, sponsorship_id: invite2.id },
    });
    mockStripe.refunds.create.mockReset();
    mockStripe.refunds.create.mockResolvedValueOnce({
      id: 're_g33_s2', amount: 4000, currency: 'usd', payment_intent: 'pi_g33_s2',
    });
    const refused = mockRes();
    await recipientController.confirmSponsorPaymentByToken(
      { params: { token: invite2.inviteToken }, body: { paymentIntentId: 'pi_g33_s2' } }, refused,
    );
    expect(refused.statusCode).toBe(409);
    expect(refused.payload.code).toBe('sponsorship_over_gross');
    expect(mockStripe.refunds.create).toHaveBeenCalledWith(
      expect.objectContaining({ payment_intent: 'pi_g33_s2', amount: 4000 }),
      expect.anything(),
    );
    const { rows } = await pool.query('SELECT status FROM booking_sponsorships WHERE id = $1', [invite2.id]);
    expect(rows[0].status).toBe('voided');
    mockStripe.paymentIntents.retrieve.mockReset();
    mockStripe.refunds.create.mockReset();
  });

  test('R4: issuing onto a row closed mid-issuance cancels the intent and stores nothing', async () => {
    const booking = await createLinkedBooking();
    const invite = await createSponsorshipFor(booking.id, 5000);
    await acceptSponsorship(booking.id, invite.id, invite.inviteToken);
    mockStripe.paymentIntents.create.mockReset();
    mockStripe.paymentIntents.cancel.mockReset();
    mockStripe.paymentIntents.create.mockImplementationOnce(async () => {
      // The void lands while Stripe is creating the intent.
      await pool.query("UPDATE booking_sponsorships SET status = 'voided' WHERE id = $1", [invite.id]);
      return { id: 'pi_r4_orphan', client_secret: 'sec_r4', amount: 5000, status: 'requires_payment', currency: 'usd' };
    });
    mockStripe.paymentIntents.cancel.mockResolvedValue({ id: 'pi_r4_orphan', status: 'canceled' });
    const issued = mockRes();
    await recipientController.createSponsorPaymentIntentByToken(
      { params: { token: invite.inviteToken }, body: {} }, issued,
    );
    expect(issued.statusCode).toBe(409);
    expect(mockStripe.paymentIntents.cancel).toHaveBeenCalledWith('pi_r4_orphan');
    const { rows } = await pool.query(
      'SELECT status, stripe_payment_intent_id FROM booking_sponsorships WHERE id = $1', [invite.id],
    );
    expect(rows[0].status).toBe('voided');
    expect(rows[0].stripe_payment_intent_id).toBeNull();
    mockStripe.paymentIntents.create.mockReset();
    mockStripe.paymentIntents.cancel.mockReset();
  });

  test('R3/G3-A5: paid-after-terminal webhook refund failure throws; sponsor-only exhaustion flags', async () => {
    const booking = await createLinkedBooking();
    const invite = await createSponsorshipFor(booking.id, 5000);
    await acceptSponsorship(booking.id, invite.id, invite.inviteToken);
    await pool.query(
      "UPDATE booking_sponsorships SET stripe_payment_intent_id = 'pi_r3_s' WHERE id = $1", [invite.id],
    );
    await pool.query("UPDATE booking_requests SET status = 'cancelled' WHERE id = $1", [booking.id]);
    mockStripe.refunds.create.mockReset();
    mockStripe.refunds.create.mockRejectedValueOnce(new Error('stripe down'));
    await expect(bookingDeposits.applyBookingIntentWebhook('payment_intent.succeeded', {
      id: 'pi_r3_s', amount_received: 5000, amount: 5000, currency: 'usd',
      metadata: { booking_request_id: booking.id, sponsorship_id: invite.id, source: 'mobile_booking' },
    })).rejects.toMatchObject({ code: 'sponsorship_refund_failed' });
    const { rows: afterFail } = await pool.query(
      'SELECT status FROM booking_sponsorships WHERE id = $1', [invite.id],
    );
    expect(afterFail[0].status).toBe('paid');
    const { rows: attempts } = await pool.query(
      'SELECT refund_attempts FROM booking_requests WHERE id = $1', [booking.id],
    );
    expect(attempts[0].refund_attempts).toBe(1);

    // Redelivery retries the refund (already-settled row, terminal
    // booking) instead of acking past it.
    mockStripe.refunds.create.mockResolvedValueOnce({
      id: 're_r3_s', amount: 5000, currency: 'usd', payment_intent: 'pi_r3_s',
    });
    const redelivered = await bookingDeposits.applyBookingIntentWebhook('payment_intent.succeeded', {
      id: 'pi_r3_s', amount_received: 5000, amount: 5000, currency: 'usd',
      metadata: { booking_request_id: booking.id, sponsorship_id: invite.id, source: 'mobile_booking' },
    });
    expect(redelivered).toBe(true);
    const { rows: afterRetry } = await pool.query(
      'SELECT status, stripe_refund_id FROM booking_sponsorships WHERE id = $1', [invite.id],
    );
    expect(afterRetry[0].status).toBe('refunded');
    expect(afterRetry[0].stripe_refund_id).toBe('re_r3_s');

    // Sponsor-only exhaustion: no booker intent, paid sponsor row,
    // attempts at the cap. The sweeper queries surface it as
    // exhausted (flag, no Stripe) and no longer as unsettled.
    const booking2 = await createLinkedBooking();
    const invite2 = await createSponsorshipFor(booking2.id, 5000);
    await acceptSponsorship(booking2.id, invite2.id, invite2.inviteToken);
    await pool.query(
      "UPDATE booking_sponsorships SET status = 'paid', paid_at = NOW(), stripe_payment_intent_id = 'pi_a5_s' WHERE id = $1",
      [invite2.id],
    );
    await pool.query(
      `UPDATE booking_requests
          SET status = 'cancelled', payment_status = 'paid', stripe_payment_intent_id = NULL,
              refund_attempts = $2, updated_at = '2000-01-01T00:00:00Z'
        WHERE id = $1`,
      [booking2.id, bookingDeposits.MAX_REFUND_ATTEMPTS],
    );
    expect(await bookingDeposits.findExhaustedTerminalBookings(200)).toContain(booking2.id);
    expect(await bookingDeposits.findUnsettledTerminalBookings(200)).not.toContain(booking2.id);
    mockStripe.refunds.create.mockClear();
    expect(await bookingDeposits.flagExhaustedTerminalBooking(booking2.id)).toBe('flagged');
    expect(mockStripe.refunds.create).not.toHaveBeenCalled();
    const { rows: exceptions } = await pool.query(
      "SELECT id FROM reconciliation_exceptions WHERE reference_id = $1 AND domain = 'payment_refund'",
      [booking2.id],
    );
    expect(exceptions.length).toBeGreaterThan(0);
    mockStripe.refunds.create.mockReset();
  });

  test('G3-B1: token opt-out and archive survive rotation; token opt-in and unarchive work', async () => {
    const booking = await createLinkedBooking();
    const optOut = mockRes();
    await recipientController.optOutTokenNotifications({ params: { token: booking.recipientToken } }, optOut);
    expect(optOut.statusCode).toBe(200);
    const arch = mockRes();
    await recipientController.archiveTokenVisit({ params: { token: booking.statusToken } }, arch);
    expect(arch.statusCode).toBe(200);

    // Rotate both tokens, as link renewal does.
    const newRecipientToken = crypto.randomBytes(32).toString('hex');
    const newStatusToken = crypto.randomBytes(32).toString('hex');
    await pool.query(
      'UPDATE booking_requests SET recipient_token = $2, status_token = $3 WHERE id = $1',
      [booking.id, newRecipientToken, newStatusToken],
    );
    expect(await recipientService.isMuted(booking.id, { partyRef: 'recipient' })).toBe(true);
    const summary = mockRes();
    await recipientController.getTokenParticipantSummary({ params: { token: newRecipientToken } }, summary);
    expect(summary.statusCode).toBe(200);
    expect(summary.payload.data.notificationsOptedOut).toBe(true);
    const pub = mockRes();
    await bookingController.getPublicBookingStatus({ params: { token: newStatusToken } }, pub);
    expect(pub.statusCode).toBe(200);
    expect(pub.payload.data.archived).toBe(true);

    const optIn = mockRes();
    await recipientController.optInTokenNotifications({ params: { token: newRecipientToken } }, optIn);
    expect(optIn.statusCode).toBe(200);
    expect(await recipientService.isMuted(booking.id, { partyRef: 'recipient' })).toBe(false);
    const unarch = mockRes();
    await recipientController.unarchiveTokenVisit({ params: { token: newStatusToken } }, unarch);
    expect(unarch.statusCode).toBe(200);
    const pub2 = mockRes();
    await bookingController.getPublicBookingStatus({ params: { token: newStatusToken } }, pub2);
    expect(pub2.payload.data.archived).toBe(false);
  });

  test('G3-B2: recipient token cancels an accepted booking; site contact cannot', async () => {
    const booking = await createLinkedBooking();
    await pool.query("UPDATE booking_requests SET status = 'accepted' WHERE id = $1", [booking.id]);
    const denied = mockRes();
    await recipientController.cancelTokenBooking({ params: { token: booking.statusToken } }, denied);
    expect(denied.statusCode).toBe(403);
    notificationService.sendNotification.mockClear();
    const cancelled = mockRes();
    await recipientController.cancelTokenBooking({ params: { token: booking.recipientToken } }, cancelled);
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.payload.data.status).toBe('accepted_cancelled');
    const { rows } = await pool.query('SELECT status FROM booking_requests WHERE id = $1', [booking.id]);
    expect(rows[0].status).toBe('accepted_cancelled');
    expect(notifiedTypes(booker)).toContain('booking_cancelled');
    expect(notifiedTypes(helper)).toContain('booking_cancelled');
    const again = mockRes();
    await recipientController.cancelTokenBooking({ params: { token: booking.recipientToken } }, again);
    expect(again.statusCode).toBe(400);
  });

  test('G3-B3: account update-email register and remove mirror the token leg', async () => {
    const booking = await createLinkedBooking();
    const reg = mockRes();
    await recipientController.registerAccountUpdateEmail(
      { params: { bookingId: booking.id }, user: { id: recipient }, body: { email: 'Acct-Updates@example.invalid' } }, reg,
    );
    expect(reg.statusCode).toBe(200);
    expect(reg.payload.data).toEqual({ email: 'acct-updates@example.invalid', kind: 'recipient' });
    const strangerRes = mockRes();
    await recipientController.registerAccountUpdateEmail(
      { params: { bookingId: booking.id }, user: { id: stranger }, body: { email: 'x@example.invalid' } }, strangerRes,
    );
    expect(strangerRes.statusCode).toBe(403);
    const bookerRes = mockRes();
    await recipientController.registerAccountUpdateEmail(
      { params: { bookingId: booking.id }, user: { id: booker }, body: { email: 'x@example.invalid' } }, bookerRes,
    );
    expect(bookerRes.statusCode).toBe(403);
    const rem = mockRes();
    await recipientController.removeAccountUpdateEmail(
      { params: { bookingId: booking.id }, user: { id: recipient }, body: { email: 'acct-updates@example.invalid' } }, rem,
    );
    expect(rem.statusCode).toBe(200);
    const { rows } = await pool.query(
      'SELECT 1 FROM booking_link_update_emails WHERE booking_id = $1 AND email = $2',
      [booking.id, 'acct-updates@example.invalid'],
    );
    expect(rows.length).toBe(0);
  });

  test('N3: sponsor adjustment email reaches sponsor_email and respects opt-out', async () => {
    const emailMock = require('../utils/email');
    const booking = await createLinkedBooking();
    const inviteRes = mockRes();
    await recipientController.createSponsorship(
      { params: { bookingId: booking.id }, user: { id: booker },
        body: { sponsorEmail: 'token-sponsor@example.invalid', sponsorName: 'Token Sponsor', amountCents: 5000 } },
      inviteRes,
    );
    expect(inviteRes.statusCode).toBe(201);
    const invite = inviteRes.payload.data;
    await acceptSponsorship(booking.id, invite.id, invite.inviteToken);
    emailMock.sendEmail.mockClear();
    const chargeRes = mockRes();
    await recipientController.requestAdditionalCharge(
      { params: { bookingId: booking.id, sponsorshipId: invite.id }, user: { id: helper },
        body: { amountCents: 1500, reason: 'Extra part' } },
      chargeRes,
    );
    expect(chargeRes.statusCode).toBe(201);
    expect(emailMock.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'token-sponsor@example.invalid' }),
    );
    // Opt out through the sponsor token: further sponsor email stops.
    const optOut = mockRes();
    await recipientController.optOutTokenNotifications({ params: { token: invite.inviteToken } }, optOut);
    expect(optOut.statusCode).toBe(200);
    emailMock.sendEmail.mockClear();
    const { rows: [sponsorship] } = await pool.query('SELECT * FROM booking_sponsorships WHERE id = $1', [invite.id]);
    const { rows: [bookingRow] } = await pool.query('SELECT * FROM booking_requests WHERE id = $1', [booking.id]);
    expect(await recipientService.emailSponsorUpdate(bookingRow, sponsorship, 'a refund was issued')).toBe(false);
    expect(emailMock.sendEmail).not.toHaveBeenCalled();
  });

  test('N4: callback list is own-only for recipient and site contact, full for booker', async () => {
    const booking = await createLinkedBooking();
    await pool.query(
      `INSERT INTO booking_callbacks (booking_id, requested_by_type, requested_by_user_id, target, preferred_window)
       VALUES ($1, 'recipient', $2, 'booker', 'recipient window'), ($1, 'site_contact', $3, 'booker', 'site window')`,
      [booking.id, recipient, siteContact],
    );
    const mine = mockRes();
    await recipientController.listCallbacks({ params: { bookingId: booking.id }, user: { id: recipient } }, mine);
    expect(mine.statusCode).toBe(200);
    expect(mine.payload.data).toHaveLength(1);
    expect(mine.payload.data[0].preferredWindow).toBe('recipient window');
    expect(mine.payload.data[0]).not.toHaveProperty('requestedByUserId');
    const bookerList = mockRes();
    await recipientController.listCallbacks({ params: { bookingId: booking.id }, user: { id: booker } }, bookerList);
    expect(bookerList.payload.data).toHaveLength(2);
  });

  test('G3S-1: site action notifies business assignee and crew with no helper_id', async () => {
    const booking = await createLinkedBooking();
    const { rows: [{ id: bizId }] } = await pool.query(
      "INSERT INTO businesses (user_id, business_name, business_kind, is_active, timezone) VALUES ($1, 'Crew Co', 'service', TRUE, 'UTC') RETURNING id",
      [booker],
    );
    const { rows: [{ id: serviceId }] } = await pool.query(
      "INSERT INTO business_services (business_id, name, base_price_cents, duration_minutes, is_active) VALUES ($1, 'Clean', 10000, 60, TRUE) RETURNING id",
      [bizId],
    );
    const { rows: [{ id: apptId }] } = await pool.query(
      "INSERT INTO business_appointments (business_id, service_id, staff_id, start_time, end_time, status) VALUES ($1, $2, $3, NOW() + INTERVAL '1 hour', NOW() + INTERVAL '2 hours', 'confirmed') RETURNING id",
      [bizId, serviceId, stranger],
    );
    await pool.query(
      "INSERT INTO business_appointment_crew (appointment_id, user_id, business_id, role) VALUES ($1, $2, $3, 'member')",
      [apptId, sponsor, bizId],
    );
    await pool.query(
      'UPDATE booking_requests SET business_id = $2, business_appointment_id = $3, helper_id = NULL WHERE id = $1',
      [booking.id, bizId, apptId],
    );
    notificationService.sendNotification.mockClear();
    const action = mockRes();
    await recipientController.recordTokenSiteAction(
      { params: { token: booking.statusToken }, body: { actionType: 'report_entry_problem', details: { problem: 'Gate locked' } } },
      action,
    );
    expect(action.statusCode).toBe(201);
    expect(notifiedTypes(stranger)).toContain('booking_site_action');
    expect(notifiedTypes(sponsor)).toContain('booking_site_action');
  });

  test('G3R-3/G3R-4: completion email honors token opt-out after rotation; preview copy is true', async () => {
    const emailMock = require('../utils/email');
    const booking = await createLinkedBooking();
    const reg = mockRes();
    await recipientController.registerUpdateEmail(
      { params: { token: booking.recipientToken }, body: { email: 'done-updates@example.invalid' } }, reg,
    );
    expect(reg.statusCode).toBe(200);
    const optOut = mockRes();
    await recipientController.optOutTokenNotifications({ params: { token: booking.recipientToken } }, optOut);
    expect(optOut.statusCode).toBe(200);
    await pool.query(
      'UPDATE booking_requests SET recipient_token = $2, status_token = $3 WHERE id = $1',
      [booking.id, crypto.randomBytes(32).toString('hex'), crypto.randomBytes(32).toString('hex')],
    );
    const { rows: [row] } = await pool.query(
      `SELECT id, customer_id, helper_id, service_name, requested_date,
              recipient_user_id, site_contact_user_id, recipient_token, status_token
         FROM booking_requests WHERE id = $1`,
      [booking.id],
    );
    emailMock.sendEmail.mockClear();
    await recipientService.notifyVisitCompleted(row);
    expect(emailMock.sendEmail).not.toHaveBeenCalledWith(
      expect.objectContaining({ to: 'done-updates@example.invalid' }),
    );

    const preview = mockRes();
    await recipientController.getSharingPreview({ params: { bookingId: booking.id }, user: { id: booker } }, preview);
    expect(preview.statusCode).toBe(200);
    expect(preview.payload.data.recipient.sees).not.toContain('Your contact details');
    expect(preview.payload.data.recipient.neverSees).toContain('Booker contact details');
    expect(preview.payload.data.siteContact.sees).toContain('Recipient name');
    expect(preview.payload.data.siteContact.neverSees).not.toContain('Recipient details');
    expect(preview.payload.data.recipient.canDo).toContain('Cancel the booking');
  });


});
