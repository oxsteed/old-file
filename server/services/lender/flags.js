'use strict';

const { envFlagEnabled } = require('../../middleware/featureFlags');
const AppError = require('../../utils/appError');

function lenderPilotIds() {
  return new Set(String(process.env.LENDER_PILOT_USER_IDS || '').split(',').map((s) => s.trim()).filter(Boolean));
}

const isLenderPilot = (userId) => !!userId && lenderPilotIds().has(String(userId));

// Access control center (2026-12-03): Lender is on by default and its
// audience is set in the registry (seeded Invite only; the gate on
// /api/lender admits invited, bridged and pilot users). LENDER_ENABLED is
// now a hard kill switch: an explicit false turns it off for everyone but
// pilot users, and the registry level Off turns it off for everyone.
const lenderEnabled = (userId) => {
  const { isLevelOn } = require('../access/featureRegistry');
  return isLevelOn('lender') && (envFlagEnabled('LENDER_ENABLED', true) || isLenderPilot(userId));
};

function requireLenderEnabled(userId) {
  if (!lenderEnabled(userId)) {
    throw new AppError('OxSteed Lender is not available.', 503, 'lender_disabled');
  }
}

function clientFlags(userId) {
  return {
    lenderEnabled: lenderEnabled(userId),
    lenderPilot: isLenderPilot(userId),
  };
}

module.exports = {
  lenderPilotIds,
  isLenderPilot,
  lenderEnabled,
  requireLenderEnabled,
  clientFlags,
};