'use strict';

/**
 * Group 15 Slice 6a (D-812..D-816): one step model for partner enrollment
 * eligibility (752), provisioning status (753), the program terms receipt
 * (754), and the readiness checklist (755).
 *
 * The model is derived from live facts on every read, never stored as a
 * state machine: terms receipt and affiliate ID from the program row,
 * identity / tax / payout from the user and Stripe Connect tables. The
 * predicates mirror the payout-time gates in
 * affiliatePayoutsController.runAffiliatePayout so eligibility, the
 * provisioning status, and the checklist can never disagree with what
 * payout actually requires.
 *
 * Sanctions is deliberately not a step: the shipped provider is
 * manual_review, so any live evaluation would screen as a hit and create
 * review burden. Sanctions stays a payout-time gate (see D-813).
 */

const { isDiditVerificationFresh } = require('../utils/diditGate');

// Current program terms version. Bump when the terms text changes; a
// program accepted under an older version shows its terms step pending
// until the owner re-accepts.
const PARTNER_PROGRAM_TERMS_VERSION = '2026-11-28';

// G15-A2 (D-899): only these program types can ever earn through the
// nightly commission batch (affiliateCommissionBatch.js matches only
// home_depot or custom). Any other stored type is a dead end: the
// enrollment allowlist refuses it, and existing rows of those types
// surface as earnings-unavailable (attachReadiness) instead of being
// deleted or silently left to look ready.
const PAYABLE_PROGRAM_TYPES = new Set(['custom', 'home_depot']);

// Program types that pay through an external network and therefore need
// the partner's external affiliate ID before they can earn. Only
// home_depot remains enrollable of the external types (G15-A2); the
// platform-native type (custom) attributes through the platform, so
// the step does not apply to it.
const PROGRAM_TYPES_REQUIRING_AFFILIATE_ID = new Set([
  'home_depot',
]);

function affiliateIdRequired(programType) {
  return PROGRAM_TYPES_REQUIRING_AFFILIATE_ID.has(String(programType || ''));
}

async function getCallerFacts(pool, userId) {
  const {
    rows: [user],
  } = await pool.query(
    'SELECT didit_status, didit_verified_at, w9_completed FROM users WHERE id = $1',
    [userId]
  );
  // Same Connect lookup the payout path uses: the newest account wins.
  const {
    rows: [connect],
  } = await pool.query(
    `SELECT stripe_account_id, payouts_enabled FROM connect_accounts
       WHERE user_id = $1 AND stripe_account_id IS NOT NULL
       ORDER BY updated_at DESC NULLS LAST LIMIT 1`,
    [userId]
  );
  return {
    identityDone:
      user?.didit_status === 'verified' &&
      isDiditVerificationFresh(user?.didit_verified_at),
    taxDone: user?.w9_completed === true,
    payoutDone:
      Boolean(connect?.stripe_account_id) && connect.payouts_enabled === true,
  };
}

function buildProgramSteps({ program, facts }) {
  const termsDone =
    Boolean(program.terms_accepted_at) &&
    program.terms_version === PARTNER_PROGRAM_TERMS_VERSION;
  const idRequired = affiliateIdRequired(program.program_type);
  const idDone = Boolean(program.affiliate_id && String(program.affiliate_id).trim());
  return [
    { key: 'terms', state: termsDone ? 'done' : 'pending', required: true, action: 'terms' },
    {
      key: 'affiliate_id',
      state: !idRequired ? 'not_applicable' : idDone ? 'done' : 'pending',
      required: idRequired,
      action: 'affiliate_id',
    },
    { key: 'identity', state: facts.identityDone ? 'done' : 'pending', required: true, action: 'identity' },
    { key: 'tax', state: facts.taxDone ? 'done' : 'pending', required: true, action: 'tax' },
    { key: 'payout', state: facts.payoutDone ? 'done' : 'pending', required: true, action: 'payout' },
  ];
}

function provisioningStatus(steps) {
  const blocked = steps.some((s) => s.required && s.state !== 'done');
  return blocked ? 'provisioning' : 'ready';
}

function attachReadiness(program, facts) {
  const steps = buildProgramSteps({ program, facts });
  // G15-A2 (D-899): a stored program whose type the batch can never
  // pay is flagged, never deleted and never shown as ready to earn.
  // The flag rides the same payload as the steps so every read agrees.
  const earningsUnavailable = !PAYABLE_PROGRAM_TYPES.has(String(program.program_type || ''));
  return {
    ...program,
    earningsUnavailable,
    earningsUnavailableReason: earningsUnavailable ? 'program_type_not_payable' : null,
    provisioning: { status: provisioningStatus(steps), steps },
    termsReceipt: program.terms_accepted_at
      ? { version: program.terms_version || null, acceptedAt: program.terms_accepted_at }
      : null,
  };
}

// Pre-enrollment evaluation: caller-level steps only. The affiliate ID is
// supplied at enrollment, so it is reported as a requirement rather than
// evaluated; terms are accepted at enrollment, so they are a requirement
// too. `eligible` means every caller step passes; the result is advisory
// at enrollment (D-812), not a gate. commissionRate is the admin-configured
// rate for the type (G15-A1): null when no rate is configured, in which
// case enrollment is refused server-side.
function evaluateEligibility({ programType, facts, commissionRate = null }) {
  const steps = [
    { key: 'identity', state: facts.identityDone ? 'done' : 'pending', required: true, action: 'identity' },
    { key: 'tax', state: facts.taxDone ? 'done' : 'pending', required: true, action: 'tax' },
    { key: 'payout', state: facts.payoutDone ? 'done' : 'pending', required: true, action: 'payout' },
  ];
  return {
    eligible: steps.every((s) => s.state === 'done'),
    steps,
    commissionRate,
    rateConfigured: commissionRate != null,
    requirements: [
      { key: 'affiliate_id', required: affiliateIdRequired(programType) },
      { key: 'terms', required: true },
    ],
  };
}

// G15-A5 (D-900): the JS mirror of the batch's program-type CASE
// (affiliateCommissionBatch.js). home_depot when the product source
// or affiliate URL names Home Depot, custom otherwise. Checkout
// snapshots with this; the batch and inbox read the snapshot, so
// all three must agree. Kept as one function so a rule change lands
// in one place for the JS side.
function programTypeForAffiliateProduct(source, affiliateUrl) {
  const src = String(source || '').toLowerCase();
  const url = String(affiliateUrl || '').toLowerCase();
  if (src.includes('depot') || url.includes('homedepot') || /home.*depot/.test(url)) {
    return 'home_depot';
  }
  return 'custom';
}

module.exports = {
  PARTNER_PROGRAM_TERMS_VERSION,
  PAYABLE_PROGRAM_TYPES,
  PROGRAM_TYPES_REQUIRING_AFFILIATE_ID,
  programTypeForAffiliateProduct,
  affiliateIdRequired,
  getCallerFacts,
  buildProgramSteps,
  provisioningStatus,
  attachReadiness,
  evaluateEligibility,
};
