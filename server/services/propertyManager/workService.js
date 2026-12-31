'use strict';
const {userContactRead:contactRead}=require('../../security/userContactRead');
const emergencyContact=[{alias:'u',prefix:'staff',fields:{phone:'phone'},deleted:'null'}];

// Group 7 items 314 (duplicates), 316-320 (approvals, quotes, vendors, work
// orders), 321-325 (entry), 341-345 (incidents).
const pool = require('../../db');
const { withTransaction } = require('../../utils/transaction');
const { fail, invalid, text, uuid, isoDate, notify, ownerOf } = require('../businessOwner/common');
const { canReadBusinessFinance } = require('../../utils/businessOwnership');
const { cents, day, oneOf, property, propertyAccess, requestAccess, propertyPeople, isUnitContactOnly } = require('./access');
const { deliverOccupantNotice } = require('../../utils/propertyOccupantNotice');
const logger = require('../../utils/logger');
const { insertVendorRow, updateVendorRow, serializeVendor, serializeWrittenVendor, vendorReadProjection } = require('../../security/propertyVendorIdentity');

const OPEN = `status NOT IN ('completed','cancelled','rejected')`;
const TRADES = ['general', 'plumbing', 'electrical', 'hvac', 'appliance', 'roofing', 'pest', 'cleaning', 'landscaping', 'locksmith', 'painting', 'other'];
const reqUrl = (b) => `/business/${b}/workspace/maintenance`; // Dec 2 B1 (S9): was /workspace?tab=properties&request=; the tab is 'maintenance' and it reads no request param
const event = (db, requestId, actor, type, note, metadata) => db.query('INSERT INTO property_maintenance_request_events(request_id, actor_id, event_type, note, metadata) VALUES($1,$2,$3,$4,$5)', [requestId, actor, type, note || null, metadata || {}]);

