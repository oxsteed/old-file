// OxSteed v2 - Express server entry point
require('dotenv').config();

// Sentry must be initialized before routes/controllers are loaded so that
// its OpenTelemetry hooks can instrument pg, http, and other modules.
// dotenv must come first so SENTRY_DSN is available from .env in development.
require('./instrument');
const Sentry = require('@sentry/node');

// Validate required env vars before anything else loads
require('./utils/validateEnv')();

const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const fs = require('fs');
const path = require('path');
const http = require('http');

const pool = require('./db');
const { poolMonitor } = require('./db');
const redis = require('./utils/redis');
const { isPracticeMode } = require('./practice/runtime');
const { currentPracticeContext, withPracticeSystemContext } = require('./practice/worldContext');
const { verifyPracticeWorldIsolation } = require('./practice/worldIsolation');
const { errorHandler } = require('./middleware/errorHandler');
const logger = require('./utils/logger');
const pricingService = require('./pricing/pricingService');
const { getRelease } = require('./utils/release');

// ── MIDDLEWARE ────────────────────────────────────────────────
const securityHeaders = require('./middleware/securityHeaders');
const correlationId = require('./middleware/correlationId');
const { otelRequestContext } = require('./middleware/otelRequestContext');
const { attachCsrfToken, validateCsrfToken } = require('./middleware/csrf');
const { parseAuthIdentity } = require('./middleware/auth');
const sanitizeInputs = require('./middleware/sanitize');
const { generalLimiter, guestReadLimiter, authenticatedLimiter, authenticatedReadLimiter, deviceApiLimiter, strictLimiter, channelWebhookLimiter, creditExportLimiter } = require('./middleware/rateLimiter');
const { webhookRateLimit } = require('./middleware/webhookAuth');
const { authenticate, requireRole } = require('./middleware/auth');
const { requireAdmin } = require('./middleware/adminAuth');
const { launchGate } = require('./middleware/launchGate');
const prerenderHelperProfile = require('./middleware/prerenderHelperProfile');
const { createSpaFallback } = require('./middleware/spaFallback');

// ── ROUTES ───────────────────────────────────────────────────
const sitemapRoutes = require('./routes/sitemap');
const robotsRoutes = require('./routes/robots');
const pageVisibilityRoutes = require('./routes/pageVisibility');
const newsletterRoutes = require('./routes/newsletter');
const authRoutes = require('./routes/auth');
const usersRoutes = require('./routes/users');
const subscriptionRoutes = require('./routes/subscription');
const webhookRoutes = require('./routes/webhook');
const { diditWebhook } = require('./controllers/webhookController');
const jobRoutes = require('./routes/jobs');
const bidRoutes = require('./routes/bids');
const paymentLayersRoutes = require('./routes/paymentLayers');
const paymentRoutes = require('./routes/payments');
const disputeRoutes = require('./routes/disputes');
const workAgreementRoutes = require('./routes/workAgreements');
const quickComposeRoutes = require('./routes/quickCompose');
const entityRoutes = require('./routes/entities');
const reviewRoutes = require('./routes/reviews');
const notificationRoutes = require('./routes/notifications');
const adminRoutes = require('./routes/admin');
const statementAdminRoutes = require('./routes/statementAdmin');
const statementIssuanceRoutes = require('./routes/statementIssuance');
const statementInvestigationRoutes = require('./routes/statementInvestigation');
const statementRenditionsRoutes = require('./routes/statementRenditions');
const createStatementArchiveRouter = require('./routes/statementArchive');
const settlementStatementArchiveRoutes = require('./routes/settlementStatementArchive');
const consentRoutes = require('./routes/consent');
const privacyRoutes = require('./routes/privacy');
const configRoutes = require('./routes/config');
const priceGuidanceRoutes = require('./routes/priceGuidance');
const twoFactorRoutes = require('./routes/twoFactor');
const passkeyRoutes = require('./routes/passkeys');
const helperRegistrationRoutes = require('./routes/helperRegistration');
const feeConfigRoutes = require('./routes/feeConfig');
const pricingRegistryRoutes = require('./routes/pricing');
const pricingOverridesRoutes = require('./routes/pricingOverrides');
const oneTruthRoutes        = require('./routes/oneTruth');
const treasuryRoutes          = require('./routes/treasury');
const agentCreditAdjustmentRoutes = require('./routes/agentCreditAdjustments');
const agentJobActionsRoutes = require('./routes/agentJobActions');
const agentBookingActionsRoutes = require('./routes/agentBookingActions');
const agentFoodRefundActionsRoutes = require('./routes/agentFoodRefundActions');
const verificationRoutes = require('./routes/verification');
const messageRoutes = require('./routes/messages');
const msgTrustRoutes = require('./routes/msgTrust');
const messageNotifyRoutes = require('./routes/messageNotify');
const lifeDashboardRoutes = require('./routes/lifeDashboard');
const householdRoutes = require('./routes/household');
const diditRoutes = require('./routes/didit');
const businessRoutes                = require('./routes/businesses');
const businessOperationsRoutes      = require('./routes/businessOperations');
const businessProductsRoutes        = require('./routes/businessProducts');
const businessProductPricingRoutes  = require('./routes/businessProductPricing');
const pricingRulesAdminRoutes       = require('./routes/pricingRulesAdmin');
const businessProfileImagesRoutes   = require('./routes/businessProfileImages');
const businessFinanceRoutes         = require('./routes/businessFinance');
const businessRecurringBillingRoutes = require('./routes/businessRecurringBilling');
const businessStaffRoutes           = require('./routes/businessStaff');
const businessReviewMgmtRoutes      = require('./routes/businessReviewMgmt');
const businessMarketingRoutes       = require('./routes/businessMarketing');
const businessWaitlistRoutes        = require('./routes/businessWaitlist');
const businessPackagesRoutes        = require('./routes/businessPackages');
const businessHealthAlertsRoutes    = require('./routes/businessHealthAlerts');
const businessLeadsRoutes           = require('./routes/businessLeads');
const businessCustomer360Routes     = require('./routes/businessCustomer360');
const businessLeadPipelineRoutes    = require('./routes/businessLeadPipeline');
const businessMsgTemplatesRoutes    = require('./routes/businessMsgTemplates');
const businessIntegrationsRoutes    = require('./routes/businessIntegrations');
const restaurantSupportRoutes       = require('./routes/restaurantSupport');
const adminRestaurantSupportRoutes  = require('./routes/adminRestaurantSupport');
const supportRoutes = require('./routes/support');
const supportChannelWebhookRoutes = require('./routes/supportChannelWebhooks');
const supportChatRoutes = require('./routes/supportChat');
const supportRoutingRoutes = require('./routes/supportRouting');
const supportAgentsRoutes = require('./routes/supportAgents');
const chatRoutes    = require('./routes/chat');
const guestChatRoutes = require('./routes/guestChat');
const geoRoutes     = require('./routes/geo');
const helperRoutes      = require('./routes/helpers');
const helperWorkRoutes   = require('./routes/helperWork');
const userSkillsRoutes  = require('./routes/userSkills');
const toolRentalsRoutes = require('./routes/toolRentals');
const qrPaymentsRoutes = require('./routes/qrPayments');
const referralRoutes       = require('./routes/referrals');
const plannedNeedsRoutes   = require('./routes/plannedNeeds');
const vehicleRoutes         = require('./routes/vehicles');
const houseRoutes           = require('./routes/house');
const helperProfileRoutes  = require('./routes/helperProfile');
const profileSlugsRoutes   = require('./routes/profileSlugs');
const helperProductsRoutes = require('./routes/helperProducts');
const leadRoutes = require('./routes/leads');
const businessReviewsRoutes = require('./routes/businessReviews');
const translateRoutes      = require('./routes/translate');
const learnRoutes          = require('./routes/learn');
const recommendationRoutes = require('./routes/recommendations');
const investorRoutes       = require('./routes/investor');
const investorInvitationRoutes = require('./routes/investorInvitations');
const investRoutes         = require('./routes/invest');
const settingsRoutes       = require('./routes/settings');
const discoverRoutes       = require('./routes/discover');
const growthRoutes         = require('./routes/growth');
const qrCodesRoutes        = require('./routes/qrCodes');
const consultingRoutes     = require('./routes/consulting');
const clinicRoutes         = require('./routes/clinic');
const quoteRequestsRoutes  = require('./routes/quoteRequests');
const consultingAllPhasesRoutes = require('./routes/consultingAllPhases');
const consultingAdminRoutes = require('./routes/consultingAdmin');
const consultingPaymentRoutes = require('./routes/consultingPayment');
const invoiceRoutes = require('./routes/invoices');
const businessLaunchRoutes = require('./routes/businessLaunch');
const franchiseRoutes = require('./routes/franchise');
const safetyRoutes    = require('./routes/safety');
const consultingFeedbackRoutes = require('./routes/consultingFeedback');
const consultantSchedulingRoutes = require('./routes/consultantScheduling');
const consultingAnalyticsRoutes = require('./routes/consultingAnalytics');
const siteVisitRoutes = require('./routes/siteVisits');
const consultingActionItemsRoutes = require('./routes/consultingActionItems');
const consultantNetworkRoutes = require('./routes/consultantNetwork');
const calendarRoutes = require('./routes/calendar');
const bookingsRoutes = require('./routes/bookings');
const receiptsRoutes = require('./routes/receipts');
const maintenanceRequestsRoutes = require('./routes/maintenanceRequests');
const propertyOperationsRoutes = require('./routes/propertyOperations');
const tradesOperationsRoutes = require('./routes/tradesOperations');
const beautyOperationsRoutes = require('./routes/beautyOperations');
const creativeOperationsRoutes = require('./routes/creativeOperations');
const professionalOperationsRoutes = require('./routes/professionalOperations');
const continuityOperationsRoutes = require('./routes/continuityOperations');
const cancellationStatsRoutes = require('./routes/cancellationStats');
const reputationRoutes = require('./routes/reputation');
const enforcementPolicyRoutes = require('./routes/enforcementPolicy');
const profileVisibilityAppealRoutes = require('./routes/profileVisibilityAppeals');
const enforcementRoutes = require('./routes/enforcement');
const reportingRoutes = require('./routes/reporting');
const legalDocumentsRoutes = require('./routes/legalDocuments');
const reviewModerationRoutes = require('./routes/reviewModeration');
const helperCancellationPoliciesRoutes = require('./routes/helperCancellationPolicies');
const marketplaceProductsRoutes = require('./routes/marketplaceProducts');
const shoppingCartsRoutes = require('./routes/shoppingCarts');
const sharedCartsRoutes = require('./routes/sharedCarts');
const jobKitsRoutes = require('./routes/jobKits');
const mobileRoutes = require('./routes/mobile');
const uploadRoutes = require('./routes/upload');
const storageRoutes = require('./routes/storage');
const moderationRoutes = require('./routes/moderation');
const foodRoutes = require('./routes/food');
const promotionAnalyticsRoutes = require('./routes/promotionAnalytics');
const oxsteedCreditRoutes = require('./routes/oxsteedCredit');
const oxsteedCreditKioskRoutes = require('./routes/oxsteedCreditKiosk');
const creditLocationReconciliationRoutes = require('./routes/creditLocationReconciliation');
const mainAppRoutes = require('./routes/mainApp');
const directRoutes = require('./routes/direct');
const { sendDirectServiceAreaPage } = require('./routes/directServiceAreaPage');
// OxSteed Restaurants — canonical ops surface (Phase 2: checklists + SOPs, migration 306)
const restaurantRoutes = require('./routes/restaurants');
// OxSteed Restaurants — merchant payouts (Stripe Connect per restaurant, migration 656)
const restaurantPayoutRoutes = require('./routes/restaurantPayouts');
// OxSteed Restaurants — customer top-ups with OxSteed approval (migration 663)
const restaurantTopupRoutes = require('./routes/restaurantTopups');
const adminRestaurantTopupRoutes = require('./routes/adminRestaurantTopups');
const adminRestaurantPayoutRoutes = require('./routes/adminRestaurantPayouts');
const adminRestaurantPayRunsRoutes = require('./routes/adminRestaurantPayRuns');
const adminFeaturedPlacementRoutes = require('./routes/adminFeaturedPlacement');
const adminMessageOutboxRoutes = require('./routes/adminMessageOutbox');
const adminRestaurantMediaRoutes = require('./routes/adminRestaurantMedia');
// Team / role / Vortex (per OxSteed team-role spec, migration 245)
const businessTeamRoutes   = require('./routes/businessTeam');
const careerRoutes         = require('./routes/careers');
const vortexAccessRoutes   = require('./routes/vortex');
const meWorkspaceRoutes    = require('./routes/meWorkspace');
const progressiveAccessRoutes = require('./routes/progressiveAccess');
const runnerWorkspaceRoutes = require('./routes/runner');
// OxSteed corporate hierarchy (migration 246)
const corporateRolesRoutes = require('./routes/corporateRoles');
const internalWorkspaceRoutes = require('./routes/internalWorkspaces');
// OxSteed Logistics branch (migration 247)
const logisticsRoutes      = require('./routes/logistics');
const logisticsAdminRoutes = require('./routes/logisticsAdmin');
const localDeliveryRoutes  = require('./routes/localDelivery');
// Per-mode platform approval gates (migration 272)
const modePlatformApprovalRoutes = require('./routes/modePlatformApprovals');
// roleToggleRoutes removed - use POST /api/auth/switch-role instead (authController.switchRole)
// The old /api/role-toggle endpoint had no session invalidation, no helper_profiles row
// creation, and no fresh JWT issuance, causing inconsistent auth state.

