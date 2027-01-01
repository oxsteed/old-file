'use strict';

// Group 15 Slice 6f checkpoints 1-3 (D-838..D-842): shipment status
// (776) + tracking update (777) + partial fulfillment (778) + delay
// notice (779) + delivery confirmation (780) — real-database
// execution tests.
//
// Verify-first: marketplace_orders already carries shipped_at and
// tracking_number (migration 134) and order_action_log, but only the
// admin mark-shipped leg writes them; no supplier leg exists.
// marketplace_order_items.status exists with no writers. No deadline
// exists anywhere (D-836), so a delay is a supplier-flagged state.
// Nothing sets an order to 'completed' today, so delivery
// confirmation is the first completion leg, and it must follow the
// migration-603 graph (processing -> completed only).
//
// Explicit opt-in to the shared disposable synthetic database; never
// load .env. Controllers are invoked directly (no HTTP, no rate
// limiter), the same pattern as affiliateSupplierOrders.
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
  shipSupplierOrder,
  fulfillSupplierOrderLines,
  raiseSupplierOrderDelay,
  resolveSupplierOrderDelay,
  acceptSupplierOrder,
  declineSupplierOrder,
} = require('../controllers/affiliatePayoutsController');
const { getMarketplaceOrder } = require('../controllers/cartCheckoutController');
const { confirmDelivery } = require('../controllers/ordersController');

