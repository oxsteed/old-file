'use strict';

// Group 15 Slice 6e (D-833, D-834, D-835): supplier order inbox (771),
// order acceptance (772), and item and quantity summary (773), derived
// on read over the real stored records. No new order table, no
// order-row mutation.
//
// Verify-first: marketplace_orders has no supplier column and no
// accept/decline leg anywhere. An order links to a partner only two
// ways, and the inbox uses exactly those two:
//   1. durably, through an affiliate_commissions row for
//      (order, program) — the commission batch's own output; and
//   2. live, through the checkout snapshot on the line itself
//      (marketplace_order_items.affiliate_program_id, G15-A5/D-900):
//      the program resolved at checkout from the product's derived
//      type, stored in the same transaction as the order. The cart
//      is no longer the anchor: a deleted cart used to hide paid
//      orders from the inbox and orphan future commissions.
// Rows snapshotted NULL (no active program of the derived type at
// checkout, or a cart already gone before the backfill) stay
// invisible on the live branch and surface only once the batch has
// created a commission for them — the durable branch covers that.
//
// Inbox scope is fulfillable orders only: status paid, processing, or
// completed. Pending orders are unpaid, cancelled/refunded orders have
// nothing to fulfill (refunds surface in the 6d adjustment history).
// Item counts and totals count only the program's own items: one order
// can carry items for several programs, and a supplier must never see
// another program's lines in their summary.
const SUPPLIER_ORDER_STATUSES = new Set(['paid', 'processing', 'completed']);

// G15-A5 (D-900): the live branch is the checkout snapshot on the
// line itself. $1 is the program id, $2 its type, $3 its helper id.
// The snapshot must agree with all three — the line's program, the
// line's helper, and the program row's own type — so a snapshot that
// somehow names another program's helper or a mismatched type never
// counts. The cart is gone from this predicate entirely: deleting it
// cannot hide a paid order. (All three params stay bound: Postgres
// refuses an unreferenced bound param, and every caller already
// passes them in this order.)
function itemAttributableSql() {
  return `(
    EXISTS (
      SELECT 1 FROM affiliate_commissions ac
       WHERE ac.order_id = mo.id
         AND ac.affiliate_program_id = $1
         AND ac.product_id = oi.product_id
    )
    OR (
      oi.affiliate_program_id = $1
      AND oi.affiliate_helper_id = $3
      AND EXISTS (
        SELECT 1 FROM affiliate_programs ap
         WHERE ap.id = $1 AND ap.program_type = $2
      )
    )
  )`;
}

// Partial fulfillment (778, D-840): the summary is derived on read
// from the stored lines, never stored, so it cannot drift. 'none'
// when nothing is fulfilled, 'full' when every attributable unit is
// fulfilled, 'partial' otherwise.
function fulfillmentSummary(fulfilled, total) {
  const f = Number(fulfilled || 0);
  const t = Number(total || 0);
  return {
    status: t <= 0 || f <= 0 ? 'none' : f >= t ? 'full' : 'partial',
    fulfilled_quantity: f,
    total_quantity: t,
  };
}

function serializeSupplierOrder(row) {
  return {
    id: String(row.id),
    // AFF-06: the buyer is another person under the referrer model.
    // The supplier gets a first name for the handoff, never the
    // buyer's account id or email.
    customer_first_name: row.customer_first_name || null,
    fulfillment_method: row.fulfillment_method || 'shipping',
    pickup_window_start: row.pickup_window_start || null,
    pickup_window_end: row.pickup_window_end || null,
    pickup_ready_at: row.independently_fulfilled ? null : row.pickup_ready_at || null,
    // G15-A9 (D-910): the full-order money fields are dropped — the
    // whole order's totals leak another program's revenue when a cart
    // mixes programs (D-833). Only the program's own share is exposed.
    program_total_cents: Number(row.program_total_cents || 0),
    // The order stores the actual charged currency; legacy null stays unknown.
    currency_code: row.currency_code ?? null,
    status: row.status,
    independently_fulfilled:row.independently_fulfilled===true,
    payment_method: row.payment_method || null,
    item_count: Number(row.item_count || 0),
    total_quantity: Number(row.total_quantity || 0),
    fulfillment: fulfillmentSummary(row.fulfilled_quantity, row.total_quantity),
    created_at: row.created_at,
    updated_at: row.updated_at,
    completed_at: row.completed_at || null,
    age_days: row.age_days == null ? null : Math.round(Number(row.age_days) * 10) / 10,
    decision: row.decision
      ? { decision: row.decision, decided_at: row.decided_at, reason: row.reason || null }
      : null,
    has_open_escalation: row.has_open_escalation === true,
    // Delay notice (779, D-841): an open supplier-flagged delay on
    // this order for this program, if any.
    has_open_delay: row.has_open_delay === true,
    // Shipment (776, D-838): the stored shipment state, never an
    // invented carrier event. shipped_at/tracking_number are the
    // migration-134 columns the admin mark-shipped leg already writes;
    // delivered_at is stamped by the buyer confirmation leg (780,
    // D-842) and is null until then.
    shipped_at: row.independently_fulfilled ? null : row.shipped_at || null,
    tracking_number: row.independently_fulfilled ? null : row.tracking_number || null,
    delivered_at: row.independently_fulfilled ? null : row.delivered_at || null,
    // Fulfillment deadline (774, D-836): no deadline or SLA exists for
    // marketplace orders anywhere (food promised_at is restaurant-domain
    // only), so the deadline is explicitly null with its source stated
    // as none — never an invented date. What the inbox surfaces instead
    // is the fulfillment age (above) and the awaiting-acceptance
    // attention state: an undecided order is awaiting acceptance.
    deadline: null,
    deadline_source: 'none',
    awaiting_acceptance: row.decision == null,
  };
}

