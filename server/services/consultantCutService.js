'use strict';

const { userContactRead: contactRead } = require('../security/userContactRead');
const CUT_CONTACT = [{ alias: 'u', prefix: 'contact', fields: { email: 'email' }, deleted: 'null' }];
// G10-8 (D-938, D-963): the OxSteed consultant cut floor.
//
// The floor is a platform_settings value so an admin can adjust it
// through the existing settings change-request flow (audited there):
//   consultant_oxsteed_cut_floor_bps, basis points, default 1000 (10%).
//
// Rules:
//   - A consultant saving a cut below the floor does not change their
//     stored cut; it opens (or refreshes) one pending
//     consultant_cut_requests row for an admin to approve or deny.
//   - An admin approval applies the requested cut and records it as the
//     profile's cut_below_floor_approved_bps.
//   - At money time the effective cut is max(floor, stored) UNLESS the
//     stored cut equals the admin-approved below-floor value, so a
//     grandfathered 0 cut pays the floor and an approved exception pays
//     what was approved. An explicit admin-assigned cut on a referral is
//     floored the same way (2026-12-12 audit F1b): it used to stand as
//     written, so an explicit 0 bps cut paid OxSteed nothing.

const { readSettingRaw } = require('./platformSettingsCache');

const CUT_FLOOR_SETTING_KEY = 'consultant_oxsteed_cut_floor_bps';
// Default OxSteed cut for a consultant with no stored cut: the pricing
// registry consulting rule, so the public page and the money path agree.
function defaultCutBps() {
  return require('../pricing/pricingRegistry').currentRule('consulting', { currency: 'USD' }).rateBps ?? 2000;
}
const DEFAULT_CUT_FLOOR_BPS = 1000;

// G10-8 residual (Dec 6 audit, item 13): the other two self-set money
// controls get the same floor treatment as the cut, as platform settings
// an admin adjusts through the audited settings change-request flow:
//   consultant_minimum_package_price_floor_cents, default 10000 ($100,
//     the cheapest consulting package, 'initial', at 10000 cents).
//     A consultant's minimum package price is stored at max(floor, asked):
//     the floor only ever raises their stated minimum.
//   consultant_active_referral_limit_cap, default 12 (the existing
//     default referral limit). A consultant's active referral limit is
//     stored at min(cap, asked): the cap only ever lowers their stated
//     ceiling, so one profile cannot hoard referrals. A limit of 0 still
//     means "take no new referrals" and is untouched by the cap.
const MIN_PACKAGE_PRICE_FLOOR_SETTING_KEY = 'consultant_minimum_package_price_floor_cents';
const DEFAULT_MIN_PACKAGE_PRICE_FLOOR_CENTS = 10000;
const ACTIVE_REFERRAL_LIMIT_CAP_SETTING_KEY = 'consultant_active_referral_limit_cap';
const DEFAULT_ACTIVE_REFERRAL_LIMIT_CAP = 12;

function clampNonNegativeInt(value) {
  const parsed = parseInt(value, 10);
  if (!Number.isFinite(parsed)) return null;
  return Math.max(0, parsed);
}

async function getMinPackagePriceFloorCents() {
  const raw = await readSettingRaw(MIN_PACKAGE_PRICE_FLOOR_SETTING_KEY);
  const parsed = clampNonNegativeInt(raw);
  return parsed == null ? DEFAULT_MIN_PACKAGE_PRICE_FLOOR_CENTS : parsed;
}

async function getActiveReferralLimitCap() {
  const raw = await readSettingRaw(ACTIVE_REFERRAL_LIMIT_CAP_SETTING_KEY);
  const parsed = clampNonNegativeInt(raw);
  return parsed == null ? DEFAULT_ACTIVE_REFERRAL_LIMIT_CAP : parsed;
}

// The stored values after the floor/cap: the floor raises a too-low
// minimum price, the cap lowers a too-high referral limit.
function effectiveMinPackagePriceCents(askedCents, floorCents) {
  const asked = clampNonNegativeInt(askedCents) ?? 0;
  const floor = clampNonNegativeInt(floorCents) ?? DEFAULT_MIN_PACKAGE_PRICE_FLOOR_CENTS;
  // D-1445: zero means "no minimum set", not a price below the floor.
  // The readiness gate (pricing_set) needs 0 to stay representable as
  // unset, or a consultant could never clear their minimum price and
  // readiness could never flip back. Only a positive price below the
  // floor is raised to it.
  if (asked === 0) return 0;
  return Math.max(floor, asked);
}

