'use strict';

const pool = require('../db');
const AppError = require('../utils/appError');
const { isDiditVerificationFresh } = require('../utils/diditGate');
const { requireLenderParticipationStrict } = require('./requireAccess');

/** Administrators and impersonation must not move lender money. */
function rejectAdminOrImpersonatedLenderMoney(req, res, next) {
  if (['admin', 'super_admin'].includes(req.user?.role)) {
    return next(new AppError('Administrators cannot use lender money routes.', 403, 'lender_admin_forbidden'));
  }
  return next();
}

async function requireLenderVerifiedIdentity(req, res, next) {
  try {
    const { rows } = await pool.query(
      `SELECT didit_status, didit_verified_at FROM users WHERE id = $1 AND deleted_at IS NULL`,
      [req.user.id],
    );
    const user = rows[0];
    const verified = user?.didit_status === 'verified' && isDiditVerificationFresh(user.didit_verified_at);
    if (!verified) {
      return res.status(403).json({
        error: 'Complete verified identity before funding or withdrawing.',
        code: 'lender_identity_required',
      });
    }
    return next();
  } catch (err) {
    return next(err);
  }
}

const lenderMoneyGate = [rejectAdminOrImpersonatedLenderMoney, requireLenderParticipationStrict, requireLenderVerifiedIdentity];

module.exports = { lenderMoneyGate, rejectAdminOrImpersonatedLenderMoney, requireLenderVerifiedIdentity };