async function listSupplierOrders(pool, program, { status, limit = 50, offset = 0 } = {}) {
  const params = [program.id, program.program_type, program.helper_id];
  const statusList = status ? [status] : [...SUPPLIER_ORDER_STATUSES];
  const attributable = itemAttributableSql();
  const { rows } = await pool.query(
    `SELECT
       mo.*,
       EXISTS(SELECT 1 FROM marketplace_suborders z WHERE z.order_id=mo.id) AS independently_fulfilled,
       u.first_name AS customer_first_name,
       COUNT(oi.id) FILTER (WHERE ${attributable})::int AS item_count,
       COALESCE(SUM(oi.quantity) FILTER (WHERE ${attributable}), 0)::int AS total_quantity,
       COALESCE(SUM(oi.fulfilled_quantity) FILTER (WHERE ${attributable}), 0)::int AS fulfilled_quantity,
       COALESCE(SUM(oi.total_price_cents) FILTER (WHERE ${attributable}), 0)::bigint AS program_total_cents,
       EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - mo.created_at)) / 86400 AS age_days,
       d.decision AS decision,
       d.decided_at AS decided_at,
       d.reason AS reason,
       EXISTS (
         SELECT 1 FROM affiliate_supplier_order_escalations e
          WHERE e.order_id = mo.id
            AND e.affiliate_program_id = $1
            AND e.status = 'open'
       ) AS has_open_escalation,
       EXISTS (
         SELECT 1 FROM affiliate_supplier_order_delays dly
          WHERE dly.order_id = mo.id
            AND dly.affiliate_program_id = $1
            AND dly.status = 'open'
       ) AS has_open_delay
       FROM marketplace_orders mo
       JOIN marketplace_order_items oi ON oi.order_id = mo.id
       JOIN marketplace_products mp ON oi.product_id = mp.id
       LEFT JOIN users u ON u.id = mo.customer_id
       LEFT JOIN affiliate_supplier_order_decisions d
         ON d.order_id = mo.id AND d.affiliate_program_id = $1
      WHERE mo.status = ANY($${params.length + 1}::text[])
      GROUP BY mo.id, u.first_name, d.decision, d.decided_at, d.reason
     HAVING COUNT(oi.id) FILTER (WHERE ${attributable}) > 0
      ORDER BY mo.created_at DESC
      LIMIT $${params.length + 2} OFFSET $${params.length + 3}`,
    [...params, statusList, limit, offset]
  );
  const { rows: [countRow] } = await pool.query(
    `SELECT COUNT(*)::int AS total FROM (
       SELECT mo.id
         FROM marketplace_orders mo
         JOIN marketplace_order_items oi ON oi.order_id = mo.id
         JOIN marketplace_products mp ON oi.product_id = mp.id
        WHERE mo.status = ANY($4::text[])
        GROUP BY mo.id
       HAVING COUNT(oi.id) FILTER (WHERE ${attributable}) > 0
     ) attributable_orders`,
    [...params, statusList]
  );
  return { rows: rows.map(serializeSupplierOrder), total: countRow ? countRow.total : rows.length };
}

