'use strict';

// Server-side launch gate for product APIs.
//
// The client hides unlaunched products via LAUNCH_VISIBILITY
// (client/src/utils/launchScope.js), but nothing stopped direct API calls.
// This middleware blocks API requests to explicitly unlaunched product areas.
//
// Design:
// - Explicit blocklist only: unknown paths are allowed (fail-open) so
//   launched products are never accidentally broken.
// - Kill-switch: set LAUNCH_GATE_DISABLED=true to disable (e.g., for admin
//   preview/testing, or if a product launches without a code change).
// - Path matching uses the full URL path (req.baseUrl + req.path), because
//   when this middleware is mounted with app.use('/api/templates', ...) Express
//   strips the mount prefix from req.path.
// - Operator sub-paths stay reachable: the admin template management screens
//   (/api/templates/admin/*) and the admin Home Depot sync are already guarded
//   by authenticate + requireAdmin/requireRole in their routers, so the gate
//   lets them through. Everything user-facing under a gated prefix returns 404,
//   matching the client, which redirects /templates to /business-hub and hides
//   the product marketplace while the flags are false.

const logger = require('../utils/logger');
const { envFlagEnabled } = require('./featureFlags');

// API path prefixes mapped to their launch flag. Only prefixes listed here
// are gated; everything else passes through. Note: /api/affiliate is already
// gated by requireFeatureEnabled('Affiliate', 'AFFILIATE_ENABLED'), so it is
// not duplicated here.
const GATED_PREFIXES = Object.freeze([
  {
    prefix: '/api/templates',
    flag: 'templates',
    allow: Object.freeze(['/api/templates/admin']),
  },
  {
    prefix: '/api/marketplace/products',
    flag: 'productMarketplace',
    allow: Object.freeze(['/api/marketplace/products/sync-homedepot']),
  },
  // Review P1-210: the specialized-template intake is launch-gated in the
  // client; the public intake API is now gated too (owners keep access to
  // requests that already exist).
  {
    prefix: '/api/maintenance-requests/public',
    flag: 'specializedProfileTemplates',
    allow: Object.freeze([]),
  },
  {
    // Review P2-652: carts, cart checkout, shared carts and job kits are the
    // marketplace purchase path; gate them with the product catalog.
    prefix: '/api/carts',
    flag: 'productMarketplace',
    allow: Object.freeze([]),
  },
  {
    prefix: '/api/shared-carts',
    flag: 'productMarketplace',
    allow: Object.freeze([]),
  },
  {
    prefix: '/api/job-kits',
    flag: 'productMarketplace',
    allow: Object.freeze([]),
  },
  {
    // Dec 2 audit batch (C6, D-1111): the creator marketplace is deferred
    // to v3 (locked decision #1). This entry MUST precede the /api/media
    // entry below: the gate returns on the first prefix match, and
    // /api/media would otherwise admit creator routes while Media itself
    // is launched.
    prefix: '/api/media/creator',
    flag: 'creatorMarketplace',
    allow: Object.freeze([]),
  },
  {
    prefix: '/api/media',
    flag: 'oxsteedMedia',
    allow: Object.freeze([]),
  },
  {
    prefix: '/api/admin/media',
    flag: 'oxsteedMedia',
    allow: Object.freeze([]),
  },
]);

