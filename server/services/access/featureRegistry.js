'use strict';

/**
 * Access control center registry: loads platform_features (+ license
 * records) into a short-lived in-memory cache, resolves the effective level of
 * every feature and decides whether a given person may use it.
 *
 * Resolution order (fails closed):
 *   1. Legacy env flag kill switch (see featureCatalog envMode) -> off.
 *   2. The database level. A licensed feature set to public or pro without a
 *      valid, unexpired license record is treated as invite_only.
 *   3. The sector level (platform_sectors). The effective level is the
 *      STRICTER of the feature level and its sector level, so a sector switch
 *      can close a feature but never opens one: a licensed feature without a
 *      valid license stays invite_only whatever its sector says.
 *   4. Per person, both parts must pass. Feature part: off -> nobody;
 *      public -> everyone; pro -> Pro access or a feature admission;
 *      invite_only -> a feature admission (grant, parent grant, bridged
 *      legacy admission, restaurant scope). Sector part: the same, where a
 *      sector grant or an explicit admission to this feature both count.
 *      Admins pass pro and invite_only (so they can operate the feature) but
 *      never off.
 *   5. Control-state slice 2 (D-1237): an invite admission opens a
 *      non-public feature only with a fresh verified Didit
 *      (inviteIdentityGate). Pro-paying and admin access are not invite
 *      access and are not gated; a failed identity check denies with the
 *      gate's reason code (identity_verification_required /
 *      identity_verification_stale).
 *
 * Cache: the registry snapshot lives for CACHE_TTL_MS and is reloaded on the
 * next read after that; every admin write calls invalidate() so the writing
 * instance sees the change immediately and other instances within the TTL.
 * Person-level decisions (grants and bridges) are cached per user for
 * USER_CACHE_TTL_MS and dropped by invalidateUser() on grant/revoke.
 */

const pool = require('../../db');
const licenseActivation=require('../../security/featureLicenseActivation');
const {projectLicenseNumber,hydrateFeatureLicenseRow}=require('../../security/featureLicenseFields');
const logger = require('../../utils/logger');
const { envFlagEnabled } = require('../../middleware/featureFlags');
const { hasProAccess } = require('../../utils/trial');
const { FEATURES, LEVELS, getFeatureDefinition } = require('./featureCatalog');
const { identityGateForContext } = require('./inviteIdentityGate');
const { countryAllows, verifiedCountryOf } = require('./countryRules');
const {
  SECTORS,
  RECOMMENDED_STARTER,
  NEW_USER_DAYS_DEFAULT,
  NEW_USER_DAYS_MAX,
  getSectorDefinition,
  sectorKeyForFeature,
  stricterLevel,
} = require('./sectorCatalog');

const CACHE_TTL_MS = 10_000;
const USER_CACHE_TTL_MS = 30_000;
const USER_CACHE_MAX = 5000;
const PREVIEW_AS = Object.freeze(['guest', 'free', 'pro', 'invited']);
const ADMIN_ROLES = new Set(['admin', 'super_admin']);

let snapshot = null; // Map key -> { level, requiresLicense, license, updatedAt, updatedBy }
let snapshotAt = 0;
let loading = null;
let seeded = false;
let started = false;
let sectorSnapshot = null; // Map sectorKey -> { level, updatedAt, updatedBy }
let starterConfig = null; // { enabled, sectorKeys:string[], newUserDays, updatedAt, updatedBy }
let snapshotVerified=false, sectorVerified=false, countryRulesVerified=false;
let countryRules = new Map(); // featureKey -> string[] (empty / missing = everywhere), D-1554
const userCache = new Map();
const userContextInFlight = new Map(); // dedupe concurrent loads (Sentry 3Y N+1) // `${userId}` -> { at, grants:Set, sectorGrants:Set, pro, createdAt, role, bridges:Map }

function defaultSectorSnapshot() {
  return new Map(SECTORS.map((s) => [s.key, { level: s.defaultLevel, updatedAt: null, updatedBy: null }]));
}

function defaultStarter() {
  return { enabled: true, sectorKeys: [...RECOMMENDED_STARTER], newUserDays: NEW_USER_DAYS_DEFAULT, updatedAt: null, updatedBy: null };
}