async function getSupplierOrderDetail(pool, program, orderId) {
  const attributable = itemAttributableSql();
  const { rows } = await pool.query(
    `SELECT
       mo.*,
       EXISTS(SELECT 1 FROM marketplace_suborders z WHERE z.order_id=mo.id) AS independently_fulfilled,
       u.first_name AS customer_first_name,
       COUNT(oi.id) FILTER (WHERE ${attributable})::int AS item_count,
       COALESCE(SUM(oi.quantity) FILTER (WHERE ${attributable}), 0)::int AS total_quantity,
       COALESCE(SUM(oi.fulfilled_quantity) FILTER (WHERE ${attributable}), 0)::int AS fulfilled_quantity,
       COALESCE(SUM(oi.total_price_cents) FILTER (WHERE ${attributable}), 0)::bigint AS program_total_cents,
       EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - mo.created_at)) / 86400 AS age_days,
       d.decision AS decision,
       d.decided_at AS decided_at,
       d.reason AS reason,
       EXISTS (
         SELECT 1 FROM affiliate_supplier_order_escalations e
          WHERE e.order_id = mo.id
            AND e.affiliate_program_id = $1
            AND e.status = 'open'
       ) AS has_open_escalation,
       EXISTS (
         SELECT 1 FROM affiliate_supplier_order_delays dly
          WHERE dly.order_id = mo.id
            AND dly.affiliate_program_id = $1
            AND dly.status = 'open'
       ) AS has_open_delay
       FROM marketplace_orders mo
       JOIN marketplace_order_items oi ON oi.order_id = mo.id
       JOIN marketplace_products mp ON oi.product_id = mp.id
       LEFT JOIN users u ON u.id = mo.customer_id
       LEFT JOIN affiliate_supplier_order_decisions d
         ON d.order_id = mo.id AND d.affiliate_program_id = $1
      WHERE mo.id = $4 AND mo.status = ANY($5::text[])
      GROUP BY mo.id, u.first_name, d.decision, d.decided_at, d.reason
     HAVING COUNT(oi.id) FILTER (WHERE ${attributable}) > 0`,
    [program.id, program.program_type, program.helper_id, orderId, [...SUPPLIER_ORDER_STATUSES]]
  );
  if (!rows.length) return null;
  const order = serializeSupplierOrder(rows[0]);
  // AFF-06: the shipping address is fulfillment data only for a
  // shipping order. A pickup order exposes no address at all.
  const isManagedSeller=rows[0].independently_fulfilled ? (await pool.query('SELECT 1 FROM marketplace_suborders WHERE order_id=$1 AND seller_owner_id=$2 AND seller_business_id IS NOT NULL LIMIT 1',[orderId,program.helper_id])).rowCount>0 : true;
  order.shipping_address = isManagedSeller && order.fulfillment_method === 'shipping'
    ? (rows[0].shipping_address || null)
    : null;
  order.notes = isManagedSeller ? rows[0].notes || null : null;
  const { rows: lines } = await pool.query(
    `SELECT oi.id, oi.product_id, mp.name AS product_name, oi.quantity,
            oi.fulfilled_quantity, oi.status, oi.unit_price_cents, oi.total_price_cents
       FROM marketplace_order_items oi
       JOIN marketplace_orders mo ON mo.id = oi.order_id
       JOIN marketplace_products mp ON oi.product_id = mp.id
      WHERE oi.order_id = $4 AND ${attributable}
      ORDER BY oi.id ASC`,
    [program.id, program.program_type, program.helper_id, orderId]
  );
  const { rows: commissions } = await pool.query(
    `SELECT ac.*, mp.name AS product_name
       FROM affiliate_commissions ac
       JOIN marketplace_products mp ON ac.product_id = mp.id
      WHERE ac.order_id = $2 AND ac.affiliate_program_id = $1
      ORDER BY ac.created_at ASC`,
    [program.id, orderId]
  );
  const { rows: escalations } = await pool.query(
    `SELECT e.*, u.first_name AS raised_by_first_name
       FROM affiliate_supplier_order_escalations e
       LEFT JOIN users u ON u.id = e.raised_by
      WHERE e.order_id = $2 AND e.affiliate_program_id = $1
      ORDER BY e.created_at DESC
      LIMIT 20`,
    [program.id, orderId]
  );
  const { rows: delays } = await pool.query(
    `SELECT dly.*, u.first_name AS raised_by_first_name
       FROM affiliate_supplier_order_delays dly
       LEFT JOIN users u ON u.id = dly.raised_by
      WHERE dly.order_id = $2 AND dly.affiliate_program_id = $1
      ORDER BY dly.created_at DESC
      LIMIT 20`,
    [program.id, orderId]
  );
  return {
    order,
    // Internal only: notification routing for decide/ship/delay.
    // The controller strips this before responding (AFF-06).
    buyerId: rows[0].customer_id,
    lines: lines.map((line) => ({
      id: String(line.id),
      product_id: line.product_id,
      product_name: line.product_name,
      quantity: Number(line.quantity || 0),
      fulfilled_quantity: Number(line.fulfilled_quantity || 0),
      remaining_quantity: Math.max(0, Number(line.quantity || 0) - Number(line.fulfilled_quantity || 0)),
      status: line.status || 'pending',
      unit_price_cents: Number(line.unit_price_cents || 0),
      total_price_cents: Number(line.total_price_cents || 0),
      // Item prices are stored on the same parent order, in its single
      // order currency. No independent line currency exists in the schema.
      currency_code: order.currency_code,
    })),
    commissions: commissions.map((c) => ({
      id: String(c.id),
      product_id: c.product_id,
      product_name: c.product_name,
      commission_cents: Number(c.commission_cents || 0),
      commission_rate: c.commission_rate,
      status: c.status,
    })),
    decision: order.decision,
    escalations: escalations.map((e) => ({
      id: String(e.id),
      reason: e.reason,
      description: e.description,
      status: e.status,
      raised_by_first_name: e.raised_by_first_name || null,
      created_at: e.created_at,
      decided_at: e.decided_at || null,
      decision_note: e.decision_note || null,
    })),
    delays: delays.map((d) => serializeDelay(d)),
  };
}

// Order acceptance (772, D-834): the decision row is itself the audit
// record (decided_by/decided_at stored, reason stored). The order row is
// never mutated: acceptance is a state change and a notice only, never a
// payout or a charge. Deciding twice with the same decision is an
// idempotent 200 with the current decision; deciding the other way is a
// 409, never a silent overwrite. The caller notifies the buyer after
// the transaction commits; a notice failure never fails the decision.
function serializeDecision(row) {
  return {
    id: String(row.id),
    decision: row.decision,
    decided_by: row.decided_by,
    decided_at: row.decided_at,
    reason: row.reason || null,
  };
}

