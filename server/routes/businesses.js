const { requireBusinessCalendarAccess } = require('../middleware/requireBusinessCalendarAccess');
// server/routes/businesses.js
const express = require('express');
const router  = express.Router();
const { scopeExempt } = require('../middleware/scopeGates');
const { authenticate, optionalAuth } = require('../middleware/auth');
const requireEmailVerified = require('../middleware/requireEmailVerified');
const requireBusinessAccess = require('../middleware/requireBusinessAccess');
const { requireFeatureEnabled } = require('../middleware/featureFlags');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const { vortexRedeemLimiter, generalLimiter } = require('../middleware/rateLimiter');
const businessPublicSignals = require('../controllers/businessPublicSignalsController');

// Audit fix: Vortex is launch-hidden. Gate the leftover Vortex APIs in this
// router to match the UI and the /api/vortex routes.
const requireVortexEnabled = requireFeatureEnabled('Vortex', 'VORTEX_ENABLED', true);
const upload  = require('../middleware/upload');
const validateFileUpload = require('../middleware/validateFileUpload');

// Centralized tenancy gate for mutating /:id and /:businessId routes.
const bizIdAccess = (minRole = 'any') => requireBusinessAccess({ paramName: 'id', minRole });
const businessIdAccess = (minRole = 'any') => requireBusinessAccess({ paramName: 'businessId', minRole });

const {
  listBusinesses, listBusinessCategories, addBusiness, updateBusiness, setPrimary, deleteBusiness,
  getBusinessOnboarding, updateBusinessOnboarding, completeBusinessOnboarding,
  uploadBusinessPhotos, getBusinessMediaAsset,
  getBusiness,
  getBusinessPublicProfile,
  getBusinessProfileForEditor,
  getBusinessAnalytics,
  getBusinessTax, refreshTaxEstimates, markTaxPaid,
  listGoals, createGoal, updateGoal, deleteGoal,
} = require('../controllers/businessController');

const {
  listInvoices, getInvoice, getPublicInvoice, createInvoice,
  updateInvoice, markInvoicePaid, deleteInvoice, sendInvoice, voidInvoice,
  linkInvoicePayment, getInvoicePayments, unlinkInvoicePayment,
} = require('../controllers/businessInvoiceController');

const {
  listMembers, inviteMember, revokeMember, resendMemberInvite, expireMemberInvite, rehireMember,
  listOffboardingRecords, listJobRoles,
  listMyInvitations, acceptInvitation, declineInvitation,
  listManagedBusinesses,
} = require('../controllers/businessMembersController');

const {
  generateToken, listTokens, revokeToken, redeemToken,
} = require('../controllers/vortexController');

const {
  getBusinessServices, createBusinessService, updateBusinessService, deleteBusinessService,
  listServiceBlockedTimes, createServiceBlockedTime, deleteServiceBlockedTime,
  getBusinessGallery, addBusinessGalleryPhoto, updateBusinessGalleryPhoto, deleteBusinessGalleryPhoto,
  getBusinessPolicies, createBusinessPolicy, updateBusinessPolicy, deleteBusinessPolicy,
  getBusinessFAQs, createBusinessFAQ, updateBusinessFAQ, deleteBusinessFAQ,
  getBusinessHours, updateBusinessHours,
} = require('../controllers/businessContentController');

const {
  listBusinessSkills, addBusinessSkill, updateBusinessSkill, replaceBusinessSkills, removeBusinessSkill,
  searchSkillsForBusiness,
} = require('../controllers/businessSkillsController');

const {
  listBusinessCalendar, getBusinessCalendarSummary,
  createBusinessEvent, updateBusinessEvent, deleteBusinessEvent,
} = require('../controllers/businessCalendarController');

const {
  listBusinessClients, createBusinessClient,
  updateBusinessClient, deleteBusinessClient,
} = require('../controllers/businessClientsController');

// ── Public invoice by token (no auth required) ────────────────────────────────
router.get('/invoices/public/:token', getPublicInvoice);