const app = express();

if (isPracticeMode()) {
  app.use((_req, res, next) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
    return next();
  });
}
// Per-request method context for deep access checks (decision 5).
app.use(require('./utils/requestContext').requestContextMiddleware);
// Direct app-container loopback only, before public-origin middleware so the
// local operator probe never needs an origin secret. Remote requests get 404.
app.get('/internal/release/business-invoice-manual-fence', require('./services/businessInvoiceManualReleaseFence').localStatus);
app.get('/internal/release/station-parcel-fence', require('./services/stationParcelReleaseFence').localStatus);
const httpServer = http.createServer(app);
// SECURITY: number of trusted proxy hops for req.ip resolution.
// Production path is Cloudflare -> Coolify/Traefik -> app, i.e. 2 hops, so
// the default is 2. TRUST_PROXY_HOPS overrides it (e.g. "1" for a single
// reverse proxy in local Docker setups). Non-numeric, non-finite, or negative
// values fall back to the default so req.ip cannot be spoofed by a crafted
// X-Forwarded-For header.
function resolveTrustProxyHops() {
  const parsed = Number.parseInt(process.env.TRUST_PROXY_HOPS || '2', 10);
  if (!Number.isFinite(parsed) || parsed < 0) return 2;
  return parsed;
}
app.set('trust proxy', resolveTrustProxyHops());
// Review P3-1107: reject requests that bypass the CDN, where XFF is forgeable.
app.use(require('./middleware/originLock').createOriginLock());
// Review P3-13-F16: fail closed in production. When the origin is directly
// reachable, X-Forwarded-For is forgeable and every IP-keyed rate limiter can
// be rotated past. The origin lock above only works when ORIGIN_SHARED_SECRET
// is set (Cloudflare transform rule adds the header), so booting production
// without it silently disables that protection. The boot check itself runs
// below, after the isProduction definition.
// Review P3-13-F19: bound server-side timeouts so slowloris-style attacks do
// not depend entirely on the proxy. headersTimeout < requestTimeout is
// required by Node; values stay generous enough for large legitimate uploads.
httpServer.headersTimeout = 30 * 1000;    // slow-header (slowloris) ceiling
httpServer.requestTimeout = 120 * 1000;   // full request (headers + body) ceiling
httpServer.keepAliveTimeout = 5 * 1000;   // idle keep-alive ceiling
const PORT = process.env.PORT || 5000;
const canonicalHostRedirect = require('./middleware/canonicalHost');
app.use(canonicalHostRedirect);

// ── ALLOWED ORIGINS (shared by Express CORS and Socket.IO) ────
const rawAllowedOrigins = (process.env.CORS_ORIGINS || process.env.CLIENT_URL || 'http://localhost:3000')
  .split(',').map(o => o.trim()).filter(Boolean);

// Safety: strip localhost origins in production to avoid accidental exposure.
const isProduction = (process.env.NODE_ENV || 'production') === 'production';
const allowedOrigins = isProduction
  ? rawAllowedOrigins.filter((origin) => !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin))
  : rawAllowedOrigins;
const isTestLoopbackOrigin = (origin) =>
  !isProduction && /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin || '');

if (isProduction && rawAllowedOrigins.length !== allowedOrigins.length) {
  logger.warn('CORS: stripped localhost origins in production', { rawAllowedOrigins, allowedOrigins });
}

if (allowedOrigins.length === 0) {
  logger.error('CORS: no allowed origins configured', { rawAllowedOrigins, allowedOrigins });
}

// Review P3-13-F16: fail closed in production (see assertOriginLockBoot in
// middleware/originLock.js). Refuse to boot when the origin lock cannot
// engage, unless the operator explicitly opts out.
try {
  require('./middleware/originLock').assertOriginLockBoot();
} catch (err) {
  // eslint-disable-next-line no-console
  console.error(`FATAL: ${err.message}`);
  process.exit(1);
}

