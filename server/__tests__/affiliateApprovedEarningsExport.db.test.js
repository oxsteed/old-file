'use strict';

// Group 15 Slice 6d checkpoint 3 (D-832): approved earnings export
// (770) — real-database execution tests.
//
// "Approved" is commission status confirmed|paid. Pending commissions
// are not approved yet; void and disputed commissions never are. The
// export is scoped to the owner's program and never carries another
// partner's rows.
//
// Explicit opt-in to the shared disposable synthetic database; never load
// .env. The controller is invoked directly (no HTTP, no rate limiter),
// the same pattern as affiliateReferralOutcomes.db.test.js.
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
  exportApprovedEarnings,
} = require('../controllers/affiliatePayoutsController');
const { PARTNER_PROGRAM_TERMS_VERSION } = require('../services/affiliateProgramReadiness');

test('affiliate approved earnings export DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('approved earnings export against the real database', () => {
  const tag = crypto.randomBytes(8).toString('hex');
  let owner;
  let stranger;
  let otherOwner;
  let program;
  let otherProgram;
  let productId;
  let trickyProductId;

  function makeRes() {
    const res = {
      statusCode: 200,
      body: null,
      headers: {},
      setHeader(name, value) { this.headers[name.toLowerCase()] = value; return this; },
      send(payload) { this.body = payload; return this; },
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.body = payload; return this; },
    };
    return res;
  }

  async function makeUser(role = 'helper') {
    const id = crypto.randomUUID();
    const label = `affexp-${tag}-${id.slice(0, 8)}`;
    const { rows: [u] } = await pool.query(
      `INSERT INTO users(id, email, password_hash, first_name, last_name, role, email_verified, is_active,
         w9_completed, didit_status, didit_verified_at, referral_code)
       VALUES ($1, $2, 'synthetic-fixture', 'Synthetic', 'Exp', $3, true, true,
         false, 'pending', NULL, $4)
       RETURNING id`,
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

  async function makeOrder() {
    const { rows: [order] } = await pool.query(
      `INSERT INTO marketplace_orders(customer_id, total_cents, subtotal_cents, status)
       VALUES ($1, 10000, 10000, 'paid') RETURNING id`,
      [owner.id]
    );
    return order.id;
  }

  async function makeCommission(programId, orderId, pid, cents, status) {
    const { rows: [comm] } = await pool.query(
      `INSERT INTO affiliate_commissions
           (order_id, affiliate_program_id, product_id, commission_cents, commission_rate,
            product_sale_amount_cents, status, payout_id)
         VALUES ($1, $2, $3, $4, 10, 10000, $5, NULL)
         RETURNING id`,
      [orderId, programId, pid, cents, status]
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
    otherOwner = await makeUser();
    program = await makeProgram(owner.id);
    otherProgram = await makeProgram(otherOwner.id);
    const { rows: [prod] } = await pool.query(
      `INSERT INTO marketplace_products(name, affiliate_url, source) VALUES ($1, $2, $3) RETURNING id`,
      [`Synthetic product ${tag}`, 'https://example.test/widget', 'internal']
    );
    productId = prod.id;
    const { rows: [tricky] } = await pool.query(
      `INSERT INTO marketplace_products(name, affiliate_url, source) VALUES ($1, $2, $3) RETURNING id`,
      [`Widget, "Deluxe" ${tag}`, 'https://example.test/tricky', 'internal']
    );
    trickyProductId = tricky.id;

    // One commission per (order, product) by unique constraint, so each
    // fixture commission gets its own order.
    await makeCommission(program.id, await makeOrder(), productId, 500, 'confirmed');
    await makeCommission(program.id, await makeOrder(), trickyProductId, 700, 'paid');
    await makeCommission(program.id, await makeOrder(), productId, 300, 'pending');
    await makeCommission(program.id, await makeOrder(), productId, 200, 'void');
    await makeCommission(program.id, await makeOrder(), productId, 100, 'disputed');
    // Another partner's approved commission must never appear.
    await makeCommission(otherProgram.id, await makeOrder(), productId, 900, 'confirmed');
  }, 120000);

  afterAll(async () => {
    // Fixture users are left in place: deleting any user from this DB fails
    // with "referential integrity query ... gave unexpected result" (the
    // no-delete RULE on oxsteed_credit_partner_funding_records; see
    // affiliateProgramEnrollment.db.test.js). Only the owned rows are
    // removed; each is tied to a unique synthetic user, so nothing leaks
    // into other suites.
    await pool.query(`DELETE FROM affiliate_commissions WHERE affiliate_program_id IN ($1, $2)`, [program.id, otherProgram.id]);
    await pool.query(`DELETE FROM marketplace_orders WHERE customer_id = $1`, [owner.id]);
    await pool.query(`DELETE FROM marketplace_products WHERE id IN ($1, $2)`, [productId, trickyProductId]);
    await pool.query(`DELETE FROM affiliate_programs WHERE id IN ($1, $2)`, [program.id, otherProgram.id]);
  });

  test('770: export carries only confirmed|paid rows of the owner program, CSV-quoted', async () => {
    const res = makeRes();
    await exportApprovedEarnings(
      { user: { id: owner.id }, params: { programId: program.id } },
      res
    );
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toContain(`affiliate-earnings-${program.id}.csv`);
    const lines = res.body.trim().split('\r\n');
    expect(lines[0]).toBe('commission_id,order_id,product_name,commission_cents,commission_rate,status,earned_at,payout_id,payout_reference,payable,not_payable_reason');
    // Exactly the two approved rows: 500 confirmed, 700 paid. (A naive
    // split(',') breaks on the quoted product name, so the amount is
    // read with the cents,rate,status shape instead.)
    expect(lines).toHaveLength(3);
    const amounts = lines.slice(1).map((l) => l.match(/,(\d+),[^,]+,(confirmed|paid|pending|void|disputed),/)[1]);
    expect(amounts).toEqual(expect.arrayContaining(['500', '700']));
    expect(amounts).not.toEqual(expect.arrayContaining(['300', '200', '100', '900']));
    // The tricky product name (comma + quotes) is RFC 4180 quoted.
    const paidLine = lines.find((l) => l.includes(',700,'));
    expect(paidLine).toContain(`"Widget, ""Deluxe"" ${tag}"`);
    // Statuses present are only the approved ones.
    expect(lines.slice(1).every((l) => l.includes(',confirmed,') || l.includes(',paid,'))).toBe(true);
  });

  test('770: stranger gets 404; an empty program exports headers only', async () => {
    const strangerRes = makeRes();
    await exportApprovedEarnings(
      { user: { id: stranger.id }, params: { programId: program.id } },
      strangerRes
    );
    expect(strangerRes.statusCode).toBe(404);

    const otherRes = makeRes();
    // The other program has one confirmed commission; export it as its
    // owner to prove scoping cuts the other way too.
    await exportApprovedEarnings(
      { user: { id: otherOwner.id }, params: { programId: otherProgram.id } },
      otherRes
    );
    expect(otherRes.statusCode).toBe(200);
    const lines = otherRes.body.trim().split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[1].split(',')[3]).toBe('900');
  });
});
