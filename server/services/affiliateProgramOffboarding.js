'use strict';

// Group 15 Slice 7b (796-800, D-878..D-882): partner offboarding.
//
// Verify-first: affiliate_programs has no close leg anywhere — the
// status column is only ever written as 'active' at enrollment
// (migration 131), and no suspend/terminate endpoint exists for
// affiliate programs (D-763's cascade is the Credit-partner domain).
// Closing is therefore a new, owner-initiated transition to status
// 'closed', and it is irreversible in code (D-882): the UNIQUE
// (helper_id, program_type) row stays for the retained statement view
// (799), so the same type cannot be re-enrolled.
//
// Money, verified against the settlement paths before writing this:
// the nightly commission batch only creates commissions for programs
// with status 'active' (affiliateCommissionBatch.js), so closing
// stops NEW earnings; the confirm step (pending -> confirmed) and
// both payout legs (calculateAndCreatePayout, runAffiliatePayout)
// never check program status, so a closed program's confirmed and
// pending commissions stay payable through the existing settlement
// path. Closing therefore moves, voids, and re-assigns no money: the
// close writes status + closure + handoffs + link retirements only,
// and the checklist names unpaid commissions as still payable.
// Referral conversion is likewise unaffected: the 6c sweep converts
// on the REFERRED helper's programs, never the referrer's.
//
// The checklist (796) derives live on read, like the 7a catalog
// quality checklist (D-877): every line is a stored or live-derived
// fact, nothing is invented, and no thresholds are stored. Open work
// never hard-blocks the close (800): the actor acknowledges the named
// open items, and each kind carries its disposition — what happens to
// it when the program ends.

const { withTransaction } = require('../utils/transaction');
const { itemAttributableSql } = require('./affiliateSupplierOrders');
const { OPEN_RETURN_STATUSES } = require('./affiliateSupplierReturns');

const CLOSE_REASON_MAX = 500;
// Fulfillable but undelivered: the 6e inbox scope minus 'completed'.
// A completed order was delivered (780) and needs no handoff.
const OPEN_ORDER_STATUSES = ['paid', 'processing'];

// Every check names its disposition on close, so the owner sees what
// happens to each kind of open work instead of a bare count.
const CHECK_DEFINITIONS = [
  {
    type: 'open_orders',
    severity: 'attention',
    disposition: 'handed_off_to_admin_queue',
    detail: 'Open orders are handed to the admin queue with their state, lines, fulfillment and return status carried intact.',
  },
  {
    type: 'open_returns',
    severity: 'attention',
    disposition: 'admin_decide_remains',
    detail: 'Open returns stay decidable by an admin; the supplier review leg closes with the program.',
  },
  {
    type: 'open_disputes',
    severity: 'attention',
    disposition: 'admin_decide_remains',
    detail: 'Open statement disputes stay decidable by an admin.',
  },
  {
    type: 'open_correction_requests',
    severity: 'attention',
    disposition: 'admin_decide_remains',
    detail: 'Open attribution correction requests stay decidable by an admin.',
  },
  {
    type: 'pending_attributions',
    severity: 'attention',
    disposition: 'conversion_continues',
    detail: 'Pending attributions are never dropped; they convert when the referred helper earns, as before.',
  },
  {
    type: 'unpaid_commissions',
    severity: 'attention',
    disposition: 'still_payable',
    detail: 'Confirmed and pending commissions stay payable through the existing payout path; closing moves no money.',
  },
  {
    type: 'payouts_in_flight',
    severity: 'attention',
    disposition: 'settlement_continues',
    detail: 'Payouts already claimed keep settling through the existing admin process.',
  },
  {
    type: 'active_kits',
    severity: 'info',
    disposition: 'no_new_orders',
    detail: 'Active kits stop earning when the program closes and their public previews stop resolving.',
  },
  {
    type: 'active_referral_links',
    severity: 'info',
    disposition: 'retired_on_close',
    detail: 'Active referral links retire when the program closes and stop attributing new signups.',
  },
];

function checkDefinition(type) {
  return CHECK_DEFINITIONS.find((d) => d.type === type);
}

