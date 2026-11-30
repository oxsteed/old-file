'use strict';

// Group 15 Slice 6e checkpoints 1-3 (D-833..D-837): supplier order
// inbox (771) + order acceptance (772) + item and quantity summary
// (773) + fulfillment deadline (774) + supplier contact escalation
// (775) — real-database execution tests.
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
  createSupplierOrderEscalation,
  listSupplierOrderEscalations,
  resolveSupplierOrderEscalation,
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
  let admin;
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

  // G15-A5 (D-900): the snapshot is the attribution. A line whose
  // buyer held an active program of the derived type at checkout
  // carries (helper, program); anything else snapshots NULL, exactly
  // as the checkout leg writes it.
  async function addItem(orderId, productId, quantity, unitPriceCents, snapshot = null) {
    await pool.query(
      `INSERT INTO marketplace_order_items(order_id, product_id, quantity, unit_price_cents, total_price_cents, affiliate_helper_id, affiliate_program_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [orderId, productId, quantity, unitPriceCents, quantity * unitPriceCents,
       snapshot ? snapshot.helperId : null, snapshot ? snapshot.programId : null]
    );
  }

  beforeAll(async () => {
    owner = await makeUser('helper');
    stranger = await makeUser('helper');
    otherOwner = await makeUser('helper');
    customer = await makeUser('customer');
    admin = await makeUser('super_admin');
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
    await addItem(depotOrderId, depotProductId, 2, 1000, { helperId: owner.id, programId: program.id });

    // Mixed cart: one depot line (owner's program) + one custom line
    // (another program's type). The inbox must count only the depot line.
    const cart2 = await makeCart(owner.id);
    const o2 = await makeOrder({
      customerId: customer.id, cartId: cart2.id, status: 'processing', totalCents: 9000,
      createdAt: now, completedAt: null,
    });
    mixedOrderId = o2.id;
    await addItem(mixedOrderId, depotProductId, 1, 1000, { helperId: owner.id, programId: program.id });
    // The custom line's buyer holds no active custom program, so it
    // snapshots NULL: the inbox counts only the depot line.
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
    await addItem(cancelledOrderId, depotProductId, 1, 1000, { helperId: owner.id, programId: program.id });

    // Another program's order: custom product, cart belongs to the
    // other owner. Must never appear in the owner's inbox.
    const cart5 = await makeCart(otherOwner.id);
    const o5 = await makeOrder({
      customerId: customer.id, cartId: cart5.id, status: 'paid', totalCents: 4000,
      createdAt: now, completedAt: now,
    });
    otherProgramOrderId = o5.id;
    await addItem(otherProgramOrderId, customProductId, 2, 2000, { helperId: otherOwner.id, programId: otherProgram.id });

    // Order with no affiliate URL at all: unattributable, excluded.
    const cart6 = await makeCart(owner.id);
    const o6 = await makeOrder({
      customerId: customer.id, cartId: cart6.id, status: 'paid', totalCents: 1000,
      createdAt: now, completedAt: now,
    });
    await addItem(o6.id, noLinkProductId, 1, 1000);
  });

  afterAll(async () => {
    // The admin escalation list is global (no program filter), and
    // the resolve test expects exactly the one escalation it raised
    // itself — so this suite deletes its own escalation rows, the way
    // the offboarding suite does for the same reason. Without this,
    // a second run of the suite on the shared DB fails that test on
    // the previous run's rows.
    if (program && otherProgram) {
      await pool.query(
        `DELETE FROM affiliate_supplier_order_escalations WHERE affiliate_program_id IN ($1, $2)`,
        [program.id, otherProgram.id]
      );
    }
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
    // G15-A9 (D-910): the full-order money fields are dropped from the
    // serialized order (the row still carries 9000 in the DB); only
    // the program's own share is exposed.
    expect(res.body.data.order).not.toHaveProperty('total_cents');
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

  // Checkpoint 3 (774, D-836): no deadline exists anywhere for
  // marketplace orders, so the field is explicitly null with its
  // source stated as none — never an invented date. The inbox
  // surfaces age and the awaiting-acceptance attention state instead.
  test('fulfillment deadline is explicitly null and awaiting-acceptance tracks the decision', async () => {
    const res = await call(listSupplierOrders, {
      user: { id: owner.id },
      params: { programId: String(program.id) },
      query: {},
    });
    expect(res.statusCode).toBe(200);
    for (const row of res.body.data) {
      expect(row.deadline).toBeNull();
      expect(row.deadline_source).toBe('none');
      expect(typeof row.age_days).toBe('number');
    }
    // depotOrderId was accepted in checkpoint 2; durableOrderId is
    // still undecided.
    const accepted = res.body.data.find((r) => String(r.id) === String(depotOrderId));
    expect(accepted.awaiting_acceptance).toBe(false);
    const awaiting = res.body.data.find((r) => String(r.id) === String(durableOrderId));
    expect(awaiting.awaiting_acceptance).toBe(true);
    expect(awaiting.decision).toBeNull();
  });

  // Checkpoint 3 (775, D-837): escalation is recorded with the order,
  // one open per order+program, ops notified, admin resolves with an
  // audit row, resolving closes the episode.
  test('escalation records with the order, notifies ops, and refuses a second open one', async () => {
    const badReason = await call(createSupplierOrderEscalation, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(durableOrderId) },
      body: { reason: 'lost', description: 'Where is it?' },
    });
    expect(badReason.statusCode).toBe(400);
    const noDescription = await call(createSupplierOrderEscalation, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(durableOrderId) },
      body: { reason: 'unaccepted', description: '   ' },
    });
    expect(noDescription.statusCode).toBe(400);
    const res = await call(createSupplierOrderEscalation, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(durableOrderId) },
      body: { reason: 'unaccepted', description: 'No decision after three days, buyer is asking.' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.reason).toBe('unaccepted');
    expect(res.body.data.description).toBe('No decision after three days, buyer is asking.');
    expect(res.body.data.status).toBe('open');
    expect(res.body.data.raised_by).toBe(owner.id);
    const escalationId = res.body.data.id;
    // The detail carries the escalation and the open flag.
    const detail = await call(getSupplierOrderDetail, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(durableOrderId) },
      query: {},
    });
    expect(detail.body.data.order.has_open_escalation).toBe(true);
    expect(detail.body.data.escalations).toHaveLength(1);
    expect(detail.body.data.escalations[0].id).toBe(escalationId);
    // Ops (the super_admin fixture) got the escalation notice.
    const { rows: notes } = await pool.query(
      `SELECT title, action_url FROM notifications
        WHERE user_id = $1 AND type = 'supplier_order_escalated'
        ORDER BY created_at DESC LIMIT 1`,
      [admin.id]
    );
    expect(notes).toHaveLength(1);
    expect(notes[0].title).toContain(String(durableOrderId));
    // G15-A6 (D-904): the notice points at the affiliate queue page,
    // the only surface that renders the escalation queue.
    expect(notes[0].action_url).toBe('/admin/super/affiliate-queues');
    // A second open escalation for the same order is a 409.
    const again = await call(createSupplierOrderEscalation, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(durableOrderId) },
      body: { reason: 'other', description: 'Still stuck.' },
    });
    expect(again.statusCode).toBe(409);
    // The owner list shows it; the resolved filter is empty.
    const list = await call(listSupplierOrderEscalations, {
      user: { id: owner.id },
      params: { programId: String(program.id) },
      query: { orderId: String(durableOrderId) },
    });
    expect(list.statusCode).toBe(200);
    expect(list.body.data).toHaveLength(1);
    const resolvedList = await call(listSupplierOrderEscalations, {
      user: { id: owner.id },
      params: { programId: String(program.id) },
      query: { status: 'resolved' },
    });
    expect(resolvedList.body.data).toHaveLength(0);
  });

  test('escalation resolve writes the audit row, refuses a second resolve, and reopens the episode', async () => {
    // The escalation this suite raised in the previous test, on
    // durableOrderId. Looked up directly instead of through the
    // global admin list: that list has no program filter, so a
    // parallel suite's open escalation (e.g. offboarding's) made
    // the old toHaveLength(1) fail on shared-DB timing.
    const { rows: [esc] } = await pool.query(
      `SELECT id FROM affiliate_supplier_order_escalations
        WHERE order_id = $1 AND affiliate_program_id = $2 AND status = 'open'`,
      [durableOrderId, program.id]
    );
    expect(esc).toBeTruthy();
    const escalationId = esc.id;
    const res = await call(resolveSupplierOrderEscalation, {
      user: { id: admin.id },
      params: { escalationId: String(escalationId) },
      body: { decision_note: 'Contacted the supplier, order is shipping.' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.data.status).toBe('resolved');
    expect(res.body.data.decided_by).toBe(admin.id);
    expect(res.body.data.decision_note).toBe('Contacted the supplier, order is shipping.');
    // G15-A7 (D-904): the raiser hears the resolution with a stored,
    // titled notice (the type proves it sends through the real path).
    const { rows: [note] } = await pool.query(
      `SELECT title, body, data FROM notifications
        WHERE user_id = $1 AND type = 'supplier_order_escalation_resolved'
        ORDER BY created_at DESC LIMIT 1`,
      [owner.id]
    );
    expect(note).toBeTruthy();
    expect(note.title).toBeTruthy();
    expect(note.body).toMatch(/resolved/);
    expect(String(note.data.escalation_id)).toBe(String(escalationId));
    const { rows: [audit] } = await pool.query(
      `SELECT action, target_bigint FROM admin_audit_log
        WHERE action = 'affiliate_supplier_order_escalation_resolved'
          AND target_bigint = $1`,
      [escalationId]
    );
    expect(audit).toBeTruthy();
    const again = await call(resolveSupplierOrderEscalation, {
      user: { id: admin.id },
      params: { escalationId: String(escalationId) },
      body: { decision_note: 'Twice' },
    });
    expect(again.statusCode).toBe(409);
    // Resolving closed the episode: a still-stuck order can escalate
    // again after a human looked at it.
    const reopened = await call(createSupplierOrderEscalation, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(durableOrderId) },
      body: { reason: 'fulfillment_stuck', description: 'Still no shipment after the first escalation.' },
    });
    expect(reopened.statusCode).toBe(200);
    expect(reopened.body.data.status).toBe('open');
  });

  test('escalation is stranger-404 and 404 for an unattributable or cancelled order', async () => {
    const strangerRes = await call(createSupplierOrderEscalation, {
      user: { id: stranger.id },
      params: { programId: String(program.id), orderId: String(durableOrderId) },
      body: { reason: 'other', description: 'Nope.' },
    });
    expect(strangerRes.statusCode).toBe(404);
    const otherRes = await call(createSupplierOrderEscalation, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(otherProgramOrderId) },
      body: { reason: 'other', description: 'Nope.' },
    });
    expect(otherRes.statusCode).toBe(404);
    const cancelledRes = await call(createSupplierOrderEscalation, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(cancelledOrderId) },
      body: { reason: 'other', description: 'Nope.' },
    });
    expect(cancelledRes.statusCode).toBe(404);
  });

  test('inbox still lists a paid order after its cart is deleted: the snapshot is the anchor', async () => {
    // G15-A5 (D-900): the depot order's cart is deleted outright.
    // The old cart-anchored live branch would have hidden the order;
    // the snapshot branch keeps it visible. Runs last so the earlier
    // tests see the cart intact.
    const { rows: [order] } = await pool.query(
      'SELECT cart_id FROM marketplace_orders WHERE id = $1',
      [depotOrderId]
    );
    await pool.query('DELETE FROM shopping_carts WHERE id = $1', [order.cart_id]);
    const res = await call(listSupplierOrders, {
      user: { id: owner.id },
      params: { programId: String(program.id) },
      query: {},
    });
    expect(res.statusCode).toBe(200);
    const ids = res.body.data.map((o) => String(o.id));
    expect(ids).toContain(String(depotOrderId));
  });

  // G15-A9 (D-910): the serialized supplier order drops the full-order
  // money fields — a mixed cart's whole-order totals would leak another
  // program's revenue — and keeps only the program's own share. Checked
  // on both the inbox list and the detail, where the order row in the
  // DB still carries the full totals (9000 on the mixed order).
  test('G15-A9 (D-910): serialized supplier orders expose program_total_cents and drop the full-order money fields', async () => {
    const DROPPED = ['total_cents', 'subtotal_cents', 'tax_cents', 'shipping_cents', 'discount_cents'];
    const res = await call(listSupplierOrders, {
      user: { id: owner.id },
      params: { programId: String(program.id) },
      query: {},
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.data.length).toBeGreaterThan(0);
    for (const row of res.body.data) {
      expect(row).toHaveProperty('program_total_cents');
      expect(typeof row.program_total_cents).toBe('number');
      for (const field of DROPPED) expect(row).not.toHaveProperty(field);
    }
    const mixed = res.body.data.find((r) => String(r.id) === String(mixedOrderId));
    expect(mixed.program_total_cents).toBe(1000);
    const detail = await call(getSupplierOrderDetail, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(mixedOrderId) },
      query: {},
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.body.data.order.program_total_cents).toBe(1000);
    for (const field of DROPPED) expect(detail.body.data.order).not.toHaveProperty(field);
    // The stored row still has the full totals; only the serializer drops them.
    const { rows: [stored] } = await pool.query(
      'SELECT total_cents, subtotal_cents FROM marketplace_orders WHERE id = $1',
      [mixedOrderId]
    );
    // node-pg returns bigint columns as strings; compare numerically.
    expect(Number(stored.total_cents)).toBe(9000);
    expect(Number(stored.subtotal_cents)).toBe(9000);
  });

  // G15-A10 (D-911): the decide path is race-safe. Two concurrent
  // identical accepts both answer 200 with exactly one idempotent
  // repeat (the loser's 23505 unique-violation is re-read, never a
  // 500), exactly one decision row lands, and the opposite decision
  // afterwards is still a 409.
  test('G15-A10 (D-911): concurrent identical decides both 200 with one idempotent repeat, and the opposite decision is 409', async () => {
    const cart = await makeCart(owner.id);
    const order = await makeOrder({
      customerId: customer.id, cartId: cart.id, status: 'paid', totalCents: 2500,
      createdAt: new Date(), completedAt: new Date(),
    });
    await addItem(order.id, depotProductId, 1, 1000, { helperId: owner.id, programId: program.id });
    const acceptReq = () => ({
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(order.id) },
      body: {},
    });
    const [first, second] = await Promise.all([
      call(acceptSupplierOrder, acceptReq()),
      call(acceptSupplierOrder, acceptReq()),
    ]);
    expect(first.statusCode).toBe(200);
    expect(second.statusCode).toBe(200);
    expect(first.body.data.decision).toBe('accepted');
    expect(second.body.data.decision).toBe('accepted');
    expect([first.body.alreadyDecided, second.body.alreadyDecided].sort()).toEqual([false, true]);
    const { rows } = await pool.query(
      `SELECT decision FROM affiliate_supplier_order_decisions
        WHERE order_id = $1 AND affiliate_program_id = $2`,
      [order.id, program.id]
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].decision).toBe('accepted');
    const conflict = await call(declineSupplierOrder, {
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(order.id) },
      body: { reason: 'Changed my mind' },
    });
    expect(conflict.statusCode).toBe(409);
    const { rows: [still] } = await pool.query(
      'SELECT decision FROM affiliate_supplier_order_decisions WHERE order_id = $1',
      [order.id]
    );
    expect(still.decision).toBe('accepted');
  });

  // G15-A10 (D-911): concurrent opposite decides also serialize to
  // exactly one decision: one caller gets the 200, the other the 409
  // (via the pre-check or the 23505 re-read), never a 500 or two rows.
  test('G15-A10 (D-911): concurrent opposite decides leave exactly one decision and answer 200 + 409', async () => {
    const cart = await makeCart(owner.id);
    const order = await makeOrder({
      customerId: customer.id, cartId: cart.id, status: 'paid', totalCents: 2500,
      createdAt: new Date(), completedAt: new Date(),
    });
    await addItem(order.id, depotProductId, 1, 1000, { helperId: owner.id, programId: program.id });
    const [accepted, declined] = await Promise.all([
      call(acceptSupplierOrder, {
        user: { id: owner.id },
        params: { programId: String(program.id), orderId: String(order.id) },
        body: {},
      }),
      call(declineSupplierOrder, {
        user: { id: owner.id },
        params: { programId: String(program.id), orderId: String(order.id) },
        body: { reason: 'Out of stock' },
      }),
    ]);
    expect([accepted.statusCode, declined.statusCode].sort()).toEqual([200, 409]);
    const winner = accepted.statusCode === 200 ? accepted : declined;
    const { rows } = await pool.query(
      `SELECT decision FROM affiliate_supplier_order_decisions
        WHERE order_id = $1 AND affiliate_program_id = $2`,
      [order.id, program.id]
    );
    expect(rows).toHaveLength(1);
    expect(winner.body.data.decision).toBe(rows[0].decision);
  });

  // G15-A10 (D-911): concurrent escalation raises serialize to one
  // open row: one caller gets the 200, the other the 409 the pre-check
  // returns (the 23505 catch answers the same 409 when the race
  // collides on the partial unique index instead).
  test('G15-A10 (D-911): concurrent escalation raises leave one open escalation and answer 200 + 409', async () => {
    const cart = await makeCart(owner.id);
    const order = await makeOrder({
      customerId: customer.id, cartId: cart.id, status: 'paid', totalCents: 2500,
      createdAt: new Date(), completedAt: new Date(),
    });
    await addItem(order.id, depotProductId, 1, 1000, { helperId: owner.id, programId: program.id });
    const raiseReq = (description) => ({
      user: { id: owner.id },
      params: { programId: String(program.id), orderId: String(order.id) },
      body: { reason: 'unaccepted', description },
    });
    const [first, second] = await Promise.all([
      call(createSupplierOrderEscalation, raiseReq('No decision after three days.')),
      call(createSupplierOrderEscalation, raiseReq('Buyer is asking again.')),
    ]);
    expect([first.statusCode, second.statusCode].sort()).toEqual([200, 409]);
    const { rows } = await pool.query(
      `SELECT id FROM affiliate_supplier_order_escalations
        WHERE order_id = $1 AND affiliate_program_id = $2 AND status = 'open'`,
      [order.id, program.id]
    );
    expect(rows).toHaveLength(1);
  });
});
