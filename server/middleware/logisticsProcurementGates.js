'use strict';

const { hasGlobalGrant, requireAdminTotp } = require('./adminAuth');
const { requireRole } = require('./auth');
const { requireFreshAuth } = require('./requireFreshAuth');

const requireAdminRole = requireRole('admin', 'super_admin');

// Procurement surfaces move real money. Regular admins require an explicit
// global grant from the existing RBAC catalogue; super_admin bypasses only
// this grant, not the admin role or authentication checks.
function requireLogisticsProcurement(req, res, next) {
  (async () => {
    if (req.user?.role === 'super_admin') return next();
    if (req.user?.id && await hasGlobalGrant(req.user.id, 'logistics.procurement')) return next();
    const err = new Error('Procurement access requires the logistics.procurement grant');
    err.status = 403;
    err.code = 'logistics_procurement_forbidden';
    return next(err);
  })().catch(next);
}

function isMoneyReleasingPoTarget(req) {
  const target = String(req.body?.status || '').toLowerCase();
  return target === 'approved' || target === 'placed_with_supplier';
}

// As on the admin route, each money-releasing request consumes one fresh
// purpose-specific proof. The existing state machine owns valid transitions.
function requirePoMoneyStepUp(req, res, next) {
  if (isMoneyReleasingPoTarget(req)) {
    return requireFreshAuth('logistics_po_approve')(req, res, next);
  }
  return next();
}

// The non-admin route retains its authenticated capability gate. Only money
// targets additionally pass the admin route's enrollment, role and grant
// checks before consuming the same fresh-auth proof.
function requirePoMoneyReleasePolicy(req, res, next) {
  if (!isMoneyReleasingPoTarget(req)) return next();
  return requireAdminTotp(req, res, (totpError) => {
    if (totpError) return next(totpError);
    return requireAdminRole(req, res, (roleError) => {
      if (roleError) return next(roleError);
      return requireLogisticsProcurement(req, res, (grantError) => {
        if (grantError) return next(grantError);
        return requirePoMoneyStepUp(req, res, next);
      });
    });
  });
}

module.exports = { requireLogisticsProcurement, requirePoMoneyStepUp, requirePoMoneyReleasePolicy };
