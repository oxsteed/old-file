'use strict';

/**
 * Access control center: the code-side catalog of every switchable feature.
 *
 * The database (platform_features) owns the mutable state: the access level,
 * the license requirement flag and the license record. This catalog owns what
 * cannot live in a row: which API paths and client routes belong to a
 * feature, which legacy environment flag acts as a hard kill switch, and how
 * people who already use a feature today keep it (bridges).
 *
 * Levels:
 *   public       everyone, guests included
 *   pro          members with Pro access (utils/trial.hasProAccess)
 *   invite_only  people holding a grant (invite, approved request, admin
 *                grant) or a bridged legacy admission
 *   off          nobody (fails closed, 404 like the launch gate)
 *
 * Environment kill switches:
 *   envMode 'kill'     the env var only turns the feature OFF when it is set
 *                      to an explicit false value; unset means the database
 *                      decides (the system is on by default).
 *   envMode 'require'  the env var must be explicitly on (the integration
 *                      needs credentials, so it is off today); otherwise the
 *                      feature is off whatever the database says.
 *   envMode 'equals1'  like 'require' but the legacy check is `=== '1'`.
 *
 * defaultLevel is the seed for a new row only. Licensed features seed to
 * invite_only, everything else to public. Features that are intentionally
 * off today stay off through their env switch (envMode 'require'/'equals1'),
 * so turning the env on later restores exactly today's meaning.
 *
 * scope 'platform' marks service-level features with no person-facing path
 * of their own (workers, provider integrations, payment rails). For those the
 * level acts platform-wide: Off stops them, any other level lets them run
 * wherever their env switch is on.
 */

const SECTORS = Object.freeze([
  'jobs', 'food', 'money', 'lending', 'hiring', 'growth', 'platform',
]);

const LEVELS = Object.freeze(['public', 'pro', 'invite_only', 'off']);

