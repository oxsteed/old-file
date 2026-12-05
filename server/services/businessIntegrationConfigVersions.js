'use strict';

/**
 * businessIntegrationConfigVersions
 *
 * Configuration comparison (Group 19 slice 5, item 968; D-1383).
 *
 * business_integrations.config_json used to be a single mutable blob:
 * every update overwrote it and the previous state was lost. The
 * business_integration_config_versions table is the append-only history:
 * every effective config change writes a new version row, and the live
 * config is always the latest version.
 *
 * Two rules keep the history meaningful instead of noisy:
 * - Volatile keys (sync timestamps, transient OAuth markers) are ignored
 *   by the change comparison: a sync bump or a pending-marker add/remove
 *   mints no version. The stored version still carries the full config.
 * - Diffs mask secret-looking keys, so a compare response never leaks a
 *   credential that happens to sit in config_json.
 *
 * Promotion (969, D-1381) strips credential keys before copying test
 * config to production: any key matching the secret pattern, plus
 * account_id, which identifies the provider account rather than a
 * setting.
 */

const VOLATILE_CONFIG_KEYS = new Set([
  'last_synced_at',
  'last_test_at',
  'last_test_error',
  'stripe_oauth_pending',
]);

const SECRET_KEY_PATTERN = /secret|token|password|api_key|hash|auth|credential|private/i;

function isSecretConfigKey(key) {
  return SECRET_KEY_PATTERN.test(String(key));
}

function stripVolatile(config) {
  const source = (config && typeof config === 'object' && !Array.isArray(config)) ? config : {};
  const out = {};
  for (const [key, value] of Object.entries(source)) {
    if (!VOLATILE_CONFIG_KEYS.has(key)) out[key] = value;
  }
  return out;
}

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

function configsEqualIgnoringVolatile(a, b) {
  return stableStringify(stripVolatile(a)) === stableStringify(stripVolatile(b));
}

function maskConfigValue(key, value) {
  return isSecretConfigKey(key) ? '••••' : value;
}

function maskConfig(config) {
  const source = (config && typeof config === 'object' && !Array.isArray(config)) ? config : {};
  const out = {};
  for (const [key, value] of Object.entries(source)) {
    out[key] = maskConfigValue(key, value);
  }
  return out;
}

/**
 * Diff two configs (old -> new). Volatile keys are excluded; secret
 * values are masked. Key order is sorted so responses are deterministic.
 * Returns { added: [{key, value}], removed: [{key, value}], changed: [{key, from, to}] }.
 */
function diffConfigs(oldConfig, newConfig) {
  const oldStripped = stripVolatile(oldConfig);
  const newStripped = stripVolatile(newConfig);
  const added = [];
  const removed = [];
  const changed = [];
  const keys = [...new Set([...Object.keys(oldStripped), ...Object.keys(newStripped)])].sort();
  for (const key of keys) {
    const inOld = Object.prototype.hasOwnProperty.call(oldStripped, key);
    const inNew = Object.prototype.hasOwnProperty.call(newStripped, key);
    if (inOld && !inNew) {
      removed.push({ key, value: maskConfigValue(key, oldStripped[key]) });
    } else if (!inOld && inNew) {
      added.push({ key, value: maskConfigValue(key, newStripped[key]) });
    } else if (stableStringify(oldStripped[key]) !== stableStringify(newStripped[key])) {
      changed.push({
        key,
        from: maskConfigValue(key, oldStripped[key]),
        to: maskConfigValue(key, newStripped[key]),
      });
    }
  }
  return { added, removed, changed };
}

/**
 * Keys that never travel from test to production on promotion (D-1381):
 * anything secret-looking, plus account_id, which identifies the
 * provider account rather than a setting.
 */
function stripPromotableConfig(config) {
  const source = (config && typeof config === 'object' && !Array.isArray(config)) ? config : {};
  const out = {};
  for (const [key, value] of Object.entries(source)) {
    if (isSecretConfigKey(key)) continue;
    if (key === 'account_id') continue;
    out[key] = value;
  }
  return out;
}

/**
 * Record a version row for the integration's current config, but only
 * when the config effectively changed (ignoring volatile keys). Returns
 * { version, created } where version is the version number in force
 * afterwards. `db` is a pool or a pg client (both expose .query).
 */
async function recordConfigVersion(db, { integrationId, config, createdById = null }) {
  const { rows: latestRows } = await db.query(
    `SELECT version_number, config_json
       FROM business_integration_config_versions
      WHERE integration_id = $1
      ORDER BY version_number DESC
      LIMIT 1`,
    [integrationId]
  );
  const latest = latestRows[0] || null;
  if (latest && configsEqualIgnoringVolatile(latest.config_json, config)) {
    return { version: latest.version_number, created: false };
  }
  const nextVersion = (latest ? Number(latest.version_number) : 0) + 1;
  await db.query(
    `INSERT INTO business_integration_config_versions
       (integration_id, version_number, config_json, created_by_id)
     VALUES ($1, $2, $3::jsonb, $4)`,
    [integrationId, nextVersion, JSON.stringify(config || {}), createdById || null]
  );
  return { version: nextVersion, created: true };
}

async function listConfigVersions(db, integrationId, { limit = 20, offset = 0 } = {}) {
  const boundedLimit = Math.min(Math.max(parseInt(limit, 10) || 20, 1), 100);
  const boundedOffset = Math.max(parseInt(offset, 10) || 0, 0);
  const { rows } = await db.query(
    `SELECT id, integration_id, version_number, config_json, created_by_id, created_at
       FROM business_integration_config_versions
      WHERE integration_id = $1
      ORDER BY version_number DESC
      LIMIT $2 OFFSET $3`,
    [integrationId, boundedLimit, boundedOffset]
  );
  const { rows: countRows } = await db.query(
    `SELECT COUNT(*) AS total FROM business_integration_config_versions WHERE integration_id = $1`,
    [integrationId]
  );
  return {
    versions: rows,
    total: parseInt(countRows[0]?.total, 10) || 0,
    limit: boundedLimit,
    offset: boundedOffset,
  };
}

async function getConfigVersion(db, integrationId, versionNumber) {
  const { rows } = await db.query(
    `SELECT id, integration_id, version_number, config_json, created_by_id, created_at
       FROM business_integration_config_versions
      WHERE integration_id = $1 AND version_number = $2`,
    [integrationId, versionNumber]
  );
  return rows[0] || null;
}

module.exports = {
  VOLATILE_CONFIG_KEYS,
  isSecretConfigKey,
  stripVolatile,
  configsEqualIgnoringVolatile,
  maskConfigValue,
  maskConfig,
  diffConfigs,
  stripPromotableConfig,
  recordConfigVersion,
  listConfigVersions,
  getConfigVersion,
};
