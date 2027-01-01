'use strict';

// Group 15 Slice 7b checkpoints 1-2 (D-878..D-880, D-882): partner
// offboarding (796-800) — real-database execution tests.
//
// Verify-first: affiliate_programs has no close leg anywhere — the
// status column is only ever written as 'active' at enrollment, and no
// suspend/terminate endpoint exists for affiliate programs (D-763's
// cascade is the Credit-partner domain). Closing is a new,
// owner-initiated transition to 'closed', irreversible in code: the
// UNIQUE (helper_id, program_type) row stays for the retained
// statement view, so the same type cannot be re-enrolled.
//
// Money, verified against the settlement paths: the nightly batch only
// creates commissions for status 'active' programs, so closing stops
// NEW earnings; the confirm step and both payout legs never check
// program status, so a closed program's commissions stay payable.
// The close therefore moves no money — these tests pin that.
//
// Explicit opt-in to the shared disposable synthetic database; never
// load .env. Controllers are invoked directly (no HTTP, no rate
// limiter), the same pattern as affiliateSupplierReturns. Synthetic
// users are tagged and never deleted (shared-DB user deletion is
// broken by the migration 514 no-delete RULE).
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
const { createReturnRequest } = require('../controllers/ordersController');
const express = require('express');
const request = require('supertest');
const affiliatePayoutsRouter = require('../routes/affiliatePayouts');
const {
  getOffboardingChecklist,
  closeAffiliateProgram,
  rejectClosedProgramWrites,
  listStatements,
  getStatementDetail,
  exportApprovedEarnings,
  listReferralAttributions,
  listSupplierOrders,
  listSupplierReturns,
  getSupplierCatalogQuality,
  listReferralLinks,
} = require('../controllers/affiliatePayoutsController');
const { getKitPreview } = require('../services/affiliateSupplierKits');

test('affiliate program offboarding DB suite requires explicit synthetic disposable database opt-in', () => {
  expect(permitted).toBe(Boolean(databaseUrl && permitted));
});

