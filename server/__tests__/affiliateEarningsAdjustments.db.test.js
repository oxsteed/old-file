'use strict';

// Group 15 Slice 6d checkpoint 2 (D-830): earnings adjustment history
// (767) — real-database execution tests.
//
// Verify-first: there is no adjustment table and no adjustment list.
// The events that change a partner's earnings figures are already
// recorded elsewhere: a claimed commission voided by a refund (no
// voided_at column, so the event time is the succeeded refund's
// created_at), a payout in status failed, an attribution reversed with a
// stored reason, and a correction request decided by an admin. The
// history endpoint unions those stored rows on read; it writes nothing.
//
// Explicit opt-in to the shared disposable synthetic database; never load
// .env. Controllers are invoked directly (no HTTP, no capability
// middleware), the same pattern as affiliateReferralOutcomes.db.test.js.
jest.unmock('pg');
const databaseUrl = process.env.STATEMENT_TEST_DATABASE_URL;
const permitted = (() => {
  try {
    const u = new URL(databaseUrl);
    return ['postgres:', 'postgresql:'].includes(u.protocol)
      && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
      && u.pathname === '/credit_statement_test';
  } catch { return false; }
})();
if (permitted) process.env.DATABASE_URL = databaseUrl;
const dbDescribe = permitted ? describe : describe.skip;
const crypto = require('crypto');

const pool = require('../db');
const {
  createAffiliateProgram,
  createReferralLink,
  reverseReferralAttribution,
  createCorrectionRequest,
  decideCorrectionRequest,
  listAdjustments,
} = require('../controllers/affiliatePayoutsController');
const { PARTNER_PROGRAM_TERMS_VERSION } = require('../services/affiliateProgramReadiness');

