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
 * requireFeature(key) is the route-level form for paths a prefix cannot
 * express. The admin header X-OxSteed-Preview-As is honored for admins only.
 */

const logger = require('../utils/logger');
const registry = require('../services/access/featureRegistry');
const { FEATURES } = require('../services/access/featureCatalog');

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

function previewHeader(req) {
  return req.get ? req.get('X-OxSteed-Preview-As') : req.headers?.['x-oxsteed-preview-as'];
}

function deny(res, decision) {
  if (decision.reason === 'off') return res.status(404).json({ error: 'Not found' });
  const pro = decision.reason === 'pro_required';
  return res.status(403).json({
    success: false,
    code: pro ? 'feature_pro_required' : 'feature_invite_only',
    feature: decision.key,
    message: pro ? 'This feature is part of Pro.' : 'This feature is available by invitation.',
  });
}

async function enforce(req, res, next, key, params) {
  try {
    const decision = await registry.resolveAccess(key, req.user || null, {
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

function featureAccessGate() {
  return (req, res, next) => {
    if (req.method === 'OPTIONS') return next();
    const match = matchFeature(normalizePath(req));
    if (!match) return next();
    return enforce(req, res, next, match.key, match.params);
  };
}

function requireFeature(key) {
  return (req, res, next) => enforce(req, res, next, key, req.params || {});
}

module.exports = {
  featureAccessGate,
  requireFeature,
  matchFeature,
  _deny: deny,
};
