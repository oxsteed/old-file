'use strict';

// Group 15 Slice 6h (786-790): supplier-handled returns.
//
// Verify-first (D-865): the G1 model (migration 20261119210300) already
// records order-level return requests in order_return_requests with a
// requested/approved/declined/refunded/cancelled status set, one open
// request per order, an admin decide leg, and merchant/admin queues.
// This slice extends that table — line-level quantities, a transition
// event trail, supplier review, replacements, tracking — rather than
// inventing a parallel returns model. The order row is never mutated
// by a return, and no money moves here: refunds stay in the existing
// marketplace refund path (the settlement marks an approved return
// 'refunded' only on a full refund), and a replacement moves no money.
//
// The supplier scoping reuses the 6e inbox attribution rule (D-833):
// a return belongs to a program exactly when its order is attributable
// to that program, through the durable commission row or the live
// batch rule. A stranger gets the same 404 as a missing return.
const { itemAttributableSql } = require('./affiliateSupplierOrders');

const RETURN_STATUSES = new Set([
  'requested', 'approved', 'declined', 'refunded', 'cancelled',
  'return_shipped', 'received', 'replacement_shipped',
]);

// Open states: a second request 409s while any of these is live on
// the order (the partial unique index is the race backstop).
const OPEN_RETURN_STATUSES = new Set([
  'requested', 'approved', 'return_shipped', 'received',
]);

// Terminal states: nothing further can happen to the return.
const TERMINAL_RETURN_STATUSES = new Set([
  'declined', 'refunded', 'cancelled', 'replacement_shipped',
]);

// Buyer-facing tracking state (789, D-869): the stored status plus
// the resolution read. A resolved return names its outcome in the
// resolution notice (790); the tracking state itself stays one word.
function trackingState(status) {
  switch (status) {
    case 'requested': return 'requested';
    case 'approved': return 'approved';
    case 'declined': return 'declined';
    case 'cancelled': return 'cancelled';
    case 'return_shipped': return 'shipped_back';
    case 'received': return 'received';
    case 'replacement_shipped': return 'resolved';
    case 'refunded': return 'resolved';
    default: return status;
  }
}

