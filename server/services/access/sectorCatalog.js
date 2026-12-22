'use strict';

/**
 * Access control center: the sector layer above platform_features.
 *
 * The 35 sectors come from the 2026-12-02 sector map (the translator
 * sector was deleted 2026-12-11; chat translation is shared plumbing) (one end-to-end journey
 * per kind of participant). The database (platform_sectors) owns each
 * sector's access level; this catalog owns what cannot live in a row: the
 * API prefixes and client routes that belong only to that sector, which
 * discover result types it supplies, and whether it is a staff-only surface.
 *
 * Effective access to a feature is the STRICTER of its sector level and its
 * own level, decided per person (see featureRegistry). A sector switch never
 * opens a licensed feature: the feature keeps its own invite-only lock.
 *
 * Prefix rules: only paths that belong to one sector are listed. Shared
 * plumbing (auth, payments, messages, uploads, translation, restaurant menus
 * shared by diners and owners, carts shared by food and marketplace) is never
 * sector-gated, so switching one sector off cannot break another. Provider
 * callbacks (any /webhooks or /callback segment) are never sector-gated.
 *
 * Staff-only sectors (support, reviewers, admin staff, device accounts) are
 * listed for completeness. Their level is fixed: staff tools have their own
 * permission checks and never become a customer surface.
 */

const LEVELS = Object.freeze(['public', 'pro', 'invite_only', 'off']);
const RANK = Object.freeze({ public: 0, pro: 1, invite_only: 2, off: 3 });

