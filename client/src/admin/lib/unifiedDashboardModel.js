// Unified admin dashboard model (control-state slice 5, D-1263/D-1264).
//
// Pure functions only: no React, no network, no i18n. The dashboard pages
// in ../pages/UnifiedDashboard.jsx consume this module; the client contract
// tests in ../../scripts/unifiedDashboard.test.mjs import it directly.
//
// Group map: every manifest route key in adminRouteManifest.js is assigned
// to exactly one of the 10 groups from the approved unified mockup
// (~/workspace/admin-unified-dashboard-mockup/). Detail routes sit with
// their list route. The two dashboard routes themselves (unifiedDashboard,
// unifiedDashboardGroup) are the shell, not a group member.

// The 10 sidebar groups, in mockup order.
export const DASHBOARD_GROUPS = Object.freeze([
  { key: 'access', sections: [
    { routeKey: 'accessControl', labelKey: 'unifiedDashboard.groups.access.sections.accessControl' },
    { routeKey: 'accessRequests', labelKey: 'unifiedDashboard.groups.access.sections.accessRequests' },
    { routeKey: 'serviceAccounts', labelKey: 'unifiedDashboard.groups.access.sections.serviceAccounts' },
    { routeKey: 'investReviewQueue', labelKey: 'unifiedDashboard.groups.access.sections.investReviewQueue' },
    { routeKey: 'lenderOversight', labelKey: 'unifiedDashboard.groups.access.sections.lenderOversight' },
  ] },
  { key: 'people', sections: [
    { routeKey: 'users', labelKey: 'unifiedDashboard.groups.people.sections.users' },
    { routeKey: 'customer360Queues', labelKey: 'unifiedDashboard.groups.people.sections.customer360' },
    { routeKey: 'supportAgents', labelKey: 'unifiedDashboard.groups.people.sections.supportAgents' },
    { routeKey: 'consulting', labelKey: 'unifiedDashboard.groups.people.sections.consultants' },
    { routeKey: 'adminAccounts', labelKey: 'unifiedDashboard.groups.people.sections.adminAccounts' },
  ] },
  { key: 'businesses', sections: [
    { routeKey: 'businesses', labelKey: 'unifiedDashboard.groups.businesses.sections.businesses' },
    { routeKey: 'restaurants', labelKey: 'unifiedDashboard.groups.businesses.sections.restaurants' },
    { routeKey: 'businessLaunch', labelKey: 'unifiedDashboard.groups.businesses.sections.businessLaunch' },
    { routeKey: 'businessReviews', labelKey: 'unifiedDashboard.groups.businesses.sections.businessReviews' },
    { routeKey: 'franchiseHq', labelKey: 'unifiedDashboard.groups.businesses.sections.franchises' },
    { routeKey: 'corporateSetup', labelKey: 'unifiedDashboard.groups.businesses.sections.corporate' },
  ] },
  { key: 'jobs', sections: [
    { routeKey: 'jobs', labelKey: 'unifiedDashboard.groups.jobs.sections.jobs' },
    { routeKey: 'disputeList', labelKey: 'unifiedDashboard.groups.jobs.sections.disputes' },
    { routeKey: 'foodOrders', labelKey: 'unifiedDashboard.groups.jobs.sections.foodOrders' },
    { routeKey: 'toolRentals', labelKey: 'unifiedDashboard.groups.jobs.sections.toolRentals' },
    { routeKey: 'quoteRequests', labelKey: 'unifiedDashboard.groups.jobs.sections.quoteRequests' },
    { routeKey: 'plannedNeeds', labelKey: 'unifiedDashboard.groups.jobs.sections.plannedNeeds' },
    { routeKey: 'directCatalog', labelKey: 'unifiedDashboard.groups.jobs.sections.direct' },
  ] },
  { key: 'money', sections: [
    { routeKey: 'money', labelKey: 'unifiedDashboard.groups.money.sections.money' },
    { routeKey: 'payments', labelKey: 'unifiedDashboard.groups.money.sections.payments' },
    { routeKey: 'moneyApprovals', labelKey: 'unifiedDashboard.groups.money.sections.moneyApprovals' },
    { routeKey: 'payouts', labelKey: 'unifiedDashboard.groups.money.sections.payouts' },
    { routeKey: 'oxsteedCredit', labelKey: 'unifiedDashboard.groups.money.sections.oxsteedCredit' },
    { routeKey: 'reconciliationExceptions', labelKey: 'unifiedDashboard.groups.money.sections.reconciliation' },
    { routeKey: 'treasury', labelKey: 'unifiedDashboard.groups.money.sections.treasury' },
    { routeKey: 'adminSubscriptions', labelKey: 'unifiedDashboard.groups.money.sections.subscriptions' },
  ] },
  { key: 'safety', sections: [
    { routeKey: 'incidents', labelKey: 'unifiedDashboard.groups.safety.sections.incidents' },
    { routeKey: 'moderation', labelKey: 'unifiedDashboard.groups.safety.sections.moderation' },
    { routeKey: 'mediaFlags', labelKey: 'unifiedDashboard.groups.safety.sections.mediaFlags' },
    { routeKey: 'foodFraudSignals', labelKey: 'unifiedDashboard.groups.safety.sections.fraudSignals' },
    { routeKey: 'enforcement', labelKey: 'unifiedDashboard.groups.safety.sections.enforcement' },
    { routeKey: 'contentRemovals', labelKey: 'unifiedDashboard.groups.safety.sections.contentRemovals' },
    { routeKey: 'webhookReceipts', labelKey: 'unifiedDashboard.groups.safety.sections.webhookReceipts' },
  ] },
  { key: 'support', sections: [
    { routeKey: 'support', labelKey: 'unifiedDashboard.groups.support.sections.tickets' },
    { routeKey: 'supportCallbacks', labelKey: 'unifiedDashboard.groups.support.sections.callbacks' },
    { routeKey: 'queueOversight', labelKey: 'unifiedDashboard.groups.support.sections.queueOversight' },
    { routeKey: 'supportChat', labelKey: 'unifiedDashboard.groups.support.sections.liveChat' },
    { routeKey: 'supportSla', labelKey: 'unifiedDashboard.groups.support.sections.sla' },
    { routeKey: 'supportKnowledgeBase', labelKey: 'unifiedDashboard.groups.support.sections.knowledgeBase' },
    { routeKey: 'messages', labelKey: 'unifiedDashboard.groups.support.sections.messages' },
  ] },
  { key: 'content', sections: [
    { routeKey: 'learnSubmissions', labelKey: 'unifiedDashboard.groups.content.sections.learn' },
    { routeKey: 'templates', labelKey: 'unifiedDashboard.groups.content.sections.templates' },
    { routeKey: 'skills', labelKey: 'unifiedDashboard.groups.content.sections.skills' },
    { routeKey: 'licenses', labelKey: 'unifiedDashboard.groups.content.sections.licenses' },
    { routeKey: 'reports', labelKey: 'unifiedDashboard.groups.content.sections.reports' },
  ] },
  { key: 'growth', sections: [
    { routeKey: 'growthOverview', labelKey: 'unifiedDashboard.groups.growth.sections.growth' },
    { routeKey: 'growthCampaigns', labelKey: 'unifiedDashboard.groups.growth.sections.campaigns' },
    { routeKey: 'markets', labelKey: 'unifiedDashboard.groups.growth.sections.markets' },
    { routeKey: 'reportsDashboard', labelKey: 'unifiedDashboard.groups.growth.sections.reportsDashboard' },
    { routeKey: 'legalComplianceMetrics', labelKey: 'unifiedDashboard.groups.growth.sections.complianceMetrics' },
    { routeKey: 'visitors', labelKey: 'unifiedDashboard.groups.growth.sections.visitors' },
    { routeKey: 'logistics', labelKey: 'unifiedDashboard.groups.growth.sections.logistics' },
    { routeKey: 'promoLifecycle', labelKey: 'unifiedDashboard.groups.growth.sections.promoLifecycle' },
  ] },
  { key: 'settings', sections: [
    { routeKey: 'settings', labelKey: 'unifiedDashboard.groups.settings.sections.settings' },
    { routeKey: 'permissions', labelKey: 'unifiedDashboard.groups.settings.sections.permissions' },
    { routeKey: 'auditLog', labelKey: 'unifiedDashboard.groups.settings.sections.auditLog' },
    { routeKey: 'legalAcceptances', labelKey: 'unifiedDashboard.groups.settings.sections.legal' },
    { routeKey: 'governance', labelKey: 'unifiedDashboard.groups.settings.sections.governance' },
    { routeKey: 'modePolicies', labelKey: 'unifiedDashboard.groups.settings.sections.modePolicies' },
    { routeKey: 'countryAccess', labelKey: 'unifiedDashboard.groups.settings.sections.countryAccess' },
    { routeKey: 'writingAssistant', labelKey: 'unifiedDashboard.groups.settings.sections.writingAssistant' },
  ] },
]);