dbDescribe('partner offboarding against the real database', () => {
  const tag = crypto.randomBytes(8).toString('hex');
  let owner;
  let stranger;
  let otherOwner;
  let customer;
  let referred;
  let programA;
  let programB;
  let programC;
  let programD;
  let depotProductId;
  let customProductId;
  // Program A (home_depot): the full open-work set.
  let paidOrderId;
  let acceptedUnshippedOrderId;
  let shippedUndeliveredOrderId;
  let completedOrderId;
  let declinedOrderId;
  let linkA1Id;
  let kitAId;
  let payoutAId;
  // Program B (custom): clean — no open work.
  let kitBId;
  // Program C (amazon): one open order with a pre-existing open escalation.
  let escOrderId;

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
    const label = `affoff-${tag}-${id.slice(0, 8)}`;
    const { rows: [u] } = await pool.query(
      `INSERT INTO users(id, email, password_hash, first_name, last_name, role, email_verified, is_active,
         w9_completed, didit_status, didit_verified_at, referral_code)
       VALUES ($1, $2, 'synthetic-fixture', 'Synthetic', 'Off', $3, true, true,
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
      [userId, programType, `affoff-${tag}-${programType}`]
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

  async function makeOrder({ customerId, cartId, status, totalCents, shippedAt }) {
    const { rows: [o] } = await pool.query(
      `INSERT INTO marketplace_orders(customer_id, cart_id, total_cents, subtotal_cents, tax_cents,
           shipping_cents, discount_cents, status, payment_method, created_at, shipped_at)
       VALUES ($1, $2, $3, $3, 0, 0, 0, $4, 'card', NOW(), $5) RETURNING id`,
      [customerId, cartId, totalCents, status, shippedAt || null]
    );
    return o;
  }

  // G15-A5 (D-900): lines carry the checkout snapshot (helper,
  // program); a line with no matching program snapshots NULL.
  async function addItem(orderId, productId, quantity, fulfilledQuantity = 0, snapshot = null) {
    const { rows: [line] } = await pool.query(
      `INSERT INTO marketplace_order_items(order_id, product_id, quantity, unit_price_cents, total_price_cents, fulfilled_quantity, affiliate_helper_id, affiliate_program_id)
       VALUES ($1, $2, $3, 1000, $4, $5, $6, $7) RETURNING id`,
      [orderId, productId, quantity, quantity * 1000, fulfilledQuantity,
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

  async function makeLink(programId, ownerId, label) {
    const { rows: [l] } = await pool.query(
      `INSERT INTO affiliate_referral_links(affiliate_program_id, owner_id, code, label, status)
       VALUES ($1, $2, $3, $4, 'active') RETURNING id`,
      [programId, ownerId, crypto.randomBytes(6).toString('hex').slice(0, 12), label]
    );
    return l;
  }

  function checklistCount(body, type) {
    return body.data.checks.find((c) => c.type === type);
  }

  async function getChecklist(programId, userId) {
    return call(getOffboardingChecklist, {
      user: { id: userId },
      params: { programId: String(programId) },
      get: () => undefined,
    });
  }

  async function closeProgram(programId, userId, body) {
    return callWithNext(closeAffiliateProgram, {
      user: { id: userId },
      params: { programId: String(programId) },
      body,
      get: () => undefined,
    });
  }

  beforeAll(async () => {
    owner = await makeUser('helper');
    stranger = await makeUser('helper');
    otherOwner = await makeUser('helper');
    customer = await makeUser('customer');
    referred = await makeUser('helper');
    programA = await makeProgram(owner.id, 'home_depot');
    programB = await makeProgram(owner.id, 'custom');
    // Program C belongs to a second owner: the live attribution rule
    // derives only home_depot vs custom from the product, so a
    // 'custom' program for the second owner keeps the esc order
    // attributable through the live branch.
    programC = await makeProgram(otherOwner.id, 'custom');
    depotProductId = (await makeProduct({
      source: 'homedepot', affiliateUrl: 'https://homedepot.example/p-depot', name: 'Depot Widget',
    })).id;
    customProductId = (await makeProduct({
      source: 'internal', affiliateUrl: 'https://example.com/p-custom', name: 'Custom Gadget',
    })).id;

    // ── Program A orders ──────────────────────────────────────────
    // Paid, no decision: unaccepted.
    const cartPaid = await makeCart(owner.id);
    const oPaid = await makeOrder({
      customerId: customer.id, cartId: cartPaid.id, status: 'paid', totalCents: 2000,
    });
    paidOrderId = oPaid.id;
    await addItem(paidOrderId, depotProductId, 2, 0, { helperId: owner.id, programId: programA.id });
    // Processing, accepted, unshipped.
    const cartAcc = await makeCart(owner.id);
    const oAcc = await makeOrder({
      customerId: customer.id, cartId: cartAcc.id, status: 'processing', totalCents: 1000,
    });
    acceptedUnshippedOrderId = oAcc.id;
    await addItem(acceptedUnshippedOrderId, depotProductId, 1, 0, { helperId: owner.id, programId: programA.id });
    await decideOrder(acceptedUnshippedOrderId, programA.id, owner.id, 'accepted', null);
    // Processing, accepted, shipped, undelivered — carries the open return.
    const cartShip = await makeCart(owner.id);
    const oShip = await makeOrder({
      customerId: customer.id, cartId: cartShip.id, status: 'processing', totalCents: 3000,
      shippedAt: new Date(),
    });
    shippedUndeliveredOrderId = oShip.id;
    const historicalReturnLine=await addItem(shippedUndeliveredOrderId, depotProductId, 3, 3, { helperId: owner.id, programId: programA.id });
    await decideOrder(shippedUndeliveredOrderId, programA.id, owner.id, 'accepted', null);
    await pool.query(
      `UPDATE marketplace_orders SET tracking_number = $1 WHERE id = $2`,
      ['OFF-TRACK-1', shippedUndeliveredOrderId]
    );
    // Completed: delivered, excluded from the checklist and the handoff.
    const cartDone = await makeCart(owner.id);
    const oDone = await makeOrder({
      customerId: customer.id, cartId: cartDone.id, status: 'processing', totalCents: 1000,
      shippedAt: new Date(),
    });
    completedOrderId = oDone.id;
    await addItem(completedOrderId, depotProductId, 1, 1, { helperId: owner.id, programId: programA.id });
    await decideOrder(completedOrderId, programA.id, owner.id, 'accepted', null);
    const confirmed = await callWithNext(require('../controllers/ordersController').confirmDelivery, {
      user: { id: customer.id },
      params: { orderId: String(completedOrderId) },
      body: {},
      get: () => undefined,
    });
    expect(confirmed.statusCode).toBe(200);
    // Paid, declined: decision recorded and buyer notified — not open.
    const cartDec = await makeCart(owner.id);
    const oDec = await makeOrder({
      customerId: customer.id, cartId: cartDec.id, status: 'paid', totalCents: 1000,
    });
    declinedOrderId = oDec.id;
    await addItem(declinedOrderId, depotProductId, 1, 0, { helperId: owner.id, programId: programA.id });
    await decideOrder(declinedOrderId, programA.id, owner.id, 'declined', 'Out of stock');

    // Retained historical return with exact sold-program evidence. The new
    // buyer intake cannot open a physical return before actual receipt.
    const {rows:[ret]}=await pool.query(`INSERT INTO order_return_requests(order_id,user_id,reason,status,supplier_program_id)
      VALUES($1,$2,'Historical return','requested',$3) RETURNING id`,[shippedUndeliveredOrderId,customer.id,programA.id]);
    await pool.query('INSERT INTO order_return_request_lines(return_request_id,order_item_id,quantity) VALUES($1,$2,1)',[ret.id,historicalReturnLine.id]);

    // In-flight payout doubles as the open statement + the payout
    // in flight.
    const { rows: [payout] } = await pool.query(
      `INSERT INTO affiliate_payouts
         (affiliate_program_id, period_start, period_end, total_commission_cents, commission_count, status)
       VALUES ($1, '2026-10-01', '2026-10-31', 1200, 2, 'pending') RETURNING id`,
      [programA.id]
    );
    payoutAId = payout.id;
    // Open statement dispute on that payout.
    await pool.query(
      `INSERT INTO affiliate_statement_disputes
         (affiliate_program_id, payout_id, raised_by, reason, description, status)
       VALUES ($1, $2, $3, 'wrong_total', 'Total looks short', 'open')`,
      [programA.id, payoutAId, owner.id]
    );
    // Two referral links; one carries the pending attribution and the
    // open correction request.
    const link1 = await makeLink(programA.id, owner.id, 'Fall campaign');
    linkA1Id = link1.id;
    await makeLink(programA.id, owner.id, 'Winter campaign');
    const { rows: [attr] } = await pool.query(
      `INSERT INTO affiliate_referral_attributions
         (referral_link_id, affiliate_program_id, referrer_id, referred_user_id, status)
       VALUES ($1, $2, $3, $4, 'pending') RETURNING id`,
      [linkA1Id, programA.id, owner.id, referred.id]
    );
    await pool.query(
      `INSERT INTO affiliate_referral_correction_requests
         (attribution_id, affiliate_program_id, requested_by, requested_action, previous_link_id, reason, status)
       VALUES ($1, $2, $3, 'reverse', $4, 'Wrong link', 'pending')`,
      [attr.id, programA.id, owner.id, linkA1Id]
    );
    // Two unpaid commissions (pending + confirmed, no payout).
    await pool.query(
      `INSERT INTO affiliate_commissions
         (order_id, affiliate_program_id, product_id, commission_cents, commission_rate,
          product_sale_amount_cents, status)
       VALUES ($1, $2, $3, 500, 2.5, 20000, 'pending')`,
      [paidOrderId, programA.id, depotProductId]
    );
    await pool.query(
      `INSERT INTO affiliate_commissions
         (order_id, affiliate_program_id, product_id, commission_cents, commission_rate,
          product_sale_amount_cents, status)
       VALUES ($1, $2, $3, 700, 2.5, 28000, 'confirmed')`,
      [acceptedUnshippedOrderId, programA.id, depotProductId]
    );
    // One active kit on program A.
    const { rows: [kitA] } = await pool.query(
      `INSERT INTO affiliate_supplier_kits(affiliate_program_id, created_by, name, status)
       VALUES ($1, $2, 'Starter kit', 'active') RETURNING id`,
      [programA.id, owner.id]
    );
    kitAId = kitA.id;

    // ── Program B: clean, one active kit for the preview check ────
    const { rows: [kitB] } = await pool.query(
      `INSERT INTO affiliate_supplier_kits(affiliate_program_id, created_by, name, status)
       VALUES ($1, $2, 'Spare kit', 'active') RETURNING id`,
      [programB.id, owner.id]
    );
    kitBId = kitB.id;
    await pool.query(
      `INSERT INTO affiliate_supplier_kit_items(kit_id, product_id, quantity, sort_order)
       VALUES ($1, $2, 1, 0)`,
      [kitBId, customProductId]
    );

    // ── Program C: one open order with a pre-existing open escalation
    const cartEsc = await makeCart(otherOwner.id);
    const oEsc = await makeOrder({
      customerId: customer.id, cartId: cartEsc.id, status: 'paid', totalCents: 1000,
    });
    escOrderId = oEsc.id;
    await addItem(escOrderId, customProductId, 1, 0, { helperId: otherOwner.id, programId: programC.id });
    await pool.query(
      `INSERT INTO affiliate_supplier_order_escalations
         (affiliate_program_id, order_id, raised_by, reason, description, status)
       VALUES ($1, $2, $3, 'unaccepted', 'Stuck before close', 'open')`,
      [programC.id, escOrderId, otherOwner.id]
    );
  });

  // The admin escalation list is global (no program filter), and the
  // 6e suite's resolve test expects exactly the one escalation it
  // raised itself — so this suite cleans up the escalation rows its
  // closes created, plus its closures (which cascade the handoff
  // rows). The programs, orders, and other fixture rows stay, tagged,
  // like every other affiliate suite's fixtures.
  afterAll(async () => {
    const ids = [programA, programB, programC, programD]
      .filter(Boolean)
      .map((p) => p.id);
    if (!ids.length) return;
    await pool.query(
      `DELETE FROM affiliate_supplier_order_escalations
        WHERE affiliate_program_id = ANY($1::bigint[])`,
      [ids]
    );
    await pool.query(
      `DELETE FROM affiliate_program_closures
        WHERE affiliate_program_id = ANY($1::bigint[])`,
      [ids]
    );
  });
  test('796: checklist counts every kind of open work on program A', async () => {
    const res = await getChecklist(programA.id, owner.id);
    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    const data = res.body.data;
    expect(data.status).toBe('active');
    expect(data.canClose).toBe(true);
    expect(data.acknowledgementRequired).toBe(true);
    const orders = checklistCount(res.body, 'open_orders');
    expect(orders.count).toBe(3);
    expect(orders.severity).toBe('attention');
    expect(orders.disposition).toBe('handed_off_to_admin_queue');
    expect(orders.breakdown).toEqual({ unaccepted: 1, acceptedUnshipped: 1, shippedUndelivered: 1 });
    expect(checklistCount(res.body, 'open_returns').count).toBe(1);
    expect(checklistCount(res.body, 'open_disputes').count).toBe(1);
    expect(checklistCount(res.body, 'open_correction_requests').count).toBe(1);
    expect(checklistCount(res.body, 'pending_attributions').count).toBe(1);
    const commissions = checklistCount(res.body, 'unpaid_commissions');
    expect(commissions.count).toBe(2);
    expect(commissions.cents).toBe(1200);
    expect(checklistCount(res.body, 'payouts_in_flight').count).toBe(1);
    expect(checklistCount(res.body, 'active_kits').count).toBe(1);
    expect(checklistCount(res.body, 'active_referral_links').count).toBe(2);
  });

  test('796: checklist is all clear on a program with no open work', async () => {
    const res = await getChecklist(programB.id, owner.id);
    expect(res.statusCode).toBe(200);
    const data = res.body.data;
    expect(data.canClose).toBe(true);
    expect(data.acknowledgementRequired).toBe(false);
    expect(checklistCount(res.body, 'open_orders').count).toBe(0);
    expect(checklistCount(res.body, 'open_returns').count).toBe(0);
    expect(checklistCount(res.body, 'unpaid_commissions').count).toBe(0);
    // The kit is open work of the info kind: counted, never blocking.
    expect(checklistCount(res.body, 'active_kits').count).toBe(1);
    expect(checklistCount(res.body, 'active_kits').severity).toBe('info');
  });

  test('796: a stranger program checklists as not found', async () => {
    const res = await getChecklist(programA.id, stranger.id);
    expect(res.statusCode).toBe(404);
  });

  // ── 800: close ──────────────────────────────────────────────────
  test('800: close refuses without a reason', async () => {
    const res = await closeProgram(programB.id, owner.id, { reason: '  ' });
    expect(res.statusCode).toBe(400);
  });

  test('800: close with open items refuses without acknowledgement and returns the checklist', async () => {
    const res = await closeProgram(programA.id, owner.id, {
      reason: 'Winding down the program',
    });
    expect(res.statusCode).toBe(400);
    expect(res.body.code).toBe('open_items_require_acknowledgement');
    expect(res.body.data.checklist.checks.find((c) => c.type === 'open_orders').count).toBe(3);
    const { rows } = await pool.query(
      "SELECT status FROM affiliate_programs WHERE id = $1", [programA.id]
    );
    expect(rows[0].status).toBe('active');
  });

  test('800: close with acknowledgement closes, hands off, and retires', async () => {
    const before = await pool.query(
      `SELECT status FROM affiliate_commissions
        WHERE affiliate_program_id = $1 AND payout_id IS NULL`,
      [programA.id]
    );
    expect(before.rows).toHaveLength(2);
    const res = await closeProgram(programA.id, owner.id, {
      reason: 'Winding down the program',
      acknowledgeOpenItems: true,
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.success).toBe(true);
    const data = res.body.data;
    expect(data.program.status).toBe('closed');
    expect(data.closure.closedBy).toBe(owner.id);
    expect(data.closure.reason).toBe('Winding down the program');
    expect(data.closure.retiredLinkCount).toBe(2);
    expect(data.closure.handoffCount).toBe(3);
    expect(data.handoffCount).toBe(3);
    expect(data.retiredLinkCount).toBe(2);

    // 797: three handoffs, one per open order, with the state carried.
    const handoffByOrder = new Map(data.closure.handoffs.map((h) => [h.orderId, h]));
    expect(handoffByOrder.size).toBe(3);
    expect(handoffByOrder.has(String(paidOrderId))).toBe(true);
    expect(handoffByOrder.has(String(acceptedUnshippedOrderId))).toBe(true);
    expect(handoffByOrder.has(String(shippedUndeliveredOrderId))).toBe(true);
    expect(handoffByOrder.has(String(completedOrderId))).toBe(false);
    expect(handoffByOrder.has(String(declinedOrderId))).toBe(false);
    const shipped = handoffByOrder.get(String(shippedUndeliveredOrderId));
    expect(shipped.handoffTo).toBe('admin_queue');
    expect(shipped.orderStatus).toBe('processing');
    expect(shipped.decision).toBe('accepted');
    expect(shipped.trackingNumber).toBe('OFF-TRACK-1');
    expect(shipped.deliveredAt).toBeNull();
    expect(shipped.fulfilledQuantity).toBe(3);
    expect(shipped.totalQuantity).toBe(3);
    expect(shipped.openReturnStatus).toBe('requested');
    expect(shipped.escalationAlreadyOpen).toBe(false);
    expect(shipped.escalationId).not.toBeNull();
    const unaccepted = handoffByOrder.get(String(paidOrderId));
    expect(unaccepted.decision).toBeNull();
    expect(unaccepted.openReturnStatus).toBeNull();

    // Each handoff put the order in the admin escalation queue.
    const { rows: escalations } = await pool.query(
      `SELECT * FROM affiliate_supplier_order_escalations
        WHERE affiliate_program_id = $1 AND status = 'open'`,
      [programA.id]
    );
    expect(escalations).toHaveLength(3);
    expect(escalations.every((e) => e.reason === 'other')).toBe(true);

    // 798: both links retired, never deleted.
    const { rows: links } = await pool.query(
      `SELECT status FROM affiliate_referral_links WHERE affiliate_program_id = $1`,
      [programA.id]
    );
    expect(links).toHaveLength(2);
    expect(links.every((l) => l.status === 'retired')).toBe(true);

    // No money moved: the commissions are untouched, no payout minted.
    const after = await pool.query(
      `SELECT status, payout_id FROM affiliate_commissions
        WHERE affiliate_program_id = $1 ORDER BY commission_cents ASC`,
      [programA.id]
    );
    expect(after.rows).toHaveLength(2);
    expect(after.rows.map((r) => r.status)).toEqual(['pending', 'confirmed']);
    expect(after.rows.every((r) => r.payout_id === null)).toBe(true);
    const { rows: payouts } = await pool.query(
      `SELECT COUNT(*)::int AS n FROM affiliate_payouts WHERE affiliate_program_id = $1`,
      [programA.id]
    );
    expect(payouts[0].n).toBe(1);

    // The checklist now reads the stored closure snapshot.
    const check = await getChecklist(programA.id, owner.id);
    expect(check.statusCode).toBe(200);
    expect(check.body.data.status).toBe('closed');
    expect(check.body.data.canClose).toBe(false);
    expect(check.body.data.closure.id).toBe(data.closure.id);
    expect(check.body.data.closure.handoffs).toHaveLength(3);
  });

  test('800: a second close is a 409 and a stranger close is a 404', async () => {
    const again = await closeProgram(programA.id, owner.id, {
      reason: 'Again', acknowledgeOpenItems: true,
    });
    expect(again.statusCode).toBe(409);
    const strangerRes = await closeProgram(programB.id, stranger.id, {
      reason: 'Not mine', acknowledgeOpenItems: true,
    });
    expect(strangerRes.statusCode).toBe(404);
  });

  test('797: a pre-existing open escalation is reused, never duplicated', async () => {
    const res = await closeProgram(programC.id, otherOwner.id, {
      reason: 'Closing with an escalated order',
      acknowledgeOpenItems: true,
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.data.closure.handoffCount).toBe(1);
    const [handoff] = res.body.data.closure.handoffs;
    expect(handoff.orderId).toBe(String(escOrderId));
    expect(handoff.escalationAlreadyOpen).toBe(true);
    expect(handoff.escalationId).not.toBeNull();
    const { rows } = await pool.query(
      `SELECT COUNT(*)::int AS n FROM affiliate_supplier_order_escalations
        WHERE affiliate_program_id = $1 AND order_id = $2 AND status = 'open'`,
      [programC.id, escOrderId]
    );
    expect(rows[0].n).toBe(1);
  });

  test('800: a clean close needs no acknowledgement', async () => {
    const previewBefore = await getKitPreview(kitBId);
    expect(previewBefore).not.toBeNull();
    const res = await closeProgram(programB.id, owner.id, {
      reason: 'No longer selling here',
    });
    expect(res.statusCode).toBe(200);
    expect(res.body.data.closure.handoffCount).toBe(0);
    expect(res.body.data.closure.retiredLinkCount).toBe(0);
    // A closed program's kit stops resolving in the public preview.
    const previewAfter = await getKitPreview(kitBId);
    expect(previewAfter).toBeNull();
  });

  // ── 799: the retained view is read-only ────────────────────────
  test('799: the closed-program write guard refuses writes and passes reads and the close', async () => {
    const calls = [];
    const next = () => { calls.push('next'); };
    const closedPost = makeRes();
    await rejectClosedProgramWrites(
      { method: 'POST', originalUrl: `/api/affiliate/${programA.id}/kits`, user: { id: owner.id }, params: { programId: String(programA.id) } },
      closedPost, next
    );
    expect(closedPost.statusCode).toBe(409);
    expect(calls).toHaveLength(0);

    const closedGet = makeRes();
    await rejectClosedProgramWrites(
      { method: 'GET', originalUrl: `/api/affiliate/${programA.id}/statements`, user: { id: owner.id }, params: { programId: String(programA.id) } },
      closedGet, next
    );
    expect(calls).toHaveLength(1);

    const closedClose = makeRes();
    await rejectClosedProgramWrites(
      { method: 'POST', originalUrl: `/api/affiliate/${programA.id}/close`, user: { id: owner.id }, params: { programId: String(programA.id) } },
      closedClose, next
    );
    expect(calls).toHaveLength(2);

    // An active program's writes pass through untouched.
    const live = await makeProgram(owner.id, 'home_depot_2');
    const activePost = makeRes();
    await rejectClosedProgramWrites(
      { method: 'POST', originalUrl: `/api/affiliate/${live.id}/kits`, user: { id: owner.id }, params: { programId: String(live.id) } },
      activePost, next
    );
    expect(calls).toHaveLength(3);
    expect(activePost.statusCode).toBe(200);
    try {
      await pool.query(`DELETE FROM affiliate_programs WHERE id = $1`, [live.id]);
    } catch {
      // Cleanup only; the guard assertions above are the test.
    }
  });

  // ── 799: the retained view stays readable after close ───────────
  test('799: statements, export, attributions, orders, and returns stay readable after close', async () => {
    const statements = await call(listStatements, {
      user: { id: owner.id },
      params: { programId: String(programA.id) },
      query: {},
      get: () => undefined,
    });
    expect(statements.statusCode).toBe(200);
    expect(statements.body.data.map((r) => Number(r.id))).toContain(Number(payoutAId));

    const detail = await call(getStatementDetail, {
      user: { id: owner.id },
      params: { programId: String(programA.id), payoutId: String(payoutAId) },
      query: {},
      get: () => undefined,
    });
    expect(detail.statusCode).toBe(200);
    expect(Number(detail.body.data.statement.id)).toBe(Number(payoutAId));

    const exported = await call(exportApprovedEarnings, {
      user: { id: owner.id },
      params: { programId: String(programA.id) },
      query: {},
      get: () => undefined,
    });
    expect(exported.statusCode).toBe(200);
    expect(exported.body).toContain('commission_id');
    // The confirmed 700-cent commission exports; the pending one does not.
    expect(exported.body).toContain(',700,');
    expect(exported.body).not.toContain(',500,');

    const attrs = await call(listReferralAttributions, {
      user: { id: owner.id },
      params: { programId: String(programA.id) },
      query: {},
      get: () => undefined,
    });
    expect(attrs.statusCode).toBe(200);
    expect(attrs.body.data).toHaveLength(1);
    expect(attrs.body.data[0].status).toBe('pending');

    const orders = await call(listSupplierOrders, {
      user: { id: owner.id },
      params: { programId: String(programA.id) },
      query: {},
      get: () => undefined,
    });
    expect(orders.statusCode).toBe(200);
    expect(orders.body.data).toHaveLength(5);
    expect(orders.body.pagination.total).toBe(5);

    const returns = await call(listSupplierReturns, {
      user: { id: owner.id },
      params: { programId: String(programA.id) },
      query: {},
      get: () => undefined,
    });
    expect(returns.statusCode).toBe(200);
    expect(returns.body.data).toHaveLength(1);
    expect(returns.body.pagination.total).toBe(1);

    const quality = await call(getSupplierCatalogQuality, {
      user: { id: owner.id },
      params: { programId: String(programA.id) },
      query: {},
      get: () => undefined,
    });
    expect(quality.statusCode).toBe(200);

    // Retired links hide from the default list and show with the
    // archived flag — the retirement is visible, not a silent delete.
    const links = await call(listReferralLinks, {
      user: { id: owner.id },
      params: { programId: String(programA.id) },
      query: {},
      get: () => undefined,
    });
    expect(links.statusCode).toBe(200);
    expect(links.body.data).toHaveLength(0);
    const allLinks = await call(listReferralLinks, {
      user: { id: owner.id },
      params: { programId: String(programA.id) },
      query: { includeArchived: '1' },
      get: () => undefined,
    });
    expect(allLinks.statusCode).toBe(200);
    expect(allLinks.body.data).toHaveLength(2);
    expect(allLinks.body.data.every((l) => l.status === 'retired')).toBe(true);
  });

  // ── 798: the router-level guard must not 401 the public preview ─
  // The guard's router.use('/:programId') matches ANY first segment, so
  // an anonymous GET /referral-links/preview used to hit requireAuth
  // (401) before the preview route. The preview is registered above
  // the guard now; this test pins the router behavior, not just the
  // controller (the 6b tests call the controller directly).
  test('router: anonymous public referral preview answers 404, never 401', async () => {
    const app = express();
    app.use(express.json());
    app.use('/affiliate', affiliatePayoutsRouter);
    const res = await request(app).get('/affiliate/referral-links/preview?code=NOPE1234');
    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/not found/i);
  });

  // ── 800: closure notice ─────────────────────────────────────────
  test('800: closing sends the closure notice to the partner', async () => {
    programD = await makeProgram(owner.id, 'amazon');
    const res = await closeProgram(programD.id, owner.id, {
      reason: 'Closing the last program',
    });
    expect(res.statusCode).toBe(200);
    const { rows } = await pool.query(
      `SELECT id, user_id, type, title, body, data, action_url
         FROM notifications
        WHERE type = 'affiliate_program_closed'
          AND data::jsonb ->> 'program_id' = $1
        ORDER BY created_at DESC, id DESC LIMIT 1`,
      [String(programD.id)]
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].user_id).toBe(owner.id);
    expect(rows[0].title).toBe('Your affiliate program was closed');
    expect(rows[0].body).toContain('statements stay available');
    expect(rows[0].action_url).toBe('/affiliate');
  });
});
