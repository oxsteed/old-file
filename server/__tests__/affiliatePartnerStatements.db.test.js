'use strict';

// Group 15 Slice 6d checkpoint 1 (D-828..D-829): partner statement archive
// (766) and payment status (768) — real-database execution tests.
//
// Verify-first: statement_snapshots and the Group 14 archive surfaces are
// credit statements and never touch affiliates, so the partner's statement
// record is the affiliate_payouts row (migration 131): period, total,
// count, status, payout reference, method, failed reason, sent/received
// dates. The archive lists those rows per program (paginated, filterable)
// and the detail carries the payout's commissions plus a pro-rate note
// when the payout total sits below the stored commission sum (Q2 partial
// refunds keep the stored cents and pro-rate the payout total).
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
  listStatements,
  getStatementDetail,
} = require('../controllers/affiliatePayoutsController');
const { PARTNER_PROGRAM_TERMS_VERSION } = require('../services/affiliateProgramReadiness');

test('affiliate partner statements DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('partner statement archive and payment status against the real database', () => {
  const tag = crypto.randomBytes(8).toString('hex');
  let owner;
  let stranger;
  let program;
  let productId;
  let completedPayoutId;
  let failedPayoutId;
  let pendingPayoutId;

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
    const label = `affstmt-${tag}-${id.slice(0, 8)}`;
    const { rows: [u] } = await pool.query(
      `INSERT INTO users(id, email, password_hash, first_name, last_name, role, email_verified, is_active,
         w9_completed, didit_status, didit_verified_at, referral_code)
       VALUES ($1, $2, 'synthetic-fixture', 'Synthetic', 'Stmt', $3, true, true,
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

  async function makePayout(programId, fields) {
    const { rows: [row] } = await pool.query(
      `INSERT INTO affiliate_payouts
           (affiliate_program_id, period_start, period_end, total_commission_cents,
            commission_count, payout_method, payout_reference, status, failed_reason,
            sent_at, received_at, processor_fee_cents)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         RETURNING id`,
      [
        programId,
        fields.periodStart,
        fields.periodEnd,
        fields.total,
        fields.count,
        fields.method || 'stripe_direct',
        fields.reference || null,
        fields.status,
        fields.failedReason || null,
        fields.sentAt || null,
        fields.receivedAt || null,
        fields.fee || 0,
      ]
    );
    return row.id;
  }

  async function makeCommission(programId, payoutId, cents, status = 'confirmed') {
    const { rows: [order] } = await pool.query(
      `INSERT INTO marketplace_orders(customer_id, total_cents, subtotal_cents, status)
       VALUES ($1, 10000, 10000, 'paid') RETURNING id`,
      [owner.id]
    );
    const { rows: [comm] } = await pool.query(
      `INSERT INTO affiliate_commissions
           (order_id, affiliate_program_id, product_id, commission_cents, commission_rate,
            product_sale_amount_cents, status, payout_id)
         VALUES ($1, $2, $3, $4, 10, 10000, $5, $6)
         RETURNING id`,
      [order.id, programId, productId, cents, status, payoutId]
    );
    return comm.id;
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
    program = await makeProgram(owner.id);
    const { rows: [prod] } = await pool.query(
      `INSERT INTO marketplace_products(name, affiliate_url, source) VALUES ($1, $2, $3) RETURNING id`,
      [`Synthetic product ${tag}`, 'https://example.test/widget', 'internal']
    );
    productId = prod.id;

    // Completed statement: two confirmed commissions, totals agree.
    completedPayoutId = await makePayout(program.id, {
      periodStart: '2026-10-01', periodEnd: '2026-11-01', total: 1500, count: 2,
      status: 'completed', reference: 'po_123', sentAt: '2026-11-05T10:00:00Z',
      receivedAt: '2026-11-06T10:00:00Z',
    });
    await makeCommission(program.id, completedPayoutId, 1000, 'paid');
    await makeCommission(program.id, completedPayoutId, 500, 'paid');

    // Failed statement: payout total pro-rated below the stored sum, one
    // commission voided by a refund, failure reason stored on the row.
    failedPayoutId = await makePayout(program.id, {
      periodStart: '2026-09-01', periodEnd: '2026-10-01', total: 800, count: 2,
      status: 'failed', failedReason: 'all_commissions_voided_by_refund',
    });
    await makeCommission(program.id, failedPayoutId, 500, 'confirmed');
    await makeCommission(program.id, failedPayoutId, 500, 'confirmed');
    await makeCommission(program.id, failedPayoutId, 300, 'void');

    // Pending statement with no commissions yet.
    pendingPayoutId = await makePayout(program.id, {
      periodStart: '2026-11-01', periodEnd: '2026-12-01', total: 0, count: 0,
      status: 'pending',
    });
  }, 120000);

  afterAll(async () => {
    // Fixture users are left in place: deleting any user from this DB fails
    // with "referential integrity query ... gave unexpected result" (the
    // no-delete RULE on oxsteed_credit_partner_funding_records; see
    // affiliateProgramEnrollment.db.test.js). Only the owned rows are
    // removed; each is tied to a unique synthetic user, so nothing leaks
    // into other suites.
    await pool.query(`DELETE FROM affiliate_commissions WHERE affiliate_program_id = $1`, [program.id]);
    await pool.query(`DELETE FROM affiliate_payouts WHERE affiliate_program_id = $1`, [program.id]);
    await pool.query(`DELETE FROM marketplace_orders WHERE customer_id = $1`, [owner.id]);
    await pool.query(`DELETE FROM marketplace_products WHERE id = $1`, [productId]);
    await pool.query(`DELETE FROM affiliate_programs WHERE id = $1`, [program.id]);
  });

  test('766: owner lists statements newest period first with pagination totals', async () => {
    const res = makeRes();
    await listStatements(
      { user: { id: owner.id }, params: { programId: program.id }, query: {} },
      res
    );
    expect(res.statusCode).toBe(200);
    expect(res.body.pagination.total).toBe(3);
    expect(res.body.data).toHaveLength(3);
    expect(res.body.data[0].id).toBe(String(pendingPayoutId));
    expect(res.body.data[1].id).toBe(String(completedPayoutId));
    expect(res.body.data[2].id).toBe(String(failedPayoutId));
    for (const row of res.body.data) {
      expect(row.affiliate_program_id).toBe(String(program.id));
      expect(typeof row.payable_cents).toBe('number');
    }
    expect(res.body.data[1].payable_cents).toBe(1500);
  });

  test('766: status filter narrows the archive; bad status is 400; stranger gets 404', async () => {
    const failed = makeRes();
    await listStatements(
      { user: { id: owner.id }, params: { programId: program.id }, query: { status: 'failed' } },
      failed
    );
    expect(failed.statusCode).toBe(200);
    expect(failed.body.pagination.total).toBe(1);
    expect(failed.body.data[0].id).toBe(String(failedPayoutId));

    const bad = makeRes();
    await listStatements(
      { user: { id: owner.id }, params: { programId: program.id }, query: { status: 'bogus' } },
      bad
    );
    expect(bad.statusCode).toBe(400);

    const strangerRes = makeRes();
    await listStatements(
      { user: { id: stranger.id }, params: { programId: program.id }, query: {} },
      strangerRes
    );
    expect(strangerRes.statusCode).toBe(404);

    const page = makeRes();
    await listStatements(
      { user: { id: owner.id }, params: { programId: program.id }, query: { limit: 1, offset: 1 } },
      page
    );
    expect(page.statusCode).toBe(200);
    expect(page.body.data).toHaveLength(1);
    expect(page.body.data[0].id).toBe(String(completedPayoutId));
    expect(page.body.pagination.total).toBe(3);
  });

  test('766: detail carries the payout, its commissions, and the payable figure', async () => {
    const res = makeRes();
    await getStatementDetail(
      { user: { id: owner.id }, params: { programId: program.id, payoutId: completedPayoutId }, query: {} },
      res
    );
    expect(res.statusCode).toBe(200);
    expect(res.body.data.statement.id).toBe(String(completedPayoutId));
    expect(res.body.data.statement.payout_reference).toBe('po_123');
    expect(res.body.data.statement.payable_cents).toBe(1500);
    expect(res.body.data.statement.sent_at).toBeTruthy();
    expect(res.body.data.statement.received_at).toBeTruthy();
    expect(res.body.data.commissions).toHaveLength(2);
    expect(res.body.data.commissionPagination.total).toBe(2);
    expect(res.body.data.storedCommissionCents).toBe(1500);
    expect(res.body.data.prorated).toBe(false);
    expect(res.body.data.proratedCents).toBe(0);
    expect(res.body.data.voidedCount).toBe(0);
    for (const row of res.body.data.commissions) {
      expect(row.product_name).toBeTruthy();
    }
  });

  test('766: pro-rate is surfaced, not hidden — payout total below the stored sum', async () => {
    const res = makeRes();
    await getStatementDetail(
      { user: { id: owner.id }, params: { programId: program.id, payoutId: failedPayoutId }, query: {} },
      res
    );
    expect(res.statusCode).toBe(200);
    // Stored non-void sum is 500 + 500 = 1000; the payout total is 800.
    expect(res.body.data.storedCommissionCents).toBe(1000);
    expect(res.body.data.prorated).toBe(true);
    expect(res.body.data.proratedCents).toBe(200);
    // The voided 300 is counted apart and never feeds the pro-rate math.
    expect(res.body.data.voidedCents).toBe(300);
    expect(res.body.data.voidedCount).toBe(1);
    expect(res.body.data.commissions).toHaveLength(3);
  });

  test('768: failed reason is surfaced on the row, and detail is owner-scoped', async () => {
    const list = makeRes();
    await listStatements(
      { user: { id: owner.id }, params: { programId: program.id }, query: { status: 'failed' } },
      list
    );
    expect(list.body.data[0].failed_reason).toBe('all_commissions_voided_by_refund');
    expect(list.body.data[0].status).toBe('failed');

    const detail = makeRes();
    await getStatementDetail(
      { user: { id: owner.id }, params: { programId: program.id, payoutId: failedPayoutId }, query: {} },
      detail
    );
    expect(detail.body.data.statement.failed_reason).toBe('all_commissions_voided_by_refund');

    const strangerRes = makeRes();
    await getStatementDetail(
      { user: { id: stranger.id }, params: { programId: program.id, payoutId: failedPayoutId }, query: {} },
      strangerRes
    );
    expect(strangerRes.statusCode).toBe(404);

    const missing = makeRes();
    await getStatementDetail(
      { user: { id: owner.id }, params: { programId: program.id, payoutId: 999999999 }, query: {} },
      missing
    );
    expect(missing.statusCode).toBe(404);
  });
});