// Server-side resolution of every client launch key (client/src/utils/
// launchScope.js LAUNCH_DEFAULTS). Each entry is [env var, default]: the
// default mirrors the client's current build-time default, so an unset
// environment changes nothing, and setting the env var plus a redeploy flips
// that launch with no code edit. Established gates keep their existing
// variables (OXSTEED_MEDIA_LAUNCHED, VORTEX_ENABLED, AFFILIATE_ENABLED);
// the rest use OXSTEED_LAUNCH_<KEY>.
const LAUNCH_KEY_ENV = Object.freeze({
  // All-launch flip (2026-11-04, Emile-authorized): every launch key
  // defaults ON. The 2026-11-02 affiliate pairing concern (client true
  // while the API defaulted off, rendering UI against 503 APIs) is closed
  // because the affiliate API gate now defaults on too, so the map and the
  // gate agree when the env var is unset. Explicit env false still turns
  // a launch back off (envFlagEnabled honors it over the default).
  // Note: /api/launch-visibility serves the boot snapshot for the four
  // hard-gated keys (templates, productMarketplace,
  // specializedProfileTemplates, oxsteedMedia) via
  // getServerLaunchVisibility, so it cannot show a launch as live that
  // the API still blocks (or vice versa). Every other key reads env live
  // at request time; an env flip for those takes effect without a redeploy.
  affiliateRewards: ['AFFILIATE_ENABLED', true],
  aiKnowledge: ['OXSTEED_LAUNCH_AI_KNOWLEDGE', true],
  backgroundChecks: ['OXSTEED_LAUNCH_BACKGROUND_CHECKS', true],
  businessAscension: ['OXSTEED_LAUNCH_BUSINESS_ASCENSION', true],
  businessHubAdvancedOps: ['OXSTEED_LAUNCH_BUSINESS_HUB_ADVANCED_OPS', true],
  businessHubFinancialPlanning: ['OXSTEED_LAUNCH_BUSINESS_HUB_FINANCIAL_PLANNING', true],
  businessHubGrowthTools: ['OXSTEED_LAUNCH_BUSINESS_HUB_GROWTH_TOOLS', true],
  businessHubProductCommerce: ['OXSTEED_LAUNCH_BUSINESS_HUB_PRODUCT_COMMERCE', true],
  businessHubRoleMenu: ['OXSTEED_LAUNCH_BUSINESS_HUB_ROLE_MENU', true],
  businessHubRoleMenuWidgets: ['OXSTEED_LAUNCH_BUSINESS_HUB_ROLE_MENU_WIDGETS', true],
  businessHubSpecializedTemplates: ['OXSTEED_LAUNCH_BUSINESS_HUB_SPECIALIZED_TEMPLATES', true],
  businessHubVortexAccess: ['VORTEX_ENABLED', true],
  // Weekly self-audit 2026-11-04 item 1: client launch keys for the
  // consulting and franchise surfaces, mirroring their existing API gates.
  // Defaults on since the all-launch flip; /api/launch-visibility serves
  // these to the client.
  consulting: ['CONSULTING_ENABLED', true],
  // Dec 2 audit batch (C6, D-1111): the creator marketplace (gigs, tips,
  // sponsorships, boosts, disputes) shipped early against locked decision
  // #1, which defers the paid marketplace to v3. It is gated OFF by
  // default — the specific approved decision wins over the general
  // default-ON order. Set OXSTEED_LAUNCH_CREATOR_MARKETPLACE=true plus a
  // redeploy to launch it.
  creatorMarketplace: ['OXSTEED_LAUNCH_CREATOR_MARKETPLACE', false],
  oxsteedMedia: ['OXSTEED_MEDIA_LAUNCHED', true],
  discoverEverything: ['OXSTEED_LAUNCH_DISCOVER_EVERYTHING', true],
  footerUtilityPills: ['OXSTEED_LAUNCH_FOOTER_UTILITY_PILLS', true],
  franchise: ['FRANCHISE_ENABLED', true],
  // UI gaps item 2: investor launch key, mirroring the client default.
  // Default on since the all-launch flip; env false plus redeploy
  // restores the investor bounce.
  investor: ['OXSTEED_LAUNCH_INVESTOR', true],
  genericQrGenerator: ['OXSTEED_LAUNCH_GENERIC_QR_GENERATOR', true],
  helperEarnings: ['OXSTEED_LAUNCH_HELPER_EARNINGS', true],
  helperGrowthCenter: ['OXSTEED_LAUNCH_HELPER_GROWTH_CENTER', true],
  helperInvoices: ['OXSTEED_LAUNCH_HELPER_INVOICES', true],
  jobEscrowLabels: ['OXSTEED_LAUNCH_JOB_ESCROW_LABELS', true],
  jobMaterialsLogistics: ['OXSTEED_LAUNCH_JOB_MATERIALS_LOGISTICS', true],
  networkBranchSwitcher: ['OXSTEED_LAUNCH_NETWORK_BRANCH_SWITCHER', true],
  personalLifeDashboard: ['OXSTEED_LAUNCH_PERSONAL_LIFE_DASHBOARD', true],
  // Marketplace checkout flip (2026-11-04, Emile-authorized): the purchase
  // path (carts, shared carts, marketplace products, job kits) is launched,
  // so this defaults on. Setting OXSTEED_LAUNCH_PRODUCT_MARKETPLACE=false
  // plus a redeploy turns it back off (envFlagEnabled honors an explicit
  // false over the default).
  productMarketplace: ['OXSTEED_LAUNCH_PRODUCT_MARKETPLACE', true],
  resourcesMenu: ['OXSTEED_LAUNCH_RESOURCES_MENU', true],
  specializedProfileTemplates: ['OXSTEED_LAUNCH_SPECIALIZED_PROFILE_TEMPLATES', true],
  subscriptions: ['OXSTEED_LAUNCH_SUBSCRIPTIONS', true],
  templates: ['OXSTEED_LAUNCH_TEMPLATES', true],
  toolRentals: ['OXSTEED_LAUNCH_TOOL_RENTALS', true],
  vortexWorkspaceEntry: ['VORTEX_ENABLED', true],
});

