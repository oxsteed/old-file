'use strict';

// Shared plumbing for the careers controllers (careers spec §7).

const compensation = require('../../security/careerOfferCompensation');
const crypto = require('crypto');
const pool = require('../../db');
const { AppError } = require('../../middleware/errorHandler');
const { withTransaction } = require('../../utils/transaction');
const { logBusinessAction } = require('../../services/businessAuditLog');
const { logAdminAction } = require('../../services/auditService');
const {
  assertCanManageOpening, requireHiringAccess, canManagePlatformHiring, resolveAgencyAccess,
} = require('../../services/careers/access');
const { loadApplicationForEmployer, applicationInScope, openingView } = require('../../services/careers/applications');

const { mode: openingBackground } = require('../../security/careerOpeningBackground');
const handle = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const tx = (fn, name = 'careers') => withTransaction(pool, fn, name);

function requireUser(req) {
  if (!req.user) throw new AppError('Authentication required', 401, 'auth_required');
  return req.user;
}

function ipHash(req) {
  const ip = String(req.ip || req.headers?.['x-forwarded-for'] || '').split(',')[0].trim();
  if (!ip) return null;
  // Dec 1 audit batch (B18, D-1148): no fallback. The pepper is required
  // at boot (validateEnv); a worker or test that bypasses boot validation
  // fails closed here instead of hashing with the JWT secret or a
  // hardcoded literal.
  const pepper = process.env.CAREERS_IP_PEPPER;
  if (!pepper) throw new Error('CAREERS_IP_PEPPER is required');
  return crypto.createHmac('sha256', pepper).update(ip).digest('hex');
}

function businessIdFrom(req) {
  const raw = req.query.business_id ?? req.body?.business_id;
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw new AppError('Validation failed', 400, 'validation_failed', { business_id: 'Pick a business' });
  return id;
}

/** Hiring access for a business-level employer route (no record yet). */
async function businessAccess(req, { agencyPermission = null } = {}) {
  const user = requireUser(req);
  const businessId = businessIdFrom(req);
  try {
    const access = await requireHiringAccess(user, businessId);
    return { kind: 'business', ...access };
  } catch (err) {
    // A linked staffing agency acting for this client (marketplace §12).
    if (!agencyPermission) throw err;
    const agencyId = Number(req.query.agency_business_id ?? req.body?.agency_business_id);
    const agency = await resolveAgencyAccess(user, businessId, agencyPermission, { agencyBusinessId: Number.isInteger(agencyId) && agencyId > 0 ? agencyId : null });
    if (!agency) throw err;
    return { kind: 'business', ...agency };
  }
}

async function loadOpeningRow(db, id, { lock = false } = {}) {
  if (!/^\d+$/.test(String(id))) throw new AppError('Opening not found', 404, 'not_found');
  const { rows: [row] } = await db.query(`SELECT ${openingBackground.select('o')} FROM career_openings o ${openingBackground.join('o')} WHERE o.id = $1 ${lock ? 'FOR UPDATE OF o' : ''}`, [id]);
  if (!row) throw new AppError('Opening not found', 404, 'not_found');
  return row;
}

/** Opening + access; out-of-scope reads answer 404 (§4.7 step 3). */
async function openingWithAccess(db, req, id, { write = true, lock = false } = {}) {
  const opening = await loadOpeningRow(db, id, { lock });
  const access = await assertCanManageOpening(requireUser(req), opening, { db, write });
  return { opening: openingBackground.hydrate(opening), access };
}

/** Application + access for the employer pipeline (C-01, C-02). */
async function applicationWithAccess(db, req, id, { write = true, lock = false } = {}) {
  const app = await loadApplicationForEmployer(db, id, { lock });
  const access = await assertCanManageOpening(requireUser(req), openingView(app), { db, write });
  if (!applicationInScope(access, app)) throw new AppError('Application not found', 404, 'not_found');
  return { app, access };
}

async function offerWithAccess(db, req, offerId, { lock = true } = {}) {
  if (!/^\d+$/.test(String(offerId))) throw new AppError('Offer not found', 404, 'not_found');
  const { rows: [offer] } = await db.query(compensation.mode.strictRead ? `SELECT ${compensation.readProjection('of')} FROM career_offers of ${compensation.join('of')} WHERE of.id=$1 ${lock ? 'FOR UPDATE OF of' : ''}` : `SELECT * FROM career_offers WHERE id = $1 ${lock ? 'FOR UPDATE' : ''}`, [offerId]);
  if (!offer) throw new AppError('Offer not found', 404, 'not_found');
  const { app, access } = await applicationWithAccess(db, req, offer.application_id, { write: true, lock });
  return { offer: compensation.mode.hydrate(offer), app, access };
}

/**
 * One audit entry per employer write: business audit log for business
 * hiring, the admin audit hash chain for OxSteed HR.
 */
async function audit(req, access, { action, targetType, targetId, after = null, before = null, metadata = null, businessId = null, client = null }) {
  if (access?.kind === 'platform') {
    await logAdminAction({
      adminId: req.user.id, action, targetType, targetId: targetId != null ? String(targetId) : null,
      before, after: after || metadata, req, client,
    });
    return;
  }
  await logBusinessAction(req, {
    business_id: businessId || access?.businessId,
    actor_role: access?.role,
    action, target_type: targetType, target_id: targetId, before_state: before, after_state: after,
    metadata: access?.agencyBusinessId ? { ...(metadata || {}), via_agency_business_id: access.agencyBusinessId } : metadata, client,
  });
  // Agency actions are recorded in the agency's own log as well.
  if (access?.agencyBusinessId) {
    await logBusinessAction(req, {
      business_id: access.agencyBusinessId,
      actor_role: 'agency',
      action, target_type: targetType, target_id: targetId, before_state: before, after_state: after,
      metadata: { ...(metadata || {}), client_business_id: businessId || access.businessId }, client,
    });
  }
}

module.exports = {
  pool,
  handle,
  tx,
  requireUser,
  ipHash,
  businessIdFrom,
  businessAccess,
  loadOpeningRow,
  openingWithAccess,
  applicationWithAccess,
  offerWithAccess,
  audit,
  canManagePlatformHiring,
};
