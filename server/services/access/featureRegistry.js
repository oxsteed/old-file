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
 *   3. Per person: off -> nobody; public -> everyone; pro -> Pro access or a
 *      grant; invite_only -> an active grant or a bridged legacy admission.
 *      Admins pass pro and invite_only (so they can operate the feature) but
 *      never off.
 *
 * Cache: the registry snapshot lives for CACHE_TTL_MS and is reloaded on the
 * next read after that; every admin write calls invalidate() so the writing
 * instance sees the change immediately and other instances within the TTL.
 * Person-level decisions (grants and bridges) are cached per user for
 * USER_CACHE_TTL_MS and dropped by invalidateUser() on grant/revoke.
 */

const pool = require('../../db');
const logger = require('../../utils/logger');
const { envFlagEnabled } = require('../../middleware/featureFlags');
const { hasProAccess } = require('../../utils/trial');
const { FEATURES, LEVELS, getFeatureDefinition } = require('./featureCatalog');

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
const userCache = new Map(); // `${userId}` -> { at, grants:Set, pro:boolean, bridges:Map }

function defaultRow(def) {
  return { level: def.defaultLevel, requiresLicense: def.requiresLicense, license: null, updatedAt: null, updatedBy: null };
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
  const next = defaultSnapshot();
  try {
    await seedMissing();
    const { rows } = await pool.query(
      `SELECT f.key, f.access_level, f.requires_license, f.updated_at, f.updated_by,
              l.license_type, l.license_number, l.region, l.expires_at, l.document_ref,
              l.notes, l.recorded_by, l.recorded_at
         FROM platform_features f
         LEFT JOIN platform_feature_licenses l ON l.feature_key = f.key`,
    );
    for (const row of rows || []) {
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
        updatedAt: row.updated_at,
        updatedBy: row.updated_by,
      });
    }
  } catch (err) {
    // Fail closed to the catalog seed (licensed -> invite_only, intentionally
    // off -> off). Never fail open to public for a licensed feature.
    logger.warn?.('featureRegistry: load failed, using catalog defaults', { error: err.message });
    if (snapshot) return snapshot;
  }
  snapshot = next;
  snapshotAt = Date.now();
  return snapshot;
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