// Open orders, broken into the three states the owner acts on:
// awaiting acceptance (no decision row), accepted but unshipped, and
// shipped but undelivered. A declined order is not open: the decision
// is recorded and the buyer was notified, so no fulfillment handoff
// is owed for it.
async function countOpenOrders(db, program) {
  const attributable = itemAttributableSql();
  const params = [program.id, program.program_type, program.helper_id];
  // One row per open order, bucketed by the order-level state: the
  // decision is per (order, program) and shipped/delivered are per
  // order, so each order sits in exactly one bucket.
  const { rows: [totals] } = await db.query(
    `SELECT
       COUNT(*)::int AS orders,
       COUNT(*) FILTER (WHERE decision IS NULL)::int AS unaccepted,
       COUNT(*) FILTER (WHERE decision = 'accepted' AND shipped_at IS NULL)::int AS accepted_unshipped,
       COUNT(*) FILTER (WHERE decision = 'accepted' AND shipped_at IS NOT NULL AND delivered_at IS NULL)::int AS shipped_undelivered
       FROM (
         SELECT mo.id, mo.shipped_at, mo.delivered_at, d.decision AS decision
           FROM marketplace_orders mo
           JOIN marketplace_order_items oi ON oi.order_id = mo.id
           JOIN marketplace_products mp ON oi.product_id = mp.id
           LEFT JOIN shopping_carts sc ON mo.cart_id = sc.id
           LEFT JOIN affiliate_supplier_order_decisions d
             ON d.order_id = mo.id AND d.affiliate_program_id = $1
          WHERE mo.status = ANY($4::text[])
            AND (d.decision IS NULL OR d.decision = 'accepted')
          GROUP BY mo.id, mo.shipped_at, mo.delivered_at, d.decision
         HAVING COUNT(oi.id) FILTER (WHERE ${attributable}) > 0
       ) open_orders`,
    [...params, OPEN_ORDER_STATUSES]
  );
  return {
    orders: Number(totals?.orders || 0),
    unaccepted: Number(totals?.unaccepted || 0),
    accepted_unshipped: Number(totals?.accepted_unshipped || 0),
    shipped_undelivered: Number(totals?.shipped_undelivered || 0),
  };
}

// The open orders themselves, with the snapshot the handoff (797)
// carries: decision, shipment and delivery state, fulfillment counts,
// and the open return status if one is live on the order.
async function listOpenOrders(db, program) {
  const attributable = itemAttributableSql();
  const params = [program.id, program.program_type, program.helper_id];
  const { rows } = await db.query(
    `SELECT mo.id AS order_id, mo.status AS order_status,
            d.decision AS decision,
            mo.shipped_at, mo.tracking_number, mo.delivered_at,
            COALESCE(SUM(oi.fulfilled_quantity) FILTER (WHERE ${attributable}), 0)::int AS fulfilled_quantity,
            COALESCE(SUM(oi.quantity) FILTER (WHERE ${attributable}), 0)::int AS total_quantity,
            (SELECT r.status FROM order_return_requests r
              WHERE r.order_id = mo.id AND r.status = ANY($4::text[])
              ORDER BY r.created_at DESC LIMIT 1) AS open_return_status
       FROM marketplace_orders mo
       JOIN marketplace_order_items oi ON oi.order_id = mo.id
       JOIN marketplace_products mp ON oi.product_id = mp.id
       LEFT JOIN shopping_carts sc ON mo.cart_id = sc.id
       LEFT JOIN affiliate_supplier_order_decisions d
         ON d.order_id = mo.id AND d.affiliate_program_id = $1
      WHERE mo.status = ANY($5::text[])
        AND (d.decision IS NULL OR d.decision = 'accepted')
      GROUP BY mo.id, d.decision
     HAVING COUNT(oi.id) FILTER (WHERE ${attributable}) > 0
      ORDER BY mo.created_at DESC`,
    [...params, [...OPEN_RETURN_STATUSES], OPEN_ORDER_STATUSES]
  );
  return rows.map((row) => ({
    orderId: String(row.order_id),
    orderStatus: row.order_status,
    decision: row.decision || null,
    shippedAt: row.shipped_at || null,
    trackingNumber: row.tracking_number || null,
    deliveredAt: row.delivered_at || null,
    fulfilledQuantity: Number(row.fulfilled_quantity || 0),
    totalQuantity: Number(row.total_quantity || 0),
    openReturnStatus: row.open_return_status || null,
  }));
}

