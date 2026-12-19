'use strict';

// Status wiring checkpoint (2026-12-19). Long-term system: the independent
// status Worker (status-worker/) is the public truth; the app only supplies
// safe read-only probe signals it can prove. Deletes the unconfigured
// Unknown for payments/Credit/Verify/search and the deep-health probe
// dependence (internals in the payload). Gate: statusWiring tests pin
// status-only payloads, honest Unknown when unconfigured, exact-path
// exemptions, and redirect readiness that stays inert until Emile sets
// STATUS_PAGE_URL at cutover. No DNS or Cloudflare change here.
//
// Probe honesty: config presence plus a read-only DB touch is all these
// endpoints claim. No synthetic writes, no money movement, no provider
// session creation, no internals (no hostnames, versions, queue names,
// error strings). Unknown is never reported as ok.

const PROBE_COMPONENTS = Object.freeze([
  'payments', 'credit', 'verify', 'search-maps', 'database',
]);

const PROBE_PATHS = Object.freeze(
  PROBE_COMPONENTS.map((id) => `/api/health/probes/${id}`),
);

function configured(env, name) {
  return typeof env?.[name] === 'string' && env[name].trim().length > 0;
}

async function dbOk(pool, sql) {
  try {
    await pool.query(sql);
    return true;
  } catch {
    return false;
  }
}

// Returns 'ok' | 'degraded' | 'unknown'. Unconfigured means unknown, not
// degraded and never ok: the Worker headline scope then stays honest.
async function probeComponentStatus(componentId, { pool, env = process.env } = {}) {
  switch (componentId) {
    case 'payments': {
      if (!configured(env, 'STRIPE_SECRET_KEY')) return 'unknown';
      return (await dbOk(pool, 'SELECT 1')) ? 'ok' : 'degraded';
    }
    case 'credit': {
      const secret = env?.OXSTEED_CREDIT_LEDGER_HMAC_SECRET;
      if (typeof secret !== 'string' || secret.length < 32) return 'unknown';
      return (await dbOk(pool, 'SELECT 1 FROM oxsteed_credit_accounts LIMIT 1'))
        ? 'ok' : 'degraded';
    }
    case 'verify': {
      if (!configured(env, 'DIDIT_API_KEY') || !configured(env, 'DIDIT_WORKFLOW_ID')) {
        return 'unknown';
      }
      return (await dbOk(pool, 'SELECT 1')) ? 'ok' : 'degraded';
    }
    case 'search-maps': {
      if (!(await dbOk(pool, 'SELECT 1 FROM businesses LIMIT 1'))) return 'degraded';
      // Search proves itself; maps without a key is a partial signal.
      return configured(env, 'GOOGLE_MAPS_API_KEY') ? 'ok' : 'degraded';
    }
    case 'database': {
      return (await dbOk(pool, 'SELECT 1')) ? 'ok' : 'degraded';
    }
    default:
      return null;
  }
}

function createStatusProbeHandler({ pool, env = process.env, logger = null } = {}) {
  return async function statusProbeHandler(req, res) {
    const componentId = String(req.params?.component || '');
    if (!PROBE_COMPONENTS.includes(componentId)) {
      return res.status(404).json({ status: 'unknown' });
    }
    let status;
    try {
      status = await probeComponentStatus(componentId, { pool, env });
    } catch (err) {
      logger?.error?.('Status probe failed', { component: componentId, message: err.message });
      status = 'degraded';
    }
    res.set('Cache-Control', 'no-store');
    // Status only, same contract as /api/health. Degraded and unknown use
    // 503 so generic monitors notice; the Worker reads the payload status
    // first so unknown stays unknown, never a major outage or green.
    return res.status(status === 'ok' ? 200 : 503).json({ status, component: componentId });
  };
}

// Redirect readiness without cutover: inert until Emile sets
// STATUS_PAGE_URL (for example https://status.oxsteed.com) after the
// Worker custom domain verifies. Only a clean https URL flips it; a
// malformed or credentialed value never redirects users anywhere.
function statusPageRedirectTarget(env = process.env) {
  const raw = typeof env?.STATUS_PAGE_URL === 'string' ? env.STATUS_PAGE_URL.trim() : '';
  if (!raw) return null;
  let url;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password) return null;
  if (url.pathname === '/status' && url.hostname === 'oxsteed.com') return null;
  return url.toString();
}

function createStatusRedirectMiddleware({ env = process.env } = {}) {
  return function statusRedirectMiddleware(req, res, next) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const path = String(req.path || '').replace(/\/+$/, '') || '/';
    if (path !== '/status') return next();
    const target = statusPageRedirectTarget(env);
    if (!target) return next();
    res.set('Cache-Control', 'no-store');
    return res.redirect(302, target);
  };
}

module.exports = {
  PROBE_COMPONENTS,
  PROBE_PATHS,
  probeComponentStatus,
  createStatusProbeHandler,
  statusPageRedirectTarget,
  createStatusRedirectMiddleware,
};