// Launch keys mirrored from middleware/launchGate.js LAUNCH_KEY_ENV so every
// launch-visibility surface has a switch. Non-licensed, public by default
// (creatorMarketplace is intentionally off today).
const LAUNCH_FEATURES = [
  ['aiKnowledge', 'platform', 'OXSTEED_LAUNCH_AI_KNOWLEDGE'],
  ['businessAscension', 'growth', 'OXSTEED_LAUNCH_BUSINESS_ASCENSION'],
  ['businessHubAdvancedOps', 'growth', 'OXSTEED_LAUNCH_BUSINESS_HUB_ADVANCED_OPS'],
  ['businessHubFinancialPlanning', 'growth', 'OXSTEED_LAUNCH_BUSINESS_HUB_FINANCIAL_PLANNING'],
  ['businessHubGrowthTools', 'growth', 'OXSTEED_LAUNCH_BUSINESS_HUB_GROWTH_TOOLS'],
  ['businessHubProductCommerce', 'growth', 'OXSTEED_LAUNCH_BUSINESS_HUB_PRODUCT_COMMERCE'],
  ['businessHubRoleMenu', 'growth', 'OXSTEED_LAUNCH_BUSINESS_HUB_ROLE_MENU'],
  ['businessHubRoleMenuWidgets', 'growth', 'OXSTEED_LAUNCH_BUSINESS_HUB_ROLE_MENU_WIDGETS'],
  ['businessHubSpecializedTemplates', 'growth', 'OXSTEED_LAUNCH_BUSINESS_HUB_SPECIALIZED_TEMPLATES'],
  ['businessHubVortexAccess', 'platform', 'VORTEX_ENABLED'],
  ['consulting', 'growth', 'CONSULTING_ENABLED'],
  ['oxsteedMedia', 'growth', 'OXSTEED_MEDIA_LAUNCHED', { apiPrefixes: [] }],
  ['discoverEverything', 'platform', 'OXSTEED_LAUNCH_DISCOVER_EVERYTHING'],
  ['footerUtilityPills', 'platform', 'OXSTEED_LAUNCH_FOOTER_UTILITY_PILLS'],
  ['investor', 'lending', 'OXSTEED_LAUNCH_INVESTOR'],
  ['genericQrGenerator', 'platform', 'OXSTEED_LAUNCH_GENERIC_QR_GENERATOR'],
  ['helperEarnings', 'jobs', 'OXSTEED_LAUNCH_HELPER_EARNINGS'],
  ['helperGrowthCenter', 'jobs', 'OXSTEED_LAUNCH_HELPER_GROWTH_CENTER'],
  ['helperInvoices', 'jobs', 'OXSTEED_LAUNCH_HELPER_INVOICES'],
  ['jobEscrowLabels', 'jobs', 'OXSTEED_LAUNCH_JOB_ESCROW_LABELS'],
  ['jobMaterialsLogistics', 'jobs', 'OXSTEED_LAUNCH_JOB_MATERIALS_LOGISTICS'],
  ['networkBranchSwitcher', 'platform', 'OXSTEED_LAUNCH_NETWORK_BRANCH_SWITCHER'],
  ['personalLifeDashboard', 'platform', 'OXSTEED_LAUNCH_PERSONAL_LIFE_DASHBOARD'],
  ['productMarketplace', 'jobs', 'OXSTEED_LAUNCH_PRODUCT_MARKETPLACE'],
  ['resourcesMenu', 'platform', 'OXSTEED_LAUNCH_RESOURCES_MENU'],
  ['specializedProfileTemplates', 'growth', 'OXSTEED_LAUNCH_SPECIALIZED_PROFILE_TEMPLATES'],
  ['subscriptions', 'growth', 'OXSTEED_LAUNCH_SUBSCRIPTIONS'],
  ['templates', 'growth', 'OXSTEED_LAUNCH_TEMPLATES'],
  ['toolRentals', 'jobs', 'OXSTEED_LAUNCH_TOOL_RENTALS'],
  ['vortexWorkspaceEntry', 'platform', 'VORTEX_ENABLED'],
  ['affiliateRewards', 'growth', 'AFFILIATE_ENABLED'],
  ['creatorMarketplace', 'growth', 'OXSTEED_LAUNCH_CREATOR_MARKETPLACE', { envMode: 'require' }],
].map(([key, sector, envVar, extra = {}]) => ({
  key,
  sector,
  requiresLicense: false,
  defaultLevel: 'public',
  envVar,
  envMode: 'kill',
  launchKey: key,
  apiPrefixes: [],
  clientRoutes: [],
  ...extra,
}));

