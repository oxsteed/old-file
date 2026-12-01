/**
 * Canonical admin route and access contract.
 *
 * Navigation, protected route declarations, and route-contract tests should
 * reference these definitions instead of recreating paths or grants. The
 * server remains authoritative for authorization; the client contract keeps
 * direct navigation and discoverability aligned with it.
 *
 * Split surfaces (NOT in this manifest, by design): the main SPA owns 14
 * more admin routes that this contract cannot cover. Every manifest path
 * must resolve inside AdminApp and defineRoute's `relative` only strips a
 * leading /admin/ (see client/scripts/adminRouteContracts.test.mjs), and
 * the server allowlist only covers /admin paths
 * (server/utils/adminSpaRoutes.js). These routes are served by the generic
 * fallback (server/middleware/spaFallback.js) as index.html, not the admin
 * shell:
 * - Direct portal, behind DirectAdminRouteGate in client/src/App.jsx:
 *   /direct/admin/dashboard, /direct/admin/inbox, /direct/admin/quotes/:id,
 *   /direct/admin/calendar, /direct/admin/jobs/:id, /direct/admin/payments/:id,
 *   /direct/admin/customers/:userId, /direct/admin/settings,
 *   /direct/admin/catalog, /direct/admin/reports, /direct/admin/team,
 *   /direct/admin/email-test (the /direct/admin root itself is the
 *   directOps entry below).
 * - Logistics operator workspace, behind LogisticsOperatorGuard in
 *   client/src/App.jsx: /logistics/admin-control/login,
 *   /logistics/admin-control.
 * Do not add these as defineRoute entries: the manifest contract tests
 * fail on non-/admin paths (verified 2026-11-13, Domain 1 audit item 20).
 * If one of these routes ever moves under /admin, add it here and to the
 * allowlist instead.
 */

