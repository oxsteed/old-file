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
 * and the last four characters are stored). The previous key's digest
 * is accepted only inside its grace window (G19-A15, D-1375). A
 * revoked inventory row, or an inventory expiry in the past, refuses
 * the key even when the digest still matches.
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

    // Group 19 slice 5 (D-1386): only a PRODUCTION api_access row can
    // authenticate. A test workspace key never opens the live surface,
    // and LIMIT 1 can no longer pick a test row over the production one.
    const { rows } = await pool.query(
      `SELECT business_id, config_json
         FROM business_integrations
        WHERE integration_type = 'api_access'
          AND environment = 'production'
          AND (config_json->>'api_key_hash' = $1 OR config_json->>'previous_api_key_hash' = $1)
        LIMIT 1`,
      [presentedHash],
    );
    const row = rows[0];
    if (!row) return invalidApiKey(res);
    const config = row.config_json || {};
    const isCurrent = config.api_key_hash === presentedHash;
    const isGrace = !isCurrent && config.previous_api_key_hash === presentedHash;
    if (!isCurrent && !isGrace) return invalidApiKey(res);
    if (isGrace) {
      // G19-A15: the previous key works only inside its grace window.
      const graceUntil = config.previous_api_key_expires_at
        ? new Date(config.previous_api_key_expires_at).getTime() : NaN;
      if (!Number.isFinite(graceUntil) || Date.now() >= graceUntil) return invalidApiKey(res);
    }

    // Revoke is enforced at the use point: a revoked (or expired)
    // inventory row refuses the key even when the digest still matches.
    const inventory = await serviceAccountCredentials.findByKeyHash(presentedHash);
    if (inventory) {
      if (inventory.status === 'revoked') return invalidApiKey(res);
      if (inventory.expires_at && new Date(inventory.expires_at).getTime() <= Date.now()) {
        return invalidApiKey(res);
      }
    }

    req.apiKey = {
      businessId: Number(row.business_id),
      scope: serviceAccountCredentials.API_KEY_SCOPE,
      keyLast4: (isCurrent ? config.api_key_last4 : config.previous_api_key_last4) || presented.slice(-4),
      keyId: inventory ? String(inventory.id) : null,
      isGraceKey: isGrace,
    };
    if (inventory) {
      try {
        await serviceAccountCredentials.touchLastUsed(inventory.id);
      } catch (e) {
        logger.warn('api key last-used stamp failed', { error: e.message });
      }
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
