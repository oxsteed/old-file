const { requireBusinessCalendarAccess } = require('../middleware/requireBusinessCalendarAccess');
// server/routes/businesses.js
const express = require('express');
const router  = express.Router();
const { scopeExempt } = require('../middleware/scopeGates');
const { authenticate, optionalAuth } = require('../middleware/auth');
const requireEmailVerified = require('../middleware/requireEmailVerified');
const requireBusinessAccess = require('../middleware/requireBusinessAccess');
const requirePermission = require('../middleware/requirePermission');
const { FINANCE_READ_CODES } = require('../utils/businessOwnership');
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
  updateInvoice, markInvoicePaid, submitBusinessInvoicePaymentProof, deleteInvoice, sendInvoice, voidInvoice,
  linkInvoicePayment, getInvoicePayments, unlinkInvoicePayment,
} = require('../controllers/businessInvoiceController');

const {
  listMembers, inviteMember, revokeMember, resendMemberInvite, expireMemberInvite, rehireMember,
  approveRehire,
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
router.post('/invitations/:id/accept',       authenticate, requireEmailVerified, rejectImpersonated, acceptInvitation);
router.post('/invitations/:id/decline',      authenticate, requireEmailVerified, rejectImpersonated, declineInvitation);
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
router.get('/:id/profile-edit', authenticate, bizIdAccess('any'), requirePermission('business.edit_profile'), getBusinessProfileForEditor);
router.put('/:id/slug', authenticate, bizIdAccess('owner'), requirePermission('business.edit_branding'), require('../controllers/profileSlugController').setBusinessSlug);
router.get('/:id', authenticate, bizIdAccess('any'), requirePermission('business.edit_profile'), getBusiness);
router.get('/:id/onboarding', authenticate, bizIdAccess('any'), requirePermission('business.edit_profile'), getBusinessOnboarding);
router.put('/:id/onboarding', authenticate, bizIdAccess('any'), requirePermission('business.edit_profile'), updateBusinessOnboarding);
router.post('/:id/onboarding/complete', authenticate, bizIdAccess('owner'), requirePermission('business.edit_profile'), completeBusinessOnboarding);

// ── Business CRUD ─────────────────────────────────────────────────────────────
router.get('/',            authenticate, listBusinesses);
router.post('/',           authenticate, addBusiness);
router.put('/:id', authenticate, bizIdAccess('any'), requirePermission('business.edit_profile'), updateBusiness);
router.patch('/:id', authenticate, bizIdAccess('any'), requirePermission('business.edit_profile'), updateBusiness);
router.put('/:id/primary', authenticate, bizIdAccess('owner'), requirePermission('settings.general'), setPrimary);
router.put('/:id/photos',  authenticate, bizIdAccess('any'), requirePermission('business.edit_profile'),
  upload.fields([{ name: 'logo', maxCount: 1 }, { name: 'cover', maxCount: 1 }]),
  validateFileUpload,
  uploadBusinessPhotos);
router.delete('/:id', authenticate, bizIdAccess('owner'), requirePermission('owner.delete_business'), deleteBusiness);

// ── Analytics (P&L, trends, job stats) ───────────────────────────────────────
router.get('/:id/operations-summary', authenticate, bizIdAccess('any'), requirePermission('business.view'), require('../controllers/businessOperationsSummaryController').getBusinessOperationsSummary);
router.get('/:id/analytics', authenticate, bizIdAccess('any'), requirePermission('analytics.view_financial'), getBusinessAnalytics);

// ── Invoices ──────────────────────────────────────────────────────────────────
router.get('/:id/invoices', authenticate, bizIdAccess('any'), requirePermission(FINANCE_READ_CODES), listInvoices);
// Slice C item 15 (BO-15, D-1179): the business owner's Credit revenue
// read — participants, settlements, payouts and totals for this business.
// Same tenancy + finance-read gate as the invoices read.
router.get('/:id/credit-revenue', authenticate, bizIdAccess('any'), requirePermission(FINANCE_READ_CODES), require('../controllers/oxsteedCreditController').getBusinessCreditRevenue);
router.get('/:id/invoices/:invoiceId', authenticate, bizIdAccess('any'), requirePermission(FINANCE_READ_CODES), getInvoice);
router.post('/:id/invoices', authenticate, bizIdAccess('any'), requirePermission('invoices.create'), createInvoice);
router.put('/:id/invoices/:invoiceId', authenticate, bizIdAccess('any'), requirePermission('invoices.create'), updateInvoice);
router.post('/:id/invoices/:invoiceId/pay/proof', authenticate, bizIdAccess('any'), requirePermission('invoices.create'), submitBusinessInvoicePaymentProof);
router.post('/:id/invoices/:invoiceId/pay', authenticate, bizIdAccess('any'), requirePermission('invoices.create'), markInvoicePaid);
// 706: link an existing payment record to an invoice (manual matching;
// linking never changes amount_paid/status) and the matching view.
router.post('/:id/invoices/:invoiceId/link-payment', authenticate, bizIdAccess('any'), requirePermission('invoices.create'), linkInvoicePayment);
router.get('/:id/invoices/:invoiceId/payments', authenticate, bizIdAccess('any'), requirePermission(FINANCE_READ_CODES), getInvoicePayments);
// G14-A4 (D-853): a wrong link is reversible — unlink is finance-write
// gated and audit-logged, and never touches amount_paid/status/paid_at.
router.delete('/:id/invoices/:invoiceId/payments/:linkId', authenticate, bizIdAccess('any'), requirePermission('invoices.create'), unlinkInvoicePayment);
router.post('/:id/invoices/:invoiceId/send', authenticate, bizIdAccess('any'), requirePermission('invoices.create'), sendInvoice);
router.post('/:id/invoices/:invoiceId/void', authenticate, bizIdAccess('any'), requirePermission('invoices.create'), voidInvoice);
router.delete('/:id/invoices/:invoiceId', authenticate, bizIdAccess('any'), requirePermission('invoices.create'), deleteInvoice);

// ── Tax estimates ─────────────────────────────────────────────────────────────
router.get('/:id/tax', authenticate, bizIdAccess('any'), requirePermission('analytics.view_financial'), getBusinessTax);
router.post('/:id/tax/refresh', authenticate, bizIdAccess('any'), requirePermission('invoices.create'), refreshTaxEstimates);
router.post('/:id/tax/:estimateId/pay', authenticate, bizIdAccess('any'), requirePermission('invoices.create'), markTaxPaid);

// ── Revenue / growth goals ────────────────────────────────────────────────────
router.get('/:id/goals', authenticate, bizIdAccess('any'), requirePermission('analytics.view_financial'), listGoals);
router.post('/:id/goals', authenticate, bizIdAccess('any'), requirePermission('settings.general'), createGoal);
router.put('/:id/goals/:goalId', authenticate, bizIdAccess('any'), requirePermission('settings.general'), updateGoal);
router.delete('/:id/goals/:goalId', authenticate, bizIdAccess('any'), requirePermission('settings.general'), deleteGoal);

// ── Per-business calendar (appointments + internal events) ────────────────────
router.get('/:id/calendar', authenticate, bizIdAccess('any'), requirePermission(['calendar.view_all', 'calendar.view_self']), requireBusinessCalendarAccess('view'), listBusinessCalendar);
router.get('/:id/calendar/summary', authenticate, bizIdAccess('any'), requirePermission(['calendar.view_all', 'calendar.view_self']), requireBusinessCalendarAccess('view'), getBusinessCalendarSummary);
router.post('/:id/calendar/events', authenticate, bizIdAccess('any'), requirePermission('calendar.manage_all'), requireBusinessCalendarAccess('manageAll'), createBusinessEvent);
router.put('/:id/calendar/events/:eventId', authenticate, bizIdAccess('any'), requirePermission('calendar.manage_all'), requireBusinessCalendarAccess('manageAll'), updateBusinessEvent);
router.delete('/:id/calendar/events/:eventId', authenticate, bizIdAccess('any'), requirePermission('calendar.manage_all'), requireBusinessCalendarAccess('manageAll'), deleteBusinessEvent);

// ── Per-business clients (CRM) ────────────────────────────────────────────────
router.get('/:id/clients', authenticate, bizIdAccess('any'), requirePermission(['customers.view_all', 'customers.view_assigned']), listBusinessClients);
router.post('/:id/clients', authenticate, bizIdAccess('any'), requirePermission('customers.edit_notes'), createBusinessClient);
router.put('/:id/clients/:clientId', authenticate, bizIdAccess('any'), requirePermission('customers.edit_notes'), updateBusinessClient);
router.delete('/:id/clients/:clientId', authenticate, bizIdAccess('any'), requirePermission(['customers.view_all', 'customers.edit_notes'], { mode: 'all' }), deleteBusinessClient);

// ── Business team members ─────────────────────────────────────────────────────
router.get('/:id/members', authenticate, bizIdAccess('any'), requirePermission('business.view'), listMembers);
router.post('/:id/members', authenticate, rejectImpersonated, bizIdAccess('manager'), requirePermission('team.invite'), inviteMember);
router.delete('/:id/members/:memberId', authenticate, rejectImpersonated, bizIdAccess('manager'), requirePermission('team.remove_member'), revokeMember);
router.post('/:id/members/:memberId/resend', authenticate, rejectImpersonated, bizIdAccess('manager'), requirePermission('team.invite'), resendMemberInvite);
router.post('/:id/members/:memberId/expire', authenticate, rejectImpersonated, bizIdAccess('manager'), requirePermission('team.invite'), expireMemberInvite);
router.get('/:id/members/offboarding', authenticate, bizIdAccess('manager'), requirePermission('team.view'), listOffboardingRecords);
router.post('/:id/members/rehire', authenticate, rejectImpersonated, bizIdAccess('manager'), requirePermission('team.invite'), rehireMember);
// Slice B BT-10: owner-only; a manager must not approve their own undo
// of the owner's removal, and an impersonated session approves nothing.
router.post('/:id/members/:memberId/approve-rehire', authenticate, rejectImpersonated, bizIdAccess('owner'), requirePermission('team.invite'), approveRehire);
router.get('/:id/team/job-roles', authenticate, bizIdAccess('manager'), requirePermission('team.view'), listJobRoles);

// ── Vortex tokens (per-business) ─────────────────────────────────────────────
router.get('/:id/vortex-tokens', authenticate, rejectImpersonated, requireVortexEnabled, bizIdAccess('manager'), requirePermission('team.invite'), listTokens);
router.post('/:id/vortex-tokens', authenticate, rejectImpersonated, requireVortexEnabled, bizIdAccess('manager'), requirePermission('team.invite'), generateToken);
router.delete('/:id/vortex-tokens/:tokenId', authenticate, rejectImpersonated, requireVortexEnabled, bizIdAccess('manager'), requirePermission('team.invite'), revokeToken);

// ── Business content (services, gallery, policies, faqs, hours) ────────────────
// Public GETs use optionalAuth so the content visibility gate
// (businessContentController.resolveContentGate) can recognise the
// owner/manager: without req.user the Business Hub editor got 404 for its own
// draft/unlisted business content.
// SERVICES
router.get('/:businessId/services/manage',       authenticate, requireBusinessAccess({ minRole: 'manager' }), requirePermission('business.edit_profile'), (req, res, next) => {
  req.query = { ...req.query, all: 'true' };
  return getBusinessServices(req, res, next);
});
router.get('/:businessId/services',              optionalAuth, scopeExempt('public-storefront'), getBusinessServices);
// Weekly self-audit 2026-11-04 item 3: service create/update accept any
// associated business member role ('any'), not just managers. A stricter
// manager-gated twin used to exist in businessOperations.js but was
// unreachable (this router mounts first); it was deleted rather than kept as
// a misleading second gate. BT-1: the role floor stays 'any', but every write
// now also needs the business.edit_profile permission (owner, manager and
// representative by default; employees and support agents only by an explicit
// membership override).
router.post('/:businessId/services', authenticate, businessIdAccess('any'), requirePermission('business.edit_profile'), createBusinessService);
router.put('/:businessId/services/:serviceId', authenticate, businessIdAccess('any'), requirePermission('business.edit_profile'), updateBusinessService);
router.delete('/:businessId/services/:serviceId', authenticate, businessIdAccess('any'), requirePermission('business.edit_profile'), deleteBusinessService);
// Review P2-3-F03: writers for business_service_blocked_times (time off).
router.get('/:businessId/services/:serviceId/blocked-times', authenticate, businessIdAccess('manager'), requirePermission('calendar.manage_all'), listServiceBlockedTimes);
router.post('/:businessId/services/:serviceId/blocked-times', authenticate, businessIdAccess('manager'), requirePermission('calendar.manage_all'), createServiceBlockedTime);
router.delete('/:businessId/services/:serviceId/blocked-times/:blockId', authenticate, businessIdAccess('manager'), requirePermission('calendar.manage_all'), deleteServiceBlockedTime);

// GALLERY
router.get('/:businessId/gallery',               optionalAuth, scopeExempt('public-storefront'), getBusinessGallery);
router.post('/:businessId/gallery', authenticate, businessIdAccess('any'), requirePermission('business.edit_profile'), addBusinessGalleryPhoto);
router.put('/:businessId/gallery/:photoId', authenticate, businessIdAccess('any'), requirePermission('business.edit_profile'), updateBusinessGalleryPhoto);
router.delete('/:businessId/gallery/:photoId', authenticate, businessIdAccess('any'), requirePermission('business.edit_profile'), deleteBusinessGalleryPhoto);

// POLICIES
router.get('/:businessId/policies',              optionalAuth, scopeExempt('public-storefront'), getBusinessPolicies);
router.post('/:businessId/policies', authenticate, businessIdAccess('any'), requirePermission('business.edit_profile'), createBusinessPolicy);
router.put('/:businessId/policies/:policyId', authenticate, businessIdAccess('any'), requirePermission('business.edit_profile'), updateBusinessPolicy);
router.delete('/:businessId/policies/:policyId', authenticate, businessIdAccess('any'), requirePermission('business.edit_profile'), deleteBusinessPolicy);

// FAQs
router.get('/:businessId/faqs',                  optionalAuth, scopeExempt('public-storefront'), getBusinessFAQs);
router.post('/:businessId/faqs', authenticate, businessIdAccess('any'), requirePermission('business.edit_profile'), createBusinessFAQ);
router.put('/:businessId/faqs/:faqId', authenticate, businessIdAccess('any'), requirePermission('business.edit_profile'), updateBusinessFAQ);
router.delete('/:businessId/faqs/:faqId', authenticate, businessIdAccess('any'), requirePermission('business.edit_profile'), deleteBusinessFAQ);

// HOURS
router.get('/:businessId/hours',                 optionalAuth, scopeExempt('public-storefront'), getBusinessHours);
router.put('/:businessId/hours', authenticate, businessIdAccess('any'), requirePermission('business.manage_hours'), updateBusinessHours);

// SKILLS
router.get('/:businessId/skills/search',         scopeExempt('public-storefront'), searchSkillsForBusiness);
router.get('/:businessId/skills',                scopeExempt('public-storefront'), listBusinessSkills);
router.post('/:businessId/skills', authenticate, businessIdAccess('any'), requirePermission('business.edit_profile'), addBusinessSkill);
router.put('/:businessId/skills', authenticate, businessIdAccess('any'), requirePermission('business.edit_profile'), replaceBusinessSkills);
router.put('/:businessId/skills/:skillId', authenticate, businessIdAccess('any'), requirePermission('business.edit_profile'), updateBusinessSkill);
router.delete('/:businessId/skills/:skillId', authenticate, businessIdAccess('any'), requirePermission('business.edit_profile'), removeBusinessSkill);

module.exports = router;