// ── REALTIME BOOTSTRAP ─────────────────────────────────────────
// One Engine.IO transport owns HTTP upgrades. Feature boundaries are Socket.IO
// namespaces, never independent Socket.IO servers attached to httpServer.
const { createRealtimeServer } = require('./bootstrap/realtime');
const realtime = createRealtimeServer({
  httpServer,
  allowedOrigins,
  pool,
  jwtSecret: process.env.JWT_SECRET,
});
// ── INCIDENT ALERTING ─────────────────────────────────────
// Enterprise incident detection and alerting
const incidentAlertService = require('./services/incidentAlertService');
logger.info('Incident alert service initialized');

// ── REQUEST LOGGING ──────────────────────────────────────────
app.use(logger.requestMiddleware());

// ── CORRELATION ID ───────────────────────────────────────────
// Assign a unique ID to each request for tracing and audit logging
app.use(correlationId);
app.use(otelRequestContext);

// ── METRICS TRACKING ──────────────────────────────────────────
// Enterprise-grade metrics for monitoring and alerting
const { metricsMiddleware } = require('./middleware/metricsMiddleware');
app.use('/api/', metricsMiddleware);

// ── SECURITY ─────────────────────────────────────────────────
app.use(securityHeaders);
app.use(cors({
  origin: (origin, cb) => {
    if (!origin || allowedOrigins.includes(origin) || isTestLoopbackOrigin(origin)) return cb(null, true);
    // Deny silently instead of throwing: an Error here becomes a 500 + Sentry
    // event on every disallowed origin (e.g. /v1/graphql probes). cb(null, false)
    // omits the CORS headers so the browser blocks the request.
    return cb(null, false);
  },
  credentials: true,
}));

// ── COUNTRY ALLOWLIST GATE (item 28, Emile 2026-12-13) ───────
// Only admin-opened countries (US + HT seeded) may reach OxSteed; every
// other country is blocked for everyone, admins included. Exemptions:
// GET/HEAD /health and /api/health, plus signed provider webhook routes
// (Emile 2026-12-13 option 1; handlers verify signatures and fail
// closed). Mounted before
// webhooks, rate limiters, auth, and all routes so nothing slips past.
// Fails open when the CF-IPCountry edge header is absent/invalid/unknown
// (local/dev/direct origin) or the allowlist is unreadable with no cached
// copy. No env bypass. See middleware/countryAccessGate.js.
app.use(require('./middleware/countryAccessGate').countryAccessGate);

// ── WEBHOOK ROUTES (before global rate limiters AND body parsing) ───
// Stripe needs raw body for signature verification.
// These routes skip the global API limiters, but each gets the dedicated
// inbound webhook limiter (600 req / 5 min per IP): generous enough that a
// provider retry burst never hits a 429, while still capping abuse.
// The limiter runs before express.raw() and signature verification so
// rejected traffic is counted cheaply.
app.use('/api/webhooks', webhookRateLimit, webhookRoutes);

// Verification & Didit webhooks also need raw body for HMAC verification.
// Must be mounted before express.json() to prevent body-parser from consuming
// the request stream (same pattern as Stripe above).
const verificationCtrl = require('./controllers/verificationController');
// Careers vendor webhooks (Checkr checks, EOR partner, Stripe boosts):
// raw body for signature checks; each is 503 until configured.
const careerWebhooks = require('./controllers/careers/webhookController');
app.post('/api/careers/webhooks/checkr', webhookRateLimit, express.raw({ type: 'application/json', limit: '256kb' }), careerWebhooks.checkr);
app.post('/api/careers/webhooks/eor', webhookRateLimit, express.raw({ type: 'application/json', limit: '256kb' }), careerWebhooks.eor);
app.post('/api/careers/webhooks/stripe', webhookRateLimit, express.raw({ type: 'application/json', limit: '256kb' }), careerWebhooks.stripe);
app.post('/api/verification/webhooks/checkr', webhookRateLimit, express.raw({ type: 'application/json' }), verificationCtrl.checkrWebhook);
app.post('/api/verification/webhooks/identity', webhookRateLimit, express.raw({ type: 'application/json' }), verificationCtrl.identityWebhook);
// Backwards-compatible alias. Configure Didit to use /api/webhooks/didit.
// P3-5-F15: both routes land in the same webhookController.diditWebhook
// handler, which dedupes on webhook_event_receipts(provider='didit',
// event_id) with an in-flight guard and a per-session verdict watermark
// (beginDiditWebhookEvent), so a delivery to each route (or a provider
// retry) is processed exactly once. The alias stays until the Didit
// dashboard is confirmed to point at /api/webhooks/didit; removing it
// earlier would silently drop webhooks.
app.post('/api/didit/webhook', webhookRateLimit, express.raw({ type: 'application/json' }), diditWebhook);

// Provider-agnostic support channel ingress uses its own bounded limiter and
// raw body so HMAC signatures cover the exact bytes sent by the provider.
app.use('/api/support/webhooks', channelWebhookLimiter, express.raw({ type: 'application/json', limit: '64kb' }), supportChannelWebhookRoutes);

// Telematics provider webhooks sign the exact request bytes, so this route
// also needs the raw body for HMAC verification. Mounted before
// express.json() (same pattern as the verification/Didit webhooks above);
// the JSON-parser mount inside localDeliveryRoutes was removed to avoid
// double-registration.
app.post('/api/restaurant-marketplaces/:integrationId/webhook', webhookRateLimit, express.raw({type:'application/json',limit:'256kb'}), require('./controllers/restaurantMarketplaceWebhookController').receive);

const telematicsWebhookCtrl = require('./controllers/deliveryTelematicsWebhookController');
app.post('/api/delivery/webhooks/telematics/:provider', webhookRateLimit, express.raw({ type: 'application/json' }), telematicsWebhookCtrl.receiveWebhook);

// S-G2 (D-642): Twilio voice-relay webhook — Twilio calls this when the
// relay number is dialed. The request carries Twilio's signature, not a
// user session, so it mounts before the maintenance gate like the other
// provider webhooks and parses its own urlencoded body (the global
// parsers mount after the webhook mounts).
const deliveryPhoneRelayCtrl = require('./controllers/deliveryPhoneRelayController');
app.post('/api/delivery/webhooks/phone-relay', webhookRateLimit, express.urlencoded({ extended: true, limit: '64kb' }), deliveryPhoneRelayCtrl.handleRelayCall);

// ── RATE LIMITING ────────────────────────────────────────────
// Review P3-7-F07: maintenance_mode now has a real runtime reader. The gate
// sits after the webhook mounts (provider webhooks carry their own HMAC auth
// and must keep flowing during maintenance) and after CORS (so preflights
// and the 503 JSON stay readable cross-origin).
app.use(require('./middleware/maintenanceGate').createMaintenanceGate());
// Budgets split by method class (D-2481): guest reads 900 and guest
// mutations 200 per 15 min per IP; signed-in reads 1800 and mutations
// 500 per 15 min per user. Each limiter skips the other classes so
// browsing never exhausts the write budget or the reverse.
app.use('/api/', guestReadLimiter);
app.use('/api/', generalLimiter);
// Paired display credentials get a bounded per-device budget on every API
// route. This must be global because display tokens are also used by public
// food feeds and device-authorized order status routes.
app.use('/api/', deviceApiLimiter);
app.use('/api/', authenticatedReadLimiter);
app.use('/api/', authenticatedLimiter);
// Auth routes apply operation-specific limits once, after body parsing.
// A shared mount here double-counted login attempts and let session traffic
// exhaust the sign-in budget.
app.use('/api/privacy/delete-account', strictLimiter);
app.use('/api/privacy/export', strictLimiter);
app.use('/api/practice/start', strictLimiter);
app.use('/api/practice/reset', strictLimiter);

// ── BODY PARSING ─────────────────────────────────────────────
// The AI support chat carries one base64 image (≤2 MB file) in its JSON body,
// so only that route gets a larger limit. It runs first; the global parser
// below then skips the already-parsed body. Everything else stays at 1 MB.
require('./middleware/chatMessageBodyParser').mountChatMessageBodyParser(app);
app.use('/api/partners', express.json({limit:'64kb',verify:(req,res,buffer)=>{req.growthRawBody=buffer;}}));
// D-ENG-06: age provider callbacks keep the raw body for signature checks.
app.use('/api/activity/age-verification/callback', express.json({limit:'64kb',verify:(req,res,buffer)=>{req.rawBody=buffer;}}));
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// ── INPUT SANITIZATION ───────────────────────────────────────
app.use(sanitizeInputs);