async function decideSupplierOrder({ pool, program, orderId, userId, decision, reason }) {
  if (!['accepted', 'declined'].includes(decision)) {
    const err = new Error('Decision must be accepted or declined');
    err.statusCode = 400;
    throw err;
  }
  const cleanReason = typeof reason === 'string' ? reason.trim() : '';
  if (cleanReason.length > 500) {
    const err = new Error('A decision reason is at most 500 characters');
    err.statusCode = 400;
    throw err;
  }
  if (decision === 'declined' && !cleanReason) {
    const err = new Error('A reason is required to decline an order');
    err.statusCode = 400;
    throw err;
  }
  // Attribution + fulfillable status first: an order that is not the
  // program's, or is cancelled/refunded, is a 404, never a decision.
  const detail = await getSupplierOrderDetail(pool, program, orderId);
  if (!detail) {
    const err = new Error('Order not found');
    err.statusCode = 404;
    throw err;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [existing] } = await client.query(
      `SELECT * FROM affiliate_supplier_order_decisions
        WHERE order_id = $1 AND affiliate_program_id = $2
        FOR UPDATE`,
      [orderId, program.id]
    );
    if (existing) {
      if (existing.decision === decision) {
        await client.query('COMMIT');
        return { decision: serializeDecision(existing), alreadyDecided: true, buyerId: detail.buyerId };
      }
      const err = new Error(`Order already ${existing.decision}`);
      err.statusCode = 409;
      throw err;
    }
    const { rows: [inserted] } = await client.query(
      `INSERT INTO affiliate_supplier_order_decisions
         (affiliate_program_id, order_id, decision, decided_by, reason)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [program.id, orderId, decision, userId, cleanReason || null]
    );
    await client.query('COMMIT');
    return { decision: serializeDecision(inserted), alreadyDecided: false, buyerId: detail.buyerId };
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {}
    // G15-A10 (D-911): a concurrent first decide lost the race to the
    // UNIQUE (order_id, affiliate_program_id) row. The decision landed,
    // so answer idempotently instead of 500ing: re-read the winner's row
    // and return the 200 when it matches, the 409 when it differs.
    if (err.code === '23505') {
      const { rows: [winner] } = await pool.query(
        `SELECT * FROM affiliate_supplier_order_decisions
          WHERE order_id = $1 AND affiliate_program_id = $2`,
        [orderId, program.id]
      );
      if (winner) {
        if (winner.decision === decision) {
          return { decision: serializeDecision(winner), alreadyDecided: true, buyerId: detail.buyerId };
        }
        const conflict = new Error(`Order already ${winner.decision}`);
        conflict.statusCode = 409;
        throw conflict;
      }
    }
    throw err;
  } finally {
    client.release();
  }
}

// Shipment status (776, D-838) + tracking update (777, D-839): the
// supplier leg of the admin mark-shipped endpoint
// (adminOrdersController.markShipped, ADM-063). It writes the same
// stored columns (migration 134: shipped_at, tracking_number), follows
// the same transition rule (paid -> processing ships; processing ->
// processing only updates the tracking number, shipped_at untouched),
// and logs the same order_action_log 'shipped' action with the
// supplier as performed_by. The order row is never mutated except
// through this transition, and the migration-603 trigger remains the
// second line of defense (a 23514 surfaces as a 409 in the caller).
// Shipment requires an accepted decision: acceptance (772) precedes
// fulfillment, and a declined or undecided order is a 409, never a
// shipment. The caller notifies the buyer after the transaction
// commits; a notice failure never fails the shipment.
// Tracking is stored, never invented: a null tracking_number means no
// tracking was provided, and the carrier lives only in the action-log
// details (there is no carrier column on the order row — the admin leg
// does the same).
function serializeShipment(row) {
  return {
    id: String(row.id),
    status: row.status,
    fulfillment_method: row.fulfillment_method || 'shipping',
    pickup_ready_at: row.pickup_ready_at || null,
    shipped_at: row.shipped_at || null,
    tracking_number: row.tracking_number || null,
    delivered_at: row.delivered_at || null,
  };
}

async function shipSupplierOrder({ pool, program, orderId, userId, trackingNumber, carrier }) {
  const cleanTracking = typeof trackingNumber === 'string' ? trackingNumber.trim() : '';
  if (cleanTracking.length > 255) {
    const err = new Error('A tracking number is at most 255 characters');
    err.statusCode = 400;
    throw err;
  }
  const cleanCarrier = typeof carrier === 'string' ? carrier.trim() : '';
  if (cleanCarrier.length > 120) {
    const err = new Error('A carrier name is at most 120 characters');
    err.statusCode = 400;
    throw err;
  }
  // Attribution + fulfillable status first: an order that is not the
  // program's, or is cancelled/refunded, is a 404, never a shipment.
  const detail = await getSupplierOrderDetail(pool, program, orderId);
  if (!detail) {
    const err = new Error('Order not found');
    err.statusCode = 404;
    throw err;
  }
  if (!detail.order.decision || detail.order.decision.decision !== 'accepted') {
    const err = new Error('Accept the order before marking it as shipped');
    err.statusCode = 409;
    throw err;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [order] } = await client.query(
      `SELECT * FROM marketplace_orders WHERE id = $1 FOR UPDATE`,
      [orderId]
    );
    if (!order) {
      const err = new Error('Order not found');
      err.statusCode = 404;
      throw err;
    }
    // Affiliate credit is not seller authority. Managed orders may
    // only ship through the canonical parcel service with exact ownership.
    const {rows:managed}=await client.query('SELECT * FROM marketplace_suborders WHERE order_id=$1 ORDER BY id FOR UPDATE',[orderId]);
    if(managed.length){
      if(order.hub_marketplace_order_id)throw Object.assign(new Error('Use Station proof'),{statusCode:409});
      const fulfillment=require('./marketplaceFulfillment');
      const eligible=managed.filter(c=>c.seller_business_id&&String(c.seller_owner_id)===String(userId));
      if(eligible.length!==1)throw Object.assign(new Error('Fulfill the exact seller order in Business Hub'),{statusCode:409});
      const child=eligible[0];
      await fulfillment.authorizeSeller(client,child.seller_business_id,userId,true);
      const query='SELECT oi.id,oi.quantity,oi.fulfilled_quantity,COALESCE((SELECT sum(l.quantity) FROM marketplace_shipment_lines l WHERE l.order_item_id=oi.id),0)::int AS allocated,'+itemAttributableSql()+' AS attributable FROM marketplace_order_items oi JOIN marketplace_orders mo ON mo.id=oi.order_id WHERE oi.suborder_id=$4 AND oi.order_id=$5 ORDER BY oi.id';
      const {rows:ownLines}=await client.query(query,[program.id,program.program_type,program.helper_id,child.id,orderId]);
      if(!ownLines.length||ownLines.some(line=>!line.attributable))throw Object.assign(new Error('Use exact seller shipment quantities in Business Hub'),{statusCode:409});
      const key='affiliate-parcel:'+program.id+':'+require('crypto').createHash('sha256').update(JSON.stringify([cleanCarrier,cleanTracking])).digest('hex');
      const {rows:[prior]}=await client.query('SELECT * FROM marketplace_shipments WHERE suborder_id=$1 AND client_key=$2',[child.id,key]);
      const project=parcel=>({...parcel,status:order.status==='paid'?'processing':order.status,fulfillment_method:parcel.method,shipped_at:parcel.method==='shipping'?parcel.created_at:null,pickup_ready_at:parcel.method==='pickup'?parcel.created_at:null});
      if(prior){const parcel=await fulfillment.parcelProjection(client,prior);await client.query('COMMIT');return {shipment:project(parcel),alreadyShipped:true,buyerId:detail.buyerId};}
      const accepted=child.fulfillment_state==='awaiting_acceptance'?await fulfillment.acceptLocked(client,order,child,userId):child;
      const lines=ownLines.filter(l=>Number(l.fulfilled_quantity)>Number(l.allocated)).map(l=>({itemId:String(l.id),quantity:Number(l.fulfilled_quantity)-Number(l.allocated)}));
      if(!lines.length)throw Object.assign(new Error('Prepare unshipped quantities first'),{statusCode:409});
      const result=await fulfillment.createParcelLocked(client,order,accepted,userId,{clientRequestId:key,lines,trackingNumber:cleanTracking,carrier:cleanCarrier});
      await client.query('COMMIT');
      return {shipment:project(result.shipment),alreadyShipped:false,buyerId:detail.buyerId};
    }
    if(order.fulfillment_method==='pickup')throw Object.assign(new Error('Historical pickup requires exact seller reconciliation'),{statusCode:409});
    let updated;
    if (order.status === 'paid') {
      // MK-04: a pickup order is marked ready for pickup, not shipped.
      const isPickup = order.fulfillment_method === 'pickup';
      const { rows: [row] } = await client.query(
        isPickup
          ? `UPDATE marketplace_orders
                SET status = 'processing',
                    pickup_ready_at = COALESCE(pickup_ready_at, CURRENT_TIMESTAMP),
                    updated_at = CURRENT_TIMESTAMP
              WHERE id = $2
              RETURNING *`
          : `UPDATE marketplace_orders
                SET status = 'processing', shipped_at = CURRENT_TIMESTAMP,
                    tracking_number = $1, updated_at = CURRENT_TIMESTAMP
              WHERE id = $2
              RETURNING *`,
        [cleanTracking || null, orderId]
      );
      updated = row;
    } else if (order.status === 'processing') {
      // Tracking update (777, D-839): shipped_at untouched. Pickup
      // orders (G15-B17) never take a tracking number; re-marking ready
      // is idempotent and keeps the original pickup_ready_at.
      const isPickup = order.fulfillment_method === 'pickup';
      const { rows: [row] } = await client.query(
        isPickup
          ? `UPDATE marketplace_orders
                SET pickup_ready_at = COALESCE(pickup_ready_at, CURRENT_TIMESTAMP),
                    updated_at = CURRENT_TIMESTAMP
              WHERE id = $2
              RETURNING *`
          : `UPDATE marketplace_orders
                SET tracking_number = $1, updated_at = CURRENT_TIMESTAMP
              WHERE id = $2
              RETURNING *`,
        [cleanTracking || null, orderId]
      );
      updated = row;
    } else {
      const err = new Error(`Order cannot be marked shipped from status '${order.status}'. Only paid orders can be shipped.`);
      err.statusCode = 409;
      throw err;
    }
    // Delay notice (779, D-841): shipping closes the episode — an open
    // delay on this order for this program resolves in the same
    // transaction, so the delay can never outlive the shipment.
    await resolveOpenOrderDelays(client, { orderId, programId: program.id, resolution: 'resolved_by_shipment', userId });
    await client.query(
      `INSERT INTO order_action_log (order_id, action_type, action_details, performed_by)
       VALUES ($1, $4, $2, $3)`,
      [orderId, JSON.stringify({ trackingNumber: updated.fulfillment_method === 'pickup' ? null : (cleanTracking || null), carrier: updated.fulfillment_method === 'pickup' ? null : (cleanCarrier || null), shippedBy: 'supplier', fulfillmentMethod: updated.fulfillment_method || 'shipping' }), userId, updated.fulfillment_method === 'pickup' ? 'pickup_ready' : 'shipped']
    );
    await client.query('COMMIT');
    return {
      shipment: serializeShipment(updated),
      alreadyShipped: order.status === 'processing',
      buyerId: detail.buyerId,
    };
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {}
    // Migration 603's trigger surfaces as 23514; the caller maps it to
    // a 409, the same second line of defense as the admin leg.
    if (err && err.code === '23514') err.statusCode = 409;
    throw err;
  } finally {
    client.release();
  }
}

// Partial fulfillment (778, D-840): the supplier fulfills some lines
// or some quantities of an accepted order while the rest stays open.
// fulfilled_quantity is the stored record and the line status follows
// it ('partial' while 0 < fulfilled < quantity, 'fulfilled' when
// equal); the order row is never touched, so a partial fulfillment can
// never silently mark the whole order fulfilled. Every line is locked
// FOR UPDATE inside one transaction, so two concurrent fulfills cannot
// double-count a line: the second sees the first's fulfilled count
// before it applies its own, and the migration's range CHECK is the
// second line of defense (23514 -> 409). No buyer notice: visibility
// is the requirement, and the ship notice is the buyer ping.
async function fulfillSupplierOrderLines({ pool, program, orderId, userId, lines }) {
  if (!Array.isArray(lines) || lines.length === 0 || lines.length > 100) {
    const err = new Error('Provide between 1 and 100 lines to fulfill');
    err.statusCode = 400;
    throw err;
  }
  const wanted = new Map();
  for (const entry of lines) {
    const itemId = Number(entry && entry.itemId);
    const quantity = entry && entry.quantity;
    if (!Number.isInteger(itemId) || itemId <= 0) {
      const err = new Error('Each line needs a valid itemId');
      err.statusCode = 400;
      throw err;
    }
    if (!Number.isInteger(quantity) || quantity <= 0) {
      const err = new Error('Each line needs a positive whole quantity to fulfill');
      err.statusCode = 400;
      throw err;
    }
    if (wanted.has(itemId)) {
      const err = new Error('List each line once per fulfillment');
      err.statusCode = 400;
      throw err;
    }
    wanted.set(itemId, quantity);
  }
  // Attribution + accepted decision first, the same gates as ship: an
  // order that is not the program's, or is cancelled/refunded, is a
  // 404; an undecided or declined order is a 409.
  const detail = await getSupplierOrderDetail(pool, program, orderId);
  if (!detail) {
    const err = new Error('Order not found');
    err.statusCode = 404;
    throw err;
  }
  if (!detail.order.decision || detail.order.decision.decision !== 'accepted') {
    const err = new Error('Accept the order before fulfilling it');
    err.statusCode = 409;
    throw err;
  }
  const attributable = itemAttributableSql();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [order] } = await client.query(
      `SELECT * FROM marketplace_orders WHERE id = $1 FOR UPDATE`,
      [orderId]
    );
    if (!order) {
      const err = new Error('Order not found');
      err.statusCode = 404;
      throw err;
    }
    // G15-B11 (D-924): lines cannot be fulfilled on a delivered order —
    // fulfilling after the buyer confirmed delivery would move the return
    // bound (fulfilled_quantity) on an order already closed as delivered.
    if (order.status === 'completed') {
      const err = new Error('Order is already delivered');
      err.statusCode = 409;
      throw err;
    }
    const {rows:managed}=await client.query('SELECT * FROM marketplace_suborders WHERE order_id=$1 ORDER BY id FOR UPDATE',[orderId]);
    let allowedChild=null;
    if(managed.length){
      if(order.hub_marketplace_order_id)throw Object.assign(new Error('Use Station proof'),{statusCode:409});
      const owned=managed.filter(c=>c.seller_business_id&&String(c.seller_owner_id)===String(userId));
      if(owned.length!==1)throw Object.assign(new Error('Use the exact seller order in Business Hub'),{statusCode:409});
      allowedChild=owned[0];
      const fulfillment=require('./marketplaceFulfillment');
      await fulfillment.authorizeSeller(client,allowedChild.seller_business_id,userId,true);
      await fulfillment.assertNoCancellation(client,orderId);
      if(!['awaiting_acceptance','accepted','shipping'].includes(allowedChild.fulfillment_state)||!['paid','processing'].includes(allowedChild.status))throw Object.assign(new Error('Seller order is no longer open'),{statusCode:409});
      if(allowedChild.fulfillment_state==='awaiting_acceptance')await fulfillment.acceptLocked(client,order,allowedChild,userId);
    }
    const updatedLines = [];
    for (const [itemId, quantity] of wanted) {
      const { rows: [line] } = await client.query(
        `SELECT oi.* FROM marketplace_order_items oi
           JOIN marketplace_orders mo ON mo.id = oi.order_id
           JOIN marketplace_products mp ON oi.product_id = mp.id
          WHERE oi.id = $4 AND oi.order_id = $5 AND ${attributable}
          FOR UPDATE OF oi`,
        [program.id, program.program_type, program.helper_id, itemId, orderId]
      );
      if (!line || (allowedChild&&String(line.suborder_id)!==String(allowedChild.id))) {
        const err = new Error('Order line not found');
        err.statusCode = 404;
        throw err;
      }
      const fulfilled = Number(line.fulfilled_quantity || 0) + quantity;
      if (fulfilled > Number(line.quantity)) {
        const err = new Error(`Cannot fulfill ${fulfilled} of ${line.quantity} ordered for this line`);
        err.statusCode = 409;
        throw err;
      }
      const status = fulfilled >= Number(line.quantity) ? 'fulfilled' : 'partial';
      const { rows: [updated] } = await client.query(
        `UPDATE marketplace_order_items
            SET fulfilled_quantity = $1, status = $2
          WHERE id = $3
          RETURNING *`,
        [fulfilled, status, itemId]
      );
      await client.query(
        `INSERT INTO order_action_log (order_id, action_type, action_details, performed_by)
         VALUES ($1, 'line_fulfilled', $2, $3)`,
        [orderId, JSON.stringify({ itemId, quantity, fulfilledQuantity: fulfilled, status, fulfilledBy: 'supplier' }), userId]
      );
      updatedLines.push({
        id: String(updated.id),
        product_id: updated.product_id,
        quantity: Number(updated.quantity || 0),
        fulfilled_quantity: Number(updated.fulfilled_quantity || 0),
        remaining_quantity: Math.max(0, Number(updated.quantity || 0) - Number(updated.fulfilled_quantity || 0)),
        status: updated.status,
      });
    }
    await client.query('COMMIT');
    const after = await getSupplierOrderDetail(pool, program, orderId);
    return {
      lines: updatedLines,
      fulfillment: after ? after.order.fulfillment : fulfillmentSummary(0, 0),
      orderStatus: order.status,
    };
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {}
    if (err && err.code === '23514') err.statusCode = 409;
    throw err;
  } finally {
    client.release();
  }
}

// Delay notice (779, D-841): a delay is a supplier-flagged state —
// D-836 established there is no deadline or expected window for
// marketplace orders anywhere, so nothing here computes an overdue.
// The delay row is the record (the D-825 one-open rule: one open delay
// per order+program); the buyer is notified after the row commits, and
// resolving closes the episode, so a still-stuck order can be flagged
// again after a human looked at it. Shipping and delivery confirmation
// resolve open delays in-transaction (resolved_by_shipment /
// resolved_by_delivery); the delay never touches the order row.
const DELAY_REASONS = new Set(['awaiting_stock', 'carrier_delay', 'supplier_delay', 'other']);

function serializeDelay(row) {
  return {
    id: String(row.id),
    affiliate_program_id: String(row.affiliate_program_id),
    order_id: String(row.order_id),
    reason: row.reason,
    message: row.message,
    status: row.status,
    raised_by: row.raised_by,
    raised_by_first_name: row.raised_by_first_name || null,
    created_at: row.created_at,
    resolved_by: row.resolved_by || null,
    resolved_at: row.resolved_at || null,
    resolution: row.resolution || null,
    resolution_note: row.resolution_note || null,
  };
}

// Runs inside the caller's transaction on an already-connected client.
// programId null resolves delays from every program on the order (the
// delivery-confirmation leg); a program id scopes it to that program
// (the ship leg). Returns the resolved rows.
async function resolveOpenOrderDelays(client, { orderId, programId, resolution, userId }) {
  const params = [orderId, resolution, userId || null];
  let programClause = '';
  if (programId != null) {
    params.push(programId);
    programClause = ` AND affiliate_program_id = $${params.length}`;
  }
  const { rows } = await client.query(
    `UPDATE affiliate_supplier_order_delays
        SET status = 'resolved', resolved_by = $3, resolved_at = CURRENT_TIMESTAMP,
            resolution = $2, updated_at = CURRENT_TIMESTAMP
      WHERE order_id = $1 AND status = 'open'${programClause}
      RETURNING *`,
    params
  );
  return rows;
}

async function raiseSupplierOrderDelay({ pool, program, orderId, userId, reason, message }) {
  if (!DELAY_REASONS.has(reason)) {
    const err = new Error('A delay reason is required');
    err.statusCode = 400;
    throw err;
  }
  const cleanMessage = typeof message === 'string' ? message.trim() : '';
  if (cleanMessage.length < 1 || cleanMessage.length > 1000) {
    const err = new Error('A delay message of 1 to 1000 characters is required');
    err.statusCode = 400;
    throw err;
  }
  // Attribution + accepted decision first, the same gates as ship and
  // fulfill: an order that is not the program's, or is cancelled /
  // refunded, is a 404; an undecided or declined order is a 409.
  const detail = await getSupplierOrderDetail(pool, program, orderId);
  if (!detail) {
    const err = new Error('Order not found');
    err.statusCode = 404;
    throw err;
  }
  if (!detail.order.decision || detail.order.decision.decision !== 'accepted') {
    const err = new Error('Accept the order before flagging a delay');
    err.statusCode = 409;
    throw err;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [order] } = await client.query(
      `SELECT * FROM marketplace_orders WHERE id = $1 FOR UPDATE`,
      [orderId]
    );
    if (!order) {
      const err = new Error('Order not found');
      err.statusCode = 404;
      throw err;
    }
    // G15-B11 (D-924): a delay cannot be raised on a delivered order —
    // delivery already happened, so there is nothing left to delay.
    if (order.status === 'completed') {
      const err = new Error('Order is already delivered');
      err.statusCode = 409;
      throw err;
    }
    const { rows: [open] } = await client.query(
      `SELECT id FROM affiliate_supplier_order_delays
        WHERE order_id = $1 AND affiliate_program_id = $2 AND status = 'open'
        FOR UPDATE`,
      [orderId, program.id]
    );
    if (open) {
      const err = new Error('A delay is already open for this order');
      err.statusCode = 409;
      throw err;
    }
    const { rows: [delay] } = await client.query(
      `INSERT INTO affiliate_supplier_order_delays
         (affiliate_program_id, order_id, raised_by, reason, message)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [program.id, orderId, userId, reason, cleanMessage]
    );
    await client.query('COMMIT');
    return { delay: serializeDelay(delay), buyerId: detail.buyerId };
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {}
    // G15-A10 (D-911): a concurrent raise lost the race to the partial
    // unique index on open delays. The open row exists, so answer the
    // 409 the pre-check returns instead of 500ing.
    if (err.code === '23505') {
      const conflict = new Error('A delay is already open for this order');
      conflict.statusCode = 409;
      throw conflict;
    }
    throw err;
  } finally {
    client.release();
  }
}