function effectiveReferralLimit(askedLimit, cap) {
  const asked = clampNonNegativeInt(askedLimit) ?? DEFAULT_ACTIVE_REFERRAL_LIMIT_CAP;
  const limit = clampNonNegativeInt(cap) ?? DEFAULT_ACTIVE_REFERRAL_LIMIT_CAP;
  return Math.min(limit, asked);
}

function clampCutBps(value) {
  const parsed = parseInt(value, 10);
  if (!Number.isFinite(parsed)) return null;
  return Math.max(0, Math.min(10000, parsed));
}

async function getCutFloorBps() {
  const raw = await readSettingRaw(CUT_FLOOR_SETTING_KEY);
  const parsed = clampCutBps(raw);
  return parsed == null ? DEFAULT_CUT_FLOOR_BPS : parsed;
}

// The cut the money path actually pays on. storedBps is the profile's
// default_oxsteed_cut_bps (or a referral's assigned cut already floored
// at assignment); approvedBelowFloorBps is the profile's
// cut_below_floor_approved_bps, honoured only while the stored cut still
// equals it — a later self-service change to a different cut loses the
// exemption by construction.
function effectiveCutBps(storedBps, floorBps, approvedBelowFloorBps) {
  const stored = clampCutBps(storedBps) ?? 0;
  const floor = clampCutBps(floorBps) ?? DEFAULT_CUT_FLOOR_BPS;
  const approved = clampCutBps(approvedBelowFloorBps);
  if (approved != null && stored === approved) return stored;
  return Math.max(floor, stored);
}

// Every cut change is appended here: consultant self-service sets,
// below-floor requests, and admin approvals/denials. The settings
// change-request flow audits floor changes separately.
async function logCutChange(client, { consultantId, actorId, actorRole, action, previousBps, newBps, note }) {
  await client.query(
    `INSERT INTO consultant_cut_audit (consultant_id, actor_id, actor_role, action, previous_bps, new_bps, note)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [
      consultantId,
      actorId || null,
      actorRole,
      action,
      previousBps == null ? null : clampCutBps(previousBps),
      newBps == null ? null : clampCutBps(newBps),
      note == null ? null : String(note).slice(0, 1000),
    ]
  );
}

async function getPendingCutRequest(client, consultantId) {
  const { rows } = await client.query(
    `SELECT r.*, u.first_name, u.last_name, ${contactRead.encrypted ? contactRead.projectJoined(CUT_CONTACT) : 'u.email'}
       FROM consultant_cut_requests r
       JOIN users u ON u.id = r.consultant_id
      WHERE r.consultant_id = $1 AND r.status = 'pending'
      ORDER BY r.created_at DESC LIMIT 1`,
    [consultantId]
  );
  return contactRead.hydrateJoined(rows[0], CUT_CONTACT) || null;
}

async function listPendingCutRequests(client) {
  const { rows } = await client.query(
    `SELECT r.*, u.first_name, u.last_name, ${contactRead.encrypted ? contactRead.projectJoined(CUT_CONTACT) : 'u.email'},
            p.default_oxsteed_cut_bps AS current_cut_bps
       FROM consultant_cut_requests r
       JOIN users u ON u.id = r.consultant_id
       LEFT JOIN consultant_contractor_profiles p ON p.user_id = r.consultant_id
      WHERE r.status = 'pending'
      ORDER BY r.created_at ASC`
  );
  return rows.map(row => contactRead.hydrateJoined(row, CUT_CONTACT));
}

module.exports = {
  CUT_FLOOR_SETTING_KEY,
  defaultCutBps,
  DEFAULT_CUT_FLOOR_BPS,
  MIN_PACKAGE_PRICE_FLOOR_SETTING_KEY,
  DEFAULT_MIN_PACKAGE_PRICE_FLOOR_CENTS,
  ACTIVE_REFERRAL_LIMIT_CAP_SETTING_KEY,
  DEFAULT_ACTIVE_REFERRAL_LIMIT_CAP,
  clampCutBps,
  getCutFloorBps,
  getMinPackagePriceFloorCents,
  getActiveReferralLimitCap,
  effectiveMinPackagePriceCents,
  effectiveReferralLimit,
  effectiveCutBps,
  logCutChange,
  getPendingCutRequest,
  listPendingCutRequests,
};