// Features that likely need a government license. This is product
// configuration for the admin, not a legal determination: the admin screen
// labels these "confirm with counsel".
const LICENSED_FEATURES = [
  {
    key: 'lender',
    sector: 'lending',
    envVar: 'LENDER_ENABLED',
    envMode: 'kill',
    defaultLevel: 'invite_only',
    apiPrefixes: ['/api/lender'],
    clientRoutes: ['/lender'],
    clientAllow: ['/lender/invite'],
    bridge: 'lenderAdmission',
    pilotEnv: 'LENDER_PILOT_USER_IDS',
    legacyInvites: 'lender',
  },
  {
    key: 'invest',
    sector: 'lending',
    envVar: 'INVEST_ENABLED',
    envMode: 'kill',
    defaultLevel: 'invite_only',
    apiPrefixes: ['/api/invest'],
    clientRoutes: ['/invest', '/investments'],
    bridge: 'investorAdmission',
    pilotEnv: 'INVEST_PILOT_USER_IDS',
    legacyInvites: 'investor',
  },
  {
    key: 'investCommitments',
    sector: 'lending',
    envVar: 'INVEST_COMMITMENTS_ENABLED',
    envMode: 'kill',
    defaultLevel: 'invite_only',
    clientRoutes: ['/invest/opportunities/:id/commit'],
    bridge: 'investorAdmission',
    pilotEnv: 'INVEST_PILOT_USER_IDS',
    parent: 'invest',
  },
  {
    key: 'creditCashout',
    sector: 'money',
    defaultLevel: 'invite_only',
    // #66/#75 (D-1559/D-1565): helper cash-out (payment layers) and the saved payout
    // destinations it pays to are cash-out surfaces too.
    apiPrefixes: [
      '/api/oxsteed-credit/withdrawals',
      '/api/oxsteed-credit/money-out',
      '/api/payment-layers/cashout',
    ],
    bridge: 'creditCustomer',
    parent: 'creditWallet',
  },
  {
    key: 'creditWallet',
    sector: 'money',
    defaultLevel: 'invite_only',
    apiPrefixes: ['/api/oxsteed-credit'],
    apiAllow: [
      '/api/oxsteed-credit/status',
      '/api/oxsteed-credit/eligibility',
      '/api/oxsteed-credit/eligible-partners',
    ],
    clientRoutes: ['/oxsteed-credit'],
    bridge: 'creditCustomer',
    // #67 (D-1562): one Credit program invite. A creditWallet grant from an
    // invite or an approved request also mints these children, so the
    // invitee gets the wallet, cash-out and Restaurant Credit together.
    bundle: ['creditCashout', 'restaurantCreditCustomer'],
  },
  {
    key: 'qrCredit',
    sector: 'money',
    envVar: 'QR_CREDIT_ENABLED',
    envMode: 'require',
    defaultLevel: 'invite_only',
    scope: 'platform',
  },
  {
    key: 'businessInvoiceCreditPay',
    sector: 'money',
    envVar: 'BUSINESS_INVOICE_CREDIT_PAY_ENABLED',
    envMode: 'equals1',
    defaultLevel: 'invite_only',
    scope: 'platform',
  },
  {
    key: 'restaurantCredit',
    sector: 'food',
    defaultLevel: 'invite_only',
    // #66 (D-1559): every restaurant-side Restaurant Credit surface, not
    // only card top-ups: customer wallet loads and approvals, wallet
    // status/integrity/statements, holds, refunds, exposure, the credit
    // approval and reserve funding, and partner settlements.
    apiPrefixes: [
      '/api/restaurants/:id/topup-eligibility',
      '/api/restaurants/:id/credit-load-policy',
      '/api/food/restaurants/:id/customer-wallet-loads',
      '/api/food/restaurants/:id/customer-wallet-load-requests',
      '/api/food/restaurants/:id/customer-wallet-status',
      '/api/food/restaurants/:id/customer-wallet-integrity',
      '/api/food/restaurants/:id/customer-wallet-reconciliation',
      '/api/food/restaurants/:id/customer-wallet-statement',
      '/api/food/restaurants/:id/customer-wallet-holds',
      '/api/food/restaurants/:id/oxsteed-credit',
      '/api/food/merchant/wallets/:id',
      '/api/food/merchant/credit-approval',
      '/api/food/merchant/credit-reserve',
    ],
    // Provider callbacks never ride these paths; the restaurant wallet
    // dispute list stays reachable so open disputes can always be answered.
    apiAllow: ['/api/food/merchant/wallets/:id/disputes'],
    clientRoutes: ['/restaurant-credit'],
    bridge: 'restaurantCreditPartner',
  },
  {
    // #66 (D-1559): the customer side of Restaurant Credit (a customer's
    // wallet at one restaurant, card/bank top-ups and manual load
    // requests). Restaurant scoped: a customer is admitted at a restaurant
    // the restaurant itself is admitted for (partner bridge or the owner's
    // grant), without a personal invite. A personal grant (the Credit
    // program bundle) opens it everywhere the restaurant offers it.
    key: 'restaurantCreditCustomer',
    sector: 'food',
    defaultLevel: 'invite_only',
    parent: 'restaurantCredit',
    apiPrefixes: [
      '/api/food/customer/wallets/:id',
      '/api/restaurants/:id/topups',
    ],
    bridge: 'restaurantCreditPartner',
    restaurantScopedCustomer: true,
  },
  {
    key: 'restaurantGiftCards',
    sector: 'food',
    envVar: 'RESTAURANT_GIFT_CARD_DELIVERY_ENABLED',
    envMode: 'require',
    defaultLevel: 'invite_only',
    scope: 'platform',
  },
  {
    key: 'restaurantPayroll',
    sector: 'food',
    defaultLevel: 'invite_only',
    apiPrefixes: [
      '/api/restaurants/:id/pay-runs',
      '/api/restaurants/:id/hq/pay-runs',
      '/api/restaurants/:id/reports/payroll',
    ],
    bridge: 'restaurantPayrollHistory',
  },
  {
    key: 'helperBackgroundChecks',
    sector: 'jobs',
    envVar: 'OXSTEED_LAUNCH_BACKGROUND_CHECKS',
    envMode: 'kill',
    launchKey: 'backgroundChecks',
    defaultLevel: 'invite_only',
    // verificationRoutes is mounted at three bases; only its background-check
    // paths belong to this feature (identity and badges stay public).
    apiPrefixes: [
      '/api/verification/background-check',
      '/api/subscription/background-check/background-check',
      '/api/subscription/identity/background-check',
    ],
    bridge: 'backgroundCheckHistory',
  },
  {
    key: 'careersBackgroundChecks',
    sector: 'hiring',
    envVar: 'CAREERS_CHECKR_ENABLED',
    envMode: 'require',
    defaultLevel: 'invite_only',
    scope: 'platform',
  },
  {
    key: 'careersEor',
    sector: 'hiring',
    envVar: 'CAREERS_EOR_ENABLED',
    envMode: 'require',
    defaultLevel: 'invite_only',
    scope: 'platform',
  },
  {
    key: 'franchise',
    sector: 'growth',
    envVar: 'FRANCHISE_ENABLED',
    envMode: 'kill',
    launchKey: 'franchise',
    defaultLevel: 'invite_only',
    apiPrefixes: ['/api/franchise'],
    apiAllow: ['/api/franchise/invitations'],
    clientRoutes: ['/franchise'],
    clientAllow: ['/franchise/invitations'],
    bridge: 'franchiseApplicant',
  },
  {
    key: 'logisticsFreightPayments',
    sector: 'jobs',
    envVar: 'LOGISTICS_PAYMENTS_ENABLED',
    envMode: 'require',
    defaultLevel: 'invite_only',
    scope: 'platform',
  },
  {
    // Local Economy Backbone P1 (D-2496): utility accounts/tickets, health
    // appointments/pharmacy and education fees are sensitive and regulated
    // per town, so the whole surface ships default ON in code but
    // invite-only unseen until control-state graduation per market. The
    // admin registry (/api/admin/local-economy) is grant-gated separately
    // so operators can be verified before any resident is invited.
    key: 'localEconomy',
    sector: 'platform',
    defaultLevel: 'invite_only',
    apiPrefixes: ['/api/local-economy'],
    clientRoutes: ['/local-economy'],
  },
].map((f) => ({
  requiresLicense: true,
  envVar: null,
  envMode: 'kill',
  apiPrefixes: [],
  apiAllow: [],
  clientRoutes: [],
  clientAllow: [],
  bridge: null,
  launchKey: null,
  ...f,
}));

const FEATURES = Object.freeze([
  ...LICENSED_FEATURES,
  // launchKey backgroundChecks/franchise are owned by the licensed rows.
  ...LAUNCH_FEATURES.filter((f) => !LICENSED_FEATURES.some((l) => l.key === f.key || l.launchKey === f.launchKey)),
].map((f) => Object.freeze({ apiAllow: [], clientAllow: [], bridge: null, scope: 'person', ...f })));

const FEATURE_BY_KEY = new Map(FEATURES.map((f) => [f.key, f]));
// launchGate / launch-visibility keys -> the registry row that owns them.
const LAUNCH_KEY_TO_FEATURE = new Map(FEATURES.filter((f) => f.launchKey).map((f) => [f.launchKey, f.key]));

function featureKeyForLaunchKey(launchKey) {
  return LAUNCH_KEY_TO_FEATURE.get(launchKey) || null;
}

function getFeatureDefinition(key) {
  return FEATURE_BY_KEY.get(key) || null;
}

module.exports = {
  SECTORS,
  LEVELS,
  FEATURES,
  getFeatureDefinition,
  featureKeyForLaunchKey,
};
