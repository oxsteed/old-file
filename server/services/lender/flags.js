'use strict';

const { envFlagEnabled } = require('../../middleware/featureFlags');
const AppError = require('../../utils/appError');

function lenderPilotIds() {
  return new Set(String(process.env.LENDER_PILOT_USER_IDS || '').split(',').map((s) => s.trim()).filter(Boolean));
}

const isLenderPilot = (userId) => !!userId && lenderPilotIds().has(String(userId));

const lenderEnabled = (userId) => envFlagEnabled('LENDER_ENABLED', false) || isLenderPilot(userId);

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