async function getOffboardingChecklist(db, program) {
  const orders = await countOpenOrders(db, program);
  const { rows: [returns] } = await db.query(
    `SELECT COUNT(*)::int AS n FROM (
       SELECT r.id
         FROM order_return_requests r
         JOIN marketplace_orders mo ON mo.id = r.order_id
         JOIN marketplace_order_items oi ON oi.order_id = mo.id
         JOIN marketplace_products mp ON oi.product_id = mp.id
         LEFT JOIN shopping_carts sc ON mo.cart_id = sc.id
        WHERE r.status = ANY($4::text[])
        GROUP BY r.id
       HAVING COUNT(oi.id) FILTER (WHERE ${itemAttributableSql()}) > 0
     ) attributable_returns`,
    [program.id, program.program_type, program.helper_id, [...OPEN_RETURN_STATUSES]]
  );
  const { rows: [disputes] } = await db.query(
    `SELECT COUNT(*)::int AS n FROM affiliate_statement_disputes
      WHERE affiliate_program_id = $1 AND status = 'open'`,
    [program.id]
  );
  const { rows: [corrections] } = await db.query(
    `SELECT COUNT(*)::int AS n FROM affiliate_referral_correction_requests
      WHERE affiliate_program_id = $1 AND status = 'pending'`,
    [program.id]
  );
  const { rows: [attributions] } = await db.query(
    `SELECT COUNT(*)::int AS n FROM affiliate_referral_attributions
      WHERE affiliate_program_id = $1 AND status = 'pending'`,
    [program.id]
  );
  const { rows: [commissions] } = await db.query(
    `SELECT COUNT(*)::int AS n, COALESCE(SUM(commission_cents), 0)::bigint AS cents
       FROM affiliate_commissions
      WHERE affiliate_program_id = $1 AND payout_id IS NULL
        AND status IN ('pending', 'confirmed')`,
    [program.id]
  );
  const { rows: [payouts] } = await db.query(
    `SELECT COUNT(*)::int AS n FROM affiliate_payouts
      WHERE affiliate_program_id = $1 AND status IN ('pending', 'processing')`,
    [program.id]
  );
  const { rows: [kits] } = await db.query(
    `SELECT COUNT(*)::int AS n FROM affiliate_supplier_kits
      WHERE affiliate_program_id = $1 AND status = 'active'`,
    [program.id]
  );
  const { rows: [links] } = await db.query(
    `SELECT COUNT(*)::int AS n FROM affiliate_referral_links
      WHERE affiliate_program_id = $1 AND status = 'active'`,
    [program.id]
  );

  const counts = {
    open_orders: orders.orders,
    open_returns: returns ? returns.n : 0,
    open_disputes: disputes ? disputes.n : 0,
    open_correction_requests: corrections ? corrections.n : 0,
    pending_attributions: attributions ? attributions.n : 0,
    unpaid_commissions: commissions ? commissions.n : 0,
    payouts_in_flight: payouts ? payouts.n : 0,
    active_kits: kits ? kits.n : 0,
    active_referral_links: links ? links.n : 0,
  };
  const checks = CHECK_DEFINITIONS.map((def) => {
    const check = {
      type: def.type,
      severity: def.severity,
      count: counts[def.type],
      disposition: def.disposition,
      detail: def.detail,
    };
    if (def.type === 'open_orders') {
      check.breakdown = {
        unaccepted: orders.unaccepted,
        acceptedUnshipped: orders.accepted_unshipped,
        shippedUndelivered: orders.shipped_undelivered,
      };
    }
    if (def.type === 'unpaid_commissions') {
      check.cents = Number(commissions ? commissions.cents : 0);
    }
    return check;
  });
  const attentionOpen = checks.filter((c) => c.severity === 'attention' && c.count > 0).length;
  return {
    programId: Number(program.id),
    status: program.status,
    generatedAt: new Date().toISOString(),
    summary: {
      total: checks.length,
      openAttention: attentionOpen,
      open: checks.reduce((acc, c) => acc + (c.count > 0 ? 1 : 0), 0),
    },
    // Nothing hard-blocks the close: open work is handed off, retired,
    // or kept payable (800). The actor acknowledges the named open
    // items instead of clearing them all first.
    canClose: program.status === 'active',
    acknowledgementRequired: attentionOpen > 0,
    checks,
  };
}

