'use strict';

const { userContactRead: contactRead } = require('../security/userContactRead');
const ELIGIBILITY_CONTACT = [{ alias: 'u', prefix: 'contact', fields: { email: 'email' }, deleted: 'null' }];
// Group 10 audit 2026-12-12 (F1b, assignment bypass cluster): ONE shared
// eligibility gate for every consultant assignment write. The named
// paths each carried their own predicate (approved profile here, grant
// there, accepting/capacity only on the business-launch referral path),
// and sibling paths around them checked nothing, so an unapproved or
// grant-revoked consultant could still be assigned through the legacy
// admin, all-phases, scheduling, and addressed-intake doors.
//
// Eligibility is: an approved, active contractor profile on an active,
// non-deleted, non-banned, non-suspended user, plus the paying-client
// grant in enforce mode (checkPayingAccess, the same gate booking
// uses). Callers on the referral paths additionally require
// accepting-new-referrals and capacity (active-referral limit, minimum
// package price, bookable availability), matching the main
// business-launch assignment path. Invite-only stays unseen: a
// consultant who fails this gate is never offered as an option and
// never assigned.
//
// Returns { eligible: true, profile } or
// { eligible: false, code, profile? } and never throws for a plain
// ineligible consultant; infrastructure errors still throw so callers
// fail closed.

const { consultantEnforcement } = require('./access/flags');
const { checkPayingAccess } = require('./access/consultantGate');
const { checkConsultantCapacity } = require('../utils/consultingCapacity');
const { minimumPackageGate } = require('./consultantPricingCurrency');

const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function isUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value);
}

async function checkConsultantEligibility(queryable, consultantUserId, options = {}) {
  const {
    requireAccepting = false,
    requireCapacity = false,
    excludeRequestId = null,
    packagePriceCents = null,
    packagePriceCurrency = 'USD',
    lockProfile = false,
    lockGrant = false,
    requireGrant = true,
  } = options;

  if (!consultantUserId) {
    return { eligible: false, code: 'consultant_profile_not_approved' };
  }

  const { rows: [profileRow] } = await queryable.query(
    `SELECT p.*, ${contactRead.encrypted ? contactRead.projectJoined(ELIGIBILITY_CONTACT) : 'u.email AS email'}, u.first_name AS first_name, u.last_name AS last_name
       FROM consultant_contractor_profiles p
       JOIN users u ON u.id = p.user_id
      WHERE p.user_id = $1
        AND p.approval_status = 'approved'
        AND p.is_active = TRUE
        AND u.is_active = TRUE
        AND u.deleted_at IS NULL
        AND NOT COALESCE(u.is_banned, FALSE)
        AND (NOT COALESCE(u.is_suspended, FALSE) OR u.suspended_until <= NOW())
      ${lockProfile ? 'FOR UPDATE OF p' : ''}`,
    [consultantUserId],
  );
  const profile = contactRead.hydrateJoined(profileRow, ELIGIBILITY_CONTACT);
  if (!profile) {
    return { eligible: false, code: 'consultant_profile_not_approved' };
  }
  if (requireAccepting && profile.accepts_new_referrals === false) {
    return { eligible: false, code: 'consultant_not_accepting', profile };
  }

  // requireGrant=false is for the booking doors, where the grant leg
  // keeps its existing shape (non-admin check, audited admin bypass
  // D-1404) and this gate supplies the missing approval leg.
  if (requireGrant && consultantEnforcement() === 'enforce') {
    const decision = lockGrant
      ? await checkPayingAccess(consultantUserId, { client: queryable, lockGrant: true })
      : await checkPayingAccess(consultantUserId);
    if (!decision.allowed) {
      return { eligible: false, code: 'consultant_access_inactive', profile };
    }
  }

  if (requireCapacity) {
    const limit = Number(profile.active_referral_limit);
    if (Number.isFinite(limit) && limit >= 0) {
      const { rows: [countRow] } = await queryable.query(
        `SELECT COUNT(*)::int AS active_referrals
           FROM consulting_requests
          WHERE consultant_assigned_id = $1
            AND ($2::uuid IS NULL OR id <> $2)
            AND consultant_assignment_status NOT IN ('unassigned', 'lost', 'completed', 'declined')`,
        [consultantUserId, excludeRequestId],
      );
      if (Number(countRow?.active_referrals || 0) >= limit) {
        return { eligible: false, code: 'consultant_at_capacity', profile };
      }
    }
    if (packagePriceCents != null) {
      // D-2291: the stored minimum carries its own currency; convert it
      // into the catalog currency at the admin-posted FX rate before
      // comparing, and fail closed (not matchable) when no rate exists.
      // Never compare minor units across currencies raw.
      const gate = await minimumPackageGate(queryable, profile, packagePriceCents, packagePriceCurrency);
      if (!gate.ok) {
        return { eligible: false, code: gate.code, profile };
      }
    }
    const capacity = await checkConsultantCapacity(queryable, consultantUserId);
    if (!capacity.available) {
      return { eligible: false, code: 'consultant_no_availability', profile };
    }
  }

  return { eligible: true, profile };
}

// Legacy assignment doors address the consultant by the BIGINT
// consultants.id. Resolve it to the user id, then run the same gate;
// the legacy row alone is never eligibility.
async function checkLegacyConsultantEligibility(queryable, legacyConsultantId, options = {}) {
  const { rows: [legacy] } = await queryable.query(
    `SELECT c.id, c.user_id
       FROM consultants c
       JOIN users u ON u.id = c.user_id
      WHERE c.id = $1
        AND c.status = 'active'
        AND u.deleted_at IS NULL
        AND u.is_active = TRUE
        AND u.email_verified = TRUE
        AND u.onboarding_completed = TRUE`,
    [legacyConsultantId],
  );
  if (!legacy) {
    return { eligible: false, code: 'consultant_not_found', legacy: null };
  }
  const result = await checkConsultantEligibility(queryable, legacy.user_id, options);
  return { ...result, legacy };
}

module.exports = { checkConsultantEligibility, checkLegacyConsultantEligibility, isUuid };