async function loadSectors() {
  sectorVerified=false;
  const nextSectors = defaultSectorSnapshot();
  let nextStarter = defaultStarter();
  try {
    const [sectorRes, starterRes] = await Promise.all([
      pool.query('SELECT key, access_level, updated_at, updated_by FROM platform_sectors'),
      pool.query('SELECT enabled, sector_keys, new_user_days, updated_at, updated_by FROM platform_starter_set WHERE id = 1'),
    ]);
    for (const row of sectorRes?.rows || []) {
      const def = getSectorDefinition(row.key);
      if (!def) continue;
      nextSectors.set(row.key, {
        // Staff-only sectors keep their fixed level; unknown values fail closed.
        level: def.staffOnly ? def.defaultLevel : (LEVELS.includes(row.access_level) ? row.access_level : 'off'),
        updatedAt: row.updated_at || null,
        updatedBy: row.updated_by || null,
      });
    }
    const st = starterRes?.rows?.[0];
    if (st && Array.isArray(st.sector_keys)) {
      const days = Number.parseInt(st.new_user_days, 10);
      nextStarter = {
        enabled: st.enabled !== false,
        sectorKeys: st.sector_keys.filter((k) => getSectorDefinition(k) && !getSectorDefinition(k).staffOnly),
        newUserDays: Number.isFinite(days) && days > 0 ? Math.min(days, NEW_USER_DAYS_MAX) : NEW_USER_DAYS_DEFAULT,
        updatedAt: st.updated_at || null,
        updatedBy: st.updated_by || null,
      };
    }
    sectorVerified=true;
  } catch (err) {
    // Keep the last good sector levels; with none, the catalog defaults.
    logger.warn?.('featureRegistry: sector load failed', { error: err.message });
    if (sectorSnapshot) return;
  }
  sectorSnapshot = nextSectors;
  starterConfig = nextStarter;
}

function defaultRow(def) {
  return { level: def.defaultLevel, requiresLicense: def.requiresLicense, license: null, legalHold: false, legalHoldReason: null, updatedAt: null, updatedBy: null };
}

function defaultSnapshot() {
  return new Map(FEATURES.map((def) => [def.key, defaultRow(def)]));
}

async function seedMissing() {
  if (seeded) return;
  const keys = FEATURES.map((f) => f.key);
  const sectors = FEATURES.map((f) => f.sector);
  const levels = FEATURES.map((f) => f.defaultLevel);
  const licensed = FEATURES.map((f) => f.requiresLicense);
  await pool.query(
    `INSERT INTO platform_features (key, sector, access_level, requires_license)
     SELECT * FROM unnest($1::text[], $2::text[], $3::text[], $4::boolean[])
     ON CONFLICT (key) DO NOTHING`,
    [keys, sectors, levels, licensed],
  );
  seeded = true;
}

async function loadSnapshot() {
  snapshotVerified=false;
  const next = defaultSnapshot();
  await loadSectors();
  try {
    await seedMissing();
    const { rows } = await pool.query(
      `SELECT f.key, f.access_level, f.requires_license, f.updated_at, f.updated_by,
              f.legal_hold, f.legal_hold_reason,
              l.license_type, ${projectLicenseNumber()}, l.region, l.expires_at, l.document_ref,
              l.notes, l.recorded_by, l.recorded_at
         FROM platform_features f
         LEFT JOIN platform_feature_licenses l ON l.feature_key = f.key`,
    );
    for (const storedRow of rows || []) {
      const row=hydrateFeatureLicenseRow(storedRow);
      const def = getFeatureDefinition(row.key);
      if (!def) continue; // retired key: ignored, never exposed
      next.set(row.key, {
        level: LEVELS.includes(row.access_level) ? row.access_level : 'off',
        // A catalog-licensed feature can never be un-licensed by a row.
        requiresLicense: def.requiresLicense || row.requires_license === true,
        license: row.license_number ? {
          type: row.license_type,
          number: row.license_number,
          region: row.region,
          expiresAt: row.expires_at,
          documentRef: row.document_ref,
          notes: row.notes,
          recordedBy: row.recorded_by,
          recordedAt: row.recorded_at,
        } : null,
        ...(row.license_number_unavailable?{licenseUnavailable:true}:{}),
        // Slice 4 (D-1232): the legal-clearance hold rides the registry
        // snapshot so list/getFeature can show it without a second query.
        legalHold: row.legal_hold === true,
        legalHoldReason: row.legal_hold_reason || null,
        updatedAt: row.updated_at,
        updatedBy: row.updated_by,
      });
    }
    snapshotVerified=true;
  } catch (err) {
    // Fail closed to the catalog seed (licensed -> invite_only, intentionally
    // off -> off). Never fail open to public for a licensed feature.
    logger.warn?.('featureRegistry: load failed, using catalog defaults', { error: err.message });
    if (snapshot && !licenseActivation.strictRead) return snapshot;
    if(licenseActivation.strictRead){
      // Do not reuse a possibly valid license after a strict registry
      // refresh fails. Preserve all previously observed levels, holds and
      // other rules; mark affected license data unavailable. The existing
      // license lock resolves public/pro to invite_only, never a widening.
      const prior=snapshot||next;
      for(const [key,row] of prior){
        next.set(key,(row.requiresLicense||row.license||row.licenseUnavailable)
          ?{...row,license:null,licenseUnavailable:true}:row);
      }
    }
  }
  await loadCountryRules();
  snapshot = next;
  snapshotAt = Date.now();
  return snapshot;
}

