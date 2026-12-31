'use strict';

/**
 * Access control center enforcement.
 *
 * featureAccessGate() is mounted once, after parseAuthIdentity, ahead of the
 * product routers. It maps the request path to a registry feature (most
 * specific pattern wins, ':param' matches one segment) and enforces the
 * resolved level for this person:
 *   off          404 { error: 'Not found' } (same shape as launchGate)
 *   pro          403 { code: 'feature_pro_required' } unless Pro or granted
 *   invite_only  403 { code: 'feature_invite_only' } unless invited/bridged
 * The deny bodies are deliberately plain early-access wording.
 *
 * Sectors: a feature's decision already includes its sector (stricter of
 * the two). Paths that belong only to a sector (sectorCatalog apiPrefixes)
 * are also gated by that sector's level for this person, with the same deny
 * shapes. Provider callbacks (a /webhooks or /callback segment) are never
 * sector-gated so a closed sector cannot drop payment or delivery events.
 *
 * requireFeature(key) is the route-level form for paths a prefix cannot
 * express. The admin header X-OxSteed-Preview-As is honored for admins only.
 */

const logger = require('../utils/logger');
const registry = require('../services/access/featureRegistry');
const { FEATURES } = require('../services/access/featureCatalog');
const { SECTORS, sectorKeyForFeature } = require('../services/access/sectorCatalog');

function compile(pattern) {
  return String(pattern).toLowerCase().split('/').filter(Boolean);
}

const COMPILED = FEATURES
  .filter((f) => f.apiPrefixes.length)
  .flatMap((f) => f.apiPrefixes.map((prefix) => ({
    key: f.key,
    segments: compile(prefix),
    allow: (f.apiAllow || []).map(compile),
  })))
  .sort((a, b) => b.segments.length - a.segments.length);

const SECTOR_COMPILED = SECTORS
  .filter((s) => !s.staffOnly && s.apiPrefixes.length)
  .flatMap((s) => s.apiPrefixes.map((prefix) => ({
    key: s.key,
    segments: compile(prefix),
    allow: (s.apiAllow || []).map(compile),
  })))
  .sort((a, b) => b.segments.length - a.segments.length);

const CALLBACK_SEGMENTS = new Set(['webhooks', 'webhook', 'callback', 'callbacks']);

function matchSegments(pathSegments, patternSegments) {
  if (pathSegments.length < patternSegments.length) return null;
  const params = {};
  for (let i = 0; i < patternSegments.length; i += 1) {
    const p = patternSegments[i];
    if (p.startsWith(':')) params[p.slice(1)] = pathSegments[i];
    else if (p !== pathSegments[i]) return null;
  }
  return params;
}

function normalizePath(req) {
  // Mounted at the app root, so req.path is the full path without query.
  let path = String(req.path || req.originalUrl || req.url || '').split('?')[0];
  try { path = decodeURIComponent(path); } catch { /* keep raw */ }
  return path.replace(/\/{2,}/g, '/').toLowerCase();
}

/** The feature (and path params) that owns a request path, or null. */
function matchFeature(path) {
  const segments = String(path || '').toLowerCase().split('/').filter(Boolean);
  for (const entry of COMPILED) {
    const params = matchSegments(segments, entry.segments);
    if (!params) continue;
    if (entry.allow.some((allow) => matchSegments(segments, allow))) return null;
    return { key: entry.key, params };
  }
  return null;
}

/** The sector whose own API prefix owns a request path, or null. */
function matchSector(path) {
  const segments = String(path || '').toLowerCase().split('/').filter(Boolean);
  if (segments.some((seg) => CALLBACK_SEGMENTS.has(seg))) return null;
  for (const entry of SECTOR_COMPILED) {
    if (!matchSegments(segments, entry.segments)) continue;
    if (entry.allow.some((allow) => matchSegments(segments, allow))) return null;
    return { key: entry.key };
  }
  return null;
}

function previewHeader(req) {
  return req.get ? req.get('X-OxSteed-Preview-As') : req.headers?.['x-oxsteed-preview-as'];
}

