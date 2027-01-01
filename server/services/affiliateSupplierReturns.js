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
const crypto = require('crypto');
const { itemAttributableSql } = require('./affiliateSupplierOrders');
const { restockPhysicalReturnUnits } = require('./marketplaceStock');
const { AppError } = require('../middleware/errorHandler');
const fail=(message,code,status=409)=>{throw new AppError(message,status,code);};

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
    seller_suborder_id: row.seller_suborder_id == null ? null : String(row.seller_suborder_id),
    scope_version: Number(row.scope_version||0),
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
    received_quantity: Number(row.received_quantity || 0),
    dispositions:row.dispositions||[],
    catalog_mirror: Boolean(row.business_product_id),
    business_variant_id: row.business_variant_id||null,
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
// Modern seller children count only buyer-confirmed shipment lines.
const receivedQuantitySql=(oi='oi',so='so',mo='mo')=>`CASE
 WHEN ${so}.id IS NOT NULL AND ${so}.fulfillment_state<>'legacy_unverified' THEN
  COALESCE((SELECT SUM(sl.quantity) FROM marketplace_shipment_lines sl JOIN marketplace_shipments sh ON sh.id=sl.shipment_id
    WHERE sl.order_item_id=${oi}.id AND sl.suborder_id=${oi}.suborder_id AND sh.received_at IS NOT NULL),0)
 WHEN ${mo}.status='completed' AND ${mo}.delivered_at IS NOT NULL THEN COALESCE(${oi}.fulfilled_quantity,0)
 ELSE 0 END`;