// D-1554: admin-set allowed countries per feature. Missing rows mean
// everywhere. A failed read keeps the last good rules (never silently
// widens a feature that was restricted on this instance).
async function loadCountryRules() {
  countryRulesVerified=false;
  try {
    const { rows } = await pool.query('SELECT feature_key, countries FROM platform_feature_countries');
    const next = new Map();
    for (const row of rows || []) {
      if (!row || !row.feature_key || !getFeatureDefinition(row.feature_key)) continue;
      const list = Array.isArray(row.countries) ? row.countries.filter((c) => /^[A-Z]{2}$/.test(String(c))) : [];
      if (list.length) next.set(row.feature_key, list);
    }
    countryRules = next;
    countryRulesVerified=true;
  } catch (err) {
    logger.warn?.('featureRegistry: country rules load failed', { error: err.message });
  }
}

/** Current allowed-country rules (Map featureKey -> string[]). */
function getCountryRulesSync() {
  return countryRules;
}

async function getRegistry() {
  if (snapshot && Date.now() - snapshotAt < CACHE_TTL_MS) return snapshot;
  if (!loading) loading = loadSnapshot().finally(() => { loading = null; });
  return loading;
}

/** Last loaded snapshot (or catalog defaults) for synchronous callers. */
function getRegistrySync() {
  // Background refresh only once the server started the registry, so
  // synchronous callers (launch flags, legacy env helpers) never issue DB
  // queries in scripts or unit tests that load these modules.
  if (started && (!snapshot || Date.now() - snapshotAt >= CACHE_TTL_MS)) {
    getRegistry().catch(() => {});
  }
  return snapshot || defaultSnapshot();
}

// A visual startup optimization may decline unsettled policy rather than
// display a stale guest snapshot. This confidence flag changes neither the
// normal registry fallback nor any enforcement decision.
function isPublicPreviewPolicySnapshotKnown() {
  getRegistrySync(); // refresh in background exactly as other sync readers
  return Boolean(snapshotVerified&&sectorVerified&&countryRulesVerified&&Date.now()-snapshotAt<CACHE_TTL_MS);
}

/** Called once at server boot: loads the registry and keeps it warm. */
function startRegistry() {
  if (started) return;
  started = true;
  getRegistry().catch(() => {});
  // #71 (D-1563): env pilot lists become expiring grants (idempotent).
  require('./pilotGrants').backfillPilotGrants().catch((err) => {
    logger.warn('[access] pilot grant backfill failed', { error: err.message });
  });
}

function invalidate() {
  snapshotAt = 0;
  userCache.clear();
}

function invalidateUser(userId) {
  if (userId) userCache.delete(String(userId));
}

function envAllows(def) {
  if (!def.envVar) return true;
  if (def.envMode === 'equals1') return process.env[def.envVar] === '1';
  if (def.envMode === 'require') return envFlagEnabled(def.envVar, false);
  return envFlagEnabled(def.envVar, true);
}

function licenseValid(license, now = new Date()) {
  if (!license || !license.number || !license.type || !license.region) return false;
  if (!license.expiresAt) return true;
  const expires = new Date(license.expiresAt);
  if (Number.isNaN(expires.getTime())) return false;
  // A DATE expiry is valid through the end of that day (UTC).
  const endOfDay = new Date(Date.UTC(expires.getUTCFullYear(), expires.getUTCMonth(), expires.getUTCDate(), 23, 59, 59, 999));
  return endOfDay >= now;
}

/** Current sector levels (last loaded, or catalog defaults). */
function getSectorsSync() {
  return sectorSnapshot || defaultSectorSnapshot();
}

function getStarterSync() {
  return starterConfig || defaultStarter();
}

async function getSectors() {
  await getRegistry();
  return getSectorsSync();
}

/** A sector's own level. Unknown sectors fail closed. */
function sectorLevelOf(sectorKey) {
  const def = getSectorDefinition(sectorKey);
  if (!def) return 'off';
  const row = getSectorsSync().get(sectorKey);
  const level = row?.level || def.defaultLevel;
  return LEVELS.includes(level) ? level : 'off';
}

/**
 * Feature-only level (env + license lock + parent), ignoring its sector.
 */
function featureLevelFrom(registry, key, seen = new Set()) {
  const def = getFeatureDefinition(key);
  if (!def) return 'off';
  if (!envAllows(def)) return 'off';
  const row = registry.get(key) || defaultRow(def);
  let level = LEVELS.includes(row.level) ? row.level : 'off';
  if (row.requiresLicense && (level === 'public' || level === 'pro') && !licenseValid(row.license)) {
    level = 'invite_only';
  }
  if (def.parent && !seen.has(def.parent)) {
    seen.add(key);
    const parentLevel = effectiveLevelFrom(registry, def.parent, seen);
    if (parentLevel === 'off') return 'off';
  }
  return level;
}

/**
 * Effective level for one feature before any person is considered: the
 * stricter of the feature level and its sector level.
 */