function deny(res, decision) {
  if (decision.reason === 'off') return res.status(404).json({ error: 'Not found' });
  // Control-state slice 2: the identity gate denies with its own reason
  // codes so the client can direct the user to re-verify.
  if (decision.reason === 'identity_verification_required') {
    return res.status(403).json({
      success: false,
      code: 'identity_verification_required',
      feature: decision.key || null,
      message: 'Verify your identity to use this feature.',
    });
  }
  if (decision.reason === 'identity_verification_stale') {
    return res.status(403).json({
      success: false,
      code: 'identity_verification_stale',
      feature: decision.key || null,
      message: 'Your identity verification has expired. Verify your identity again to keep using this feature.',
    });
  }
  if (decision.reason === 'identity_check_unavailable') {
    return res.status(503).json({ success: false, code: 'feature_unavailable', message: 'Please try again shortly.' });
  }
  const pro = decision.reason === 'pro_required';
  return res.status(403).json({
    success: false,
    code: pro ? 'feature_pro_required' : 'feature_invite_only',
    feature: decision.key || null,
    ...(decision.sector && !decision.key ? { sector: decision.sector } : {}),
    message: pro ? 'This feature is part of Pro.' : 'This feature is available by invitation.',
  });
}

async function enforce(req, res, next, key, params) {
  try {
    let subject = req.user || null;
    // A paired customer pad has no browser session. Resolve the wallet
    // gate against its assigned cashier only on the explicit pad operations.
    // This never creates a user session or grants an admin preview.
    if (!subject && key === 'creditWallet' && req.method === 'POST'
      && !req.headers?.cookie && !req.headers?.authorization
      && /^\/api\/oxsteed-credit\/printed\/pad\/(review|approve|reserve|capture|readiness)\/?$/.test(normalizePath(req))) {
      const { enabled, padFor } = require('../services/creditPrint/rules');
      if (enabled()) {
        try {
          const terminal = await padFor(require('../db'),req.get('X-Oxsteed-Print-Pad'),{withLock:false});
          subject = { id: terminal.cashierId };
          // Used only to isolate status polling from payment requests.
          // The transaction still revalidates pairing under the registry lock.
          req.verifiedCreditPadId = terminal.id;
        } catch {
          return res.status(403).json({ code: 'credit_print_terminal' });
        }
      }
    }
    const decision = await registry.resolveAccess(key, subject, {
      params,
      previewAs: previewHeader(req),
    });
    if (decision.allowed) return next();
    logger.info?.('[featureAccessGate] denied', { key, reason: decision.reason });
    return deny(res, decision);
  } catch (err) {
    // Fail closed: an error resolving access never opens the feature.
    logger.error?.('[featureAccessGate] resolution failed', { key, error: err.message });
    return res.status(503).json({ success: false, code: 'feature_unavailable', message: 'Please try again shortly.' });
  }
}

async function enforceSector(req, res, next, sectorKey) {
  try {
    const decision = await registry.resolveSectorAccess(sectorKey, req.user || null, {
      previewAs: previewHeader(req),
    });
    if (decision.allowed) return next();
    logger.info?.('[featureAccessGate] sector denied', { sector: sectorKey, reason: decision.reason });
    return deny(res, decision);
  } catch (err) {
    logger.error?.('[featureAccessGate] sector resolution failed', { sector: sectorKey, error: err.message });
    return res.status(503).json({ success: false, code: 'feature_unavailable', message: 'Please try again shortly.' });
  }
}

function featureAccessGate() {
  return (req, res, next) => {
    if (req.method === 'OPTIONS') return next();
    const path = normalizePath(req);
    const match = matchFeature(path);
    const sector = matchSector(path);
    // The feature decision already includes its own sector; a different
    // sector prefix on the same path is checked as well.
    const sectorKey = sector && (!match || sectorKeyForFeature(match.key) !== sector.key) ? sector.key : null;
    if (!match && !sectorKey) return next();
    const afterFeature = sectorKey ? () => enforceSector(req, res, next, sectorKey) : next;
    if (!match) return afterFeature();
    return enforce(req, res, afterFeature, match.key, match.params);
  };
}

function requireFeature(key) {
  return (req, res, next) => enforce(req, res, next, key, req.params || {});
}

module.exports = {
  featureAccessGate,
  requireFeature,
  matchFeature,
  matchSector,
  _deny: deny,
};
