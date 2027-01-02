const express = require('express');
const router = express.Router();
const { scopeExempt } = require('../middleware/scopeGates');
const { requireAuth, optionalAuth } = require('../middleware/auth');
const requireBusinessAccess = require('../middleware/requireBusinessAccess');
const requirePermission = require('../middleware/requirePermission');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const { requireBusinessCalendarAccess } = require('../middleware/requireBusinessCalendarAccess');
const { requireBusinessMessageAccess } = require('../middleware/requireBusinessMessageAccess');
const upload = require('../middleware/upload');
const validateFileUpload = require('../middleware/validateFileUpload');
const enforceBookingRules = require('../middleware/enforceBookingRules');
const restaurantInbox = require('../controllers/restaurantInboxController');
const businessMessagingController = require('../controllers/businessMessagingController');
const businessServicesController = require('../controllers/businessServicesController');
const businessAppointmentsController = require('../controllers/businessAppointmentsController');
const dynamicPricingController = require('../controllers/dynamicPricingController');
const businessConversationAssignmentController = require('../controllers/businessConversationAssignmentController');
const businessCalendarController = require('../controllers/businessCalendarController');
const loyaltyTiersController    = require('../controllers/loyaltyTiersController');

const {messageTriageLimiter}=require('../middleware/rateLimiter');
const {withTransaction}=require('../utils/transaction');
const teamActions=require('../services/businessTeamMessageActions');
const teamAction=action=>async(req,res,next)=>{
  try{
    const result=await withTransaction(require('../db'),client=>teamActions.mutate(client,{...req.params,actorId:req.user.id,action},req.body||{}),'business_team_message_action');
    if(action!=='report')await require('../services/socketService').broadcastToBusinessInbox(req.params.businessId,'business_inbox:conversation',{business_id:req.params.businessId,conversation_id:req.params.conversationId,message_id:req.params.messageId});
    res.set('Cache-Control','private, no-store');res.json(result);
  }catch(error){next(error);}
};
// ── MESSAGING ROUTES ──────────────────────────────────────────
router.get ('/:businessId/messages',                                       requireAuth, requireBusinessAccess({ minRole: 'any' }), requireBusinessMessageAccess('view'),     businessMessagingController.getConversations);
router.post('/:businessId/messages',                                       requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'any' }), requireBusinessMessageAccess('create'),     businessMessagingController.createConversation);
router.get ('/:businessId/messages/assignments/list',                      requireAuth, requireBusinessAccess({ minRole: 'any' }), requireBusinessMessageAccess('assign'),     businessConversationAssignmentController.listAssignments);
router.put('/:businessId/messages/:conversationId/messages/:messageId', requireAuth,rejectImpersonated,requireBusinessAccess({minRole:'any'}),requireBusinessMessageAccess('reply'),messageTriageLimiter,teamAction('edit'));
router.post('/:businessId/messages/:conversationId/messages/:messageId/reactions', requireAuth,rejectImpersonated,requireBusinessAccess({minRole:'any'}),requireBusinessMessageAccess('reply'),messageTriageLimiter,teamAction('add'));
router.delete('/:businessId/messages/:conversationId/messages/:messageId/reactions', requireAuth,rejectImpersonated,requireBusinessAccess({minRole:'any'}),requireBusinessMessageAccess('reply'),messageTriageLimiter,teamAction('remove'));
router.post('/:businessId/messages/:conversationId/messages/:messageId/report', requireAuth,rejectImpersonated,requireBusinessAccess({minRole:'any'}),requireBusinessMessageAccess('reply'),messageTriageLimiter,teamAction('report'));
router.get('/:businessId/messages/unread-count', requireAuth, requireBusinessAccess({ minRole: 'any' }),
  requireBusinessMessageAccess('view'), restaurantInbox.unread);