// Read at call time for launches that are informational-only. For launch keys
// enforced by launchGate, return the same boot snapshot the middleware uses so
// the client cannot be told that an API is enabled when the API still returns
// 404. Environment changes for those gated keys require a redeploy.
function getServerLaunchVisibility() {
  const out = {};
  for (const [key, [envKey, defaultValue]] of Object.entries(LAUNCH_KEY_ENV)) {
    out[key] = Object.hasOwn(LAUNCH_VISIBILITY, key)
      ? LAUNCH_VISIBILITY[key]
      : envFlagEnabled(envKey, defaultValue);
  }
  // Access control center: a key whose registry feature is Off is hidden
  // for everyone (per-person Pro/Invite only is applied by
  // services/access/launchVisibility on /api/launch-visibility).
  const { featureKeyForLaunchKey } = require('../services/access/featureCatalog');
  const registry = require('../services/access/featureRegistry');
  for (const key of Object.keys(out)) {
    const featureKey = featureKeyForLaunchKey(key);
    if (out[key] && featureKey && registry.effectiveLevelSync(featureKey) === 'off') out[key] = false;
  }
  return out;
}

// Boot snapshot for the gated products only. The full map above is served by
// /api/launch-visibility; the gate enforces the same values for the four
// prefixes it blocks, so a launch enabled via env unblocks its APIs in step
// with the client UI instead of rendering against 404s.
const LAUNCH_VISIBILITY = Object.freeze({
  // All-launch flip (2026-11-04): every boot-snapshot launch defaults on,
  // matching LAUNCH_KEY_ENV above; explicit env false still turns it off.
  templates: envFlagEnabled('OXSTEED_LAUNCH_TEMPLATES', true),
  productMarketplace: envFlagEnabled('OXSTEED_LAUNCH_PRODUCT_MARKETPLACE', true),
  specializedProfileTemplates: envFlagEnabled('OXSTEED_LAUNCH_SPECIALIZED_PROFILE_TEMPLATES', true),
  oxsteedMedia: envFlagEnabled('OXSTEED_MEDIA_LAUNCHED', true),
  // Dec 2 audit batch (C6, D-1111): OFF by default, unlike the launches
  // above — see the LAUNCH_KEY_ENV entry for why.
  creatorMarketplace: envFlagEnabled('OXSTEED_LAUNCH_CREATOR_MARKETPLACE', false),
});

function isLaunchGateDisabled() {
  return String(process.env.LAUNCH_GATE_DISABLED || '').toLowerCase() === 'true';
}

/**
 * Product launch states for AI/support contexts (gap #4: launch-flag
 * blindness). Mirrors LAUNCH_VISIBILITY plus the main env-gated products
 * so the assistant never recommends a product the user cannot access.
 */
