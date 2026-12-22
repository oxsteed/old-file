'use strict';
/**
 * Didit money-tier workflow routing (decisions 2026-12-17/18).
 *
 * Long-term system: one routing authority decides which Didit workflow a
 * verification session mints on. The base workflow ($0.43/session) serves
 * ordinary identity checks. Money tiers (Station agents, payout and
 * cash-out participants, high-value helpers) route to the Money Tier AML
 * workflow ($0.63/session). A client-supplied purpose can only upgrade a
 * session to the money tier, never downgrade a server-derived money
 * signal, so a tampered request cannot buy the cheaper workflow for a
 * money role. Money routing fails closed: when the money workflow id is
 * not configured, no session is minted at all instead of silently
 * falling back to the base workflow without AML.
 *
 * Verification pricing lives in the pricing registry (verify
 * channels): first required verification is free, optional is priced
 * lower in OxSteed Credit. Bonus Credit may pay for an optional badge, never for a
 * money-tier AML check. This module quotes the price; charging it rides
 * the payout/Credit rail and is deliberately not executed here.
 */

const DEFAULT_BASE_WORKFLOW_ID = '3d74f89a-8a9a-4a0a-a401-1501baaf2b7d';

const MONEY_PURPOSES = Object.freeze([
  'station', 'station_agent', 'payout', 'cash_out', 'cashout',
  'high_value_helper', 'money', 'money_tier', 'aml',
]);

function normalizePurpose(raw) {
  if (typeof raw !== 'string') return 'base';
  const purpose = raw.trim().toLowerCase().replace(/[\s-]+/g, '_');
  return purpose || 'base';
}

function envMinor(name, fallback) {
  const raw = Number.parseInt(process.env[name], 10);
  return Number.isFinite(raw) && raw >= 0 ? raw : fallback;
}

/** Provider cost per session, USD minor units. */
function providerCostMinor(tier) {
  return tier === 'money'
    ? envMinor('DIDIT_MONEY_WORKFLOW_COST_MINOR', 63)
    : envMinor('DIDIT_BASE_WORKFLOW_COST_MINOR', 43);
}

/**
 * Resolve the workflow tier for a user. `signals` are server-derived
 * booleans (see routingSignalsQuery); `purpose` is the client request.
 */
function resolveRouting({ purpose, signals = {}, enforcementRequired = false } = {}) {
  const normalized = normalizePurpose(purpose);
  const reasons = [];
  if (signals.isStationOwner || signals.isStationAgent) reasons.push('station');
  if (signals.hasPayout) reasons.push('payout');
  if (signals.hasCashOut) reasons.push('cash_out');
  if (signals.isHighValueHelper) reasons.push('high_value_helper');
  if (MONEY_PURPOSES.includes(normalized)) reasons.push(`purpose:${normalized}`);
  const tier = reasons.length ? 'money' : 'base';
  return {
    tier,
    purpose: normalized,
    reasons,
    // A verification is "required" (first one free) when the account is
    // enforcement-gated or the session serves a money tier.
    required: Boolean(enforcementRequired) || tier === 'money',
    providerCostMinor: providerCostMinor(tier),
    currency: 'USD',
  };
}

/**
 * Price quote for one verification. `priorVerifiedCount` counts verified
 * ledger events already on file for the user.
 */
function pricingQuote(routing, { priorVerifiedCount = 0 } = {}) {
  const firstRequiredFree = routing.required && Number(priorVerifiedCount) === 0;
  if (firstRequiredFree) {
    return {
      amountMinor: 0, creditAmountMinor: 0, currency: 'USD',
      firstRequiredFree: true, bonusCreditAllowed: false,
    };
  }
  const verify = require('../pricing/pricingRegistry').verifyPrice({});
  return {
    amountMinor: verify.optionalMinorUsd,
    creditAmountMinor: verify.optionalCreditMinorUsd,
    currency: 'USD',
    firstRequiredFree: false,
    // Bonus Credit buys an optional badge only, never money-tier AML.
    bonusCreditAllowed: routing.tier !== 'money',
  };
}

/**
 * Workflow id for a tier. Money fails closed (null) when
 * DIDIT_MONEY_WORKFLOW_ID is unset; base keeps its configured/default id.
 */
function workflowIdForTier(tier, env = process.env) {
  if (tier === 'money') {
    const id = typeof env.DIDIT_MONEY_WORKFLOW_ID === 'string'
      ? env.DIDIT_MONEY_WORKFLOW_ID.trim() : '';
    return id || null;
  }
  const id = typeof env.DIDIT_WORKFLOW_ID === 'string' ? env.DIDIT_WORKFLOW_ID.trim() : '';
  return id || DEFAULT_BASE_WORKFLOW_ID;
}

/**
 * Server-derived money signals for one user, as EXISTS subqueries so the
 * caller can fold them into its existing locked user read (one query, no
 * extra round trip, no race between the signal read and the mint).
 * High-value helper (flippable D-DIDIT-1): a paid helper tier, or a
 * Credit participant ticket cap at/above $1,000.
 */
const SIGNAL_COLUMNS_SQL = `
  EXISTS (SELECT 1 FROM credit_stations cs
           WHERE cs.owner_user_id = users.id AND cs.status <> 'closed') AS sig_station_owner,
  EXISTS (SELECT 1 FROM helper_profiles hp
           WHERE hp.user_id = users.id AND hp.stripe_payouts_enabled) AS sig_payout,
  EXISTS (SELECT 1 FROM credit_participants cp
           WHERE cp.user_id = users.id AND cp.status IN ('pending', 'active')) AS sig_cash_out,
  EXISTS (SELECT 1 FROM credit_cashout_requests cr
           WHERE cr.user_id = users.id) AS sig_cashout_history,
  EXISTS (SELECT 1 FROM helper_profiles hp2
           WHERE hp2.user_id = users.id
             AND lower(COALESCE(hp2.tier, 'free')) IN ('pro', 'premium', 'elite', 'business')) AS sig_high_value_tier,
  EXISTS (SELECT 1 FROM credit_participants cp2
           WHERE cp2.user_id = users.id AND cp2.status IN ('pending', 'active')
             AND COALESCE(cp2.max_ticket_cents, 0) >= 100000) AS sig_high_value_ticket,
  (SELECT COUNT(*) FROM verification_event_ledger vel
    WHERE vel.user_id = users.id AND vel.result = 'verified') AS ledger_verified_count,
  (SELECT COUNT(*) FROM verification_event_ledger vel2
    WHERE vel2.user_id = users.id AND vel2.result = 'verified'
      AND vel2.workflow_tier = 'money') AS ledger_money_verified_count`;

function signalsFromRow(row = {}) {
  return {
    isStationOwner: Boolean(row.sig_station_owner),
    // Station agents are the station owner today; a distinct agent table
    // folds in here without changing callers.
    isStationAgent: Boolean(row.sig_station_agent),
    hasPayout: Boolean(row.sig_payout),
    hasCashOut: Boolean(row.sig_cash_out) || Boolean(row.sig_cashout_history),
    isHighValueHelper: Boolean(row.sig_high_value_tier) || Boolean(row.sig_high_value_ticket),
  };
}

module.exports = {
  DEFAULT_BASE_WORKFLOW_ID,
  MONEY_PURPOSES,
  normalizePurpose,
  providerCostMinor,
  resolveRouting,
  pricingQuote,
  workflowIdForTier,
  SIGNAL_COLUMNS_SQL,
  signalsFromRow,
};