function serializeClosure(row, handoffs) {
  return {
    id: Number(row.id),
    programId: Number(row.affiliate_program_id),
    closedBy: row.closed_by,
    closedAt: row.closed_at,
    reason: row.reason,
    openItems: row.open_items || [],
    retiredLinkCount: Number(row.retired_link_count || 0),
    handoffCount: Number(row.handoff_count || 0),
    handoffs: (handoffs || []).map((h) => ({
      id: Number(h.id),
      orderId: String(h.order_id),
      handoffTo: h.handoff_to,
      orderStatus: h.order_status,
      decision: h.decision || null,
      shippedAt: h.shipped_at || null,
      trackingNumber: h.tracking_number || null,
      deliveredAt: h.delivered_at || null,
      fulfilledQuantity: Number(h.fulfilled_quantity || 0),
      totalQuantity: Number(h.total_quantity || 0),
      openReturnStatus: h.open_return_status || null,
      escalationId: h.escalation_id == null ? null : Number(h.escalation_id),
      escalationAlreadyOpen: h.escalation_already_open === true,
    })),
  };
}

async function getClosureReceipt(db, programId) {
  const { rows } = await db.query(
    `SELECT * FROM affiliate_program_closures WHERE affiliate_program_id = $1`,
    [programId]
  );
  if (!rows.length) return null;
  const { rows: handoffs } = await db.query(
    `SELECT * FROM affiliate_program_order_handoffs
      WHERE closure_id = $1 ORDER BY created_at ASC, id ASC`,
    [rows[0].id]
  );
  return serializeClosure(rows[0], handoffs);
}