function serializeReturn(row) {
  return {
    id: String(row.id),
    order_id: String(row.order_id),
    user_id: row.user_id,
    reason: row.reason,
    status: row.status,
    tracking_state: trackingState(row.status),
    return_tracking_number: row.return_tracking_number || null,
    admin_note: row.admin_note || null,
    supplier_note: row.supplier_note || null,
    decided_by: row.decided_by || null,
    decided_at: row.decided_at || null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function serializeReturnLine(row) {
  return {
    id: String(row.id),
    order_item_id: String(row.order_item_id),
    product_id: row.product_id,
    product_name: row.product_name || null,
    quantity: Number(row.quantity || 0),
    ordered_quantity: Number(row.ordered_quantity || 0),
    fulfilled_quantity: Number(row.fulfilled_quantity || 0),
    unit_price_cents: Number(row.unit_price_cents || 0),
    total_price_cents: Number(row.total_price_cents || 0),
  };
}

function serializeReturnEvent(row) {
  return {
    id: String(row.id),
    event: row.event,
    actor_id: row.actor_id || null,
    note: row.note || null,
    created_at: row.created_at,
  };
}

function serializeReplacement(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    return_request_id: String(row.return_request_id),
    affiliate_program_id: String(row.affiliate_program_id),
    replacement_type: row.replacement_type,
    product_id: row.product_id || null,
    product_name: row.product_name || null,
    kit_id: row.kit_id == null ? null : String(row.kit_id),
    kit_name: row.kit_name || null,
    quantity: Number(row.quantity || 0),
    status: row.status,
    tracking_number: row.tracking_number || null,
    shipped_at: row.shipped_at || null,
    delivered_at: row.delivered_at || null,
    created_by: row.created_by,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

// Runs inside the caller's transaction on an already-connected client.
// The event and the status move together, so a transition can never
// look unrecorded.
async function recordReturnEvent(client, { returnId, event, actorId, note }) {
  const { rows: [row] } = await client.query(
    `INSERT INTO order_return_request_events (return_request_id, event, actor_id, note)
     VALUES ($1, $2, $3, $4)
     RETURNING *`,
    [returnId, event, actorId || null, note == null ? null : String(note).slice(0, 1000)]
  );
  return row;
}

// Line validation (786, D-866): each line names an order line of this
// order with a positive whole quantity, listed once; the cumulative
// returned units across every non-cancelled, non-declined return on
// the line never exceed the delivered (fulfilled) units, so a buyer
// can never return more than they received. The bound is the stored
// fulfilled_quantity — the 6f partial-fulfillment record — never an
// invented number. An order-level return (no lines) skips this whole
// check and keeps the G1 behavior.
async function validateReturnLines(client, { orderId, lines }) {
  if (lines === undefined || lines === null) return [];
  if (!Array.isArray(lines)) {
    const err = new Error('Lines must be a list of order lines');
    err.statusCode = 400;
    throw err;
  }
  if (lines.length === 0) return [];
  if (lines.length > 100) {
    const err = new Error('Provide between 1 and 100 lines to return');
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
      const err = new Error('Each line needs a positive whole quantity to return');
      err.statusCode = 400;
      throw err;
    }
    if (wanted.has(itemId)) {
      const err = new Error('List each line once per return');
      err.statusCode = 400;
      throw err;
    }
    wanted.set(itemId, quantity);
  }
  const normalized = [];
  for (const [itemId, quantity] of wanted) {
    const { rows: [line] } = await client.query(
      `SELECT oi.id, oi.product_id, oi.quantity, oi.fulfilled_quantity,
              mp.name AS product_name
         FROM marketplace_order_items oi
         JOIN marketplace_products mp ON oi.product_id = mp.id
        WHERE oi.id = $1 AND oi.order_id = $2`,
      [itemId, orderId]
    );
    if (!line) {
      const err = new Error('Order line not found');
      err.statusCode = 404;
      throw err;
    }
    const fulfilled = Number(line.fulfilled_quantity || 0);
    if (quantity > fulfilled) {
      const err = new Error(`Cannot return ${quantity} of ${fulfilled} delivered for this line`);
      err.statusCode = 409;
      throw err;
    }
    const { rows: [prior] } = await client.query(
      `SELECT COALESCE(SUM(l.quantity), 0)::int AS returned
         FROM order_return_request_lines l
         JOIN order_return_requests r ON r.id = l.return_request_id
        WHERE l.order_item_id = $1
          AND r.status NOT IN ('cancelled', 'declined')`,
      [itemId]
    );
    const alreadyReturned = Number(prior?.returned || 0);
    if (alreadyReturned + quantity > fulfilled) {
      const err = new Error(`Cannot return ${alreadyReturned + quantity} of ${fulfilled} delivered for this line`);
      err.statusCode = 409;
      throw err;
    }
    normalized.push({
      itemId,
      quantity,
      product_id: line.product_id,
      product_name: line.product_name,
      ordered_quantity: Number(line.quantity || 0),
      fulfilled_quantity: fulfilled,
    });
  }
  return normalized;
}

// Return request receipt (786, D-866): the stored request plus its
// lines, its transition events, and its replacement, with the derived
// tracking state. Buyer-scoped: another buyer's return and a missing
// return both answer the same 404.
async function getReturnReceipt(pool, { orderId, userId, returnId }) {
  const { rows } = await pool.query(
    `SELECT * FROM order_return_requests
      WHERE id = $1 AND order_id = $2 AND user_id = $3`,
    [returnId, orderId, userId]
  );
  if (!rows.length) return null;
  const ret = serializeReturn(rows[0]);
  const { rows: lineRows } = await pool.query(
    `SELECT l.*, oi.product_id, oi.quantity AS ordered_quantity,
            oi.fulfilled_quantity, oi.unit_price_cents, oi.total_price_cents,
            mp.name AS product_name
       FROM order_return_request_lines l
       JOIN marketplace_order_items oi ON oi.id = l.order_item_id
       JOIN marketplace_products mp ON oi.product_id = mp.id
      WHERE l.return_request_id = $1
      ORDER BY oi.id ASC`,
    [returnId]
  );
  ret.lines = lineRows.map(serializeReturnLine);
  const { rows: eventRows } = await pool.query(
    `SELECT * FROM order_return_request_events
      WHERE return_request_id = $1
      ORDER BY created_at ASC, id ASC`,
    [returnId]
  );
  ret.events = eventRows.map(serializeReturnEvent);
  const { rows: replacementRows } = await pool.query(
    `SELECT rep.*, mp.name AS product_name, k.name AS kit_name
       FROM order_return_replacements rep
       LEFT JOIN marketplace_products mp ON mp.id = rep.product_id
       LEFT JOIN affiliate_supplier_kits k ON k.id = rep.kit_id
      WHERE rep.return_request_id = $1
      ORDER BY rep.created_at DESC, rep.id DESC
      LIMIT 1`,
    [returnId]
  );
  ret.replacement = serializeReplacement(replacementRows[0] || null);
  return ret;
}

// Supplier scoping for the review queue: the return belongs to the
// program exactly when its order is attributable to the program under
// the D-833 rule (durable commission row or the live batch rule).
// Order-level returns have no lines, so attribution runs on the order,
// never on the return's lines.
async function listSupplierReturns(pool, program, { status, limit = 50, offset = 0 } = {}) {
  const attributable = itemAttributableSql();
  const params = [program.id, program.program_type, program.helper_id];
  const statusList = status ? [status] : [...RETURN_STATUSES];
  const { rows } = await pool.query(
    `SELECT r.*, mo.status AS order_status, mo.total_cents AS order_total_cents,
            u.first_name AS customer_first_name,
            COUNT(l.id)::int AS line_count,
            COALESCE(SUM(l.quantity), 0)::int AS returned_units
       FROM order_return_requests r
       JOIN marketplace_orders mo ON mo.id = r.order_id
       JOIN marketplace_order_items oi ON oi.order_id = mo.id
       JOIN marketplace_products mp ON oi.product_id = mp.id
       JOIN users u ON u.id = r.user_id
       LEFT JOIN order_return_request_lines l ON l.return_request_id = r.id
      WHERE mo.status = ANY($${params.length + 1}::text[])
        AND r.status = ANY($${params.length + 2}::text[])
      GROUP BY r.id, mo.status, mo.total_cents, u.first_name
     HAVING COUNT(oi.id) FILTER (WHERE ${attributable}) > 0
      ORDER BY r.created_at DESC
      LIMIT $${params.length + 3} OFFSET $${params.length + 4}`,
    [...params, ['paid', 'processing', 'completed', 'refunded'], statusList, limit, offset]
  );
  const { rows: [countRow] } = await pool.query(
    `SELECT COUNT(*)::int AS total FROM (
       SELECT r.id
         FROM order_return_requests r
         JOIN marketplace_orders mo ON mo.id = r.order_id
         JOIN marketplace_order_items oi ON oi.order_id = mo.id
         JOIN marketplace_products mp ON oi.product_id = mp.id
        WHERE r.status = ANY($4::text[])
          -- G15-B6 (D-920): the count carries the same mo.status filter
          -- as the list above, so the total never overstates the page.
          AND mo.status = ANY($5::text[])
        GROUP BY r.id
       HAVING COUNT(oi.id) FILTER (WHERE ${itemAttributableSql()}) > 0
     ) attributable_returns`,
    [...params, statusList, ['paid', 'processing', 'completed', 'refunded']]
  );
  return {
    rows: rows.map((row) => ({
      // AFF-06: no buyer id or email for the supplier; first name only.
      ...serializeReturn(row),
      user_id: undefined,
      order_status: row.order_status,
      order_total_cents: Number(row.order_total_cents || 0),
      customer_first_name: row.customer_first_name || null,
      line_count: Number(row.line_count || 0),
      returned_units: Number(row.returned_units || 0),
    })),
    total: countRow ? countRow.total : rows.length,
  };
}

async function getSupplierReturnDetail(pool, program, returnId) {
  const attributable = itemAttributableSql();
  const { rows } = await pool.query(
    `SELECT r.*, mo.status AS order_status, mo.total_cents AS order_total_cents,
            mo.shipped_at AS order_shipped_at, mo.tracking_number AS order_tracking_number,
            mo.delivered_at AS order_delivered_at,
            u.first_name AS customer_first_name
       FROM order_return_requests r
       JOIN marketplace_orders mo ON mo.id = r.order_id
       JOIN marketplace_order_items oi ON oi.order_id = mo.id
       JOIN marketplace_products mp ON oi.product_id = mp.id
       JOIN users u ON u.id = r.user_id
      WHERE r.id = $4
      GROUP BY r.id, mo.status, mo.total_cents, mo.shipped_at, mo.tracking_number,
               mo.delivered_at, u.first_name
     HAVING COUNT(oi.id) FILTER (WHERE ${attributable}) > 0`,
    [program.id, program.program_type, program.helper_id, returnId]
  );
  if (!rows.length) return null;
  const row = rows[0];
  const ret = serializeReturn(row);
  delete ret.user_id; // AFF-06: supplier never sees the buyer account id
  // Nested like the 6e supplier-order detail: the return, the order
  // facts the eligibility review reads, the lines, the timeline, and
  // the replacement (null until one is recorded). The buyer receipt
  // (getReturnReceipt) stays flat; this is the supplier review shape.
  const order = {
    id: String(row.order_id),
    status: row.order_status,
    total_cents: Number(row.order_total_cents || 0),
    shipped_at: row.order_shipped_at || null,
    delivered_at: row.order_delivered_at || null,
    tracking_number: row.order_tracking_number || null,
    customer_first_name: row.customer_first_name || null,
  };
  const { rows: lineRows } = await pool.query(
    `SELECT l.*, oi.product_id, oi.quantity AS ordered_quantity,
            oi.fulfilled_quantity, oi.unit_price_cents, oi.total_price_cents,
            mp.name AS product_name
       FROM order_return_request_lines l
       JOIN marketplace_order_items oi ON oi.id = l.order_item_id
       JOIN marketplace_products mp ON oi.product_id = mp.id
      WHERE l.return_request_id = $1
      ORDER BY oi.id ASC`,
    [returnId]
  );
  const lines = lineRows.map(serializeReturnLine);
  const { rows: eventRows } = await pool.query(
    `SELECT * FROM order_return_request_events
      WHERE return_request_id = $1
      ORDER BY created_at ASC, id ASC`,
    [returnId]
  );
  const events = eventRows.map(serializeReturnEvent);
  const { rows: replacementRows } = await pool.query(
    `SELECT rep.*, mp.name AS product_name, k.name AS kit_name
       FROM order_return_replacements rep
       LEFT JOIN marketplace_products mp ON mp.id = rep.product_id
       LEFT JOIN affiliate_supplier_kits k ON k.id = rep.kit_id
      WHERE rep.return_request_id = $1
      ORDER BY rep.created_at DESC, rep.id DESC
      LIMIT 1`,
    [returnId]
  );
  const replacement = serializeReplacement(replacementRows[0] || null);
  return { return: ret, order, lines, events, replacement, buyerId: row.user_id };
}

// Eligibility review (787, D-867): the supplier approves or declines
// a requested return. Eligibility is the stored facts surfaced in the
// detail — order status, delivered_at, shipped_at, line quantities
// against fulfilled units, the buyer's reason — never an invented
// window or an auto-rule: there is no return window anywhere (the
// D-836 lesson), so the supplier judges and records. The decision
// runs in one transaction with a FOR UPDATE lock on the return row:
// the first decision wins and a second is a 409, never a silent
// overwrite — and the admin decide leg keeps the same first-wins rule,
// so a supplier and an admin can never both decide one return. A
// decline is terminal and resolves the return (the 790 notice fires
// from the caller); an approval moves it to the tracking flow. The
// order row is never touched.
async function decideSupplierReturn({ pool, program, returnId, userId, decision, note }) {
  if (!['approved', 'declined'].includes(decision)) {
    const err = new Error('Decision must be approved or declined');
    err.statusCode = 400;
    throw err;
  }
  const cleanNote = typeof note === 'string' ? note.trim() : '';
  if (cleanNote.length > 1000) {
    const err = new Error('A decision note is at most 1000 characters');
    err.statusCode = 400;
    throw err;
  }
  if (decision === 'declined' && !cleanNote) {
    const err = new Error('A reason is required to decline a return');
    err.statusCode = 400;
    throw err;
  }
  const detail = await getSupplierReturnDetail(pool, program, returnId);
  if (!detail) {
    const err = new Error('Return not found');
    err.statusCode = 404;
    throw err;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [locked] } = await client.query(
      `SELECT * FROM order_return_requests WHERE id = $1 FOR UPDATE`,
      [returnId]
    );
    if (!locked) {
      const err = new Error('Return not found');
      err.statusCode = 404;
      throw err;
    }
    if (locked.status !== 'requested') {
      const err = new Error(`Return request is already ${locked.status}`);
      err.statusCode = 409;
      throw err;
    }
    const { rows: [updated] } = await client.query(
      `UPDATE order_return_requests
          SET status = $1, supplier_note = $2, decided_by = $3,
              decided_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
        WHERE id = $4
        RETURNING *`,
      [decision, cleanNote || null, userId, returnId]
    );
    await recordReturnEvent(client, {
      returnId, event: decision, actorId: userId, note: cleanNote || null,
    });
    await client.query('COMMIT');
    return {
      return: { ...serializeReturn(updated), user_id: undefined },
      alreadyDecided: false,
      buyerId: detail.buyerId,
      orderId: detail.return.order_id,
    };
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {}
    throw err;
  } finally {
    client.release();
  }
}

// Return tracking (789, D-869): the buyer ships the item back. Only
// an approved return can ship back — a requested return has nobody to
// receive it, and a declined/refunded return is already closed. The
// tracking number is stored, never invented: null until the buyer
// provides one. The order row is never touched.
async function shipReturnBack({ pool, orderId, userId, returnId, trackingNumber }) {
  const cleanTracking = typeof trackingNumber === 'string' ? trackingNumber.trim() : '';
  if (cleanTracking.length > 255) {
    const err = new Error('A tracking number is at most 255 characters');
    err.statusCode = 400;
    throw err;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [locked] } = await client.query(
      `SELECT * FROM order_return_requests
        WHERE id = $1 AND order_id = $2 AND user_id = $3
        FOR UPDATE`,
      [returnId, orderId, userId]
    );
    if (!locked) {
      const err = new Error('Return not found');
      err.statusCode = 404;
      throw err;
    }
    if (locked.status !== 'approved') {
      const err = new Error(`A return in ${locked.status} status cannot be shipped back`);
      err.statusCode = 409;
      throw err;
    }
    const { rows: [updated] } = await client.query(
      `UPDATE order_return_requests
          SET status = 'return_shipped', return_tracking_number = $1,
              updated_at = CURRENT_TIMESTAMP
        WHERE id = $2
        RETURNING *`,
      [cleanTracking || null, returnId]
    );
    await recordReturnEvent(client, {
      returnId, event: 'return_shipped', actorId: userId,
      note: cleanTracking ? `Tracking ${cleanTracking}` : null,
    });
    await client.query('COMMIT');
    return { return: serializeReturn(updated) };
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {}
    throw err;
  } finally {
    client.release();
  }
}