// ── Vortex redeem (no business id - must be before /:id routes) ───────────────
router.post('/vortex/redeem',                authenticate, requireEmailVerified, rejectImpersonated, requireVortexEnabled, vortexRedeemLimiter, redeemToken);
router.get('/categories',                    listBusinessCategories);

// ── Member invitations (must come before /:id routes) ─────────────────────────
router.get('/invitations',                   authenticate, requireEmailVerified, listMyInvitations);
router.post('/invitations/:id/accept',       authenticate, requireEmailVerified, acceptInvitation);
router.post('/invitations/:id/decline',      authenticate, requireEmailVerified, declineInvitation);
router.get('/managed',                       authenticate, listManagedBusinesses);
router.get('/media/:assetId',                getBusinessMediaAsset);

// ── Attention inbox (must come before /:id routes) ───────────────────────────
router.get('/attention',                      authenticate, require('../controllers/attentionInboxController').getAttentionInbox);

// ── Public profile (no auth) - must be before authenticated /:id routes ───────
router.get('/:id/public',  getBusinessPublicProfile);
// GV-5 fallout: business-scoped public signals (owner resolved server-side,
// owner user id never returned).
router.get('/:id/status',     generalLimiter, businessPublicSignals.getBusinessStatus);
router.get('/:id/reputation', generalLimiter, businessPublicSignals.getBusinessReputation);
router.get('/:id/profile', getBusinessPublicProfile);

// ── Authenticated profile editor (before generic PUT /:id) ───────────────────
router.get('/:id/profile-edit', authenticate, getBusinessProfileForEditor);
router.put('/:id/slug', authenticate, bizIdAccess('owner'), require('../controllers/profileSlugController').setBusinessSlug);
router.get('/:id', authenticate, getBusiness);
router.get('/:id/onboarding', authenticate, getBusinessOnboarding);
router.put('/:id/onboarding', authenticate, bizIdAccess('any'), updateBusinessOnboarding);
router.post('/:id/onboarding/complete', authenticate, bizIdAccess('owner'), completeBusinessOnboarding);

// ── Business CRUD ─────────────────────────────────────────────────────────────
router.get('/',            authenticate, listBusinesses);
router.post('/',           authenticate, addBusiness);
router.put('/:id',         authenticate, bizIdAccess('any'), updateBusiness);
router.patch('/:id',       authenticate, bizIdAccess('any'), updateBusiness);
router.put('/:id/primary', authenticate, bizIdAccess('owner'), setPrimary);
router.put('/:id/photos',  authenticate, bizIdAccess('any'),
  upload.fields([{ name: 'logo', maxCount: 1 }, { name: 'cover', maxCount: 1 }]),
  validateFileUpload,
  uploadBusinessPhotos);
router.delete('/:id',      authenticate, bizIdAccess('owner'), deleteBusiness);

// ── Analytics (P&L, trends, job stats) ───────────────────────────────────────
router.get('/:id/operations-summary', authenticate, bizIdAccess('any'), require('../controllers/businessOperationsSummaryController').getBusinessOperationsSummary);
router.get('/:id/analytics', authenticate, getBusinessAnalytics);

// ── Invoices ──────────────────────────────────────────────────────────────────
router.get('/:id/invoices',                     authenticate, listInvoices);
router.get('/:id/invoices/:invoiceId',           authenticate, getInvoice);
router.post('/:id/invoices',                    authenticate, bizIdAccess('any'), createInvoice);
router.put('/:id/invoices/:invoiceId',           authenticate, bizIdAccess('any'), updateInvoice);
router.post('/:id/invoices/:invoiceId/pay',     authenticate, bizIdAccess('any'), markInvoicePaid);
// 706: link an existing payment record to an invoice (manual matching;
// linking never changes amount_paid/status) and the matching view.
router.post('/:id/invoices/:invoiceId/link-payment', authenticate, bizIdAccess('any'), linkInvoicePayment);
router.get('/:id/invoices/:invoiceId/payments',  authenticate, getInvoicePayments);
// G14-A4 (D-853): a wrong link is reversible — unlink is finance-write
// gated and audit-logged, and never touches amount_paid/status/paid_at.
router.delete('/:id/invoices/:invoiceId/payments/:linkId', authenticate, bizIdAccess('any'), unlinkInvoicePayment);
router.post('/:id/invoices/:invoiceId/send',    authenticate, bizIdAccess('any'), sendInvoice);
router.post('/:id/invoices/:invoiceId/void',    authenticate, bizIdAccess('any'), voidInvoice);
router.delete('/:id/invoices/:invoiceId',       authenticate, bizIdAccess('any'), deleteInvoice);