// [key, group, options]
const RAW = [
  ['customer_jobs', 'everyday', {
    apiPrefixes: ['/api/jobs', '/api/quote-requests'],
    clientRoutes: ['/jobs', '/post-job', '/my-jobs', '/my-quotes'],
    resultTypes: ['job'],
    navIcon: 'briefcase',
  }],
  ['food', 'everyday', {
    apiPrefixes: ['/api/food'],
    clientRoutes: ['/food'],
    navIcon: 'utensils',
  }],
  ['helper', 'everyday', {
    apiPrefixes: ['/api/helper-registration', '/api/helper-quotes', '/api/helper-products', '/api/helper-settings'],
    clientRoutes: ['/helper-dashboard', '/helper', '/my-bids'],
    resultTypes: ['helper'],
    navIcon: 'user',
  }],
  ['business_owner', 'business', {
    apiPrefixes: [
      '/api/beauty-operations', '/api/creative-operations', '/api/continuity-operations',
      '/api/professional-operations', '/api/trades-operations', '/api/service-ops',
      '/api/business-listing-claims', '/api/qr-codes',
    ],
    clientRoutes: ['/business-hub', '/business-launch-status', '/business/edit-profile', '/qr-generator', '/promote'],
    resultTypes: ['business'],
    navIcon: 'store',
  }],
  ['business_team', 'business', {}],
  ['restaurant_owner', 'food', {
    apiPrefixes: ['/api/restaurant-brands'],
    clientRoutes: ['/food/merchant', '/restaurants/merchant', '/restaurants/:id/portal'],
    navIcon: 'chef',
  }],
  ['restaurant_team', 'food', {
    apiPrefixes: ['/api/runner', '/api/restaurant/displays'],
    clientRoutes: [
      '/restaurants/pos', '/food/kiosk', '/food/kitchen', '/food/queue',
      '/restaurants/runner', '/restaurants/screens', '/restaurants/inventory',
    ],
  }],
  ['local_delivery', 'everyday', {
    apiPrefixes: ['/api/delivery'],
    clientRoutes: ['/delivery'],
    navIcon: 'truck',
  }],
  ['logistics', 'business', {
    apiPrefixes: ['/api/logistics', '/api/internal/workspaces'],
    clientRoutes: ['/logistics', '/internal'],
  }],
  ['consultant', 'business', {
    apiPrefixes: ['/api/consulting'],
    apiAllow: ['/api/consulting/feedback'],
    clientRoutes: ['/consulting', '/consulting-intake', '/consultants', '/consultant-availability'],
    clientAllow: ['/consulting/feedback'],
  }],
  ['tool_rental', 'everyday', {
    apiPrefixes: ['/api/tool-rentals'],
    clientRoutes: ['/tool-rentals', '/profile/tool-rentals'],
    resultTypes: ['tool'],
  }],
  ['franchise', 'business', {
    apiPrefixes: ['/api/franchise'],
    apiAllow: ['/api/franchise/invitations'],
    clientRoutes: ['/franchise'],
    clientAllow: ['/franchise/invitations'],
  }],
  ['investor', 'money', {
    apiPrefixes: ['/api/invest', '/api/investor', '/api/lender'],
    clientRoutes: ['/invest', '/investments', '/investor', '/lender'],
    clientAllow: ['/investor/invite', '/lender/invite'],
  }],
  ['fundraiser', 'money', {}],
  ['household_life', 'everyday', {
    apiPrefixes: ['/api/household', '/api/life', '/api/planned-needs', '/api/vehicles', '/api/house'],
    clientRoutes: ['/household', '/life-dashboard', '/planned-needs', '/car-care', '/vehicles', '/house'],
    navIcon: 'home',
  }],
  ['household_delegate', 'everyday', {}],
  ['recipient_sponsor', 'everyday', {}],
  ['property_manager', 'business', {
    apiPrefixes: ['/api/property-operations', '/api/me/property'],
  }],
  ['careers', 'everyday', {
    apiPrefixes: ['/api/careers'],
    clientRoutes: ['/careers'],
    navIcon: 'clipboard',
  }],
  ['media', 'business', {
    apiPrefixes: ['/api/media'],
    clientRoutes: ['/media'],
  }],
  ['direct_booking', 'everyday', {
    apiPrefixes: ['/api/direct'],
    clientRoutes: ['/direct'],
  }],
  ['product_marketplace', 'everyday', {
    apiPrefixes: ['/api/marketplace/products', '/api/job-kits'],
    clientRoutes: ['/products', '/kits', '/marketplace'],
    resultTypes: ['product'],
    navIcon: 'cart',
  }],
  ['partner_affiliate', 'business', {
    apiPrefixes: ['/api/affiliate', '/api/partners'],
    clientRoutes: ['/affiliate'],
  }],
  ['learn', 'business', {
    apiPrefixes: ['/api/learn'],
    clientRoutes: ['/learn'],
  }],
  ['oxsteed_credit', 'money', {
    apiPrefixes: ['/api/oxsteed-credit'],
    apiAllow: ['/api/oxsteed-credit/status', '/api/oxsteed-credit/eligibility', '/api/oxsteed-credit/eligible-partners'],
    clientRoutes: ['/oxsteed-credit', '/credit/apply', '/wallet'],
  }],
  ['restaurant_credit', 'money', {
    apiPrefixes: [
      '/api/restaurants/:id/topup-eligibility', '/api/restaurants/:id/topups',
      '/api/restaurants/:id/credit-kiosks', '/api/restaurants/:id/credit-reconciliation',
      '/api/settlement-statements',
    ],
    clientRoutes: ['/restaurant-credit', '/restaurant-settlement'],
  }],
  ['bookkeeper', 'business', {
    apiPrefixes: ['/api/audit-requests'],
    clientRoutes: ['/statements/audit-requests'],
  }],
  ['support_agent', 'staff', { staffOnly: true }],
  ['reviewer', 'staff', { staffOnly: true }],
  ['admin_ops', 'staff', { staffOnly: true }],
  ['discover', 'everyday', {
    apiPrefixes: ['/api/discover', '/api/saved-searches'],
    clientRoutes: ['/discover', '/saved-searches'],
    navIcon: 'search',
  }],
  ['calendar', 'everyday', {
    apiPrefixes: ['/api/calendar'],
    clientRoutes: ['/calendar'],
    navIcon: 'calendar',
  }],
  ['device_kiosk', 'staff', { staffOnly: true }],
  ['vortex_network', 'business', {
    apiPrefixes: ['/api/vortex'],
    clientRoutes: ['/vortex', '/network'],
  }],
  // Local Economy Backbone (D-2485): town/facility/operator registry with
  // utility, health and education services. The sector seeds public so a
  // market can open town by town; the localEconomy feature itself seeds
  // invite_only, and the stricter feature level keeps residents out until
  // invited. Admin registry paths stay outside the sector prefixes.
  ['local_economy', 'everyday', {
    apiPrefixes: ['/api/local-economy'],
    clientRoutes: ['/local-economy'],
    navIcon: 'home',
  }],
];

const SECTORS = Object.freeze(RAW.map(([key, group, o], index) => Object.freeze({
  key,
  group,
  order: index,
  staffOnly: Boolean(o.staffOnly),
  // Staff surfaces are fixed at 'off' for the public; every customer sector
  // starts Public (the platform is on by default).
  defaultLevel: o.staffOnly ? 'off' : 'public',
  apiPrefixes: Object.freeze(o.apiPrefixes || []),
  apiAllow: Object.freeze(o.apiAllow || []),
  clientRoutes: Object.freeze(o.clientRoutes || []),
  clientAllow: Object.freeze(o.clientAllow || []),
  resultTypes: Object.freeze(o.resultTypes || []),
  navIcon: o.navIcon || null,
})));