// ── RESPONSE SANITIZATION ────────────────────────────────────
// Remove sensitive data from error responses, prevent information disclosure
const { responseSanitizer, addAdditionalSecurityHeaders } = require('./middleware/responseSanitizer');
app.use(responseSanitizer);
app.use(addAdditionalSecurityHeaders);

// ── CSRF PROTECTION ──────────────────────────────────────────
// ── FIX #9: CSRF TOKEN PROTECTION ───────────────────────────
// Pentest fix: parseAuthIdentity runs FIRST and establishes the user id
// from a signature-valid access cookie or Bearer token (never rejecting),
// so attach/validate below actually see cookie sessions. Previously these
// two ran before any authentication, req.user was always unset, and
// validation silently skipped every cookie-authenticated request. Bearer
// requests stay exempt in csrf.js (a cross-site form cannot set an
// Authorization header); cookie sessions are validated.
// This prevents Cross-Site Request Forgery attacks where external sites
// trick authenticated users into making unintended API calls.
//
// Tokens are:
// - Generated once per session and reused
// - Validated via constant-time comparison (timing-attack resistant)
// - Cached in-memory with 24-hour expiry
// - Sent as X-CSRF-Token header (cannot be forged via form submissions)
//
const practiceWorldContext = require('./practice/worldContext');
app.use(practiceWorldContext.createPracticeRequestContext());
// Practice responses can contain world-private records. Keep the proxy and
// browser caches from reusing them across independent practice sessions.
app.use((req, res, next) => {
  if (!req.practiceWorldId) return next();
  const originalSetHeader = res.setHeader.bind(res);
  res.setHeader = (name, value) => {
    if (String(name).toLowerCase() === 'cache-control') {
      return originalSetHeader(name, 'private, no-store');
    }
    return originalSetHeader(name, value);
  };
  res.setHeader('Cache-Control', 'private, no-store');
  next();
});
app.use(parseAuthIdentity);
app.use(practiceWorldContext.createPracticeWorldGuard({ pool }));
app.use(attachCsrfToken);
app.use(validateCsrfToken);

// Access control center (Public / Pro / Invite only / Off per feature). Runs
// after identity so it can resolve the level for this person; fails closed.
const { featureAccessGate } = require('./middleware/featureAccessGate');
require('./services/access/featureRegistry').startRegistry();
app.use(featureAccessGate());

// ── API VERSIONING ───────────────────────────────────────────
// Detects version from ?v=v2 or API-Version header, defaults to v1
// Enables soft versioning for gradual migration to explicit /api/v1/, /api/v2/ URLs
const { apiVersionMiddleware } = require('./middleware/apiVersioning');
app.use('/api/', apiVersionMiddleware);

// ── HEALTH CHECK ─────────────────────────────────────────────
const { checkReadiness } = require('./services/readinessService');

app.get(['/ready', '/api/ready'], async (req, res) => {
  const result = await checkReadiness({ pool, redis });
  res.status(result.status === 'ready' ? 200 : 503).json(result);
});

// Item 28: /api/health is exempt from the country allowlist gate, so it
// carries status only, no timestamps or diagnostics.
app.get('/api/health', async (req, res) => {
  // Batch C: health proves DB + applied migrations match this
  // release + disk not critical; status only, no internals.
  try {
    const { checkHealth } = require('./services/healthService');
    const health = await checkHealth({ pool });
    if (health.status !== 'ok') {
      logger.warn('Health check degraded', { checks: health.checks });
      return res.status(503).json({ status: 'degraded' });
    }
    return res.json({ status: 'ok' });
  } catch (err) {
    logger.error('Health check failed', { message: err.message });
    return res.status(503).json({ status: 'degraded' });
  }
});

// PWA silent updates (D-444): the build id open tabs compare against before
// calling registration.update(). Unauthenticated and cache-free on purpose:
// the value is public release metadata (same id the client build stamps),
// and a cached answer would hide a fresh deploy from the tab asking.
app.get('/api/version', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ buildId: getRelease() || '' });
});

// Status wiring: safe read-only probe signals for the independent status
// Worker, plus redirect readiness that stays inert until STATUS_PAGE_URL
// is set at cutover (Emile domain). Status-only payloads, honest Unknown.
const { createStatusProbeHandler, createStatusRedirectMiddleware } = require('./services/statusProbes');
app.get('/api/health/probes/:component', createStatusProbeHandler({ pool, logger }));
app.use(createStatusRedirectMiddleware());

// Deep health check for uptime monitors (DB + optional Redis).
// Does not include 3rd party calls (Stripe) to keep it fast/reliable.
app.get('/api/health/deep', async (req, res) => {
  const startedAt = Date.now();
  const result = {
    status: 'ok',
    timestamp: new Date().toISOString(),
    checks: {
      database: { ok: false },
      migrations: { ok: false, status: 'unknown' },
      disk: { ok: false, status: 'unknown', usedPercent: null, level: 'unknown' },
      redis: { ok: true, enabled: false },
    },
    latencyMs: 0,
  };

  try {
    await pool.query('SELECT 1');
    result.checks.database.ok = true;
  } catch (err) {
    result.status = 'degraded';
    result.checks.database.ok = false;
    result.checks.database.error = 'database unreachable';
    logger.error('Deep health DB check failed', { message: err.message });
  }

  try {
    const { checkHealth } = require('./services/healthService');
    const health = await checkHealth({ pool });
    result.checks.migrations = {
      ok: health.checks.migrations === 'ok',
      status: health.checks.migrations,
      pending: health.checks.migrationsPending ?? null,
      unexpected: health.checks.migrationsUnexpected ?? null,
    };
    result.checks.disk = {
      ok: health.checks.disk === 'ok',
      status: health.checks.disk,
      usedPercent: health.checks.diskUsedPercent ?? null,
      level: health.checks.diskLevel || 'unknown',
      warnPercent: 70,
      criticalPercent: 85,
    };
    if (!result.checks.migrations.ok || health.checks.disk === 'critical') {
      result.status = 'degraded';
    }
  } catch (err) {
    result.status = 'degraded';
    logger.warn('Deep health migration/disk check failed', { message: err.message });
  }

  try {
    const redis = require('./utils/redis');
    if (redis) {
      result.checks.redis.enabled = true;
      const pong = await redis.ping();
      result.checks.redis.ok = pong === 'PONG';
      if (!result.checks.redis.ok) {
        result.status = 'degraded';
        result.checks.redis.error = 'redis ping failed';
      }
    }
  } catch (err) {
    // Redis is optional; treat ping failures as degraded but keep response.
    result.status = 'degraded';
    result.checks.redis.enabled = true;
    result.checks.redis.ok = false;
    result.checks.redis.error = 'redis exception';
    logger.warn('Deep health Redis check failed', { message: err.message });
  }

  result.latencyMs = Date.now() - startedAt;
  const statusCode = result.status === 'ok' ? 200 : 503;
  res.status(statusCode).json(result);
});

// Lightweight liveness endpoint for process monitors. Container traffic gates
// use /ready so an alive-but-unprepared process never receives requests.
// Item 28: exempt from the country allowlist gate, so status only.
app.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

// Review P3-7-F09: public launch-state snapshot. The client used to hardcode
// oxsteedMedia:true while the server required OXSTEED_MEDIA_LAUNCHED=true,
// so the client rendered Media UI against 404 APIs. The server is the single
// source of truth; the client fetches this at boot and overrides its
// build-time defaults. Public and cheap (env reads only).
app.get('/api/launch-visibility', async (req, res) => {
  const { envFlagEnabled } = require('./middleware/featureFlags');
  const { getServerLaunchVisibility } = require('./middleware/launchGate');
  const { resolveLaunchVisibilityFor } = require('./services/access/launchVisibility');
  res.set('Cache-Control', 'no-store');
  // Access control center: each launch key also honors its registry level
  // for this person (Off hides it; Pro/Invite only show it to those allowed).
  const launches = await resolveLaunchVisibilityFor(getServerLaunchVisibility(), req.user || null, req)
    .catch(() => getServerLaunchVisibility());
  res.json({
    media: envFlagEnabled('OXSTEED_MEDIA_LAUNCHED', true) && launches.oxsteedMedia !== false,
    launches,
  });
});

// Detailed pool metrics are operational telemetry and must not be public.
// Use /health or /ready for unauthenticated process/load-balancer checks.
app.get('/api/health/pool', requireAdmin, (req, res) => {
  res.json(poolMonitor.getMetrics());
});

// ── MOBILE APP ASSOCIATION ───────────────────────────────────
// Universal Links require this JSON to be served without a file extension.
// Set APPLE_TEAM_ID in production to the Team ID from Apple Developer.
const { getAppleAppAssociation } = require('./services/appleAppAssociation');
app.get(['/.well-known/apple-app-site-association', '/apple-app-site-association'], (req, res) => {
  res.type('application/json').send(getAppleAppAssociation());
});