function effectiveLevelFrom(registry, key, seen = new Set()) {
  const featureLevel = featureLevelFrom(registry, key, seen);
  const sectorKey = sectorKeyForFeature(key);
  if (!sectorKey) return featureLevel;
  return stricterLevel(featureLevel, sectorLevelOf(sectorKey));
}

function effectiveLevelSync(key) {
  return effectiveLevelFrom(getRegistrySync(), key);
}

async function effectiveLevel(key) {
  return effectiveLevelFrom(await getRegistry(), key);
}

// ── Bridges: people who already use a feature keep it ────────────────────

function pilotIds(envVar) {
  return new Set(String(process.env[envVar] || '').split(',').map((s) => s.trim()).filter(Boolean));
}

async function exists(sql, params) {
  try {
    const { rows } = await pool.query(sql, params);
    return Boolean(rows && rows.length);
  } catch (err) {
    logger.warn?.('featureRegistry: bridge query failed', { error: err.message });
    return false;
  }
}

const numericId = (v) => (v != null && /^\d+$/.test(String(v)) ? String(v) : null);

const BRIDGES = {
  async lenderAdmission(userId) {
    if (pilotIds('LENDER_PILOT_USER_IDS').has(String(userId))) return true;
    return exists(
      `SELECT 1 FROM lender_profiles WHERE user_id = $1
       UNION ALL
       SELECT 1 FROM lender_invitations WHERE accepted_by_user_id = $1 AND status = 'consumed'
       LIMIT 1`,
      [userId],
    );
  },
  async investorAdmission(userId) {
    if (pilotIds('INVEST_PILOT_USER_IDS').has(String(userId))) return true;
    return exists(
      `SELECT 1 FROM investor_admissions WHERE user_id = $1 AND status IN ('pending_review', 'approved')
       UNION ALL
       SELECT 1 FROM access_grants WHERE user_id = $1 AND capability = 'investor.participate' AND status = 'active'
       LIMIT 1`,
      [userId],
    );
  },
  async creditCustomer(userId) {
    // #66 (D-1559): helpers who already cash out (payout destinations or
    // cash-out history) keep cash-out when the gate covers
    // /api/payment-layers/cashout.
    return exists(
      `SELECT 1 FROM oxsteed_credit_accounts WHERE account_type = 'customer_wallet' AND customer_id = $1
       UNION ALL
       SELECT 1 FROM oxsteed_credit_customer_entitlements WHERE customer_id = $1 AND status = 'active'
       UNION ALL
       SELECT 1 FROM credit_payout_destinations WHERE user_id = $1
       UNION ALL
       SELECT 1 FROM credit_cashout_requests WHERE user_id = $1
       LIMIT 1`,
      [userId],
    );
  },
  async restaurantCreditPartner(userId, params) {
    // #66 (D-1559): a restaurant keeps Restaurant Credit when it applied
    // for card top-ups, holds a credit approval, or already runs customer
    // food wallets. Paths without a restaurant id (merchant credit
    // approval, reserve) admit an owner of any such restaurant.
    const restaurantId = numericId(params?.id);
    if (!restaurantId) {
      if (!userId) return false;
      return exists(
        `SELECT 1 FROM food_restaurants r
          WHERE r.owner_user_id = $1
            AND (EXISTS (SELECT 1 FROM restaurant_topup_eligibility e WHERE e.restaurant_id = r.id AND e.status <> 'not_applied')
              OR EXISTS (SELECT 1 FROM restaurant_credit_approvals a WHERE a.restaurant_id = r.id)
              OR EXISTS (SELECT 1 FROM food_customer_wallet_load_requests w WHERE w.restaurant_id = r.id))
          LIMIT 1`,
        [userId],
      );
    }
    return exists(
      `SELECT 1 FROM restaurant_topup_eligibility WHERE restaurant_id = $1 AND status <> 'not_applied'
       UNION ALL
       SELECT 1 FROM restaurant_credit_approvals WHERE restaurant_id = $1
       UNION ALL
       SELECT 1 FROM food_customer_wallet_load_requests WHERE restaurant_id = $1
       LIMIT 1`,
      [restaurantId],
    );
  },
  async restaurantPayrollHistory(userId, params) {
    const restaurantId = numericId(params?.id);
    if (!restaurantId) return false;
    return exists('SELECT 1 FROM restaurant_pay_runs WHERE restaurant_id = $1 LIMIT 1', [restaurantId]);
  },
  async backgroundCheckHistory(userId) {
    return exists('SELECT 1 FROM background_checks WHERE user_id = $1 LIMIT 1', [userId]);
  },
  async franchiseApplicant(userId) {
    return exists(
      `SELECT 1 FROM franchise_applications WHERE applicant_user_id = $1 OR owner_user_id = $1 LIMIT 1`,
      [userId],
    );
  },
};

