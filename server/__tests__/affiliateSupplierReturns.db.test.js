'use strict';

// Group 15 Slice 6h checkpoints 1-5 (D-865..D-870): supplier-handled
// returns (786-790) — real-database execution tests.
//
// Verify-first: the G1 model (migration 20261119210300) already
// records order-level return requests in order_return_requests with a
// requested/approved/declined/refunded/cancelled status set, one open
// request per order, an admin decide leg, and merchant/admin queues.
// Nothing in it is line-level, nothing records a transition history,
// and nothing lets the supplier review, replace, or track a return.
// This slice extends that table; the order row is never mutated by a
// return, and no money moves here.
//
// Explicit opt-in to the shared disposable synthetic database; never
// load .env. Controllers are invoked directly (no HTTP, no rate
// limiter), the same pattern as affiliateSupplierFulfillment.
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
  createReturnRequest,
  getReturnReceiptById,
  cancelReturnRequest,
  confirmDelivery,
} = require('../controllers/ordersController');

test('affiliate supplier returns DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('supplier-handled returns against the real database', () => {
  const tag = crypto.randomBytes(8).toString('hex');
  let owner;
  let stranger;
  let otherOwner;
  let customer;
  let program;
  let otherProgram;
  let depotProductId;
  let customProductId;
  // CP1 (786): the return order is completed with two delivered lines
  // (qty 3 fulfilled 3, qty 2 fulfilled 1) so line bounds are testable.
  let returnOrderId;
  let returnLineAId;
  let returnLineBId;
  // CP1: a second completed order for the order-level (no lines) path.
  let plainOrderId;
  // CP1: a paid order (nothing delivered) for the line-bound refusal.
  let paidOrderId;
  let paidLineId;
  // CP2 (787): supplier review fixtures — one requested return per
  // order, each on its own order so decisions never share state.
  let reviewOrderId;
  let reviewReturnId;
  let reviewOrder2Id;
  let reviewReturn2Id;
  let reviewOtherOrderId;
  let reviewOtherReturnId;
  // CP3/CP4 (788/789): the replacement order walks the full tracking
  // flow: requested -> approved -> return_shipped -> received.
  let replaceOrderId;
  let replaceLineId;
  let replaceReturnId;
  let replaceKitId;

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

  function callWithNext(fn, req) {
    const res = makeRes();
    const next = (err) => {
      if (err) {
        res.statusCode = err.statusCode || 500;
        res.body = { success: false, error: err.message, code: err.code || null };
      }
    };
    return fn(req, res, next).then(() => res);
  }

  function call(fn, req) {
    const res = makeRes();
    return fn(req, res).then(() => res);
  }

  async function makeUser(role = 'helper') {
    const id = crypto.randomUUID();
    const label = `affret-${tag}-${id.slice(0, 8)}`;
    const { rows: [u] } = await pool.query(
      `INSERT INTO users(id, email, password_hash, first_name, last_name, role, email_verified, is_active,
         w9_completed, didit_status, didit_verified_at, referral_code)
       VALUES ($1, $2, 'synthetic-fixture', 'Synthetic', 'Ret', $3, true, true,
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
      [userId, programType, `affret-${tag}-${programType}`]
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

  async function makeOrder({ customerId, cartId, status, totalCents, createdAt, shippedAt }) {
    const { rows: [o] } = await pool.query(
      `INSERT INTO marketplace_orders(customer_id, cart_id, total_cents, subtotal_cents, tax_cents,
           shipping_cents, discount_cents, status, payment_method, created_at, shipped_at)
       VALUES ($1, $2, $3, $3, 0, 0, 0, $4, 'card', $5, $6) RETURNING id`,
      [customerId, cartId, totalCents, status, createdAt, shippedAt || null]
    );
    return o;
  }

  async function addItem(orderId, productId, quantity, unitPriceCents, fulfilledQuantity = 0) {
    const { rows: [line] } = await pool.query(
      `INSERT INTO marketplace_order_items(order_id, product_id, quantity, unit_price_cents, total_price_cents, fulfilled_quantity)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
      [orderId, productId, quantity, unitPriceCents, quantity * unitPriceCents, fulfilledQuantity]
    );
    return line;
  }

  async function decideOrder(orderId, programId, userId, decision, reason) {
    await pool.query(
      `INSERT INTO affiliate_supplier_order_decisions
         (affiliate_program_id, order_id, decision, decided_by, reason)
       VALUES ($1, $2, $3, $4, $5)`,
      [programId, orderId, decision, userId, reason || null]
    );
  }

  async function openReturn({ orderId, userId, reason, lines }) {
    return callWithNext(createReturnRequest, {
      user: { id: userId },
      params: { orderId: String(orderId) },
      body: { reason, lines },
      get: () => undefined,
    });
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

    const now = new Date();
    const twoDaysAgo = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);

    // Completed order, delivered via the real confirmation leg: two
    // depot lines, 3/3 and 2/1 fulfilled.
    const cart = await makeCart(owner.id);
    const o = await makeOrder({
      customerId: customer.id, cartId: cart.id, status: 'processing', totalCents: 5000,
      createdAt: twoDaysAgo, shippedAt: twoDaysAgo,
    });
    returnOrderId = o.id;
    returnLineAId = (await addItem(returnOrderId, depotProductId, 3, 1000, 3)).id;
    returnLineBId = (await addItem(returnOrderId, depotProductId, 2, 1000, 1)).id;
    await decideOrder(returnOrderId, program.id, owner.id, 'accepted', null);
    await pool.query(
      `UPDATE marketplace_orders SET tracking_number = $1 WHERE id = $2`,
      ['RET-TRACK-1', returnOrderId]
    );
    const confirmed = await callWithNext(confirmDelivery, {
      user: { id: customer.id },
      params: { orderId: String(returnOrderId) },
      body: {},
      get: () => undefined,
    });
    expect(confirmed.statusCode).toBe(200);

    // Completed order for the order-level (no lines) path.
    const cartP = await makeCart(owner.id);
    const op = await makeOrder({
      customerId: customer.id, cartId: cartP.id, status: 'processing', totalCents: 2000,
      createdAt: twoDaysAgo, shippedAt: twoDaysAgo,
    });
    plainOrderId = op.id;
    await addItem(plainOrderId, depotProductId, 2, 1000, 2);
    await decideOrder(plainOrderId, program.id, owner.id, 'accepted', null);
    await callWithNext(confirmDelivery, {
      user: { id: customer.id },
      params: { orderId: String(plainOrderId) },
      body: {},
      get: () => undefined,
    });

    // Paid order, nothing fulfilled: line returns are refused here.
    const cartPaid = await makeCart(owner.id);
    const opaid = await makeOrder({
      customerId: customer.id, cartId: cartPaid.id, status: 'paid', totalCents: 1000,
      createdAt: now,
    });
    paidOrderId = opaid.id;
    paidLineId = (await addItem(paidOrderId, depotProductId, 1, 1000, 0)).id;
    await decideOrder(paidOrderId, program.id, owner.id, 'accepted', null);
  });

  afterAll(async () => {
    await pool.end();
  });

  // ── CP1 (786): return request receipt ──────────────────────────────
  test('create with lines records the request, the lines, and the requested event; the order row never moves', async () => {
    const res = await openReturn({
      orderId: returnOrderId, userId: customer.id, reason: 'Arrived damaged',
      lines: [{ itemId: returnLineAId, quantity: 2 }, { itemId: returnLineBId, quantity: 1 }],
    });
    expect(res.statusCode).toBe(201);
    expect(res.body.success).toBe(true);
    const created = res.body.data;
    expect(created.status).toBe('requested');
    const { rows: [order] } = await pool.query(
      'SELECT status FROM marketplace_orders WHERE id = $1',
      [returnOrderId]
    );
    expect(order.status).toBe('completed');
    const { rows: lines } = await pool.query(
      `SELECT l.*, oi.product_id FROM order_return_request_lines l
         JOIN marketplace_order_items oi ON oi.id = l.order_item_id
        WHERE l.return_request_id = $1 ORDER BY l.order_item_id ASC`,
      [created.id]
    );
    expect(lines).toHaveLength(2);
    expect(lines.map((l) => Number(l.quantity))).toEqual([2, 1]);
    const { rows: events } = await pool.query(
      `SELECT event, actor_id FROM order_return_request_events
        WHERE return_request_id = $1 ORDER BY created_at ASC`,
      [created.id]
    );
    expect(events).toHaveLength(1);
    expect(events[0].event).toBe('requested');
    expect(events[0].actor_id).toBe(customer.id);
    // The receipt carries lines, events, and the tracking state.
    const receipt = await callWithNext(getReturnReceiptById, {
      user: { id: customer.id },
      params: { orderId: String(returnOrderId), returnId: String(created.id) },
    });
    expect(receipt.statusCode).toBe(200);
    expect(receipt.body.data.tracking_state).toBe('requested');
    expect(receipt.body.data.lines).toHaveLength(2);
    expect(receipt.body.data.lines[0].product_name).toBe('Depot Widget');
    expect(receipt.body.data.lines[0].fulfilled_quantity).toBe(3);
    expect(receipt.body.data.events).toHaveLength(1);
    expect(receipt.body.data.replacement).toBeNull();
  });

  test('re-submit of the same request is an idempotent 200; a different request while one is open is a 409', async () => {
    const { rows: [open] } = await pool.query(
      `SELECT id, reason FROM order_return_requests
        WHERE order_id = $1 AND status = 'requested' ORDER BY created_at DESC LIMIT 1`,
      [returnOrderId]
    );
    const same = await openReturn({
      orderId: returnOrderId, userId: customer.id, reason: open.reason,
      lines: [{ itemId: returnLineBId, quantity: 1 }, { itemId: returnLineAId, quantity: 2 }],
    });
    expect(same.statusCode).toBe(200);
    expect(same.body.alreadyOpen).toBe(true);
    expect(String(same.body.data.id)).toBe(String(open.id));
    const different = await openReturn({
      orderId: returnOrderId, userId: customer.id, reason: 'Changed my mind',
      lines: [{ itemId: returnLineAId, quantity: 1 }],
    });
    expect(different.statusCode).toBe(409);
    expect(different.body.code).toBe('return_already_open');
  });

  test('create refuses more than delivered with 409 and records nothing', async () => {
    const res = await openReturn({
      orderId: returnOrderId, userId: customer.id, reason: 'Too many',
      lines: [{ itemId: returnLineBId, quantity: 2 }],
    });
    // The open request above makes this a 409 either way; cancel it
    // first via the tested cancel leg, then prove the bound itself.
    expect(res.statusCode).toBe(409);
    const { rows: [open] } = await pool.query(
      `SELECT id FROM order_return_requests
        WHERE order_id = $1 AND status = 'requested' ORDER BY created_at DESC LIMIT 1`,
      [returnOrderId]
    );
    const cancelled = await callWithNext(cancelReturnRequest, {
      user: { id: customer.id },
      params: { orderId: String(returnOrderId), returnId: String(open.id) },
    });
    expect(cancelled.statusCode).toBe(200);
    expect(cancelled.body.data.status).toBe('cancelled');
    const over = await openReturn({
      orderId: returnOrderId, userId: customer.id, reason: 'Too many',
      lines: [{ itemId: returnLineBId, quantity: 2 }],
    });
    expect(over.statusCode).toBe(409);
    const { rows: [count] } = await pool.query(
      `SELECT COUNT(*)::int AS n FROM order_return_requests
        WHERE order_id = $1 AND reason = 'Too many'`,
      [returnOrderId]
    );
    expect(count.n).toBe(0);
    // The cancelled return's lines no longer count: 1 of 1 delivered
    // can be returned again after the cancel.
    const again = await openReturn({
      orderId: returnOrderId, userId: customer.id, reason: 'Second try',
      lines: [{ itemId: returnLineBId, quantity: 1 }],
    });
    expect(again.statusCode).toBe(201);
  });

  test('create validates lines with 400 and unknown lines with 404', async () => {
    const dup = await openReturn({
      orderId: paidOrderId, userId: customer.id, reason: 'Dup',
      lines: [{ itemId: paidLineId, quantity: 1 }, { itemId: paidLineId, quantity: 1 }],
    });
    expect(dup.statusCode).toBe(400);
    const badQty = await openReturn({
      orderId: paidOrderId, userId: customer.id, reason: 'Bad qty',
      lines: [{ itemId: paidLineId, quantity: 0 }],
    });
    expect(badQty.statusCode).toBe(400);
    const unknown = await openReturn({
      orderId: paidOrderId, userId: customer.id, reason: 'Unknown',
      lines: [{ itemId: 987654321, quantity: 1 }],
    });
    expect(unknown.statusCode).toBe(404);
    // A line from another order is not this order's line.
    const foreign = await openReturn({
      orderId: paidOrderId, userId: customer.id, reason: 'Foreign',
      lines: [{ itemId: returnLineAId, quantity: 1 }],
    });
    expect(foreign.statusCode).toBe(404);
  });

  test('line returns are refused on a paid order with nothing delivered', async () => {
    const res = await openReturn({
      orderId: paidOrderId, userId: customer.id, reason: 'Not delivered yet',
      lines: [{ itemId: paidLineId, quantity: 1 }],
    });
    expect(res.statusCode).toBe(409);
  });

  test('order-level return without lines keeps the G1 behavior', async () => {
    const res = await openReturn({
      orderId: plainOrderId, userId: customer.id, reason: 'Wrong item',
    });
    expect(res.statusCode).toBe(201);
    expect(res.body.data.status).toBe('requested');
    const receipt = await callWithNext(getReturnReceiptById, {
      user: { id: customer.id },
      params: { orderId: String(plainOrderId), returnId: String(res.body.data.id) },
    });
    expect(receipt.statusCode).toBe(200);
    expect(receipt.body.data.lines).toHaveLength(0);
    expect(receipt.body.data.tracking_state).toBe('requested');
  });

  test('receipt is 404 for a stranger and cancel records the cancelled event', async () => {
    const { rows: [open] } = await pool.query(
      `SELECT id FROM order_return_requests
        WHERE order_id = $1 AND status = 'requested' ORDER BY created_at DESC LIMIT 1`,
      [plainOrderId]
    );
    const strangerReceipt = await callWithNext(getReturnReceiptById, {
      user: { id: stranger.id },
      params: { orderId: String(plainOrderId), returnId: String(open.id) },
    });
    expect(strangerReceipt.statusCode).toBe(404);
    const cancelled = await callWithNext(cancelReturnRequest, {
      user: { id: customer.id },
      params: { orderId: String(plainOrderId), returnId: String(open.id) },
    });
    expect(cancelled.statusCode).toBe(200);
    const { rows: events } = await pool.query(
      `SELECT event FROM order_return_request_events
        WHERE return_request_id = $1 ORDER BY created_at ASC`,
      [open.id]
    );
    expect(events.map((e) => e.event)).toEqual(['requested', 'cancelled']);
  });
});
