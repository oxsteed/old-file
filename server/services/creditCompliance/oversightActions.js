'use strict';

/**
 * Registry of licence-readiness oversight actions (two distinct
 * administrators, run while the Credit rail is off; see
 * oxsteedCreditPendingActionService.registerOversightAction).
 *
 * Each module exports registerOversightActions(register); this file only
 * wires them together so the pending-action service loads one entry point.
 */

const logger = require('../../utils/logger');

const MODULES = [
  '../fx/manualReferenceRate',
  './safeguardingService',
  './sanctionsListService',
  './sarService',
  './kycRequirementsService',
  './disputeSlaService',
  './disclosureService',
  './dormancyService',
  './accessReviewService',
  './windDownService',
  // Dec 2 audit batch (A10, D-1103): Media verification approvals are
  // oversight actions — two distinct admins, rail-off safe.
  '../../services/mediaVerificationApprovalService',
  // Dec 2 audit batch (B12, P2-14): Media post restores are oversight
  // actions — two distinct admins, and the remover cannot approve.
  '../../services/mediaPostRestoreService',
  // R-7: the verified-restaurant badge grant is a two-admin oversight action.
  '../../services/restaurantVerifiedBadgeService',
  // BO-5: a directory listing claim approval is a two-admin oversight action.
  '../../services/businessOwner/listingClaimService',
];

function registerOversightActions(register) {
  for (const mod of MODULES) {
    let loaded;
    try {
      loaded = require(mod);
    } catch (error) {
      // Notifications audit item 7 follow-up: the skip used to be silent,
      // so a deleted or renamed module left its oversight actions
      // unregistered behind a green startup. Warn so the hole cannot
      // silently reopen.
      if (error.code === 'MODULE_NOT_FOUND' && String(error.message).includes(mod.split('/').pop())) {
        logger.warn('credit_oversight.module_missing', { module: mod, error: error.message });
        continue;
      }
      throw error;
    }
    if (loaded && typeof loaded.registerOversightActions === 'function') loaded.registerOversightActions(register);
  }
}

module.exports = { registerOversightActions, MODULES };