// Restaurant-scoped features: a grant held by the restaurant's owner covers
// the restaurant's team on that restaurant's paths.
const RESTAURANT_SCOPED = new Set(['restaurantCredit', 'restaurantCreditCustomer', 'restaurantPayroll']);

async function userContext(userId) {
  const cacheKey = String(userId);
  const hit = userCache.get(cacheKey);
  if (hit && Date.now() - hit.at < USER_CACHE_TTL_MS) return hit;
  // Concurrent resolvers (launch-visibility maps every key in parallel)
  // must share one load, not stampede the cache before it is set.
  const pending = userContextInFlight.get(cacheKey);
  if (pending) return pending;
  const load = loadUserContext(userId, cacheKey)
    .finally(() => userContextInFlight.delete(cacheKey));
  userContextInFlight.set(cacheKey, load);
  return load;
}

async function loadUserContext(userId, cacheKey) {
  let grants = new Set();
  let sectorGrants = new Set();
  let pro = false;
  let createdAt = null;
  let diditStatus = null;
  let diditVerifiedAt = null;
  let documentCountry = null;
  let profileCountry = null;
  let profileCountryConfirmed = false;
  let countryExceptions = new Map();
  try {
    const [grantRes, userRes, sectorRes, exceptionRes] = await Promise.all([
      pool.query(
        // D-1563: grants may expire (pilot backfill, time-boxed invites).
        `SELECT feature_key FROM platform_feature_grants WHERE user_id = $1 AND revoked_at IS NULL
            AND (expires_at IS NULL OR expires_at > NOW())`,
        [userId],
      ),
      pool.query(
        `SELECT role, tier, membership_tier, subscription_status, trial_ends_at, created_at,
                didit_status, didit_verified_at, didit_document_country, country, country_confirmed
           FROM users WHERE id = $1`,
        [userId],
      ),
      pool.query(
        'SELECT sector_key FROM platform_sector_grants WHERE user_id = $1 AND revoked_at IS NULL',
        [userId],
      ).catch((err) => {
        // Missing sector grants only ever close access (fail closed).
        logger.warn?.('featureRegistry: sector grants failed', { error: err.message });
        return { rows: [] };
      }),
      // D-1556: active country exceptions. Expired rows never load; a
      // failed read loads none (fails closed for restricted features).
      pool.query(
        `SELECT feature_key, expires_at FROM platform_country_exceptions
           WHERE user_id = $1 AND status = 'active'
             AND (expires_at IS NULL OR expires_at > NOW())`,
        [userId],
      ).catch((err) => {
        logger.warn?.('featureRegistry: country exceptions failed', { error: err.message });
        return { rows: [] };
      }),
    ]);
    grants = new Set((grantRes.rows || []).map((r) => r.feature_key));
    sectorGrants = new Set((sectorRes?.rows || []).map((r) => r.sector_key).filter(Boolean));
    pro = hasProAccess(userRes.rows?.[0] || null);
    createdAt = userRes.rows?.[0]?.created_at || null;
    diditStatus = userRes.rows?.[0]?.didit_status || null;
    diditVerifiedAt = userRes.rows?.[0]?.didit_verified_at || null;
    documentCountry = userRes.rows?.[0]?.didit_document_country || null;
    profileCountry = userRes.rows?.[0]?.country || null;
    profileCountryConfirmed = userRes.rows?.[0]?.country_confirmed === true;
    countryExceptions = new Map((exceptionRes?.rows || [])
      .filter((r) => r && r.feature_key)
      .map((r) => [r.feature_key, { expiresAt: r.expires_at || null }]));
  } catch (err) {
    logger.warn?.('featureRegistry: user context failed', { error: err.message });
  }
  const ctx = {
    at: Date.now(), grants, sectorGrants, pro, createdAt, diditStatus, diditVerifiedAt,
    documentCountry, profileCountry, profileCountryConfirmed, countryExceptions, bridges: new Map(),
  };
  if (userCache.size >= USER_CACHE_MAX) userCache.delete(userCache.keys().next().value);
  userCache.set(cacheKey, ctx);
  return ctx;
}

async function bridgeAllows(def, userId, params) {
  if (!def.bridge || !BRIDGES[def.bridge]) return false;
  const ctx = await userContext(userId);
  const cacheKey = `${def.bridge}:${numericId(params?.id) || ''}`;
  if (ctx.bridges.has(cacheKey)) return ctx.bridges.get(cacheKey);
  const ok = await BRIDGES[def.bridge](userId, params || {});
  ctx.bridges.set(cacheKey, ok);
  return ok;
}

async function restaurantOwnerHasGrant(key, params) {
  const restaurantId = numericId(params?.id);
  if (!restaurantId) return false;
  return exists(
    `SELECT 1 FROM food_restaurants r
       JOIN platform_feature_grants g ON g.user_id = r.owner_user_id
      WHERE r.id = $1 AND g.feature_key = $2 AND g.revoked_at IS NULL
        AND (g.expires_at IS NULL OR g.expires_at > NOW())
      LIMIT 1`,
    [restaurantId, key],
  );
}