// The supplier confirms receipt of the shipped-back item. Only a
// return_shipped return can be received; the receipt opens the
// replacement/refund finish — it never moves money itself.
async function receiveSupplierReturn({ pool, program, returnId, userId, note }) {
  const cleanNote = typeof note === 'string' ? note.trim() : '';
  if (cleanNote.length > 1000) {
    const err = new Error('A receipt note is at most 1000 characters');
    err.statusCode = 400;
    throw err;
  }
  const detail = await getSupplierReturnDetail(pool, program, returnId);
  if (!detail) {
    const err = new Error('Return not found');
    err.statusCode = 404;
    throw err;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [locked] } = await client.query(
      `SELECT * FROM order_return_requests WHERE id = $1 FOR UPDATE`,
      [returnId]
    );
    if (!locked) {
      const err = new Error('Return not found');
      err.statusCode = 404;
      throw err;
    }
    if (locked.status !== 'return_shipped') {
      const err = new Error(`A return in ${locked.status} status cannot be received`);
      err.statusCode = 409;
      throw err;
    }
    const { rows: [updated] } = await client.query(
      `UPDATE order_return_requests
          SET status = 'received', updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
        RETURNING *`,
      [returnId]
    );
    await recordReturnEvent(client, {
      returnId, event: 'received', actorId: userId, note: cleanNote || null,
    });
    await client.query('COMMIT');
    return { return: { ...serializeReturn(updated), user_id: undefined }, buyerId: detail.buyerId, orderId: detail.return.order_id };
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {}
    throw err;
  } finally {
    client.release();
  }
}