/** Called once at server boot: loads the registry and keeps it warm. */
function startRegistry() {
  if (started) return;
  started = true;
  getRegistry().catch(() => {});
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

/**
 * Effective level for one feature (env + license lock + parent), before any
 * person is considered.
 */
function effectiveLevelFrom(registry, key, seen = new Set()) {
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
    return exists(
      `SELECT 1 FROM oxsteed_credit_accounts WHERE account_type = 'customer_wallet' AND customer_id = $1
       UNION ALL
       SELECT 1 FROM oxsteed_credit_customer_entitlements WHERE customer_id = $1 AND status = 'active'
       LIMIT 1`,
      [userId],
    );
  },
  async restaurantCreditPartner(userId, params) {
    const restaurantId = numericId(params?.id);
    if (!restaurantId) return false;
    return exists(
      `SELECT 1 FROM restaurant_topup_eligibility WHERE restaurant_id = $1 AND status <> 'not_applied'
       UNION ALL
       SELECT 1 FROM restaurant_credit_approvals WHERE restaurant_id = $1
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
const RESTAURANT_SCOPED = new Set(['restaurantCredit', 'restaurantPayroll']);

async function userContext(userId) {
  const cacheKey = String(userId);
  const hit = userCache.get(cacheKey);
  if (hit && Date.now() - hit.at < USER_CACHE_TTL_MS) return hit;
  let grants = new Set();
  let pro = false;
  try {
    const [grantRes, userRes] = await Promise.all([
      pool.query(
        'SELECT feature_key FROM platform_feature_grants WHERE user_id = $1 AND revoked_at IS NULL',
        [userId],
      ),
      pool.query(
        `SELECT role, tier, membership_tier, subscription_status, trial_ends_at
           FROM users WHERE id = $1`,
        [userId],
      ),
    ]);
    grants = new Set((grantRes.rows || []).map((r) => r.feature_key));
    pro = hasProAccess(userRes.rows?.[0] || null);
  } catch (err) {
    logger.warn?.('featureRegistry: user context failed', { error: err.message });
  }
  const ctx = { at: Date.now(), grants, pro, bridges: new Map() };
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
      LIMIT 1`,
    [restaurantId, key],
  );
}

async function hasInvite(key, def, userId, params) {
  const ctx = await userContext(userId);
  if (ctx.grants.has(key)) return true;
  if (def.parent && ctx.grants.has(def.parent)) return true;
  if (await bridgeAllows(def, userId, params)) return true;
  if (RESTAURANT_SCOPED.has(key) && await restaurantOwnerHasGrant(key, params)) return true;
  return false;
}

function normalizePreview(value) {
  const v = String(value || '').trim().toLowerCase();
  return PREVIEW_AS.includes(v) ? v : null;
}

/**
 * Decide access for one person.
 * @param {string} key feature key
 * @param {object|null} user req.user (null/undefined = guest)
 * @param {object} [opts] { params, previewAs } previewAs is honored only for
 *   admins (it lets an admin see the product exactly as that audience does).
 * @returns {Promise<{key, level, allowed, reason, audience}>}
 *   reason: ok | off | pro_required | invite_only | sign_in
 */
async function resolveAccess(key, user, opts = {}) {
  const def = getFeatureDefinition(key);
  const registry = await getRegistry();
  const level = def ? effectiveLevelFrom(registry, key) : 'off';
  const isAdmin = Boolean(user && ADMIN_ROLES.has(user.role));
  const preview = isAdmin ? normalizePreview(opts.previewAs) : null;
  const result = (allowed, reason, audience) => ({ key, level, allowed, reason, audience });

  if (def && level === 'off' && !preview && def.pilotEnv && user?.id
      && pilotIds(def.pilotEnv).has(String(user.id))
      && (registry.get(key) || defaultRow(def)).level !== 'off') {
    // Legacy pilot users keep their env kill-switch bypass (an Off level in
    // the registry still wins).
    return result(true, 'ok', 'invited');
  }
  if (!def || level === 'off') return result(false, 'off', preview || (user ? 'member' : 'guest'));
  if (level === 'public') return result(true, 'ok', preview || (user ? 'member' : 'guest'));

  if (preview) {
    if (preview === 'guest') return result(false, level === 'pro' ? 'pro_required' : 'invite_only', 'guest');
    if (preview === 'invited') return result(true, 'ok', 'invited');
    if (preview === 'pro') return result(level === 'pro', level === 'pro' ? 'ok' : 'invite_only', 'pro');
    return result(false, level === 'pro' ? 'pro_required' : 'invite_only', 'free');
  }

  if (!user || !user.id) return result(false, level === 'pro' ? 'pro_required' : 'invite_only', 'guest');
  if (isAdmin) return result(true, 'ok', 'admin');

  const invited = await hasInvite(key, def, user.id, opts.params);
  if (invited) return result(true, 'ok', 'invited');
  const ctx = await userContext(user.id);
  if (level === 'pro') return result(ctx.pro, ctx.pro ? 'ok' : 'pro_required', ctx.pro ? 'pro' : 'free');
  return result(false, 'invite_only', ctx.pro ? 'pro' : 'free');
}

/** Resolved map for every feature (used by /api/feature-access). */
async function resolveAll(user, opts = {}) {
  const out = {};
  for (const def of FEATURES) {
    // Bridges that need a path resource (restaurant id) resolve per request.
    // eslint-disable-next-line no-await-in-loop
    const r = await resolveAccess(def.key, user, opts);
    out[def.key] = { level: r.level, allowed: r.allowed, reason: r.reason };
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
  userCache.clear();
}

module.exports = {
  CACHE_TTL_MS,
  PREVIEW_AS,
  getRegistry,
  getRegistrySync,
  startRegistry,
  invalidate,
  invalidateUser,
  envAllows,
  licenseValid,
  effectiveLevel,
  effectiveLevelSync,
  resolveAccess,
  resolveAll,
  isFeatureOn,
  isLevelOn,
  normalizePreview,
  _resetForTests,
};