async function returnableLines(client,orderId){
 const {rows}=await client.query(`SELECT oi.id,(${receivedQuantitySql()})::int AS fulfilled_quantity
    FROM marketplace_order_items oi JOIN marketplace_orders mo ON mo.id=oi.order_id
    LEFT JOIN marketplace_suborders so ON so.id=oi.suborder_id
    WHERE oi.order_id=$1 ORDER BY oi.id`,[orderId]);
 return rows.filter(l=>l.fulfilled_quantity>0);
}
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
      `SELECT oi.id, oi.product_id, oi.quantity,(${receivedQuantitySql()})::int AS fulfilled_quantity, oi.suborder_id, oi.affiliate_program_id, oi.affiliate_helper_id, oi.attribution_kind,
              so.seller_business_id, mp.name AS product_name
         FROM marketplace_order_items oi
         JOIN marketplace_products mp ON oi.product_id = mp.id
         JOIN marketplace_orders mo ON mo.id=oi.order_id
         LEFT JOIN marketplace_suborders so ON so.id=oi.suborder_id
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
      suborderId:line.suborder_id==null?null:String(line.suborder_id),
      sellerBusinessId:line.seller_business_id==null?null:String(line.seller_business_id),
      supplierProgramId:line.attribution_kind==null&&line.affiliate_program_id&&line.affiliate_helper_id?String(line.affiliate_program_id):null,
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
            mp.name AS product_name, mp.business_product_id,
            (SELECT COALESCE(SUM(a.quantity),0)::int FROM marketplace_return_receipt_lines a WHERE a.return_line_id=l.id) AS received_quantity,
            (SELECT COALESCE(jsonb_agg(jsonb_build_object('quantity',a.quantity,'disposition',a.disposition)),'[]'::jsonb) FROM marketplace_return_receipt_lines a WHERE a.return_line_id=l.id) AS dispositions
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

// Return authority is the intersection of the purchased seller and
// the *returned* lines. Referral attribution cannot authorize another
// merchant's physical goods or disclose the rest of a multi-seller order.
function affiliateReturnScopeSql(){
 return `EXISTS (SELECT 1 FROM affiliate_programs ap WHERE ap.id=$1 AND ap.program_type=$2 AND ap.helper_id=$3)
   AND EXISTS (SELECT 1 FROM order_return_request_lines l WHERE l.return_request_id=r.id)
   AND NOT EXISTS (
     SELECT 1 FROM order_return_request_lines l
       JOIN marketplace_order_items oi ON oi.id=l.order_item_id
       LEFT JOIN marketplace_suborders so ON so.id=oi.suborder_id
     WHERE l.return_request_id=r.id AND NOT ((
       oi.order_id=r.order_id
       AND (r.seller_suborder_id IS NULL OR r.seller_suborder_id=oi.suborder_id)
       AND (
         (so.seller_business_id IS NOT NULL AND EXISTS (
            SELECT 1 FROM businesses b WHERE b.id=so.seller_business_id AND b.user_id=$3 AND b.deleted_at IS NULL
         ) AND ${itemAttributableSql()})
         OR (so.seller_business_id IS NULL AND oi.affiliate_program_id=$1 AND oi.affiliate_helper_id=$3
              AND oi.attribution_kind IS NULL)
       )
     ) IS TRUE)
   )`;
}
function merchantReturnScopeSql(){
 return `EXISTS (SELECT 1 FROM marketplace_suborders so WHERE so.id=r.seller_suborder_id
       AND so.order_id=r.order_id AND so.seller_business_id=$1)
   AND EXISTS (SELECT 1 FROM order_return_request_lines l WHERE l.return_request_id=r.id)
   AND NOT EXISTS (SELECT 1 FROM order_return_request_lines l
      JOIN marketplace_order_items oi ON oi.id=l.order_item_id
      WHERE l.return_request_id=r.id
        AND (oi.order_id<>r.order_id OR oi.suborder_id IS DISTINCT FROM r.seller_suborder_id))`;
}
const returnScope=(scope)=>scope.businessId!=null
 ? {sql:merchantReturnScopeSql(),args:[scope.businessId]}
 : {sql:affiliateReturnScopeSql(),args:[scope.id,scope.program_type,scope.helper_id]};
async function listScopedReturns(pool,scope,{status,limit=50,offset=0}={}){
 const guard=returnScope(scope),p=guard.args.length;
 const statusList=status?[status]:[...RETURN_STATUSES];
 const base=`FROM order_return_requests r JOIN marketplace_orders mo ON mo.id=r.order_id
   JOIN users u ON u.id=r.user_id
   WHERE (${guard.sql}) AND r.status=ANY($${p+1}::text[])
     AND mo.status IN ('paid','processing','completed','refunded')`;
 const args=[...guard.args,statusList];
 const {rows}=await pool.query(`SELECT r.*, mo.status AS order_status,
   (SELECT COALESCE(SUM(l.quantity*oi.unit_price_cents),0) FROM order_return_request_lines l
      JOIN marketplace_order_items oi ON oi.id=l.order_item_id WHERE l.return_request_id=r.id) AS return_value_cents,
   (SELECT COUNT(*)::int FROM order_return_request_lines l WHERE l.return_request_id=r.id) AS line_count,
   (SELECT COALESCE(SUM(l.quantity),0)::int FROM order_return_request_lines l WHERE l.return_request_id=r.id) AS returned_units,
   u.first_name AS customer_first_name
   ${base} ORDER BY r.created_at DESC,r.id DESC LIMIT $${p+2} OFFSET $${p+3}`,[...args,limit,offset]);
 const {rows:[count]}=await pool.query(`SELECT COUNT(*)::int AS total ${base}`,args);
 return {rows:rows.map(row=>({...serializeReturn(row),user_id:undefined,order_status:row.order_status,
   order_total_cents:Number(row.return_value_cents),return_value_cents:Number(row.return_value_cents),
   customer_first_name:row.customer_first_name||null,line_count:Number(row.line_count),returned_units:Number(row.returned_units)})),total:count?.total||0};
}
async function scopedReturnDetail(pool,scope,returnId){
 const guard=returnScope(scope),p=guard.args.length;
 const {rows:[row]}=await pool.query(`SELECT r.*,mo.status AS order_status,u.first_name AS customer_first_name
   FROM order_return_requests r JOIN marketplace_orders mo ON mo.id=r.order_id JOIN users u ON u.id=r.user_id
   WHERE r.id=$${p+1} AND (${guard.sql})`,[...guard.args,returnId]);
 if(!row)return null;
 const ret=serializeReturn(row);delete ret.user_id;
 const {rows:lineRows}=await pool.query(`SELECT l.*,oi.product_id,oi.quantity AS ordered_quantity,oi.fulfilled_quantity,
   oi.unit_price_cents,oi.total_price_cents,to_jsonb(oi)->>'business_variant_id' AS business_variant_id,mp.name AS product_name,mp.business_product_id,
   (SELECT COALESCE(SUM(a.quantity),0)::int FROM marketplace_return_receipt_lines a WHERE a.return_line_id=l.id) AS received_quantity,
   (SELECT COALESCE(jsonb_agg(jsonb_build_object('quantity',a.quantity,'disposition',a.disposition)),'[]'::jsonb) FROM marketplace_return_receipt_lines a WHERE a.return_line_id=l.id) AS dispositions
   FROM order_return_request_lines l JOIN marketplace_order_items oi ON oi.id=l.order_item_id
   JOIN marketplace_products mp ON mp.id=oi.product_id WHERE l.return_request_id=$1 ORDER BY oi.id`,[returnId]);
 const {rows:eventRows}=await pool.query('SELECT * FROM order_return_request_events WHERE return_request_id=$1 ORDER BY created_at,id',[returnId]);
 const {rows:replacementRows}=await pool.query(`SELECT rep.*,mp.name AS product_name,k.name AS kit_name
   FROM order_return_replacements rep LEFT JOIN marketplace_products mp ON mp.id=rep.product_id
   LEFT JOIN affiliate_supplier_kits k ON k.id=rep.kit_id WHERE rep.return_request_id=$1 ORDER BY rep.created_at DESC LIMIT 1`,[returnId]);
 const lines=lineRows.map(serializeReturnLine);
 const total=lines.reduce((n,l)=>n+l.quantity*l.unit_price_cents,0);
 return {return:ret,order:{id:String(row.order_id),status:row.order_status,total_cents:total,
   customer_first_name:row.customer_first_name||null,tracking_number:null,shipped_at:null,delivered_at:null},
   lines,events:eventRows.map(serializeReturnEvent),replacement:serializeReplacement(replacementRows[0]),buyerId:row.user_id};
}
const listSupplierReturns=(pool,program,options)=>listScopedReturns(pool,program,options);
const getSupplierReturnDetail=(pool,program,returnId)=>scopedReturnDetail(pool,program,returnId);
const listMerchantReturns=(pool,businessId,options)=>listScopedReturns(pool,{businessId},options);
const getMerchantReturnDetail=(pool,businessId,returnId)=>scopedReturnDetail(pool,{businessId},returnId);
function scopeRequestLines(lines){
 if(!lines.length)fail('Select the received items to return','return_lines_required',400);
 const first=lines[0];
 if(lines.some(l=>l.suborderId!==first.suborderId||l.sellerBusinessId!==first.sellerBusinessId
   ||(!first.sellerBusinessId&&l.supplierProgramId!==first.supplierProgramId)))
   fail('Request a separate return for each seller','return_seller_scope_mixed',409);
 return {suborderId:first.suborderId,supplierProgramId:first.sellerBusinessId?null:first.supplierProgramId};
}
async function authorizedReturnActors(client,returnId){
 const {rows}=await client.query(`SELECT DISTINCT owner_id,actor_path,business_id FROM (
    SELECT b.user_id AS owner_id,'merchant'::text AS actor_path,b.id AS business_id
    FROM order_return_requests r JOIN marketplace_suborders so ON so.id=r.seller_suborder_id AND so.order_id=r.order_id
      JOIN businesses b ON b.id=so.seller_business_id AND b.is_active AND b.deleted_at IS NULL
    WHERE r.id=$1
    UNION
    SELECT ap.helper_id AS owner_id,'affiliate'::text AS actor_path,NULL::integer AS business_id
    FROM order_return_requests r JOIN affiliate_programs ap ON ap.id=r.supplier_program_id
    WHERE r.id=$1 AND EXISTS (SELECT 1 FROM order_return_request_lines l WHERE l.return_request_id=r.id)
      AND NOT EXISTS(SELECT 1 FROM order_return_request_lines l JOIN marketplace_order_items oi ON oi.id=l.order_item_id
        LEFT JOIN marketplace_suborders so ON so.id=oi.suborder_id
        WHERE l.return_request_id=r.id AND (
          so.seller_business_id IS NOT NULL OR oi.attribution_kind IS NOT NULL
          OR oi.affiliate_program_id IS DISTINCT FROM ap.id OR oi.affiliate_helper_id IS DISTINCT FROM ap.helper_id))
   ) eligible JOIN users u ON u.id=eligible.owner_id WHERE u.is_active AND u.deleted_at IS NULL
   AND NOT COALESCE(u.is_banned,FALSE)`,[returnId]);
 return rows;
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
async function assertMerchantMutation(client,program,userId){
 if(program.businessId==null)return;
 const {rows:[business]}=await client.query('SELECT id,user_id FROM businesses WHERE id=$1 AND is_active AND deleted_at IS NULL FOR SHARE',[program.businessId]);
 if(!business)fail('Business not found','business_not_found',404);
 if(String(business.user_id)===String(userId))return;
 const {rows:[member]}=await client.query(`SELECT id,role FROM business_members WHERE business_id=$1 AND member_id=$2
   AND role='manager' AND status='active' AND (access_valid_until IS NULL OR access_valid_until>NOW()) FOR SHARE`,[program.businessId,userId]);
 if(!member)fail('Business not found','business_not_found',404);
 const {permissions}=await require('./permissionsService').getEffectivePermissions({businessId:program.businessId,userId,role:member.role,membershipId:member.id},{client,fresh:true});
 if(!permissions.has('products.manage'))fail('Merchant permission required','permission_denied',403);
}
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
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
  await assertMerchantMutation(client,program,userId);
    const { rows: [locked] } = await client.query(
      `SELECT * FROM order_return_requests WHERE id = $1 FOR UPDATE`,
      [returnId]
    );
    const detail=locked?await scopedReturnDetail(client,program,returnId):null;
    if (!locked||!detail) {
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
async function receiveSupplierReturn({ pool, program, returnId, userId, note, receiptId, lines }){
 const cleanNote=typeof note==='string'?note.trim():'';
 const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
 if(!uuid.test(String(receiptId||''))||!Array.isArray(lines)||!lines.length||lines.length>200||cleanNote.length>1000)
   fail('A receipt id and explicit received quantities and dispositions are required','return_receipt_invalid',400);
 const normalized=[];
 for(const entry of lines){
   const itemId=String(entry?.orderItemId||''),quantity=entry?.quantity,disposition=entry?.disposition,variantId=entry?.variantId||null;
   if(!/^[1-9]\d*$/.test(itemId)||!Number.isSafeInteger(quantity)||quantity<1
     ||!['restock','repair','discard'].includes(disposition)||(variantId&&(!uuid.test(variantId)||disposition!=='restock')))
      fail('Each receipt line needs a purchased item, quantity and physical disposition','return_receipt_invalid',400);
   const existing=normalized.find(l=>l.itemId===itemId&&l.disposition===disposition&&l.variantId===variantId);
   if(existing){existing.quantity+=quantity;if(!Number.isSafeInteger(existing.quantity))fail('Quantity invalid','return_receipt_invalid',400);}
   else normalized.push({itemId,quantity,disposition,variantId});
 }
 normalized.sort((a,b)=>a.itemId.localeCompare(b.itemId)||a.disposition.localeCompare(b.disposition)||String(a.variantId).localeCompare(String(b.variantId)));
 const fingerprint=crypto.createHash('sha256').update(JSON.stringify({returnId,userId,normalized,cleanNote})).digest('hex');
 const client=await pool.connect();
 try{
  await client.query('BEGIN');
  await assertMerchantMutation(client,program,userId);
  const {rows:[ref]}=await client.query('SELECT order_id FROM order_return_requests WHERE id=$1',[returnId]);
  if(!ref)fail('Return not found','return_not_found',404);
  await client.query('SELECT id FROM marketplace_orders WHERE id=$1 FOR UPDATE',[ref.order_id]);
  const {rows:[locked]}=await client.query('SELECT * FROM order_return_requests WHERE id=$1 FOR UPDATE',[returnId]);
  const detail=locked?await scopedReturnDetail(client,program,returnId):null;
  if(!detail)fail('Return not found','return_not_found',404);
  const {rows:[old]}=await client.query('SELECT * FROM marketplace_return_receipts WHERE id=$1',[receiptId]);
  if(old){
    if(old.return_request_id!==returnId||old.input_fingerprint!==fingerprint)fail('Receipt key was already used for different goods','return_receipt_conflict');
    await client.query('COMMIT');
    return {return:{...serializeReturn(locked),user_id:undefined},buyerId:detail.buyerId,orderId:detail.return.order_id,replayed:true};
  }
  if(locked.status!=='return_shipped')fail('Only a shipped-back return can be physically received','return_receipt_invalid_state');
  const {rows:requested}=await client.query(
    'SELECT l.*, (SELECT COALESCE(SUM(a.quantity),0)::int FROM marketplace_return_receipt_lines a WHERE a.return_line_id=l.id) AS received FROM order_return_request_lines l WHERE return_request_id=$1 ORDER BY order_item_id FOR UPDATE OF l',[returnId]);
  const byItem=new Map(requested.map(l=>[String(l.order_item_id),l]));
  const totals=new Map();
  for(const line of normalized){
    const target=byItem.get(line.itemId),sum=(totals.get(line.itemId)||0)+line.quantity;
    if(!target||sum+Number(target.received)>Number(target.quantity))fail('Receipt exceeds the exact requested return units','return_receipt_quantity_invalid');
    totals.set(line.itemId,sum);
  }
  await client.query('INSERT INTO marketplace_return_receipts(id,return_request_id,received_by,input_fingerprint) VALUES($1,$2,$3,$4)',[receiptId,returnId,userId,fingerprint]);
  for(const line of normalized){
    const target=byItem.get(line.itemId);
    if(line.disposition==='restock')await restockPhysicalReturnUnits(client,{orderId:ref.order_id,orderItemId:line.itemId,quantity:line.quantity,variantId:line.variantId});
    await client.query('INSERT INTO marketplace_return_receipt_lines(receipt_id,return_line_id,quantity,disposition,variant_id) VALUES($1,$2,$3,$4,$5)',
      [receiptId,target.id,line.quantity,line.disposition,line.variantId]);
  }
  const complete=requested.every(l=>Number(l.received)+(totals.get(String(l.order_item_id))||0)===Number(l.quantity));
  const {rows:[updated]}=await client.query(
    'UPDATE order_return_requests SET status=$2,updated_at=CURRENT_TIMESTAMP WHERE id=$1 RETURNING *',[returnId,complete?'received':'return_shipped']);
  await recordReturnEvent(client,{returnId,event:complete?'received':'receipt_recorded',actorId:userId,note:cleanNote||null});
  await client.query('COMMIT');
  return {return:{...serializeReturn(updated),user_id:undefined},buyerId:detail.buyerId,orderId:detail.return.order_id,partial:!complete};
 }catch(err){try{await client.query('ROLLBACK');}catch{}throw err;}finally{client.release();}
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
    if (!locked||!(await scopedReturnDetail(client,program,returnId))) {
      const err = new Error('Return not found');
      err.statusCode = 404;
      throw err;
    }
    const {rows:[refundLink]}=await client.query('SELECT refund_id FROM marketplace_return_refund_links WHERE return_request_id=$1',[returnId]);
    if(refundLink)fail('Refund is already reserved for these returned goods','return_refund_already_reserved');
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
    if (quantity !== returnedUnits) {
      const err = new Error(`Replacement must resolve all ${returnedUnits} received units; use separate return requests for separate resolutions`);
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
          WHERE id = $1 AND (EXISTS (SELECT 1 FROM order_return_request_lines l JOIN marketplace_order_items oi ON oi.id=l.order_item_id WHERE l.return_request_id=$2 AND oi.product_id=marketplace_products.id)
             OR EXISTS (SELECT 1 FROM order_return_requests r JOIN marketplace_suborders so ON so.id=r.seller_suborder_id WHERE r.id=$2 AND so.seller_business_id IS NOT NULL AND so.seller_business_id=marketplace_products.source_business_id))
            AND is_active = true AND is_available = true
            AND price_cents IS NOT NULL AND price_cents > 0`,
        [productId,returnId]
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
    const {rows:[scopedLock]}=await client.query('SELECT * FROM order_return_requests WHERE id=$1 FOR UPDATE',[returnId]);
    if(!scopedLock||!(await scopedReturnDetail(client,program,returnId)))fail('Return not found','return_not_found',404);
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
    const {rows:[scopedLock]}=await client.query('SELECT * FROM order_return_requests WHERE id=$1 FOR UPDATE',[returnId]);
    if(!scopedLock||!(await scopedReturnDetail(client,program,returnId)))fail('Return not found','return_not_found',404);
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

