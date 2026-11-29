'use strict';

// Group 15 Slice 6e checkpoints 1-2 (D-833, D-834, D-835): supplier
// order inbox (771) + order acceptance (772) + item and quantity
// summary (773) — real-database execution tests.
//
// Verify-first: marketplace_orders has no supplier column and no
// accept/decline leg. An order reaches a partner's inbox only through
// the commission-batch attribution rule (product affiliate_url + the
// cart's helper_id + derived program type, D-823) or durably through
// an affiliate_commissions row. The inbox shows fulfillable orders
// only (paid/processing/completed); item counts count the program's
// own lines, never another program's.
//
// Explicit opt-in to the shared disposable synthetic database; never
// load .env. The controller is invoked directly (no HTTP, no rate
// limiter), the same pattern as affiliateApprovedEarningsExport.
// Synthetic users are tagged and never deleted (shared-DB user
// deletion is broken by the migration 514 no-delete RULE).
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
  listSupplierOrders,
  getSupplierOrderDetail,
  acceptSupplierOrder,
  declineSupplierOrder,
} = require('../controllers/affiliatePayoutsController');

test('affiliate supplier orders DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('supplier order inbox against the real database', () => {
  const tag = crypto.randomBytes(8).toString('hex');
  let owner;
  let stranger;
  let otherOwner;
  let customer;
  let program;
  let otherProgram;
  let depotProductId;
  let customProductId;
  let noLinkProductId;
  let depotOrderId;
  let mixedOrderId;
  let durableOrderId;
  let cancelledOrderId;
  let otherProgramOrderId;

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

  function call(fn, req) {
    const res = makeRes();
    return fn(req, res).then(() => res);
  }

  async function makeUser(role = 'helper') {
    const id = crypto.randomUUID();
    const label = `affsup-${tag}-${id.slice(0, 8)}`;
    const { rows: [u] } = await pool.query(
      `INSERT INTO users(id, email, password_hash, first_name, last_name, role, email_verified, is_active,
         w9_completed, didit_status, didit_verified_at, referral_code)
       VALUES ($1, $2, 'synthetic-fixture', 'Synthetic', 'Sup', $3, true, true,
         false, 'pending', NULL, $4)
       RETURNING id`,
      [id, `${label}@example.test`, role, crypto.randomBytes(6).toString('hex')]
    );
    return u;
  }

  async function makeProgram(userId, programType) {
    const { rows: [p] } = await pool.query(
      `INSERT INTO affiliate_programs(helper_id, program_type, affiliate_id, commission_rate, status)
       VALUES ($1, $2, $3, 2.5, 'active') RETURNING *`,
      [userId, programType, `affsup-${tag}-${programType}`]
    );
    return p;
  }

  async function makeProduct({ source, affiliateUrl, name }) {
    const id = crypto.randomUUID();
    const { rows: [p] } = await pool.query(
      `INSERT INTO marketplace_products(id, source, name, price_cents, affiliate_url, is_active, is_available)
       VALUES ($1, $2, $3, 1000, $4, true, true) RETURNING id`,
      [id, source, name, affiliateUrl]
    );
    return p;
  }

  async function makeCart(helperId) {
    const id = crypto.randomUUID();
    const { rows: [c] } = await pool.query(
      `INSERT INTO shopping_carts(id, helper_id, status) VALUES ($1, $2, 'purchased') RETURNING id`,
      [id, helperId]
    );
    return c;
  }

  async function makeOrder({ customerId, cartId, status, totalCents, createdAt, completedAt }) {
    const { rows: [o] } = await pool.query(
      `INSERT INTO marketplace_orders(customer_id, cart_id, total_cents, subtotal_cents, tax_cents,
           shipping_cents, discount_cents, status, payment_method, created_at, completed_at)
       VALUES ($1, $2, $3, $3, 0, 0, 0, $4, 'card', $5, $6) RETURNING id`,
      [customerId, cartId, totalCents, status, createdAt, completedAt]
    );
    return o;
  }

  async function addItem(orderId, productId, quantity, unitPriceCents) {
    await pool.query(
      `INSERT INTO marketplace_order_items(order_id, product_id, quantity, unit_price_cents, total_price_cents)
       VALUES ($1, $2, $3, $4, $5)`,
      [orderId, productId, quantity, unitPriceCents, quantity * unitPriceCents]
    );
  }

  beforeAll(async () => {
    owner = await makeUser('helper');
    stranger = await makeUser('helper');
    otherOwner = await makeUser('helper');
    customer = await makeUser('customer');
    program = await makeProgram(owner.id, 'home_depot');
    otherProgram = await makeProgram(otherOwner.id, 'custom');
    depotProductId = (await makeProduct({
      source: 'homedepot', affiliateUrl: 'https://homedepot.example/p-depot', name: 'Depot Widget',
    })).id;
    customProductId = (await makeProduct({
      source: 'internal', affiliateUrl: 'https://example.com/p-custom', name: 'Custom Gadget',
    })).id;
    noLinkProductId = (await makeProduct({
      source: 'internal', affiliateUrl: null, name: 'No Link Thing',
    })).id;

    const now = new Date();
    const twoDaysAgo = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);

    // Paid order via the live attribution branch: cart belongs to the
    // owner, depot product, created two days ago (age check).
    const cart1 = await makeCart(owner.id);
    const o1 = await makeOrder({
      customerId: customer.id, cartId: cart1.id, status: 'paid', totalCents: 5000,
      createdAt: twoDaysAgo, completedAt: now,
    });
    depotOrderId = o1.id;
    await addItem(depotOrderId, depotProductId, 2, 1000);

    // Mixed cart: one depot line (owner's program) + one custom line
    // (another program's type). The inbox must count only the depot line.
    const cart2 = await makeCart(owner.id);
    const o2 = await makeOrder({
      customerId: customer.id, cartId: cart2.id, status: 'processing', totalCents: 9000,
      createdAt: now, completedAt: null,
    });
    mixedOrderId = o2.id;
    await addItem(mixedOrderId, depotProductId, 1, 1000);
    await addItem(mixedOrderId, customProductId, 3, 2000);

    // Durable branch: commission row exists, then the cart is gone
    // (cart_id NULL). The inbox must still surface the order.
    const cart3 = await makeCart(owner.id);
    const o3 = await makeOrder({
      customerId: customer.id, cartId: cart3.id, status: 'paid', totalCents: 3000,
      createdAt: now, completedAt: now,
    });
    durableOrderId = o3.id;
    await addItem(durableOrderId, depotProductId, 1, 3000);
    await pool.query(
      `INSERT INTO affiliate_commissions(order_id, affiliate_program_id, product_id,
           commission_cents, commission_rate, product_sale_amount_cents, status)
       VALUES ($1, $2, $3, 75, 2.5, 3000, 'pending')`,
      [durableOrderId, program.id, depotProductId]
    );
    await pool.query('UPDATE marketplace_orders SET cart_id = NULL WHERE id = $1', [durableOrderId]);

    // Cancelled order with an otherwise attributable line: excluded.
    const cart4 = await makeCart(owner.id);
    const o4 = await makeOrder({
      customerId: customer.id, cartId: cart4.id, status: 'cancelled', totalCents: 1000,
      createdAt: now, completedAt: null,
    });
    cancelledOrderId = o4.id;
    await addItem(cancelledOrderId, depotProductId, 1, 1000);

    // Another program's order: custom product, cart belongs to the
    // other owner. Must never appear in the owner's inbox.
    const cart5 = await makeCart(otherOwner.id);
    const o5 = await makeOrder({
      customerId: customer.id, cartId: cart5.id, status: 'paid', totalCents: 4000,
      createdAt: now, completedAt: now,
    });
    otherProgramOrderId = o5.id;
    await addItem(otherProgramOrderId, customProductId, 2, 2000);

    // Order with no affiliate URL at all: unattributable, excluded.
    const cart6 = await makeCart(owner.id);
    const o6 = await makeOrder({
      customerId: customer.id, cartId: cart6.id, status: 'paid', totalCents: 1000,
      createdAt: now, completedAt: now,
    });
    await addItem(o6.id, noLinkProductId, 1, 1000);
  });

  afterAll(async () => {
    await pool.end();
  });

  test('inbox lists only the program attributable fulfillable orders', async () => {
    const res = await call(listSupplierOrders, {
      user: { id: owner.id },
      params: { programId: String(program.id) },
      query: {},
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    const ids = res.body.data.map((r) => String(r.id));
    expect(ids).toEqual(expect.arrayContaining([
      String(depotOrderId), String(mixedOrderId), String(durableOrderId),
    ]));
    expect(ids).not.toContain(String(cancelledOrderId));
    expect(ids).not.toContain(String(otherProgramOrderId));
    expect(res.body.pagination.total).toBe(3);
  });

  test('inbox counts only the program own lines and carries age', async () => {
    const res = await call(listSupplierOrders, {
      user: { id: owner.id },
      params: { programId: String(program.id) },
      query: {},
    });
    const mixed = res.body.data.find((r) => String(r.id) === String(mixedOrderId));
    expect(mixed.item_count).toBe(1);
    expect(mixed.total_quantity).toBe(1);
    expect(mixed.program_total_cents).toBe(1000);
    const depot = res.body.data.find((r) => String(r.id) === String(depotOrderId));
    expect(depot.item_count).toBe(1);
    expect(depot.total_quantity).toBe(2);
    expect(depot.program_total_cents).toBe(2000);
    expect(depot.age_days).toBeGreaterThan(1.5);
    expect(depot.decision).toBeNull();
    expect(depot.has_open_escalation).toBe(false);
  });

  test('inbox ?status= filters and rejects unknown statuses', async () => {
    const paid = await call(listSupplierOrders, {
      user: { id: owner.id },
      params: { programId: String(program.id) },
      query: { status: 'paid' },
    });
    expect(paid.statusCode).toBe(200);
    expect(paid.body.data.map((r) => String(r.id))).toEqual(
      expect.arrayContaining([String(depotOrderId), String(durableOrderId)])
    );
    expect(paid.body.data.map((r) => String(r.id))).not.toContain(String(mixedOrderId));
    const bad = await call(listSupplierOrders, {
      user: { id: owner.id },
      params: { programId: String(program.id) },
      query: { status: 'refunded' },
    });
    expect(bad.statusCode).toBe(400);
  });

  test('inbox is stranger-404 and never leaks another program orders', async () => {
    const res = await call(listSupplierOrders, {
      user: { id: stranger.id },
      params: { programId: String(program.id) },
      query: {},
    });
    expect(res.statusCode).toBe(404);
    const other = await call(listSupplierOrders, {
      user: { id: otherOwner.id },
      params: { programId: String(otherProgram.id) },
      query: {},
    });
    expect(other.statusCode).toBe(200);
    expect(other.body.data.map((r) => String(r.id))).toContain(String(otherProgramOrderId));
    expect(other.body.data.map((r) => String(r.id))).not.toContain(String(depotOrderId));
  });

  test('detail carries only the program lines plus the commission row', async () => {
    const res = await call(getSupplierOrderDetail, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(mixedOrderId) },
      query: {},
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.data.lines).toHaveLength(1);
    expect(res.body.data.lines[0].product_name).toBe('Depot Widget');
    expect(res.body.data.lines[0].quantity).toBe(1);
    expect(res.body.data.lines[0].unit_price_cents).toBe(1000);
    expect(res.body.data.order.total_cents).toBe(9000);
    expect(res.body.data.order.program_total_cents).toBe(1000);
    expect(res.body.data.commissions).toHaveLength(0);

    const durable = await call(getSupplierOrderDetail, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(durableOrderId) },
      query: {},
    });
    expect(durable.statusCode).toBe(200);
    expect(durable.body.data.commissions).toHaveLength(1);
    expect(durable.body.data.commissions[0].status).toBe('pending');
  });

  test('detail is stranger-404 and 404 for an unattributable order', async () => {
    const strangerRes = await call(getSupplierOrderDetail, {
      user: { id: stranger.id },
      params: { programId: String(program.id), orderId: String(depotOrderId) },
      query: {},
    });
    expect(strangerRes.statusCode).toBe(404);
    const otherRes = await call(getSupplierOrderDetail, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(otherProgramOrderId) },
      query: {},
    });
    expect(otherRes.statusCode).toBe(404);
    const cancelledRes = await call(getSupplierOrderDetail, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(cancelledOrderId) },
      query: {},
    });
    expect(cancelledRes.statusCode).toBe(404);
  });

  // Checkpoint 2 (772, D-834): accept/decline with the decision row as
  // the audit record, idempotent same-decision 200, 409 on conflict,
  // buyer notified, order row never mutated.
  test('accept records the decision, notifies the buyer, repeats idempotently, and refuses the opposite decision', async () => {
    const { rows: [before] } = await pool.query(
      'SELECT status, total_cents, updated_at FROM marketplace_orders WHERE id = $1',
      [depotOrderId]
    );
    const res = await call(acceptSupplierOrder, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(depotOrderId) },
      body: {},
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.decision).toBe('accepted');
    expect(res.body.alreadyDecided).toBe(false);
    expect(res.body.data.decided_by).toBe(owner.id);
    const { rows: [row] } = await pool.query(
      `SELECT decision, decided_by, reason FROM affiliate_supplier_order_decisions
        WHERE order_id = $1 AND affiliate_program_id = $2`,
      [depotOrderId, program.id]
    );
    expect(row.decision).toBe('accepted');
    expect(row.decided_by).toBe(owner.id);
    expect(row.reason).toBeNull();
    // The order row itself is untouched by the decision.
    const { rows: [after] } = await pool.query(
      'SELECT status, total_cents FROM marketplace_orders WHERE id = $1',
      [depotOrderId]
    );
    expect(after.status).toBe(before.status);
    expect(after.total_cents).toBe(before.total_cents);
    // The buyer got the accepted notice with the order deep link.
    const { rows: notes } = await pool.query(
      `SELECT title, action_url FROM notifications
        WHERE user_id = $1 AND type = 'supplier_order_accepted'
        ORDER BY created_at DESC LIMIT 1`,
      [customer.id]
    );
    expect(notes).toHaveLength(1);
    expect(notes[0].title).toContain(String(depotOrderId));
    expect(notes[0].action_url).toBe(`/marketplace/orders/${depotOrderId}`);

    const again = await call(acceptSupplierOrder, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(depotOrderId) },
      body: {},
    });
    expect(again.statusCode).toBe(200);
    expect(again.body.alreadyDecided).toBe(true);
    expect(again.body.data.decision).toBe('accepted');

    const conflict = await call(declineSupplierOrder, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(depotOrderId) },
      body: { reason: 'Changed my mind' },
    });
    expect(conflict.statusCode).toBe(409);
    const { rows: [still] } = await pool.query(
      'SELECT decision FROM affiliate_supplier_order_decisions WHERE order_id = $1',
      [depotOrderId]
    );
    expect(still.decision).toBe('accepted');
  });

  test('decline requires a reason, stores it, notifies the buyer, and refuses a later accept', async () => {
    const noReason = await call(declineSupplierOrder, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(mixedOrderId) },
      body: {},
    });
    expect(noReason.statusCode).toBe(400);
    const tooLong = await call(declineSupplierOrder, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(mixedOrderId) },
      body: { reason: 'x'.repeat(501) },
    });
    expect(tooLong.statusCode).toBe(400);
    const res = await call(declineSupplierOrder, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(mixedOrderId) },
      body: { reason: 'Out of stock this week' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.data.decision).toBe('declined');
    expect(res.body.data.reason).toBe('Out of stock this week');
    const { rows: notes } = await pool.query(
      `SELECT title FROM notifications
        WHERE user_id = $1 AND type = 'supplier_order_declined'
        ORDER BY created_at DESC LIMIT 1`,
      [customer.id]
    );
    expect(notes).toHaveLength(1);
    expect(notes[0].title).toContain(String(mixedOrderId));
    const conflict = await call(acceptSupplierOrder, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(mixedOrderId) },
      body: {},
    });
    expect(conflict.statusCode).toBe(409);
  });

  test('decide is stranger-404 and 404 for an unattributable or cancelled order', async () => {
    const strangerRes = await call(acceptSupplierOrder, {
      user: { id: stranger.id },
      params: { programId: String(program.id), orderId: String(durableOrderId) },
      body: {},
    });
    expect(strangerRes.statusCode).toBe(404);
    const otherRes = await call(acceptSupplierOrder, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(otherProgramOrderId) },
      body: {},
    });
    expect(otherRes.statusCode).toBe(404);
    const cancelledRes = await call(declineSupplierOrder, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(cancelledOrderId) },
      body: { reason: 'Too late' },
    });
    expect(cancelledRes.statusCode).toBe(404);
  });
});
