'use strict';

// G15-A16 (D-903): getAffiliateStats must not multiply program totals by
// the commission count. The old query SUMmed program totals over a LEFT
// JOIN affiliate_commissions, so a program with N commissions reported
// N times its lifetime/paid/pending totals.
//
// Explicit opt-in to the shared disposable synthetic database; never load .env.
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

jest.mock('stripe', () => () => ({ transfers: { create: jest.fn() } }));
jest.mock('../services/auditService', () => ({ logAdminAction: jest.fn().mockResolvedValue({}) }));
jest.mock('../services/sanctionsScreeningService', () => ({ assertSanctionsClear: jest.fn().mockResolvedValue({ cleared: false }) }));

const pool = require('../db');
const { getAffiliateStats } = require('../controllers/affiliatePayoutsController');

test('affiliate stats DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('getAffiliateStats against the real database', () => {
  const tag = crypto.randomBytes(8).toString('hex');
  let helperId;
  let programA;
  let programB;
  let orderIds = [];

  function makeRes() {
    const res = {
      statusCode: 200,
      body: null,
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.body = payload; return this; },
    };
    return res;
  }

  async function statsFor(userId) {
    const res = makeRes();
    await getAffiliateStats({ user: { id: userId } }, res);
    return res.body.data;
  }

  beforeAll(async () => {
    helperId = crypto.randomUUID();
    const { rows: [u] } = await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, created_at)
       VALUES ($1, $2, 'synthetic-fixture', 'Synthetic', 'Stats', 'helper', true, true, NOW()) RETURNING id`,
      [helperId, `affstats-${tag}@example.com`]
    );
    helperId = u.id;
    const { rows: [a] } = await pool.query(
      `INSERT INTO affiliate_programs
         (helper_id, program_type, status, commission_rate, total_commission_cents, total_paid_cents, pending_cents)
       VALUES ($1, 'custom', 'active', 10, 1000, 400, 600) RETURNING id`,
      [helperId]
    );
    programA = a.id;
    const { rows: [b] } = await pool.query(
      `INSERT INTO affiliate_programs
         (helper_id, program_type, status, commission_rate, total_commission_cents, total_paid_cents, pending_cents)
       VALUES ($1, 'home_depot', 'active', 10, 500, 100, 400) RETURNING id`,
      [helperId]
    );
    programB = b.id;
    // Program A has 3 commissions across 2 orders; program B has none.
    // Under the old JOIN fan-out, program A's totals would read 3x.
    const customerId = crypto.randomUUID();
    await pool.query(
      `INSERT INTO users (id, email, password_hash, first_name, last_name, role, email_verified, is_active, created_at)
       VALUES ($1, $2, 'synthetic-fixture', 'Synthetic', 'Stats', 'customer', true, true, NOW())`,
      [customerId, `affstats-cust-${tag}@example.com`]
    );
    const orderIdsLocal = [];
    for (let i = 0; i < 2; i++) {
      const { rows: [o] } = await pool.query(
        `INSERT INTO marketplace_orders (customer_id, total_cents, subtotal_cents, status)
         VALUES ($1, 10000, 10000, 'completed') RETURNING id`,
        [customerId]
      );
      orderIdsLocal.push(o.id);
    }
    orderIds = orderIdsLocal;
    const productIds = [];
    for (let i = 0; i < 2; i++) {
      const { rows: [prod] } = await pool.query(
        `INSERT INTO marketplace_products(name) VALUES ($1) RETURNING id`,
        [`affstats-product-${tag}-${i}`]
      );
      productIds.push(prod.id);
    }
    const commissions = [
      [programA, orderIds[0], productIds[0], 300], [programA, orderIds[0], productIds[1], 200], [programA, orderIds[1], productIds[0], 500],
    ];
    for (const [programId, orderId, productId, cents] of commissions) {
      await pool.query(
        `INSERT INTO affiliate_commissions
           (affiliate_program_id, order_id, product_id, commission_cents, commission_rate,
            product_sale_amount_cents, status)
         VALUES ($1, $2, $3, $4, 10, 3000, 'pending')`,
        [programId, orderId, productId, cents]
      );
    }
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM affiliate_commissions WHERE affiliate_program_id IN ($1, $2)`, [programA, programB]);
    if (orderIds.length) {
      await pool.query(`DELETE FROM marketplace_orders WHERE id = ANY($1::bigint[])`, [orderIds]);
    }
    await pool.query(`DELETE FROM affiliate_programs WHERE id IN ($1, $2)`, [programA, programB]);
    // Synthetic users are intentionally left behind: deleting users rows is
    // blocked schema-wide by the food_customer_wallet_ledger append-only
    // rewrite rule (known platform gap). Their tagged emails never collide.
    await pool.end();
  });

  test('program totals are not multiplied by the commission count', async () => {
    const data = await statsFor(helperId);
    expect(Number(data.total_programs)).toBe(2);
    // 1000 + 500, not 1000*3 + 500.
    expect(Number(data.lifetime_commission_cents)).toBe(1500);
    expect(Number(data.total_paid_cents)).toBe(500);
    expect(Number(data.pending_cents)).toBe(1000);
    // 2 distinct orders across the 3 commissions.
    expect(Number(data.total_conversions)).toBe(2);
  });

  test('a user with no programs reads zeros, not nulls', async () => {
    const data = await statsFor(crypto.randomUUID());
    expect(Number(data.total_programs)).toBe(0);
    expect(Number(data.lifetime_commission_cents)).toBe(0);
    expect(Number(data.total_paid_cents)).toBe(0);
    expect(Number(data.pending_cents)).toBe(0);
    expect(Number(data.total_conversions)).toBe(0);
  });
});
