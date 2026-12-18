'use strict';

// PART-A1/PART-A2 (D-2319..D-2324): existing-customer partner
// attribution + disputed-commission admin release, real-database
// execution tests. Pins the fail-closed guards: explicit claim only,
// first touch wins, no self claim, the checkout resolver honors the
// existing-customer row, a disputed decision needs a note, decides
// exactly once, audits in-transaction, and a released row is paid by
// the normal payout claim without the fraud screen re-blocking it.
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
  claimReferralAttribution,
  listAdminDisputedCommissions,
  decideDisputedCommission,
  calculateAndCreatePayout,
} = require('../controllers/affiliatePayoutsController');
const { resolveCheckoutAttribution } = require('../services/affiliateAttribution');

test('partner attribution DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('existing-customer attribution and disputed release against the real database', () => {
  const tag = crypto.randomBytes(8).toString('hex');
  let partner; let partner2; let customer; let admin;
  let program; let program2; let link; let link2; let productId;

  function makeRes() {
    return {
      statusCode: 200, body: null,
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.body = payload; return this; },
    };
  }
  async function makeUser(role, extra = {}) {
    const id = crypto.randomUUID();
    const { rows: [u] } = await pool.query(
      `INSERT INTO users(id, email, password_hash, first_name, last_name, role,
         email_verified, is_active, referral_code, last_login_ip, signup_device_fingerprint)
       VALUES ($1, $2, 'synthetic-fixture', 'Synthetic', 'Partner', $3, true, true, $4, $5, $6)
       RETURNING id`,
      [id, `part-${tag}-${id.slice(0, 8)}@example.test`, role,
        crypto.randomBytes(6).toString('hex'), extra.ip || null, extra.device || null]
    );
    return u;
  }
  async function makeProgramLink(owner, label) {
    const { rows: [prog] } = await pool.query(
      `INSERT INTO affiliate_programs(helper_id, program_type, commission_rate, status)
       VALUES ($1, 'custom', 10, 'active') RETURNING id`, [owner.id]);
    const code = crypto.randomBytes(9).toString('base64url').replace(/[^A-Za-z0-9]/g, 'x').slice(0, 12).padEnd(12, 'y');
    const { rows: [lnk] } = await pool.query(
      `INSERT INTO affiliate_referral_links(affiliate_program_id, owner_id, code, label, status)
       VALUES ($1, $2, $3, $4, 'active') RETURNING *`, [prog.id, owner.id, code, label]);
    return { prog, lnk };
  }
  async function claim(userId, code) {
    const res = makeRes();
    await claimReferralAttribution({ user: { id: userId }, body: { code } }, res);
    return res;
  }
  async function makeCommission(status, buyerId) {
    const { rows: [order] } = await pool.query(
      `INSERT INTO marketplace_orders(customer_id, total_cents, subtotal_cents, status)
       VALUES ($1, 10000, 10000, 'paid') RETURNING id`, [buyerId]);
    const { rows: [c] } = await pool.query(
      `INSERT INTO affiliate_commissions
         (order_id, affiliate_program_id, product_id, commission_cents, commission_rate,
          product_sale_amount_cents, status)
       VALUES ($1, $2, $3, 1000, 10, 10000, $4) RETURNING *`,
      [order.id, program.id, productId, status]);
    return c;
  }

  beforeAll(async () => {
    partner = await makeUser('helper', { ip: '203.0.113.7' });
    partner2 = await makeUser('helper');
    customer = await makeUser('customer', { ip: '203.0.113.7' });
    admin = await makeUser('admin');
    ({ prog: program, lnk: link } = await makeProgramLink(partner, `main-${tag}`));
    ({ prog: program2, lnk: link2 } = await makeProgramLink(partner2, `second-${tag}`));
    const { rows: [prod] } = await pool.query(
      `INSERT INTO marketplace_products(name) VALUES ($1) RETURNING id`, [`Synthetic ${tag}`]);
    productId = prod.id;
  }, 120000);

  afterAll(async () => {
    await pool.query('DELETE FROM affiliate_payouts WHERE affiliate_program_id IN ($1, $2)', [program.id, program2.id]);
    await pool.query('DELETE FROM affiliate_commissions WHERE affiliate_program_id IN ($1, $2)', [program.id, program2.id]);
    await pool.query('DELETE FROM affiliate_referral_attributions WHERE affiliate_program_id IN ($1, $2)', [program.id, program2.id]);
    await pool.query('DELETE FROM affiliate_referral_links WHERE affiliate_program_id IN ($1, $2)', [program.id, program2.id]);
    await pool.query('DELETE FROM affiliate_programs WHERE id IN ($1, $2)', [program.id, program2.id]);
    await pool.query('DELETE FROM marketplace_products WHERE id = $1', [productId]);
  });

  test('existing customer claims explicitly; re-claim is idempotent; first touch blocks a second partner; self claim refused', async () => {
    const first = await claim(customer.id, link.code);
    expect(first.statusCode).toBe(201);
    expect(first.body.data.sourceKind).toBe('existing_customer');
    expect(first.body.data.status).toBe('pending');

    const again = await claim(customer.id, link.code);
    expect(again.statusCode).toBe(200);
    expect(again.body.data.alreadyClaimed).toBe(true);
    expect(String(again.body.data.id)).toBe(String(first.body.data.id));

    const steal = await claim(customer.id, link2.code);
    expect(steal.statusCode).toBe(409);
    expect(steal.body.code).toBe('attribution_already_active');

    const self = await claim(partner.id, link.code);
    expect(self.statusCode).toBe(422);
    expect(self.body.code).toBe('self_attribution');

    const unknown = await claim(customer.id, 'ZZZZZZZZZZZZ');
    expect(unknown.statusCode).toBe(404);
  });

  test('checkout resolver attributes the existing customer to the claimed partner', async () => {
    const resolved = await resolveCheckoutAttribution(pool, { buyerId: customer.id });
    const line = resolved.programForLine('custom');
    expect(line).not.toBeNull();
    expect(String(line.program_id)).toBe(String(program.id));
    expect(String(line.referrer_id)).toBe(String(partner.id));
  });

  test('disputed commission: note required, release decides once, audits, and the payout claim pays it without re-blocking', async () => {
    const commission = await makeCommission('disputed', customer.id);

    const listRes = makeRes();
    await listAdminDisputedCommissions({ query: { status: 'disputed' } }, listRes);
    expect(listRes.body.data.some((r) => String(r.id) === String(commission.id))).toBe(true);

    const selfRelease = makeRes();
    await decideDisputedCommission(
      { user: { id: partner.id }, params: { commissionId: commission.id },
        body: { decision: 'released', note: 'clearing my own commission' } },
      selfRelease);
    expect(selfRelease.statusCode).toBe(403);

    const noNote = makeRes();
    await decideDisputedCommission(
      { user: { id: admin.id }, params: { commissionId: commission.id }, body: { decision: 'released' } },
      noNote);
    expect(noNote.statusCode).toBe(400);

    const released = makeRes();
    await decideDisputedCommission(
      { user: { id: admin.id }, params: { commissionId: commission.id },
        body: { decision: 'released', note: 'Verified shared household network; sale is genuine.' } },
      released);
    expect(released.statusCode).toBe(200);
    expect(released.body.data.status).toBe('confirmed');
    expect(released.body.data.decision).toBe('released');

    const second = makeRes();
    await decideDisputedCommission(
      { user: { id: admin.id }, params: { commissionId: commission.id },
        body: { decision: 'voided', note: 'second decision must fail' } },
      second);
    expect(second.statusCode).toBe(409);

    const { rows: audits } = await pool.query(
      `SELECT id FROM admin_audit_log
        WHERE action = 'affiliate_disputed_commission_decided'
          AND target_bigint = $1`, [commission.id]);
    expect(audits).toHaveLength(1);
    const { rows: [row] } = await pool.query(
      'SELECT disputed_decided_by, disputed_decision_note FROM affiliate_commissions WHERE id = $1',
      [commission.id]);
    expect(String(row.disputed_decided_by)).toBe(String(admin.id));
    expect(row.disputed_decision_note).toMatch(/genuine/);

    // Buyer and partner share a last-login IP (critical same_ip flag):
    // without the recorded clearance the claim screen would re-block.
    const res = { json: jest.fn() };
    const next = jest.fn();
    await calculateAndCreatePayout(
      { user: { id: partner.id }, body: { programId: program.id, periodStart: '2000-01-01', periodEnd: '2100-01-01' } },
      res, next);
    expect(next).not.toHaveBeenCalled();
    const body = res.json.mock.calls[0][0];
    expect(Number(body.data.total_commission_cents)).toBe(1000);
    const { rows: [paid] } = await pool.query(
      'SELECT status, payout_id FROM affiliate_commissions WHERE id = $1', [commission.id]);
    expect(paid.status).toBe('confirmed');
    expect(paid.payout_id).not.toBeNull();
  });

  test('void decision is terminal and never claimable', async () => {
    const commission = await makeCommission('disputed', customer.id);
    const res = makeRes();
    await decideDisputedCommission(
      { user: { id: admin.id }, params: { commissionId: commission.id },
        body: { decision: 'voided', note: 'Confirmed self-dealing ring.' } },
      res);
    expect(res.statusCode).toBe(200);
    expect(res.body.data.status).toBe('void');
    expect(res.body.data.decision).toBe('voided');

    const again = makeRes();
    await decideDisputedCommission(
      { user: { id: admin.id }, params: { commissionId: commission.id },
        body: { decision: 'released', note: 'must fail' } },
      again);
    expect(again.statusCode).toBe(409);
  });
});
