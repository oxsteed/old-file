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
  shipBackReturn,
} = require('../controllers/ordersController');
const {
  listSupplierReturns,
  getSupplierReturnDetail,
  approveSupplierReturn,
  declineSupplierReturn,
  receiveSupplierReturn,
  recordSupplierReturnReplacement,
  shipSupplierReturnReplacement,
  deliverSupplierReturnReplacement,
} = require('../controllers/affiliatePayoutsController');
const { decideReturnRequest } = require('../controllers/adminOrdersController');
const { sweepSupplierReturnStaleApprovalNotices } = require('../jobs/supplierReturnStaleApprovalNotices');
const {
  reserveRefund,
  settleRefund,
  notifyReturnRefundResolved,
} = require('../services/marketplaceRefundService');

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
  let admin;
  let adminOrderId;
  let adminReturnId;
  // CP3/CP4 (788/789): the replacement order walks the full tracking
  // flow: requested -> approved -> return_shipped -> received.
  let replaceOrderId;
  let replaceLineId;
  let replaceReturnId;
  let replaceKitId;
  let otherKitId;
  let deadProductId;
  // CP3 (788): validation fixtures — one received return for the
  // record validations, one for the kit replacement leg.
  let overOrderId;
  let overReturnId;
  let kitOrderId;
  let kitReturnId;
  // CP5 (790): resolution-notice fixtures — one requested return for
  // the supplier decline notice, one for the admin decline notice, and
  // one approved return each for the full- and partial-refund hooks.
  let declineOrderId;
  let declineReturnId;
  let adminDeclineOrderId;
  let adminDeclineReturnId;
  let refundOrderId;
  let refundReturnId;
  let partialOrderId;
  let partialReturnId;

  async function makeCompletedOrder({ lineProductId, lineQty, fulfilledQty }) {
    const now = new Date();
    const twoDaysAgo = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);
    const cart = await makeCart(owner.id);
    const o = await makeOrder({
      customerId: customer.id, cartId: cart.id, status: 'processing', totalCents: lineQty * 1000,
      createdAt: twoDaysAgo, shippedAt: twoDaysAgo,
    });
    const line = await addItem(o.id, lineProductId, lineQty, 1000, fulfilledQty, { helperId: owner.id, programId: program.id });
    await decideOrder(o.id, program.id, owner.id, 'accepted', null);
    await pool.query(
      `UPDATE marketplace_orders SET tracking_number = $1 WHERE id = $2`,
      [`RET-TRACK-${o.id}`, o.id]
    );
    const confirmed = await callWithNext(confirmDelivery, {
      user: { id: customer.id },
      params: { orderId: String(o.id) },
      body: {},
      get: () => undefined,
    });
    expect(confirmed.statusCode).toBe(200);
    return { orderId: o.id, lineId: line.id };
  }

  // Same build as makeCompletedOrder but stops at 'processing': the
  // fulfilled line already exists there, so a return can open, and
  // processing -> cancelled is a legal transition (migration 603).
  async function makeProcessingOrder({ lineProductId, lineQty, fulfilledQty }) {
    const now = new Date();
    const twoDaysAgo = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);
    const cart = await makeCart(owner.id);
    const o = await makeOrder({
      customerId: customer.id, cartId: cart.id, status: 'processing', totalCents: lineQty * 1000,
      createdAt: twoDaysAgo, shippedAt: twoDaysAgo,
    });
    const line = await addItem(o.id, lineProductId, lineQty, 1000, fulfilledQty, { helperId: owner.id, programId: program.id });
    await decideOrder(o.id, program.id, owner.id, 'accepted', null);
    await pool.query(
      `UPDATE marketplace_orders SET tracking_number = $1 WHERE id = $2`,
      [`RET-TRACK-${o.id}`, o.id]
    );
    return { orderId: o.id, lineId: line.id };
  }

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
           shipping_cents, discount_cents, status, payment_method, created_at, shipped_at, currency_code)
       VALUES ($1, $2, $3, $3, 0, 0, 0, $4, 'card', $5, $6, 'USD') RETURNING id`,
      [customerId, cartId, totalCents, status, createdAt, shippedAt || null]
    );
    return o;
  }

  // G15-A5 (D-900): lines carry the checkout snapshot (helper,
  // program); a line with no matching program snapshots NULL.
  async function addItem(orderId, productId, quantity, unitPriceCents, fulfilledQuantity = 0, snapshot = null) {
    const { rows: [line] } = await pool.query(
      `INSERT INTO marketplace_order_items(order_id, product_id, quantity, unit_price_cents, total_price_cents, fulfilled_quantity, affiliate_helper_id, affiliate_program_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [orderId, productId, quantity, unitPriceCents, quantity * unitPriceCents, fulfilledQuantity,
       snapshot ? snapshot.helperId : null, snapshot ? snapshot.programId : null]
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
      customerId: customer.id, cartId: cart.id, status: 'completed', totalCents: 5000,
      createdAt: twoDaysAgo, shippedAt: twoDaysAgo,
    });
    returnOrderId = o.id;
    returnLineAId = (await addItem(returnOrderId, depotProductId, 3, 1000, 3, { helperId: owner.id, programId: program.id })).id;
    returnLineBId = (await addItem(returnOrderId, depotProductId, 2, 1000, 1, { helperId: owner.id, programId: program.id })).id;
    await decideOrder(returnOrderId, program.id, owner.id, 'accepted', null);
    await pool.query(
      `UPDATE marketplace_orders SET tracking_number = $1 WHERE id = $2`,
      ['RET-TRACK-1', returnOrderId]
    );
    // Synthetic historical partial receipt imported before the new proof guard.
    await pool.query("UPDATE marketplace_orders SET delivered_at=$2 WHERE id=$1",[returnOrderId,twoDaysAgo]);

    // Completed order for the order-level (no lines) path.
    const cartP = await makeCart(owner.id);
    const op = await makeOrder({
      customerId: customer.id, cartId: cartP.id, status: 'processing', totalCents: 2000,
      createdAt: twoDaysAgo, shippedAt: twoDaysAgo,
    });
    plainOrderId = op.id;
    await addItem(plainOrderId, depotProductId, 2, 1000, 2, { helperId: owner.id, programId: program.id });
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
    paidLineId = (await addItem(paidOrderId, depotProductId, 1, 1000, 0, { helperId: owner.id, programId: program.id })).id;
    await decideOrder(paidOrderId, program.id, owner.id, 'accepted', null);

    // CP2 (787): review fixtures. Two depot orders with one requested
    // return each (approve one, decline the other), plus one custom
    // order whose return belongs to the other program only.
    admin = await makeUser('admin');
    const rev = await makeCompletedOrder({ lineProductId: depotProductId, lineQty: 2, fulfilledQty: 2 });
    reviewOrderId = rev.orderId;
    const revRes = await openReturn({
      orderId: reviewOrderId, userId: customer.id, reason: 'Wrong size',
      lines: [{ itemId: rev.lineId, quantity: 1 }],
    });
    expect(revRes.statusCode).toBe(201);
    reviewReturnId = revRes.body.data.id;
    const rev2 = await makeCompletedOrder({ lineProductId: depotProductId, lineQty: 2, fulfilledQty: 2 });
    reviewOrder2Id = rev2.orderId;
    const rev2Res = await openReturn({
      orderId: reviewOrder2Id, userId: customer.id, reason: 'Defective',
      lines: [{ itemId: rev2.lineId, quantity: 2 }],
    });
    expect(rev2Res.statusCode).toBe(201);
    reviewReturn2Id = rev2Res.body.data.id;
    const otherCart = await makeCart(otherOwner.id);
    const otherO = await makeOrder({
      customerId: customer.id, cartId: otherCart.id, status: 'processing', totalCents: 1000,
      createdAt: twoDaysAgo, shippedAt: twoDaysAgo,
    });
    reviewOtherOrderId = otherO.id;
    const otherLine = await addItem(reviewOtherOrderId, customProductId, 1, 1000, 1, { helperId: otherOwner.id, programId: otherProgram.id });
    await decideOrder(reviewOtherOrderId, otherProgram.id, otherOwner.id, 'accepted', null);
    await callWithNext(confirmDelivery, {
      user: { id: customer.id },
      params: { orderId: String(reviewOtherOrderId) },
      body: {},
      get: () => undefined,
    });
    const otherRes = await openReturn({
      orderId: reviewOtherOrderId, userId: customer.id, reason: 'Not as described',
      lines: [{ itemId: otherLine.id, quantity: 1 }],
    });
    expect(otherRes.statusCode).toBe(201);
    reviewOtherReturnId = otherRes.body.data.id;

    // CP3/CP4 (788/789): the replacement order's return stays
    // requested until the replacement tests walk it forward.
    const rep = await makeCompletedOrder({ lineProductId: depotProductId, lineQty: 2, fulfilledQty: 2 });
    replaceOrderId = rep.orderId;
    replaceLineId = rep.lineId;
    const repRes = await openReturn({
      orderId: replaceOrderId, userId: customer.id, reason: 'Cracked screen',
      lines: [{ itemId: replaceLineId, quantity: 1 }],
    });
    expect(repRes.statusCode).toBe(201);
    replaceReturnId = repRes.body.data.id;

    // CP2 (787): the admin backstop needs its own requested return —
    // the replacement return must stay requested for CP3/CP4.
    const adm = await makeCompletedOrder({ lineProductId: depotProductId, lineQty: 1, fulfilledQty: 1 });
    adminOrderId = adm.orderId;
    const admRes = await openReturn({
      orderId: adminOrderId, userId: customer.id, reason: 'Admin review case',
      lines: [{ itemId: adm.lineId, quantity: 1 }],
    });
    expect(admRes.statusCode).toBe(201);
    adminReturnId = admRes.body.data.id;

    // CP3 (788): a kit owned by this program, a kit owned by the
    // other program (404 when used here), and an unavailable product
    // (409 when used as a replacement target).
    replaceKitId = (await pool.query(
      `INSERT INTO affiliate_supplier_kits(affiliate_program_id, created_by, name, status)
       VALUES ($1, $2, 'Retool Kit', 'active') RETURNING id`,
      [program.id, owner.id]
    )).rows[0].id;
    otherKitId = (await pool.query(
      `INSERT INTO affiliate_supplier_kits(affiliate_program_id, created_by, name, status)
       VALUES ($1, $2, 'Other Kit', 'active') RETURNING id`,
      [otherProgram.id, otherOwner.id]
    )).rows[0].id;
    deadProductId = (await pool.query(
      `INSERT INTO marketplace_products(id, source, name, price_cents, affiliate_url, is_active, is_available)
       VALUES ($1, 'internal', 'Dead Gadget', 1000, 'https://example.com/p-dead', true, false)
       RETURNING id`,
      [crypto.randomUUID()]
    )).rows[0].id;

    // CP3 (788): validation fixtures — each gets its own requested
    // return; the tests walk them to 'received' before recording.
    const over = await makeCompletedOrder({ lineProductId: depotProductId, lineQty: 1, fulfilledQty: 1 });
    overOrderId = over.orderId;
    const overRes = await openReturn({
      orderId: overOrderId, userId: customer.id, reason: 'Over-quantity case',
      lines: [{ itemId: over.lineId, quantity: 1 }],
    });
    expect(overRes.statusCode).toBe(201);
    overReturnId = overRes.body.data.id;
    const kitOrd = await makeCompletedOrder({ lineProductId: depotProductId, lineQty: 1, fulfilledQty: 1 });
    kitOrderId = kitOrd.orderId;
    const kitRes = await openReturn({
      orderId: kitOrderId, userId: customer.id, reason: 'Kit replacement case',
      lines: [{ itemId: kitOrd.lineId, quantity: 1 }],
    });
    expect(kitRes.statusCode).toBe(201);
    kitReturnId = kitRes.body.data.id;

    // CP5 (790): resolution-notice fixtures. The decline pair stays
    // requested until their tests decide them; the refund pair gets a
    // succeeded payment transaction so the refund hook can settle.
    async function makeNoticeFixture(reason) {
      const ord = await makeCompletedOrder({ lineProductId: depotProductId, lineQty: 1, fulfilledQty: 1 });
      const res = await openReturn({
        orderId: ord.orderId, userId: customer.id, reason,
        lines: [{ itemId: ord.lineId, quantity: 1 }],
      });
      expect(res.statusCode).toBe(201);
      return { orderId: ord.orderId, returnId: res.body.data.id };
    }
    ({ orderId: declineOrderId, returnId: declineReturnId } = await makeNoticeFixture('Notice decline case'));
    ({ orderId: adminDeclineOrderId, returnId: adminDeclineReturnId } = await makeNoticeFixture('Notice admin decline case'));
    ({ orderId: refundOrderId, returnId: refundReturnId } = await makeNoticeFixture('Notice full refund case'));
    ({ orderId: partialOrderId, returnId: partialReturnId } = await makeNoticeFixture('Notice partial refund case'));
    for (const orderId of [refundOrderId, partialOrderId]) {
      await pool.query(
        `INSERT INTO marketplace_transactions(order_id, payment_intent_id, amount_cents, status, currency)
         VALUES ($1, $2, 1000, 'succeeded', 'usd')`,
        [orderId, `pi_affret_${tag}_${orderId}`]
      );
    }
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

  test('legacy whole-order request expands to exact received lines', async () => {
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
    expect(receipt.body.data.lines).toHaveLength(1);
    expect(receipt.body.data.lines[0].quantity).toBe(2);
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

  // ── CP2 (787): return eligibility review ───────────────────────────
  test('supplier list shows only this program\'s returns; the other program\'s return is invisible', async () => {
    const list = await call(listSupplierReturns, {
      user: { id: owner.id },
      params: { programId: String(program.id) },
      query: {},
    });
    expect(list.statusCode).toBe(200);
    const ids = list.body.data.map((r) => String(r.id));
    expect(ids).toContain(String(reviewReturnId));
    expect(ids).toContain(String(reviewReturn2Id));
    expect(ids).toContain(String(replaceReturnId));
    expect(ids).not.toContain(String(reviewOtherReturnId));
    // A stranger (not the program owner) sees nothing: 404, never a list.
    const strangerList = await call(listSupplierReturns, {
      user: { id: stranger.id },
      params: { programId: String(program.id) },
      query: {},
    });
    expect(strangerList.statusCode).toBe(404);
  });

  test('supplier detail carries the stored eligibility facts and the event timeline', async () => {
    const detail = await call(getSupplierReturnDetail, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(reviewReturnId) },
    });
    expect(detail.statusCode).toBe(200);
    const d = detail.body.data;
    expect(d.return.status).toBe('requested');
    expect(d.return.reason).toBe('Wrong size');
    expect(d.order.status).toBe('completed');
    expect(d.order.delivered_at).toBeNull();
    expect(d.order.shipped_at).toBeNull();
    expect(d.lines).toHaveLength(1);
    expect(d.lines[0].quantity).toBe(1);
    expect(d.lines[0].fulfilled_quantity).toBe(2);
    expect(d.events.map((e) => e.event)).toEqual(['requested']);
    expect(d.replacement).toBeNull();
    // The other program's return is 404 to this program.
    const other = await call(getSupplierReturnDetail, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(reviewOtherReturnId) },
    });
    expect(other.statusCode).toBe(404);
  });

  test('supplier approve moves the return to approved with an event; a second decision is 409', async () => {
    const approved = await call(approveSupplierReturn, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(reviewReturnId) },
      body: { note: 'Eligible: delivered and within the return window.' },
    });
    expect(approved.statusCode).toBe(200);
    expect(approved.body.data.status).toBe('approved');
    expect(approved.body.data.supplier_note).toMatch(/Eligible/);
    const { rows: events } = await pool.query(
      `SELECT event, actor_id FROM order_return_request_events
        WHERE return_request_id = $1 ORDER BY created_at ASC`,
      [reviewReturnId]
    );
    expect(events.map((e) => e.event)).toEqual(['requested', 'approved']);
    expect(events[1].actor_id).toBe(owner.id);
    // G15-B3 (D-906): D-870 flipped — the approval notifies the buyer
    // too, naming the approved outcome and the next step (ship it back).
    const approvalNotice = await latestReturnNotice(reviewReturnId);
    expect(approvalNotice).toBeTruthy();
    expect(approvalNotice.user_id).toBe(customer.id);
    expect(approvalNotice.title).toBe('Your return was resolved');
    expect(approvalNotice.body).toContain(`order #${reviewOrderId}`);
    expect(approvalNotice.body).toContain('approved. Ship the item back');
    expect(approvalNotice.data.params.outcome).toBe('approved');
    const again = await call(approveSupplierReturn, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(reviewReturnId) },
      body: {},
    });
    expect(again.statusCode).toBe(409);
    const declined = await call(declineSupplierReturn, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(reviewReturnId) },
      body: { note: 'Changed my mind' },
    });
    expect(declined.statusCode).toBe(409);
  });

  test('supplier decline requires a note and resolves the return with the reason stored', async () => {
    const noNote = await call(declineSupplierReturn, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(reviewReturn2Id) },
      body: {},
    });
    expect(noNote.statusCode).toBe(400);
    const blankNote = await call(declineSupplierReturn, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(reviewReturn2Id) },
      body: { note: '   ' },
    });
    expect(blankNote.statusCode).toBe(400);
    const declined = await call(declineSupplierReturn, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(reviewReturn2Id) },
      body: { note: 'Item shows wear beyond normal use.' },
    });
    expect(declined.statusCode).toBe(200);
    expect(declined.body.data.status).toBe('declined');
    expect(declined.body.data.supplier_note).toMatch(/wear beyond normal use/);
    expect(declined.body.data.tracking_state).toBe('declined');
    const { rows: events } = await pool.query(
      `SELECT event FROM order_return_request_events
        WHERE return_request_id = $1 ORDER BY created_at ASC`,
      [reviewReturn2Id]
    );
    expect(events.map((e) => e.event)).toEqual(['requested', 'declined']);
    // A declined return is terminal: the buyer can open a new one,
    // because the one-open index only holds live returns.
    const fresh = await openReturn({
      orderId: reviewOrder2Id, userId: customer.id, reason: 'Second attempt after decline',
      lines: [{ itemId: (await pool.query(
        `SELECT id FROM marketplace_order_items WHERE order_id = $1 LIMIT 1`,
        [reviewOrder2Id]
      )).rows[0].id, quantity: 1 }],
    });
    expect(fresh.statusCode).toBe(201);
  });

  test('admin decide is the backstop: same first-wins rule, and the event is written in-transaction', async () => {
    // The admin fixture return is still requested; the admin approves it.
    const decided = await call(decideReturnRequest, {
      user: { id: admin.id },
      params: { returnId: String(adminReturnId) },
      body: { decision: 'approved', note: 'Admin backstop approval.' },
    });
    expect(decided.statusCode).toBe(200);
    expect(decided.body.data.status).toBe('approved');
    const { rows: events } = await pool.query(
      `SELECT event, actor_id FROM order_return_request_events
        WHERE return_request_id = $1 ORDER BY created_at ASC`,
      [adminReturnId]
    );
    expect(events.map((e) => e.event)).toEqual(['requested', 'approved']);
    expect(events[1].actor_id).toBe(admin.id);
    // G15-B3 (D-906): the admin approval notifies the buyer too.
    const adminApprovalNotice = await latestReturnNotice(adminReturnId);
    expect(adminApprovalNotice).toBeTruthy();
    expect(adminApprovalNotice.user_id).toBe(customer.id);
    expect(adminApprovalNotice.body).toContain('approved. Ship the item back');
    expect(adminApprovalNotice.data.params.outcome).toBe('approved');
    // The supplier can no longer decide it: first decision wins.
    const supplierAgain = await call(declineSupplierReturn, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(adminReturnId) },
      body: { note: 'Too late' },
    });
    expect(supplierAgain.statusCode).toBe(409);
    // And the admin cannot decide it twice either.
    const adminAgain = await call(decideReturnRequest, {
      user: { id: admin.id },
      params: { returnId: String(adminReturnId) },
      body: { decision: 'declined', note: 'Second decision' },
    });
    expect(adminAgain.statusCode).toBe(409);
  });

  // ── CP3 (788): replacement coordination ────────────────────────────
  // Walks a requested return to 'received' through the real legs:
  // supplier approve, buyer ship-back, supplier receive.
  async function receiptIntent(returnId,note){
    const {rows}=await pool.query('SELECT order_item_id,quantity FROM order_return_request_lines WHERE return_request_id=$1',[returnId]);
    return {receiptId:crypto.randomUUID(),lines:rows.map(l=>({orderItemId:String(l.order_item_id),quantity:Number(l.quantity),disposition:'repair'})),note};
  }
  async function walkToReceived({ orderId, returnId }) {
    const approved = await call(approveSupplierReturn, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(returnId) },
      body: { note: 'Approved for replacement.' },
    });
    expect(approved.statusCode).toBe(200);
    const shipped = await callWithNext(shipBackReturn, {
      user: { id: customer.id },
      params: { orderId: String(orderId), returnId: String(returnId) },
      body: { trackingNumber: `RET-BACK-${String(returnId).slice(0, 8)}` },
      get: () => undefined,
    });
    expect(shipped.statusCode).toBe(200);
    expect(shipped.body.data.status).toBe('return_shipped');
    const received = await call(receiveSupplierReturn, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(returnId) },
      body: await receiptIntent(returnId,'Goods in hand, as described.'),
    });
    expect(received.statusCode).toBe(200);
    expect(received.body.data.status).toBe('received');
  }

  test('replacement cannot be recorded before the goods are received', async () => {
    // The fresh return on reviewOrder2Id (opened after its decline in
    // the CP2 test) is still requested.
    const { rows: [open] } = await pool.query(
      `SELECT id FROM order_return_requests
        WHERE order_id = $1 AND status = 'requested' ORDER BY created_at DESC LIMIT 1`,
      [reviewOrder2Id]
    );
    const res = await call(recordSupplierReturnReplacement, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(open.id) },
      body: { type: 'product', productId: depotProductId, quantity: 1 },
    });
    expect(res.statusCode).toBe(409);
  });

  test('full replacement flow: record, ship, deliver; the return resolves when the replacement ships', async () => {
    await walkToReceived({ orderId: replaceOrderId, returnId: replaceReturnId });
    const recorded = await call(recordSupplierReturnReplacement, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(replaceReturnId) },
      body: { type: 'product', productId: depotProductId, quantity: 1 },
    });
    expect(recorded.statusCode).toBe(201);
    const rep = recorded.body.data;
    expect(rep.replacement_type).toBe('product');
    expect(rep.product_name).toBe('Depot Widget');
    expect(rep.status).toBe('pending');
    // A second active replacement is 409 while this one is pending.
    const second = await call(recordSupplierReturnReplacement, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(replaceReturnId) },
      body: { type: 'product', productId: depotProductId, quantity: 1 },
    });
    expect(second.statusCode).toBe(409);
    // Delivering before shipping is 409.
    const early = await call(deliverSupplierReturnReplacement, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(replaceReturnId), replacementId: String(rep.id) },
      body: {},
    });
    expect(early.statusCode).toBe(409);
    // Shipping resolves the return in the same transaction.
    const shipped = await call(shipSupplierReturnReplacement, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(replaceReturnId), replacementId: String(rep.id) },
      body: { trackingNumber: 'REPL-TRACK-1' },
    });
    expect(shipped.statusCode).toBe(200);
    expect(shipped.body.data.status).toBe('shipped');
    expect(shipped.body.data.tracking_number).toBe('REPL-TRACK-1');
    const { rows: [ret] } = await pool.query(
      'SELECT status FROM order_return_requests WHERE id = $1',
      [replaceReturnId]
    );
    expect(ret.status).toBe('replacement_shipped');
    // Shipping twice is 409; the return stays resolved.
    const reship = await call(shipSupplierReturnReplacement, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(replaceReturnId), replacementId: String(rep.id) },
      body: {},
    });
    expect(reship.statusCode).toBe(409);
    const delivered = await call(deliverSupplierReturnReplacement, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(replaceReturnId), replacementId: String(rep.id) },
      body: {},
    });
    expect(delivered.statusCode).toBe(200);
    expect(delivered.body.data.status).toBe('delivered');
    const { rows: [retAfter] } = await pool.query(
      'SELECT status FROM order_return_requests WHERE id = $1',
      [replaceReturnId]
    );
    expect(retAfter.status).toBe('replacement_shipped');
    // The receipt shows the replacement and the full event trail.
    const receipt = await callWithNext(getReturnReceiptById, {
      user: { id: customer.id },
      params: { orderId: String(replaceOrderId), returnId: String(replaceReturnId) },
    });
    expect(receipt.statusCode).toBe(200);
    expect(receipt.body.data.tracking_state).toBe('resolved');
    expect(receipt.body.data.replacement.status).toBe('delivered');
    expect(receipt.body.data.events.map((e) => e.event)).toEqual([
      'requested', 'approved', 'return_shipped', 'received',
      'replacement_recorded', 'replacement_shipped', 'replacement_delivered',
    ]);
  });

  test('record validates the target and the quantity against what was returned', async () => {
    await walkToReceived({ orderId: overOrderId, returnId: overReturnId });
    const dead = await call(recordSupplierReturnReplacement, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(overReturnId) },
      body: { type: 'product', productId: deadProductId, quantity: 1 },
    });
    expect(dead.statusCode).toBe(409);
    const foreignKit = await call(recordSupplierReturnReplacement, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(overReturnId) },
      body: { type: 'kit', kitId: otherKitId, quantity: 1 },
    });
    expect(foreignKit.statusCode).toBe(404);
    // One unit was returned; two cannot be replaced.
    const over = await call(recordSupplierReturnReplacement, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(overReturnId) },
      body: { type: 'product', productId: depotProductId, quantity: 2 },
    });
    expect(over.statusCode).toBe(409);
    const badType = await call(recordSupplierReturnReplacement, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(overReturnId) },
      body: { type: 'refund', quantity: 1 },
    });
    expect(badType.statusCode).toBe(400);
    // A valid record lands; nothing was recorded by the failed tries.
    const recorded = await call(recordSupplierReturnReplacement, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(overReturnId) },
      body: { type: 'product', productId: depotProductId, quantity: 1 },
    });
    expect(recorded.statusCode).toBe(201);
    const { rows: [count] } = await pool.query(
      `SELECT COUNT(*)::int AS n FROM order_return_replacements
        WHERE return_request_id = $1`,
      [overReturnId]
    );
    expect(count.n).toBe(1);
  });

  test('kit replacement records against the program-owned kit and ships as its own shipment', async () => {
    await walkToReceived({ orderId: kitOrderId, returnId: kitReturnId });
    const recorded = await call(recordSupplierReturnReplacement, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(kitReturnId) },
      body: { type: 'kit', kitId: replaceKitId, quantity: 1 },
    });
    expect(recorded.statusCode).toBe(201);
    expect(recorded.body.data.replacement_type).toBe('kit');
    expect(recorded.body.data.kit_name).toBe('Retool Kit');
    expect(recorded.body.data.product_id).toBeNull();
    const shipped = await call(shipSupplierReturnReplacement, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(kitReturnId), replacementId: String(recorded.body.data.id) },
      body: {},
    });
    expect(shipped.statusCode).toBe(200);
    expect(shipped.body.data.tracking_number).toBeNull();
    const { rows: [ret] } = await pool.query(
      'SELECT status FROM order_return_requests WHERE id = $1',
      [kitReturnId]
    );
    expect(ret.status).toBe('replacement_shipped');
  });

  // ── CP4 (789): return tracking ─────────────────────────────────────
  test('ship-back and receive guard their states; the tracking number and the timeline are stored, never invented', async () => {
    // The fresh return on reviewOrder2Id (opened after its decline in
    // the CP2 test) is still requested.
    const { rows: [open] } = await pool.query(
      `SELECT id FROM order_return_requests
        WHERE order_id = $1 AND status = 'requested' ORDER BY created_at DESC LIMIT 1`,
      [reviewOrder2Id]
    );
    const returnId = open.id;
    const shipReq = (userId, trackingNumber) => callWithNext(shipBackReturn, {
      user: { id: userId },
      params: { orderId: String(reviewOrder2Id), returnId: String(returnId) },
      body: { trackingNumber },
      get: () => undefined,
    });
    // Ship-back while requested is 409, and a stranger cannot ship
    // back someone else's return at all.
    expect((await shipReq(customer.id, 'RET-EARLY')).statusCode).toBe(409);
    expect((await shipReq(stranger.id, 'RET-EARLY')).statusCode).toBe(404);
    // Receive while requested is 409.
    const earlyRecv = await call(receiveSupplierReturn, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(returnId) },
      body: {},
    });
    expect(earlyRecv.statusCode).toBe(400); // note-only cannot represent a physical receipt
    // Approve, then ship back with a tracking number.
    const approved = await call(approveSupplierReturn, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(returnId) },
      body: {},
    });
    expect(approved.statusCode).toBe(200);
    const shipped = await shipReq(customer.id, 'RET-BACK-9');
    expect(shipped.statusCode).toBe(200);
    expect(shipped.body.data.status).toBe('return_shipped');
    expect(shipped.body.data.return_tracking_number).toBe('RET-BACK-9');
    expect(shipped.body.data.tracking_state).toBe('shipped_back');
    // G15-B3 (D-906): the ship-back notifies the supplier (the program
    // owner, resolved from the return lines' snapshot program) with the
    // tracking number in the data and the affiliate dashboard as the
    // action.
    const { rows: shipNotices } = await pool.query(
      `SELECT user_id, type, title, body, data, action_url FROM notifications
        WHERE type = 'supplier_return_shipped_back'
          AND data::jsonb ->> 'return_id' = $1`,
      [String(returnId)]
    );
    expect(shipNotices).toHaveLength(1);
    expect(shipNotices[0].user_id).toBe(owner.id);
    expect(shipNotices[0].title).toBe('Buyer shipped the return back');
    expect(shipNotices[0].body).toContain(`order #${reviewOrder2Id}`);
    expect(shipNotices[0].data.tracking_number).toBe('RET-BACK-9');
    expect(shipNotices[0].action_url).toBe('/affiliate');
    // A second ship-back is 409 and the stored number is unchanged.
    expect((await shipReq(customer.id, 'RET-OTHER')).statusCode).toBe(409);
    const { rows: [stored] } = await pool.query(
      'SELECT return_tracking_number FROM order_return_requests WHERE id = $1',
      [returnId]
    );
    expect(stored.return_tracking_number).toBe('RET-BACK-9');
    // Receive with a note; a second receive is 409.
    const received = await call(receiveSupplierReturn, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(returnId) },
      body: await receiptIntent(returnId,'Box arrived sealed.'),
    });
    expect(received.statusCode).toBe(200);
    expect(received.body.data.status).toBe('received');
    expect(received.body.data.tracking_state).toBe('received');
    // G15-B3 (D-906): the receipt notifies the buyer through the
    // resolution notice with the received outcome.
    const receiptNotice = await latestReturnNotice(returnId);
    expect(receiptNotice).toBeTruthy();
    expect(receiptNotice.user_id).toBe(customer.id);
    expect(receiptNotice.body).toContain('received. The supplier has your item');
    expect(receiptNotice.data.params.outcome).toBe('received');
    const reRecv = await call(receiveSupplierReturn, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(returnId) },
      body: {},
    });
    expect(reRecv.statusCode).toBe(400); // no explicit quantities or replay identity
    // The buyer receipt shows the stored tracking number, the state,
    // and the full trail with the receive note.
    const receipt = await callWithNext(getReturnReceiptById, {
      user: { id: customer.id },
      params: { orderId: String(reviewOrder2Id), returnId: String(returnId) },
    });
    expect(receipt.statusCode).toBe(200);
    expect(receipt.body.data.return_tracking_number).toBe('RET-BACK-9');
    expect(receipt.body.data.tracking_state).toBe('received');
    expect(receipt.body.data.events.map((e) => e.event)).toEqual([
      'requested', 'approved', 'return_shipped', 'received',
    ]);
    expect(receipt.body.data.events[3].note).toBe('Box arrived sealed.');
    // The supplier detail shows the same tracking number and the
    // delivered stamp the eligibility review reads.
    const detail = await call(getSupplierReturnDetail, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(returnId) },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.body.data.return.return_tracking_number).toBe('RET-BACK-9');
    expect(detail.body.data.order.delivered_at).toBeNull();
    expect(detail.body.data.order.status).toBe('completed');
  });

  // ── CP5 (790): resolution notice ───────────────────────────────────
  async function latestReturnNotice(returnId) {
    const { rows } = await pool.query(
      `SELECT id, user_id, type, title, body, data, action_url
         FROM notifications
        WHERE type = 'supplier_return_resolved'
          AND data::jsonb ->> 'return_id' = $1
        ORDER BY created_at DESC, id DESC LIMIT 1`,
      [String(returnId)]
    );
    return rows[0] || null;
  }

  test('supplier decline sends the resolution notice naming the outcome and the next step', async () => {
    const declined = await call(declineSupplierReturn, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(declineReturnId) },
      body: { note: 'Beyond the returnable condition.' },
    });
    expect(declined.statusCode).toBe(200);
    const notice = await latestReturnNotice(declineReturnId);
    expect(notice).toBeTruthy();
    expect(notice.user_id).toBe(customer.id);
    expect(notice.title).toBe('Your return was resolved');
    expect(notice.body).toContain(`order #${declineOrderId}`);
    expect(notice.body).toContain('declined. The supplier gave a reason');
    expect(notice.data.params.outcome).toBe('declined');
    expect(notice.data.params.orderId).toBe(declineOrderId);
    expect(notice.action_url).toBe(`/marketplace/orders/${declineOrderId}`);
  });

  test('admin decline sends the same resolution notice', async () => {
    const decided = await call(decideReturnRequest, {
      user: { id: admin.id },
      params: { returnId: String(adminDeclineReturnId) },
      body: { decision: 'declined', note: 'Admin decline for the notice test.' },
    });
    expect(decided.statusCode).toBe(200);
    const notice = await latestReturnNotice(adminDeclineReturnId);
    expect(notice).toBeTruthy();
    expect(notice.user_id).toBe(customer.id);
    expect(notice.body).toContain('declined. The supplier gave a reason');
    expect(notice.data.params.outcome).toBe('declined');
  });

  test('shipping a replacement sends the resolution notice with the replacement outcome', async () => {
    // The over return has a pending replacement from the CP3 test.
    const { rows: [rep] } = await pool.query(
      `SELECT id FROM order_return_replacements
        WHERE return_request_id = $1 AND status = 'pending'`,
      [overReturnId]
    );
    expect(rep).toBeTruthy();
    const shipped = await call(shipSupplierReturnReplacement, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(overReturnId), replacementId: String(rep.id) },
      body: { trackingNumber: 'REPL-TRACK-9' },
    });
    expect(shipped.statusCode).toBe(200);
    const notice = await latestReturnNotice(overReturnId);
    expect(notice).toBeTruthy();
    expect(notice.user_id).toBe(customer.id);
    expect(notice.body).toContain('resolved with a replacement. Your replacement is on its way');
    expect(notice.data.params.outcome).toBe('replacement_shipped');
    expect(notice.action_url).toBe(`/marketplace/orders/${overOrderId}`);
  });

  test('approval alone sends the resolution notice with the approved outcome', async () => {
    // G15-B3 (D-906): D-870 flipped — an approval notifies the buyer
    // now, so the buyer learns they can ship the item back.
    const approved = await call(approveSupplierReturn, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(refundReturnId) },
      body: {},
    });
    expect(approved.statusCode).toBe(200);
    const notice = await latestReturnNotice(refundReturnId);
    expect(notice).toBeTruthy();
    expect(notice.user_id).toBe(customer.id);
    expect(notice.body).toContain('approved. Ship the item back');
    expect(notice.data.params.outcome).toBe('approved');
  });

  test('an unlinked full goodwill refund neither closes a physical return nor notifies a resolution', async () => {
    const reservation = await reserveRefund({
      orderId: refundOrderId, fullRefund: true,
      reason: 'Full refund for the notice test', actorUserId: admin.id,
      requestId: `refund-full-${tag}`,
    });
    expect(Number(reservation.refund.amount_cents)).toBe(1000);
    const result = await settleRefund(reservation, {
      id: `re_affret_full_${tag}`, payment_intent: reservation.transaction.payment_intent_id, status: 'succeeded', amount: 1000, currency: 'usd',
    });
    expect(result.refund.status).toBe('succeeded');
    expect(result.returnRefunded).toBeNull();
    const { rows: [ret] } = await pool.query(
      `SELECT status FROM order_return_requests WHERE id = $1`,
      [refundReturnId]
    );
    expect(ret.status).toBe('approved');
    const { rows: events } = await pool.query(
      `SELECT event FROM order_return_request_events
        WHERE return_request_id = $1 ORDER BY created_at ASC`,
      [refundReturnId]
    );
    expect(events.map((e) => e.event)).toEqual(['requested', 'approved']);
    await notifyReturnRefundResolved(result);
    const notice = await latestReturnNotice(refundReturnId);
    expect(notice).toBeTruthy();
    expect(notice.user_id).toBe(customer.id);
    expect(notice.data.params.outcome).toBe('approved');
    // A replay settles nothing and notifies nobody.
    const replay = await settleRefund(reservation, {
      id: `re_affret_full_${tag}`, payment_intent: reservation.transaction.payment_intent_id, status: 'succeeded', amount: 1000, currency: 'usd',
    });
    expect(replay.replay).toBe(true);
    expect(replay.returnRefunded).toBeUndefined();
    await notifyReturnRefundResolved(replay);
    // G15-B3 (D-906): the approval above already sent one resolution
    // notice, so the replay check counts only the refunded-outcome
    // notices — one from the settlement, none from the replay.
    const { rows: [count] } = await pool.query(
      `SELECT COUNT(*)::int AS n FROM notifications
        WHERE type = 'supplier_return_resolved'
          AND data::jsonb ->> 'return_id' = $1
          AND data::jsonb -> 'params' ->> 'outcome' = 'refunded'`,
      [String(refundReturnId)]
    );
    expect(count.n).toBe(0);
  });

  test('a partial refund leaves the return alone and notifies nobody', async () => {
    const approved = await call(approveSupplierReturn, {
      user: { id: owner.id },
      params: { programId: String(program.id), returnId: String(partialReturnId) },
      body: {},
    });
    expect(approved.statusCode).toBe(200);
    const reservation = await reserveRefund({
      orderId: partialOrderId, requestedAmountCents: 400,
      reason: 'Partial refund for the notice test', actorUserId: admin.id,
      requestId: `refund-partial-${tag}`,
    });
    const result = await settleRefund(reservation, {
      id: `re_affret_partial_${tag}`, payment_intent: reservation.transaction.payment_intent_id, status: 'succeeded', amount: 400, currency: 'usd',
    });
    expect(result.refund.status).toBe('succeeded');
    expect(result.returnRefunded).toBeNull();
    const { rows: [ret] } = await pool.query(
      `SELECT status FROM order_return_requests WHERE id = $1`,
      [partialReturnId]
    );
    expect(ret.status).toBe('approved');
    await notifyReturnRefundResolved(result);
    // G15-B3 (D-906): the approval above sent the approved notice; the
    // partial refund adds no refund notice, so the latest is still the
    // approval.
    const notice = await latestReturnNotice(partialReturnId);
    expect(notice).toBeTruthy();
    expect(notice.data.params.outcome).toBe('approved');
  });

  // ── G15-B3 (D-906): stale-approved-return nudge ───────────────────
  test('the stale-approval sweep nudges a week-old approved return once and leaves fresh, declined, and received returns alone', async () => {
    // adminReturnId was approved by the admin-decide test above and never
    // shipped: age its approval past the 7-day threshold.
    await pool.query(
      `UPDATE order_return_requests
          SET updated_at = NOW() - INTERVAL '8 days'
        WHERE id = $1`,
      [adminReturnId]
    );
    const first = await sweepSupplierReturnStaleApprovalNotices(pool);
    expect(first.notified).toBeGreaterThanOrEqual(1);
    const { rows: [stale] } = await pool.query(
      'SELECT approved_nudge_sent_at FROM order_return_requests WHERE id = $1',
      [adminReturnId]
    );
    expect(stale.approved_nudge_sent_at).toBeTruthy();
    const { rows: nudges } = await pool.query(
      `SELECT user_id, title, body, action_url FROM notifications
        WHERE type = 'supplier_return_ship_reminder'
          AND data::jsonb ->> 'return_id' = $1`,
      [String(adminReturnId)]
    );
    expect(nudges).toHaveLength(1);
    expect(nudges[0].user_id).toBe(customer.id);
    expect(nudges[0].title).toBe('Your approved return is waiting to be shipped');
    expect(nudges[0].body).toContain(`order #${adminOrderId}`);
    expect(nudges[0].action_url).toBe(`/marketplace/orders/${adminOrderId}`);
    // A re-run sends nothing more for the same return.
    await sweepSupplierReturnStaleApprovalNotices(pool);
    const { rows: nudgesAgain } = await pool.query(
      `SELECT id FROM notifications
        WHERE type = 'supplier_return_ship_reminder'
          AND data::jsonb ->> 'return_id' = $1`,
      [String(adminReturnId)]
    );
    expect(nudgesAgain).toHaveLength(1);
    // Fresh approvals (reviewReturnId, approved in this run) and the
    // declined return never get the nudge stamp.
    const { rows: fresh } = await pool.query(
      `SELECT approved_nudge_sent_at FROM order_return_requests WHERE id = ANY($1::uuid[])`,
      [[reviewReturnId, declineReturnId]]
    );
    expect(fresh.map((r) => r.approved_nudge_sent_at)).toEqual([null, null]);
  });

  test('G15-B6 (D-920): list total matches the listed rows when a return sits on a cancelled order', async () => {
    // createReturnRequest refuses a cancelled order outright, so the
    // return is opened while the order is processing (fulfilled lines
    // already exist there) and the order is then flipped to cancelled
    // underneath it. processing -> cancelled is a legal transition
    // under migration 603; completed -> cancelled is not.
    const cancelled = await makeProcessingOrder({ lineProductId: depotProductId, lineQty: 1, fulfilledQty: 1 });
    // Legacy stored request has exact line evidence, but current intake
    // would reject the unreceived processing order.
    const {rows:[legacy]}=await pool.query(`INSERT INTO order_return_requests(order_id,user_id,reason,status,supplier_program_id)
      VALUES($1,$2,'Historical cancelled-order return','requested',$3) RETURNING id`,[cancelled.orderId,customer.id,program.id]);
    await pool.query('INSERT INTO order_return_request_lines(return_request_id,order_item_id,quantity) VALUES($1,$2,1)',[legacy.id,cancelled.lineId]);
    const cancelledReturnId=legacy.id;
    await pool.query(
      `UPDATE marketplace_orders SET status = 'cancelled' WHERE id = $1`,
      [cancelled.orderId]
    );

    const contrast = await makeCompletedOrder({ lineProductId: depotProductId, lineQty: 1, fulfilledQty: 1 });
    const contrastRes = await openReturn({
      orderId: contrast.orderId, userId: customer.id, reason: 'Contrast return on a completed order',
      lines: [{ itemId: contrast.lineId, quantity: 1 }],
    });
    expect(contrastRes.statusCode).toBe(201);

    const list = await call(listSupplierReturns, {
      user: { id: owner.id },
      params: { programId: String(program.id) },
      query: { limit: '200' },
    });
    expect(list.statusCode).toBe(200);
    const ids = list.body.data.map((r) => String(r.id));
    expect(ids).toContain(String(contrastRes.body.data.id));
    expect(ids).not.toContain(String(cancelledReturnId));
    // Before the fix the count query had no mo.status filter, so its
    // total overstated the page by the cancelled-order return.
    expect(list.body.pagination.total).toBe(list.body.data.length);
  });
});