// Replacement coordination (788, D-868): the supplier records the
// replacement for a received return — a live product or an active kit,
// in the quantity the buyer gets back. The replacement ships only
// after the supplier has the returned item back, so the supplier
// verifies the goods before sending a replacement; a buyer who needs
// speed takes the refund path instead. Quantity never exceeds the
// total returned units (lines sum, or the whole order when the return
// is order-level). One active replacement per return; the partial
// unique index is the race backstop. No money moves.
async function recordReplacement({ pool, program, returnId, userId, type, productId, kitId, quantity }) {
  if (!['product', 'kit'].includes(type)) {
    const err = new Error('Replacement type must be product or kit');
    err.statusCode = 400;
    throw err;
  }
  if (!Number.isInteger(quantity) || quantity <= 0) {
    const err = new Error('Replacement quantity must be a positive whole number');
    err.statusCode = 400;
    throw err;
  }
  const detail = await getSupplierReturnDetail(pool, program, returnId);
  if (!detail) {
    const err = new Error('Return not found');
    err.statusCode = 404;
    throw err;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [locked] } = await client.query(
      `SELECT * FROM order_return_requests WHERE id = $1 FOR UPDATE`,
      [returnId]
    );
    if (!locked) {
      const err = new Error('Return not found');
      err.statusCode = 404;
      throw err;
    }
    if (locked.status !== 'received') {
      const err = new Error(`A replacement can only be recorded for a received return, not a ${locked.status} return`);
      err.statusCode = 409;
      throw err;
    }
    const { rows: [active] } = await client.query(
      `SELECT id FROM order_return_replacements
        WHERE return_request_id = $1 AND status IN ('pending', 'shipped')
        FOR UPDATE`,
      [returnId]
    );
    if (active) {
      const err = new Error('A replacement is already active for this return');
      err.statusCode = 409;
      throw err;
    }
    // Total returned units: the lines sum, or the whole order when the
    // return is order-level (no lines).
    let returnedUnits;
    if (detail.lines && detail.lines.length) {
      returnedUnits = detail.lines.reduce((sum, line) => sum + Number(line.quantity || 0), 0);
    } else {
      const { rows: [orderRow] } = await client.query(
        `SELECT COALESCE(SUM(quantity), 0)::int AS units
           FROM marketplace_order_items WHERE order_id = $1`,
        [detail.return.order_id]
      );
      returnedUnits = Number(orderRow?.units || 0);
    }
    if (quantity > returnedUnits) {
      const err = new Error(`Cannot replace ${quantity} units when ${returnedUnits} were returned`);
      err.statusCode = 409;
      throw err;
    }
    let targetName = null;
    if (type === 'product') {
      const { rows: [product] } = await client.query(
        `SELECT id, name FROM marketplace_products WHERE id = $1`,
        [productId]
      );
      if (!product) {
        const err = new Error('Replacement product not found');
        err.statusCode = 404;
        throw err;
      }
      const { rows: [live] } = await client.query(
        `SELECT id FROM marketplace_products
          WHERE id = $1 AND is_active = true AND is_available = true
            AND price_cents IS NOT NULL AND price_cents > 0`,
        [productId]
      );
      if (!live) {
        const err = new Error('Replacement product is not available');
        err.statusCode = 409;
        throw err;
      }
      targetName = product.name;
    } else {
      const { rows: [kit] } = await client.query(
        `SELECT id, name FROM affiliate_supplier_kits
          WHERE id = $1 AND affiliate_program_id = $2 AND status = 'active'`,
        [kitId, program.id]
      );
      if (!kit) {
        const err = new Error('Replacement kit not found');
        err.statusCode = 404;
        throw err;
      }
      targetName = kit.name;
    }
    const { rows: [inserted] } = await client.query(
      `INSERT INTO order_return_replacements
         (return_request_id, affiliate_program_id, replacement_type,
          product_id, kit_id, quantity, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [returnId, program.id, type,
        type === 'product' ? productId : null,
        type === 'kit' ? kitId : null,
        quantity, userId]
    );
    await recordReturnEvent(client, {
      returnId, event: 'replacement_recorded', actorId: userId,
      note: targetName ? `Replacement: ${targetName} x${quantity}` : null,
    });
    await client.query('COMMIT');
    const { rows: [full] } = await pool.query(
      `SELECT rep.*, mp.name AS product_name, k.name AS kit_name
         FROM order_return_replacements rep
         LEFT JOIN marketplace_products mp ON mp.id = rep.product_id
         LEFT JOIN affiliate_supplier_kits k ON k.id = rep.kit_id
        WHERE rep.id = $1`,
      [inserted.id]
    );
    return { replacement: serializeReplacement(full) };
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {}
    throw err;
  } finally {
    client.release();
  }
}

// The replacement ships on its own shipment state: the tracking number
// is stored, never invented, and the return resolves to
// replacement_shipped in the same transaction, so the resolution and
// the shipment can never disagree. The order row is already completed
// and is never touched. The caller notifies the buyer after commit
// (the 790 resolution notice).
async function shipReplacement({ pool, program, returnId, replacementId, userId, trackingNumber }) {
  const cleanTracking = typeof trackingNumber === 'string' ? trackingNumber.trim() : '';
  if (cleanTracking.length > 255) {
    const err = new Error('A tracking number is at most 255 characters');
    err.statusCode = 400;
    throw err;
  }
  const detail = await getSupplierReturnDetail(pool, program, returnId);
  if (!detail) {
    const err = new Error('Return not found');
    err.statusCode = 404;
    throw err;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [rep] } = await client.query(
      `SELECT * FROM order_return_replacements
        WHERE id = $1 AND return_request_id = $2 AND affiliate_program_id = $3
        FOR UPDATE`,
      [replacementId, returnId, program.id]
    );
    if (!rep) {
      const err = new Error('Replacement not found');
      err.statusCode = 404;
      throw err;
    }
    if (rep.status !== 'pending') {
      const err = new Error(`A replacement in ${rep.status} status cannot be shipped`);
      err.statusCode = 409;
      throw err;
    }
    const { rows: [locked] } = await client.query(
      `SELECT * FROM order_return_requests WHERE id = $1 FOR UPDATE`,
      [returnId]
    );
    if (!locked || locked.status !== 'received') {
      const err = new Error(`A replacement can only ship for a received return, not a ${locked ? locked.status : 'missing'} return`);
      err.statusCode = 409;
      throw err;
    }
    const { rows: [shipped] } = await client.query(
      `UPDATE order_return_replacements
          SET status = 'shipped', tracking_number = $1,
              shipped_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
        WHERE id = $2
        RETURNING *`,
      [cleanTracking || null, replacementId]
    );
    await client.query(
      `UPDATE order_return_requests
          SET status = 'replacement_shipped', updated_at = CURRENT_TIMESTAMP
        WHERE id = $1`,
      [returnId]
    );
    await recordReturnEvent(client, {
      returnId, event: 'replacement_shipped', actorId: userId,
      note: cleanTracking ? `Tracking ${cleanTracking}` : null,
    });
    await client.query('COMMIT');
    const { rows: [full] } = await pool.query(
      `SELECT rep.*, mp.name AS product_name, k.name AS kit_name
         FROM order_return_replacements rep
         LEFT JOIN marketplace_products mp ON mp.id = rep.product_id
         LEFT JOIN affiliate_supplier_kits k ON k.id = rep.kit_id
        WHERE rep.id = $1`,
      [shipped.id]
    );
    return {
      replacement: serializeReplacement(full),
      buyerId: detail.buyerId,
      orderId: detail.return.order_id,
    };
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {}
    throw err;
  } finally {
    client.release();
  }
}

// The replacement arrives: a timeline event only — the return already
// resolved when the replacement shipped, so delivery changes no state
// on the return itself.
async function deliverReplacement({ pool, program, returnId, replacementId, userId }) {
  const detail = await getSupplierReturnDetail(pool, program, returnId);
  if (!detail) {
    const err = new Error('Return not found');
    err.statusCode = 404;
    throw err;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: [rep] } = await client.query(
      `SELECT * FROM order_return_replacements
        WHERE id = $1 AND return_request_id = $2 AND affiliate_program_id = $3
        FOR UPDATE`,
      [replacementId, returnId, program.id]
    );
    if (!rep) {
      const err = new Error('Replacement not found');
      err.statusCode = 404;
      throw err;
    }
    if (rep.status !== 'shipped') {
      const err = new Error(`A replacement in ${rep.status} status cannot be delivered`);
      err.statusCode = 409;
      throw err;
    }
    const { rows: [delivered] } = await client.query(
      `UPDATE order_return_replacements
          SET status = 'delivered', delivered_at = CURRENT_TIMESTAMP,
              updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
        RETURNING *`,
      [replacementId]
    );
    await recordReturnEvent(client, {
      returnId, event: 'replacement_delivered', actorId: userId, note: null,
    });
    await client.query('COMMIT');
    const { rows: [full] } = await pool.query(
      `SELECT rep.*, mp.name AS product_name, k.name AS kit_name
         FROM order_return_replacements rep
         LEFT JOIN marketplace_products mp ON mp.id = rep.product_id
         LEFT JOIN affiliate_supplier_kits k ON k.id = rep.kit_id
        WHERE rep.id = $1`,
      [delivered.id]
    );
    return { replacement: serializeReplacement(full) };
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch {}
    throw err;
  } finally {
    client.release();
  }
}

// Refund linkage (790, D-870): runs inside the refund settlement's
// transaction. A successful FULL refund moves an approved (or
// in-flight) return to 'refunded' with its event, in the same
// transaction as the money, so the return and the refund can never
// disagree. Partial refunds leave the return alone: the buyer is
// still owed the remainder or a replacement. A second settlement of
// the same refund finds no approved return and returns null — the
// transition is idempotent, and no double-refund is possible because
// the refund service itself is idempotent on its reservation key.
async function markReturnRefunded(client, { orderId, actorId }) {
  const { rows } = await client.query(
    `UPDATE order_return_requests
        SET status = 'refunded', updated_at = CURRENT_TIMESTAMP
      WHERE order_id = $1 AND status IN ('approved', 'return_shipped', 'received')
      RETURNING *`,
    [orderId]
  );
  if (!rows.length) return null;
  const updated = rows[0];
  await recordReturnEvent(client, {
    returnId: updated.id, event: 'refunded', actorId: actorId || null,
    note: 'Refund issued through the marketplace refund path',
  });
  return serializeReturn(updated);
}

module.exports = {
  RETURN_STATUSES,
  OPEN_RETURN_STATUSES,
  TERMINAL_RETURN_STATUSES,
  trackingState,
  serializeReturn,
  serializeReturnLine,
  serializeReturnEvent,
  serializeReplacement,
  recordReturnEvent,
  validateReturnLines,
  getReturnReceipt,
  listSupplierReturns,
  getSupplierReturnDetail,
  decideSupplierReturn,
  shipReturnBack,
  receiveSupplierReturn,
  recordReplacement,
  shipReplacement,
  deliverReplacement,
  markReturnRefunded,
};