test('affiliate supplier fulfillment DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('supplier shipment against the real database', () => {
  const tag = crypto.randomBytes(8).toString('hex');
  let owner;
  let stranger;
  let otherOwner;
  let customer;
  let program;
  let otherProgram;
  let depotProductId;
  let shipOrderId;
  let undecidedOrderId;
  let declinedOrderId;
  let pendingOrderId;
  let processingOrderId;
  let otherProgramOrderId;
  let processingShippedAt;
  // Slice 6f checkpoint 2 (778, D-840): partial fulfillment fixtures.
  // The fulfill order has two depot lines (qty 3 and qty 2); the
  // undecided order has one line and no decision; the other-program
  // line is read off the other program's order above.
  let fulfillOrderId;
  let fulfillLineAId;
  let fulfillLineBId;
  let fulfillUndecidedOrderId;
  let fulfillUndecidedLineId;
  let fulfillOtherLineId;
  // Slice 6f checkpoint 3 (779/780, D-841/D-842): delay + delivery
  // confirmation fixtures. The delay order is paid + accepted; the
  // undecided order has no decision. shipOrderId (shipped in the CP1
  // tests, status processing) is the confirm-delivery order.
  let delayOrderId;
  let delayUndecidedOrderId;
  let delayUndecidedLineId;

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

  // ordersController handlers take (req, res, next) and forward errors
  // with next(err); capture the AppError on the response like the
  // route's error middleware would.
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

  async function makeUser(role = 'helper') {
    const id = crypto.randomUUID();
    const label = `affful-${tag}-${id.slice(0, 8)}`;
    const { rows: [u] } = await pool.query(
      `INSERT INTO users(id, email, password_hash, first_name, last_name, role, email_verified, is_active,
         w9_completed, didit_status, didit_verified_at, referral_code)
       VALUES ($1, $2, 'synthetic-fixture', 'Synthetic', 'Ful', $3, true, true,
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
      [userId, programType, `affful-${tag}-${programType}`]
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

  async function makeOrder({ customerId, cartId, status, totalCents, createdAt, completedAt, shippedAt }) {
    const { rows: [o] } = await pool.query(
      `INSERT INTO marketplace_orders(customer_id, cart_id, total_cents, subtotal_cents, tax_cents,
           shipping_cents, discount_cents, status, payment_method, created_at, completed_at, shipped_at)
       VALUES ($1, $2, $3, $3, 0, 0, 0, $4, 'card', $5, $6, $7) RETURNING id`,
      [customerId, cartId, totalCents, status, createdAt, completedAt, shippedAt || null]
    );
    return o;
  }

  // G15-A5 (D-900): lines carry the checkout snapshot (helper,
  // program); a line with no matching program snapshots NULL.
  async function addItem(orderId, productId, quantity, unitPriceCents, snapshot = null) {
    const { rows: [line] } = await pool.query(
      `INSERT INTO marketplace_order_items(order_id, product_id, quantity, unit_price_cents, total_price_cents, affiliate_helper_id, affiliate_program_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [orderId, productId, quantity, unitPriceCents, quantity * unitPriceCents,
       snapshot ? snapshot.helperId : null, snapshot ? snapshot.programId : null]
    );
    return line;
  }

  async function decide(orderId, programId, userId, decision, reason) {
    await pool.query(
      `INSERT INTO affiliate_supplier_order_decisions
         (affiliate_program_id, order_id, decision, decided_by, reason)
       VALUES ($1, $2, $3, $4, $5)`,
      [programId, orderId, decision, userId, reason || null]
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

    const now = new Date();
    const twoDaysAgo = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);

    // Paid + accepted: shippable.
    const cart1 = await makeCart(owner.id);
    const o1 = await makeOrder({
      customerId: customer.id, cartId: cart1.id, status: 'paid', totalCents: 5000,
      createdAt: now, completedAt: now,
    });
    shipOrderId = o1.id;
    await addItem(shipOrderId, depotProductId, 2, 1000, { helperId: owner.id, programId: program.id });
    await decide(shipOrderId, program.id, owner.id, 'accepted', null);

    // Paid + undecided: ship is a 409, never a shipment.
    const cart2 = await makeCart(owner.id);
    const o2 = await makeOrder({
      customerId: customer.id, cartId: cart2.id, status: 'paid', totalCents: 2000,
      createdAt: now, completedAt: now,
    });
    undecidedOrderId = o2.id;
    await addItem(undecidedOrderId, depotProductId, 1, 1000, { helperId: owner.id, programId: program.id });

    // Paid + declined: ship is a 409.
    const cart3 = await makeCart(owner.id);
    const o3 = await makeOrder({
      customerId: customer.id, cartId: cart3.id, status: 'paid', totalCents: 2000,
      createdAt: now, completedAt: now,
    });
    declinedOrderId = o3.id;
    await addItem(declinedOrderId, depotProductId, 1, 1000, { helperId: owner.id, programId: program.id });
    await decide(declinedOrderId, program.id, owner.id, 'declined', 'Out of stock');

    // Pending + accepted: not fulfillable, so the ship leg 404s (the
    // same 404 the 6e decide leg gives an unattributable order).
    const cart4 = await makeCart(owner.id);
    const o4 = await makeOrder({
      customerId: customer.id, cartId: cart4.id, status: 'pending', totalCents: 1000,
      createdAt: now, completedAt: null,
    });
    pendingOrderId = o4.id;
    await addItem(pendingOrderId, depotProductId, 1, 1000, { helperId: owner.id, programId: program.id });
    await decide(pendingOrderId, program.id, owner.id, 'accepted', null);

    // Processing + accepted, already shipped two days ago: re-ship only
    // updates the tracking number, never the shipped date.
    const cart5 = await makeCart(owner.id);
    const o5 = await makeOrder({
      customerId: customer.id, cartId: cart5.id, status: 'processing', totalCents: 3000,
      createdAt: twoDaysAgo, completedAt: twoDaysAgo, shippedAt: twoDaysAgo,
    });
    processingOrderId = o5.id;
    await addItem(processingOrderId, depotProductId, 1, 1000, { helperId: owner.id, programId: program.id });
    await decide(processingOrderId, program.id, owner.id, 'accepted', null);
    await pool.query(
      `UPDATE marketplace_orders SET tracking_number = $1 WHERE id = $2`,
      ['OLD-TRACK-1', processingOrderId]
    );
    processingShippedAt = twoDaysAgo;

    // Another program's order: never shippable by this program.
    const cart6 = await makeCart(otherOwner.id);
    const customProductId = (await makeProduct({
      source: 'internal', affiliateUrl: 'https://example.com/p-custom', name: 'Custom Gadget',
    })).id;
    const o6 = await makeOrder({
      customerId: customer.id, cartId: cart6.id, status: 'paid', totalCents: 4000,
      createdAt: now, completedAt: now,
    });
    otherProgramOrderId = o6.id;
    await addItem(otherProgramOrderId, customProductId, 2, 2000, { helperId: otherOwner.id, programId: otherProgram.id });
    await decide(otherProgramOrderId, otherProgram.id, otherOwner.id, 'accepted', null);
  });

  // Second beforeAll (runs before every test in this describe, after
  // the first): the fulfillment fixtures are their own orders so the
  // ship tests above and the fulfill tests below never share state.
  beforeAll(async () => {
    const now = new Date();
    const cart = await makeCart(owner.id);
    const o = await makeOrder({
      customerId: customer.id, cartId: cart.id, status: 'paid', totalCents: 5000,
      createdAt: now, completedAt: now,
    });
    fulfillOrderId = o.id;
    fulfillLineAId = (await addItem(fulfillOrderId, depotProductId, 3, 1000, { helperId: owner.id, programId: program.id })).id;
    fulfillLineBId = (await addItem(fulfillOrderId, depotProductId, 2, 1000, { helperId: owner.id, programId: program.id })).id;
    await decide(fulfillOrderId, program.id, owner.id, 'accepted', null);

    const cartU = await makeCart(owner.id);
    const ou = await makeOrder({
      customerId: customer.id, cartId: cartU.id, status: 'paid', totalCents: 2000,
      createdAt: now, completedAt: now,
    });
    fulfillUndecidedOrderId = ou.id;
    fulfillUndecidedLineId = (await addItem(fulfillUndecidedOrderId, depotProductId, 2, 1000, { helperId: owner.id, programId: program.id })).id;

    const { rows: [otherLine] } = await pool.query(
      `SELECT id FROM marketplace_order_items WHERE order_id = $1 ORDER BY id ASC LIMIT 1`,
      [otherProgramOrderId]
    );
    fulfillOtherLineId = otherLine.id;
  });

  // Third beforeAll: the delay fixtures are their own orders so the
  // ship/fulfill tests above and the delay tests below never share state.
  beforeAll(async () => {
    const now = new Date();
    const cart = await makeCart(owner.id);
    const o = await makeOrder({
      customerId: customer.id, cartId: cart.id, status: 'paid', totalCents: 2000,
      createdAt: now, completedAt: now,
    });
    delayOrderId = o.id;
    await addItem(delayOrderId, depotProductId, 1, 1000, { helperId: owner.id, programId: program.id });
    await decide(delayOrderId, program.id, owner.id, 'accepted', null);

    const cartU = await makeCart(owner.id);
    const ou = await makeOrder({
      customerId: customer.id, cartId: cartU.id, status: 'paid', totalCents: 2000,
      createdAt: now, completedAt: now,
    });
    delayUndecidedOrderId = ou.id;
    delayUndecidedLineId = (await addItem(delayUndecidedOrderId, depotProductId, 1, 1000, { helperId: owner.id, programId: program.id })).id;
  });

  afterAll(async () => {
    await pool.end();
  });

  test('ship moves an accepted paid order to processing, stamps shipped_at, and notifies the buyer', async () => {
    const res = await call(shipSupplierOrder, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(shipOrderId) },
      body: { trackingNumber: 'TRACK-123', carrier: 'Acme Freight' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe('processing');
    expect(res.body.data.tracking_number).toBe('TRACK-123');
    expect(res.body.data.shipped_at).not.toBeNull();
    expect(res.body.alreadyShipped).toBe(false);
    const { rows: [order] } = await pool.query(
      'SELECT status, shipped_at, tracking_number FROM marketplace_orders WHERE id = $1',
      [shipOrderId]
    );
    expect(order.status).toBe('processing');
    expect(order.tracking_number).toBe('TRACK-123');
    // The shipment is audited in the established order_action_log, with
    // the supplier as performed_by and the carrier in the details.
    const { rows: [log] } = await pool.query(
      `SELECT action_type, action_details, performed_by FROM order_action_log
        WHERE order_id = $1 AND action_type = 'shipped' ORDER BY created_at DESC LIMIT 1`,
      [shipOrderId]
    );
    expect(log).toBeTruthy();
    expect(log.performed_by).toBe(owner.id);
    expect(log.action_details.trackingNumber).toBe('TRACK-123');
    expect(log.action_details.carrier).toBe('Acme Freight');
    expect(log.action_details.shippedBy).toBe('supplier');
    // The buyer got the shipped notice with a non-empty title and the
    // order deep link.
    const { rows: notes } = await pool.query(
      `SELECT title, action_url FROM notifications
        WHERE user_id = $1 AND type = 'supplier_order_shipped'
        ORDER BY created_at DESC LIMIT 1`,
      [customer.id]
    );
    expect(notes).toHaveLength(1);
    expect(notes[0].title).toContain(String(shipOrderId));
    expect(notes[0].action_url).toBe(`/marketplace/orders/${shipOrderId}`);
  });

  test('ship refuses an undecided or declined order with 409 and ships nothing', async () => {
    const undecided = await call(shipSupplierOrder, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(undecidedOrderId) },
      body: { trackingNumber: 'TRACK-X' },
    });
    expect(undecided.statusCode).toBe(409);
    const declined = await call(shipSupplierOrder, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(declinedOrderId) },
      body: { trackingNumber: 'TRACK-X' },
    });
    expect(declined.statusCode).toBe(409);
    const { rows } = await pool.query(
      `SELECT id FROM order_action_log WHERE order_id IN ($1, $2) AND action_type = 'shipped'`,
      [undecidedOrderId, declinedOrderId]
    );
    expect(rows).toHaveLength(0);
  });

  test('ship is 404 for a pending order and for another program order', async () => {
    const pending = await call(shipSupplierOrder, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(pendingOrderId) },
      body: {},
    });
    expect(pending.statusCode).toBe(404);
    const strangerRes = await call(shipSupplierOrder, {
      user: { id: stranger.id },
      params: { programId: String(program.id), orderId: String(shipOrderId) },
      body: {},
    });
    expect(strangerRes.statusCode).toBe(404);
    const otherProgramRes = await call(shipSupplierOrder, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(otherProgramOrderId) },
      body: {},
    });
    expect(otherProgramRes.statusCode).toBe(404);
  });

  test('re-ship on a processing order updates only the tracking number and re-notifies', async () => {
    const res = await call(shipSupplierOrder, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(processingOrderId) },
      body: { trackingNumber: 'TRACK-456', carrier: 'Acme Freight' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.alreadyShipped).toBe(true);
    expect(res.body.data.status).toBe('processing');
    expect(res.body.data.tracking_number).toBe('TRACK-456');
    const { rows: [order] } = await pool.query(
      'SELECT shipped_at, tracking_number FROM marketplace_orders WHERE id = $1',
      [processingOrderId]
    );
    expect(new Date(order.shipped_at).getTime()).toBe(new Date(processingShippedAt).getTime());
    expect(order.tracking_number).toBe('TRACK-456');
    // A new tracking number re-notifies the buyer (the idempotency key
    // carries the tracking value, so the second notice is not deduped).
    const { rows: notes } = await pool.query(
      `SELECT title FROM notifications
        WHERE user_id = $1 AND type = 'supplier_order_shipped'
        ORDER BY created_at DESC`,
      [customer.id]
    );
    expect(notes.length).toBeGreaterThanOrEqual(2);
    expect(notes[0].title).toContain(String(processingOrderId));
  });

  test('ship validates tracking and carrier lengths with 400', async () => {
    const longTracking = await call(shipSupplierOrder, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(undecidedOrderId) },
      body: { trackingNumber: 'x'.repeat(256) },
    });
    expect(longTracking.statusCode).toBe(400);
    const longCarrier = await call(shipSupplierOrder, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(undecidedOrderId) },
      body: { carrier: 'x'.repeat(121) },
    });
    expect(longCarrier.statusCode).toBe(400);
  });

  test('supplier detail carries the stored shipment state, delivered_at null until confirmed', async () => {
    const res = await call(getSupplierOrderDetail, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(shipOrderId) },
      query: {},
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.data.order.shipped_at).not.toBeNull();
    expect(res.body.data.order.tracking_number).toBe('TRACK-123');
    expect(res.body.data.order.delivered_at).toBeNull();
    const inbox = await call(listSupplierOrders, {
      user: { id: owner.id },
      params: { programId: String(program.id) },
      query: { status: 'processing' },
    });
    const row = inbox.body.data.find((r) => String(r.id) === String(shipOrderId));
    expect(row).toBeTruthy();
    expect(row.tracking_number).toBe('TRACK-123');
    expect(row.shipped_at).not.toBeNull();
  });

  // ── Slice 6f checkpoint 2 (778, D-840): partial fulfillment ──
  test('fulfill records a partial line, leaves the rest open, and never touches the order status', async () => {
    const res = await call(fulfillSupplierOrderLines, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(fulfillOrderId) },
      body: { lines: [{ itemId: fulfillLineAId, quantity: 1 }] },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.lines).toHaveLength(1);
    expect(res.body.data.lines[0].fulfilled_quantity).toBe(1);
    expect(res.body.data.lines[0].remaining_quantity).toBe(2);
    expect(res.body.data.lines[0].status).toBe('partial');
    expect(res.body.data.fulfillment).toEqual({ status: 'partial', fulfilled_quantity: 1, total_quantity: 5 });
    expect(res.body.data.orderStatus).toBe('paid');
    const { rows: [order] } = await pool.query(
      'SELECT status FROM marketplace_orders WHERE id = $1',
      [fulfillOrderId]
    );
    expect(order.status).toBe('paid');
    const { rows: [line] } = await pool.query(
      'SELECT fulfilled_quantity, status FROM marketplace_order_items WHERE id = $1',
      [fulfillLineAId]
    );
    expect(Number(line.fulfilled_quantity)).toBe(1);
    expect(line.status).toBe('partial');
    // The fulfillment is audited per line in the established log.
    const { rows: [log] } = await pool.query(
      `SELECT action_type, action_details, performed_by FROM order_action_log
        WHERE order_id = $1 AND action_type = 'line_fulfilled' ORDER BY created_at DESC LIMIT 1`,
      [fulfillOrderId]
    );
    expect(log).toBeTruthy();
    expect(log.performed_by).toBe(owner.id);
    expect(log.action_details.quantity).toBe(1);
    expect(log.action_details.fulfilledQuantity).toBe(1);
    expect(log.action_details.fulfilledBy).toBe('supplier');
  });

  test('fulfill completes the remaining quantities and the summary turns full', async () => {
    const res = await call(fulfillSupplierOrderLines, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(fulfillOrderId) },
      body: { lines: [{ itemId: fulfillLineAId, quantity: 2 }, { itemId: fulfillLineBId, quantity: 2 }] },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.data.fulfillment).toEqual({ status: 'full', fulfilled_quantity: 5, total_quantity: 5 });
    expect(res.body.data.orderStatus).toBe('paid');
    const { rows } = await pool.query(
      'SELECT fulfilled_quantity, status FROM marketplace_order_items WHERE order_id = $1 ORDER BY id ASC',
      [fulfillOrderId]
    );
    expect(rows.map((r) => Number(r.fulfilled_quantity))).toEqual([3, 2]);
    expect(rows.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
    // The supplier detail carries per-line fulfilled state and the
    // derived summary; the inbox row does too.
    const detail = await call(getSupplierOrderDetail, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(fulfillOrderId) },
      query: {},
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.body.data.lines).toHaveLength(2);
    expect(detail.body.data.lines[0].fulfilled_quantity).toBe(3);
    expect(detail.body.data.lines[0].remaining_quantity).toBe(0);
    expect(detail.body.data.lines[0].status).toBe('fulfilled');
    expect(detail.body.data.order.fulfillment).toEqual({ status: 'full', fulfilled_quantity: 5, total_quantity: 5 });
  });

  test('fulfill refuses to over-fulfill a line with 409 and changes nothing', async () => {
    const res = await call(fulfillSupplierOrderLines, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(fulfillOrderId) },
      body: { lines: [{ itemId: fulfillLineAId, quantity: 1 }] },
    });
    expect(res.statusCode).toBe(409);
    const { rows: [line] } = await pool.query(
      'SELECT fulfilled_quantity, status FROM marketplace_order_items WHERE id = $1',
      [fulfillLineAId]
    );
    expect(Number(line.fulfilled_quantity)).toBe(3);
    expect(line.status).toBe('fulfilled');
  });

  test('fulfill is 409 for an undecided order and 404 for another program line', async () => {
    const undecided = await call(fulfillSupplierOrderLines, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(fulfillUndecidedOrderId) },
      body: { lines: [{ itemId: fulfillUndecidedLineId, quantity: 1 }] },
    });
    expect(undecided.statusCode).toBe(409);
    const other = await call(fulfillSupplierOrderLines, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(fulfillOrderId) },
      body: { lines: [{ itemId: fulfillOtherLineId, quantity: 1 }] },
    });
    expect(other.statusCode).toBe(404);
    const { rows } = await pool.query(
      'SELECT fulfilled_quantity FROM marketplace_order_items WHERE id IN ($1, $2)',
      [fulfillUndecidedLineId, fulfillOtherLineId]
    );
    expect(rows.map((r) => Number(r.fulfilled_quantity))).toEqual([0, 0]);
  });

  test('fulfill validates quantities and duplicate lines with 400', async () => {
    const cases = [
      { lines: [] },
      { lines: [{ itemId: fulfillLineBId, quantity: 0 }] },
      { lines: [{ itemId: fulfillLineBId, quantity: -1 }] },
      { lines: [{ itemId: fulfillLineBId, quantity: 1.5 }] },
      { lines: [{ itemId: fulfillLineBId, quantity: '1' }] },
      { lines: [{ itemId: fulfillLineBId, quantity: 1 }, { itemId: fulfillLineBId, quantity: 1 }] },
      { lines: [{ itemId: 'nope', quantity: 1 }] },
    ];
    for (const body of cases) {
      const res = await call(fulfillSupplierOrderLines, {
        user: { id: owner.id },
        params: { programId: String(program.id), orderId: String(fulfillOrderId) },
        body,
      });
      expect(res.statusCode).toBe(400);
    }
  });

  test('buyer order view carries per-line fulfilled state and the derived summary', async () => {
    const res = await call(getMarketplaceOrder, {
      user: { id: customer.id },
      params: { orderId: String(fulfillOrderId) },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.data.items).toHaveLength(2);
    expect(res.body.data.items[0].fulfilled_quantity).toBe(3);
    expect(res.body.data.items[0].status).toBe('fulfilled');
    expect(res.body.data.fulfillment).toEqual({ status: 'full', fulfilled_quantity: 5, total_quantity: 5 });
  });

  // ── Slice 6f checkpoint 3 (779, D-841): delay notice ──
  test('delay raise notifies the buyer and a second open delay is a 409', async () => {
    const res = await call(raiseSupplierOrderDelay, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(delayOrderId) },
      body: { reason: 'awaiting_stock', message: 'Waiting on the warehouse restock.' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe('open');
    expect(res.body.data.reason).toBe('awaiting_stock');
    expect(res.body.data.message).toBe('Waiting on the warehouse restock.');
    const { rows: [delay] } = await pool.query(
      `SELECT status, reason FROM affiliate_supplier_order_delays WHERE order_id = $1 AND affiliate_program_id = $2`,
      [delayOrderId, program.id]
    );
    expect(delay.status).toBe('open');
    expect(delay.reason).toBe('awaiting_stock');
    // The buyer got the delay notice with a non-empty title and the
    // order deep link.
    const { rows: notes } = await pool.query(
      `SELECT title, action_url FROM notifications
        WHERE user_id = $1 AND type = 'supplier_order_delayed'
        ORDER BY created_at DESC LIMIT 1`,
      [customer.id]
    );
    expect(notes).toHaveLength(1);
    expect(notes[0].title).toContain(String(delayOrderId));
    expect(notes[0].action_url).toBe(`/marketplace/orders/${delayOrderId}`);
    // One open delay per order+program (the D-825 one-open rule).
    const again = await call(raiseSupplierOrderDelay, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(delayOrderId) },
      body: { reason: 'other', message: 'Still stuck.' },
    });
    expect(again.statusCode).toBe(409);
  });

  test('delay resolve closes the episode and a still-stuck order can be flagged again', async () => {
    const { rows: [open] } = await pool.query(
      `SELECT id FROM affiliate_supplier_order_delays
        WHERE order_id = $1 AND affiliate_program_id = $2 AND status = 'open'`,
      [delayOrderId, program.id]
    );
    expect(open).toBeTruthy();
    const res = await call(resolveSupplierOrderDelay, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(delayOrderId), delayId: String(open.id) },
      body: { note: 'Restock arrived.' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.data.status).toBe('resolved');
    expect(res.body.data.resolution).toBe('resolved_by_supplier');
    expect(res.body.data.resolved_by).toBe(owner.id);
    expect(res.body.data.resolution_note).toBe('Restock arrived.');
    const twice = await call(resolveSupplierOrderDelay, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(delayOrderId), delayId: String(open.id) },
      body: {},
    });
    expect(twice.statusCode).toBe(409);
    // Resolving closes the episode, so a still-stuck order can be
    // flagged again.
    const again = await call(raiseSupplierOrderDelay, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(delayOrderId) },
      body: { reason: 'awaiting_stock', message: 'Restock was short one unit.' },
    });
    expect(again.statusCode).toBe(200);
    expect(again.body.data.status).toBe('open');
  });

  test('delay raise is 409 for an undecided order and 400 for a bad reason or message', async () => {
    const undecided = await call(raiseSupplierOrderDelay, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(delayUndecidedOrderId) },
      body: { reason: 'other', message: 'Stuck.' },
    });
    expect(undecided.statusCode).toBe(409);
    for (const body of [
      { reason: 'not_a_reason', message: 'Stuck.' },
      { reason: 'other', message: '' },
      { reason: 'other', message: '   ' },
      { reason: 'other', message: 'x'.repeat(1001) },
      { reason: 'other' },
    ]) {
      const res = await call(raiseSupplierOrderDelay, {
        user: { id: owner.id },
        params: { programId: String(program.id), orderId: String(delayOrderId) },
        body,
      });
      expect(res.statusCode).toBe(400);
    }
    // The open delay from the previous test is untouched by the 400s.
    const { rows } = await pool.query(
      `SELECT id FROM affiliate_supplier_order_delays
        WHERE order_id = $1 AND affiliate_program_id = $2 AND status = 'open'`,
      [delayOrderId, program.id]
    );
    expect(rows).toHaveLength(1);
  });

  test('shipping resolves an open delay in-transaction', async () => {
    const raised = await call(raiseSupplierOrderDelay, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(processingOrderId) },
      body: { reason: 'carrier_delay', message: 'Carrier missed the pickup.' },
    });
    expect(raised.statusCode).toBe(200);
    const shipped = await call(shipSupplierOrder, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(processingOrderId) },
      body: { trackingNumber: 'TRACK-789', carrier: 'Acme Freight' },
    });
    expect(shipped.statusCode).toBe(200);
    const { rows: [delay] } = await pool.query(
      `SELECT status, resolution FROM affiliate_supplier_order_delays WHERE id = $1`,
      [raised.body.data.id]
    );
    expect(delay.status).toBe('resolved');
    expect(delay.resolution).toBe('resolved_by_shipment');
  });

  // ── Slice 6f checkpoint 3 (780, D-842): delivery confirmation ──
  test('delivery confirmation completes a shipped order, stamps delivered_at, and resolves its delay', async () => {
    const raised = await call(raiseSupplierOrderDelay, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(shipOrderId) },
      body: { reason: 'supplier_delay', message: 'Running a day behind.' },
    });
    expect(raised.statusCode).toBe(200);
    // A historical parent tracking number alone is not evidence of
    // fulfilled quantities. Actual supplier preparation must precede
    // acknowledgement; managed modern orders use parcel receipt instead.
    const early=await callWithNext(confirmDelivery,{user:{id:customer.id},params:{orderId:String(shipOrderId)},body:{}});
    expect(early.statusCode).toBe(409);
    const {rows:[line]}=await pool.query('SELECT id,quantity FROM marketplace_order_items WHERE order_id=$1',[shipOrderId]);
    const prepared=await call(fulfillSupplierOrderLines,{user:{id:owner.id},params:{programId:String(program.id),orderId:String(shipOrderId)},body:{lines:[{itemId:Number(line.id),quantity:Number(line.quantity)}]}});
    expect(prepared.statusCode).toBe(200);
    const res = await callWithNext(confirmDelivery, {
      user: { id: customer.id },
      params: { orderId: String(shipOrderId) },
      body: {},
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe('completed');
    expect(res.body.data.delivered_at).not.toBeNull();
    expect(res.body.alreadyConfirmed).toBe(false);
    const deliveredAt = res.body.data.delivered_at;
    const { rows: [order] } = await pool.query(
      'SELECT status, delivered_at, completed_at FROM marketplace_orders WHERE id = $1',
      [shipOrderId]
    );
    expect(order.status).toBe('completed');
    expect(order.delivered_at).not.toBeNull();
    // delivered_at is stamped at confirmation time, not at checkout.
    // The two stamps are not comparable by raw epoch: the column is a
    // timezone-naive TIMESTAMP, JS-inserted dates round-trip as UTC
    // wall clock, but CURRENT_TIMESTAMP stamps in the DB session zone
    // (America/New_York here), so the delivered stamp reads 5h behind
    // its true instant. Compare in SQL with the session zone made
    // explicit instead: the delivered instant is after the payment
    // instant and fresh now.
    const { rows: [{ TimeZone: tz }] } = await pool.query('SHOW timezone');
    const { rows: [stamps] } = await pool.query(
      `SELECT delivered_at AT TIME ZONE $2 AS delivered_utc, completed_at
         FROM marketplace_orders WHERE id = $1`,
      [shipOrderId, tz]
    );
    expect(new Date(stamps.delivered_utc).getTime()).toBeGreaterThan(new Date(stamps.completed_at).getTime());
    expect(Date.now() - new Date(stamps.delivered_utc).getTime()).toBeLessThan(60000);
    const { rows: [log] } = await pool.query(
      `SELECT action_type, performed_by FROM order_action_log
        WHERE order_id = $1 AND action_type = 'delivery_confirmed' ORDER BY created_at DESC LIMIT 1`,
      [shipOrderId]
    );
    expect(log).toBeTruthy();
    expect(log.performed_by).toBe(customer.id);
    const { rows: [delay] } = await pool.query(
      `SELECT status, resolution FROM affiliate_supplier_order_delays WHERE id = $1`,
      [raised.body.data.id]
    );
    expect(delay.status).toBe('resolved');
    expect(delay.resolution).toBe('resolved_by_delivery');
    // Confirming twice is an idempotent 200 with the same stamp.
    const again = await callWithNext(confirmDelivery, {
      user: { id: customer.id },
      params: { orderId: String(shipOrderId) },
      body: {},
    });
    expect(again.statusCode).toBe(200);
    expect(again.body.alreadyConfirmed).toBe(true);
    expect(new Date(again.body.data.delivered_at).getTime()).toBe(new Date(deliveredAt).getTime());
  });

  test('delivery confirmation is 409 before shipping and 404 for a stranger', async () => {
    const paid = await callWithNext(confirmDelivery, {
      user: { id: customer.id },
      params: { orderId: String(fulfillOrderId) },
      body: {},
    });
    expect(paid.statusCode).toBe(409);
    const pending = await callWithNext(confirmDelivery, {
      user: { id: customer.id },
      params: { orderId: String(pendingOrderId) },
      body: {},
    });
    expect(pending.statusCode).toBe(409);
    const strangerRes = await callWithNext(confirmDelivery, {
      user: { id: stranger.id },
      params: { orderId: String(shipOrderId) },
      body: {},
    });
    expect(strangerRes.statusCode).toBe(404);
    // No delivery was recorded for the paid or pending order.
    const { rows } = await pool.query(
      `SELECT id FROM order_action_log
        WHERE order_id IN ($1, $2) AND action_type = 'delivery_confirmed'`,
      [fulfillOrderId, pendingOrderId]
    );
    expect(rows).toHaveLength(0);
  });

  test('supplier detail and buyer view carry the open delay', async () => {
    const detail = await call(getSupplierOrderDetail, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(delayOrderId) },
      query: {},
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.body.data.order.has_open_delay).toBe(true);
    expect(detail.body.data.delays.length).toBeGreaterThanOrEqual(1);
    const openDelay = detail.body.data.delays.find((d) => d.status === 'open');
    expect(openDelay).toBeTruthy();
    expect(openDelay.reason).toBe('awaiting_stock');
    expect(openDelay.message).toBe('Restock was short one unit.');
    const buyer = await call(getMarketplaceOrder, {
      user: { id: customer.id },
      params: { orderId: String(delayOrderId) },
    });
    expect(buyer.statusCode).toBe(200);
    expect(buyer.body.data.delays).toHaveLength(1);
    expect(buyer.body.data.delays[0].reason).toBe('awaiting_stock');
    expect(buyer.body.data.delays[0].message).toBe('Restock was short one unit.');
  });

  // G15-A10 (D-911): concurrent delay raises serialize to one open
  // delay: one caller gets the 200, the other the 409 the pre-check
  // returns (the 23505 catch answers the same 409 when the race
  // collides on the partial unique index instead). A fresh accepted
  // order keeps this test independent of the shared delayOrderId
  // episode above.
  test('G15-A10 (D-911): concurrent delay raises leave one open delay and answer 200 + 409', async () => {
    const cart = await makeCart(owner.id);
    const order = await makeOrder({
      customerId: customer.id, cartId: cart.id, status: 'paid', totalCents: 2000,
      createdAt: new Date(), completedAt: new Date(),
    });
    await addItem(order.id, depotProductId, 1, 1000, { helperId: owner.id, programId: program.id });
    await decide(order.id, program.id, owner.id, 'accepted', null);
    const raise = (message) => call(raiseSupplierOrderDelay, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(order.id) },
      body: { reason: 'supplier_delay', message },
    });
    const [first, second] = await Promise.all([
      raise('Running a day behind.'),
      raise('Also delayed, second flag.'),
    ]);
    expect([first.statusCode, second.statusCode].sort()).toEqual([200, 409]);
    const { rows } = await pool.query(
      `SELECT id FROM affiliate_supplier_order_delays
        WHERE order_id = $1 AND affiliate_program_id = $2 AND status = 'open'`,
      [order.id, program.id]
    );
    expect(rows).toHaveLength(1);
  });
});
