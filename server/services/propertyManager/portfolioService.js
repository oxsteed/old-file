'use strict';
const {userContactRead:contactRead}=require('../../security/userContactRead');


// Group 7 items 301-310 (portfolio, delegation) and 346-350 (transfer).
const memberWage = require('../../security/businessMemberWage');
const pool = require('../../db');
const logger = require('../../utils/logger');
const { insertVendorRow, vendorLicenseForTransfer, vendorLicenseForDisplay, serializeVendor, vendorReadProjection, transferLicenseProjection } = require('../../security/propertyVendorIdentity');
const { maskEmail } = require('../../utils/directQuote');
const { withTransaction } = require('../../utils/transaction');
const { fail, invalid, text, uuid, isoDate, notify, ownerOf } = require('../businessOwner/common');
const { canReadBusinessFinance } = require('../../utils/businessOwnership');
const { csvCell: sharedCsvCell } = require('../../utils/csv');
const { deliverOccupantNotice } = require('../../utils/propertyOccupantNotice');
const { ACTIVE_ASSIGNMENT, cents, oneOf, property, propertyAccess } = require('./access');

const TYPES = ['single_family', 'multi_family', 'condo', 'commercial', 'mixed_use', 'other'];
const AREA_KINDS = ['lobby', 'laundry', 'parking', 'grounds', 'roof', 'mechanical', 'amenity', 'other'];
const ROLES = ['manager', 'building_staff', 'coverage', 'unit_contact'];
const OPEN_REQ = `status NOT IN ('completed','cancelled','rejected')`;
const url = (b) => `/business/${b}/workspace/maintenance`; // Dec 2 B1 (S9): was /workspace?tab=properties; the tab is 'maintenance' and it reads no property param
// F-A6/B-6 (2026-12-12 audit): budget, reserve and the approval
// threshold are finance data. Reads null them for callers without
// finance read, mirroring the profile history cost strip (D-1821).
const FINANCE_FIELDS = ['monthly_budget_cents', 'reserve_target_cents', 'reserve_balance_cents', 'approval_threshold_cents'];
const stripFinance = (row) => { const out = { ...row }; for (const k of FINANCE_FIELDS) if (k in out) out[k] = null; return out; };
// B-5: expire the pending business-member invite behind each ended
// assignment, unless another live assignment still depends on that
// invite (the endAssignment pattern, shared by archive, transfer and
// revoke so an invitee cannot join after their grant is gone).
async function expireInvitesForEnded(db, businessId, endedRows) {
  let expired = 0; const seen = new Set();
  for (const a of endedRows || []) {
    if (!a.invite_email && !a.user_id) continue;
    const key = `${(a.invite_email || '').toLowerCase()}|${a.user_id || ''}`;
    if (seen.has(key)) continue; seen.add(key);
    const { rows: deps } = await db.query(`SELECT 1 FROM property_staff_assignments WHERE business_id=$1 AND status IN ('active','invited')
      AND ((invite_email IS NOT NULL AND $2::text IS NOT NULL AND LOWER(invite_email)=LOWER($2)) OR (user_id IS NOT NULL AND $3::uuid IS NOT NULL AND user_id=$3)) LIMIT 1`,
      [businessId, a.invite_email, a.user_id]);
    if (deps.length) continue;
    const { rows } = await db.query(`UPDATE business_members SET status='expired' WHERE business_id=$1 AND status='pending'
      AND ((invite_email IS NOT NULL AND $2::text IS NOT NULL AND LOWER(invite_email)=LOWER($2)) OR (member_id IS NOT NULL AND $3::uuid IS NOT NULL AND member_id=$3)) RETURNING id`,
      [businessId, a.invite_email, a.user_id]);
    expired += rows.length;
  }
  return expired;
}
// F-A1: only the business owner may name or change the property owner
// (the approver). A manager naming themselves would self-approve spend.
async function assertOwnerOnlyOwnerChange(db, businessId, actor, role) {
  if (role === 'owner') return;
  if (actor) {
    const { rows: [biz] } = await db.query('SELECT user_id FROM businesses WHERE id=$1', [businessId]);
    if (biz && String(biz.user_id) === String(actor)) return;
  }
  fail(403, 'owner_user_id_owner_only');
}

// G7R-A1 (D-2181): the approval threshold is the spend gate itself, so
// only the business owner may change it. A manager who cannot appoint
// the approver could otherwise raise the threshold and approve any spend
// without the owner. Same owner test as assertOwnerOnlyOwnerChange.
async function assertOwnerOnlyThresholdChange(db, businessId, actor, role) {
  if (role === 'owner') return;
  if (actor) {
    const { rows: [biz] } = await db.query('SELECT user_id FROM businesses WHERE id=$1', [businessId]);
    if (biz && String(biz.user_id) === String(actor)) return;
  }
  fail(403, 'approval_threshold_owner_only');
}
async function isBusinessOwner(db, businessId, actor, role) {
  if (role === 'owner') return true;
  if (!actor) return false;
  const { rows: [biz] } = await db.query('SELECT user_id FROM businesses WHERE id=$1', [businessId]);
  return Boolean(biz && String(biz.user_id) === String(actor));
}