// ── Tax estimates ─────────────────────────────────────────────────────────────
router.get('/:id/tax',                          authenticate, getBusinessTax);
router.post('/:id/tax/refresh',                 authenticate, bizIdAccess('any'), refreshTaxEstimates);
router.post('/:id/tax/:estimateId/pay',         authenticate, bizIdAccess('any'), markTaxPaid);

// ── Revenue / growth goals ────────────────────────────────────────────────────
router.get('/:id/goals',                        authenticate, listGoals);
router.post('/:id/goals',                       authenticate, bizIdAccess('any'), createGoal);
router.put('/:id/goals/:goalId',                authenticate, bizIdAccess('any'), updateGoal);
router.delete('/:id/goals/:goalId',             authenticate, bizIdAccess('any'), deleteGoal);

// ── Per-business calendar (appointments + internal events) ────────────────────
router.get('/:id/calendar',                     authenticate, bizIdAccess('any'), requireBusinessCalendarAccess('view'), listBusinessCalendar);
router.get('/:id/calendar/summary',             authenticate, bizIdAccess('any'), requireBusinessCalendarAccess('view'), getBusinessCalendarSummary);
router.post('/:id/calendar/events',             authenticate, bizIdAccess('any'), requireBusinessCalendarAccess('manageAll'), createBusinessEvent);
router.put('/:id/calendar/events/:eventId',     authenticate, bizIdAccess('any'), requireBusinessCalendarAccess('manageAll'), updateBusinessEvent);
router.delete('/:id/calendar/events/:eventId',  authenticate, bizIdAccess('any'), requireBusinessCalendarAccess('manageAll'), deleteBusinessEvent);

// ── Per-business clients (CRM) ────────────────────────────────────────────────
router.get('/:id/clients',                      authenticate, listBusinessClients);
router.post('/:id/clients',                     authenticate, bizIdAccess('any'), createBusinessClient);
router.put('/:id/clients/:clientId',            authenticate, bizIdAccess('any'), updateBusinessClient);
router.delete('/:id/clients/:clientId',         authenticate, bizIdAccess('any'), deleteBusinessClient);

// ── Business team members ─────────────────────────────────────────────────────
router.get('/:id/members',                      authenticate, listMembers);
router.post('/:id/members',                     authenticate, bizIdAccess('manager'), inviteMember);
router.delete('/:id/members/:memberId',         authenticate, bizIdAccess('manager'), revokeMember);
router.post('/:id/members/:memberId/resend',    authenticate, bizIdAccess('manager'), resendMemberInvite);
router.post('/:id/members/:memberId/expire',    authenticate, bizIdAccess('manager'), expireMemberInvite);
router.get('/:id/members/offboarding',             authenticate, bizIdAccess('manager'), listOffboardingRecords);
router.post('/:id/members/rehire',                 authenticate, bizIdAccess('manager'), rehireMember);
router.get('/:id/team/job-roles',               authenticate, bizIdAccess('manager'), listJobRoles);

// ── Vortex tokens (per-business) ─────────────────────────────────────────────
router.get('/:id/vortex-tokens',                authenticate, rejectImpersonated, requireVortexEnabled, bizIdAccess('manager'), listTokens);
router.post('/:id/vortex-tokens',               authenticate, rejectImpersonated, requireVortexEnabled, bizIdAccess('manager'), generateToken);
router.delete('/:id/vortex-tokens/:tokenId',    authenticate, rejectImpersonated, requireVortexEnabled, bizIdAccess('manager'), revokeToken);