const SECTOR_BY_KEY = new Map(SECTORS.map((s) => [s.key, s]));

// Every catalog feature belongs to exactly one sector. The migration seeds
// platform_features.sector_key from this map; the registry falls back to it.
const FEATURE_SECTOR = Object.freeze({
  lender: 'investor',
  invest: 'investor',
  investCommitments: 'investor',
  investor: 'investor',
  creditCashout: 'oxsteed_credit',
  creditWallet: 'oxsteed_credit',
  qrCredit: 'oxsteed_credit',
  businessInvoiceCreditPay: 'oxsteed_credit',
  restaurantCredit: 'restaurant_credit',
  restaurantCreditCustomer: 'restaurant_credit',
  restaurantGiftCards: 'restaurant_owner',
  restaurantPayroll: 'restaurant_team',
  helperBackgroundChecks: 'helper',
  helperEarnings: 'helper',
  helperGrowthCenter: 'helper',
  helperInvoices: 'helper',
  subscriptions: 'helper',
  careersBackgroundChecks: 'careers',
  careersEor: 'careers',
  franchise: 'franchise',
  logisticsFreightPayments: 'logistics',
  aiKnowledge: 'discover',
  discoverEverything: 'discover',
  footerUtilityPills: 'discover',
  resourcesMenu: 'discover',
  businessAscension: 'business_owner',
  businessHubAdvancedOps: 'business_owner',
  businessHubFinancialPlanning: 'business_owner',
  businessHubGrowthTools: 'business_owner',
  businessHubProductCommerce: 'business_owner',
  businessHubRoleMenu: 'business_owner',
  businessHubSpecializedTemplates: 'business_owner',
  genericQrGenerator: 'business_owner',
  specializedProfileTemplates: 'business_owner',
  businessHubRoleMenuWidgets: 'business_team',
  businessHubVortexAccess: 'vortex_network',
  vortexWorkspaceEntry: 'vortex_network',
  networkBranchSwitcher: 'vortex_network',
  consulting: 'consultant',
  oxsteedMedia: 'media',
  creatorMarketplace: 'media',
  jobEscrowLabels: 'customer_jobs',
  jobMaterialsLogistics: 'customer_jobs',
  personalLifeDashboard: 'household_life',
  productMarketplace: 'product_marketplace',
  templates: 'product_marketplace',
  toolRentals: 'tool_rental',
  affiliateRewards: 'partner_affiliate',
  localEconomy: 'local_economy',
});

// Recommended new-user starter set (mockup "Recommended starter · 8").
const RECOMMENDED_STARTER = Object.freeze([
  'customer_jobs', 'food', 'helper', 'product_marketplace',
  'household_life', 'careers', 'discover', 'calendar',
]);
const NEW_USER_DAYS_DEFAULT = 30;
const NEW_USER_DAYS_MAX = 365;

function getSectorDefinition(key) {
  return SECTOR_BY_KEY.get(String(key || '')) || null;
}

function sectorKeyForFeature(featureKey) {
  return FEATURE_SECTOR[featureKey] || null;
}

function featureKeysForSector(sectorKey) {
  return Object.keys(FEATURE_SECTOR).filter((k) => FEATURE_SECTOR[k] === sectorKey);
}

/** The stricter of two levels (off > invite_only > pro > public). */
function stricterLevel(a, b) {
  // Unknown values fail closed to off.
  const la = Object.prototype.hasOwnProperty.call(RANK, a) ? a : 'off';
  const lb = Object.prototype.hasOwnProperty.call(RANK, b) ? b : 'off';
  return RANK[la] >= RANK[lb] ? la : lb;
}

/** Discover result type -> owning sector. */
function sectorForResultType(type) {
  return SECTORS.find((s) => s.resultTypes.includes(type))?.key || null;
}

module.exports = {
  LEVELS,
  RANK,
  SECTORS,
  FEATURE_SECTOR,
  RECOMMENDED_STARTER,
  NEW_USER_DAYS_DEFAULT,
  NEW_USER_DAYS_MAX,
  getSectorDefinition,
  sectorKeyForFeature,
  featureKeysForSector,
  stricterLevel,
  sectorForResultType,
};
