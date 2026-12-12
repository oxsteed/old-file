'use strict';
// Group 7 (items 301-350): property manager access. Owner/manager members of
// the business administer every property; other members (and only members)
// act on a property through an active property_staff_assignments row.
const { fail, invalid } = require('../businessOwner/common');

const ADMIN_ROLES = new Set(['owner', 'manager']);
const ACTIVE_ASSIGNMENT = `a.status='active' AND a.starts_at <= NOW() AND (a.ends_at IS NULL OR a.ends_at > NOW())`;
const isAdmin = role => ADMIN_ROLES.has(role);
const cents = (v, field, { required = false } = {}) => {
  if (v == null || v === '') { if (required) invalid(field); return null; }
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n < 0 || n > 1e10) invalid(field);
  return n;
};
const day = (v, field, { required = false } = {}) => {
  if (v == null || v === '') { if (required) invalid(field); return null; }
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || !Number.isFinite(Date.parse(v))) invalid(field);
  return v;
};
const oneOf = (v, set, field, dflt) => { if (v == null || v === '') { if (dflt !== undefined) return dflt; invalid(field); } if (!set.includes(v)) invalid(field); return v; };

async function property(db, businessId, propertyId, { lock = false } = {}) {
  const { rows: [p] } = await db.query(`SELECT * FROM properties WHERE id::text=$1 AND business_id=$2 ${lock ? 'FOR UPDATE' : ''}`, [String(propertyId), businessId]);
  if (!p) fail(404, 'not_found');
  return p;
}
// Roles the user holds on the property, or 404 (never reveal existence).
// Returns the assignment roles plus the unit_ids of any unit_contact rows,
// so callers can scope unit_contact reads (D-1843, G6-R3).
async function propertyAccess(db, businessId, propertyId, user, role, { adminOnly = false } = {}) {
  const p = await property(db, businessId, propertyId);
  if (isAdmin(role)) return { property: p, admin: true, roles: ['admin'], unitIds: [] };
  if (adminOnly) fail(404, 'not_found');
  // B-2: a.business_id must equal the property's business (see readScope).
  const { rows } = await db.query(`SELECT a.role, a.unit_id FROM property_staff_assignments a JOIN business_members m ON m.business_id=a.business_id AND m.member_id=a.user_id AND m.status='active' AND (m.access_valid_until IS NULL OR m.access_valid_until > NOW()) AND (m.expires_at IS NULL OR m.expires_at > NOW())
    WHERE a.property_id=$1 AND a.user_id=$2 AND a.business_id=$3 AND ${ACTIVE_ASSIGNMENT}`, [p.id, user, businessId]);
  if (!rows.length) fail(404, 'not_found');
  return { property: p, admin: false, roles: rows.map(r => r.role), unitIds: rows.map(r => r.unit_id).filter(Boolean) };
}
// D-1843: business-wide read scope for the weaker fragments (calendar,
// emergencies, SLA breaches, turnover board). Admins see all; anyone else
// reads only through a live assignment, and a caller whose only assignments
// are unit_contact reads only their units. unitIds are uuid objects from
// pg; callers bind them as uuid[].
async function readScope(db, businessId, user, role) {
  if (isAdmin(role)) return { admin: true, unitOnly: false, hasAssignment: true, unitIds: [] };
  // B-2 (2026-12-12 audit): the assignment's business must be the
  // property's business. A stale invited row from before a transfer
  // otherwise activates into the moved property under the old business.
  const { rows } = await db.query(`SELECT a.property_id, a.role, a.unit_id FROM property_staff_assignments a JOIN properties p ON p.id=a.property_id AND p.business_id=a.business_id JOIN business_members m ON m.business_id=a.business_id AND m.member_id=a.user_id AND m.status='active' AND (m.access_valid_until IS NULL OR m.access_valid_until > NOW()) AND (m.expires_at IS NULL OR m.expires_at > NOW())
    WHERE a.business_id=$1 AND a.user_id=$2 AND ${ACTIVE_ASSIGNMENT}`, [businessId, user]);
  if (!rows.length) return { admin: false, unitOnly: false, hasAssignment: false, unitIds: [] };
  const unitOnly = rows.every(r => r.role === 'unit_contact');
  return { admin: false, unitOnly, hasAssignment: true, unitIds: [...new Set(rows.map(r => r.unit_id).filter(Boolean).map(String))] };
}
const isUnitContactOnly = (roles) => Array.isArray(roles) && roles.length > 0 && roles.every(r => r === 'unit_contact');
// D-1843: the same live-assignment check the fragments used to inline,
// with the starts_at leg and the membership-validity join restored, so a
// future-dated assignment or a lapsed membership cannot read through them.
// propExpr is a SQL expression for the property id column; userPh is the
// $n placeholder for the user id.
const assignmentExistsSql = (propExpr, userPh) => `EXISTS (SELECT 1 FROM property_staff_assignments a JOIN properties pp ON pp.id=a.property_id AND pp.business_id=a.business_id JOIN business_members m ON m.business_id=a.business_id AND m.member_id=a.user_id AND m.status='active' AND (m.access_valid_until IS NULL OR m.access_valid_until > NOW()) AND (m.expires_at IS NULL OR m.expires_at > NOW()) WHERE a.property_id=${propExpr} AND a.user_id=${userPh} AND ${ACTIVE_ASSIGNMENT})`;
async function requestAccess(db, businessId, requestId, user, role, opts = {}) {
  const { rows: [r] } = await db.query(`SELECT * FROM property_maintenance_requests WHERE id::text=$1 AND business_id=$2 ${opts.lock ? 'FOR UPDATE' : ''}`, [String(requestId), businessId]);
  if (!r) fail(404, 'not_found');
  if (isAdmin(role)) return { request: r, admin: true, roles: ['admin'], unitIds: [] };
  if (!r.property_id || opts.adminOnly) fail(404, 'not_found');
  const access = await propertyAccess(db, businessId, r.property_id, user, role);
  // D-1843: a unit_contact reads only their unit's requests. A request
  // with no unit_id never belongs to a unit, so it is not readable here.
  if (isUnitContactOnly(access.roles) && (!r.unit_id || !access.unitIds.map(String).includes(String(r.unit_id)))) fail(404, 'not_found');
  return { request: r, admin: false, roles: access.roles, unitIds: access.unitIds };
}
// Active assignees on a property (people who should hear about it).
async function propertyPeople(db, propertyId, roles = ['manager', 'coverage', 'building_staff']) {
  const { rows } = await db.query(`SELECT DISTINCT a.user_id FROM property_staff_assignments a JOIN properties p ON p.id=a.property_id AND p.business_id=a.business_id WHERE a.property_id=$1 AND a.user_id IS NOT NULL AND a.role = ANY($2) AND ${ACTIVE_ASSIGNMENT}`, [propertyId, roles]);
  return rows.map(r => r.user_id);
}
module.exports = { ADMIN_ROLES, ACTIVE_ASSIGNMENT, isAdmin, cents, day, oneOf, property, propertyAccess, requestAccess, propertyPeople, readScope, isUnitContactOnly, assignmentExistsSql };