// ── API ROUTES ───────────────────────────────────────────────
app.use('/api/auth', authRoutes);
app.use('/api/practice', require('./routes/practice'));
app.use('/api/runner', runnerWorkspaceRoutes);
app.use('/api/users', usersRoutes);
app.use('/api/subscription', subscriptionRoutes);
app.use('/api/jobs', jobRoutes);
app.use('/api/bids', bidRoutes);
app.use('/api/payment-layers', paymentLayersRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/disputes', disputeRoutes);
app.use('/api/work-agreements', workAgreementRoutes);
app.use('/api/quick-compose', quickComposeRoutes);
app.use('/api/entities', entityRoutes);
app.use('/api/reviews', reviewRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/page-visibility', pageVisibilityRoutes);
app.use('/api/newsletter', newsletterRoutes);
app.use('/api/site-links', require('./routes/siteLinks'));
app.use('/api/admin', adminRoutes);
app.use('/api/admin', agentJobActionsRoutes);
app.use('/api/admin/statements', statementAdminRoutes);
app.use('/api/statement-issuance', statementIssuanceRoutes);
app.use('/api/consent', consentRoutes);
app.use('/api/activity', require('./routes/activity'));
app.use('/api/partners', require('./routes/partners'));
app.use('/api/o', require('./routes/offerLinks'));
app.post('/api/consent/tracking', require('./middleware/rateLimiter').strictLimiter,
  authenticate, require('./routes/activity').sameOrigin, require('./routes/activity').trackingConsent);
app.use('/api/admin/growth', require('./routes/growthInsights'));
app.use('/api/admin/operational-notices', require('./routes/adminOperationalNotices'));
app.use('/api/admin/access-control', require('./routes/adminAccessControl'));
app.use('/api/admin/country-access', require('./routes/adminCountryAccess'));
app.use('/api/feature-access', require('./routes/featureAccess'));
app.use('/api/writing-assistant', require('./routes/writingAssistant').router);
app.use('/api/admin/writing-assistant', require('./routes/writingAssistant').adminRouter);
app.use('/api/privacy', privacyRoutes);
app.use('/api/config', configRoutes);
app.use('/api/price-guidance', priceGuidanceRoutes);
app.use('/api/2fa', twoFactorRoutes);
app.use('/api/2fa/passkeys', passkeyRoutes);
const userPasskeyRoutes = require('./routes/userPasskeys');
app.use('/api/passkeys', userPasskeyRoutes);
app.use('/api/helper-registration', helperRegistrationRoutes);
app.use('/api/auth/helper/register', helperRegistrationRoutes); // alias for frontend
app.use('/api/subscription/background-check', verificationRoutes);
app.use('/api/subscription/identity', verificationRoutes);
app.use('/api/fee-config', feeConfigRoutes);
app.use('/api/pricing', pricingRegistryRoutes);
app.use('/api/admin/pricing-overrides', pricingOverridesRoutes);
app.use('/api/admin/one-truth',        oneTruthRoutes);
app.use('/api/admin/treasury',         treasuryRoutes);
app.use('/api/admin/media',            launchGate(), require('./routes/mediaAdmin'));
app.use('/api/admin/food-orders',      require('./routes/adminFoodOrders'));
app.use('/api/agent', agentCreditAdjustmentRoutes);
app.use('/api/agent', agentFoodRefundActionsRoutes);
app.use('/api/agent/bookings', agentBookingActionsRoutes);
app.use('/api/verification', verificationRoutes);
app.use('/api/messages', msgTrustRoutes);
app.use('/api/messages/notify', messageNotifyRoutes);
app.use('/api/messages', messageRoutes);
app.use('/api/life', lifeDashboardRoutes);
app.use('/api/household', householdRoutes);
app.use('/api/didit', diditRoutes);
app.use('/api/businesses', businessRoutes);
app.use('/api/businesses', businessOperationsRoutes);
app.use('/api/businesses', businessProductsRoutes);
app.use('/api/businesses', require('./routes/marketplaceMerchantReturns'));
app.use('/api/businesses', pricingRulesAdminRoutes);
app.use('/api/businesses', businessFinanceRoutes);
app.use('/api/businesses', businessRecurringBillingRoutes);
app.use('/api/businesses', businessStaffRoutes);
app.use('/api/businesses', businessReviewMgmtRoutes);
app.use('/api/businesses', businessMarketingRoutes);
// Decision 1: public, token-scoped broadcast open/click/unsubscribe tracking.
app.use('/api/broadcast-tracking', require('./routes/broadcastTracking'));
app.use('/api/businesses', businessWaitlistRoutes);
app.use('/api/businesses', businessPackagesRoutes);
app.use('/api/businesses', businessHealthAlertsRoutes);
app.use('/api/businesses', businessLeadsRoutes);
app.use('/api/businesses', businessCustomer360Routes);
// Backward-compatible alias used by older mobile/web clients.
app.use('/api/businesses', businessLeadPipelineRoutes);
app.use('/api/businesses', businessMsgTemplatesRoutes);
app.use('/api/businesses', businessIntegrationsRoutes);
// Group 19 slice 4, G19-A2: read-only v1 business surface for API-key
// callers. Key-only auth; no session fallback.
const businessApiV1Routes = require('./routes/businessApiV1');
app.use('/api/v1/businesses', businessApiV1Routes);
app.use('/api/businesses', businessProductPricingRoutes);
app.use('/api/businesses', businessTeamRoutes);
// Groups 5-6 (items 201-300): owner console + team member work.
const businessOwnerConsole = require('./routes/businessOwnerConsole');
app.use('/api/businesses', businessOwnerConsole.router);
app.use('/api/business-listing-claims', businessOwnerConsole.claimRouter);
app.use('/api/me/business-visits', businessOwnerConsole.meRouter);
app.use('/api/me/former-workplaces', businessOwnerConsole.formerRouter);
const propertyManager = require('./routes/propertyManager');
app.use('/api/businesses', propertyManager.router);
app.use('/api/me/property', propertyManager.meRouter);
  app.use('/api/careers',    careerRoutes);
  app.use('/api/vortex',     vortexAccessRoutes);
app.use('/api/me',         meWorkspaceRoutes);
// Progressive account access (docs/progressive-access): applicant + reviewer APIs, flag-gated.
app.use('/api/me',         progressiveAccessRoutes.meRouter);
app.use('/api/admin/access-requests', progressiveAccessRoutes.adminRouter);
// Signup provisioning requests (PR #804 G-4/G-23/G-35): the visible record
// for staff, device/service-account, and partner signup asks.
const signupProvisioningRoutes = require('./routes/signupProvisioning');
app.use('/api/me', signupProvisioningRoutes.meRouter);
app.use('/api/admin/signup-provisioning-requests', signupProvisioningRoutes.adminRouter);
// Group 19 slice 4, 961/G19-A8: service-account credential inventory.
const serviceAccountCredentialsRoutes = require('./routes/serviceAccountCredentials');
app.use('/api/me/service-account-credentials', serviceAccountCredentialsRoutes.meRouter);
app.use('/api/admin/service-account-credentials', serviceAccountCredentialsRoutes.adminRouter);
app.use('/api/admin/corporate', corporateRolesRoutes);
app.use('/api/internal/workspaces', internalWorkspaceRoutes);
// OxSteed Logistics branch
app.use('/api/logistics',       logisticsRoutes);
app.use('/api/delivery',        localDeliveryRoutes);
app.use('/api/admin/logistics', authenticate, logisticsAdminRoutes);
// Per-mode platform approval gates — user-facing + admin queues.
app.use('/api/mode-approvals', modePlatformApprovalRoutes.userRouter);
app.use('/api/admin',          modePlatformApprovalRoutes.adminRouter);
app.use('/api/business-profile', businessProfileImagesRoutes);
app.use('/api/leads', leadRoutes);
app.use('/api/reviews/business', businessReviewsRoutes);
app.use('/api/chat', chatRoutes);
// Legacy guest-to-helper API (/api/guest-chat). Not used by PublicProfileMessenger
// (profile guest gate → /api/chat/profile-message + sessionStorage contact).
// Kept registered for older/mobile clients and securityHardening tests.
// Do not expand; prefer profile messenger guest gate for new work.
app.use('/api/guest-chat', guestChatRoutes);
app.use('/api/support', supportRoutes);
app.use('/api/support-chat', supportChatRoutes);
app.use('/api/support-routing', supportRoutingRoutes);
app.use('/api/support/agents', supportAgentsRoutes);
app.use('/api/geo',          geoRoutes);
app.use('/api/helpers/me', helperWorkRoutes);
app.use('/api/helpers',      helperRoutes);
app.use('/api/user-skills',  userSkillsRoutes);
app.use('/api/tool-rentals', toolRentalsRoutes);
app.use('/api/qr-payments', qrPaymentsRoutes);
app.use('/api/referrals',    referralRoutes);
app.use('/api/planned-needs', plannedNeedsRoutes);
app.use('/api/vehicles',      vehicleRoutes);
app.use('/api/house',         houseRoutes);
app.use('/api/helper-profile', helperProfileRoutes);
app.use('/api/profile-slugs', profileSlugsRoutes);
app.use('/api/helper-products', helperProductsRoutes);
app.use('/api/translate',      translateRoutes);
app.use('/api/learn',            learnRoutes);
app.use('/api/recommendations',  recommendationRoutes);
app.use('/api/investor',         investorRoutes);
app.use('/api/investor-invitations', investorInvitationRoutes);
app.use('/api/invest',           investRoutes);
const lenderRoutes = require('./routes/lender');
const adminLenderRoutes = require('./routes/adminLender');
const lenderInvitationRoutes = require('./routes/lenderInvitations');
app.use('/api/lender', lenderRoutes);
app.use('/api/lender-invitations', lenderInvitationRoutes);
app.use('/api/admin/lender', adminLenderRoutes);
app.use('/api/settings',     settingsRoutes);
app.use('/api/discover',     discoverRoutes);
app.use('/api/growth',       growthRoutes);
const appVersionRoutes   = require('./routes/appVersion');
app.use('/api/app-version', appVersionRoutes);
const taxRoutes          = require('./routes/tax');
app.use('/api/tax',          taxRoutes);
const helperQuotesRoutes  = require('./routes/helperQuotes');
app.use('/api/helper-quotes', helperQuotesRoutes);
const savedSearchesRoutes = require('./routes/savedSearches');
app.use('/api/saved-searches', savedSearchesRoutes);
app.use('/api/qr-codes',     qrCodesRoutes);
// Review P3-940: consulting is launched by default since the all-launch
// flip (2026-11-04); every consulting router (payments, purchase,
// scheduling, ...) carries the same CONSULTING_ENABLED gate, and explicit
// CONSULTING_ENABLED=false still 503s.
const requireConsultingLaunched = require('./middleware/featureFlags').requireFeatureEnabled('Consulting', 'CONSULTING_ENABLED', true);
// NOTE: specific /api/consulting routers must mount before consultingRoutes,
// whose routes would otherwise shadow more specific mounts. (Group 10
// Slice E, D-1430: the old GET /:id catch-all is deleted.)
app.use('/api/consulting',   requireConsultingLaunched, consultingPaymentRoutes);
app.use('/api/quote-requests', quoteRequestsRoutes);
app.use('/api/consulting',   requireConsultingLaunched, consultingAllPhasesRoutes);
// Review P3-7-F01 (by design): the consulting admin router stays ungated so
// operators can configure and preview the product before launch. Every
// handler requires admin auth with granular permissions, all actions are
// audit-logged, and the router cannot move real money: the only payment
// write (markInvoicePaid) records off-platform methods (bank_transfer,
// check, cash, card_terminal) and charges nothing in Stripe. All
// customer-facing consulting routers above and below carry
// requireConsultingLaunched.
app.use('/api/consulting/admin', consultingAdminRoutes);
app.use('/api/consulting',   consultingRoutes);
app.use('/api/clinic', clinicRoutes);
app.use('/api/invoices',     invoiceRoutes);
app.use('/api/consulting/feedback', requireConsultingLaunched, consultingFeedbackRoutes);
app.use('/api/consulting/business-launch', requireConsultingLaunched, businessLaunchRoutes);
app.use('/api/franchise', franchiseRoutes);
app.use('/api/safety',   safetyRoutes);
app.use('/api/consulting/analytics', requireConsultingLaunched, consultingAnalyticsRoutes);
app.use('/api/analytics', siteVisitRoutes);
app.use('/api/consulting', requireConsultingLaunched, consultingActionItemsRoutes);
app.use('/api/consulting/contractor', requireConsultingLaunched, consultantNetworkRoutes);
app.use('/api/scheduling', requireConsultingLaunched, consultantSchedulingRoutes);
app.use('/api/helper-settings', helperCancellationPoliciesRoutes);
// NOTE: /api/role-toggle intentionally removed - see comment near top of file

// Sentry wizard "Verify" route - development/staging only (omit in production)
if (process.env.NODE_ENV !== 'production') {
  app.get('/debug-sentry', function mainHandler(req, res) {
    throw new Error('My first Sentry error!');
  });
}

// ── INLINE ROUTES ──────────────────────────────────────
const cartCheckoutRoutes = require('./routes/cartCheckout');
const ordersRoutes = require('./routes/orders');
const adminOrdersRoutes = require('./routes/adminOrders');
const adminProductsRoutes = require('./routes/adminProducts');
const reconciliationRoutes = require('./routes/reconciliation');
const opsActionsRoutes = require('./routes/opsActions');
const serviceOpsRoutes = require('./routes/serviceOps');
const governanceRoutes = require('./routes/governance');
const workforceRoutes = require('./routes/workforce');
const reliabilityRoutes = require('./routes/reliability');
const queueClosureRoutes = require('./routes/queueClosure'); // Slice C item 33 (Q11)
const opsIntegrationsRoutes = require('./routes/opsIntegrations');
const providerHealthRoutes = require('./routes/providerHealth');
const fraudCaseRoutes = require('./routes/fraudCases');
const settingsChangeRoutes = require('./routes/settingsChanges');
const apiProductsRoutes = require('./routes/apiProducts');
const connectorRoutes = require('./routes/connector');
const affiliatePayoutsRoutes = require('./routes/affiliatePayouts');
const abTestRoutes = require('./routes/abTestRoutes');
const payoutRoutes = require('./routes/payoutRoutes');
const discountCodesRoutes = require('./routes/discountCodes');
const emailPreferencesRoutes = require('./routes/emailPreferences');
const smsNotificationsRoutes = require('./routes/smsNotifications');
const templateRoutes = require('./routes/templates');
const monitoringRoutes = require('./routes/monitoring');
const countryConfigRoutes = require('./routes/countryConfig');
app.use('/api/calendar', calendarRoutes);
app.use('/api/bookings', bookingsRoutes);
app.use('/api/receipts', receiptsRoutes);
app.use('/api/maintenance-requests', launchGate(), maintenanceRequestsRoutes);
app.use('/api/property-operations', propertyOperationsRoutes);
app.use('/api/trades-operations', tradesOperationsRoutes);
app.use('/api/beauty-operations', beautyOperationsRoutes);
app.use('/api/creative-operations', creativeOperationsRoutes);
app.use('/api/professional-operations', professionalOperationsRoutes);
app.use('/api/continuity-operations', continuityOperationsRoutes);
app.use('/api/cancellation-stats', cancellationStatsRoutes);
app.use('/api/reputation', reputationRoutes);
app.use('/api/enforcement-policy', enforcementPolicyRoutes);
app.use('/api/profile-visibility', profileVisibilityAppealRoutes);
app.use('/api/enforcement', enforcementRoutes);
app.use('/api/reports', reportingRoutes);
app.use('/api/legal', legalDocumentsRoutes);
app.use('/api/admin/legal', legalDocumentsRoutes);
app.use('/api', reviewModerationRoutes);
app.use('/api/marketplace/products', launchGate(), marketplaceProductsRoutes);
app.use('/api/carts', launchGate(), shoppingCartsRoutes);
app.use('/api/carts', launchGate(), cartCheckoutRoutes);
app.use('/api/shared-carts', launchGate(), sharedCartsRoutes);
app.use('/api/job-kits', launchGate(), jobKitsRoutes);
app.use('/api/mobile', mobileRoutes);
app.use('/api/upload', uploadRoutes);
app.use('/api/storage', storageRoutes);
app.use('/api/moderation', moderationRoutes);
app.use('/api/main-app', mainAppRoutes);
app.use('/api/direct', directRoutes);
app.use('/api/food', foodRoutes);
app.use('/api/promotion-analytics', promotionAnalyticsRoutes);
app.use('/api/oxsteed-credit', oxsteedCreditRoutes);
app.use('/api/credit-cashback', require('./routes/creditCashbackStations'));
// OxSteed Verify identity rail (approved spec 2026-12-15): tiers,
// consent, encrypted embeddings, deduplication, user-held credentials,
// tenant verification events. Verdicts only, never biometric data.
app.use('/api/verify', require('./routes/oxsteedVerify'));
// OxSteed Logistics parcel network (approved spec 2026-12-15):
// station depots, chain of custody, escrow on proof of delivery,
// drivers never carry cash.
app.use('/api/parcels', require('./routes/oxsteedLogistics'));
// Credit Everywhere Phase 1: self-serve participant apply. Any
// authenticated user (business owner, helper) can apply; the customer
// role gate on the main credit router does not apply here.
// B9 (D-1016): these mounts sit outside the credit router, so they carry
// the router's mutation limiter and no-store headers explicitly. The POST
// is rate-limited like every other credit mutation; the GET is read-only
// so it takes the no-store headers only.
// D-1287 (#888-3): the mounts stay outside the router, but the apply
// endpoint is inside the Credit launch gate: applyForCreditParticipation
// requires the oxsteed_credit_enabled flag (the operator freeze does not
// block applications; an application creates a pending row, no money moves).
const { creditMutationLimiter } = require('./middleware/rateLimiter');
const { noStoreCreditResponse } = require('./routes/oxsteedCredit');
app.post(
  '/api/oxsteed-credit/participants/apply',
  authenticate,
  creditMutationLimiter,
  noStoreCreditResponse,
  require('./middleware/rejectImpersonated').rejectImpersonated,
  require('./controllers/oxsteedCreditController').applyForCredit
);
// G-25: applicant-side status for the caller's own participant rows.
app.get(
  '/api/oxsteed-credit/participants/me',
  authenticate,
  noStoreCreditResponse,
  require('./controllers/oxsteedCreditController').getMyParticipants
);
app.use('/api/media', launchGate(), require('./routes/media'));
// Monthly statement operations: private archive, entry investigation, and
// accessible renditions. Each router enforces per-request authorization.
app.use('/api/statement-archive', createStatementArchiveRouter());
app.use('/api/settlement-statements', settlementStatementArchiveRoutes);
app.use('/api/statements/exports', require('./routes/statementExports'));
app.use('/api', require('./routes/statementCenter'));
app.use('/api/statements', require('./routes/statementSearch'));
app.use('/api/statements', creditExportLimiter, statementRenditionsRoutes);
app.use('/api', statementInvestigationRoutes);
app.use('/api', require('./routes/statementDisputeMessages'));
// Group 14 Slice 5d (716-720, D-430): audit-request intake workflow.
// Each endpoint enforces per-request authorization (owner, admin, or an
// auditor holding an active grant); nothing here moves money.
app.use('/api/audit-requests', require('./routes/auditRequests')());
// Device-authenticated OxSteed Credit kiosk hardware (redeem / cash-out),
// scoped to a restaurant + paired device the same way POS/Kitchen/Display are.
app.use('/api/restaurants/:restaurantId/credit-kiosks/:deviceId', oxsteedCreditKioskRoutes);
// Group 13 Slice 4h (686-690): the participant/HQ door of the location
// reconciliation surface — user-authenticated behind
// requireRestaurantAccess, one restaurant's locations only.
app.use('/api/restaurants/:restaurantId/credit-reconciliation', creditLocationReconciliationRoutes);
app.use('/api/restaurants', restaurantSupportRoutes);
app.use('/api/admin/restaurants/support', adminRestaurantSupportRoutes);
app.use('/api/restaurants', require('./routes/restaurantPersona')); // Group 8 items 351-450
app.use('/api/restaurants', restaurantRoutes);
app.use('/api/restaurants', require('./routes/storeHubs'));
app.use('/api/restaurants', require('./routes/restaurantDevices'));
app.use('/api/restaurant-brands', require('./routes/restaurantBrands'));
app.use('/api/restaurant/displays', require('./routes/restaurantDisplays'));
app.use('/api/restaurants', restaurantPayoutRoutes);
app.use('/api/restaurants', restaurantTopupRoutes);
app.use('/api/admin/restaurant-topups', adminRestaurantTopupRoutes);
app.use('/api/admin/restaurant-payouts', adminRestaurantPayoutRoutes);
app.use('/api/admin/restaurant-pay-runs', adminRestaurantPayRunsRoutes);
app.use('/api/admin/featured-placements', adminFeaturedPlacementRoutes);
app.use('/api/admin/message-notification-outbox', adminMessageOutboxRoutes);
app.use('/api/admin/restaurant-media', adminRestaurantMediaRoutes);
app.get('/api/business/:businessId/workspace/mobile-summary', require('./middleware/auth').authenticate, require('./middleware/requireBusinessAccess')({ minRole: 'any' }), require('./controllers/mobileController').getBusinessMobileSummary);
app.use('/api/orders', ordersRoutes);
app.use('/api/admin/orders', adminOrdersRoutes);
app.use('/api/admin/products', adminProductsRoutes);
app.use('/api/admin/reconciliation', reconciliationRoutes);
app.use('/api/admin/ops', opsActionsRoutes);
// M3 service operations (capacity + runbooks) - admin only
app.use('/api/service-ops', serviceOpsRoutes);
app.use('/api/admin/super/governance', governanceRoutes);
app.use('/api/admin/super/workforce', workforceRoutes);
app.use('/api/admin/super/reliability', reliabilityRoutes);
app.use('/api/admin/queues', queueClosureRoutes); // Slice C item 33 (Q11)
app.use('/api/admin/ops/integrations', opsIntegrationsRoutes);
// V2-P1-07 provider health contract: one operator view for all external providers
app.use('/api/provider-health', providerHealthRoutes);
app.use('/api/admin/fraud', fraudCaseRoutes);
app.use('/api/admin/settings-changes', settingsChangeRoutes);
app.use('/api/admin/discount-codes', discountCodesRoutes);
app.use('/api/api-products', apiProductsRoutes);
app.use('/api/connector/v1', connectorRoutes);
app.use('/api/affiliate', affiliatePayoutsRoutes);
app.use('/api/ab-tests', abTestRoutes);
app.use('/api/payouts', payoutRoutes);
app.use('/api/notifications/email', emailPreferencesRoutes);
app.use('/api/notifications/sms', smsNotificationsRoutes);
app.use('/api/templates', launchGate(), templateRoutes);
app.use('/api/country-config', countryConfigRoutes);
// Local Economy Backbone P1 (D-2496): invite-only feature gate applies to
// /api/local-economy via the access catalog; admin registry is grant-gated.
app.use('/api/local-economy', require('./routes/localEconomy'));
app.use('/api/admin/local-economy', require('./routes/adminLocalEconomy'));

// Enterprise monitoring - admin only
app.use('/api/monitoring', monitoringRoutes);

app.use('/direct/service-area-assets', express.static(path.join(__dirname, 'public/direct-service-area')));
app.get('/direct/service-area', sendDirectServiceAreaPage);

// Saved QR images are generated by the QR API into this directory. Serve them
// explicitly so a saved QR card never falls through to the SPA HTML shell.
const { QR_UPLOAD_DIR, LEGACY_QR_UPLOAD_DIRS } = require('./utils/qrCodeStorage');
const qrImageDirectories = [QR_UPLOAD_DIR, ...LEGACY_QR_UPLOAD_DIRS];
qrImageDirectories.forEach((directory, index) => {
  app.use('/qr-codes', express.static(directory, {
    maxAge: '1d',
    fallthrough: index < qrImageDirectories.length - 1,
  }));
});

// Sitemap + robots - works in all environments, no auth required
app.use('/robots.txt', robotsRoutes);
app.use('/sitemap.xml', sitemapRoutes);

// ── PRODUCTION STATIC SERVING ────────────────────────────────
if (process.env.NODE_ENV === 'production' || process.env.CREDIT_TEST_SERVE_STATIC === 'true') {
  // Prerender SEO shell for /, /helpers, /helpers/:id before express.static
  // (express.static would serve bare index.html for / without structured data)
  app.use(prerenderHelperProfile);

  const clientDist = path.join(__dirname, '../client/dist');
  const currentAssets = path.join(clientDist, 'assets');
  const retainedAssets = path.join(
    process.env.WEB_ASSET_STORE || path.join(__dirname, 'runtime/web-assets'),
    'assets',
  );
  const setImmutableAssetHeaders = (res) => {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  };

  // Serve a display-specific manifest when a browser is installing from a
  // restaurant display route. Safari/iPadOS does not copy arbitrary
  // localStorage into a new Home Screen app, so the launch destination must
  // travel in the manifest itself. Invalid values fall through to the normal
  // static manifest below.
  app.get('/manifest.json', (req, res, next) => {
    const displayStartUrl = typeof req.query.display_start_url === 'string'
      ? req.query.display_start_url
      : '';
    if (!/^\/(restaurants|food)\/(queue|kiosk|kitchen)\/\d+$/.test(displayStartUrl)) {
      return next();
    }
    fs.readFile(path.join(clientDist, 'manifest.json'), 'utf8', (err, source) => {
      if (err) return next(err);
      let manifest;
      try {
        manifest = JSON.parse(source);
      } catch (parseErr) {
        return next(parseErr);
      }
      res.setHeader('Cache-Control', 'no-store');
      return res.json(require('./utils/pwaManifest').displayManifest(manifest, displayStartUrl));
    });
  });

  // Serve current and retained fingerprinted assets before the SPA fallback.
  // The retained store keeps chunks available to tabs that predate a deploy.
  app.use('/assets', express.static(currentAssets, {
    setHeaders: setImmutableAssetHeaders,
  }));
  app.use('/assets', express.static(retainedAssets, {
    setHeaders: setImmutableAssetHeaders,
  }));
  // Never return index.html for an asset request: a missing JS chunk must be
  // observable as a real 404 and must not fail as an HTML module response.
  app.use('/assets', (req, res) => {
    logger.warn('[assets] Missing client asset', { path: req.originalUrl });
    res.setHeader('Cache-Control', 'no-store');
    res.status(404).type('text/plain').send('Asset not found');
  });

  app.use(express.static(clientDist, {
    setHeaders(res, filePath) {
      const normalizedPath = filePath.split(path.sep).join('/');
      if (normalizedPath.includes('/assets/')) {
        setImmutableAssetHeaders(res);
      } else if (path.basename(filePath) === 'sw.js' || filePath.endsWith('.html')) {
        // HTML and the service worker must revalidate after a deployment.
        res.setHeader('Cache-Control', 'no-cache');
      }
    },
  }));

  // Dec 2 audit batch (C1): the PWA manifest declares /post-job/share-target
  // as a POST share target, and the service worker normally intercepts that
  // POST (sw.js receiveSharedJob) and stashes the payload in IndexedDB.
  // When the worker is absent — first visit, cleared storage — the POST
  // reaches the server and the SPA fallback would answer a plain-text 404.
  // Redirect to the job form with an explicit error flag instead; the
  // PostJob page already reads ?share_error= and shows the share-error
  // state, so the share degrades to a usable page. 303 drops the multipart
  // body, which the server cannot use without the worker anyway.
  app.post('/post-job/share-target', (req, res) => {
    res.set('Cache-Control', 'no-store').redirect(303, '/post-job?share_error=unavailable');
  });

  // Canonical admin document contract, then the main SPA. Missing API/file
  // requests terminate here with a real 404 rather than either HTML shell.
  app.use(createSpaFallback(clientDist));
}

// ── ERROR HANDLER ────────────────────────────────────────────
// Sentry error handler must come after all routes and before the generic handler.
Sentry.setupExpressErrorHandler(app);

// Standardized Error Handler (L-02) to prevent leaking stack traces or internal details.
app.use(errorHandler);

// ── APPLICATION LIFECYCLE ─────────────────────────────────────
const { ApplicationRuntime } = require('./bootstrap/applicationRuntime');
const { runsBackgroundWorkers } = require('./utils/runtimeRole');
let statementExportStarted = false;
let auxiliaryWorkersStarted = false;
async function startWorkerOwnerExtras() {
  if (!runsBackgroundWorkers() || !runtime.workers.status().owner) return;
  if (isPracticeMode() && !currentPracticeContext()?.system) {
    return withPracticeSystemContext(() => startWorkerOwnerExtras());
  }
  // These resources belong to the same database-backed owner as the cron and
  // timer registry. A standby replacement must not start them while the old
  // process still owns the advisory lock.
  if (!statementExportStarted) {
    const statementExportJobs = require('./services/statementExportJobService');
    statementExportJobs.start();
    runtime.workers.handles.push({ stop: () => statementExportJobs.stop() });
    statementExportStarted = true;
  }
  if (httpServer.listening && !auxiliaryWorkersStarted) {
    require('./bootstrap/auxiliaryWorkers').startAuxiliaryWorkers({ workers: runtime.workers, log: logger });
    auxiliaryWorkersStarted = true;
  }
}
const runtime = new ApplicationRuntime({ httpServer, realtime, pool, redis, onWorkerOwnerAcquired: startWorkerOwnerExtras });

async function listen() {
  await new Promise((resolve, reject) => {
    const onError = (err) => reject(err);
    httpServer.once('error', onError);
    httpServer.listen(PORT, () => {
      httpServer.off('error', onError);
      resolve();
    });
  });
}

async function startServer() {
  if (isPracticeMode()) {
    const isolation = await verifyPracticeWorldIsolation(pool);
    logger.info('Practice database isolation verified before traffic', {
      protectedTables: isolation.tableCount,
    });
  }
  await runtime.prepare();
  try {
    // Warm the pricing registry cache so synchronous charge paths
    // (job/QR fee, food/invoice fee, verify, station band) quote the
    // approved DB rules from the first request.
    await pricingService.loadRules(require('./db'));
  } catch (err) {
    logger.warn('Pricing registry initial load failed; seed rates apply until first read', { message: err.message });
  }
  // Licence readiness: Credit limits are data (per currency / country).
  // Load them before serving; money paths fail closed (503) until loaded.
  // Money-flows audit D2 (documented divergence window, not a behavior
  // change): unlike the statement-export and auxiliary workers, which
  // only run when runsBackgroundWorkers(), this refresh runs in every
  // process, including web. Web and background processes therefore hold
  // their own in-memory rule snapshots from the same database, and a
  // failed refresh in one process while the other succeeds leaves the
  // two briefly deciding the same credit question against different
  // snapshots. Money paths still fail closed until a refresh succeeds.
  try {
    const creditLimits = require('./services/creditCompliance/limitRules');
    await creditLimits.warmLimitRules();
    creditLimits.startLimitRuleRefresh(logger);
  } catch (err) {
    logger.error('Credit limit rules failed to load; Credit money paths fail closed until the refresh succeeds', { message: err.message });
    try { require('./services/creditCompliance/limitRules').startLimitRuleRefresh(logger); } catch { /* module load failure already logged */ }
  }
  runtime.workers.handles.push({stop:()=>require('./services/creditCompliance/limitRules').stopLimitRuleRefresh()});
  await listen();
  runtime.markListening();
  // Slice C item 32 (Q6): record this deploy in release_history
  // automatically. The manual POST endpoint stays for rollbacks and
  // corrections, but a deploy no longer depends on an admin remembering
  // to record it. Best effort: a recording failure is logged, never
  // fatal to startup.
  try {
    const { recordCurrentReleaseIfNew } = require('./services/releaseHistoryRecorder');
    await recordCurrentReleaseIfNew(pool);
  } catch (err) {
    logger.warn('Automatic release recording failed', { message: err.message });
  }
  // Preserve post-listen startup, with every stop owned by the shared runtime.
  // Domain 1 audit item 6: only the advisory-lock owner may start the
  // worker-owner extras here. A standby replacement boots with owned false,
  // so it must skip this call entirely; the onOwnerAcquired hook starts the
  // extras when (and if) it later wins the lock. startWorkerOwnerExtras()
  // re-checks ownership itself, so this is the call-site half of the same
  // rule. (The web role's DelegatedWorkers has no .owned flag and never
  // starts the extras; the in-function runsBackgroundWorkers() check covers
  // it.)
  if (runtime.workers.owned) await startWorkerOwnerExtras();
  logger.info(`OxSteed v2 server running on port ${PORT}`, {
    env: process.env.NODE_ENV || 'development',
    realtimeNamespaces: ['/chat', '/support', '/restaurant-display'],
  });
  return httpServer;
}

let terminating = false;
async function terminate(signal, exitCode = 0, cause) {
  if (terminating) return;
  terminating = true;
  // Signal to Sentry's beforeSend that shutdown is in progress, so expected
  // teardown errors (e.g. Redis "Connection is closed") are filtered.
  global.__isShuttingDown = true;
  if (cause) logger.error('Fatal server error', { signal, error: cause.message, stack: cause.stack });

  const forceExit = setTimeout(() => {
    logger.error('Graceful shutdown timed out', { signal });
    process.exit(1);
  }, 15000);
  forceExit.unref();

  try {
    await runtime.shutdown(signal);
    clearTimeout(forceExit);
    process.exit(exitCode);
  } catch (err) {
    logger.error('Graceful shutdown failed', { signal, error: err.message });
    process.exit(1);
  }
}

if (require.main === module) {
  startServer().catch((err) => terminate('startup_failure', 1, err));
  process.once('SIGTERM', () => terminate('SIGTERM'));
  process.once('SIGINT', () => terminate('SIGINT'));
  process.once('uncaughtException', (err) => terminate('uncaughtException', 1, err));
  process.once('unhandledRejection', (reason) => {
    const err = reason instanceof Error ? reason : new Error(String(reason));
    terminate('unhandledRejection', 1, err);
  });
}

module.exports = { app, httpServer, realtime, runtime, startServer, resolveTrustProxyHops };
