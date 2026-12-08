'use strict';

/**
 * Slice E (message page, items 41-50): money-context, checklist, tip, and
 * price-history against the shared statement test database. Seeds unique
 * rows and removes them afterwards. Run under the msgbuild DB lock after
 * applying 20261207144000_msg_slice_e_checklist_and_tip.sql.
 */

const crypto = require('crypto');

const url = process.env.STATEMENT_TEST_DATABASE_URL;
if (url) {
  const target = new URL(url);
  if (target.hostname !== '127.0.0.1' || target.pathname !== '/credit_statement_test') {
    throw new Error('msgMoney fixtures require the disposable statement test database');
  }
  process.env.DATABASE_URL = url;
}

jest.unmock('pg');
jest.unmock('../db');
const db = require('../db');
const {
  getMoneyContext,
  listChecklist,
  addChecklistItem,
  updateChecklistItem,
  requestTip,
  getQuotePriceHistory,
} = require('../controllers/msgMoneyController');

const describeDb = url ? describe : describe.skip;
const suffix = crypto.randomBytes(6).toString('hex');

function fakeReq(user, params = {}, body = {}) {
  return { user, params, body };
}

function fakeRes() {
  const res = { statusCode: 200, body: null };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (payload) => { res.body = payload; return res; };
  return res;
}

async function call(handler, req) {
  const res = fakeRes();
  await handler(req, res, (err) => { throw err; });
  return res;
}