// 301 portfolio dashboard (admins see all; assigned staff see their properties)
async function portfolio(businessId, user, role, { archived = false } = {}) {
  const admin = ['owner', 'manager'].includes(role);
  const { rows } = await pool.query(`SELECT p.id, p.label, p.address, p.address_city, p.property_type, p.status, p.archived_at, p.owner_name,
      p.monthly_budget_cents, p.reserve_target_cents, p.reserve_balance_cents,
      (SELECT COUNT(*)::int FROM property_portfolio_units u WHERE u.property_id=p.id) AS units,
      (SELECT COUNT(*)::int FROM property_portfolio_units u WHERE u.property_id=p.id AND u.occupancy_status='vacant') AS vacant,
      (SELECT COUNT(*)::int FROM property_portfolio_units u WHERE u.property_id=p.id AND u.occupancy_status='turnover') AS turnover,
      (SELECT COUNT(*)::int FROM property_maintenance_requests r WHERE r.property_id=p.id AND r.${OPEN_REQ}) AS open_requests,
      (SELECT COUNT(*)::int FROM property_maintenance_requests r WHERE r.property_id=p.id AND r.${OPEN_REQ} AND r.urgency IN ('emergency','urgent')) AS urgent_requests,
      (SELECT COUNT(*)::int FROM property_maintenance_requests r WHERE r.property_id=p.id AND r.approval_status='pending') AS pending_approvals,
      (SELECT COUNT(*)::int FROM property_maintenance_schedules s WHERE s.property_id=p.id AND s.active AND s.next_due_on < CURRENT_DATE) AS overdue_maintenance,
      (SELECT COUNT(*)::int FROM property_incidents i WHERE i.property_id=p.id AND i.status='open') AS open_incidents,
      (SELECT string_agg(DISTINCT COALESCE(NULLIF(TRIM(CONCAT(us.first_name,' ',us.last_name)),''),'?'), ', ') FROM property_staff_assignments a JOIN users us ON us.id=a.user_id
         WHERE a.property_id=p.id AND a.role='manager' AND ${ACTIVE_ASSIGNMENT}) AS managers
    FROM properties p WHERE p.business_id=$1 AND p.status = $2
      AND ($3::boolean OR EXISTS (SELECT 1 FROM property_staff_assignments a WHERE a.property_id=p.id AND a.business_id=p.business_id AND a.user_id=$4 AND ${ACTIVE_ASSIGNMENT}))
    ORDER BY p.label`, [businessId, archived ? 'archived' : 'active', admin, user]);
  const totals = rows.reduce((t, r) => { for (const k of ['units', 'vacant', 'open_requests', 'urgent_requests', 'pending_approvals', 'overdue_maintenance', 'open_incidents']) t[k] = (t[k] || 0) + r[k]; return t; }, { properties: rows.length });
  const canReadFinance = await canReadBusinessFinance(user, businessId);
  return { properties: canReadFinance ? rows : rows.map(stripFinance), totals, can_manage: admin };
}
function profileFields(body, partial) {
  const out = {};
  if (!partial || body.label !== undefined) out.label = text(body.label, 160);
  if (body.address !== undefined) out.address = text(body.address, 300, { required: false });
  if (body.address_city !== undefined) out.address_city = text(body.address_city, 120, { required: false });
  if (body.address_state !== undefined) out.address_state = text(body.address_state, 60, { required: false });
  if (body.address_zip !== undefined) out.address_zip = text(body.address_zip, 20, { required: false });
  if (body.property_type !== undefined) out.property_type = oneOf(body.property_type, TYPES, 'property_type', null);
  if (body.owner_name !== undefined) out.owner_name = text(body.owner_name, 160, { required: false });
  if (body.notes !== undefined) out.notes = text(body.notes, 4000, { required: false });
  // F-A1: a null threshold disables the spending approval gate, so it
  // is rejected outright; budget and reserve target may still clear.
  if (body.approval_threshold_cents !== undefined) {
    if (body.approval_threshold_cents == null || body.approval_threshold_cents === '') invalid('approval_threshold_cents');
    out.approval_threshold_cents = cents(body.approval_threshold_cents, 'approval_threshold_cents', { required: true });
  }
  for (const k of ['monthly_budget_cents', 'reserve_target_cents']) if (body[k] !== undefined) out[k] = cents(body[k], k);
  if (body.owner_user_id !== undefined) out.owner_user_id = body.owner_user_id ? uuid(body.owner_user_id, 'owner_user_id') : null;
  return out;
}
async function createProperty(businessId, user, body, role = null) {
  const f = profileFields(body || {}, false);
  if (f.owner_user_id) await assertOwnerOnlyOwnerChange(pool, businessId, user, role);
  // G7R-A1 (D-2181): a manager creating a property may leave the
  // threshold at its $0 default, but setting any other value is an
  // owner decision, like naming the approver.
  if ('approval_threshold_cents' in f && Number(f.approval_threshold_cents) !== 0) {
    await assertOwnerOnlyThresholdChange(pool, businessId, user, role);
  }
  // D-1850: the free balance edit is gone (updateProperty can no longer
  // set reserve_balance_cents), but creating a property may still carry an
  // initial balance: it is recorded as one opening contribution with
  // reason opening_balance, in the same transaction as the insert.
  const openingBalance = cents(body?.reserve_balance_cents, 'reserve_balance_cents');
  // G6-17 (Batch G, D-500): same duplicate-label guard as the legacy
  // createProperty — no duplicate active label in the business.
  const { rows: dup } = await pool.query('SELECT 1 FROM properties WHERE business_id=$1 AND archived_at IS NULL AND LOWER(label)=LOWER($2) LIMIT 1', [businessId, f.label]);
  if (dup.length) fail(409, 'duplicate_property');
  return withTransaction(pool, async db => {
    const keys = Object.keys(f);
    const { rows: [p] } = await db.query(`INSERT INTO properties(business_id, created_by, ${keys.join(',')}) VALUES($1,$2,${keys.map((_, i) => `$${i + 3}`).join(',')}) RETURNING *`, [businessId, user, ...keys.map(k => f[k])]);
    if (openingBalance) {
      await db.query(`INSERT INTO property_reserve_movements(property_id, direction, amount_cents, reason, actor_id) VALUES($1,'contribution',$2,'opening_balance',$3)`, [p.id, openingBalance, user]);
      await db.query('UPDATE properties SET reserve_balance_cents=$2 WHERE id=$1', [p.id, openingBalance]);
      p.reserve_balance_cents = openingBalance;
    }
    return p;
  });
}
async function updateProperty(businessId, propertyId, body, actor = null, role = null) {
  const f = profileFields(body || {}, true);
  const keys = Object.keys(f);
  if (!keys.length) invalid();
  const current = await property(pool, businessId, propertyId);
  // F-A1: changing the approver is owner-only. Resending the current
  // value is not a change. With no actor supplied this fails closed;
  // the route must pass the caller (see coordinator wiring note).
  if ('owner_user_id' in f && String(f.owner_user_id || '') !== String(current.owner_user_id || '')) {
    await assertOwnerOnlyOwnerChange(pool, businessId, actor, role);
  }
  if (f.owner_user_id) { const { rows } = await pool.query('SELECT 1 FROM users WHERE id=$1', [f.owner_user_id]); if (!rows.length) invalid('owner_user_id'); }
  // G7R-A1 (D-2181): changing the threshold is owner-only. Resending the
  // stored value is not a change, so a manager saving the profile form
  // unchanged still succeeds. Missing actor fails closed.
  // Review follow-up: the stored threshold is read under a row lock inside
  // the same transaction as the write, and compared with the value the
  // caller sent. A manager whose form still holds the old value cannot
  // write it back after the owner changed it; that resend is refused
  // (409 approval_threshold_changed) instead of silently reverting.
  const sendsThreshold = 'approval_threshold_cents' in f;
  const preRead = sendsThreshold ? Number(current.approval_threshold_cents ?? 0) : null;
  return withTransaction(pool, async db => {
    let thresholdChanged = false;
    let lockedThreshold = null;
    if (sendsThreshold) {
      const { rows: [locked] } = await db.query('SELECT approval_threshold_cents FROM properties WHERE id=$1 AND business_id=$2 FOR UPDATE', [propertyId, businessId]);
      if (!locked) fail(404, 'not_found');
      lockedThreshold = locked.approval_threshold_cents;
      const lockedNum = Number(lockedThreshold ?? 0);
      const sent = Number(f.approval_threshold_cents);
      thresholdChanged = sent !== lockedNum;
      if (thresholdChanged) {
        const isOwner = await isBusinessOwner(db, businessId, actor, role);
        if (!isOwner) {
          if (sent === preRead) fail(409, 'approval_threshold_changed');
          await assertOwnerOnlyThresholdChange(db, businessId, actor, role);
        }
      }
    }
    const { rows: [p] } = await db.query(`UPDATE properties SET ${keys.map((k, i) => `${k}=$${i + 3}`).join(',')}, updated_at=NOW() WHERE id=$1 AND business_id=$2 RETURNING *`, [propertyId, businessId, ...keys.map(k => f[k])]);
    if (thresholdChanged) {
      // Audit the gate change in the same transaction as the change.
      await db.query(`INSERT INTO business_audit_log(business_id, actor_user_id, actor_role, action, target_type, target_id, before_state, after_state)
        VALUES($1,$2,$3,'property.approval_threshold.changed','property',$4,$5,$6)`,
        [businessId, actor, role, String(propertyId), JSON.stringify({ approval_threshold_cents: lockedThreshold }), JSON.stringify({ approval_threshold_cents: p.approval_threshold_cents })]);
    }
    return p;
  });
}
// 302-305 profile with units, common areas, history
async function profile(businessId, propertyId, user, role, query = {}) {
  const { property: p, admin, roles, unitIds } = await propertyAccess(pool, businessId, propertyId, user, role);
  // G6-8 (slice E): history pages; default page size preserved at 100.
  const historyLimit = Math.min(Math.max(Number(query.history_limit) || 100, 1), 100);
  const historyOffset = Math.max(Number(query.history_offset) || 0, 0);
  // F-A8: unit-contact scope applies in SQL before LIMIT/OFFSET and to
  // the count, so pages are full and the total never reveals other
  // units' volume. unitIds come from the caller's own assignments.
  const unitOnly = !admin && roles.length > 0 && roles.every(r => r === 'unit_contact');
  const unitIdList = [...new Set((unitIds || []).map(String))];
  const [units, areas, assignments, historyRows, historyTotal] = await Promise.all([
    pool.query(`SELECT id, unit_label, property_type, occupancy_status, contact_name, contact_phone, contact_email, access_summary, priority_tier FROM property_portfolio_units WHERE property_id=$1 ORDER BY unit_label`, [p.id]),
    pool.query('SELECT id, name, kind, access_notes, archived_at FROM property_common_areas WHERE property_id=$1 AND archived_at IS NULL ORDER BY name', [p.id]),
    pool.query(`SELECT a.id, a.role, a.unit_id, a.user_id, a.contact_name, a.contact_email, a.contact_phone, a.status, a.invite_email, a.starts_at, a.ends_at, a.reviewed_at,
        NULLIF(TRIM(CONCAT(us.first_name,' ',us.last_name)),'') AS user_name FROM property_staff_assignments a LEFT JOIN users us ON us.id=a.user_id
        WHERE a.property_id=$1 AND a.business_id=$3 AND ((a.status='active' AND a.starts_at <= NOW() AND (a.ends_at IS NULL OR a.ends_at > NOW())) OR (a.status='invited' AND $2::boolean)) ORDER BY a.role, a.created_at`, [p.id, admin, businessId]),
    unitOnly
      ? pool.query(`SELECT id, title, status, urgency, issue_category, unit_id, unit_label, created_at, status_updated_at, actual_cost FROM property_maintenance_requests WHERE property_id=$1 AND unit_id = ANY($4::uuid[]) ORDER BY created_at DESC LIMIT $2 OFFSET $3`, [p.id, historyLimit, historyOffset, unitIdList])
      : pool.query(`SELECT id, title, status, urgency, issue_category, unit_id, unit_label, created_at, status_updated_at, actual_cost FROM property_maintenance_requests WHERE property_id=$1 ORDER BY created_at DESC LIMIT $2 OFFSET $3`, [p.id, historyLimit, historyOffset]),
    unitOnly
      ? pool.query(`SELECT COUNT(*)::int n FROM property_maintenance_requests WHERE property_id=$1 AND unit_id = ANY($2::uuid[])`, [p.id, unitIdList])
      : pool.query(`SELECT COUNT(*)::int n FROM property_maintenance_requests WHERE property_id=$1`, [p.id]),
  ]);
  // D-1843: a unit-contact-only caller sees only their units; their
  // history is already unit-scoped in SQL above (F-A8).
  const unitSet = new Set(unitIdList);
  const visibleUnits = unitOnly ? units.rows.filter(u => unitSet.has(String(u.id))) : units.rows;
  const visibleHistory = historyRows.rows;
  // G6-R42 (D-1821): actual_cost is finance data. A reader without
  // finance read sees the history with the cost nulled — the panel already
  // renders a null cost as a dash — mirroring the legacy list strip.
  // D-1885 (integration fix): the finance check used to be
  // `admin || canReadBusinessFinance`, but propertyAccess admin means
  // owner-or-manager role, so every manager saw costs even with all
  // three finance-read codes denied. Finance reads are code-gated, not
  // role-gated: canReadBusinessFinance alone already returns true for
  // the owner and for members whose effective set holds a finance-read
  // code, and false for a manager with the codes denied.
  const canReadFinance = await canReadBusinessFinance(user, businessId);
  const history = canReadFinance ? visibleHistory : visibleHistory.map(r => ({ ...r, actual_cost: null }));
  // F-A6/F-A1: the full property row carried budget, reserve, the
  // approval threshold and the approver id to any assigned staff.
  // Finance fields need finance read; the approver id is admin-only.
  const visibleProperty = { ...(canReadFinance ? p : stripFinance(p)), ...(admin ? {} : { owner_user_id: null }) };
  // G7R-A1 (D-2181): the console shows the threshold field editable only
  // to the business owner; the server guard above is authoritative.
  const canSetApprovalThreshold = admin ? await isBusinessOwner(pool, businessId, user, role) : false;
  // G7R-A9 (D-2195): a unit-contact-only caller does not see common-area
  // access notes, and non-admin staff see assignment rows without other
  // people's contact details or invite emails.
  const visibleAreas = unitOnly ? areas.rows.map(a => ({ ...a, access_notes: null })) : areas.rows;
  const visibleAssignments = admin
    ? assignments.rows
    : assignments.rows.filter(a => a.role !== 'unit_contact' || a.user_id === user).map(a => (a.user_id === user ? a : { ...a, contact_name: null, contact_email: null, contact_phone: null, invite_email: null }));
  return { property: visibleProperty, can_manage: admin, can_set_approval_threshold: canSetApprovalThreshold, my_roles: roles, units: visibleUnits, common_areas: visibleAreas, assignments: visibleAssignments, history, history_total: historyTotal.rows[0].n, history_limit: historyLimit, history_offset: historyOffset };
}
async function archive(businessId, propertyId, user, body) {
  const reason = text(body?.reason, 500, { required: false });
  return withTransaction(pool, async db => {
    const p = await property(db, businessId, propertyId, { lock: true });
    if (p.status === 'archived') fail(409, 'already_archived');
    const { rows: [open] } = await db.query(`SELECT COUNT(*)::int n FROM property_maintenance_requests WHERE property_id=$1 AND ${OPEN_REQ}`, [p.id]);
    if (open.n && !body?.force) fail(409, 'property_has_open_requests');
    // B-2/B-5: invited rows end too (distinct reason, so reinstate
    // never activates a never-accepted invite) and their pending
    // member invites expire with them.
    const { rows: ended } = await db.query(`UPDATE property_staff_assignments SET status='ended', ended_at=NOW(), ended_by=$2, end_reason=CASE WHEN status='invited' THEN 'archived_invited' ELSE 'archived' END WHERE property_id=$1 AND status IN ('active','invited') RETURNING invite_email, user_id`, [p.id, user]);
    const invitesExpired = await expireInvitesForEnded(db, businessId, ended);
    const { rows: [out] } = await db.query(`UPDATE properties SET status='archived', archived_at=NOW(), archived_reason=$2, updated_at=NOW() WHERE id=$1 RETURNING *`, [p.id, reason]);
    // G6-R54 (slice E, D-1873): the force path reports how many open
    // requests it strands, so the console can confirm with the count.
    return { ...out, open_requests: open.n, assignments_ended: ended.length, invites_expired: invitesExpired };
  });
}
async function restore(businessId, propertyId) {
  const p = await property(pool, businessId, propertyId);
  if (p.status !== 'archived') fail(409, 'not_archived');
  const { rows: [out] } = await pool.query(`UPDATE properties SET status='active', archived_at=NULL, updated_at=NOW() WHERE id=$1 RETURNING *`, [p.id]);
  // G6-R54 (slice E, D-1873): report how many assignments the archive ended
  // so the console can offer to reinstate them.
  const { rows: [ended] } = await pool.query(`SELECT COUNT(*)::int n FROM property_staff_assignments WHERE property_id=$1 AND status='ended' AND end_reason='archived'`, [p.id]);
  return { ...out, ended_assignments: ended.n };
}
// G6-R54 (slice E, D-1873): reactivate exactly the assignments the archive
// ended. Rows ended for any other reason are untouched.
async function reinstateAssignments(businessId, propertyId, actor) {
  const p = await property(pool, businessId, propertyId);
  if (p.status !== 'active') fail(409, 'property_archived');
  const { rows } = await pool.query(`UPDATE property_staff_assignments SET status='active', ended_at=NULL, ended_by=NULL, end_reason=NULL, reviewed_at=NOW(), reviewed_by=$3 WHERE property_id=$1 AND status='ended' AND end_reason='archived' RETURNING id, user_id, role`, [p.id, businessId, actor]);
  return { reinstated: rows.length, assignments: rows };
}
// 302 (Batch F): hard delete, fail closed. Only when no live (open)
// maintenance request names the property; the archive step stays the
// lifecycle (D-241) and delete is the cleanup after it. FKs decide the
// rest: requests/jobs/units keep their rows with property_id nulled,
// common areas, assignments, schedules, keys and incidents cascade.
async function deleteProperty(businessId, propertyId) {
  return withTransaction(pool, async db => {
    const p = await property(db, businessId, propertyId, { lock: true });
    const { rows: [open] } = await db.query(`SELECT COUNT(*)::int n FROM property_maintenance_requests WHERE property_id=$1 AND ${OPEN_REQ}`, [p.id]);
    if (open.n) fail(409, 'property_has_live_requests');
    await db.query('DELETE FROM properties WHERE id=$1', [p.id]);
    return { deleted: true, id: p.id };
  });
}
// 303 attach an existing unit or create a new one under the property
async function addUnit(businessId, propertyId, body) {
  const p = await property(pool, businessId, propertyId);
  if (body?.unit_id) {
    const { rows: [u] } = await pool.query('UPDATE property_portfolio_units SET property_id=$1, property_label=$2, updated_at=NOW() WHERE id::text=$3 AND business_id=$4 RETURNING *', [p.id, p.label, String(body.unit_id), businessId]);
    if (!u) fail(404, 'not_found');
    return u;
  }
  const label = text(body?.unit_label, 120);
  const occ = oneOf(body?.occupancy_status, ['occupied', 'vacant', 'turnover', 'owner_hold'], 'occupancy_status', 'vacant');
  // 309 (Batch F): a unit contact email that is present must be shaped like
  // an email; the contact account/scope leg stays partial (coordinator
  // decision, Emile §4 #1). Same rule as the ops-tab unit leg.
  const contactEmail = text(body.contact_email, 255, { required: false });
  if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) invalid('contact_email');
  const { rows: [u] } = await pool.query(`INSERT INTO property_portfolio_units(business_id, property_id, property_label, unit_label, occupancy_status, contact_name, contact_phone, contact_email, access_summary)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`, [businessId, p.id, p.label, label, occ, text(body.contact_name, 160, { required: false }), text(body.contact_phone, 40, { required: false }), contactEmail, text(body.access_summary, 2000, { required: false })]);
  return u;
}
async function addArea(businessId, propertyId, body) {
  const p = await property(pool, businessId, propertyId);
  const { rows: [a] } = await pool.query('INSERT INTO property_common_areas(business_id, property_id, name, kind, access_notes) VALUES($1,$2,$3,$4,$5) RETURNING *',
    [businessId, p.id, text(body?.name, 120), oneOf(body?.kind, AREA_KINDS, 'kind', 'other'), text(body?.access_notes, 2000, { required: false })]);
  return a;
}
async function archiveArea(businessId, areaId) {
  const { rows: [a] } = await pool.query('UPDATE property_common_areas SET archived_at=NOW() WHERE id::text=$1 AND business_id=$2 AND archived_at IS NULL RETURNING id', [String(areaId), businessId]);
  if (!a) fail(404, 'not_found');
  return { archived: true };
}
// 306-309 delegate by site
async function assign(businessId, propertyId, actor, body) {
  const role = oneOf(body?.role, ROLES, 'role');
  const p = await property(pool, businessId, propertyId);
  if (p.status !== 'active') fail(409, 'property_archived');
  let userId = null; let unitId = null; let inviteEmail = null;
  if (body.user_id) {
    userId = uuid(body.user_id, 'user_id');
    const { rows } = await pool.query(`SELECT 1 FROM business_members WHERE business_id=$1 AND member_id=$2 AND status='active' AND (access_valid_until IS NULL OR access_valid_until > NOW())`, [businessId, userId]);
    if (!rows.length) fail(409, 'not_a_team_member');
  } else if (body.invite_email) {
    // 306 (D-931) + 309 (D-932): invite by email instead of assigning a
    // member directly. The invite mints a member invite + a pending
    // assignment; see inviteAssignment.
    inviteEmail = text(body.invite_email, 255);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(inviteEmail)) invalid('invite_email');
    inviteEmail = inviteEmail.toLowerCase();
  } else if (role !== 'unit_contact') invalid('user_id');
  if (role === 'unit_contact') {
    unitId = uuid(body.unit_id, 'unit_id');
    const { rows } = await pool.query('SELECT 1 FROM property_portfolio_units WHERE id=$1 AND property_id=$2', [unitId, p.id]);
    if (!rows.length) fail(404, 'not_found');
  }
  // An invited row needs a name or an email (widened table CHECK); a
  // contact-only unit_contact still needs the name.
  const contactName = userId ? null : text(body.contact_name, 160, { required: !inviteEmail });
  const contactEmail = text(body.contact_email, 255, { required: false });
  if (contactEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) invalid('contact_email');
  const contactPhone = text(body.contact_phone, 40, { required: false });
  const startsAt = body.starts_at ? isoDate(body.starts_at, 'starts_at') : new Date().toISOString();
  const endsAt = body.ends_at ? isoDate(body.ends_at, 'ends_at') : null;
  // An invited coverage row ends with the invite itself, so no explicit
  // ends_at is required on the invite path.
  if (role === 'coverage' && !endsAt && !inviteEmail) invalid('ends_at');
  if (endsAt && endsAt <= startsAt) invalid('ends_at');
  if (inviteEmail) {
    return inviteAssignment(businessId, p, actor, { role, unitId, inviteEmail, contactName, contactEmail, contactPhone, startsAt, endsAt });
  }
  if (userId) {
    // G6-R56 (slice E): the direct path also misses duplicates against
    // invited rows; 'active' alone let the same person be assigned twice.
    const { rows: dup } = await pool.query(`SELECT 1 FROM property_staff_assignments a WHERE a.property_id=$1 AND a.user_id=$2 AND a.role=$3 AND a.status IN ('active','invited') AND (a.ends_at IS NULL OR a.ends_at > NOW())`, [p.id, userId, role]);
    if (dup.length) fail(409, 'already_assigned');
  }
  const { rows: [a] } = await pool.query(`INSERT INTO property_staff_assignments(business_id, property_id, unit_id, user_id, contact_name, contact_email, contact_phone, role, starts_at, ends_at, assigned_by)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`, [businessId, p.id, unitId, userId, contactName, contactEmail, contactPhone, role, startsAt, endsAt, actor]);
  if (userId) await notify(userId, 'property_assigned', { property: p.label }, `property_assigned:${a.id}`, url(businessId));
  return a;
}