// ── Business content (services, gallery, policies, faqs, hours) ────────────────
// Public GETs use optionalAuth so the content visibility gate
// (businessContentController.resolveContentGate) can recognise the
// owner/manager: without req.user the Business Hub editor got 404 for its own
// draft/unlisted business content.
// SERVICES
router.get('/:businessId/services/manage',       authenticate, requireBusinessAccess({ minRole: 'manager', resolvePermissions: false }), (req, res, next) => {
  req.query = { ...req.query, all: 'true' };
  return getBusinessServices(req, res, next);
});
router.get('/:businessId/services',              optionalAuth, scopeExempt('public-storefront'), getBusinessServices);
// Weekly self-audit 2026-11-04 item 3: INTENTIONAL FLOOR. Service
// create/update accept any associated business member ('any'), not just
// managers. A stricter manager-gated twin used to exist in
// businessOperations.js but was unreachable (this router mounts first);
// it was deleted rather than kept as a misleading second gate.
router.post('/:businessId/services',             authenticate, businessIdAccess('any'), createBusinessService);
router.put('/:businessId/services/:serviceId',   authenticate, businessIdAccess('any'), updateBusinessService);
router.delete('/:businessId/services/:serviceId', authenticate, businessIdAccess('any'), deleteBusinessService);
// Review P2-3-F03: writers for business_service_blocked_times (time off).
router.get('/:businessId/services/:serviceId/blocked-times', authenticate, businessIdAccess('manager'), listServiceBlockedTimes);
router.post('/:businessId/services/:serviceId/blocked-times', authenticate, businessIdAccess('manager'), createServiceBlockedTime);
router.delete('/:businessId/services/:serviceId/blocked-times/:blockId', authenticate, businessIdAccess('manager'), deleteServiceBlockedTime);

// GALLERY
router.get('/:businessId/gallery',               optionalAuth, scopeExempt('public-storefront'), getBusinessGallery);
router.post('/:businessId/gallery',              authenticate, businessIdAccess('any'), addBusinessGalleryPhoto);
router.put('/:businessId/gallery/:photoId',      authenticate, businessIdAccess('any'), updateBusinessGalleryPhoto);
router.delete('/:businessId/gallery/:photoId',   authenticate, businessIdAccess('any'), deleteBusinessGalleryPhoto);

// POLICIES
router.get('/:businessId/policies',              optionalAuth, scopeExempt('public-storefront'), getBusinessPolicies);
router.post('/:businessId/policies',             authenticate, businessIdAccess('any'), createBusinessPolicy);
router.put('/:businessId/policies/:policyId',    authenticate, businessIdAccess('any'), updateBusinessPolicy);
router.delete('/:businessId/policies/:policyId', authenticate, businessIdAccess('any'), deleteBusinessPolicy);

// FAQs
router.get('/:businessId/faqs',                  optionalAuth, scopeExempt('public-storefront'), getBusinessFAQs);
router.post('/:businessId/faqs',                 authenticate, businessIdAccess('any'), createBusinessFAQ);
router.put('/:businessId/faqs/:faqId',           authenticate, businessIdAccess('any'), updateBusinessFAQ);
router.delete('/:businessId/faqs/:faqId',        authenticate, businessIdAccess('any'), deleteBusinessFAQ);

// HOURS
router.get('/:businessId/hours',                 optionalAuth, scopeExempt('public-storefront'), getBusinessHours);
router.put('/:businessId/hours',                 authenticate, businessIdAccess('any'), updateBusinessHours);

// SKILLS
router.get('/:businessId/skills/search',         scopeExempt('public-storefront'), searchSkillsForBusiness);
router.get('/:businessId/skills',                scopeExempt('public-storefront'), listBusinessSkills);
router.post('/:businessId/skills',               authenticate, businessIdAccess('any'), addBusinessSkill);
router.put('/:businessId/skills',                authenticate, businessIdAccess('any'), replaceBusinessSkills);
router.put('/:businessId/skills/:skillId',       authenticate, businessIdAccess('any'), updateBusinessSkill);
router.delete('/:businessId/skills/:skillId',    authenticate, businessIdAccess('any'), removeBusinessSkill);

module.exports = router;