router.post('/:businessId/messages/restaurants/:restaurantId/orders/:orderId', requireAuth, rejectImpersonated,
  requireBusinessAccess({ minRole: 'any' }), requireBusinessMessageAccess('reply'), restaurantInbox.openOrder);
router.get ('/:businessId/messages/:conversationId',                       requireAuth, requireBusinessAccess({ minRole: 'any' }), requireBusinessMessageAccess('view'),     businessMessagingController.getConversation);
router.post('/:businessId/messages/:conversationId/attachments',            requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'any' }), requireBusinessMessageAccess('reply'),     upload.single('file'), validateFileUpload, businessMessagingController.uploadAttachment);
router.get ('/:businessId/messages/:conversationId/attachments',            requireAuth, requireBusinessAccess({ minRole: 'any' }), requireBusinessMessageAccess('view'),      businessMessagingController.listConversationAttachments);
router.post('/:businessId/messages/:conversationId',                       requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'any' }), requireBusinessMessageAccess('reply'),     businessMessagingController.sendMessage);
router.post('/:businessId/messages/:conversationId/archive',               requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'any' }), requireBusinessMessageAccess('reply'),     businessMessagingController.archiveConversation);
router.post('/:businessId/messages/:conversationId/restore',               requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'any' }), requireBusinessMessageAccess('reply'),     businessMessagingController.restoreConversation);
router.post('/:businessId/messages/:conversationId/claim',                 requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'any' }), requireBusinessMessageAccess('assign'),     businessConversationAssignmentController.claimConversation);
router.post('/:businessId/messages/:conversationId/release',               requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'any' }), requireBusinessMessageAccess('assign'),     businessConversationAssignmentController.releaseConversation);
router.post('/:businessId/messages/:conversationId/reassign',              requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requireBusinessMessageAccess('assign'), businessConversationAssignmentController.reassignConversation);

// ── SERVICES ROUTES ───────────────────────────────────────────
// Weekly self-audit 2026-11-04 item 3: the POST and PUT service routes
// that used to sit here (manager-gated, businessServicesController) were
// unreachable: businesses.js mounts first on the same paths, so its
// handlers (authenticate + businessIdAccess('any')) always win. The
// manager-gated twins are deleted, not re-ordered, because re-ordering
// would silently flip the live gate. The live floor is any associated
// business member; the GET pair stays public storefront on both sides.
// Staff assignment and availability below are not duplicated and stay.
router.get ('/:businessId/services',                                                                                                    scopeExempt('public-storefront'), businessServicesController.listServices);
router.post('/:businessId/services/:serviceId/staff',                      requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requirePermission('jobs.assign'), businessServicesController.assignStaffToService);
router.delete('/:businessId/services/:serviceId/staff/:staffId', requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requirePermission('jobs.assign'), businessServicesController.removeStaffFromService);
router.post('/:businessId/services/:serviceId/availability',               requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requirePermission('calendar.manage_all'), businessServicesController.setServiceAvailability);

// Phase 2b: real slot engine. Public (customers can see availability without auth).
router.get ('/:businessId/services/:serviceId/slots',                                                                                   scopeExempt('public-storefront'), businessCalendarController.getServiceSlots);