// 306 (D-931) + 309 (D-932): invite by email. The invitee gets a
// business-member invite (role employee, D-961) and a pending `invited`
// assignment that activates when they accept; an existing member is
// assigned directly and no invite is minted.
async function inviteAssignment(businessId, p, actor, { role, unitId, inviteEmail, contactName, contactEmail, contactPhone, startsAt, endsAt }) {
  const { row, memberInvite, inviteeId, actorName, businessName } = await withTransaction(pool, async (db) => {
    const lookup=contactRead.emailLookup(inviteEmail,{legacyLower:true});
    const {rows:matches}=await db.query(contactRead.encrypted?`SELECT id,${contactRead.project(['email'])} FROM users WHERE ${lookup.where} AND is_active=TRUE LIMIT 2 FOR SHARE`:`SELECT id FROM users WHERE LOWER(email)=$1 AND is_active=TRUE AND deleted_at IS NULL`,lookup.params);
    if(contactRead.encrypted&&matches.length>1)fail(409,'invite_target_unavailable');
    const found=contactRead.hydrate(matches[0],['email'],{matchedEmail:inviteEmail});
    const inviteeId = found?.id || null;
    const { rows: [biz] } = await db.query('SELECT user_id, business_name FROM businesses WHERE id=$1', [businessId]);
    if (inviteeId) {
      const { rows: mem } = await db.query(
        `SELECT 1 FROM business_members WHERE business_id=$1 AND member_id=$2 AND status='active' AND (access_valid_until IS NULL OR access_valid_until > NOW()) AND (expires_at IS NULL OR expires_at > NOW())`,
        [businessId, inviteeId]);
      if (mem.length) {
        const { rows: dup } = await db.query(
          `SELECT 1 FROM property_staff_assignments a WHERE a.property_id=$1 AND a.user_id=$2 AND a.role=$3 AND a.status='active' AND (a.ends_at IS NULL OR a.ends_at > NOW())`,
          [p.id, inviteeId, role]);
        if (dup.length) fail(409, 'already_assigned');
        const { rows: [a] } = await db.query(
          `INSERT INTO property_staff_assignments(business_id, property_id, unit_id, user_id, contact_name, contact_email, contact_phone, role, starts_at, ends_at, assigned_by)
           VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING *`,
          [businessId, p.id, unitId, inviteeId, null, contactEmail, contactPhone, role, startsAt, endsAt, actor]);
        return { row: a, memberInvite: null, inviteeId, actorName: null, businessName: biz.business_name };
      }
    }
    // Mint (or reuse) the pending member invite, then the pending
    // assignment. The invite is the clock: the assignment ends when it
    // expires. A reused invite past its expiry is refreshed first, so a
    // re-invite after expiry does not mint a stillborn assignment.
    memberWage.mode.preflight();
    const { rows: [inv] } = await db.query(
      `INSERT INTO business_members (business_id, owner_id, member_id, role, invite_email, status, expires_at)
       VALUES ($1,$2,$3,'employee',$4,'pending', NOW() + INTERVAL '14 days')
       ON CONFLICT (business_id, invite_email) WHERE status='pending' DO NOTHING RETURNING *`,
      [businessId, biz.user_id, inviteeId, inviteEmail]);
    if(inv&&memberWage.mode.dualWrite)await memberWage.writeActual(db,inv.id,businessId);
    let memberInvite = inv || (await db.query(
      `SELECT * FROM business_members WHERE business_id=$1 AND invite_email=$2 AND status='pending' ORDER BY invited_at DESC LIMIT 1`,
      [businessId, inviteEmail])).rows[0];
    if(contactRead.encrypted && memberInvite.member_id!=null && String(memberInvite.member_id)!==String(inviteeId))fail(409,'invite_target_unavailable');
    if (memberInvite.expires_at && new Date(memberInvite.expires_at) <= new Date()) {
      const { rows: [refreshed] } = await db.query(
        `UPDATE business_members SET expires_at = NOW() + INTERVAL '14 days' WHERE id=$1 RETURNING *`, [memberInvite.id]);
      memberInvite = refreshed;
    }
    const { rows: dup } = await db.query(
      `SELECT 1 FROM property_staff_assignments a WHERE a.property_id=$1 AND a.role=$2 AND a.status='invited' AND (a.ends_at IS NULL OR a.ends_at > NOW())
         AND ((a.user_id IS NOT NULL AND a.user_id=$3) OR LOWER(a.invite_email)=$4)`,
      [p.id, role, inviteeId, inviteEmail]);
    if (dup.length) fail(409, 'already_assigned');
    const { rows: [a] } = await db.query(
      `INSERT INTO property_staff_assignments(business_id, property_id, unit_id, user_id, contact_name, contact_email, contact_phone, role, status, invite_email, starts_at, ends_at, assigned_by)
       VALUES($1,$2,$3,$4,$5,$6,$7,$8,'invited',$9,$10,$11,$12) RETURNING *`,
      [businessId, p.id, unitId, inviteeId, contactName, contactEmail, contactPhone, role, inviteEmail, startsAt, endsAt && new Date(endsAt) < new Date(memberInvite.expires_at) ? endsAt : memberInvite.expires_at, actor]);
    const { rows: [actorRow] } = await db.query('SELECT first_name FROM users WHERE id=$1', [actor]);
    return { row: a, memberInvite, inviteeId, actorName: actorRow?.first_name || null, businessName: biz.business_name };
  }, 'property_assignment_invite');
  if (memberInvite && inviteeId) {
    await notify(inviteeId, 'member_invite', {
      invite_id: memberInvite.id, business_id: businessId, business_name: businessName, role: 'employee',
      params: { businessName: businessName, role: 'employee' },
    }, `member-invite:${memberInvite.id}`, url(businessId));
  } else if (memberInvite) {
    // No account yet: email the invitation (fire-and-forget, like inviteMember).
    const emailUtils = require('../../utils/email');
    emailUtils.sendBusinessInviteEmail(inviteEmail, {
      businessName, inviterName: actorName, role: 'employee', language: null,
      inviteId: memberInvite.id, jobRole: null,
    }).catch((err) => logger.warn('property invite email failed', { err: err?.message, inviteId: memberInvite.id, email: maskEmail(inviteEmail) })); // Dec 2 B6: never log a full address
  } else if (inviteeId) {
    await notify(inviteeId, 'property_assigned', { property: p.label }, `property_assigned:${row.id}`, url(businessId));
  }
  return row;
}
async function endAssignment(businessId, assignmentId, actor, reason = 'removed') {
  // G6-R48 (slice E, D-1878): ending an assignment also expires the pending
  // business-member invite behind it, unless another live assignment still
  // depends on that invite. The old comment claimed the invite was
  // cancelled; it was not, and the invitee could still accept and join as
  // an employee with business-wide access.
  return withTransaction(pool, async db => {
    const { rows: [a] } = await db.query(`UPDATE property_staff_assignments SET status='ended', ended_at=NOW(), ended_by=$3, end_reason=$4 WHERE id::text=$1 AND business_id=$2 AND status IN ('active','invited') RETURNING *`, [String(assignmentId), businessId, actor, reason]);
    if (!a) fail(404, 'not_found');
    const invitesExpired = await expireInvitesForEnded(db, businessId, [a]);
    return { ...a, invites_expired: invitesExpired };
  });
}
// 310 access review: every active grant with review flags. G6-R6 (slice E):
// invited rows are included and flagged, so a pending grant is reviewed
// instead of invisible until it activates.
async function accessReview(businessId) {
  const { rows } = await pool.query(`SELECT a.id, a.property_id, p.label AS property, a.role, a.user_id, a.contact_name, a.starts_at, a.ends_at, a.reviewed_at, a.status,
      (a.status='invited') AS invited,
      NULLIF(TRIM(CONCAT(us.first_name,' ',us.last_name)),'') AS user_name,
      (a.user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM business_members m WHERE m.business_id=a.business_id AND m.member_id=a.user_id AND m.status='active')) AS member_inactive,
      (a.ends_at IS NOT NULL AND a.ends_at < NOW() + INTERVAL '7 days') AS ending_soon,
      (COALESCE(a.reviewed_at, a.created_at) < NOW() - INTERVAL '90 days') AS review_due,
      (SELECT COUNT(*)::int FROM property_keys k WHERE k.holder_user_id=a.user_id AND k.property_id=a.property_id AND k.status='out') AS keys_out
    FROM property_staff_assignments a JOIN properties p ON p.id=a.property_id LEFT JOIN users us ON us.id=a.user_id
    WHERE a.business_id=$1 AND p.business_id=$1 AND a.status IN ('active','invited') ORDER BY p.label, a.role`, [businessId]);
  return { assignments: rows, flagged: rows.filter(r => r.member_inactive || r.ending_soon || r.review_due).length };
}
async function reviewAssignment(businessId, assignmentId, actor, body) {
  const decision = oneOf(body?.decision, ['keep', 'end'], 'decision');
  if (decision === 'end') return endAssignment(businessId, assignmentId, actor, 'access_review');
  // G6-R6 (slice E): the keep path also stamps invited rows.
  const { rows: [a] } = await pool.query(`UPDATE property_staff_assignments SET reviewed_at=NOW(), reviewed_by=$3 WHERE id::text=$1 AND business_id=$2 AND status IN ('active','invited') RETURNING *`, [String(assignmentId), businessId, actor]);
  if (!a) fail(404, 'not_found');
  return a;
}
// Staff view: my properties
async function mine(businessId, user) {
  // G7R-A9 (D-2195): when the caller's only roles on a property are
  // unit_contact, the open count covers only their units.
  const { rows } = await pool.query(`SELECT p.id, p.label, p.address, array_agg(DISTINCT a.role) AS roles, MIN(a.ends_at) AS ends_at,
      (SELECT COUNT(*)::int FROM property_maintenance_requests r WHERE r.property_id=p.id AND r.${OPEN_REQ}
         AND (bool_or(a.role <> 'unit_contact') OR r.unit_id IN (SELECT a2.unit_id FROM property_staff_assignments a2 WHERE a2.property_id=p.id AND a2.user_id=$2 AND a2.role='unit_contact' AND a2.unit_id IS NOT NULL AND a2.status='active' AND a2.starts_at <= NOW() AND (a2.ends_at IS NULL OR a2.ends_at > NOW())))) AS open_requests
    FROM property_staff_assignments a JOIN properties p ON p.id=a.property_id WHERE a.business_id=$1 AND p.business_id=$1 AND a.user_id=$2 AND ${ACTIVE_ASSIGNMENT} AND p.status='active'
    GROUP BY p.id ORDER BY p.label`, [businessId, user]);
  return { properties: rows };
}
// 346, 348 handover export
async function handoverExport(businessId, propertyId, { canReadFinance = false, userId = null } = {}) {
  const p = await property(pool, businessId, propertyId);
  const finance = canReadFinance || (userId ? !!(await canReadBusinessFinance(userId, businessId)) : false);
  const q = (sql) => pool.query(sql, [p.id]).then(r => r.rows);
  const [units, areas, assignments, open, schedules, keys, incidents, vendors] = await Promise.all([
    q('SELECT unit_label, occupancy_status, contact_name, contact_phone, contact_email, access_summary FROM property_portfolio_units WHERE property_id=$1 ORDER BY unit_label'),
    q('SELECT name, kind, access_notes FROM property_common_areas WHERE property_id=$1 AND archived_at IS NULL'),
    pool.query(`SELECT a.role, a.contact_name, a.contact_phone, a.ends_at, NULLIF(TRIM(CONCAT(us.first_name,' ',us.last_name)),'') AS user_name FROM property_staff_assignments a LEFT JOIN users us ON us.id=a.user_id WHERE a.property_id=$1 AND a.business_id=$2 AND ${ACTIVE_ASSIGNMENT}`, [p.id, businessId]).then(r => r.rows),
    q(`SELECT id, title, status, urgency, unit_label, vendor_name, scheduled_start_at, created_at FROM property_maintenance_requests WHERE property_id=$1 AND ${OPEN_REQ} ORDER BY created_at`),
    q('SELECT kind, title, equipment_name, next_due_on, interval_days, months FROM property_maintenance_schedules WHERE property_id=$1 AND active ORDER BY next_due_on'),
    q('SELECT label, status, holder_name, due_back_at FROM property_keys WHERE property_id=$1 ORDER BY label'),
    q(`SELECT title, severity, status, follow_up_on, relocation_until FROM property_incidents WHERE property_id=$1 AND status='open'`),
    q(`SELECT DISTINCT v.name, v.trade, v.contact_name, v.phone, v.email, v.insurance_expires_on FROM property_vendors v WHERE v.id IN (
        SELECT o.vendor_id FROM property_work_orders o JOIN property_maintenance_requests r ON r.id=o.request_id WHERE r.property_id=$1
        UNION SELECT s.vendor_id FROM property_maintenance_schedules s WHERE s.property_id=$1 AND s.vendor_id IS NOT NULL)`),
  ]);
  return { generated_at: new Date().toISOString(), property: { label: p.label, address: p.address, city: p.address_city, type: p.property_type, owner_name: p.owner_name, notes: p.notes,
      ...(finance ? { monthly_budget_cents: p.monthly_budget_cents, reserve_target_cents: p.reserve_target_cents, reserve_balance_cents: p.reserve_balance_cents, approval_threshold_cents: p.approval_threshold_cents } : {}) },
    units, common_areas: areas, assignments, open_requests: open, schedules, keys, open_incidents: incidents, vendor_contacts: vendors };
}
// 347 reassignment: end current managers, add the new one, tell both
async function reassign(businessId, propertyId, actor, body) {
  const to = uuid(body?.to_user_id, 'to_user_id');
  // B-16 (D-2187): the whole reassign is one transaction under a lock on
  // the property, so a failure never leaves the property manager-less.
  // A target who already holds another live role on the property is
  // upgraded to manager instead of being refused as already_assigned
  // (which used to be swallowed while the previous managers were ended).
  const { p, created, ended, occupantsBusiness } = await withTransaction(pool, async db => {
    const p = await property(db, businessId, propertyId, { lock: true });
    if (p.status !== 'active') fail(409, 'property_archived');
    const { rows: member } = await db.query(`SELECT 1 FROM business_members WHERE business_id=$1 AND member_id=$2 AND status='active'
      AND (access_valid_until IS NULL OR access_valid_until > NOW()) AND (expires_at IS NULL OR expires_at > NOW())`, [businessId, to]);
    const { rows: [biz] } = await db.query('SELECT user_id FROM businesses WHERE id=$1', [businessId]);
    if (!member.length && !(biz && String(biz.user_id) === String(to))) fail(409, 'not_a_team_member');
    // B-2: an invited manager survives no reassign; ending the row also
    // expires the pending member invite behind it (endAssignment, B-5).
    const { rows: prev } = await db.query(`SELECT a.id, a.user_id, a.status FROM property_staff_assignments a WHERE a.property_id=$1 AND a.business_id=$2 AND a.role='manager' AND a.status IN ('active','invited') FOR UPDATE`, [p.id, businessId]);
    const { rows: targetRows } = await db.query(`SELECT a.id, a.role, a.status FROM property_staff_assignments a WHERE a.property_id=$1 AND a.business_id=$2 AND a.user_id=$3 AND a.status IN ('active','invited') AND (a.ends_at IS NULL OR a.ends_at > NOW()) FOR UPDATE`, [p.id, businessId, to]);
    // Review follow-up (D-2187): only a manager assignment that is live
    // now counts as the new current manager. A future-dated or invited
    // manager row for the target is activated now (starts now), so the
    // property is never left without a current manager after the
    // previous managers are ended.
    const { rows: targetFull } = await db.query(`SELECT a.id, a.role, a.status, (a.starts_at <= NOW()) AS started FROM property_staff_assignments a WHERE a.id = ANY($1::uuid[])`, [targetRows.map(a => a.id)]);
    let created = targetFull.find(a => a.role === 'manager' && a.status === 'active' && a.started) || null;
    if (!created) {
      const pendingManager = targetFull.find(a => a.role === 'manager');
      if (pendingManager) {
        ({ rows: [created] } = await db.query(`UPDATE property_staff_assignments SET status='active', starts_at=NOW(), ends_at=NULL WHERE id=$1 RETURNING *`, [pendingManager.id]));
      }
    }
    if (!created) {
      const upgrade = targetFull.find(a => a.role !== 'manager' && a.role !== 'unit_contact' && a.status === 'active' && a.started);
      if (upgrade) {
        ({ rows: [created] } = await db.query(`UPDATE property_staff_assignments SET role='manager', status='active', ends_at=NULL WHERE id=$1 RETURNING *`, [upgrade.id]));
      } else {
        ({ rows: [created] } = await db.query(`INSERT INTO property_staff_assignments(business_id, property_id, user_id, role, starts_at, assigned_by)
          VALUES($1,$2,$3,'manager',NOW(),$4) RETURNING *`, [businessId, p.id, to, actor]));
      }
    }
    const toEnd = prev.filter(x => String(x.user_id) !== String(to));
    const endedDetails = [];
    for (const a of toEnd) {
      const { rows: [endedRow] } = await db.query(`UPDATE property_staff_assignments SET status='ended', ended_at=NOW(), ended_by=$2, end_reason='reassigned' WHERE id=$1 RETURNING invite_email, user_id`, [a.id, actor]);
      if (endedRow) endedDetails.push(endedRow);
    }
    await expireInvitesForEnded(db, businessId, endedDetails);
    return { p, created, ended: toEnd, occupantsBusiness: businessId };
  });
  if (created?.user_id && !ended.some(a => String(a.user_id) === String(to))) {
    await notify(to, 'property_assigned', { property: p.label }, `property_assigned:${created.id}`, url(businessId));
  }
  for (const a of ended) {
    if (a.user_id) await notify(a.user_id, 'property_manager_changed', { property: p.label }, `property_manager_changed:${a.id}`, url(businessId));
  }
  // B-4 (D-2186): occupants hear that their contact changed.
  const occupants = ended.length ? await noticeOccupantsOf(pool, occupantsBusiness, p.id, p.label, `reassign:${created?.id || Date.now()}`) : { notified: 0 };
  return { assignment: created, ended: ended.length, occupants_notified: occupants.notified, handover: await handoverExport(businessId, propertyId, { userId: actor }) };
}
// 349 tell occupants (requesters) who to contact now. B-4 (D-2186):
// account holders get the in-app notice and account-less occupants are
// reached through their stored contact (email/SMS via
// deliverOccupantNotice). One notice per occupant, keyed by account or
// contact, for requests from the last 12 months. Delivery is best
// effort and never fails the manager action that triggered it.
async function noticeOccupantsOf(db, businessId, propertyId, label, stamp) {
  const { rows } = await db.query(`SELECT DISTINCT ON (COALESCE(requester_id::text, LOWER(NULLIF(contact_email,'')), NULLIF(contact_phone,'')))
      id, requester_id, contact_email, contact_phone, template_intake, title, property_label
    FROM property_maintenance_requests WHERE property_id=$1 AND created_at > NOW() - INTERVAL '12 months'
      AND (requester_id IS NOT NULL OR NULLIF(contact_email,'') IS NOT NULL OR NULLIF(contact_phone,'') IS NOT NULL)
      AND (requester_id IS NULL OR requester_id NOT IN (SELECT user_id FROM businesses WHERE id=$2 UNION SELECT member_id FROM business_members WHERE business_id=$2 AND member_id IS NOT NULL))
    ORDER BY COALESCE(requester_id::text, LOWER(NULLIF(contact_email,'')), NULLIF(contact_phone,'')), created_at DESC`, [propertyId, businessId]);
  let notified = 0;
  for (const r of rows) {
    try {
      const out = await deliverOccupantNotice({ ...r, property_label: r.property_label || label }, {
        type: 'property_contact_updated', data: { property: label },
        actionUrl: `/business/${businessId}/maintenance-request`,
        idempotencyKey: `property_contact_updated:${propertyId}:${r.requester_id || r.contact_email || r.contact_phone}:${stamp}`,
      });
      if (out?.notified) notified += 1;
    } catch (err) { logger.warn('[property] occupant contact notice failed', { propertyId, error: err.message }); }
  }
  return { notified, occupants: rows.length };
}
async function notifyOccupants(businessId, propertyId, actor) {
  const p = await property(pool, businessId, propertyId);
  const out = await noticeOccupantsOf(pool, businessId, p.id, p.label, Date.now());
  return { notified: out.notified, occupants: out.occupants };
}
// 347 property transfer between businesses (D-1849, D-1817): the caller
// must own BOTH businesses; the property moves with its units, requests,
// schedules, keys, incidents, turnovers, work orders, quotes, invoices,
// common areas, entry records and compliance records in one transaction.
// Converted work moves with it: jobs naming the property are re-pointed
// to the target business owner, and the requests were already re-pointed.
// Converted jobs need an explicit manager confirmation plus a handover
// note. Staff assignments end (their members belong to the source
// business). Vendor contacts carry over (348): the property's vendors are
// copied into the target business's directory, deduped by name + email, so
// the relationships survive the move. Both business owners are notified.
async function transferProperty(businessId, propertyId, actor, body) {
  const toBusinessId = Number(body?.to_business_id ?? body?.toBusinessId);
  if (!Number.isInteger(toBusinessId)) invalid('to_business_id');
  if (toBusinessId === businessId) invalid('to_business_id');
  const out = await withTransaction(pool, async db => {
    const { rows: [from] } = await db.query('SELECT id, user_id FROM businesses WHERE id=$1', [businessId]);
    const { rows: [to] } = await db.query('SELECT id, user_id FROM businesses WHERE id=$1', [toBusinessId]);
    if (!from || !to) fail(404, 'not_found');
    if (String(from.user_id) !== String(actor) || String(to.user_id) !== String(actor)) fail(403, 'transfer_not_permitted');
    const p = await property(db, businessId, propertyId, { lock: true });
    if (p.status !== 'active') fail(409, 'property_archived');
    const { rows: dup } = await db.query('SELECT 1 FROM properties WHERE business_id=$1 AND archived_at IS NULL AND LOWER(label)=LOWER($2) LIMIT 1', [toBusinessId, p.label]);
    if (dup.length) fail(409, 'duplicate_property');
    // D-1849: converted jobs no longer block the transfer; they are
    // re-pointed below. The confirmation + handover note are required
    // while any exist.
    const { rows: jobsCarried } = await db.query('SELECT id, title FROM jobs WHERE property_id=$1 ORDER BY created_at', [p.id]);
    let handoverNote = null;
    if (jobsCarried.length) {
      if (body?.confirm_converted !== true) fail(409, 'transfer_needs_confirmation');
      // A missing or blank note is an incomplete confirmation (409), not a
      // validation error: text() would 400 on a missing value before the
      // confirmation check below could run.
      if (!String(body?.handover_note || '').trim()) fail(409, 'transfer_needs_confirmation');
      handoverNote = text(body?.handover_note, 2000);
    }
    const { rows: vendors } = await db.query(`SELECT DISTINCT v.name, v.id, v.business_id, v.trade, v.contact_name, v.phone, v.email, ${transferLicenseProjection()}, v.status, v.insurance_expires_on, v.notes FROM property_vendors v WHERE v.id IN (
        SELECT o.vendor_id FROM property_work_orders o JOIN property_maintenance_requests r ON r.id=o.request_id WHERE r.property_id=$1
        UNION SELECT q.vendor_id FROM property_work_quotes q JOIN property_maintenance_requests r ON r.id=q.request_id WHERE r.property_id=$1
        UNION SELECT i.vendor_id FROM property_vendor_invoices i WHERE i.property_id=$1 OR i.work_order_id IN (SELECT o.id FROM property_work_orders o JOIN property_maintenance_requests r ON r.id=o.request_id WHERE r.property_id=$1)
        UNION SELECT s.vendor_id FROM property_maintenance_schedules s WHERE s.property_id=$1 AND s.vendor_id IS NOT NULL)`, [p.id]);
    let vendorsCarried = 0;
    // B-3: build the old to new vendor id map so every vendor FK on the
    // moved rows points at the target business's directory row, not the
    // source business's. Insurance expiry carries with the contact.
    const vendorMap = new Map();
    if (vendors.some(v => String(v.business_id ?? '') !== String(businessId))) fail(409, 'vendor_scope_mismatch');
    const transferLicenses = new Map(vendors.map(v => [v.id, vendorLicenseForTransfer(v)]));
    for (const v of vendors) {
      const { rows: [ex] } = await db.query('SELECT id FROM property_vendors WHERE business_id=$1 AND LOWER(name)=LOWER($2) AND COALESCE(email,\'\')=COALESCE($3,\'\') LIMIT 1', [toBusinessId, v.name, v.email]);
      if (ex) {
        vendorMap.set(v.id, ex.id);
        if (v.insurance_expires_on) await db.query('UPDATE property_vendors SET insurance_expires_on=COALESCE(insurance_expires_on,$2) WHERE id=$1 AND business_id=$3', [ex.id, v.insurance_expires_on, toBusinessId]);
        continue;
      }
      // G6-R5 (slice E): carry the vendor's own status; a pending vendor
      // must not be laundered to 'approved' by the move.
      const created = await insertVendorRow(db, { businessId: toBusinessId, actor, fields: {
        name: v.name, trade: v.trade, contact_name: v.contact_name, phone: v.phone, email: v.email,
        license_number: transferLicenses.get(v.id), status: v.status, insurance_expires_on: v.insurance_expires_on, notes: v.notes,
      } });
      if (created) vendorMap.set(v.id, created.id);
      vendorsCarried += 1;
    }
    const moved = {};
    const move = async (key, sql, params) => { moved[key] = (await db.query(sql, params)).rowCount; };
    await move('properties', 'UPDATE properties SET business_id=$2 WHERE id=$1', [p.id, toBusinessId]);
    await move('units', 'UPDATE property_portfolio_units SET business_id=$2 WHERE property_id=$1', [p.id, toBusinessId]);
    await move('requests', 'UPDATE property_maintenance_requests SET business_id=$2, owner_id=$3 WHERE property_id=$1', [p.id, toBusinessId, to.user_id]);
    await move('jobs', 'UPDATE jobs SET client_id=$2 WHERE property_id=$1', [p.id, to.user_id]);
    await move('schedules', 'UPDATE property_maintenance_schedules SET business_id=$2 WHERE property_id=$1', [p.id, toBusinessId]);
    await move('keys', 'UPDATE property_keys SET business_id=$2 WHERE property_id=$1', [p.id, toBusinessId]);
    await move('incidents', 'UPDATE property_incidents SET business_id=$2 WHERE property_id=$1', [p.id, toBusinessId]);
    await move('turnovers', 'UPDATE property_turnovers SET business_id=$2 WHERE property_id=$1', [p.id, toBusinessId]);
    await move('work_orders', `UPDATE property_work_orders SET business_id=$2 WHERE request_id IN (SELECT id FROM property_maintenance_requests WHERE property_id=$1)`, [p.id, toBusinessId]);
    await move('quotes', `UPDATE property_work_quotes SET business_id=$2 WHERE request_id IN (SELECT id FROM property_maintenance_requests WHERE property_id=$1)`, [p.id, toBusinessId]);
    await move('invoices', `UPDATE property_vendor_invoices SET business_id=$2 WHERE work_order_id IN (SELECT id FROM property_work_orders WHERE request_id IN (SELECT id FROM property_maintenance_requests WHERE property_id=$1)) OR property_id=$1`, [p.id, toBusinessId]);
    await move('common_areas', 'UPDATE property_common_areas SET business_id=$2 WHERE property_id=$1', [p.id, toBusinessId]);
    await move('entry_records', `UPDATE property_entry_records SET business_id=$2 WHERE request_id IN (SELECT id FROM property_maintenance_requests WHERE property_id=$1)`, [p.id, toBusinessId]);
    await move('compliance_records', `UPDATE property_compliance_records SET business_id=$2 WHERE unit_id IN (SELECT id FROM property_portfolio_units WHERE property_id=$1)`, [p.id, toBusinessId]);
    for (const [oldVendorId, newVendorId] of vendorMap) {
      await db.query('UPDATE property_maintenance_schedules SET vendor_id=$2 WHERE property_id=$1 AND vendor_id=$3', [p.id, newVendorId, oldVendorId]);
      await db.query(`UPDATE property_work_orders SET vendor_id=$2 WHERE vendor_id=$3 AND request_id IN (SELECT id FROM property_maintenance_requests WHERE property_id=$1)`, [p.id, newVendorId, oldVendorId]);
      await db.query(`UPDATE property_work_quotes SET vendor_id=$2 WHERE vendor_id=$3 AND request_id IN (SELECT id FROM property_maintenance_requests WHERE property_id=$1)`, [p.id, newVendorId, oldVendorId]);
      await db.query(`UPDATE property_vendor_invoices SET vendor_id=$2 WHERE vendor_id=$3 AND (property_id=$1 OR work_order_id IN (SELECT id FROM property_work_orders WHERE request_id IN (SELECT id FROM property_maintenance_requests WHERE property_id=$1)))`, [p.id, newVendorId, oldVendorId]);
    }
    // B-2/B-5: invited assignments end with active ones and their
    // pending member invites expire in the source business.
    const { rows: endedAssignments } = await db.query(`UPDATE property_staff_assignments SET status='ended', ended_at=NOW(), ended_by=$2, end_reason='transferred' WHERE property_id=$1 AND status IN ('active','invited') RETURNING invite_email, user_id`, [p.id, actor]);
    moved.assignments_ended = endedAssignments.length;
    moved.invites_expired = await expireInvitesForEnded(db, businessId, endedAssignments);
    return { property_id: p.id, property_label: p.label, from_business_id: businessId, from_owner_id: from.user_id, to_business_id: toBusinessId, to_owner_id: to.user_id, moved, vendors_carried: vendorsCarried, vendors_remapped: vendorMap.size, jobs_carried: jobsCarried, handover_note: handoverNote };
  });
  // D-1849: both businesses are notified (both owners are the caller by
  // the ownership check, so the two notices differ by direction).
  for (const [target, direction] of [[out.from_owner_id, 'out'], [out.to_owner_id, 'in']]) {
    await notify(target, 'property_transferred', { property: out.property_label, direction, jobs_carried: out.jobs_carried.length, handover_note: out.handover_note }, `property_transferred:${out.property_id}:${direction}:${out.to_business_id}`, url(out.to_business_id));
  }
  // B-4 (D-2186): occupants of the moved property are told their contact
  // changed, including account-less occupants reached by stored contact.
  const occupants = await noticeOccupantsOf(pool, toBusinessId, out.property_id, out.property_label, `transfer:${toBusinessId}`);
  return { ...out, occupants_notified: occupants.notified, handover: await handoverExport(toBusinessId, propertyId, { canReadFinance: true }) }; // actor owns both businesses
}
// 346 portfolio handover export (G6-13): the whole portfolio as JSON, or
// CSV by section. JSON reuses handoverExport per property so the bundle
// matches the per-property handover exactly, plus the full vendor
// directory. CSV flattens one row per unit (properties without units get
// one row); the vendors section flattens the directory.
// B-8: the shared cell helper neutralizes spreadsheet formula
// injection (leading = + - @, tab, CR) on user-controlled names.
const csvCell = (v) => sharedCsvCell(v);
const toCsv = (headers, rows) => [headers.map(csvCell).join(','), ...rows.map(r => r.map(csvCell).join(','))].join('\r\n');
async function portfolioExport(businessId, { format = 'json', section = 'properties', canReadFinance = false, userId = null } = {}) {
  const finance = canReadFinance || (userId ? !!(await canReadBusinessFinance(userId, businessId)) : false);
  const fmt = format === 'csv' ? 'csv' : 'json';
  const sec = section === 'vendors' ? 'vendors' : 'properties';
  if (fmt === 'csv' && sec === 'vendors') {
    const { rows } = await pool.query(`SELECT ${vendorReadProjection()}, (SELECT COUNT(*)::int FROM property_work_orders o WHERE o.vendor_id=v.id) AS work_orders
      FROM property_vendors v WHERE v.business_id=$1 ORDER BY v.name`, [businessId]);
    return { contentType: 'text/csv', filename: `portfolio-vendors-${new Date().toISOString().slice(0, 10)}.csv`,
      body: toCsv(['name', 'trade', 'status', 'contact_name', 'phone', 'email', 'license_number', 'insurance_expires_on', 'work_orders'],
        rows.map(v => [v.name, v.trade, v.status, v.contact_name, v.phone, v.email, vendorLicenseForDisplay(v), v.insurance_expires_on ? String(v.insurance_expires_on).slice(0, 10) : null, v.work_orders])) };
  }
  const { rows: props } = await pool.query(`SELECT id FROM properties WHERE business_id=$1 AND status='active' ORDER BY label`, [businessId]);
  const handovers = [];
  for (const { id } of props) handovers.push(await handoverExport(businessId, id, { canReadFinance: finance }));
  if (fmt === 'json') {
    const { rows: vendors } = await pool.query(`SELECT ${vendorReadProjection()} FROM property_vendors v WHERE v.business_id=$1 ORDER BY v.name`, [businessId]);
    return { contentType: 'application/json', body: { generated_at: new Date().toISOString(), properties: handovers, vendors: vendors.map(v => serializeVendor(v)) } };
  }
  const rows = [];
  for (const h of handovers) {
    const managers = h.assignments.filter(a => a.role === 'manager').map(a => a.user_name || a.contact_name).filter(Boolean).join('; ');
    const vendorNames = h.vendor_contacts.map(v => v.name).join('; ');
    const units = h.units.length ? h.units : [null];
    for (const u of units) rows.push([h.property.label, h.property.type, h.property.address, h.property.city, h.property.owner_name,
      u?.unit_label, u?.occupancy_status, u?.contact_name, u?.contact_email, u?.contact_phone, managers, vendorNames, h.open_requests.length]);
  }
  return { contentType: 'text/csv', filename: `portfolio-export-${new Date().toISOString().slice(0, 10)}.csv`,
    body: toCsv(['property', 'type', 'address', 'city', 'owner', 'unit', 'occupancy', 'unit_contact_name', 'unit_contact_email', 'unit_contact_phone', 'managers', 'vendors', 'open_requests'], rows) };
}
// 350 revoke one person's access to a property; keys they hold get flagged
async function revokeAccess(businessId, propertyId, actor, body) {
  const userId = uuid(body?.user_id, 'user_id');
  const p = await property(pool, businessId, propertyId);
  const out = await withTransaction(pool, async db => {
    const { rows } = await db.query(`UPDATE property_staff_assignments SET status='ended', ended_at=NOW(), ended_by=$3, end_reason='revoked' WHERE property_id=$1 AND user_id=$2 AND status IN ('active','invited') RETURNING id, invite_email, user_id, contact_name`, [p.id, userId, actor]);
    if (!rows.length) fail(404, 'not_found');
    // B-5: the pending member invite behind the grant expires too, so
    // the invitee cannot still join as an employee.
    const invitesExpired = await expireInvitesForEnded(db, businessId, rows);
    // B-5: console check-outs often record holder_name only, so match
    // keys by the person's name (account name and assignment contact
    // names) as well as by holder_user_id.
    const { rows: [person] } = await db.query('SELECT first_name, last_name FROM users WHERE id=$1', [userId]);
    const names = [...new Set([person ? `${person.first_name || ''} ${person.last_name || ''}`.trim() : '', ...rows.map(r => r.contact_name || '')]
      .map(n => n.trim().toLowerCase()).filter(Boolean))];
    const { rows: keys } = await db.query(`SELECT id, label, due_back_at, holder_name FROM property_keys WHERE property_id=$1 AND status='out'
      AND (holder_user_id=$2 OR LOWER(TRIM(holder_name)) = ANY($3::text[]))`, [p.id, userId, names]);
    return { ended: rows.length, invites_expired: invitesExpired, keys_to_recover: keys, firstId: rows[0].id };
  });
  await notify(userId, 'property_access_revoked', { property: p.label }, `property_access_revoked:${out.firstId}`, null);
  const { firstId, ...result } = out;
  return result;
}
module.exports = { TYPES, portfolio, createProperty, updateProperty, profile, archive, restore, reinstateAssignments, deleteProperty, addUnit, addArea, archiveArea, assign, endAssignment, accessReview, reviewAssignment, mine, handoverExport, portfolioExport, transferProperty, reassign, notifyOccupants, revokeAccess, OPEN_REQ, ownerOf };