// Detail routes that are not sidebar sections but belong to a group, so a
// deep link still resolves to the right group landing page.
export const GROUP_DETAIL_ROUTES = Object.freeze({
  userDetail: 'people',
  customer360: 'people',
  customer360Anomalies: 'people',
  customer360Summaries: 'people',
  businessDetail: 'businesses',
  business360: 'businesses',
  businessAudit: 'businesses',
  jobDetail: 'jobs',
  disputeDetail: 'jobs',
  foodOrderDetail: 'jobs',
  orders: 'jobs',
  supportTicketDetail: 'support',
  supportBooking: 'support',
  reportDetail: 'content',
  templatePreview: 'content',
  restaurantDetail: 'businesses',
  restaurantSupport: 'businesses',
  restaurantSupportCase: 'businesses',
  restaurantMediaFlags: 'safety',
  restaurantAnalytics: 'businesses',
  restaurantWalletIntegrity: 'money',
  restaurantCredit: 'money',
  restaurantTopupApprovals: 'money',
  restaurantPayouts: 'money',
  restaurantPayRuns: 'money',
  affiliatePayouts: 'money',
  affiliateQueues: 'money',
  paymentDisputes: 'money',
  chargebacks: 'money',
  oxsteedCreditApprovals: 'money',
  oxsteedCreditDisputes: 'money',
  oxsteedCreditSettlements: 'money',
  oxsteedCreditCurrencyQuotes: 'money',
  oxsteedCreditReconciliation: 'money',
  oxsteedCreditCompliance: 'money',
  oxsteedCreditReserves: 'money',
  oxsteedCreditPartners: 'money',
  creditCashbackStations: 'money',
  oxsteedVerify: 'money',
  oxsteedLogistics: 'money',
  localEconomy: 'businesses',
  oxsteedCreditHealth: 'money',
  oxsteedCreditAudit: 'money',
  oxsteedCreditAuditRequests: 'money',
  oxsteedCreditCustomers: 'money',
  oxsteedCreditMoneyOut: 'money',
  oxsteedCreditCards: 'money',
  oxsteedCreditLedger: 'money',
  oxsteedCreditBackfill: 'money',
  oxsteedCreditLicence: 'money',
  revenue: 'money',
  financials: 'money',
  feeConfig: 'money',
  pricingConfig: 'money',
  pricingOverrides: 'money',
  statementOperations: 'money',
  directServiceAreas: 'jobs',
  consultingPayments: 'people',
  consultingSessions: 'people',
  consultingAnalytics: 'growth',
  scheduling: 'people',
  supportAgentDashboard: 'support',
  supportAgentOnboarding: 'support',
  supportShifts: 'support',
  supportTemplates: 'support',
  supportMetrics: 'support',
  supportPerformance: 'support',
  supportCsat: 'support',
  supportQa: 'support',
  supportEscalations: 'support',
  supportTeamHierarchy: 'support',
  supportSettings: 'settings',
  supportSlaPolicy: 'settings',
  supportAudit: 'support',
  learnProductLinks: 'content',
  learnAiSuggestions: 'content',
  learnAssessments: 'content',
  learnCohorts: 'content',
  learnCorrections: 'content',
  learnMentors: 'content',
  queryBuilder: 'growth',
  growthDemand: 'growth',
  growthClusters: 'growth',
  growthSegments: 'growth',
  growthSuggestions: 'growth',
  growthCampaignDetail: 'growth',
  growthPartners: 'growth',
  growthPartnerTools: 'growth',
  growthTaxonomy: 'growth',
  growthSettings: 'growth',
  legalAuditLog: 'settings',
  legalCcpaRequests: 'settings',
  legalCcpaErasureReview: 'settings',
  growthErasureParked: 'settings',
  logisticsSourcingOps: 'growth',
  logisticsOrganizerApprovals: 'growth',
  logisticsLanes: 'growth',
  logisticsSuppliers: 'growth',
  logisticsQuotes: 'growth',
  logisticsCampaigns: 'growth',
  logisticsPurchaseOrders: 'growth',
  logisticsShipmentOps: 'growth',
  logisticsShipments: 'growth',
  logisticsComplianceReview: 'growth',
  logisticsCustoms: 'growth',
  logisticsWarehouseOps: 'growth',
  logisticsWarehouses: 'growth',
  logisticsAllocations: 'growth',
  logisticsPricing: 'growth',
  logisticsRestrictions: 'growth',
  logisticsDisputes: 'growth',
  logisticsRefunds: 'money',
  logisticsControl: 'growth',
  featuredPlacements: 'growth',
  corporateAssignments: 'businesses',
  orgChart: 'businesses',
  franchiseRoyaltyFailures: 'businesses',
  careers: 'settings',
  countryPacks: 'settings',
  modeApprovals: 'settings',
  reliability: 'settings',
  profileVisibility: 'content',
  pageVisibility: 'content',
  siteLinks: 'content',
  searchLogs: 'settings',
  conversations: 'support',
  search: 'people',
  userActionLog: 'settings',
  oneTruth: 'safety',
  regions: 'settings',
  internalAccess: 'settings',
  gateLockouts: 'settings',
  createUser: 'people',
  workforce: 'people',
  operations: 'safety',
  providerHealth: 'safety',
  opsIntegrations: 'safety',
  serviceOps: 'settings',
  twoFactorSetup: 'settings',
  userSettings: 'settings',
});