// Financial intent is anchored to a received seller-bound physical return
// before provider dispatch. A refund merely equal to a return's value is
// never enough to close it. No cash moves in these helpers.
async function getReturnRefundPlan(client,{orderId,returnId,excludeRefundId=null}){
 const {rows:[r]}=await client.query(
   'SELECT * FROM order_return_requests WHERE id=$1 AND order_id=$2 FOR UPDATE',[returnId,orderId]);
 if(!r)fail('Return not found','return_not_found',404);
 if(r.status!=='received'||!r.seller_suborder_id)fail('A fully received seller-scoped return is required','return_not_refundable');
 const {rows:[order]}=await client.query('SELECT * FROM marketplace_orders WHERE id=$1',[orderId]);
 const {rows:[sub]}=await client.query('SELECT * FROM marketplace_suborders WHERE id=$1 AND order_id=$2',[r.seller_suborder_id,orderId]);
 if(!order||!sub||order.hub_marketplace_order_id)fail('Return has no authoritative retail seller allocation','return_refund_unverified');
 const {rows:items}=await client.query(
   `SELECT id,quantity,unit_price_cents,total_price_cents FROM marketplace_order_items WHERE order_id=$1 AND suborder_id=$2 ORDER BY id`,
   [orderId,sub.id]);
 const {rows:lines}=await client.query(
   `SELECT l.order_item_id,l.quantity,oi.suborder_id,
      (SELECT COALESCE(SUM(a.quantity),0)::int FROM marketplace_return_receipt_lines a WHERE a.return_line_id=l.id) AS received_quantity
    FROM order_return_request_lines l JOIN marketplace_order_items oi ON oi.id=l.order_item_id
    WHERE l.return_request_id=$1 AND oi.order_id=$2 ORDER BY l.order_item_id`,[returnId,orderId]);
 if(!lines.length||lines.some(l=>String(l.suborder_id)!==String(sub.id)||Number(l.received_quantity)!==Number(l.quantity)))
   fail('Received quantities or seller scope cannot be verified','return_refund_unverified');
 const {rows:[replacement]}=await client.query(
   "SELECT id FROM order_return_replacements WHERE return_request_id=$1 LIMIT 1",[returnId]);
 if(replacement)fail('A replacement already resolves these goods','return_replacement_exists');
 const exact=await require('./marketplaceLineRefundAllocations').getExactReturnPlan(client,{order,suborder:sub,returnId,lines,excludeRefundId});
 if(exact)return exact;
 const lookup=new Map(items.map(i=>[String(i.id),i]));
 const allocations=lines.map(l=>{
   const item=lookup.get(String(l.order_item_id)),quantity=Number(l.quantity),unit=Number(item?.unit_price_cents);
   if(!item||!Number.isSafeInteger(unit)||unit<0||!Number.isSafeInteger(quantity)||quantity<1
     ||quantity>Number(item.quantity)||unit*Number(item.quantity)!==Number(item.total_price_cents)
     ||!Number.isSafeInteger(unit*quantity))fail('Purchased line amount cannot be reconciled','return_refund_unverified');
   return {orderItemId:String(l.order_item_id),quantity,grossMinor:unit*quantity,amountMinor:unit*quantity};
 });
 const gross=allocations.reduce((n,l)=>n+l.grossMinor,0);
 if(!Number.isSafeInteger(gross)||gross<=0)fail('Return amount is unavailable','return_refund_unverified');
 const fullChild=items.length===allocations.length&&items.every(i=>allocations.some(a=>a.orderItemId===String(i.id)&&a.quantity===Number(i.quantity)));
 const {rows:[total]}=await client.query('SELECT COUNT(*)::int AS n FROM marketplace_order_items WHERE order_id=$1',[orderId]);
 const fullOrder=fullChild&&total.n===items.length;
 const bonus=Math.max(0,Number(order.bonus_paid_minor)||0),credit=Math.max(0,Number(order.credit_paid_minor)||0);
 if(!fullOrder&&(bonus||credit))fail('Partial mixed-tender return requires exact approved tender allocation','return_refund_tender_unverified');
 const tax=Number(sub.tax_cents||0),discount=Number(sub.discount_cents||0),shipping=Number(sub.shipping_cents||0);
 if(!fullChild&&(tax||discount||shipping))fail('Partial freight, tax or promotion allocation requires explicit reviewed settlement','return_refund_component_unverified');
 if(!fullOrder&&shipping)fail('Partial freight return policy is not configured','return_refund_component_unverified');
 const value=fullChild?Number(sub.total_cents):gross;
 if(!Number.isSafeInteger(value)||value<=0||value>Number(order.total_cents))fail('Return total cannot be reconciled','return_refund_unverified');
 // The full seller allocation is already stored; allocate its exact
 // aggregate across included lines using the established checkout split.
 // A partial taxed/discounted/freight child is deliberately not guessed.
 if(fullChild){
   if(gross!==Number(sub.subtotal_cents)||value!==gross+tax+shipping-discount)fail('Seller totals do not reconcile','return_refund_unverified');
   const shares=require('./marketplaceSuborders').allocateMinor(value,allocations.map(a=>a.grossMinor));
   allocations.forEach((a,i)=>{a.amountMinor=shares[i]});
 }
 const bonusShareMinor=fullOrder?bonus:0,creditShareMinor=fullOrder?credit:0;
 const cashAmountCents=value-bonusShareMinor-creditShareMinor;
 if(cashAmountCents<=0)fail('Zero-card physical return requires a durable tender settlement reference','return_refund_tender_unverified');
 return {orderId:String(orderId),returnId,suborderId:String(sub.id),cashAmountCents,
   bonusShareMinor,creditShareMinor,totalApprovalCents:value,lines:allocations};
}
async function reserveReturnRefund(client,{orderId,returnId,refundId,plan}){
 const expected=await getReturnRefundPlan(client,{orderId,returnId,excludeRefundId:refundId});
 const pinned=plan.returnPlan||plan;
 if(Number(pinned.cashAmountCents??pinned.amountCents)!==expected.cashAmountCents
    ||Number(pinned.bonusShareMinor||0)!==expected.bonusShareMinor
    ||Number(pinned.creditShareMinor||0)!==expected.creditShareMinor
    ||Number(pinned.totalApprovalCents)!==expected.totalApprovalCents
    ||(expected.policyVersion!=null&&JSON.stringify(pinned)!==JSON.stringify(expected)))
   fail('Return amount changed before reservation','return_refund_changed');
 const {rows:[prior]}=await client.query('SELECT * FROM marketplace_return_refund_links WHERE return_request_id=$1 FOR UPDATE',[returnId]);
 if(prior){
   if(String(prior.refund_id)===String(refundId)&&Number(prior.amount_minor)===expected.totalApprovalCents)return prior;
   fail('A refund is already linked to this return','return_refund_already_reserved');
 }
 const {rows:[link]}=await client.query(
   `INSERT INTO marketplace_return_refund_links(refund_id,return_request_id,order_id,suborder_id,amount_minor,cash_minor,bonus_minor,credit_minor)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
   [refundId,returnId,orderId,expected.suborderId,expected.totalApprovalCents,expected.cashAmountCents,expected.bonusShareMinor,expected.creditShareMinor]);
 for(const line of expected.lines) {
   if(expected.policyVersion!=null)await client.query(
     `INSERT INTO marketplace_refund_item_allocations(refund_id,order_item_id,quantity,gross_merchandise_minor,buyer_portion_minor,
       allocation_start,discount_minor,tax_minor,freight_minor,cash_minor,bonus_minor,credit_minor)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
     [refundId,line.orderItemId,line.quantity,line.grossMinor,line.amountMinor,line.allocationStart,line.discountMinor,line.taxMinor,line.freightMinor,line.cashMinor,line.bonusMinor,line.creditMinor]);
   else await client.query(`INSERT INTO marketplace_refund_item_allocations(refund_id,order_item_id,quantity,gross_merchandise_minor,buyer_portion_minor)
    VALUES($1,$2,$3,$4,$5)`,[refundId,line.orderItemId,line.quantity,line.grossMinor,line.amountMinor]);
 }
 return link;
}
async function findReturnRefundLink(client,{refundId}){
 if(refundId==null)return null;
 const {rows:[row]}=await client.query('SELECT * FROM marketplace_return_refund_links WHERE refund_id=$1',[refundId]);
 return row||null;
}
async function markReturnRefunded(client,{orderId,returnId,actorId,refundId,amountMinor}){
 // Old callers/whole-order goodwill: do not close a physical return.
 if(!returnId||refundId==null)return null;
 const link=await findReturnRefundLink(client,{refundId});
 if(!link||String(link.return_request_id)!==String(returnId)||String(link.order_id)!==String(orderId)
    ||Number(link.cash_minor)!==Number(amountMinor))fail('Refund is not linked to this physical return','return_refund_link_required');
 const {rows:[refund]}=await client.query(
   "SELECT id FROM marketplace_transaction_refunds WHERE id=$1 AND order_id=$2 AND status='succeeded' AND amount_cents=$3",
   [refundId,orderId,link.cash_minor]);
 if(!refund)fail('Refund is not confirmed settled','return_refund_unsettled');
 const {rows:[r]}=await client.query('SELECT * FROM order_return_requests WHERE id=$1 AND order_id=$2 FOR UPDATE',[returnId,orderId]);
 if(r?.status==='refunded')return null;
 if(r?.status!=='received')fail('Return is not physically received','return_not_refundable');
 const {rows:[updated]}=await client.query(
   "UPDATE order_return_requests SET status='refunded',updated_at=CURRENT_TIMESTAMP WHERE id=$1 RETURNING *",[returnId]);
 await recordReturnEvent(client,{returnId,event:'refunded',actorId:actorId||null,note:'Exact return refund confirmed'});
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
  scopeRequestLines,authorizedReturnActors,returnableLines,receivedQuantitySql,
  listMerchantReturns,getMerchantReturnDetail,
  getReturnRefundPlan,reserveReturnRefund,findReturnRefundLink,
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