/**
 * How this person is admitted to a non-public feature, or null.
 *   'personal'   their own grant (or the parent's), or a bridge on their
 *                own history
 *   'restaurant' a restaurant-scoped customer feature admitted through the
 *                restaurant (its partner bridge or its owner's grant)
 */
async function admissionKind(key, def, userId, params) {
  const ctx = await userContext(userId);
  if (ctx.grants.has(key)) return 'personal';
  if (def.parent && ctx.grants.has(def.parent)) return 'personal';
  if (await bridgeAllows(def, userId, params)) return def.restaurantScopedCustomer ? 'restaurant' : 'personal';
  if (RESTAURANT_SCOPED.has(key)) {
    if (await restaurantOwnerHasGrant(key, params)) return def.restaurantScopedCustomer ? 'restaurant' : 'personal';
    if (def.restaurantScopedCustomer && def.parent && await restaurantOwnerHasGrant(def.parent, params)) return 'restaurant';
  }
  return null;
}

async function hasInvite(key, def, userId, params) {
  return (await admissionKind(key, def, userId, params)) !== null;
}

function normalizePreview(value) {
  const v = String(value || '').trim().toLowerCase();
  return PREVIEW_AS.includes(v) ? v : null;
}

const passes = (level, admitted, pro) => (
  level === 'public' || (level === 'pro' && (pro || admitted)) || (level === 'invite_only' && admitted)
);
const denyReason = (level) => (level === 'pro' ? 'pro_required' : 'invite_only');

/**
 * Control-state slice 2 (D-1237): apply the Didit identity gate to an
 * invite admission. Returns the decision unchanged when the identity
 * check passes, or the same decision denied with the gate's reason code
 * when it fails. Fail closed: an unreadable identity state denies.
 */
function gateInvited(ctx, decision) {
  const gate = identityGateForContext(ctx);
  if (gate.allowed) return decision;
  return { ...decision, allowed: false, reason: gate.reason };
}

/**
 * Decide access for one person, level only. resolveAccess wraps this with
 * the country rule (D-1557); callers that need the full decision use
 * resolveAccess, never this directly.
 * @param {string} key feature key
 * @param {object|null} user req.user (null/undefined = guest)
 * @param {object} [opts] { params, previewAs } previewAs is honored only for
 *   admins (it lets an admin see the product exactly as that audience does).
 * @returns {Promise<{key, level, sector, sectorLevel, allowed, reason, audience}>}
 *   reason: ok | off | pro_required | invite_only | sign_in
 */
async function resolveLevelAccess(key, user, opts = {}) {
  const def = getFeatureDefinition(key);
  const registry = await getRegistry();
  const sector = def ? sectorKeyForFeature(key) : null;
  const sectorLevel = sector ? sectorLevelOf(sector) : 'public';
  const featureLevel = def ? featureLevelFrom(registry, key) : 'off';
  const level = def ? stricterLevel(featureLevel, sectorLevel) : 'off';
  const isAdmin = Boolean(user && ADMIN_ROLES.has(user.role));
  const preview = isAdmin ? normalizePreview(opts.previewAs) : null;
  const result = (allowed, reason, audience) => ({ key, level, sector, sectorLevel, allowed, reason, audience });

  if (def && featureLevel === 'off' && sectorLevel !== 'off' && !preview && def.pilotEnv && user?.id
      && pilotIds(def.pilotEnv).has(String(user.id))
      && (registry.get(key) || defaultRow(def)).level !== 'off') {
    // Legacy pilot users keep their env kill-switch bypass. An Off level in
    // the registry still wins, and the sector must still let them in.
    if (sectorLevel === 'public' || isAdmin) return result(true, 'ok', 'invited');
    const ctx = await userContext(user.id);
    const admitted = ctx.sectorGrants.has(sector) || ctx.grants.has(key);
    const ok = passes(sectorLevel, admitted, ctx.pro);
    if (!ok) return result(false, denyReason(sectorLevel), ctx.pro ? 'pro' : 'free');
    // A pilot admitted by grant still passes the identity gate; a pilot
    // admitted by paying Pro does not (same rule as the main path).
    if (admitted && !(sectorLevel === 'pro' && ctx.pro)) {
      return gateInvited(ctx, result(true, 'ok', 'invited'));
    }
    return result(true, 'ok', 'invited');
  }
  if (!def || level === 'off') return result(false, 'off', preview || (user ? 'member' : 'guest'));
  if (level === 'public') return result(true, 'ok', preview || (user ? 'member' : 'guest'));

  if (preview) {
    if (preview === 'guest') return result(false, denyReason(level), 'guest');
    if (preview === 'invited') return result(true, 'ok', 'invited');
    if (preview === 'pro') return result(level === 'pro', level === 'pro' ? 'ok' : 'invite_only', 'pro');
    return result(false, denyReason(level), 'free');
  }

  if (!user || !user.id) return result(false, denyReason(level), 'guest');
  if (isAdmin) return result(true, 'ok', 'admin');

  const ctx = await userContext(user.id);
  const kind = featureLevel === 'public' && sectorLevel === 'public'
    ? 'public'
    : await admissionKind(key, def, user.id, opts.params);
  const featureAdmitted = kind !== null;
  const sectorAdmitted = featureAdmitted || ctx.sectorGrants.has(sector);
  const featureOk = passes(featureLevel, featureAdmitted, ctx.pro);
  const sectorOk = passes(sectorLevel, sectorAdmitted, ctx.pro);
  if (featureOk && sectorOk) {
    const viaInvite = (featureLevel !== 'public' && !(featureLevel === 'pro' && ctx.pro))
      || (sectorLevel !== 'public' && !(sectorLevel === 'pro' && ctx.pro));
    // D-1559: a customer admitted only through the restaurant (its partner
    // status or its owner's grant) is the restaurant's customer, not an
    // invitee: the restaurant already passed Didit and maker-checker, so
    // the personal identity gate does not apply to buying its Credit.
    if (viaInvite && kind === 'restaurant' && !ctx.sectorGrants.has(sector)) return result(true, 'ok', 'invited');
    if (viaInvite) return gateInvited(ctx, result(true, 'ok', 'invited'));
    return result(true, 'ok', ctx.pro ? 'pro' : 'free');
  }
  const failing = !featureOk ? featureLevel : sectorLevel;
  return result(false, denyReason(failing), ctx.pro ? 'pro' : 'free');
}

