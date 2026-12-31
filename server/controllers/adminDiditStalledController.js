'use strict';

/**
 * G4R-A2: admin queue of stalled Didit identity verifications.
 * Mounted behind requireAdmin + requirePermission('verify_users'), the
 * same grant as the per-user Didit enforcement toggle. The service
 * returns verdict/match summary only, never document data.
 */

const { adminDiditStalledContactRead: contactRead, adminAuthContactRead } = require('../security/userContactRead');
const { hasGlobalGrant } = require('../middleware/adminAuth');
const db = require('../db');

const { listStalledDiditVerifications } = require('../services/adminDiditStalledService');

exports.listStalled = async (req, res, next) => {
  try {
    // The scoped reader never borrows a legacy or impersonated actor.
    // Recheck current authority, including live global grant semantics, at
    // the disclosure boundary. This is the existing global queue scope;
    // it does not grant regional-only access or new subject-role access.
    const authorized = async () => {
      const id = req.user?.id;
      if (!adminAuthContactRead.encrypted || req.isAdmin !== true ||
          typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id) ||
          req.isImpersonated || req.impersonatedBy != null || req.impersonationJti != null) return false;
      const { rows } = await db.query(
        `SELECT id, role FROM users WHERE id=$1 AND deleted_at IS NULL AND is_active IS TRUE
          AND pseudonymized_at IS NULL AND deletion_finalized_at IS NULL
          AND role IN ('admin','super_admin') AND totp_enabled IS TRUE
          AND is_restricted IS NOT TRUE
          AND (is_suspended IS NOT TRUE OR (suspended_until IS NOT NULL AND suspended_until <= NOW()))`, [id]);
      return rows.length === 1 && rows[0].id === id && rows[0].role === req.user.role &&
        (rows[0].role === 'super_admin' || (rows[0].role === 'admin' && await hasGlobalGrant(id, 'verify_users')));
    };
    if (contactRead.encrypted && !await authorized()) {
      return res.status(403).json({ success: false, code: 'admin_didit_access_denied' });
    }
    const result = await listStalledDiditVerifications({
      thresholdHours: req.query.threshold_hours,
      limit: req.query.limit,
      offset: req.query.offset,
    });
    if (contactRead.encrypted && !await authorized()) {
      return res.status(403).json({ success: false, code: 'admin_didit_access_denied' });
    }
    res.set('Cache-Control', 'private, no-store');
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
};