// Route keys the dashboard deliberately does not map: the login/root
// shell routes, the /direct portal (not an admin section), and the legacy
// homes this dashboard supersedes (dashboard, superDashboard,
// workspaceHome). The contract test asserts the manifest minus this list
// equals allMappedRouteKeys().
export const UNMAPPED_ROUTE_KEYS = Object.freeze([
  'login', 'root', 'directOps', 'dashboard', 'superDashboard', 'workspaceHome',
]);

export function groupForRouteKey(routeKey) {
  for (const group of DASHBOARD_GROUPS) {
    if (group.sections.some((s) => s.routeKey === routeKey)) return group.key;
  }
  return GROUP_DETAIL_ROUTES[routeKey] || null;
}

// Every manifest route key the dashboard must account for: section keys,
// detail keys, and the shell routes themselves. The contract test asserts
// this set equals the manifest (minus login/root/directOps, which are not
// admin sections).
export function allMappedRouteKeys() {
  const keys = new Set(['unifiedDashboard', 'unifiedDashboardGroup']);
  for (const group of DASHBOARD_GROUPS) {
    for (const section of group.sections) keys.add(section.routeKey);
  }
  for (const key of Object.keys(GROUP_DETAIL_ROUTES)) keys.add(key);
  return keys;
}

// ── Priority queue (mockup §2.2): severity first, oldest first. ─────────
// A queue item: { id, kind, severity, title, meta, to, createdAt, action? }.
// severity: 'critical' | 'high' | 'medium' | 'low'. Rows without a date
// sort after dated rows inside their severity band.
export const SEVERITY_RANK = Object.freeze({ critical: 0, high: 1, medium: 2, low: 3 });