// ── APPOINTMENTS ROUTES ───────────────────────────────────────
// Phase 2c: enforce business_booking_rules + per-staff overbooking guard before insert.
// Customers may book a public business service; the controller validates the
// service/business relationship and binds the appointment to the signed-in user.
router.post('/:businessId/appointments',                                   requireAuth, rejectImpersonated, enforceBookingRules, scopeExempt('public-intake'), businessAppointmentsController.createAppointment);
// P3-8-F10: staff walk-in / phone booking. Same controller, but staff may
// book inside the customer advance-notice window, and the appointment is
// never bound to the staff member's own user id.
router.post('/:businessId/appointments/staff-create',                      requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'any' }), requireBusinessCalendarAccess('manageAll'), (req, _res, next) => { req.staffCreated = true; next(); }, businessAppointmentsController.createAppointment);
router.get ('/:businessId/appointments',                                   requireAuth, requireBusinessAccess({ minRole: 'any' }), requireBusinessCalendarAccess('view'),     businessAppointmentsController.listAppointments);
router.get ('/:businessId/appointments/calendar',                          requireAuth, requireBusinessAccess({ minRole: 'any' }), requireBusinessCalendarAccess('view'),     businessCalendarController.getBusinessAppointmentsCalendar);
router.get ('/:businessId/appointments/:appointmentId',                    requireAuth, requireBusinessAccess({ minRole: 'any' }), requireBusinessCalendarAccess('view'),     businessAppointmentsController.getAppointment);
router.put ('/:businessId/appointments/:appointmentId/status',             requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'any' }), requireBusinessCalendarAccess('manage'),     businessAppointmentsController.updateAppointmentStatus);
router.post('/:businessId/appointments/:appointmentId/cancel',             requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'any' }), requireBusinessCalendarAccess('manage'),     businessAppointmentsController.cancelAppointment);
router.post('/:businessId/appointments/:appointmentId/reschedule',         requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'any' }), requireBusinessCalendarAccess('manage'),     businessAppointmentsController.rescheduleAppointment);
router.put ('/:businessId/appointments/:appointmentId/staff',              requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'any' }), requireBusinessCalendarAccess('manageAll'),     businessAppointmentsController.reassignAppointmentStaff);
router.post('/:businessId/appointments/:appointmentId/record-payment',    requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'any' }), requireBusinessCalendarAccess('payment'),     businessAppointmentsController.recordAppointmentPayment);
router.post('/:businessId/appointments/:appointmentId/notes',              requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'any' }), requireBusinessCalendarAccess('manage'),     businessAppointmentsController.addAppointmentNote);

// ── DYNAMIC PRICING ROUTES ────────────────────────────────────
router.get   ('/:businessId/services/:serviceId/calculate-price',                                                                       optionalAuth, scopeExempt('public-storefront'), dynamicPricingController.calculatePrice);
router.post  ('/:businessId/pricing-rules',                                requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requirePermission('settings.general'), dynamicPricingController.createPricingRule);
router.get   ('/:businessId/pricing-rules',                                requireAuth, requireBusinessAccess({ minRole: 'any' }), requirePermission('business.view'),     dynamicPricingController.listPricingRules);
router.get   ('/:businessId/services/:serviceId/pricing-rules',            requireAuth, requireBusinessAccess({ minRole: 'any' }), requirePermission('business.view'),     dynamicPricingController.listPricingRules);
router.put   ('/:businessId/pricing-rules/:ruleId',                        requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requirePermission('settings.general'), dynamicPricingController.updatePricingRule);
router.delete('/:businessId/pricing-rules/:ruleId',                        requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requirePermission('settings.general'), dynamicPricingController.deletePricingRule);

// ── LOYALTY TIER ROUTES ───────────────────────────────────────
router.get   ('/:businessId/loyalty-tiers',                   requireAuth, requireBusinessAccess({ minRole: 'any'     }), requirePermission('business.view'), loyaltyTiersController.listLoyaltyTiers);
router.post  ('/:businessId/loyalty-tiers',                   requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requirePermission('settings.general'), loyaltyTiersController.createLoyaltyTier);
router.put   ('/:businessId/loyalty-tiers/:tierId',           requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requirePermission('settings.general'), loyaltyTiersController.updateLoyaltyTier);
router.delete('/:businessId/loyalty-tiers/:tierId',           requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requirePermission('settings.general'), loyaltyTiersController.deleteLoyaltyTier);
router.get   ('/:businessId/loyalty/tier/:tierId/customers',  requireAuth, requireBusinessAccess({ minRole: 'any'     }), requirePermission('customers.view_all'), loyaltyTiersController.listTierCustomers);

module.exports = router;