async function resolveSupplierOrderDelay({ pool, program, orderId, delayId, userId, note }) {
  const cleanNote = typeof note === 'string' ? note.trim() : '';
  if (cleanNote.length > 500) {
    const err = new Error('A resolution note is at most 500 characters');
    err.statusCode = 400;
    throw err;
  }
  const detail = await getSupplierOrderDetail(pool, program, orderId);
  if (!detail) {
    const err = new Error('Order not found');
    err.statusCode = 404;
    throw err;
  }
  if (!detail.order.decision || detail.order.decision.decision !== 'accepted') {
    const err = new Error('Accept the order before resolving its delay');
    err.statusCode = 409;
    throw err;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [delay] } = await client.query(
      `SELECT * FROM affiliate_supplier_order_delays
        WHERE id = $1 AND order_id = $2 AND affiliate_program_id = $3
        FOR UPDATE`,
      [delayId, orderId, program.id]
    );
    if (!delay) {
      const err = new Error('Delay not found');
      err.statusCode = 404;
      throw err;
    }
    if (delay.status !== 'open') {
      const err = new Error('This delay is already resolved');
      err.statusCode = 409;
      throw err;
    }
    const { rows: [resolved] } = await client.query(
      `UPDATE affiliate_supplier_order_delays
          SET status = 'resolved', resolved_by = $1, resolved_at = CURRENT_TIMESTAMP,
              resolution = 'resolved_by_supplier', resolution_note = $2,
              updated_at = CURRENT_TIMESTAMP
        WHERE id = $3
        RETURNING *`,
      [userId, cleanNote || null, delayId]
    );
    await client.query('COMMIT');
    return { delay: serializeDelay(resolved) };
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {}
    throw err;
  } finally {
    client.release();
  }
}

