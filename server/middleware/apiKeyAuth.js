'use strict';

/**
 * Business API-key authentication (Group 19 slice 4, G19-A2; D-1374).
 *
 * A business API key (oxs_live_...) authenticates machine callers to the
 * read-only v1 business surface only. The key carries no scope today
 * (item 957, out of scope), so the coherent fail-closed scope is
 * READ-ONLY: a key never grants a write, and the v1 router has no
 * mutating route for it to reach (a write attempt with a valid key is
 * a 403 api_key_read_only; with an invalid key it is a 401 like any
 * other unauthenticated call).
 *
 * Validation: the presented key is SHA-256 hashed and compared against
 * the stored digest (the business API key pattern, BO-4: only a digest
 * and the last four characters are stored). A superseded key is
 * accepted only inside its own grace window (G19-A15, D-1375).
 *
 * Grace source of truth (G19R2-B2): the credential inventory row of
 * each superseded key carries that key's grace deadline in expires_at,
 * so EVERY key superseded within the last 24 hours stays valid until
 * its own deadline, even when a second regeneration overwrote the
 * single previous_api_key_* config slot (that slot now only mirrors
 * the most recent superseded key for display). A key that is neither
 * the current config key nor inside a grace window refuses, even if
 * its inventory row has no expiry: a superseded key never lives
 * forever on a missing deadline.
 *
 * Inventory is mandatory (G19R2-B6, fail closed): a config-matched
 * key with no inventory row (minted before the inventory existed, or
 * a lost row) does NOT authenticate. It would be invisible and
 * unrevocable, so it refuses with the same generic 401 and a warn log
 * naming only the business and the key's last four characters; the
 * owner's remedy is one regeneration, which mints an inventoried key.
 * Revoke clears the config hashes too, so a revoked key cannot
 * resurrect through this path. A revoked inventory row, an inventory
 * expiry in the past, or an inventory row bound to a different
 * business also refuses the key even when the digest still matches.
 *
 * Failure responses never leak which business a key belongs to: every
 * failure, missing, malformed, unknown, revoked or expired, is the
 * same 401 with the same message, and the response carries no business
 * identifier.
 */

const crypto = require('crypto');
const pool = require('../db');
const logger = require('../utils/logger');
const { markGate } = require('./scopeGates');
const serviceAccountCredentials = require('../services/serviceAccountCredentials');

const API_KEY_RE = /^oxs_live_[0-9a-f]{48}$/;

function hashApiKey(key) {
  return crypto.createHash('sha256').update(String(key)).digest('hex');
}

function invalidApiKey(res) {
  return res.status(401).json({ error: 'Invalid API key.', code: 'invalid_api_key' });
}

async function authenticateApiKey(req, res, next) {
  try {
    const header = req.headers.authorization || '';
    const presented = header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
    if (!presented || !API_KEY_RE.test(presented)) return invalidApiKey(res);
    const presentedHash = hashApiKey(presented);

    const inventory = await serviceAccountCredentials.findByKeyHash(presentedHash);
    const inventoryBusinessId = inventory && inventory.business_id != null
      ? Number(inventory.business_id) : null;

    // Group 19 slice 5 (D-1386): only a PRODUCTION api_access row can
    // authenticate. A test workspace key never opens the live surface,
    // and LIMIT 1 can no longer pick a test row over the production one.
    // The inventory business arm lets an older grace key (whose config
    // slot a later regeneration overwrote) still find its business row;
    // the binding checks below refuse any cross-business mismatch.
    const { rows } = await pool.query(
      `SELECT business_id, config_json
         FROM business_integrations
        WHERE integration_type = 'api_access'
          AND environment = 'production'
          AND (config_json->>'api_key_hash' = $1
               OR config_json->>'previous_api_key_hash' = $1
               OR ($2::int IS NOT NULL AND business_id = $2))
        ORDER BY CASE WHEN config_json->>'api_key_hash' = $1 THEN 0
                      WHEN config_json->>'previous_api_key_hash' = $1 THEN 1
                      ELSE 2 END
        LIMIT 1`,
      [presentedHash, Number.isInteger(inventoryBusinessId) ? inventoryBusinessId : null],
    );
    const row = rows[0];
    if (!row) return invalidApiKey(res);
    const config = row.config_json || {};
    const businessId = Number(row.business_id);

    // G19R2-B6: no inventory row, no authentication (fail closed).
    // Never log the key or its hash; business + last4 is enough for an
    // operator to tell the owner to regenerate.
    if (!inventory) {
      logger.warn('api key refused: no credential inventory row', {
        businessId,
        keyLast4: presented.slice(-4),
      });
      return invalidApiKey(res);
    }
    if (inventory.credential_type !== 'business_api_key'
      || inventoryBusinessId !== businessId) {
      logger.warn('api key refused: inventory row bound to another credential', {
        businessId,
        keyLast4: presented.slice(-4),
      });
      return invalidApiKey(res);
    }
    if (inventory.status === 'revoked') return invalidApiKey(res);
    const inventoryExpiresAt = inventory.expires_at
      ? new Date(inventory.expires_at).getTime() : null;
    if (inventoryExpiresAt != null
      && (!Number.isFinite(inventoryExpiresAt) || inventoryExpiresAt <= Date.now())) {
      return invalidApiKey(res);
    }

    const isCurrent = config.api_key_hash === presentedHash;
    const legacyGraceUntil = config.previous_api_key_expires_at
      ? new Date(config.previous_api_key_expires_at).getTime() : NaN;
    const isLegacyGrace = !isCurrent
      && config.previous_api_key_hash === presentedHash
      && Number.isFinite(legacyGraceUntil) && Date.now() < legacyGraceUntil;
    // G19R2-B2: an older superseded key keeps its promised window via
    // its inventory expiry, independent of the single config slot.
    const isInventoryGrace = !isCurrent
      && inventoryExpiresAt != null && Date.now() < inventoryExpiresAt;
    const isGrace = isLegacyGrace || isInventoryGrace;
    if (!isCurrent && !isGrace) return invalidApiKey(res);

    req.apiKey = {
      businessId,
      scope: serviceAccountCredentials.API_KEY_SCOPE,
      keyLast4: inventory.key_last4
        || (isCurrent ? config.api_key_last4 : config.previous_api_key_last4)
        || presented.slice(-4),
      keyId: String(inventory.id),
      isGraceKey: isGrace,
    };
    try {
      await serviceAccountCredentials.touchLastUsed(inventory.id);
    } catch (e) {
      logger.warn('api key last-used stamp failed', { error: e.message });
    }
    return next();
  } catch (e) {
    return next(e);
  }
}

// Route-scope gate marker (Group 19 slice 4 follow-up): the v1 business
// surface authenticates by API key, not a user session, so the shared
// user-session gates do not apply. This marker tells the route scope guard
// the :businessId routes are gated: authenticateApiKey binds the request
// to exactly one business (req.apiKey.businessId), and the v1 router's
// ownBusiness check refuses any :businessId that is not the key's own.
// Kind 'api-key' is deliberately not a user-session kind, so the guard's
// session-ordering test does not apply to these routes.
markGate(authenticateApiKey, 'api-key', 'business-api-key');

module.exports = { authenticateApiKey, hashApiKey, API_KEY_RE };
