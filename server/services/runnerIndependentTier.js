'use strict';

// Runner Phase 4 checkpoint 1 (D-2398..D-2401): the single eligibility
// truth for the invite-only independent tier. Employee eligibility stays
// with restaurant membership + runner permissions; independent
// eligibility is decided here and nowhere else, so offers, claim, and
// the eligibility card can never disagree. Decline history is never an
// input: declining an offer cannot hidden-penalize a runner (spec
// Phase 4 acceptance). Money fails closed: a cash job needs bond cover
// in the job currency, and no bond collection leg exists yet, so cash
// eligibility stays blocked until that leg lands rather than being
// asserted by a manager.

const VEHICLE_TYPES = new Set(['bicycle', 'moto', 'car', 'van', 'on_foot']);
const PROFILE_STATUSES = new Set(['invited', 'active', 'suspended', 'revoked']);
const STORE_STATUSES = new Set(['invited', 'active', 'paused', 'revoked']);

function normalizeVehicleType(value) {
  const raw = typeof value === 'string' ? value.trim().toLowerCase().replace(/[\s-]+/g, '_') : '';
  return VEHICLE_TYPES.has(raw) ? raw : null;
}

function cents(value) {
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 ? n : 0;
}

// Identity truth comes from the account verification state (Didit /
// identity_verified), never from a manager assertion in this tier.
function identityVerified(user) {
  if (!user) return false;
  return Boolean(user.identity_verified || user.id_verified
    || user.didit_status === 'verified');
}

// Evaluate one independent runner against one store, optionally for one
// offer. Returns named blockers in a stable order; eligible means no
// blockers for that scope. Without an offer, cash/bond/capacity are
// reported as limits, not blockers, so the card can show what remains.
function evaluateIndependentEligibility({ profile, store, settings, user, offer = null, activeJobs = 0 } = {}) {
  const blockers = [];
  if (!profile || profile.status === 'revoked') blockers.push('not_invited');
  else if (profile.status === 'suspended') blockers.push('suspended');
  if (!store || store.status === 'revoked') blockers.push('store_not_invited');
  else if (store.status === 'paused') blockers.push('store_paused');
  if (!settings || settings.independent_offers_enabled !== true) blockers.push('store_not_opted_in');
  if (!identityVerified(user)) blockers.push('identity_unverified');
  if (!profile?.vehicle_type) blockers.push('vehicle_missing');
  else if (!profile.vehicle_verified_at) blockers.push('vehicle_unverified');

  const maxActiveJobs = Math.min(10, Math.max(1, Number(profile?.max_active_jobs) || 2));
  const maxCashCents = cents(profile?.max_cash_cents);
  const storeMaxCashCents = settings?.max_cash_cents == null ? null : cents(settings.max_cash_cents);
  const effectiveMaxCashCents = storeMaxCashCents == null
    ? maxCashCents : Math.min(maxCashCents, storeMaxCashCents);
  const bondAvailableCents = cents(profile?.bond_available_cents);
  const bondReservedCents = cents(profile?.bond_reserved_cents);
  const bondFreeCents = Math.max(0, bondAvailableCents - bondReservedCents);
  const bondCurrency = profile?.bond_currency || null;

  if (offer) {
    if (Number(activeJobs) >= maxActiveJobs) blockers.push('capacity_reached');
    const cashDueCents = offer.cash_collection_required ? cents(offer.cash_due_cents ?? offer.total_cents) : 0;
    if (cashDueCents > 0) {
      if (cashDueCents > effectiveMaxCashCents) blockers.push('cash_limit_exceeded');
      // Bond cover must be provable in the job currency; a bond in
      // another currency without an FX event proves nothing.
      if (!bondCurrency || bondCurrency !== (offer.currency_code || null)
        || bondFreeCents < cashDueCents) {
        blockers.push('bond_cover_insufficient');
      }
    }
  }

  return {
    eligible: blockers.length === 0,
    blockers,
    limits: {
      max_active_jobs: maxActiveJobs,
      max_cash_cents: effectiveMaxCashCents,
      bond_currency: bondCurrency,
      bond_available_cents: bondAvailableCents,
      bond_reserved_cents: bondReservedCents,
      bond_free_cents: bondFreeCents,
    },
  };
}

// Pre-claim payout transparency for an offer: what the runner earns,
// what cash they must remit, and what bond exposure claiming creates.
// Same projection for employee and independent offers (one job contract).
function offerPayoutTransparency(offer) {
  const fee = cents(offer?.delivery_fee_cents);
  const tip = cents(offer?.tip_cents);
  const cashDue = offer?.cash_collection_required ? cents(offer.cash_due_cents ?? offer.total_cents) : 0;
  return {
    payout_cents: fee + tip,
    delivery_fee_cents: fee,
    tip_cents: tip,
    cash_due_cents: cashDue,
    bond_exposure_cents: cashDue,
    currency_code: offer?.currency_code || null,
  };
}

function projectIndependentProfile(row) {
  if (!row) return null;
  return {
    status: PROFILE_STATUSES.has(row.status) ? row.status : 'invited',
    vehicle_type: normalizeVehicleType(row.vehicle_type),
    vehicle_verified: Boolean(row.vehicle_verified_at),
    max_active_jobs: Math.min(10, Math.max(1, Number(row.max_active_jobs) || 2)),
    max_cash_cents: cents(row.max_cash_cents),
    bond_currency: row.bond_currency || null,
    bond_available_cents: cents(row.bond_available_cents),
    bond_reserved_cents: cents(row.bond_reserved_cents),
    suspended_reason: row.status === 'suspended' ? (row.suspended_reason || null) : null,
    appeal_status: row.appeal_status || null,
    invited_at: row.invited_at || null,
  };
}

module.exports = {
  VEHICLE_TYPES,
  PROFILE_STATUSES,
  STORE_STATUSES,
  normalizeVehicleType,
  identityVerified,
  evaluateIndependentEligibility,
  offerPayoutTransparency,
  projectIndependentProfile,
};