// Supplier contact escalation (775, D-837): the escalation row is the
// record (the delivery-delay pattern's open-issue leg: one open
// escalation per order+program, the D-825 one-open rule). Resolving
// closes the episode, so a still-stuck order can escalate again after
// a human looked at it. The escalation never touches the order row.
const ESCALATION_REASONS = new Set(['unaccepted', 'fulfillment_stuck', 'buyer_reported', 'other']);

function serializeEscalation(row) {
  return {
    id: String(row.id),
    affiliate_program_id: String(row.affiliate_program_id),
    order_id: String(row.order_id),
    reason: row.reason,
    description: row.description,
    status: row.status,
    raised_by: row.raised_by,
    raised_by_first_name: row.raised_by_first_name || null,
    created_at: row.created_at,
    decided_by: row.decided_by || null,
    decided_at: row.decided_at || null,
    decision_note: row.decision_note || null,
  };
}

async function raiseSupplierOrderEscalation({ pool, program, orderId, userId, reason, description }) {
  if (!ESCALATION_REASONS.has(reason)) {
    const err = new Error('Reason must be unaccepted, fulfillment_stuck, buyer_reported, or other');
    err.statusCode = 400;
    throw err;
  }
  const cleanDescription = typeof description === 'string' ? description.trim() : '';
  if (!cleanDescription || cleanDescription.length > 2000) {
    const err = new Error('A description of 1-2000 characters is required');
    err.statusCode = 400;
    throw err;
  }
  // Attribution + fulfillable status first: an order that is not the
  // program's, or is cancelled/refunded, is a 404, never an escalation.
  const detail = await getSupplierOrderDetail(pool, program, orderId);
  if (!detail) {
    const err = new Error('Order not found');
    err.statusCode = 404;
    throw err;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [open] } = await client.query(
      `SELECT id FROM affiliate_supplier_order_escalations
        WHERE order_id = $1 AND affiliate_program_id = $2 AND status = 'open'`,
      [orderId, program.id]
    );
    if (open) {
      const err = new Error('An escalation is already open for this order');
      err.statusCode = 409;
      throw err;
    }
    const { rows: [inserted] } = await client.query(
      `INSERT INTO affiliate_supplier_order_escalations
         (affiliate_program_id, order_id, raised_by, reason, description)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [program.id, orderId, userId, reason, cleanDescription]
    );
    await client.query('COMMIT');
    return serializeEscalation(inserted);
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {}
    // G15-A10 (D-911): a concurrent raise lost the race to the partial
    // unique index on open escalations. The open row exists, so answer
    // the 409 the pre-check returns instead of 500ing.
    if (err.code === '23505') {
      const conflict = new Error('An escalation is already open for this order');
      conflict.statusCode = 409;
      throw conflict;
    }
    throw err;
  } finally {
    client.release();
  }
}

async function listSupplierOrderEscalations(pool, program, { status, orderId, limit = 50, offset = 0 } = {}) {
  const conditions = ['e.affiliate_program_id = $1'];
  const params = [program.id];
  if (status) {
    params.push(status);
    conditions.push(`e.status = $${params.length}`);
  }
  if (orderId) {
    params.push(orderId);
    conditions.push(`e.order_id = $${params.length}`);
  }
  params.push(limit, offset);
  const { rows } = await pool.query(
    `SELECT e.*, u.first_name AS raised_by_first_name
       FROM affiliate_supplier_order_escalations e
       LEFT JOIN users u ON u.id = e.raised_by
      WHERE ${conditions.join(' AND ')}
      ORDER BY e.created_at DESC, e.id DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  return rows.map(serializeEscalation);
}

async function listAdminSupplierOrderEscalations(pool, { status, limit = 50, offset = 0 } = {}) {
  const conditions = [];
  const params = [];
  if (status) {
    params.push(status);
    conditions.push(`e.status = $${params.length}`);
  }
  params.push(limit, offset);
  const { rows } = await pool.query(
    `SELECT e.*, u.first_name AS raised_by_first_name,
            p.helper_id AS program_owner_id
       FROM affiliate_supplier_order_escalations e
       LEFT JOIN users u ON u.id = e.raised_by
       JOIN affiliate_programs p ON p.id = e.affiliate_program_id
      ${conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''}
      ORDER BY e.created_at DESC, e.id DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params
  );
  return rows.map((row) => ({ ...serializeEscalation(row), program_owner_id: row.program_owner_id }));
}

module.exports = {
  SUPPLIER_ORDER_STATUSES,
  ESCALATION_REASONS,
  // Slice 6h (D-865): the attribution rule is the inbox's rule, so the
  // returns service reuses it rather than restating it.
  itemAttributableSql,
  listSupplierOrders,
  getSupplierOrderDetail,
  decideSupplierOrder,
  shipSupplierOrder,
  fulfillSupplierOrderLines,
  DELAY_REASONS,
  raiseSupplierOrderDelay,
  resolveSupplierOrderDelay,
  resolveOpenOrderDelays,
  serializeDelay,
  raiseSupplierOrderEscalation,
  listSupplierOrderEscalations,
  listAdminSupplierOrderEscalations,
  serializeSupplierOrder,
  serializeEscalation,
};