function parentChain(key) {
  const keys = [];
  const seen = new Set();
  let cur = key;
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    keys.push(cur);
    cur = getFeatureDefinition(cur)?.parent || null;
  }
  return keys;
}

/**
 * Decide access for one person: the level decision, then the country rule
 * (D-1557). A person outside a feature's countries, without an active
 * exception, gets exactly the "off" decision so every surface (route gate,
 * nav, launch visibility, client payloads) treats the feature as absent.
 * Admins operating the feature are not country-restricted; an admin
 * preview shows the audience's level view.
 */
async function resolveAccess(key, user, opts = {}) {
  const decision = await resolveLevelAccess(key, user, opts);
  if (!decision.allowed) return decision;
  const keys = parentChain(key);
  if (!keys.some((k) => (countryRules.get(k) || []).length)) return decision;
  const isAdmin = Boolean(user && ADMIN_ROLES.has(user.role));
  if (isAdmin) return decision;
  const ctx = user?.id ? await userContext(user.id) : null;
  if (countryAllows(countryRules, keys, ctx)) return decision;
  return { ...decision, allowed: false, reason: 'off' };
}

/** The verified country for one user (D-1555), from the cached context. */
async function verifiedCountry(userId) {
  if (!userId) return { country: null, source: null };
  return verifiedCountryOf(await userContext(userId));
}

/**
 * Decide access to a sector's own surfaces (its API prefixes, client routes,
 * nav entries and search results) for one person.
 * @returns {Promise<{sector, level, allowed, reason, audience}>}
 */
async function resolveSectorAccess(sectorKey, user, opts = {}) {
  await getRegistry();
  const def = getSectorDefinition(sectorKey);
  const level = def ? sectorLevelOf(sectorKey) : 'off';
  const isAdmin = Boolean(user && ADMIN_ROLES.has(user.role));
  const preview = isAdmin ? normalizePreview(opts.previewAs) : null;
  const result = (allowed, reason, audience) => ({ sector: sectorKey, level, allowed, reason, audience });
  if (!def || level === 'off') return result(false, 'off', preview || (user ? 'member' : 'guest'));
  if (level === 'public') return result(true, 'ok', preview || (user ? 'member' : 'guest'));
  if (preview) {
    if (preview === 'invited') return result(true, 'ok', 'invited');
    if (preview === 'pro') return result(level === 'pro', level === 'pro' ? 'ok' : 'invite_only', 'pro');
    return result(false, denyReason(level), preview);
  }
  if (!user || !user.id) return result(false, denyReason(level), 'guest');
  if (isAdmin) return result(true, 'ok', 'admin');
  const ctx = await userContext(user.id);
  if (ctx.sectorGrants.has(sectorKey)) return gateInvited(ctx, result(true, 'ok', 'invited'));
  if (level === 'pro' && ctx.pro) return result(true, 'ok', 'pro');
  return result(false, denyReason(level), ctx.pro ? 'pro' : 'free');
}

/**
 * Starter set state for one person: new accounts (younger than
 * newUserDays) and guests see only the starter sectors in navigation, plus
 * any sector they were invited to. Admins and established accounts see
 * everything they can use. Search is never narrowed by the starter set.
 */
