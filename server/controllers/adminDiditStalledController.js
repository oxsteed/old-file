'use strict';

/**
 * G4R-A2: admin queue of stalled Didit identity verifications.
 * Mounted behind requireAdmin + requirePermission('verify_users'), the
 * same grant as the per-user Didit enforcement toggle. The service
 * returns verdict/match summary only, never document data.
 */

const { listStalledDiditVerifications } = require('../services/adminDiditStalledService');

exports.listStalled = async (req, res, next) => {
  try {
    const result = await listStalledDiditVerifications({
      thresholdHours: req.query.threshold_hours,
      limit: req.query.limit,
      offset: req.query.offset,
    });
    res.set('Cache-Control', 'private, no-store');
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
};
