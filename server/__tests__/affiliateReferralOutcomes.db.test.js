'use strict';

// Group 15 Slice 6c checkpoint 1 (D-823..D-824): referral outcomes
// (761) and pending attribution status (762) — real-database execution
// tests. A pending attribution converts when the referred helper earns
// their first affiliate commission; the nightly commission batch runs
// the sweep, so a conversion is recorded once, the night the earning
// appears. Pending rows carry their age and never read as paid or
// payable; "earned" is commissions earned BY referred helpers, never
// money owed to the owner.
//
// Explicit opt-in to the shared disposable synthetic database; never load
// .env. Controllers are invoked directly (no HTTP, no capability
// middleware), the same pattern as affiliateReferralLinks.db.test.js.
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
  listReferralAttributions,
  getReferralLinkOutcomes,
} = require('../controllers/affiliatePayoutsController');
const {
  convertReferralAttributions,
  referralPerformance,
} = require('../services/affiliateReferralLinks');
const { runAffiliateCommissionBatch } = require('../jobs/affiliateCommissionBatch');
const { PARTNER_PROGRAM_TERMS_VERSION } = require('../services/affiliateProgramReadiness');

test('affiliate referral outcomes DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('referral outcomes and pending status against the real database', () => {
  const tag = crypto.randomBytes(8).toString('hex');
  let owner;
  let stranger;
  let program;
  let link;
  let referredA;
  let referredB;
  let referredC;
  let referredAProgramId;
  let referredBProgramId;
  let productId;
  let attributionAId;
  let attributionBId;
  let attributionCId;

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
    const label = `affrefout-${tag}-${id.slice(0, 8)}`;
    const { rows: [u] } = await pool.query(
      `INSERT INTO users(id, email, password_hash, first_name, last_name, role, email_verified, is_active,
         w9_completed, didit_status, didit_verified_at, referral_code)
       VALUES ($1, $2, 'synthetic-fixture', 'Synthetic', 'Refout', $3, true, true,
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

  async function makeLink(userId, programId, label) {
    const res = makeRes();
    await createReferralLink(
      { user: { id: userId }, params: { programId }, body: { label } },
      res
    );
    expect(res.statusCode).toBe(201);
    return res.body.data;
  }

  async function makeAttribution(referredUserId) {
    const { rows: [row] } = await pool.query(
      `INSERT INTO affiliate_referral_attributions
           (referral_link_id, affiliate_program_id, referrer_id, referred_user_id, status)
         VALUES ($1, $2, $3, $4, 'pending')
         RETURNING id`,
      [link.id, program.id, owner.id, referredUserId]
    );
    return row.id;
  }

  async function makeReferredProgram(userId) {
    const { rows: [prog] } = await pool.query(
      `INSERT INTO affiliate_programs(helper_id, program_type, commission_rate, status)
       VALUES ($1, 'custom', 10, 'active') RETURNING id`,
      [userId]
    );
    return prog.id;
  }

  async function makeCommission(programId, cents = 1000, status = 'pending') {
    const { rows: [order] } = await pool.query(
      `INSERT INTO marketplace_orders(customer_id, total_cents, subtotal_cents, status)
       VALUES ($1, 10000, 10000, 'paid') RETURNING id`,
      [owner.id]
    );
    const { rows: [comm] } = await pool.query(
      `INSERT INTO affiliate_commissions
           (order_id, affiliate_program_id, product_id, commission_cents, commission_rate,
            product_sale_amount_cents, status)
         VALUES ($1, $2, $3, $4, 10, 10000, $5)
         RETURNING id`,
      [order.id, programId, productId, cents, status]
    );
    return { orderId: order.id, commissionId: comm.id };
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
    referredA = await makeUser();
    referredB = await makeUser();
    referredC = await makeUser();
    program = await makeProgram(owner.id);
    link = await makeLink(owner.id, program.id, 'outcomes-2026');
    attributionAId = await makeAttribution(referredA.id);
    attributionBId = await makeAttribution(referredB.id);
    attributionCId = await makeAttribution(referredC.id);
    referredAProgramId = await makeReferredProgram(referredA.id);
    const { rows: [prod] } = await pool.query(
      `INSERT INTO marketplace_products(name, affiliate_url, source) VALUES ($1, $2, $3) RETURNING id`,
      [`Synthetic product ${tag}`, 'https://example.test/widget', 'internal']
    );
    productId = prod.id;
  }, 120000);

  afterAll(async () => {
    // Fixture users are left in place: deleting any user from this DB fails
    // with "referential integrity query ... gave unexpected result" (the
    // no-delete RULE on oxsteed_credit_partner_funding_records; see
    // affiliateProgramEnrollment.db.test.js). Only the owned rows are
    // removed; each is tied to a unique synthetic user, so nothing leaks
    // into other suites.
    await pool.query(
      `DELETE FROM affiliate_commissions
        WHERE affiliate_program_id = $1 OR product_id = $2`,
      [referredAProgramId, productId]
    );
    await pool.query(`DELETE FROM marketplace_orders WHERE customer_id = $1`, [owner.id]);
    await pool.query(`DELETE FROM marketplace_products WHERE id = $1`, [productId]);
    await pool.query(`DELETE FROM affiliate_referral_attributions WHERE id IN ($1, $2, $3)`, [attributionAId, attributionBId, attributionCId]);
    await pool.query(`DELETE FROM affiliate_referral_links WHERE id = $1`, [link.id]);
    await pool.query(`DELETE FROM affiliate_programs WHERE id IN ($1, $2, $3)`, [program.id, referredAProgramId, referredBProgramId]);
  });

  test('762: owner lists attributions with status, referred name, and age; pending never reads as paid', async () => {
    const res = makeRes();
    await listReferralAttributions(
      { user: { id: owner.id }, params: { programId: program.id }, query: {} },
      res
    );
    expect(res.statusCode).toBe(200);
    expect(res.body.data).toHaveLength(3);
    for (const row of res.body.data) {
      expect(row.status).toBe('pending');
      expect(row.referredFirstName).toBe('Synthetic');
      expect(typeof row.ageDays).toBe('number');
      expect(row.ageDays).toBeGreaterThanOrEqual(0);
      // A pending row carries no commission and no payable figure.
      expect(row.firstCommissionId).toBeNull();
      expect(row.firstCommissionCents).toBeNull();
      expect(row.convertedAt).toBeNull();
    }
  });

  test('762: status filter narrows the list; a stranger gets the same 404 as a missing program; bad status is 400', async () => {
    const pending = makeRes();
    await listReferralAttributions(
      { user: { id: owner.id }, params: { programId: program.id }, query: { status: 'pending' } },
      pending
    );
    expect(pending.statusCode).toBe(200);
    expect(pending.body.data).toHaveLength(3);

    const confirmed = makeRes();
    await listReferralAttributions(
      { user: { id: owner.id }, params: { programId: program.id }, query: { status: 'confirmed' } },
      confirmed
    );
    expect(confirmed.statusCode).toBe(200);
    expect(confirmed.body.data).toHaveLength(0);

    const strangerRes = makeRes();
    await listReferralAttributions(
      { user: { id: stranger.id }, params: { programId: program.id }, query: {} },
      strangerRes
    );
    expect(strangerRes.statusCode).toBe(404);

    const bad = makeRes();
    await listReferralAttributions(
      { user: { id: owner.id }, params: { programId: program.id }, query: { status: 'paid' } },
      bad
    );
    expect(bad.statusCode).toBe(400);
  });

  test('761: per-link outcomes show counts and zero earned while everything is pending', async () => {
    const res = makeRes();
    await getReferralLinkOutcomes(
      { user: { id: owner.id }, params: { programId: program.id, linkId: link.id } },
      res
    );
    expect(res.statusCode).toBe(200);
    expect(res.body.data.link.id).toBe(String(link.id));
    expect(res.body.data.counts).toMatchObject({ pending: 3, confirmed: 0, reversed: 0, total: 3 });
    expect(res.body.data.earnedCents).toBe(0);
    expect(res.body.data.attributions).toHaveLength(3);
  });

  test('761: the sweep leaves pending rows alone until the referred helper earns; a void commission never converts', async () => {
    // Referred B earns only a void commission: no conversion. The
    // assertion is per-attribution, not a global sweep count: the sweep
    // converts every pending attribution in the shared DB, so a parallel
    // suite's rows can make the count nonzero.
    referredBProgramId = await makeReferredProgram(referredB.id);
    await makeCommission(referredBProgramId, 500, 'void');
    await convertReferralAttributions(pool);
    const { rows: [b] } = await pool.query(
      'SELECT status FROM affiliate_referral_attributions WHERE id = $1',
      [attributionBId]
    );
    expect(b.status).toBe('pending');
  });

  test('761: the sweep converts the referred helper on their first real commission, idempotently', async () => {
    const first = await makeCommission(referredAProgramId, 1000, 'pending');
    const second = await makeCommission(referredAProgramId, 2500, 'pending');
    const converted = await convertReferralAttributions(pool);
    expect(converted).toBeGreaterThanOrEqual(1);
    const { rows: [a] } = await pool.query(
      'SELECT status, converted_at, first_commission_id FROM affiliate_referral_attributions WHERE id = $1',
      [attributionAId]
    );
    expect(a.status).toBe('confirmed');
    expect(a.converted_at).not.toBeNull();
    // The earliest commission is the conversion event, not the largest.
    expect(String(a.first_commission_id)).toBe(String(first.commissionId));
    expect(String(a.first_commission_id)).not.toBe(String(second.commissionId));
    // A second sweep leaves this attribution exactly as it was: the
    // conversion is recorded once. (No global count assertion: the sweep
    // is shared-DB-wide, so a parallel suite's rows can convert.)
    await convertReferralAttributions(pool);
    const { rows: [aAgain] } = await pool.query(
      'SELECT status, converted_at, first_commission_id FROM affiliate_referral_attributions WHERE id = $1',
      [attributionAId]
    );
    expect(aAgain.status).toBe('confirmed');
    expect(String(aAgain.first_commission_id)).toBe(String(a.first_commission_id));
    expect(new Date(aAgain.converted_at).getTime()).toBe(new Date(a.converted_at).getTime());
    // The outcomes list now shows the first commission cents, not a payable.
    const res = makeRes();
    await listReferralAttributions(
      { user: { id: owner.id }, params: { programId: program.id }, query: { status: 'confirmed' } },
      res
    );
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].firstCommissionCents).toBe(1000);
  });

  test('765: performance is derived on read: confirmed recruits contribute earnings, pending and void do not', async () => {
    const performance = await referralPerformance(pool, program.id);
    expect(performance.links).toHaveLength(1);
    const row = performance.links[0];
    expect(row).toMatchObject({ signups: 3, pending: 2, confirmed: 1, reversed: 0 });
    // Referred A earned 1000 + 2500 across two commissions; B's void
    // commission contributes nothing; C has earned nothing.
    expect(row.earnedCents).toBe(3500);
    expect(performance.totals).toMatchObject({
      links: 1, signups: 3, pending: 2, confirmed: 1, reversed: 0, earnedCents: 3500,
    });
  });

  test('761: the nightly commission batch converts a pending attribution when it creates the referred helper’s commission', async () => {
    // Referred C has no program commission yet. Give them a program and
    // a paid order through the batch's own path (affiliate URL product,
    // cart owned by the referred helper), then run the batch.
    const referredCProgramId = await makeReferredProgram(referredC.id);
    const { rows: [cart] } = await pool.query(
      'INSERT INTO shopping_carts(helper_id) VALUES ($1) RETURNING id',
      [referredC.id]
    );
    const { rows: [order] } = await pool.query(
      `INSERT INTO marketplace_orders(customer_id, total_cents, subtotal_cents, status, completed_at, cart_id)
       VALUES ($1, 20000, 20000, 'paid', NOW(), $2) RETURNING id`,
      [owner.id, cart.id]
    );
    await pool.query(
      `INSERT INTO marketplace_order_items(order_id, product_id, quantity, unit_price_cents, total_price_cents, affiliate_helper_id, affiliate_program_id, fulfilled_quantity)
       VALUES ($1, $2, 1, 20000, 20000, $3, $4, 1)`,
      [order.id, productId, referredC.id, referredCProgramId]
    );
    await runAffiliateCommissionBatch();
    const { rows: [comm] } = await pool.query(
      `SELECT id, commission_cents FROM affiliate_commissions
        WHERE affiliate_program_id = $1 AND order_id = $2 AND status <> 'void'`,
      [referredCProgramId, order.id]
    );
    expect(comm).toBeDefined();
    expect(Number(comm.commission_cents)).toBe(2000);
    const { rows: [c] } = await pool.query(
      'SELECT status, first_commission_id FROM affiliate_referral_attributions WHERE id = $1',
      [attributionCId]
    );
    expect(c.status).toBe('confirmed');
    expect(String(c.first_commission_id)).toBe(String(comm.id));
    // Cleanup for this test's extra rows (afterAll handles the rest).
    await pool.query(`DELETE FROM affiliate_commissions WHERE id = $1`, [comm.id]);
    await pool.query(`DELETE FROM marketplace_order_items WHERE order_id = $1`, [order.id]);
    await pool.query(`DELETE FROM marketplace_orders WHERE id = $1`, [order.id]);
    await pool.query(`DELETE FROM shopping_carts WHERE id = $1`, [cart.id]);
    await pool.query(`DELETE FROM affiliate_programs WHERE id = $1`, [referredCProgramId]);
  });
});