function getLaunchVisibility() {
  // All-launch flip (2026-11-04): affiliate reads through envFlagEnabled
  // with default true like every other launch surface, so an unset env
  // var reports it launched instead of off. LOGISTICS_PAYMENTS_ENABLED is
  // deliberately NOT flipped (not a launch flag); its strict read stays.
  const on = (v) => String(v || '').trim().toLowerCase() === 'true';
  return {
    templates: LAUNCH_VISIBILITY.templates,
    productMarketplace: LAUNCH_VISIBILITY.productMarketplace,
    specializedProfileTemplates: LAUNCH_VISIBILITY.specializedProfileTemplates,
    oxsteedMedia: LAUNCH_VISIBILITY.oxsteedMedia,
    creatorMarketplace: LAUNCH_VISIBILITY.creatorMarketplace,
    affiliate: envFlagEnabled('AFFILIATE_ENABLED', true),
    logisticsPayments: on(process.env.LOGISTICS_PAYMENTS_ENABLED),
  };
}

function matchesPrefix(path, prefix) {
  return path === prefix || path.startsWith(`${prefix}/`);
}

function resolveRequestPath(req) {
  // req.baseUrl holds the mount path ('/api/templates'); req.path is relative
  // to it. Fall back to originalUrl (minus the query string) when neither is
  // available, e.g. in unit tests that call the middleware directly.
  const base = typeof req.baseUrl === 'string' ? req.baseUrl : '';
  const rel = typeof req.path === 'string' ? req.path : '';
  let path = `${base}${rel === '/' && base ? '' : rel}`;
  if (!path) path = String(req.originalUrl || req.url || '').split('?')[0];
  // Normalise duplicate and trailing slashes so '/api/templates//' matches.
  path = path.replace(/\/{2,}/g, '/');
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  return path.toLowerCase();
}

// Access control center: a launched key still honors its registry level.
// Public passes synchronously (the common path); Off 404s like an unlaunched
// key; Pro and Invite only resolve for this person (featureAccessGate shape).
function registryGate(flag, req, res, next, path) {
  // Lazy require: the registry pulls in the DB pool, and this module is
  // loaded by lightweight callers (AI context) that never gate requests.
  const { featureKeyForLaunchKey } = require('../services/access/featureCatalog');
  const featureKey = featureKeyForLaunchKey(flag);
  if (!featureKey) return next();
  const registry = require('../services/access/featureRegistry');
  const level = registry.effectiveLevelSync(featureKey);
  if (level === 'public') return next();
  if (level === 'off') {
    logger.info('[launchGate] blocked feature switched off', { path, flag });
    return res.status(404).json({ error: 'Not found' });
  }
  const { _deny } = require('./featureAccessGate');
  return registry.resolveAccess(featureKey, req.user || null, {
    previewAs: req.get ? req.get('X-OxSteed-Preview-As') : null,
  }).then((decision) => (decision.allowed ? next() : _deny(res, decision)))
    .catch(() => res.status(503).json({ success: false, code: 'feature_unavailable', message: 'Please try again shortly.' }));
}

function launchGate() {
  return (req, res, next) => {
    if (isLaunchGateDisabled()) return next();
    const path = resolveRequestPath(req);
    for (const { prefix, flag, allow } of GATED_PREFIXES) {
      if (!matchesPrefix(path, prefix)) continue;
      if (allow.some((allowed) => matchesPrefix(path, allowed))) return next();
      if (LAUNCH_VISIBILITY[flag]) return registryGate(flag, req, res, next, path);
      logger.info('[launchGate] blocked unlaunched product API', { path, flag });
      return res.status(404).json({ error: 'Not found' });
    }
    return next();
  };
}

// Per-route launch gate for paths a prefix entry cannot express, e.g.
// POST /api/media/posts/:postId/boosts — a marketplace action on the
// otherwise public posts namespace. 404s exactly like the prefix gate,
// and reads the same boot snapshot (an env flip needs a redeploy).
function requireLaunch(flag) {
  return (req, res, next) => {
    if (isLaunchGateDisabled()) return next();
    if (LAUNCH_VISIBILITY[flag]) return registryGate(flag, req, res, next, resolveRequestPath(req));
    logger.info('[launchGate] blocked unlaunched product API', { path: resolveRequestPath(req), flag });
    return res.status(404).json({ error: 'Not found' });
  };
}

module.exports = {
  launchGate,
  requireLaunch,
  GATED_PREFIXES,
  LAUNCH_VISIBILITY,
  getLaunchVisibility,
  getServerLaunchVisibility,
  _resolveRequestPath: resolveRequestPath,
};
