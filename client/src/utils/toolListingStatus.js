// Owner-facing activation status for a tool listing (Group 11 item 555).
// The server computes `activation_status` in GET /tool-rentals/me from the
// every browse gate (grant, email, onboarding, payment method, hold,
// availability) and carries activation_reason; deriveActivationStatus
// mirrors the flags available client-side for listings without it.
// Precedence: moderation hold > owner access pending > setup > turned
// off > published.
// Unknown or missing input never reads as published.

// Keep in sync with server/routes/toolRentals.js (GET /me).
export function deriveActivationStatus(listing = {}) {
  if (listing.moderation_hold === true) return 'blocked_hold';
  if (listing.damage_hold === true) return 'blocked_hold';
  if (listing.publication_blocked === true) return 'blocked_access';
  if (listing.owner_payment_configured === false) return 'blocked_setup';
  if (listing.is_available === false) return 'unavailable';
  return 'published';
}

export function activationStatus(listing = {}) {
  const known = ['published', 'blocked_access', 'blocked_hold', 'blocked_setup', 'unavailable'];
  if (known.includes(listing.activation_status)) return listing.activation_status;
  return deriveActivationStatus(listing);
}

const LABEL_KEYS = Object.freeze({
  published: 'toolRentals.activationPublished',
  blocked_access: 'toolRentals.activationBlockedAccess',
  blocked_hold: 'toolRentals.activationBlockedHold',
  blocked_setup: 'toolRentals.activationBlockedSetup',
  unavailable: 'toolRentals.activationUnavailable',
});

// G11R-A7: why browse hides the listing, in owner-facing words.
const REASON_LABEL_KEYS = Object.freeze({
  moderation_hold: 'toolRentals.activationReasonModerationHold',
  owner_access: 'toolRentals.activationReasonOwnerAccess',
  email_not_verified: 'toolRentals.activationReasonEmailNotVerified',
  onboarding_incomplete: 'toolRentals.activationReasonOnboardingIncomplete',
  turned_off: 'toolRentals.activationReasonTurnedOff',
  payment_method_missing: 'toolRentals.activationReasonPaymentMethodMissing',
  damage_hold: 'toolRentals.activationReasonDamageHold',
});

export function activationReasonLabelKey(reason) {
  return REASON_LABEL_KEYS[reason] || null;
}

export function activationStatusLabelKey(status) {
  return LABEL_KEYS[status] || LABEL_KEYS.unavailable;
}

// Badge dot color per status; published is the only green state.
export function activationStatusTone(status) {
  if (status === 'published') return '#22c55e';
  if (status === 'blocked_hold') return '#ef4444';
  return '#f59e0b';
}