// Close the program (800): one transaction writes the status, the
// closure receipt, the order handoffs (797), and the link retirements
// (798). No money moves: no commission, payout, or refund row is
// touched, and the close never voids anything.
async function closeProgram(pool, { program, userId, reason, acknowledgeOpenItems }) {
  const cleanReason = typeof reason === 'string' ? reason.trim() : '';
  if (!cleanReason || cleanReason.length > CLOSE_REASON_MAX) {
    const err = new Error('A reason of 1-500 characters is required');
    err.statusCode = 400;
    throw err;
  }
  return withTransaction(pool, async (client) => {
    const { rows: [locked] } = await client.query(
      'SELECT * FROM affiliate_programs WHERE id = $1 FOR UPDATE',
      [program.id]
    );
    if (!locked) {
      const err = new Error('Program not found');
      err.statusCode = 404;
      throw err;
    }
    if (locked.status === 'closed') {
      const err = new Error('This program is already closed');
      err.statusCode = 409;
      err.code = 'program_already_closed';
      throw err;
    }
    const checklist = await getOffboardingChecklist(client, locked);
    if (checklist.acknowledgementRequired && acknowledgeOpenItems !== true) {
      const err = new Error('Open items must be acknowledged before closing');
      err.statusCode = 400;
      err.code = 'open_items_require_acknowledgement';
      err.checklist = checklist;
      throw err;
    }

    // 797: every open order is handed to the admin escalation queue.
    // The handoff row is the audit record, carrying the order's state
    // at close time; the escalation row is what puts the order in
    // front of an admin (listAdminSupplierOrderEscalations). An order
    // that already has an open escalation keeps it — no duplicate row
    // — and the handoff records that instead.
    const openOrders = await listOpenOrders(client, locked);
    const handoffs = [];
    for (const order of openOrders) {
      const { rows: [existing] } = await client.query(
        `SELECT id FROM affiliate_supplier_order_escalations
          WHERE order_id = $1 AND affiliate_program_id = $2 AND status = 'open'`,
        [order.orderId, locked.id]
      );
      let escalationId = existing ? Number(existing.id) : null;
      const escalationAlreadyOpen = Boolean(existing);
      if (!existing) {
        const { rows: [inserted] } = await client.query(
          `INSERT INTO affiliate_supplier_order_escalations
             (affiliate_program_id, order_id, raised_by, reason, description)
           VALUES ($1, $2, $3, 'other', $4)
           RETURNING id`,
          [
            locked.id,
            order.orderId,
            userId,
            `Program ${locked.id} closed by its owner: open order handed off to the admin queue for fulfillment.`,
          ]
        );
        escalationId = Number(inserted.id);
      }
      handoffs.push({
        orderId: order.orderId,
        handoffTo: 'admin_queue',
        orderStatus: order.orderStatus,
        decision: order.decision,
        shippedAt: order.shippedAt,
        trackingNumber: order.trackingNumber,
        deliveredAt: order.deliveredAt,
        fulfilledQuantity: order.fulfilledQuantity,
        totalQuantity: order.totalQuantity,
        openReturnStatus: order.openReturnStatus,
        escalationId,
        escalationAlreadyOpen,
      });
    }

    // 798: active links retire. Archived links are untouched (already
    // non-attributing through `aff`, and the base `ref` still applies
    // per D-820); retired links attribute nothing new, and the
    // resolve path already requires both link and program active, so
    // the join URL answers the same minimal 404 as an unknown code.
    const { rows: retired } = await client.query(
      `UPDATE affiliate_referral_links
          SET status = 'retired', updated_at = CURRENT_TIMESTAMP
        WHERE affiliate_program_id = $1 AND status = 'active'
        RETURNING id`,
      [locked.id]
    );

    const { rows: [updated] } = await client.query(
      `UPDATE affiliate_programs
          SET status = 'closed', updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
        RETURNING *`,
      [locked.id]
    );

    const { rows: [closure] } = await client.query(
      `INSERT INTO affiliate_program_closures
         (affiliate_program_id, closed_by, reason, open_items, retired_link_count, handoff_count)
       VALUES ($1, $2, $3, $4::jsonb, $5, $6)
       RETURNING *`,
      [
        locked.id,
        userId,
        cleanReason,
        JSON.stringify(checklist.checks),
        retired.length,
        handoffs.length,
      ]
    );

    const storedHandoffs = [];
    for (const h of handoffs) {
      const { rows: [stored] } = await client.query(
        `INSERT INTO affiliate_program_order_handoffs
           (closure_id, affiliate_program_id, order_id, handoff_to,
            order_status, decision, shipped_at, tracking_number, delivered_at,
            fulfilled_quantity, total_quantity, open_return_status,
            escalation_id, escalation_already_open)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
         RETURNING *`,
        [
          closure.id,
          locked.id,
          h.orderId,
          h.handoffTo,
          h.orderStatus,
          h.decision,
          h.shippedAt,
          h.trackingNumber,
          h.deliveredAt,
          h.fulfilledQuantity,
          h.totalQuantity,
          h.openReturnStatus,
          h.escalationId,
          h.escalationAlreadyOpen,
        ]
      );
      storedHandoffs.push(stored);
    }

    return {
      program: updated,
      closure: serializeClosure(closure, storedHandoffs),
      checklist,
      retiredLinkCount: retired.length,
      handoffCount: handoffs.length,
    };
  }, 'close_affiliate_program');
}

module.exports = {
  CLOSE_REASON_MAX,
  OPEN_ORDER_STATUSES,
  CHECK_DEFINITIONS,
  checkDefinition,
  countOpenOrders,
  listOpenOrders,
  getOffboardingChecklist,
  getClosureReceipt,
  closeProgram,
  serializeClosure,
};