// Pre-existing shared-DB quirk (out of slice scope): the immutability rules
// on oxsteed_credit_partner_funding_records rewrite the ON DELETE SET NULL
// update that the users FK fires, so a plain DELETE FROM users fails with
// "referential integrity query ... gave unexpected result". Fixture user
// cleanup therefore runs under session_replication_role = replica, which
// only affects this session's cleanup transaction.
async function deleteFixtureUsers(ids) {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL session_replication_role = 'replica'");
    if (ids) {
      await client.query('DELETE FROM users WHERE id = ANY($1::uuid[])', [ids]);
    } else {
      await client.query("DELETE FROM users WHERE email LIKE 'msge-%'");
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

describeDb('msgMoney controller (slice E)', () => {
  let customer;
  let helper;
  let stranger;
  let jobId;
  let conversationId;
  let quoteV1Id;
  let quoteV2Id;
  let bookingId;
  let payReqId;
  let payoutId;
  let sessionId;

  beforeAll(async () => {
    // Hermetic re-runs: drop leftovers from a previously crashed run.
    await deleteFixtureUsers(null);
    const mkUser = async (label, dbRole = label) => {
      const { rows } = await db.query(
        `INSERT INTO users (email, password_hash, first_name, last_name, role)
         VALUES ($1, 'test-hash', $2, 'SliceE', $3) RETURNING id`,
        [`msge-${label}-${suffix}@example.com`, label === 'helper' ? 'Helper' : label === 'customer' ? 'Customer' : 'Stranger', dbRole],
      );
      return rows[0].id;
    };
    customer = await mkUser('customer');
    helper = await mkUser('helper');
    stranger = await mkUser('stranger', 'customer');

    ({ rows: [{ id: jobId }] } = await db.query(
      `INSERT INTO jobs (client_id, assigned_helper_id, title, description, status)
       VALUES ($1, $2, 'Fix leaking kitchen sink', 'Slice E fixture job', 'accepted') RETURNING id`,
      [customer, helper],
    ));
    ({ rows: [{ id: conversationId }] } = await db.query(
      `INSERT INTO conversations (job_id, customer_id, helper_id) VALUES ($1, $2, $3) RETURNING id`,
      [jobId, customer, helper],
    ));
    ({ rows: [{ id: quoteV1Id }] } = await db.query(
      `INSERT INTO helper_quotes (job_id, helper_id, conversation_id, status, total_cents, version)
       VALUES ($1, $2, $3, 'sent', 15000, 1) RETURNING id`,
      [jobId, helper, conversationId],
    ));
    ({ rows: [{ id: quoteV2Id }] } = await db.query(
      `INSERT INTO helper_quotes (job_id, helper_id, conversation_id, status, total_cents, version, parent_quote_id)
       VALUES ($1, $2, $3, 'sent', 18500, 2, $4) RETURNING id`,
      [jobId, helper, conversationId, quoteV1Id],
    ));
    await db.query(
      `UPDATE helper_quotes SET superseded_at = NOW() WHERE id = $1`,
      [quoteV1Id],
    );
    ({ rows: [{ id: bookingId }] } = await db.query(
      `INSERT INTO booking_requests (customer_id, helper_id, conversation_id, service_name,
         requested_date, requested_start_time, requested_end_time, service_location, status)
       VALUES ($1, $2, $3, 'Fix leaking kitchen sink', CURRENT_DATE + 7, '09:00:00', '10:00:00', 'Customer home, 12 Main St', 'accepted')
       RETURNING id`,
      [customer, helper, conversationId],
    ));
    ({ rows: [{ id: payReqId }] } = await db.query(
      `INSERT INTO chat_payment_requests (conversation_id, helper_id, amount_cents, currency,
         memo, requested_by, status, expires_at)
       VALUES ($1, $2, 5000, 'USD', 'Deposit', $2, 'open', NOW() + INTERVAL '7 days')
       RETURNING id`,
      [conversationId, helper],
    ));
    ({ rows: [{ id: sessionId }] } = await db.query(
      `INSERT INTO consulting_sessions (user_id, email, first_name, last_name, consultant_assigned_id, status)
       VALUES ($1, $2, 'Customer', 'SliceE', $3, 'completed') RETURNING id`,
      [customer, `msge-session-${suffix}@example.com`, helper],
    ));
    ({ rows: [{ id: payoutId }] } = await db.query(
      `INSERT INTO consulting_session_payouts (session_id, consultant_user_id, gross_cents,
         oxsteed_cut_bps, consultant_share_cents, created_by)
       VALUES ($1, $2, 10000, 1000, 9000, $2) RETURNING id`,
      [sessionId, helper],
    ));
  }, 60000);

  afterAll(async () => {
    await db.query('DELETE FROM job_checklist_items WHERE conversation_id = $1', [conversationId]);
    await db.query('DELETE FROM chat_payment_requests WHERE conversation_id = $1', [conversationId]);
    await db.query('DELETE FROM messages WHERE conversation_id = $1', [conversationId]);
    await db.query('DELETE FROM consulting_session_payouts WHERE id = $1', [payoutId]);
    await db.query('DELETE FROM consulting_sessions WHERE id = $1', [sessionId]);
    await db.query('DELETE FROM chat_credit_refunds WHERE conversation_id = $1', [conversationId]);
    await db.query('DELETE FROM booking_requests WHERE id = $1', [bookingId]);
    await db.query('DELETE FROM helper_quotes WHERE id IN ($1, $2)', [quoteV1Id, quoteV2Id]);
    await db.query('DELETE FROM conversations WHERE id = $1', [conversationId]);
    await db.query('DELETE FROM jobs WHERE id = $1', [jobId]);
    await deleteFixtureUsers([customer, helper, stranger]);
    await db.end();
  }, 60000);

  test('money context aggregates contact, job, stage, totals, payout', async () => {
    const res = await call(
      getMoneyContext,
      fakeReq({ id: customer, first_name: 'Customer', last_name: 'SliceE' }, { conversationId }),
    );
    expect(res.statusCode).toBe(200);
    expect(res.body.contact.name).toMatch(/Helper/);
    expect(res.body.job.title).toBe('Fix leaking kitchen sink');
    expect(res.body.bookingStage).toEqual({ stage: 'scheduled', index: 2 });
    // D-1638: the booking carries the When/Status/Where fields the panel
    // renders (date/start/end/status/service_location).
    expect(res.body.booking.serviceName).toBe('Fix leaking kitchen sink');
    expect(res.body.booking.status).toBe('accepted');
    expect(String(res.body.booking.date)).toMatch(/^\d{4}-\d{2}-\d{2}/);
    expect(String(res.body.booking.start)).toMatch(/^09:00/);
    expect(String(res.body.booking.end)).toMatch(/^10:00/);
    expect(res.body.booking.serviceLocation).toBe('Customer home, 12 Main St');
    // D-1639: the quotes array carries the shape the panel quote-history
    // list renders (kind/id/status/total/paid/valid/version); only the
    // non-superseded v2 row is returned.
    expect(res.body.quotes).toHaveLength(1);
    expect(res.body.quotes[0]).toMatchObject({
      kind: 'helper',
      id: String(quoteV2Id),
      status: 'sent',
      totalCents: 18500,
      amountPaidCents: 0,
      version: 2,
    });
    expect('validUntil' in res.body.quotes[0]).toBe(true);
    expect(res.body.totals.quotedCents).toBe(18500);
    expect(res.body.totals.openCents).toBe(5000);
    expect(res.body.unpaidPaymentRequest.id).toBe(String(payReqId));
    expect(res.body.payouts).toHaveLength(1);
    expect(res.body.payouts[0].payoutStatus).toBe('payable_created');
    expect(res.body.tipEligible).toBe(false);
  });

  test('money context refuses a non-participant', async () => {
    const res = await call(
      getMoneyContext,
      fakeReq({ id: stranger }, { conversationId }),
    );
    expect(res.statusCode).toBe(403);
  });

  test('contact.verified follows fresh Didit status; callablePhone only for a publicly-listed business (D-1634, D-1636)', async () => {
    const asCustomer = () => call(
      getMoneyContext,
      fakeReq({ id: customer, first_name: 'Customer', last_name: 'SliceE' }, { conversationId }),
    );

    // Baseline: helper is not Didit-verified and has no business, so the
    // panel shows no badge and no Call action (person-to-person thread).
    let res = await asCustomer();
    expect(res.statusCode).toBe(200);
    expect(res.body.contact.verified).toBe(false);
    expect(res.body.contact.callablePhone).toBeNull();

    // Fresh Didit verification + a publicly-listed primary business phone
    // (the same public-listing gate the business profile page enforces).
    await db.query(
      `UPDATE users SET didit_status = 'verified', didit_verified_at = NOW(),
         email_verified = TRUE, onboarding_completed = TRUE WHERE id = $1`,
      [helper],
    );
    const { rows: [{ id: businessId }] } = await db.query(
      `INSERT INTO businesses (user_id, business_name, is_primary, is_active,
          is_listed, setup_status, business_kind, phone)
       VALUES ($1, 'Slice E Plumbing', TRUE, TRUE, TRUE, 'active', 'service', '+15551234567')
       RETURNING id`,
      [helper],
    );
    try {
      res = await asCustomer();
      expect(res.body.contact.verified).toBe(true);
      expect(res.body.contact.callablePhone).toBe('+15551234567');

      // Stale verification (older than the 2-year Didit window) reads as
      // unverified, while the listed business phone stays callable.
      await db.query(
        `UPDATE users SET didit_verified_at = NOW() - INTERVAL '3 years' WHERE id = $1`,
        [helper],
      );
      res = await asCustomer();
      expect(res.body.contact.verified).toBe(false);
      expect(res.body.contact.callablePhone).toBe('+15551234567');

      // Unlisting the business removes the only entitled number: the Call
      // action hides instead of exposing a non-public phone.
      await db.query(`UPDATE businesses SET is_listed = FALSE WHERE id = $1`, [businessId]);
      res = await asCustomer();
      expect(res.body.contact.callablePhone).toBeNull();
    } finally {
      await db.query(`DELETE FROM businesses WHERE id = $1`, [businessId]);
    }
  });

  test('checklist add, toggle, and list', async () => {
    const added = await call(
      addChecklistItem,
      fakeReq({ id: helper }, { conversationId }, { kind: 'parts_ordered', label: 'Replacement valve ordered', detail: 'Arrives Friday' }),
    );
    expect(added.statusCode).toBe(201);
    expect(added.body.item.kind).toBe('parts_ordered');
    const toggled = await call(
      updateChecklistItem,
      fakeReq({ id: customer }, { conversationId, itemId: added.body.item.id }, { done: true }),
    );
    expect(toggled.statusCode).toBe(200);
    expect(toggled.body.item.done).toBe(true);
    const listed = await call(listChecklist, fakeReq({ id: customer }, { conversationId }));
    expect(listed.body.items).toHaveLength(1);
    expect(listed.body.items[0].label).toBe('Replacement valve ordered');
  });

  test('checklist rejects an unknown kind', async () => {
    const res = await call(
      addChecklistItem,
      fakeReq({ id: helper }, { conversationId }, { kind: 'bogus', label: 'x' }),
    );
    expect(res.statusCode).toBe(400);
  });

  test('tip is refused before completion, then created as a tip request', async () => {
    const refused = await call(
      requestTip,
      fakeReq(
        { id: customer, first_name: 'Customer', last_name: 'SliceE' },
        { conversationId },
        { amountCents: 1000, idempotencyKey: `tip-${suffix}-1` },
      ),
    );
    expect(refused.statusCode).toBe(409);

    await db.query(`UPDATE booking_requests SET status = 'completed' WHERE id = $1`, [bookingId]);
    const created = await call(
      requestTip,
      fakeReq(
        { id: customer, first_name: 'Customer', last_name: 'SliceE' },
        { conversationId },
        { amountCents: 1000, idempotencyKey: `tip-${suffix}-1` },
      ),
    );
    expect(created.statusCode).toBe(201);
    expect(created.body.paymentRequest.requestType).toBe('tip');
    expect(created.body.paymentRequest.status).toBe('open');
    expect(created.body.marker).toMatch(/payment_req:/);
    expect(created.body.message).toBeTruthy();

    const replayed = await call(
      requestTip,
      fakeReq(
        { id: customer, first_name: 'Customer', last_name: 'SliceE' },
        { conversationId },
        { amountCents: 1000, idempotencyKey: `tip-${suffix}-1` },
      ),
    );
    expect(replayed.body.replayed).toBe(true);
    expect(replayed.body.paymentRequest.id).toBe(created.body.paymentRequest.id);
  });

  test('price history walks the revision chain original first', async () => {
    const res = await call(
      getQuotePriceHistory,
      fakeReq({ id: customer }, { kind: 'helper', id: quoteV2Id }),
    );
    expect(res.statusCode).toBe(200);
    expect(res.body.history).toHaveLength(2);
    expect(res.body.history[0]).toMatchObject({ version: 1, totalCents: 15000, isOriginal: true });
    expect(res.body.history[1]).toMatchObject({ version: 2, totalCents: 18500, changeCents: 3500 });
  });

  test('refund status line turns refunded after a posted refund', async () => {
    await db.query(
      `INSERT INTO chat_credit_refunds (conversation_id, payment_request_id, purchase_txn_id,
         amount_cents, currency, reason, status, requested_by, idempotency_key)
       VALUES ($1, $2, 'txn-msge-test', 5000, 'USD', 'test refund', 'posted', $3, $4)`,
      [conversationId, payReqId, helper, `refund-${suffix}`],
    );
    await db.query(
      `UPDATE chat_payment_requests SET refunded_amount_cents = 5000 WHERE id = $1`,
      [payReqId],
    );
    const res = await call(
      getMoneyContext,
      fakeReq({ id: customer }, { conversationId }),
    );
    const request = res.body.paymentRequests.find((r) => r.id === String(payReqId));
    expect(request.refundStatus).toBe('refunded');
  });

  test('payout line turns marked paid after settlement', async () => {
    await db.query(
      `UPDATE consulting_session_payouts SET status = 'paid', paid_at = NOW() WHERE id = $1`,
      [payoutId],
    );
    const res = await call(
      getMoneyContext,
      fakeReq({ id: helper }, { conversationId }),
    );
    expect(res.body.payouts[0].payoutStatus).toBe('marked_paid');
  });
});