// 314 duplicate candidates: same property (or unit label) + category, open, within 30 days
async function duplicates(businessId, requestId, user, role) {
  const access = await requestAccess(pool, businessId, requestId, user, role);
  const r = access.request;
  // F-A7: a unit contact only ever sees candidates in their own units,
  // and a property-linked request only matches its own property (the
  // label fallback is for property-less requests only, so a same-named
  // building elsewhere cannot leak in).
  const unitOnly = !access.admin && isUnitContactOnly(access.roles);
  const { rows } = await pool.query(`SELECT id, title, status, urgency, issue_category, unit_label, created_at FROM property_maintenance_requests
    WHERE business_id=$1 AND id<>$2 AND ${OPEN} AND duplicate_of_id IS NULL AND created_at > $3::timestamptz - INTERVAL '30 days'
      AND (($4::uuid IS NOT NULL AND property_id=$4) OR ($4::uuid IS NULL AND property_id IS NULL AND COALESCE(property_label,'')=COALESCE($5,'') AND COALESCE(unit_label,'')=COALESCE($6,'')))
      AND ($7::text IS NULL OR issue_category IS NULL OR issue_category=$7)
      AND ($8::boolean IS NOT TRUE OR unit_id = ANY($9::uuid[]))
    ORDER BY (COALESCE(unit_label,'')=COALESCE($6,'')) DESC, created_at DESC LIMIT 20`, [businessId, r.id, r.created_at, r.property_id, r.property_label, r.unit_label, r.issue_category, unitOnly, access.unitIds.map(String)]);
  return { request_id: r.id, duplicate_of_id: r.duplicate_of_id, candidates: rows };
}
async function linkDuplicate(businessId, requestId, user, role, body) {
  return withTransaction(pool, async db => {
    const { request: r } = await requestAccess(db, businessId, requestId, user, role, { lock: true });
    if (body?.duplicate_of_id == null) {
      await db.query('UPDATE property_maintenance_requests SET duplicate_of_id=NULL, updated_at=NOW() WHERE id=$1', [r.id]);
      await event(db, r.id, user, 'duplicate_unlinked');
      return { id: r.id, duplicate_of_id: null };
    }
    // F-A7: only an open request can become a duplicate, and only of an
    // open primary for the same property (and the same unit when the
    // source names one). Anything else merges two different jobs.
    if (['completed', 'cancelled', 'rejected'].includes(r.status)) fail(409, 'request_closed');
    const target = uuid(body.duplicate_of_id, 'duplicate_of_id');
    if (target === r.id) invalid('duplicate_of_id');
    const { rows: [t] } = await db.query('SELECT id, duplicate_of_id, property_id, unit_id, status FROM property_maintenance_requests WHERE id=$1 AND business_id=$2', [target, businessId]);
    if (!t) fail(404, 'not_found');
    const primary = t.duplicate_of_id || t.id; // keep one level: link to the primary
    if (primary === r.id) fail(409, 'duplicate_cycle');
    let p = t;
    if (String(primary) !== String(t.id)) {
      ({ rows: [p] } = await db.query('SELECT id, duplicate_of_id, property_id, unit_id, status FROM property_maintenance_requests WHERE id=$1 AND business_id=$2', [primary, businessId]));
      if (!p) fail(404, 'not_found');
    }
    if (['completed', 'cancelled', 'rejected'].includes(p.status)) fail(409, 'duplicate_target_closed');
    const sameProperty = (r.property_id == null && p.property_id == null)
      || (r.property_id != null && p.property_id != null && String(r.property_id) === String(p.property_id));
    const sameUnit = r.unit_id == null || (p.unit_id != null && String(r.unit_id) === String(p.unit_id));
    if (!sameProperty || !sameUnit) fail(409, 'duplicate_target_mismatch');
    await db.query('UPDATE property_maintenance_requests SET duplicate_of_id=$2, updated_at=NOW() WHERE id=$1', [r.id, primary]);
    await db.query('UPDATE property_maintenance_requests SET duplicate_of_id=$2 WHERE duplicate_of_id=$1', [r.id, primary]);
    await event(db, r.id, user, 'duplicate_linked', null, { primary });
    return { id: r.id, duplicate_of_id: primary };
  });
}
// 316-317 spending approvals. Threshold null = no owner approval required.
async function requestApproval(businessId, requestId, user, role, body) {
  const amount = cents(body?.amount_cents, 'amount_cents', { required: true });
  const note = text(body?.note, 1000, { required: false });
  const out = await withTransaction(pool, async db => {
    const { request: r } = await requestAccess(db, businessId, requestId, user, role, { lock: true, adminOnly: true });
    if (!r.property_id) fail(409, 'request_needs_property');
    if (r.approval_status === 'pending') fail(409, 'approval_pending');
    // G7R-A2 (D-2182): a closed request takes no new approval request, and
    // a declined approval is never overwritten by a re-request (a
    // within-threshold re-request used to approve it silently). The
    // decline clears only when the property, unit, estimate or selected
    // quote changes, which resets the approval to not_required.
    if (['completed', 'cancelled', 'rejected'].includes(r.status)) fail(409, 'request_closed');
    if (r.duplicate_of_id) fail(409, 'duplicate_request');
    if (r.approval_status === 'declined') fail(409, 'owner_approval_declined');
    const p = await property(db, businessId, r.property_id);
    const ownerUserId = p.owner_user_id || (await ownerOf(db, businessId)).user_id;
    // D-498: an owner requesting approval of their own spend self-approves;
    // the approval is recorded (auditable) instead of pending on another
    // approver. A non-owner manager above the threshold still pends.
    const isOwner = String(user) === String(ownerUserId);
    const needs = p.approval_threshold_cents != null && amount > p.approval_threshold_cents;
    const status = needs && !isOwner ? 'pending' : 'approved';
    await db.query(`UPDATE property_maintenance_requests SET approval_status=$2::varchar, approval_amount_cents=$3, approval_requested_at=NOW(), approval_note=$4,
      approval_decided_by=CASE WHEN $2::varchar='approved' THEN $5::uuid END, approval_decided_at=CASE WHEN $2::varchar='approved' THEN NOW() END, updated_at=NOW() WHERE id=$1`, [r.id, status, amount, note, user]);
    await event(db, r.id, user, needs ? (isOwner ? 'approval_self_approved' : 'approval_requested') : 'approval_within_threshold', note, { amount_cents: amount, threshold_cents: p.approval_threshold_cents });
    const approver = ownerUserId;
    return { id: r.id, approval_status: status, threshold_cents: p.approval_threshold_cents, approver: status === 'pending' ? approver : null, label: p.label, title: r.title };
  });
  if (out.approver) await notify(out.approver, 'property_approval_requested', { property: out.label, title: out.title }, `property_approval_requested:${out.id}:${Date.now()}`, '/my-properties');
  return { id: out.id, approval_status: out.approval_status, threshold_cents: out.threshold_cents };
}
const APPROVER_SQL = `(p.owner_user_id=$1 OR (p.owner_user_id IS NULL AND b.user_id=$1))`;
async function approvalInbox(user) {
  const { rows } = await pool.query(`SELECT r.id, r.title, r.description, r.urgency, r.unit_label, r.approval_amount_cents, r.approval_note, r.approval_requested_at, p.label AS property, b.business_name,
      (SELECT json_agg(json_build_object('vendor', v.name, 'amount_cents', q.amount_cents, 'status', q.status) ORDER BY q.amount_cents) FROM property_work_quotes q JOIN property_vendors v ON v.id=q.vendor_id WHERE q.request_id=r.id) AS quotes
    FROM property_maintenance_requests r JOIN properties p ON p.id=r.property_id JOIN businesses b ON b.id=r.business_id
    WHERE r.approval_status='pending' AND ${APPROVER_SQL} ORDER BY r.approval_requested_at`, [user]);
  // D-433: decided approvals stay visible (last 20) so a decision does not
  // vanish from the owner's view the moment it is made.
  const { rows: decided } = await pool.query(`SELECT r.id, r.title, r.approval_amount_cents, r.approval_status, r.approval_decided_at, p.label AS property, b.business_name,
      NULLIF(TRIM(CONCAT(u.first_name,' ',u.last_name)),'') AS decided_by
    FROM property_maintenance_requests r JOIN properties p ON p.id=r.property_id JOIN businesses b ON b.id=r.business_id
    LEFT JOIN users u ON u.id=r.approval_decided_by
    WHERE r.approval_status IN ('approved','declined') AND r.approval_decided_at IS NOT NULL AND ${APPROVER_SQL} ORDER BY r.approval_decided_at DESC LIMIT 20`, [user]);
  return { approvals: rows, decided };
}
// D-433: audit trail for one approval. Approver-only (404 otherwise); only
// approval% events are exposed, never the full manager-internal history.
async function approvalEvents(user, requestId) {
  const { rows: [r] } = await pool.query(`SELECT r.id FROM property_maintenance_requests r JOIN properties p ON p.id=r.property_id JOIN businesses b ON b.id=r.business_id
    WHERE r.id::text=$2 AND ${APPROVER_SQL}`, [user, String(requestId)]);
  if (!r) fail(404, 'not_found');
  const { rows } = await pool.query(`SELECT e.id, e.event_type, e.note, e.created_at,
      NULLIF(TRIM(CONCAT(u.first_name,' ',u.last_name)),'') AS actor_name
    FROM property_maintenance_request_events e LEFT JOIN users u ON u.id=e.actor_id
    WHERE e.request_id=$1 AND e.event_type LIKE 'approval%' ORDER BY e.id`, [r.id]);
  return { request_id: r.id, events: rows };
}
async function decideApproval(user, requestId, body) {
  const decision = oneOf(body?.decision, ['approved', 'declined'], 'decision');
  const note = text(body?.note, 1000, { required: false });
  const out = await withTransaction(pool, async db => {
    const { rows: [r] } = await db.query(`SELECT r.id, r.business_id, r.title, e.approval_requested_by, p.label FROM property_maintenance_requests r JOIN properties p ON p.id=r.property_id JOIN businesses b ON b.id=r.business_id
      LEFT JOIN LATERAL (SELECT e.actor_id AS approval_requested_by FROM property_maintenance_request_events e WHERE e.request_id=r.id AND e.event_type='approval_requested' ORDER BY e.id DESC LIMIT 1) e ON TRUE
      WHERE r.id::text=$2 AND r.approval_status='pending' AND ${APPROVER_SQL} FOR UPDATE OF r`, [user, String(requestId)]);
    if (!r) fail(404, 'not_found');
    await db.query('UPDATE property_maintenance_requests SET approval_status=$2, approval_decided_by=$3, approval_decided_at=NOW(), updated_at=NOW() WHERE id=$1', [r.id, decision, user]);
    await event(db, r.id, user, `approval_${decision}`, note);
    return r;
  });
  if (out.approval_requested_by) await notify(out.approval_requested_by, 'property_approval_decided', { property: out.label, title: out.title, decision }, `property_approval_decided:${out.id}:${decision}`, reqUrl(out.business_id));
  return { id: out.id, approval_status: decision };
}
// 319 vendor directory
function vendorFields(b, partial) {
  const f = {};
  if (!partial || b.name !== undefined) f.name = text(b.name, 160);
  if (b.trade !== undefined || !partial) f.trade = oneOf(b.trade, TRADES, 'trade', 'general');
  for (const [k, m] of [['contact_name', 160], ['email', 255], ['phone', 40], ['license_number', 80], ['notes', 2000]]) if (b[k] !== undefined) f[k] = text(b[k], m, { required: false });
  if (b.insurance_expires_on !== undefined) f.insurance_expires_on = day(b.insurance_expires_on, 'insurance_expires_on');
  if (b.status !== undefined) f.status = oneOf(b.status, ['approved', 'pending', 'inactive'], 'status');
  return f;
}
async function vendors(businessId, { trade } = {}) {
  const { rows } = await pool.query(`SELECT ${vendorReadProjection()}, (v.insurance_expires_on IS NOT NULL AND v.insurance_expires_on < CURRENT_DATE) AS insurance_expired,
      (SELECT COUNT(*)::int FROM property_work_orders o WHERE o.vendor_id=v.id) AS work_orders
    FROM property_vendors v WHERE v.business_id=$1 AND ($2::text IS NULL OR v.trade=$2) ORDER BY v.status='approved' DESC, v.name`, [businessId, trade && TRADES.includes(trade) ? trade : null]);
  return { vendors: rows.map(v => serializeVendor(v)), trades: TRADES };
}
async function createVendor(businessId, user, body) {
  // G6-R5 (slice E, D-1867-range): a vendor created without an explicit status
  // starts 'pending', never 'approved'; approval is the updateVendor path.
  // G7R-A4 (D-2191): an explicit status on create is ignored; every new
  // vendor starts pending and is approved only through updateVendor.
  const f = vendorFields(body || {}, false);
  f.status = 'pending';
  return withTransaction(pool, async db => {
    const v = await insertVendorRow(db, { businessId, actor: user, fields: f });
    return serializeWrittenVendor(v);
  });
}
async function updateVendor(businessId, vendorId, body) {
  const f = vendorFields(body || {}, true); const k = Object.keys(f);
  if (!k.length) invalid();
  // G7R-A4 (D-2191): a vendor whose insurance is expired (or expires on
  // the date being saved) cannot be approved.
  if (f.status === 'approved') {
    const { rows: [cur] } = await pool.query('SELECT insurance_expires_on FROM property_vendors WHERE id::text=$1 AND business_id=$2', [String(vendorId), businessId]);
    if (!cur) fail(404, 'not_found');
    const expiry = f.insurance_expires_on !== undefined ? f.insurance_expires_on : cur.insurance_expires_on;
    if (expiry && new Date(expiry) < new Date(new Date().toISOString().slice(0, 10))) fail(409, 'vendor_insurance_expired');
  }
  return withTransaction(pool, async db => {
    const v = await updateVendorRow(db, { businessId, vendorId, fields: f });
    if (!v) fail(404, 'not_found');
    return serializeWrittenVendor(v);
  });
}
async function usableVendor(db, businessId, vendorId) {
  const { rows: [v] } = await db.query('SELECT id, name, status, insurance_expires_on, contact_name, phone, email FROM property_vendors WHERE id::text=$1 AND business_id=$2', [String(vendorId), businessId]);
  if (!v) fail(404, 'not_found');
  if (v.status !== 'approved') fail(409, 'vendor_not_approved');
  if (v.insurance_expires_on && new Date(v.insurance_expires_on) < new Date(new Date().toISOString().slice(0, 10))) fail(409, 'vendor_insurance_expired');
  return v;
}
// 318 multi-quote comparison
async function addQuote(businessId, requestId, user, role, body) {
  const { request: r } = await requestAccess(pool, businessId, requestId, user, role, { adminOnly: true });
  // G7R-A7 (D-2192): quotes are added only to an open, non-duplicate
  // request on a property that is not archived.
  if (['completed', 'cancelled', 'rejected'].includes(r.status)) fail(409, 'request_closed');
  if (r.duplicate_of_id) fail(409, 'duplicate_request');
  if (r.property_id) { const { rows: [pp] } = await pool.query('SELECT archived_at, status FROM properties WHERE id=$1', [r.property_id]); if (pp && (pp.archived_at || pp.status === 'archived')) fail(409, 'property_archived'); }
  const v = await usableVendor(pool, businessId, body?.vendor_id);
  const amount = cents(body.amount_cents, 'amount_cents', { required: true });
  if (!(amount > 0)) invalid('amount_cents');
  const { rows: [q] } = await pool.query(`INSERT INTO property_work_quotes(business_id, request_id, vendor_id, amount_cents, scope, available_on, created_by) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *`,
    [businessId, r.id, v.id, amount, text(body.scope, 2000, { required: false }), day(body.available_on, 'available_on'), user]);
  return q;
}
async function quotes(businessId, requestId, user, role) {
  const { request: r } = await requestAccess(pool, businessId, requestId, user, role, { adminOnly: true });
  const { rows } = await pool.query(`SELECT q.*, v.name AS vendor, v.trade, v.insurance_expires_on FROM property_work_quotes q JOIN property_vendors v ON v.id=q.vendor_id WHERE q.request_id=$1 ORDER BY q.amount_cents, q.created_at`, [r.id]);
  const live = rows.filter(q => q.status !== 'rejected');
  const low = live.length ? live[0].amount_cents : null;
  const p = r.property_id ? await property(pool, businessId, r.property_id) : null;
  return { request_id: r.id, threshold_cents: p?.approval_threshold_cents ?? null, approval_status: r.approval_status,
    quotes: rows.map(q => ({ ...q, lowest: q.status !== 'rejected' && q.amount_cents === low, over_lowest_cents: low == null ? null : q.amount_cents - low, needs_approval: p?.approval_threshold_cents != null && q.amount_cents > p.approval_threshold_cents })) };
}
async function selectQuote(businessId, quoteId, user) {
  // G6-R2 (D-1823): picking a quote commits spend, so it needs finance
  // read. The response also carries the approval picture (same
  // needs_approval rule as quotes()) so the picker can say so.
  if (!await canReadBusinessFinance(user, businessId)) fail(403, 'business_finance_read_required');
  return withTransaction(pool, async db => {
    const { rows: [q] } = await db.query('SELECT * FROM property_work_quotes WHERE id::text=$1 AND business_id=$2 FOR UPDATE', [String(quoteId), businessId]);
    if (!q) fail(404, 'not_found');
    // F-A5: a rejected quote is dead, and selection cannot move spend on
    // a closed or duplicate-linked request, or after a work order has
    // already been issued against another quote.
    if (q.status === 'rejected') fail(409, 'quote_rejected');
    const { rows: [r] } = await db.query('SELECT * FROM property_maintenance_requests WHERE id=$1 FOR UPDATE', [q.request_id]);
    if (!r) fail(404, 'not_found');
    if (['completed', 'cancelled', 'rejected'].includes(r.status)) fail(409, 'request_closed');
    if (r.duplicate_of_id) fail(409, 'duplicate_request');
    const { rows: [openWo] } = await db.query(`SELECT id, status FROM property_work_orders WHERE request_id=$1 AND status IN ('issued','completed') LIMIT 1`, [q.request_id]);
    if (openWo) fail(409, 'work_order_open');
    // G7R-A2 (D-2182): an approval covers the quote/estimate it was asked
    // for. Selecting a different quote, or one whose amount differs from
    // the approved amount, resets a decided or pending approval.
    const { rows: [prevSel] } = await db.query(`SELECT id, amount_cents FROM property_work_quotes WHERE request_id=$1 AND status='selected' LIMIT 1`, [q.request_id]);
    const quoteChanged = !prevSel || String(prevSel.id) !== String(q.id);
    const approvedCents = r.approval_amount_cents == null ? null : Number(r.approval_amount_cents);
    const resetApproval = ['approved', 'declined', 'pending'].includes(r.approval_status) && quoteChanged
      && (Boolean(prevSel) || approvedCents == null || approvedCents !== Number(q.amount_cents));
    await db.query(`UPDATE property_work_quotes SET status=CASE WHEN id=$2 THEN 'selected' ELSE 'rejected' END WHERE request_id=$1`, [q.request_id, q.id]);
    await db.query('UPDATE property_maintenance_requests SET estimated_cost=$2::numeric/100, updated_at=NOW() WHERE id=$1', [q.request_id, q.amount_cents]);
    if (resetApproval) {
      await db.query(`UPDATE property_maintenance_requests SET approval_status='not_required', approval_amount_cents=NULL, approval_decided_by=NULL, approval_decided_at=NULL, updated_at=NOW() WHERE id=$1`, [q.request_id]);
      await event(db, q.request_id, user, 'approval_reset', null, { reason: 'quote_reselected', previous_status: r.approval_status, previous_amount_cents: approvedCents, quote_id: q.id, amount_cents: q.amount_cents });
      r.approval_status = 'not_required';
    }
    await event(db, q.request_id, user, 'quote_selected', null, { quote_id: q.id, amount_cents: q.amount_cents });
    const p = r?.property_id ? await property(db, businessId, r.property_id) : null;
    const threshold = p?.approval_threshold_cents ?? null;
    return { ...q, status: 'selected', threshold_cents: threshold, approval_status: r?.approval_status ?? null,
      needs_approval: threshold != null && q.amount_cents > threshold };
  });
}
// 320 work order issuance: approved vendor, approval satisfied
async function issueWorkOrder(businessId, requestId, user, role, body) {
  return withTransaction(pool, async db => {
    const { request: r } = await requestAccess(db, businessId, requestId, user, role, { lock: true, adminOnly: true });
    if (['completed', 'cancelled', 'rejected'].includes(r.status)) fail(409, 'request_closed');
    // F-A7: a duplicate-linked request never issues its own work order;
    // the primary carries the spend.
    if (r.duplicate_of_id) fail(409, 'duplicate_request');
    // F-A1: no property means no approval threshold and no approver, so
    // the gate cannot run. Fail closed until the request is linked,
    // mirroring requestApproval.
    if (!r.property_id) fail(409, 'request_needs_property');
    // F-A1: a declined approval refuses for every caller, checked before
    // any owner self-approval can overwrite the decision.
    if (r.approval_status === 'declined') fail(409, 'owner_approval_declined');
    // G6-R2 (D-1823): issuing a work order commits spend, so it needs
    // finance read, checked after access so a non-team caller still gets
    // the access failure first.
    if (!await canReadBusinessFinance(user, businessId)) fail(403, 'business_finance_read_required');
    let quote = null;
    if (body?.quote_id) {
      ({ rows: [quote] } = await db.query('SELECT * FROM property_work_quotes WHERE id::text=$1 AND request_id=$2', [String(body.quote_id), r.id]));
      if (!quote) fail(404, 'not_found');
      // G6-R2 (D-1823): a rejected quote is dead; issuing against it
      // would resurrect a quote the team already turned down.
      if (quote.status === 'rejected') fail(409, 'quote_rejected');
      // G7R-A7 (D-2192): a work order issues only against the selected
      // quote; a pending quote was never chosen.
      if (quote.status !== 'selected') fail(409, 'quote_not_selected');
    } else {
      // Review follow-up (D-2192): omitting quote_id skipped the
      // selected-quote rule. When the request has a selected quote, the
      // work order binds to it; when it has open quotes but none is
      // selected, issuing is refused until one is selected.
      ({ rows: [quote] } = await db.query("SELECT * FROM property_work_quotes WHERE request_id=$1 AND status='selected' ORDER BY id DESC LIMIT 1", [r.id]));
      quote = quote || null;
      if (!quote) {
        const { rows: [openQuote] } = await db.query("SELECT 1 AS x FROM property_work_quotes WHERE request_id=$1 AND status='submitted' LIMIT 1", [r.id]);
        if (openQuote) fail(409, 'quote_not_selected');
      }
    }
    // G7R-A7 (D-2192): an archived property issues no work orders, and a
    // request gets one work order (issued or completed) unless the
    // earlier one was cancelled.
    {
      const { rows: [pp] } = await db.query('SELECT archived_at, status FROM properties WHERE id=$1', [r.property_id]);
      if (pp && (pp.archived_at || pp.status === 'archived')) fail(409, 'property_archived');
      const { rows: [done] } = await db.query(`SELECT EXISTS (SELECT 1 FROM property_work_orders w WHERE w.request_id=$1 AND w.status='completed') AS done`, [r.id]);
      if (done && done.done) fail(409, 'work_order_already_completed');
    }
    const v = await usableVendor(db, businessId, quote ? quote.vendor_id : body?.vendor_id);
    const nte = cents(body?.not_to_exceed_cents ?? quote?.amount_cents, 'not_to_exceed_cents', { required: true });
    // G7R-A7 (D-2192): a not-to-exceed above the selected quote is extra
    // spend the quote never priced. It needs owner approval covering the
    // NTE, or the owner issuing it (recorded as a self-approval below).
    let nteOverQuote = false;
    if (quote && nte > Number(quote.amount_cents)) {
      nteOverQuote = !(r.approval_status === 'approved' && (r.approval_amount_cents ?? 0) >= nte);
    }
    {
      const p = await property(db, businessId, r.property_id);
      const over = nteOverQuote || (p.approval_threshold_cents != null && nte > p.approval_threshold_cents && !(r.approval_status === 'approved' && (r.approval_amount_cents ?? 0) >= nte));
      if (over || r.approval_status === 'pending') {
        const ownerUserId = p.owner_user_id || (await ownerOf(db, businessId)).user_id;
        const isOwner = String(user) === String(ownerUserId);
        // F-A1 state guard: a pending approval blocks a non-owner issuer
        // even under the threshold; the owner issuing is the decision and
        // is recorded as a self-approval. Declined already refused above.
        if (r.approval_status === 'pending' && !isOwner) fail(409, 'owner_approval_pending');
        // D-498: the converter is an owner of the business/property — record
        // a self-approval (auditable) instead of blocking on another
        // approver. A non-owner converter still stops at 409.
        if (!isOwner) fail(409, 'owner_approval_required');
        await db.query(`UPDATE property_maintenance_requests SET approval_status='approved', approval_amount_cents=$2, approval_decided_by=$3, approval_decided_at=NOW(), updated_at=NOW() WHERE id=$1`, [r.id, nte, user]);
        await event(db, r.id, user, 'approval_self_approved', null, { amount_cents: nte, threshold_cents: p.approval_threshold_cents });
        r.approval_status = 'approved'; r.approval_amount_cents = nte;
      }
    }
    // G6-R52 (slice E, D-1872): serialize numbering per business with an
    // advisory lock and take MAX+1 of the numeric suffix; COUNT+1 collided
    // under concurrency. The two conflict causes get distinct codes.
    await db.query(`SELECT pg_advisory_xact_lock(hashtext('property_wo:' || $1::text))`, [String(businessId)]);
    const { rows: [{ n }] } = await db.query(`SELECT COALESCE(MAX(CAST(SUBSTRING(number FROM 4) AS int)), 0) + 1 AS n FROM property_work_orders WHERE business_id=$1`, [businessId]);
    const { rows: [wo] } = await db.query(`INSERT INTO property_work_orders(business_id, request_id, vendor_id, quote_id, number, scope, not_to_exceed_cents, issued_by)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING RETURNING *`, [businessId, r.id, v.id, quote?.id || null, `WO-${String(n).padStart(5, '0')}`, text(body?.scope ?? quote?.scope ?? r.title, 4000), nte, user]);
    if (!wo) {
      const { rows: [open] } = await db.query(`SELECT id FROM property_work_orders WHERE request_id=$1 AND status='issued'`, [r.id]);
      fail(409, open ? 'work_order_open' : 'work_order_number_conflict');
    }
    await db.query(`UPDATE property_maintenance_requests SET vendor_name=$2, estimated_cost=$3::numeric/100, status=CASE WHEN status IN ('reported','accepted') THEN 'assigned' ELSE status END, status_updated_at=NOW(), updated_at=NOW() WHERE id=$1`, [r.id, v.name, nte]);
    await event(db, r.id, user, 'work_order_issued', null, { work_order: wo.number, vendor: v.name, not_to_exceed_cents: nte });
    return { ...wo, vendor: v.name, vendor_contact: { name: v.contact_name, phone: v.phone, email: v.email } };
  });
}
async function closeWorkOrder(businessId, workOrderId, user, body) {
  const status = oneOf(body?.status, ['completed', 'cancelled'], 'status');
  // G6-R35 (slice E, D-1870): capture the actual cost on close when the
  // console supplies one; the invoice path stays authoritative.
  // B-10: the actual cost is a finance write, only a completed order
  // can carry one (a cancelled order must not feed spend), and the
  // order, request cost, and event commit or roll back together.
  const actual = cents(body?.actual_cost_cents, 'actual_cost_cents');
  if (actual != null) {
    if (status !== 'completed') fail(409, 'actual_cost_completed_only');
    if (!await canReadBusinessFinance(user, businessId)) fail(403, 'business_finance_read_required');
  }
  return withTransaction(pool, async db => {
    const { rows: [wo] } = await db.query(`UPDATE property_work_orders SET status=$3::varchar, completed_at=CASE WHEN $3='completed' THEN NOW() END WHERE id::text=$1 AND business_id=$2 AND status='issued' RETURNING *`, [String(workOrderId), businessId, status]);
    if (!wo) fail(404, 'not_found');
    if (actual != null) await db.query(`UPDATE property_maintenance_requests SET actual_cost=$2::numeric/100 WHERE id=$1 AND actual_cost IS NULL`, [wo.request_id, actual]);
    await event(db, wo.request_id, user, `work_order_${status}`, null, { work_order: wo.number, ...(actual != null ? { actual_cost_cents: actual } : {}) });
    return wo;
  });
}
async function workOrders(businessId, { status } = {}) {
  const { rows } = await pool.query(`SELECT o.*, v.name AS vendor, r.title, r.unit_label, p.label AS property,
      (SELECT COALESCE(SUM(i.amount_cents),0)::int FROM property_vendor_invoices i WHERE i.work_order_id=o.id AND i.match_status<>'rejected') AS invoiced_cents
    FROM property_work_orders o JOIN property_vendors v ON v.id=o.vendor_id JOIN property_maintenance_requests r ON r.id=o.request_id LEFT JOIN properties p ON p.id=r.property_id
    WHERE o.business_id=$1 AND ($2::text IS NULL OR o.status=$2) ORDER BY o.issued_at DESC LIMIT 200`, [businessId, ['issued', 'completed', 'cancelled'].includes(status) ? status : null]);
  return { work_orders: rows };
}
// 321-325 entry consent, notification, window selection, expiring instructions
function windowsOf(list) {
  if (list == null) return null;
  if (!Array.isArray(list) || list.length > 6) invalid('offered_windows');
  // G7R-A8 (D-2193): a window that already ended cannot be offered.
  return list.map(w => { const s = isoDate(w?.start, 'start'); const e = isoDate(w?.end, 'end'); if (e <= s) invalid('end'); if (new Date(e) <= new Date()) fail(409, 'entry_window_in_past'); return { start: s, end: e }; });
}
// D-505: consent authorizes one visit only — the selected window. A
// granted consent with no selected window authorizes nothing yet, and a
// consent whose window ended no longer authorizes entry. The stored consent
// is never rewritten; the read surface reports the effective state.
const visibleEntry = (e) => e && ({ ...e, instructions: e.instructions_expire_at && new Date(e.instructions_expire_at) <= new Date() ? null : e.instructions, instructions_expired: Boolean(e.instructions_expire_at && new Date(e.instructions_expire_at) <= new Date()),
  consent_valid_until: e.selected_end || null, consent_expired: Boolean(e.consent === 'granted' && e.selected_end && new Date(e.selected_end) <= new Date()) });