async function starterState(user, opts = {}) {
  await getRegistry();
  const cfg = getStarterSync();
  const isAdmin = Boolean(user && ADMIN_ROLES.has(user.role));
  const preview = isAdmin ? normalizePreview(opts.previewAs) : null;
  let active = false;
  let newUser = false;
  if (cfg.enabled && cfg.sectorKeys.length) {
    if (preview) {
      active = preview === 'guest' || preview === 'free';
    } else if (!user || !user.id) {
      active = true;
    } else if (!isAdmin) {
      const ctx = await userContext(user.id);
      const created = ctx.createdAt ? new Date(ctx.createdAt) : null;
      newUser = Boolean(created && !Number.isNaN(created.getTime())
        && Date.now() - created.getTime() < cfg.newUserDays * 86_400_000);
      active = newUser;
    }
  }
  return { active, newUser, sectorKeys: cfg.sectorKeys, newUserDays: cfg.newUserDays };
}

/** Resolved map for every sector plus the starter set (for /api/feature-access). */
async function resolveSectors(user, opts = {}) {
  const starter = await starterState(user, opts);
  const extra = new Set();
  if (user?.id && !ADMIN_ROLES.has(user.role)) {
    const ctx = await userContext(user.id);
    for (const k of ctx.sectorGrants) extra.add(k);
  }
  const sectors = {};
  for (const def of SECTORS) {
    if (def.staffOnly) continue;
    // eslint-disable-next-line no-await-in-loop
    const r = await resolveSectorAccess(def.key, user, opts);
    const inStarter = starter.sectorKeys.includes(def.key) || extra.has(def.key);
    const projected = projectDecision(r);
    sectors[def.key] = {
      level: projected.level,
      allowed: projected.allowed,
      reason: projected.reason,
      visible: r.allowed && (!starter.active || inStarter),
    };
  }
  return { sectors, starter: { active: starter.active, sectorKeys: starter.sectorKeys } };
}

/**
 * Person-facing projection of one decision. Invite-only means unseen unless
 * invited: a person denied for invite_only gets exactly the "off" shape, so
 * nav, search, palette and the direct-route gate all treat the feature as
 * absent instead of rendering a teaser or an early-access page. Pro may
 * show locked as an upsell, and an invited person stopped by the identity
 * gate keeps the real reason so they can re-verify. The invite redemption
 * door (/early-access/:key, sent to invitees) is unlinked and unaffected.
 */
function projectDecision(decision) {
  const { level, allowed, reason } = decision;
  if (!allowed && reason === 'invite_only') {
    return { level: 'off', allowed: false, reason: 'off', visible: false };
  }
  const invitedIdentityGate = reason === 'identity_verification_required'
    || reason === 'identity_verification_stale';
  return { level, allowed, reason, visible: allowed || level === 'pro' || invitedIdentityGate };
}

/** Resolved map for every feature (used by /api/feature-access). */
async function resolveAll(user, opts = {}) {
  const out = {};
  for (const def of FEATURES) {
    // Bridges that need a path resource (restaurant id) resolve per request.
    // eslint-disable-next-line no-await-in-loop
    const r = await resolveAccess(def.key, user, opts);
    out[def.key] = projectDecision(r);
  }
  return out;
}

/**
 * Registry-only on/off (ignores the env kill switch) for legacy helpers that
 * keep their own env + pilot logic.
 */
function isLevelOn(key) {
  const def = getFeatureDefinition(key);
  if (!def) return false;
  const row = getRegistrySync().get(key) || defaultRow(def);
  return row.level !== 'off';
}

/** Synchronous "is this feature on at all" for workers and legacy flags. */
function isFeatureOn(key) {
  return effectiveLevelSync(key) !== 'off';
}

function _resetForTests() {
  snapshot = null;
  snapshotAt = 0;
  loading = null;
  seeded = false;
  started = false;
  sectorSnapshot = null;
  starterConfig = null;
  countryRules = new Map();
  snapshotVerified=false;sectorVerified=false;countryRulesVerified=false;
  userCache.clear();
}

module.exports = {
  CACHE_TTL_MS,
  PREVIEW_AS,
  getRegistry,
  getRegistrySync,
  isPublicPreviewPolicySnapshotKnown,
  startRegistry,
  invalidate,
  invalidateUser,
  envAllows,
  licenseValid,
  effectiveLevel,
  effectiveLevelSync,
  resolveAccess,
  resolveLevelAccess,
  resolveAll,
  projectDecision,
  verifiedCountry,
  getCountryRulesSync,
  parentChain,
  resolveSectorAccess,
  resolveSectors,
  userContext,
  starterState,
  getSectors,
  getSectorsSync,
  getStarterSync,
  sectorLevelOf,
  featureLevelFrom,
  isFeatureOn,
  isLevelOn,
  normalizePreview,
  _resetForTests,
};