test('affiliate earnings adjustments DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('earnings adjustment history against the real database', () => {
  const tag = crypto.randomBytes(8).toString('hex');
  let owner;
  let stranger;
  let admin;
  let program;
  let productId;
  let linkId;
  let attributionReversedId;
  let attributionCorrectedId;

  function makeRes() {
    const res = {
      statusCode: 200,
      body: null,
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.body = payload; return this; },
    };
    return res;
  }

  async function makeUser(role = 'helper') {
    const id = crypto.randomUUID();
    const label = `affadj-${tag}-${id.slice(0, 8)}`;
    const { rows: [u] } = await pool.query(
      `INSERT INTO users(id, email, password_hash, first_name, last_name, role, email_verified, is_active,
         w9_completed, didit_status, didit_verified_at, referral_code)
       VALUES ($1, $2, 'synthetic-fixture', 'Synthetic', 'Adj', $3, true, true,
         false, 'pending', NULL, $4)
       RETURNING id, referral_code`,
      [id, `${label}@example.test`, role, crypto.randomBytes(6).toString('hex')]
    );
    return u;
  }

  async function makeProgram(userId) {
    const res = makeRes();
    await createAffiliateProgram(
      {
        user: { id: userId },
        body: {
          program_type: 'custom', commission_rate: 7.5,
          termsAccepted: true, termsVersion: PARTNER_PROGRAM_TERMS_VERSION,
        },
      },
      res
    );
    expect(res.statusCode).toBe(200);
    return res.body.data;
  }

  async function makeOrderWithRefund({ refunded = true, refundAt = null } = {}) {
    const { rows: [order] } = await pool.query(
      `INSERT INTO marketplace_orders(customer_id, total_cents, subtotal_cents, status)
       VALUES ($1, 10000, 10000, 'paid') RETURNING id`,
      [owner.id]
    );
    if (!refunded) return { orderId: order.id, refundId: null };
    const { rows: [txn] } = await pool.query(
      `INSERT INTO marketplace_transactions(order_id, payment_intent_id, amount_cents, status)
       VALUES ($1, $2, 10000, 'succeeded') RETURNING id`,
      [order.id, `pi_${tag}_${order.id}`]
    );
    const { rows: [refund] } = await pool.query(
      `INSERT INTO marketplace_transaction_refunds
           (order_id, transaction_id, payment_intent_id, amount_cents, reason,
            idempotency_key, status, actor_user_id, created_at)
         VALUES ($1, $2, $3, 10000, 'requested_by_customer', $4, 'succeeded', $5, $6)
         RETURNING id`,
      [order.id, txn.id, `pi_${tag}_${order.id}`, `rf_${tag}_${order.id}`, owner.id, refundAt || new Date()]
    );
    return { orderId: order.id, refundId: refund.id };
  }

  async function makeCommission(programId, orderId, cents, status, payoutId = null) {
    const { rows: [comm] } = await pool.query(
      `INSERT INTO affiliate_commissions
           (order_id, affiliate_program_id, product_id, commission_cents, commission_rate,
            product_sale_amount_cents, status, payout_id)
         VALUES ($1, $2, $3, $4, 10, 10000, $5, $6)
         RETURNING id`,
      [orderId, programId, productId, cents, status, payoutId]
    );
    return comm.id;
  }

  async function makeAttribution(referredUserId) {
    const { rows: [row] } = await pool.query(
      `INSERT INTO affiliate_referral_attributions
           (referral_link_id, affiliate_program_id, referrer_id, referred_user_id, status)
         VALUES ($1, $2, $3, $4, 'pending')
         RETURNING id`,
      [linkId, program.id, owner.id, referredUserId]
    );
    return row.id;
  }

  beforeAll(async () => {
    // G15-A1 (D-898): enrollment needs an admin-configured rate;
    // seed the payable types' rates before any makeProgram runs.
    await pool.query(
      `INSERT INTO affiliate_program_rate_configs (program_type, commission_rate) VALUES ('custom', 5), ('home_depot', 7.5)
       ON CONFLICT (program_type) DO UPDATE SET commission_rate = EXCLUDED.commission_rate`
    );
    owner = await makeUser();
    stranger = await makeUser();
    admin = await makeUser('admin');
    program = await makeProgram(owner.id);
    const { rows: [prod] } = await pool.query(
      `INSERT INTO marketplace_products(name, affiliate_url, source) VALUES ($1, $2, $3) RETURNING id`,
      [`Synthetic product ${tag}`, 'https://example.test/widget', 'internal']
    );
    productId = prod.id;

    // A failed payout, emptied by a refund void.
    const { rows: [payout] } = await pool.query(
      `INSERT INTO affiliate_payouts
           (affiliate_program_id, period_start, period_end, total_commission_cents,
            commission_count, status, failed_reason)
         VALUES ($1, '2026-09-01', '2026-10-01', 0, 0, 'failed', 'all_commissions_voided_by_refund')
         RETURNING id`,
      [program.id]
    );

    // Refund-voided commission: the refund is the event, dated 2026-11-02.
    const refunded = await makeOrderWithRefund({ refundAt: new Date('2026-11-02T10:00:00Z') });
    await makeCommission(program.id, refunded.orderId, 500, 'void', payout.id);

    // Duplicate void: no refund on the order, so no event time exists.
    const plain = await makeOrderWithRefund({ refunded: false });
    await makeCommission(program.id, plain.orderId, 300, 'void', null);

    // Reversed attribution + decided correction request (both "now").
    const linkRes = makeRes();
    await createReferralLink(
      { user: { id: owner.id }, params: { programId: program.id }, body: { label: 'adj-2026' } },
      linkRes
    );
    expect(linkRes.statusCode).toBe(201);
    linkId = linkRes.body.data.id;
    const referredA = await makeUser();
    const referredB = await makeUser();
    attributionReversedId = await makeAttribution(referredA.id);
    attributionCorrectedId = await makeAttribution(referredB.id);

    const revRes = makeRes();
    await reverseReferralAttribution(
      { user: { id: owner.id }, params: { programId: program.id, attributionId: attributionReversedId }, body: { reason: 'Fraud review' } },
      revRes
    );
    expect(revRes.statusCode).toBe(200);

    const corrRes = makeRes();
    await createCorrectionRequest(
      { user: { id: owner.id }, params: { programId: program.id, attributionId: attributionCorrectedId }, body: { requestedAction: 'reverse', reason: 'Wrong link' } },
      corrRes
    );
    expect(corrRes.statusCode).toBe(201);
    const decRes = makeRes();
    await decideCorrectionRequest(
      { user: { id: admin.id }, params: { requestId: corrRes.body.data.id }, body: { decision: 'approved', note: 'Upheld' } },
      decRes
    );
    expect(decRes.statusCode).toBe(200);
  }, 120000);

  afterAll(async () => {
    // Fixture users are left in place: deleting any user from this DB fails
    // with "referential integrity query ... gave unexpected result" (the
    // no-delete RULE on oxsteed_credit_partner_funding_records; see
    // affiliateProgramEnrollment.db.test.js). Only the owned rows are
    // removed; each is tied to a unique synthetic user, so nothing leaks
    // into other suites.
    await pool.query(`DELETE FROM affiliate_referral_correction_requests WHERE affiliate_program_id = $1`, [program.id]);
    await pool.query(`DELETE FROM affiliate_referral_attributions WHERE affiliate_program_id = $1`, [program.id]);
    await pool.query(`DELETE FROM affiliate_referral_links WHERE affiliate_program_id = $1`, [program.id]);
    await pool.query(`DELETE FROM affiliate_commissions WHERE affiliate_program_id = $1`, [program.id]);
    await pool.query(`DELETE FROM affiliate_payouts WHERE affiliate_program_id = $1`, [program.id]);
    await pool.query(`DELETE FROM marketplace_transaction_refunds WHERE order_id IN (SELECT id FROM marketplace_orders WHERE customer_id = $1)`, [owner.id]);
    await pool.query(`DELETE FROM marketplace_transactions WHERE order_id IN (SELECT id FROM marketplace_orders WHERE customer_id = $1)`, [owner.id]);
    await pool.query(`DELETE FROM marketplace_orders WHERE customer_id = $1`, [owner.id]);
    await pool.query(`DELETE FROM marketplace_products WHERE id = $1`, [productId]);
    await pool.query(`DELETE FROM affiliate_programs WHERE id = $1`, [program.id]);
  });

  test('767: history unions all four stored sources; the duplicate void sorts last with no time', async () => {
    const res = makeRes();
    await listAdjustments(
      { user: { id: owner.id }, params: { programId: program.id }, query: {} },
      res
    );
    expect(res.statusCode).toBe(200);
    // 2 refund/duplicate voids + 1 payout failure + 2 reversals (the
    // owner-reversed attribution AND the attribution the approved
    // correction reversed) + 1 correction decision.
    expect(res.body.pagination.total).toBe(6);
    const kinds = res.body.data.map((e) => e.kind);
    expect(kinds).toEqual(expect.arrayContaining([
      'commission_voided', 'payout_failed', 'attribution_reversed', 'correction_decided',
    ]));
    expect(kinds.filter((k) => k === 'commission_voided')).toHaveLength(2);
    expect(kinds.filter((k) => k === 'attribution_reversed')).toHaveLength(2);
    // The duplicate void carries no event time and sorts last.
    const last = res.body.data[res.body.data.length - 1];
    expect(last.kind).toBe('commission_voided');
    expect(last.occurred_at).toBeNull();
    expect(last.reason_code).toBe('duplicate_voided');
    expect(last.amount_cents).toBe(-300);
    expect(last.before_cents).toBe(300);
    expect(last.after_cents).toBe(0);
  });

  test('767: refund void carries the signed delta and the refund time, never double-counted', async () => {
    const res = makeRes();
    await listAdjustments(
      { user: { id: owner.id }, params: { programId: program.id }, query: { kind: 'commission_voided' } },
      res
    );
    expect(res.statusCode).toBe(200);
    expect(res.body.pagination.total).toBe(2);
    const refundVoid = res.body.data.find((e) => e.reason_code === 'order_refunded');
    expect(refundVoid).toBeTruthy();
    expect(refundVoid.amount_cents).toBe(-500);
    expect(refundVoid.before_cents).toBe(500);
    expect(refundVoid.after_cents).toBe(0);
    // The refund's created_at is a wall-clock TIMESTAMP, so the exact UTC
    // instant depends on the session timezone; the date is the stable fact.
    expect(new Date(refundVoid.occurred_at).toISOString().slice(0, 10)).toBe('2026-11-02');
    expect(refundVoid.actor_name).toBe('Synthetic');
    expect(refundVoid.payout_id).toBeTruthy();
    // The payout failure is its own entry with no money amount: the void
    // already carries the delta, so the failure must not repeat it.
    const failed = makeRes();
    await listAdjustments(
      { user: { id: owner.id }, params: { programId: program.id }, query: { kind: 'payout_failed' } },
      failed
    );
    expect(failed.body.pagination.total).toBe(1);
    expect(failed.body.data[0].amount_cents).toBeNull();
    expect(failed.body.data[0].reason_code).toBe('all_commissions_voided_by_refund');
  });

  test('767: reversal and correction decision render as stored, with no money amount', async () => {
    const res = makeRes();
    await listAdjustments(
      { user: { id: owner.id }, params: { programId: program.id }, query: {} },
      res
    );
    const reversed = res.body.data.find((e) => e.attribution_id === String(attributionReversedId));
    expect(reversed.kind).toBe('attribution_reversed');
    expect(reversed.reason_text).toBe('Fraud review');
    expect(reversed.amount_cents).toBeNull();
    expect(reversed.attribution_id).toBe(String(attributionReversedId));
    expect(reversed.actor_name).toBe('Synthetic');

    const decided = res.body.data.find((e) => e.kind === 'correction_decided');
    expect(decided.outcome).toBe('approved');
    expect(decided.reason_text).toBe('Upheld');
    expect(decided.amount_cents).toBeNull();
    expect(decided.attribution_id).toBe(String(attributionCorrectedId));
    expect(decided.actor_name).toBe('Synthetic');
  });

  test('767: kind filter narrows; bad kind is 400; stranger gets 404', async () => {
    const bad = makeRes();
    await listAdjustments(
      { user: { id: owner.id }, params: { programId: program.id }, query: { kind: 'bogus' } },
      bad
    );
    expect(bad.statusCode).toBe(400);

    const strangerRes = makeRes();
    await listAdjustments(
      { user: { id: stranger.id }, params: { programId: program.id }, query: {} },
      strangerRes
    );
    expect(strangerRes.statusCode).toBe(404);
  });
});