async function getEntry(businessId, requestId, user, role) {
  const { request: r } = await requestAccess(pool, businessId, requestId, user, role);
  const { rows: [e] } = await pool.query('SELECT * FROM property_entry_records WHERE request_id=$1', [r.id]);
  const entry = visibleEntry(e) || null;
  const entry_authorized = Boolean(entry && entry.consent === 'granted' && entry.selected_end && new Date(entry.selected_end) > new Date());
  // D-1848: the stored boolean is derived. If it still says granted while
  // the visit is not authorized, reconcile the row so the next reader of
  // the raw flag (helper UI, convertToJob) sees the truth too.
  if (r.permission_to_enter && !entry_authorized) {
    await pool.query('UPDATE property_maintenance_requests SET permission_to_enter=FALSE, updated_at=NOW() WHERE id=$1', [r.id]).catch(() => {});
  }
  return { request_id: r.id, permission_to_enter: entry_authorized, entry_authorized, entry };
}
async function saveEntry(businessId, requestId, user, role, body) {
  const b = body || {};
  const consent = b.consent === undefined ? undefined : oneOf(b.consent, ['granted', 'denied'], 'consent');
  const method = consent ? oneOf(b.consent_method, ['portal', 'phone', 'email', 'in_person', 'written'], 'consent_method') : null;
  const windows = windowsOf(b.offered_windows);
  return withTransaction(pool, async db => {
    const access = await requestAccess(db, businessId, requestId, user, role, { lock: true });
    const r = access.request;
    // F-A10 (flippable default): recording the occupant's entry consent
    // on their behalf is manager-only. Building staff and unit contacts
    // can still offer windows and instructions; they cannot mint a
    // granted (or denied) consent record.
    if (consent !== undefined && !access.admin && !access.roles.includes('manager')) fail(403, 'consent_manager_only');
    // D-506: visit instructions expire with the scheduled window. When new
    // instructions arrive with no explicit expiry, default to the latest
    // offered window end, else the already-selected window end, else the
    // previous expiry. An explicit expiry always wins; a save with no new
    // instructions leaves the expiry untouched.
    const { rows: [prev] } = await db.query('SELECT selected_end, instructions_expire_at FROM property_entry_records WHERE request_id=$1', [r.id]);
    const hasInstructions = b.instructions !== undefined && b.instructions !== null && String(b.instructions).trim() !== '';
    let expires = null;
    if (b.instructions_expire_at) expires = isoDate(b.instructions_expire_at, 'instructions_expire_at');
    else if (hasInstructions && windows?.length) expires = windows.reduce((m, w) => (w.end > m ? w.end : m), windows[0].end);
    else if (hasInstructions) expires = prev?.selected_end || prev?.instructions_expire_at || null;
    // G7R-A8 (D-2193): an explicit expiry cannot outlive the visit window
    // it belongs to (the latest offered window, else the selected one),
    // so no staff member can extend instructions past the consented visit.
    if (b.instructions_expire_at && expires) {
      let cap = null;
      if (windows?.length) cap = windows.reduce((m, w) => (w.end > m ? w.end : m), windows[0].end);
      else if (prev?.selected_end) cap = prev.selected_end;
      else {
        const { rows: [ow] } = await db.query('SELECT offered_windows FROM property_entry_records WHERE request_id=$1', [r.id]);
        const list = Array.isArray(ow?.offered_windows) ? ow.offered_windows : [];
        if (list.length) cap = list.reduce((m, w) => (new Date(w.end) > new Date(m) ? w.end : m), list[0].end);
      }
      if (cap && new Date(expires) > new Date(cap)) fail(409, 'instructions_expiry_after_window');
      // Review follow-up (D-2193): with no offered or selected window
      // there is nothing to cap against, so an explicit expiry is
      // refused until a window exists.
      if (!cap) fail(409, 'instructions_expiry_needs_window');
    }
    const { rows: [e] } = await db.query(`INSERT INTO property_entry_records(business_id, request_id, consent, consent_method, consent_given_by, consent_recorded_by, consent_recorded_at, offered_windows, instructions, instructions_expire_at)
      VALUES($1,$2,$3::varchar,$4,$5,CASE WHEN $3::varchar IS NOT NULL THEN $6::uuid END,CASE WHEN $3::varchar IS NOT NULL THEN NOW() END,COALESCE($7::jsonb,'[]'::jsonb),$8,$9)
      ON CONFLICT (request_id) DO UPDATE SET
        consent=COALESCE(EXCLUDED.consent, property_entry_records.consent), consent_method=COALESCE(EXCLUDED.consent_method, property_entry_records.consent_method),
        consent_given_by=COALESCE(EXCLUDED.consent_given_by, property_entry_records.consent_given_by),
        consent_recorded_by=COALESCE(EXCLUDED.consent_recorded_by, property_entry_records.consent_recorded_by), consent_recorded_at=COALESCE(EXCLUDED.consent_recorded_at, property_entry_records.consent_recorded_at),
        offered_windows=CASE WHEN $7::jsonb IS NULL THEN property_entry_records.offered_windows ELSE EXCLUDED.offered_windows END,
        selected_start=CASE WHEN $7::jsonb IS NULL THEN property_entry_records.selected_start END, selected_end=CASE WHEN $7::jsonb IS NULL THEN property_entry_records.selected_end END,
        instructions=COALESCE(EXCLUDED.instructions, property_entry_records.instructions), instructions_expire_at=COALESCE(EXCLUDED.instructions_expire_at, property_entry_records.instructions_expire_at), updated_at=NOW()
      RETURNING *`, [businessId, r.id, consent ?? null, method, text(b.consent_given_by, 160, { required: false }), user, windows ? JSON.stringify(windows) : null, text(b.instructions, 2000, { required: false }), expires]);
    // D-1848: the stored boolean is derived, never set from the consent
    // alone. A grant with no selected window authorizes nothing yet, and a
    // denial (or a re-offered window list, which clears the selection)
    // clears it. Recompute from the record just written.
    const { rows: [cur] } = await db.query('SELECT consent, selected_end FROM property_entry_records WHERE request_id=$1', [r.id]);
    const authorized = cur?.consent === 'granted' && cur.selected_end && new Date(cur.selected_end) > new Date();
    await db.query('UPDATE property_maintenance_requests SET permission_to_enter=$2, updated_at=NOW() WHERE id=$1', [r.id, Boolean(authorized)]);
    if (consent) await event(db, r.id, user, `entry_consent_${consent}`, null, { method });
    return visibleEntry(e);
  });
}
async function notifyOccupant(businessId, requestId, user, role) {
  const { request: r } = await requestAccess(pool, businessId, requestId, user, role);
  const { rows: [e] } = await pool.query('SELECT * FROM property_entry_records WHERE request_id=$1', [r.id]);
  if (!e || !e.offered_windows.length) fail(409, 'no_entry_windows');
  // D-1852: an occupant with no account is reached on the stored contact
  // instead of 409ing; an account holder still gets the in-app notice.
  const delivered = await deliverOccupantNotice(r, { type: 'property_entry_scheduled', data: { title: r.title }, actionUrl: `/business/${businessId}/maintenance-request`, idempotencyKey: `property_entry_scheduled:${e.id}:${e.updated_at.getTime?.() || Date.now()}` });
  if (delivered.notified) await pool.query('UPDATE property_entry_records SET occupant_notified_at=NOW() WHERE id=$1', [e.id]);
  return { notified: delivered.notified, channel: delivered.channel };
}
// Occupant (requester) side
async function occupantEntry(user, requestId) {
  const { rows: [r] } = await pool.query('SELECT id, title, business_id FROM property_maintenance_requests WHERE id::text=$1 AND requester_id=$2', [String(requestId), user]);
  if (!r) fail(404, 'not_found');
  const { rows: [e] } = await pool.query('SELECT offered_windows, selected_start, selected_end, consent, occupant_notified_at FROM property_entry_records WHERE request_id=$1', [r.id]);
  return { request_id: r.id, title: r.title, entry: e || null };
}
async function selectWindow(user, requestId, body) {
  const start = isoDate(body?.start, 'start');
  // D-1848: picking a time must not silently grant entry consent. An
  // explicit grant is required unless the entry record already carries one.
  const grantsConsent = body?.consent === 'granted';
  if (body?.consent !== undefined && !grantsConsent) invalid('consent');
  const out = await withTransaction(pool, async db => {
    const { rows: [r] } = await db.query('SELECT id, title, business_id, property_id FROM property_maintenance_requests WHERE id::text=$1 AND requester_id=$2 FOR UPDATE', [String(requestId), user]);
    if (!r) fail(404, 'not_found');
    const { rows: [e] } = await db.query('SELECT * FROM property_entry_records WHERE request_id=$1 FOR UPDATE', [r.id]);
    const w = e?.offered_windows.find(x => new Date(x.start).getTime() === new Date(start).getTime());
    if (!w || new Date(w.end) <= new Date()) fail(409, 'window_not_offered');
    if (!body?.end || new Date(body.end).getTime() !== new Date(w.end).getTime()) fail(409, 'window_not_offered');
    if (e?.consent !== 'granted' && !grantsConsent) fail(409, 'entry_consent_required');
    await db.query(`UPDATE property_entry_records SET selected_start=$2, selected_end=$3, selected_by=$4, consent=CASE WHEN $5::varchar='granted' THEN 'granted'::varchar ELSE consent END, consent_method=CASE WHEN $5::varchar='granted' THEN COALESCE(consent_method,'portal') ELSE consent_method END,
      consent_recorded_at=CASE WHEN $5::varchar='granted' THEN COALESCE(consent_recorded_at,NOW()) ELSE consent_recorded_at END,
      instructions_expire_at=CASE WHEN instructions IS NULL THEN instructions_expire_at ELSE LEAST(COALESCE(instructions_expire_at, $3::timestamptz), $3::timestamptz) END,
      updated_at=NOW() WHERE id=$1`, [e.id, w.start, w.end, user, grantsConsent ? 'granted' : null]);
    // D-1848: the visit is authorized only for a granted consent whose
    // window has not ended yet.
    const authorized = new Date(w.end) > new Date();
    await db.query(`UPDATE property_maintenance_requests SET scheduled_start_at=$2, scheduled_end_at=$3, permission_to_enter=$4, updated_at=NOW() WHERE id=$1`, [r.id, w.start, w.end, authorized]);
    await event(db, r.id, user, 'entry_window_selected', null, w);
    return { r, w, authorized };
  });
  const people = out.r.property_id ? await propertyPeople(pool, out.r.property_id, ['manager', 'coverage']) : [];
  const targets = people.length ? people : [(await ownerOf(pool, out.r.business_id)).user_id];
  for (const t of targets) await notify(t, 'property_entry_window_selected', { title: out.r.title }, `property_entry_window_selected:${out.r.id}:${out.w.start}`, reqUrl(out.r.business_id));
  return { selected: out.w, permission_to_enter: out.authorized };
}
// 324 key handover tracking
// B-12 (D-2190): a caller whose assignments are all unit_contact sees
// only keys and incidents of their own units, never property-wide keys
// or other units (D-1843 unit scope).
const unitContactScope = (admin, roles, unitIds) => (!admin && isUnitContactOnly(roles) ? [...new Set((unitIds || []).map(String))] : null);
async function keys(businessId, propertyId, user, role) {
  const { property: p, admin, roles, unitIds } = await propertyAccess(pool, businessId, propertyId, user, role);
  const scopeUnits = unitContactScope(admin, roles, unitIds);
  const { rows } = await pool.query(`SELECT k.*, u.unit_label, (k.status='out' AND k.due_back_at < NOW()) AS overdue,
      (SELECT json_agg(json_build_object('action', e.action, 'holder_name', e.holder_name, 'at', e.created_at) ORDER BY e.id DESC) FROM (SELECT * FROM property_key_events WHERE key_id=k.id ORDER BY id DESC LIMIT 10) e) AS events
    FROM property_keys k LEFT JOIN property_portfolio_units u ON u.id=k.unit_id WHERE k.property_id=$1 AND ($2::uuid[] IS NULL OR k.unit_id = ANY($2::uuid[])) ORDER BY k.label`, [p.id, scopeUnits]);
  return { keys: rows };
}
async function addKey(businessId, propertyId, body) {
  const p = await property(pool, businessId, propertyId);
  const unit = body?.unit_id ? uuid(body.unit_id, 'unit_id') : null;
  if (unit) { const { rows } = await pool.query('SELECT 1 FROM property_portfolio_units WHERE id=$1 AND property_id=$2', [unit, p.id]); if (!rows.length) fail(404, 'not_found'); }
  const { rows: [k] } = await pool.query('INSERT INTO property_keys(business_id, property_id, unit_id, label) VALUES($1,$2,$3,$4) RETURNING *', [businessId, p.id, unit, text(body?.label, 80)]);
  return k;
}
async function keyAction(businessId, keyId, user, role, action, body) {
  return withTransaction(pool, async db => {
    const { rows: [k] } = await db.query('SELECT * FROM property_keys WHERE id::text=$1 AND business_id=$2 FOR UPDATE', [String(keyId), businessId]);
    if (!k) fail(404, 'not_found');
    const access = await propertyAccess(db, businessId, k.property_id, user, role);
    const scopeUnits = unitContactScope(access.admin, access.roles, access.unitIds);
    if (scopeUnits && (!k.unit_id || !scopeUnits.includes(String(k.unit_id)))) fail(404, 'not_found');
    let holderUser = null; let holderName = null;
    if (action === 'check_out') {
      if (k.status !== 'in') fail(409, 'key_not_available');
      if (body?.holder_user_id) {
        holderUser = uuid(body.holder_user_id, 'holder_user_id');
        const { rows: [u] } = await db.query(`SELECT NULLIF(TRIM(CONCAT(first_name,' ',last_name)),'') AS n FROM users WHERE id=$1`, [holderUser]);
        if (!u) invalid('holder_user_id');
        holderName = u.n || '?';
      } else holderName = text(body?.holder_name, 160);
      const due = body?.due_back_at ? isoDate(body.due_back_at, 'due_back_at') : null;
      await db.query(`UPDATE property_keys SET status='out', holder_user_id=$2, holder_name=$3, checked_out_at=NOW(), due_back_at=$4 WHERE id=$1`, [k.id, holderUser, holderName, due]);
    } else if (action === 'return') {
      if (k.status === 'in') fail(409, 'key_not_out');
      holderName = k.holder_name;
      await db.query(`UPDATE property_keys SET status='in', holder_user_id=NULL, holder_name=NULL, checked_out_at=NULL, due_back_at=NULL WHERE id=$1`, [k.id]);
    } else {
      holderName = k.holder_name;
      await db.query(`UPDATE property_keys SET status='lost' WHERE id=$1`, [k.id]);
    }
    const reqId = body?.request_id ? uuid(body.request_id, 'request_id') : null;
    await db.query('INSERT INTO property_key_events(key_id, action, holder_name, request_id, actor_id) VALUES($1,$2,$3,$4,$5)', [k.id, action, holderName, reqId, user]);
    const { rows: [out] } = await db.query('SELECT * FROM property_keys WHERE id=$1', [k.id]);
    return out;
  });
}
// 341 emergency routing
// D-1845: the recipient set + alert, shared by the manual route button and
// the emergency-urgency auto-route at intake. A human `actor` is excluded
// from the page list (the router already knows); the system auto-route
// passes no actor, so the owner is paged too (B-1: passing the owner as
// actor excluded the one person who must hear). Manual re-routes key
// distinctly so already-paged staff are paged again on purpose.
async function routeEmergencyCore(db, businessId, r, actor, { manual = false } = {}) {
  const owner = (await ownerOf(db, businessId)).user_id;
  const people = r.property_id ? await propertyPeople(db, r.property_id) : [];
  const targets = [...new Set([...people, owner].map(String))].filter(id => actor == null || id !== String(actor));
  const { rows: [s] } = await db.query('SELECT emergency_phone, emergency_instructions FROM property_operation_settings WHERE business_id=$1', [businessId]).catch(() => ({ rows: [] }));
  const key = manual ? `property_emergency:${r.id}:manual:${Date.now()}` : `property_emergency:${r.id}`;
  // Audit event first: a paged recipient (or a reader racing the page)
  // must never observe the alert before its routing record exists.
  await event(db, r.id, actor || null, 'emergency_routed', null, { notified: targets.length, manual });
  for (const t of targets) await notify(t, 'property_emergency', { title: r.title }, key, reqUrl(businessId));
  const { rows: contacts } = await db.query(`SELECT a.role, NULLIF(TRIM(CONCAT(u.first_name,' ',u.last_name)),'') AS name, ${contactRead.projectJoined(emergencyContact)} FROM property_staff_assignments a JOIN users u ON u.id=a.user_id
    WHERE a.property_id=$1 AND a.user_id = ANY($2::uuid[])`, [r.property_id, people]).catch(() => ({ rows: [] }));
  const safeContacts=contacts.map(row=>{
    try{return contactRead.hydrateJoined(row,emergencyContact);}catch(err){
      // Paging already happened; don't manufacture a destination or
      // report the completed page as an ambiguous failed mutation.
      return {role:row.role,name:row.name,phone:null};
    }
  });
  return { notified: targets.length, contacts:safeContacts, emergency_phone: s?.emergency_phone || null, emergency_instructions: s?.emergency_instructions || null };
}
// D-1845: auto-route an emergency-urgency intake. Never throws: intake
// already committed, and a failed page must not fail the intake.
async function autoRouteEmergency(businessId, r) {
  try {
    return await routeEmergencyCore(pool, businessId, r, null);
  } catch (err) {
    logger.warn('[property] emergency auto-route failed', { requestId: r?.id, error: err.message });
    return null;
  }
}
async function routeEmergency(businessId, requestId, user, role) {
  const { request: r } = await requestAccess(pool, businessId, requestId, user, role);
  if (r.urgency !== 'emergency') fail(409, 'not_an_emergency');
  return routeEmergencyCore(pool, businessId, r, user, { manual: true });
}
// 342-345 incidents
// D-435: an assignee must be a real user; a bad id is rejected, never stored.
async function assigneeId(db, value, businessId = null) {
  const id = uuid(value, 'assigned_to');
  const { rows } = await db.query('SELECT 1 FROM users WHERE id=$1', [id]);
  if (!rows.length) fail(404, 'not_found');
  if (businessId != null) {
    const { rows: ok } = await db.query(`SELECT 1 FROM businesses WHERE id=$1 AND user_id=$2
      UNION ALL SELECT 1 FROM business_members WHERE business_id=$1 AND member_id=$2 AND status='active'
        AND (access_valid_until IS NULL OR access_valid_until > NOW()) AND (expires_at IS NULL OR expires_at > NOW()) LIMIT 1`, [businessId, id]);
    if (!ok.length) fail(409, 'assignee_not_team_member');
  }
  return id;
}
async function incidents(businessId, propertyId, user, role) {
  const { property: p, admin, roles, unitIds } = await propertyAccess(pool, businessId, propertyId, user, role);
  const scopeUnits = unitContactScope(admin, roles, unitIds);
  const { rows } = await pool.query(`SELECT i.*, u.unit_label, NULLIF(TRIM(CONCAT(au.first_name,' ',au.last_name)),'') AS assignee_name, (i.follow_up_on IS NOT NULL AND i.follow_up_done_at IS NULL AND i.follow_up_on < CURRENT_DATE) AS follow_up_overdue
    FROM property_incidents i LEFT JOIN property_portfolio_units u ON u.id=i.unit_id LEFT JOIN users au ON au.id=i.assigned_to WHERE i.property_id=$1 AND ($2::uuid[] IS NULL OR i.unit_id = ANY($2::uuid[])) ORDER BY i.status, i.created_at DESC`, [p.id, scopeUnits]);
  return { incidents: rows };
}
async function createIncident(businessId, propertyId, user, role, body) {
  const { property: p, admin, roles, unitIds } = await propertyAccess(pool, businessId, propertyId, user, role);
  const unit = body?.unit_id ? uuid(body.unit_id, 'unit_id') : null;
  const reqId = body?.request_id ? uuid(body.request_id, 'request_id') : null;
  // B-12 (D-2190): unit and linked request must belong to this property.
  if (unit) { const { rows } = await pool.query('SELECT 1 FROM property_portfolio_units WHERE id=$1 AND property_id=$2', [unit, p.id]); if (!rows.length) fail(404, 'not_found'); }
  if (reqId) { const { rows } = await pool.query('SELECT 1 FROM property_maintenance_requests WHERE id=$1 AND business_id=$2 AND property_id=$3', [reqId, businessId, p.id]); if (!rows.length) fail(404, 'not_found'); }
  const scopeUnits = unitContactScope(admin, roles, unitIds);
  if (scopeUnits && (!unit || !scopeUnits.includes(String(unit)))) fail(403, 'unit_contact_scope');
  const severity = oneOf(body?.severity, ['minor', 'major', 'critical'], 'severity', 'major');
  // B-12 (D-2190): an assignee must be the business owner or a live team
  // member of this business, never an arbitrary user id.
  const assignedTo = body?.assigned_to ? await assigneeId(pool, body.assigned_to, businessId) : null;
  const { rows: [i] } = await pool.query(`INSERT INTO property_incidents(business_id, property_id, unit_id, request_id, title, severity, relocation_note, relocation_until, follow_up_on, category, assigned_to, created_by)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`, [businessId, p.id, unit, reqId, text(body?.title, 160), severity, text(body?.relocation_note, 2000, { required: false }), day(body?.relocation_until, 'relocation_until'), day(body?.follow_up_on, 'follow_up_on'), text(body?.category, 80, { required: false }), assignedTo, user]);
  if (severity === 'critical') {
    const owner = (await ownerOf(pool, businessId)).user_id;
    for (const t of [...new Set([...(await propertyPeople(pool, p.id)), owner].map(String))].filter(x => x !== String(user))) await notify(t, 'property_emergency', { title: i.title }, `property_incident:${i.id}`, `/business/${businessId}/workspace/maintenance`); // Dec 2 B1 (S9): was /workspace?tab=properties&property=
  }
  return i;
}
async function incidentFor(db, businessId, incidentId, user, role) {
  const { rows: [i] } = await db.query('SELECT * FROM property_incidents WHERE id::text=$1 AND business_id=$2', [String(incidentId), businessId]);
  if (!i) fail(404, 'not_found');
  const access = await propertyAccess(db, businessId, i.property_id, user, role);
  // B-12 (D-2190): unit-contact-only callers reach only their units'
  // incidents (update, share, evidence, case folder).
  const scopeUnits = unitContactScope(access.admin, access.roles, access.unitIds);
  if (scopeUnits && (!i.unit_id || !scopeUnits.includes(String(i.unit_id)))) fail(404, 'not_found');
  return i;
}
async function updateIncident(businessId, incidentId, user, role, body) {
  const i = await incidentFor(pool, businessId, incidentId, user, role);
  const b = body || {}; const f = {};
  if (b.relocation_note !== undefined) f.relocation_note = text(b.relocation_note, 2000, { required: false });
  if (b.relocation_until !== undefined) f.relocation_until = day(b.relocation_until, 'relocation_until');
  if (b.follow_up_on !== undefined) { f.follow_up_on = day(b.follow_up_on, 'follow_up_on'); f.follow_up_done_at = null; }
  if (b.category !== undefined) f.category = text(b.category, 80, { required: false });
  if (b.assigned_to !== undefined) f.assigned_to = b.assigned_to === null ? null : await assigneeId(pool, b.assigned_to, businessId);
  if (b.owner_summary !== undefined) f.owner_summary = text(b.owner_summary, 4000, { required: false });
  if (b.follow_up_done) f.follow_up_done_at = new Date().toISOString();
  if (b.status !== undefined) { f.status = oneOf(b.status, ['open', 'resolved'], 'status'); f.resolved_at = f.status === 'resolved' ? new Date().toISOString() : null; }
  const k = Object.keys(f); if (!k.length) invalid();
  const { rows: [out] } = await pool.query(`UPDATE property_incidents SET ${k.map((x, n) => `${x}=$${n + 2}`).join(',')} WHERE id=$1 RETURNING *`, [i.id, ...k.map(x => f[x])]);
  return out;
}
async function addEvidence(businessId, incidentId, user, role, body) {
  const i = await incidentFor(pool, businessId, incidentId, user, role);
  const link = text(body?.url, 1000);
  if (!/^https:\/\//i.test(link)) invalid('url');
  if (i.evidence.length >= 50) fail(409, 'evidence_limit');
  const item = { url: link, label: text(body?.label, 160, { required: false }), kind: oneOf(body?.kind, ['photo', 'document', 'video', 'other'], 'kind', 'photo'), added_by: user, added_at: new Date().toISOString() };
  const { rows: [out] } = await pool.query(`UPDATE property_incidents SET evidence = evidence || $2::jsonb WHERE id=$1 RETURNING *`, [i.id, JSON.stringify([item])]);
  return out;
}
async function shareWithOwner(businessId, incidentId, user, role) {
  const i = await incidentFor(pool, businessId, incidentId, user, role);
  if (!i.owner_summary) fail(409, 'owner_summary_required');
  const p = await property(pool, businessId, i.property_id);
  if (!p.owner_user_id) fail(409, 'property_owner_not_linked');
  const { rows: [out] } = await pool.query('UPDATE property_incidents SET owner_shared_at=NOW() WHERE id=$1 RETURNING *', [i.id]);
  await notify(p.owner_user_id, 'property_incident_summary', { property: p.label, title: i.title }, `property_incident_summary:${i.id}:${out.owner_shared_at.getTime?.() || Date.now()}`, '/my-properties');
  return out;
}
async function ownerIncidents(user) {
  const { rows } = await pool.query(`SELECT i.id, i.title, i.severity, i.status, i.category, i.assigned_to, i.owner_summary, i.owner_shared_at, i.relocation_until, i.follow_up_on, i.resolved_at, p.label AS property, b.business_name,
      NULLIF(TRIM(CONCAT(au.first_name,' ',au.last_name)),'') AS assignee_name,
      jsonb_array_length(i.evidence) AS evidence_count
    FROM property_incidents i JOIN properties p ON p.id=i.property_id JOIN businesses b ON b.id=i.business_id LEFT JOIN users au ON au.id=i.assigned_to WHERE p.owner_user_id=$1 AND i.owner_shared_at IS NOT NULL ORDER BY i.owner_shared_at DESC LIMIT 100`, [user]);
  return { incidents: rows };
}
// 344 case evidence folder: one incident bundled with the linked request's
// event trail + intake photos, the incident's own evidence items, and the
// property's filed compliance documents, so the whole case reads in one
// place instead of across four surfaces. No new entity: the incident IS
// the case; this read is the folder.
async function caseFolder(businessId, incidentId, user, role) {
  const i = await incidentFor(pool, businessId, incidentId, user, role);
  let req = null; let events = [];
  if (i.request_id) {
    ({ rows: [req] } = await pool.query('SELECT id, title, status, urgency, property_label, unit_label, photo_urls FROM property_maintenance_requests WHERE id=$1', [i.request_id]));
    if (req) {
      ({ rows: events } = await pool.query(`SELECT e.id, e.event_type, e.note, e.created_at,
          NULLIF(TRIM(CONCAT(u.first_name,' ',u.last_name)),'') AS actor_name
        FROM property_maintenance_request_events e LEFT JOIN users u ON u.id=e.actor_id
        WHERE e.request_id=$1 ORDER BY e.id`, [req.id]));
    }
  }
  // Review follow-up (D-2190): a unit-contact-only caller sees only
  // documents of their own units in the case folder.
  const folderAccess = await propertyAccess(pool, businessId, i.property_id, user, role);
  const folderUnits = unitContactScope(folderAccess.admin, folderAccess.roles, folderAccess.unitIds);
  const { rows: documents } = await pool.query(`SELECT c.id, c.title, c.record_type, c.document_url, c.due_date, u.unit_label
    FROM property_compliance_records c JOIN property_portfolio_units u ON u.id=c.unit_id
    WHERE c.business_id=$1 AND u.property_id=$2 AND c.document_url IS NOT NULL
      AND ($3::uuid[] IS NULL OR c.unit_id = ANY($3::uuid[]))
    ORDER BY c.due_date DESC NULLS LAST LIMIT 20`, [businessId, i.property_id, folderUnits]);
  return { incident: i, request: req ? { ...req, events } : null, evidence: i.evidence || [], documents };
}
// D-1848: lapse sweep for the stored entry boolean. A request whose
// entry record no longer authorizes a visit (consent denied or never
// granted, no window selected, or the selected window ended) must not
// keep permission_to_enter=TRUE. Rows with no entry record are untouched:
// an intake-checkbox grant with no entry record yet has no window to
// lapse against, and the derived rule takes over once staff records one.
// Runs inside the 15-minute SLA-breach job; returns the cleared count.
async function clearLapsedEntryPermissions(dbClient) {
  const db = dbClient || pool;
  const { rows } = await db.query(`UPDATE property_maintenance_requests r SET permission_to_enter=FALSE, updated_at=NOW()
    WHERE r.permission_to_enter AND EXISTS (SELECT 1 FROM property_entry_records e WHERE e.request_id=r.id
      AND (e.consent IS DISTINCT FROM 'granted' OR e.selected_end IS NULL OR e.selected_end <= NOW())) RETURNING 1`);
  return { cleared: rows.length };
}
module.exports = { TRADES, duplicates, linkDuplicate, requestApproval, approvalInbox, approvalEvents, decideApproval, vendors, createVendor, updateVendor, addQuote, quotes, selectQuote, issueWorkOrder, closeWorkOrder, workOrders,
  getEntry, saveEntry, notifyOccupant, occupantEntry, selectWindow, keys, addKey, keyAction, routeEmergency, routeEmergencyCore, autoRouteEmergency, clearLapsedEntryPermissions, incidents, createIncident, updateIncident, addEvidence, shareWithOwner, ownerIncidents, caseFolder };