const defineRoute = (path, { audience = 'admin', grant = null, superOnly = false } = {}) => Object.freeze({
  path,
  relative: path.replace(/^\/admin\//, ''),
  audience,
  grant,
  superOnly,
});

export const ADMIN_ROUTE_MANIFEST = Object.freeze({
  root: defineRoute('/admin'),
  login: defineRoute('/admin/login'),
  dashboard: defineRoute('/admin/dashboard', { grant: 'manage_operations' }),
  operations: defineRoute('/admin/operations', { grant: 'manage_operations' }),
  incidents: defineRoute('/admin/operations/incidents', { grant: 'manage_operations' }),
  providerHealth: defineRoute('/admin/operations/providers', { grant: 'manage_operations' }),
  serviceOps: defineRoute('/admin/super/service-ops', { grant: 'manage_operations' }),
  users: defineRoute('/admin/users', { grant: 'manage_users' }),
  jobs: defineRoute('/admin/jobs', { grant: 'manage_operations' }),
  reports: defineRoute('/admin/reports', { grant: 'manage_operations' }),
  moderation: defineRoute('/admin/moderation', { grant: 'moderate_content' }),
  enforcement: defineRoute('/admin/enforcement', { grant: 'manage_users' }),
  contentRemovals: defineRoute('/admin/content-removals', { grant: 'moderate_content' }),
  mediaFlags: defineRoute('/admin/media-flags', { grant: 'moderate_content' }),
  // Progressive access (WP-012): reviewer queue; the server scopes it per capability.
  accessRequests: defineRoute('/admin/access-requests', { grant: 'review_access_requests' }),
  // OxSteed Invest (Track 4): reviewer queue for participation
  // applications, opportunity publish reviews, closing, and proceeds.
  // No single manifest grant covers the four reviewer permissions, so
  // the route carries no grant: AdminApp guards it with GrantGuard
  // grants=[...four invest review permissions], the nav shows it to
  // admins, and the server scopes each queue (403 when unpermitted).
  investReviewQueue: defineRoute('/admin/invest/review-queue'),
  foodOrders: defineRoute('/admin/food-orders', { grant: 'manage_orders' }),
  foodOrderDetail: defineRoute('/admin/food-orders/:id', { grant: 'manage_orders' }),
  // Track D: restaurant admin and support surfaces.
  restaurantSupport: defineRoute('/admin/restaurants/support', { grant: 'manage_support' }),
  restaurantSupportCase: defineRoute('/admin/restaurants/support/cases/:caseId', { grant: 'manage_support' }),
  restaurants: defineRoute('/admin/restaurants', { grant: 'manage_users' }),
  restaurantDetail: defineRoute('/admin/restaurants/:id', { grant: 'manage_users' }),
  restaurantMediaFlags: defineRoute('/admin/restaurants/media-flags', { grant: 'moderate_content' }),
  foodFraudSignals: defineRoute('/admin/food/fraud-signals', { grant: 'view_financials' }),
  webhookReceipts: defineRoute('/admin/super/webhook-receipts', { superOnly: true }),
  restaurantWalletIntegrity: defineRoute('/admin/super/restaurant-wallet-integrity', { superOnly: true }),
  businessAudit: defineRoute('/admin/super/business-audit', { grant: 'view_audit_log' }),
  restaurantAnalytics: defineRoute('/admin/super/restaurant-analytics', { grant: 'view_financials' }),
  skills: defineRoute('/admin/skills', { grant: 'manage_operations' }),
  support: defineRoute('/admin/support', { grant: 'manage_support' }),
  // G-36: read-only booking detail for support staff.
  supportBooking: defineRoute('/admin/support/bookings/:bookingId', { grant: 'manage_support' }),
  supportChat: defineRoute('/admin/support/chat'),
  quoteRequests: defineRoute('/admin/quote-requests', { grant: 'manage_operations' }),
  // The /direct/admin root only; its 12 sub-routes are main-SPA surfaces,
  // documented in the header above, not manifest entries.
  directOps: defineRoute('/direct/admin', { audience: 'direct' }),
  directServiceAreas: defineRoute('/admin/direct-service-areas', { grant: 'manage_operations' }),
  directCatalog: defineRoute('/admin/direct-catalog', { grant: 'manage_operations' }),
  messages: defineRoute('/admin/messages', { grant: 'message_users' }),
  search: defineRoute('/admin/search', { grant: 'view_search_logs' }),
  businesses: defineRoute('/admin/businesses', { grant: 'manage_users' }),
  toolRentals: defineRoute('/admin/tool-rentals', { grant: 'manage_operations' }),
  plannedNeeds: defineRoute('/admin/planned-needs', { grant: 'manage_operations' }),
  payments: defineRoute('/admin/payments', { grant: 'view_financials' }),
  orders: defineRoute('/admin/orders'),
  templates: defineRoute('/admin/templates'),
  consulting: defineRoute('/admin/consulting'),
  consultingPayments: defineRoute('/admin/consulting/payments'),
  scheduling: defineRoute('/admin/consulting/scheduler'),
  businessLaunch: defineRoute('/admin/consulting/business-launch'),
  consultingSessions: defineRoute('/admin/consulting/sessions'),
  orgChart: defineRoute('/admin/corporate/org-chart'),
  corporateAssignments: defineRoute('/admin/corporate/assignments'),
  logistics: defineRoute('/admin/logistics'),
  logisticsControl: defineRoute('/admin/logistics/control', { superOnly: true }),
  userSettings: defineRoute('/admin/settings'),
  learnSubmissions: defineRoute('/admin/learn/submissions', { grant: 'moderate_content' }),
  learnProductLinks: defineRoute('/admin/learn/product-links', { grant: 'moderate_content' }),
  learnAiSuggestions: defineRoute('/admin/learn/ai-suggestions', { grant: 'moderate_content' }),
  learnAssessments: defineRoute('/admin/learn/assessments', { grant: 'moderate_content' }),
  learnCohorts: defineRoute('/admin/learn/cohorts', { grant: 'moderate_content' }),
  learnCorrections: defineRoute('/admin/learn/corrections', { grant: 'moderate_content' }),
  templatePreview: defineRoute('/admin/template-preview'),
  twoFactorSetup: defineRoute('/admin/2fa-setup'),
  userDetail: defineRoute('/admin/users/:userId', { grant: 'manage_users' }),
  customer360: defineRoute('/admin/customers/:userId/360', { grant: 'manage_users' }),
  customer360Queues: defineRoute('/admin/customer360/queues', { grant: 'manage_users' }),
  customer360Anomalies: defineRoute('/admin/customer360/anomalies', { grant: 'manage_users' }),
  customer360Summaries: defineRoute('/admin/customer360/summaries', { grant: 'manage_users' }),
  jobDetail: defineRoute('/admin/jobs/:jobId', { grant: 'manage_operations' }),
  disputeList: defineRoute('/admin/disputes', { grant: 'manage_disputes' }),
  disputeDetail: defineRoute('/admin/disputes/:disputeId', { grant: 'manage_disputes' }),
  markets: defineRoute('/admin/markets'),
  licenses: defineRoute('/admin/licenses'),
  businessDetail: defineRoute('/admin/businesses/:id', { grant: 'manage_users' }),
  business360: defineRoute('/admin/businesses/:businessId/360', { grant: 'manage_users' }),
  consultingAnalytics: defineRoute('/admin/consulting/analytics'),
  queryBuilder: defineRoute('/admin/analytics/query-builder'),
  growthOverview: defineRoute('/admin/growth', { grant: 'view_growth_insights' }),
  growthDemand: defineRoute('/admin/growth/demand', { grant: 'view_growth_insights' }),
  growthClusters: defineRoute('/admin/growth/clusters', { grant: 'view_growth_insights' }),
  growthSegments: defineRoute('/admin/growth/segments', { grant: 'view_growth_insights' }),
  growthSuggestions: defineRoute('/admin/growth/suggestions', { grant: 'manage_marketing' }),
  growthCampaigns: defineRoute('/admin/growth/campaigns', { grant: 'manage_marketing' }),
  growthCampaignDetail: defineRoute('/admin/growth/campaigns/:id', { grant: 'manage_marketing' }),
  growthPartners: defineRoute('/admin/growth/partners', { grant: 'manage_affiliate_partners' }),
  growthPartnerTools: defineRoute('/admin/growth/partners/tools', { grant: 'manage_affiliate_partners' }),
  growthTaxonomy: defineRoute('/admin/growth/taxonomy', { grant: 'manage_marketing' }),
  growthSettings: defineRoute('/admin/growth/settings', { grant: 'manage_settings' }),
  reportsDashboard: defineRoute('/admin/reports/dashboard', { grant: 'moderate_content' }),
  legalAcceptances: defineRoute('/admin/legal/acceptances'),
  legalAuditLog: defineRoute('/admin/legal/audit-log'),
  legalComplianceMetrics: defineRoute('/admin/legal/compliance-metrics'),
  legalCcpaRequests: defineRoute('/admin/legal/ccpa-requests'),
  legalCcpaErasureReview: defineRoute('/admin/legal/ccpa-erasure-review'),
  growthErasureParked: defineRoute('/admin/legal/growth-erasure-parked'),
  supportAgentDashboard: defineRoute('/admin/support/agent-dashboard'),
  supportAgentOnboarding: defineRoute('/admin/support/agent-onboarding'),
  supportShifts: defineRoute('/admin/support/shifts'),
  supportAgents: defineRoute('/admin/support/agents'),
  supportKnowledgeBase: defineRoute('/admin/support/kb'),
  supportTemplates: defineRoute('/admin/support/templates'),
  supportMetrics: defineRoute('/admin/support/metrics'),
  supportSla: defineRoute('/admin/support/sla'),
  supportPerformance: defineRoute('/admin/support/performance'),
  supportCsat: defineRoute('/admin/support/csat'),
  supportQa: defineRoute('/admin/support/qa'),
  supportEscalations: defineRoute('/admin/support/escalations'),
  supportTeamHierarchy: defineRoute('/admin/support/team-hierarchy'),
  supportSettings: defineRoute('/admin/support/settings'),
  supportAudit: defineRoute('/admin/support/audit'),
  logisticsSourcingOps: defineRoute('/admin/logistics/sourcing-ops'),
  logisticsOrganizerApprovals: defineRoute('/admin/logistics/organizer-approvals'),
  logisticsLanes: defineRoute('/admin/logistics/lanes'),
  logisticsSuppliers: defineRoute('/admin/logistics/suppliers'),
  logisticsQuotes: defineRoute('/admin/logistics/quotes'),
  logisticsCampaigns: defineRoute('/admin/logistics/campaigns'),
  logisticsPurchaseOrders: defineRoute('/admin/logistics/purchase-orders'),
  logisticsShipmentOps: defineRoute('/admin/logistics/shipment-ops'),
  logisticsShipments: defineRoute('/admin/logistics/shipments'),
  logisticsComplianceReview: defineRoute('/admin/logistics/compliance-review'),
  logisticsCustoms: defineRoute('/admin/logistics/customs'),
  logisticsWarehouseOps: defineRoute('/admin/logistics/warehouse-ops'),
  logisticsWarehouses: defineRoute('/admin/logistics/warehouses'),
  logisticsAllocations: defineRoute('/admin/logistics/allocations'),
  logisticsPricing: defineRoute('/admin/logistics/pricing'),
  logisticsRestrictions: defineRoute('/admin/logistics/restrictions'),
  logisticsDisputes: defineRoute('/admin/logistics/disputes'),
  logisticsRefunds: defineRoute('/admin/logistics/refunds'),

  superDashboard: defineRoute('/admin/super/dashboard', { superOnly: true }),
  money: defineRoute('/admin/super/money', { grant: 'view_financials' }),
  // ADM-016: dual-approval queue for above-threshold money movements.
  moneyApprovals: defineRoute('/admin/super/money-approvals', { grant: 'manage_financials' }),
  restaurantCredit: defineRoute('/admin/super/restaurant-credit', { superOnly: true }),
  restaurantTopupApprovals: defineRoute('/admin/super/restaurant-topups', { grant: 'manage_financials' }),
  featuredPlacements: defineRoute('/admin/super/featured-placements', { grant: 'manage_marketing' }),
  statementOperations: defineRoute('/admin/super/statement-operations', { grant: 'view_financials' }),
  oxsteedCredit: defineRoute('/admin/super/oxsteed-credit', { grant: 'view_financials' }),
  oxsteedCreditApprovals: defineRoute('/admin/super/oxsteed-credit/approvals', { grant: 'manage_financials' }),
  oxsteedCreditDisputes: defineRoute('/admin/super/oxsteed-credit/disputes', { grant: 'view_financials' }),
  oxsteedCreditSettlements: defineRoute('/admin/super/oxsteed-credit/settlements', { grant: 'view_financials' }),
  oxsteedCreditCurrencyQuotes: defineRoute('/admin/super/oxsteed-credit/currency-quotes', { grant: 'view_financials' }),
  oxsteedCreditReconciliation: defineRoute('/admin/super/oxsteed-credit/reconciliation', { grant: 'view_financials' }),
  oxsteedCreditCompliance: defineRoute('/admin/super/oxsteed-credit/compliance', { grant: 'view_financials' }),
  oxsteedCreditReserves: defineRoute('/admin/super/oxsteed-credit/reserves', { grant: 'view_financials' }),
  oxsteedCreditPartners: defineRoute('/admin/super/oxsteed-credit/partners', { grant: 'view_financials' }),
  oxsteedCreditHealth: defineRoute('/admin/super/oxsteed-credit/health', { grant: 'view_financials' }),
  oxsteedCreditAudit: defineRoute('/admin/super/oxsteed-credit/audit', { grant: 'view_financials' }),
  oxsteedCreditAuditRequests: defineRoute('/admin/super/oxsteed-credit/audit-requests', { grant: 'view_financials' }),
  oxsteedCreditCustomers: defineRoute('/admin/super/oxsteed-credit/customers', { grant: 'view_financials' }),
  oxsteedCreditMoneyOut: defineRoute('/admin/super/oxsteed-credit/money-out', { grant: 'manage_financials' }),
  oxsteedCreditCards: defineRoute('/admin/super/oxsteed-credit/cards', { grant: 'view_financials' }),
  oxsteedCreditLedger: defineRoute('/admin/super/oxsteed-credit/ledger', { grant: 'view_financials' }),
  oxsteedCreditBackfill: defineRoute('/admin/super/oxsteed-credit/backfill', { grant: 'manage_financials' }),
  oxsteedCreditLicence: defineRoute('/admin/super/oxsteed-credit/licence', { grant: 'view_financials' }),
  revenue: defineRoute('/admin/super/revenue', { grant: 'view_financials' }),
  feeConfig: defineRoute('/admin/super/fees', { superOnly: true }),
  pricingConfig: defineRoute('/admin/super/pricing', { superOnly: true }),
  pricingOverrides: defineRoute('/admin/super/pricing-overrides', { superOnly: true }),
  financials: defineRoute('/admin/super/financials', { grant: 'view_financials' }),
  payouts: defineRoute('/admin/super/payouts', { grant: 'view_financials' }),
  restaurantPayouts: defineRoute('/admin/super/restaurant-payouts', { grant: 'manage_financials' }),
  restaurantPayRuns: defineRoute('/admin/super/restaurant-pay-runs', { grant: 'manage_financials' }),
  affiliatePayouts: defineRoute('/admin/super/affiliate-payouts', { grant: 'view_financials' }),
  affiliateQueues: defineRoute('/admin/super/affiliate-queues', { grant: 'view_financials' }),
  paymentDisputes: defineRoute('/admin/super/payment-disputes', { grant: 'manage_disputes' }),
  chargebacks: defineRoute('/admin/super/chargebacks', { superOnly: true }),
  adminSubscriptions: defineRoute('/admin/super/subscriptions', { superOnly: true }),
  treasury: defineRoute('/admin/super/treasury', { grant: 'view_financials' }),
  reconciliationExceptions: defineRoute('/admin/super/reconciliation-exceptions', { grant: 'view_financials' }),
  conversations: defineRoute('/admin/super/conversations', { superOnly: true }),
  adminAccounts: defineRoute('/admin/super/admin-accounts', { grant: 'manage_admin_accounts' }),
  permissions: defineRoute('/admin/super/permissions', { grant: 'manage_admin_accounts' }),
  workforce: defineRoute('/admin/super/workforce', { grant: 'manage_admin_accounts' }),
  regions: defineRoute('/admin/super/regions', { superOnly: true }),
  internalAccess: defineRoute('/admin/super/logistics-internal-access', { superOnly: true }),
  gateLockouts: defineRoute('/admin/super/access-gate-lockouts', { superOnly: true }),
  createUser: defineRoute('/admin/super/users/create', { superOnly: true }),
  searchLogs: defineRoute('/admin/super/search-logs', { superOnly: true }),
  settings: defineRoute('/admin/super/settings', { grant: 'manage_settings' }),
  auditLog: defineRoute('/admin/super/audit-log', { grant: 'view_audit_log' }),
  userActionLog: defineRoute('/admin/super/audit-log/user-actions', { grant: 'view_audit_log' }),
  // P1 item 12.2: delegated trust/fraud analysts open the page; the API
  // enforces the investigation-grant gate per read (super-admins pass by
  // role, analysts need an active grant, others get the request flow).
  oneTruth: defineRoute('/admin/super/one-truth', { superOnly: false }),
  franchiseHq: defineRoute('/admin/super/franchises', { superOnly: true }),
  franchiseRoyaltyFailures: defineRoute('/admin/super/franchise-royalty-failures', { superOnly: true }),
  careers: defineRoute('/admin/super/careers', { superOnly: true }),
  countryPacks: defineRoute('/admin/super/country-packs', { superOnly: true }),
  corporateSetup: defineRoute('/admin/super/corporate/departments', { superOnly: true }),
  modePolicies: defineRoute('/admin/super/mode-policies', { superOnly: true }),
  modeApprovals: defineRoute('/admin/super/mode-approvals', { superOnly: true }),
  governance: defineRoute('/admin/super/governance', { superOnly: true }),
  reliability: defineRoute('/admin/super/reliability', { grant: 'manage_operations' }),
  visitors: defineRoute('/admin/super/visitors', { grant: 'view_visitor_analytics' }),
  profileVisibility: defineRoute('/admin/super/profile-visibility', { grant: 'manage_profile_visibility' }),
});

export const adminRoute = (key) => {
  const definition = ADMIN_ROUTE_MANIFEST[key];
  if (!definition) throw new Error(`Unknown admin route contract: ${key}`);
  return definition;
};