export function compareQueueItems(a, b) {
  const rank = (SEVERITY_RANK[a.severity] ?? 3) - (SEVERITY_RANK[b.severity] ?? 3);
  if (rank !== 0) return rank;
  const ta = a.createdAt ? Date.parse(a.createdAt) : Number.POSITIVE_INFINITY;
  const tb = b.createdAt ? Date.parse(b.createdAt) : Number.POSITIVE_INFINITY;
  if (ta !== tb) return ta - tb;
  return String(a.id).localeCompare(String(b.id));
}

export function buildPriorityQueue(items) {
  return [...(items || [])].sort(compareQueueItems);
}

// ── Search index (mockup §2.3) ──────────────────────────────────────────
// Static entries: { label, kind, to }. Live people/business/job hits are
// appended by the page with the same shape. Matching is case-insensitive
// substring over label + kind; fewer than 2 characters matches nothing.
export function filterSearchIndex(index, query) {
  const q = String(query || '').trim().toLowerCase();
  if (q.length < 2) return [];
  return (index || [])
    .filter((entry) => `${entry.label} ${entry.kind}`.toLowerCase().includes(q))
    .slice(0, 8);
}

// ── Health strip (mockup §2.4) ──────────────────────────────────────────
// Each entry: { key, labelKey, status: 'ok' | 'warn' | 'unavailable' }.
// Sources, all real and verified firsthand:
//   api: GET /api/health (200 = ok)
//   database: GET /api/health/deep checks.database.ok
//   workers: GET /api/admin/operations/fleet-worker-heartbeats (any stale
//     heartbeat = warn; fetch failure = unavailable)
//   webhooks: operations overview integrations.pendingWebhooks.count > 0
//     = warn, observability.failedWebhooks.count > 0 = warn
//   media: GET /api/admin/media/flags open count is a queue number, not a
//     health signal; the media pipeline has no admin health endpoint, so
//     it reports unavailable rather than a fabricated green.
//   payments: operations overview payments section available = ok.
export function healthFromSources({ health, deep, heartbeats, overview }) {
  const pendingWebhooks = Number(overview?.sections?.integrations?.pendingWebhooks?.count || 0);
  const failedWebhooks = Number(overview?.sections?.observability?.failedWebhooks?.count || 0);
  const openIncidents = Number(overview?.sections?.observability?.openIncidents?.count || 0);
  const staleWorkers = Array.isArray(heartbeats)
    ? heartbeats.filter((h) => h?.stale === true || h?.status === 'stale').length
    : null;
  return [
    { key: 'api', status: health?.status === 'ok' ? 'ok' : 'unavailable' },
    { key: 'workers', status: staleWorkers === null ? 'unavailable' : (staleWorkers > 0 ? 'warn' : 'ok') },
    { key: 'webhooks', status: (pendingWebhooks > 0 || failedWebhooks > 0) ? 'warn' : (overview ? 'ok' : 'unavailable') },
    { key: 'media', status: 'unavailable' },
    { key: 'payments', status: overview?.sections?.payments?.available ? 'ok' : 'unavailable' },
    { key: 'database', status: deep?.checks?.database?.ok === true ? 'ok' : 'unavailable' },
    { key: 'incidents', status: openIncidents > 0 ? 'warn' : (overview ? 'ok' : 'unavailable') },
  ];
}

// ── Legal holds (D-1232/D-1270) ─────────────────────────────────────────
// Held features come from fetchAccessFeatures: feature.legalHold.held with
// feature.legalHold.reason. A held feature shows its reason wherever its
// tier is shown; the home card lists each held feature with its reason.
export function heldFeatures(features) {
  return (features || []).filter((f) => f?.legalHold?.held);
}
