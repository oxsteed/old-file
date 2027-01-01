'use strict';

// OxSteed Restaurants — canonical API surface (mounted at /api/restaurants).
// Phase 2 adds Operations: checklists (templates + runs + history) and the SOP
// library. The existing ordering surface stays at /api/food; this router is
// purely additive and every route is authenticated + restaurant-scoped.

const express = require('express');
const router = express.Router();
// F-20: every successful restaurant write leaves an audit entry.
router.use(require('../middleware/restaurantRequestAudit').restaurantRequestAudit);
const { authenticate, optionalAuth } = require('../middleware/auth');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
// Tenant scope gates (scope report Area 4): every :restaurantId route runs the
// canonical restaurant gate or carries a reviewed scopeExempt reason.
const { requireRestaurantAccess, requireRunnerActorAccess, scopeExempt } = require('../middleware/scopeGates');
const ops = require('../controllers/restaurantOpsController');
const training = require('../controllers/restaurantTrainingController');
const staffDocuments = require('../controllers/restaurantStaffDocumentsController');
const teamComms = require('../controllers/restaurantTeamCommsController');
const audits = require('../controllers/restaurantAuditsController');
const franchiseReports = require('../controllers/restaurantReportsController');
const payrollReports = require('../controllers/restaurantPayrollController');
const inventory = require('../controllers/restaurantInventoryController');
const inventoryOperations = require('../controllers/restaurantInventoryOperationsController');
const inventoryDepth = require('../controllers/restaurantInventoryDepthController');
const runner = require('../controllers/restaurantRunnerController');
const crew = require('../controllers/restaurantCrewController');
const help = require('../controllers/restaurantHelpController');
const pos = require('../controllers/restaurantPosController');
const kiosk = require('../controllers/restaurantKioskController');
const appFlow = require('../controllers/restaurantAppFlowController');
const printer = require('../controllers/restaurantPrinterController');
const giftCards = require('../controllers/restaurantGiftCardController');
const loyalty = require('../controllers/restaurantLoyaltyController');
const screens = require('../controllers/restaurantScreensController');
const food = require('../controllers/foodController');
const upload = require('../middleware/upload');
const validateFileUpload = require('../middleware/validateFileUpload');
const enforceUploadQuota = require('../middleware/uploadQuota');
const { authenticatedLimiter, strictLimiter, generalLimiter, staffPinAttemptLimiter, kitchenFeedLimiter, creditMutationLimiter } = require('../middleware/rateLimiter');
const compliance = require('../controllers/restaurantComplianceController');
const media = require('../controllers/restaurantMediaController');
const { requireKitchenDeviceOrStaff } = require('../controllers/restaurantDisplayController');
const hosting = require('../controllers/restaurantHostingController');
const locationAccess = require('../controllers/restaurantLocationAccessController');
const deliveryMarketplaces = require('../controllers/restaurantDeliveryMarketplaceController');
const hq = require('../controllers/restaurantHQController');
const accounting = require('../controllers/restaurantAccountingController');
const offlineTerminal=require('../controllers/restaurantTerminalOfflineController');

// Remove single-use OAuth codes before downstream authentication/error logs.
router.get('/:restaurantId/accounting/:provider/oauth/callback',strictLimiter,async(req,res,next)=>{
  req.accountingOAuthQuery={...req.query};req.query={};
  req.url=req.url.split('?')[0];req.originalUrl=req.originalUrl.split('?')[0];
  try {
    const state=req.accountingOAuthQuery.state;
    if(typeof state!=='string'||!/^[a-f0-9]{64}$/.test(state))throw new (require('../utils/appError'))('Invalid OAuth state',400,'provider_oauth_state_invalid');
    const {rows:[grant]}=await require('../db').query(`SELECT s.user_id FROM restaurant_accounting_oauth_states s
      JOIN restaurant_accounting_integrations i ON i.id=s.integration_id WHERE s.state_hash=$1 AND i.restaurant_id=$2 AND i.provider=$3
      AND s.consumed_at IS NULL AND s.expires_at>NOW()`,[require('crypto').createHash('sha256').update(state).digest('hex'),req.params.restaurantId,req.params.provider]);
    if(!grant)throw new (require('../utils/appError'))('Expired OAuth state',400,'provider_oauth_state_invalid');
    // This single-use capability was issued after staff authorization. The
    // controller rechecks that staff member's current brand permission.
    req.user={id:grant.user_id};next();
  }catch(error){next(error);}
},scopeExempt('signed-callback'),accounting.finishOAuth);

// Managed appliances authenticate with their scoped device credential.
router.post('/:restaurantId/devices/:deviceId/screen-orders', strictLimiter, scopeExempt('device-credential'), screens.createOrder);
router.post('/:restaurantId/devices/:deviceId/screen-credit-orders', creditMutationLimiter, scopeExempt('device-credential'), screens.createCreditOrder);
router.get('/:restaurantId/devices/:deviceId/screen-credit-orders/:attemptId', generalLimiter, scopeExempt('device-credential'), screens.creditOrderReceipt);
router.get('/:restaurantId/devices/:deviceId/screen-snapshot', scopeExempt('device-credential'), screens.snapshot);
router.get('/:restaurantId/devices/:deviceId/screen-changes', scopeExempt('device-credential'), screens.changes);
router.post('/:restaurantId/devices/:deviceId/offline-tickets', strictLimiter, scopeExempt('device-credential'), screens.importTicket);
router.post('/:restaurantId/devices/:deviceId/screen-orders/:orderId/action', screens.authenticateKitchen, scopeExempt('device-credential'), screens.orderAction);
router.post('/:restaurantId/devices/:deviceId/screen-items/:orderItemId/action', screens.authenticateKitchen, scopeExempt('device-credential'), appFlow.performKitchenItemAction);
// A new appliance has no staff session yet. These routes authenticate with the
// one-time pairing code or the per-device credential issued after pairing.
router.post('/:restaurantId/devices/pair', strictLimiter, scopeExempt('device-credential'), appFlow.pairDevice);
router.get('/:restaurantId/devices/:deviceId/runtime-config', scopeExempt('device-credential'), appFlow.getDeviceRuntimeConfig);
router.post('/:restaurantId/devices/:deviceId/heartbeat', scopeExempt('device-credential'), appFlow.deviceHeartbeat);
router.get('/:restaurantId/devices/:deviceId/kitchen-feed', kitchenFeedLimiter, scopeExempt('device-credential'), appFlow.getKitchenFeed);
router.post('/:restaurantId/devices/:deviceId/kitchen-feed/ack', scopeExempt('device-credential'), appFlow.ackKitchenFeed);
router.get('/:restaurantId/devices/:deviceId/printer-jobs', appFlow.authenticateKitchenPrinterDevice, scopeExempt('device-credential'), appFlow.listPrinterJobs);
router.post('/:restaurantId/devices/:deviceId/printer-jobs/:jobId/claim', appFlow.authenticateKitchenPrinterDevice, scopeExempt('device-credential'), appFlow.claimPrinterJob);
router.patch('/:restaurantId/devices/:deviceId/printer-jobs/:jobId', appFlow.authenticateKitchenPrinterDevice, scopeExempt('device-credential'), appFlow.updatePrinterJob);
router.get('/:restaurantId/devices/:deviceId/queue-board', scopeExempt('device-credential'), appFlow.getDeviceQueueBoard);
router.get('/:restaurantId/devices/:deviceId/display-stats', scopeExempt('device-credential'), appFlow.getDisplayStats);
router.get('/:restaurantId/devices/:deviceId/display-settings', scopeExempt('device-credential'), appFlow.getDeviceDisplaySettings);
router.patch('/:restaurantId/devices/:deviceId/display-settings', scopeExempt('device-credential'), appFlow.updateDeviceDisplaySettings);
router.post('/:restaurantId/devices/:deviceId/report-issue', scopeExempt('device-credential'), appFlow.reportDeviceIssue);
router.post('/:restaurantId/devices/:deviceId/staff-session', strictLimiter, scopeExempt('device-credential'), appFlow.authenticatePosDevice, appFlow.createDeviceStaffSession);
router.post('/:restaurantId/devices/:deviceId/orders', appFlow.authenticateDisplayDevice, scopeExempt('device-credential'), food.createOrder);
router.get('/:restaurantId/display/queue-board', scopeExempt('public-storefront'), appFlow.getPublicDisplayQueueBoard);
router.get('/:restaurantId/display/menu', scopeExempt('public-storefront'), food.getRestaurant);
router.post('/:restaurantId/display/orders/quote', scopeExempt('public-storefront'), food.quoteOrder);
router.get('/:restaurantId/display/devices/:deviceId/runtime-config', scopeExempt('device-credential'), appFlow.getDeviceRuntimeConfig);
router.post('/:restaurantId/display/devices/:deviceId/heartbeat', scopeExempt('device-credential'), appFlow.deviceHeartbeat);
router.get('/:restaurantId/display/devices/:deviceId/queue-board', scopeExempt('device-credential'), appFlow.getDeviceQueueBoard);
router.get('/:restaurantId/display/devices/:deviceId/stats', scopeExempt('device-credential'), appFlow.getDisplayStats);
router.get('/:restaurantId/display/devices/:deviceId/settings', scopeExempt('device-credential'), appFlow.getDeviceDisplaySettings);
router.patch('/:restaurantId/display/devices/:deviceId/settings', scopeExempt('device-credential'), appFlow.updateDeviceDisplaySettings);
router.post('/:restaurantId/display/devices/:deviceId/report-issue', scopeExempt('device-credential'), appFlow.reportDeviceIssue);
router.post('/:restaurantId/display/devices/:deviceId/orders', appFlow.authenticateDisplayDevice, scopeExempt('device-credential'), food.createOrder);
router.get('/:restaurantId/menu', scopeExempt('public-storefront'), food.getRestaurant);
router.post('/:restaurantId/orders/quote', scopeExempt('public-storefront'), food.quoteOrder);
router.post('/:restaurantId/kiosk/orders/quote', scopeExempt('public-storefront'), food.quoteOrder);
// Restaurant Media tab (TikTok-style video feed) — public feed; the write
// surface below needs a signed-in user.
router.get('/:restaurantId/media', optionalAuth, scopeExempt('public-storefront'), media.listRestaurantMedia);

// Restaurant Media device video uploads (quarantine-first pipeline; the
// parallel photo workstream mounts nearby on its own anchor).
const videoMedia = require('../controllers/restaurantMediaVideoController');
router.post(
  '/:restaurantId/media/video-uploads',
  authenticate,
  videoMedia.videoUploadLimiter,
  videoMedia.videoUploadHandler,
  enforceUploadQuota,
  scopeExempt('customer-media'), videoMedia.postVideoUpload
);
router.post(
  '/:restaurantId/media/:mediaId/retry',
  authenticate,
  scopeExempt('customer-media'), videoMedia.retryVideoProcessing
);

// Kitchen ticket surface (Track B): a paired display's token authorizes the
// ticket feed + ticket actions for its own restaurant, so a kitchen tablet
// needs no staff login; staff requests fall through to the standard
// session + restaurant tenancy chain. The global device limiter counts per
// pairing id (multiple TVs share one NAT IP) so devices never consume the
// anonymous IP budget. Stations, audit, printer jobs, events and every other
// kitchen route below stay staff-only.
router.get('/:restaurantId/kitchen/feed', requireKitchenDeviceOrStaff, kitchenFeedLimiter, scopeExempt('device-credential'), appFlow.getKitchenFeed);
router.post('/:restaurantId/kitchen/orders/:orderId/ack', requireKitchenDeviceOrStaff, scopeExempt('device-credential'), appFlow.ackKitchenTicket);
router.post('/:restaurantId/kitchen/orders/:orderId/action', requireKitchenDeviceOrStaff, scopeExempt('device-credential'), appFlow.performKitchenOrderAction);
router.post('/:restaurantId/kitchen/items/:orderItemId/action', requireKitchenDeviceOrStaff, scopeExempt('device-credential'), appFlow.performKitchenItemAction);
router.post('/:restaurantId/kitchen/orders/:orderId/courses/:courseNumber/action', requireKitchenDeviceOrStaff, scopeExempt('device-credential'), appFlow.performKitchenCourseAction);

// All routes require a signed-in user; the controller verifies the user belongs
// to the restaurant (and that nested rows belong to it) on every call.
router.use(authenticate);
// Replay may have started on a shared device before its login changed.
// Bind the originating operator to the authenticated actor, never trust the
// supplied header as authorization. Legacy clients without replay headers
// continue through the existing tenant/permission checks.
router.use((req, res, next) => {
  const operator = req.get('X-OxSteed-Offline-Operator');
  if (operator && String(req.user?.id) !== operator) {
    return res.status(409).json({ code: 'offline_operator_mismatch', error: 'Offline operation belongs to a different operator' });
  }
  next();
});

// Open build list P-4: impersonated admin sessions must not run POS or payroll
// money mutations.
function rejectImpersonatedMutations(req, res, next) {
  if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return next();
  return rejectImpersonated(req, res, next);
}
router.use('/:restaurantId/pos', rejectImpersonatedMutations);
router.use('/:restaurantId/pay-runs', rejectImpersonatedMutations);

// ── Restaurant Media tab (TikTok-style video feed) ────────────────────
// POST /media is bucketed at 10/day per account; the like toggle rides the
// general limiter; flags mirror Learn's videoFlagLimiter (30/hour).
router.post('/:restaurantId/media', media.mediaSubmitLimiter, scopeExempt('customer-media'), media.postRestaurantMedia);
router.post('/:restaurantId/media/photo-uploads', media.mediaSubmitLimiter, media.photoUpload, enforceUploadQuota, scopeExempt('customer-media'), media.postRestaurantMediaPhoto);
router.get('/:restaurantId/media/mine', scopeExempt('customer-media'), media.listMyRestaurantMedia);
router.post('/:restaurantId/media/:mediaId/like', generalLimiter, scopeExempt('customer-media'), media.toggleMediaLike);
router.post('/:restaurantId/media/:mediaId/publish', scopeExempt('customer-media'), media.publishRestaurantMedia);
router.delete('/:restaurantId/media/:mediaId', scopeExempt('customer-media'), media.deleteRestaurantMedia);
router.post('/:restaurantId/media/:mediaId/flags', media.mediaFlagLimiter, scopeExempt('customer-media'), media.flagMedia);

router.get('/:restaurantId/screens/control', requireRestaurantAccess(), screens.control);
router.put('/:restaurantId/screens/enabled', requireRestaurantAccess(), screens.enable);
router.get('/:restaurantId/screens/snapshot', requireRestaurantAccess(), screens.snapshot);
router.get('/:restaurantId/screens/changes', requireRestaurantAccess(), screens.changes);
router.post('/:restaurantId/screens/offline-tickets', requireRestaurantAccess(), screens.importTicket);
router.post('/:restaurantId/screens/offline-tickets/:ticketId/accept', requireRestaurantAccess(), screens.acceptTicket);
router.post('/:restaurantId/screens/offline-tickets/:ticketId/dismiss', requireRestaurantAccess(), screens.dismissTicket);
// Cross-app bootstrap / Manager operations
router.get('/app/bootstrap', appFlow.discoverBootstrap);
router.get('/:restaurantId/app/bootstrap', requireRestaurantAccess(), appFlow.getBootstrap);
router.get('/:restaurantId/manager/dashboard', requireRestaurantAccess(), appFlow.getManagerDashboard);
// Merchant home v2 (D-2313): scoped truth read model, per-channel
// pauses, and exception snoozes. Authorization is per-section inside
// the service; mutations additionally require a manage permission.
const merchantHome = require('../controllers/restaurantMerchantHomeController');
router.get('/:restaurantId/merchant-home', requireRestaurantAccess(), merchantHome.getMerchantHome);
router.put('/:restaurantId/merchant-home/channel-pauses', requireRestaurantAccess(), merchantHome.putChannelPause);
router.delete('/:restaurantId/merchant-home/channel-pauses', requireRestaurantAccess(), merchantHome.deleteChannelPause);
router.post('/:restaurantId/merchant-home/exception-snoozes', requireRestaurantAccess(), merchantHome.postExceptionSnooze);
router.delete('/:restaurantId/merchant-home/exception-snoozes', requireRestaurantAccess(), merchantHome.deleteExceptionSnooze);
router.get('/:restaurantId/display/stats', requireRestaurantAccess(), appFlow.getDisplayStats);
router.get('/:restaurantId/manager/reports', requireRestaurantAccess(), appFlow.getManagerReports);
router.get('/:restaurantId/publishing', requireRestaurantAccess(), appFlow.getPublishing);
router.patch('/:restaurantId/publishing', requireRestaurantAccess(), appFlow.updatePublishing);
router.get('/:restaurantId/kitchen/prep-device-config', requireRestaurantAccess(), appFlow.getPrepDeviceConfig);
router.patch('/:restaurantId/kitchen/prep-device-config', requireRestaurantAccess(), appFlow.updatePrepDeviceConfig);
router.post('/:restaurantId/locations', requireRestaurantAccess(), appFlow.createRestaurantLocation);
router.patch('/:restaurantId/locations/:locationId', requireRestaurantAccess(), appFlow.updateRestaurantLocation);
const storeMenu = require('../controllers/restaurantStoreMenuController');
router.get('/:restaurantId/locations/:locationId/menu', requireRestaurantAccess(), storeMenu.list);
router.patch('/:restaurantId/locations/:locationId/menu-items/:itemId', requireRestaurantAccess(), storeMenu.update);
router.get('/:restaurantId/gift-card-products', requireRestaurantAccess(), giftCards.listProducts);
router.post('/:restaurantId/gift-card-products', requireRestaurantAccess(), giftCards.createProduct);
router.patch('/:restaurantId/gift-card-products/:productId', requireRestaurantAccess(), giftCards.updateProduct);
router.post('/:restaurantId/gift-cards', requireRestaurantAccess(), giftCards.issueValue);
router.get('/:restaurantId/gift-cards', requireRestaurantAccess(), giftCards.listCards);
router.get('/:restaurantId/gift-cards/reconciliation', requireRestaurantAccess(), giftCards.reconciliationReport);
router.get('/:restaurantId/gift-cards/:cardId/print', requireRestaurantAccess(), giftCards.printCard);
router.post('/:restaurantId/gift-cards/:cardId/handoff', requireRestaurantAccess(), giftCards.handoffCard);
router.post('/:restaurantId/gift-cards/:cardId/delivery-resolution', requireRestaurantAccess(), giftCards.resolveDelivery);
router.post('/:restaurantId/gift-cards/:cardId/reconciliation', requireRestaurantAccess(), giftCards.reconcileCard);
router.post('/:restaurantId/gift-cards/lookup', requireRestaurantAccess(), giftCards.lookupValue);
router.post('/:restaurantId/gift-cards/redeem', requireRestaurantAccess(), giftCards.redeemValue);
router.post('/:restaurantId/gift-cards/refund', requireRestaurantAccess(), giftCards.refundValue);
router.get('/:restaurantId/delivery/marketplaces', requireRestaurantAccess(), deliveryMarketplaces.listIntegrations);
router.put('/:restaurantId/delivery/marketplaces/:provider', requireRestaurantAccess(), deliveryMarketplaces.upsertIntegration);
router.get('/:restaurantId/delivery/marketplaces/:provider/menu', requireRestaurantAccess(), deliveryMarketplaces.menu);
router.post('/:restaurantId/delivery/marketplaces/:provider/orders', requireRestaurantAccess(), deliveryMarketplaces.ingestOrder);
router.patch('/:restaurantId/delivery/marketplace-orders/:orderId', requireRestaurantAccess(), deliveryMarketplaces.transitionOrder);
router.get('/:restaurantId/hq/rollup', requireRestaurantAccess(), hq.rollup);
// S-18: HQ cross-store labor rollup (per-store hours, cost, labor %).
router.get('/:restaurantId/hq/labor-rollup', requireRestaurantAccess(), hq.laborRollup);
// Phase 7 (gap 20): labor-rollup CSV export (same rows as the JSON rollup).
router.get('/:restaurantId/hq/labor-rollup.csv', requireRestaurantAccess(), hq.laborRollupCsv);
// Phase 7: compliance hardening + reporting. Temperature logs (gap 11),
// prime cost (gap 15), break attestations (gap 17), scheduled report
// delivery (gap 19), retention + erasure (gap 21). Permission gates
// live inside the compliance controller (reports policy for reads,
// settings.manage for policy/erasure management).
router.post('/:restaurantId/temperature-logs', requireRestaurantAccess(), compliance.recordTemperatureLog);
router.get('/:restaurantId/temperature-logs', requireRestaurantAccess(), compliance.listTemperatureLogs);
router.post('/:restaurantId/temperature-logs/:logId/corrective-action', requireRestaurantAccess(), compliance.linkTemperatureCorrectiveAction);
router.get('/:restaurantId/reports/prime-cost', requireRestaurantAccess(), compliance.primeCost);
router.get('/:restaurantId/break-attestations', requireRestaurantAccess(), compliance.listBreakAttestations);
router.get('/:restaurantId/scheduled-reports', requireRestaurantAccess(), compliance.listScheduledReports);
router.post('/:restaurantId/scheduled-reports', requireRestaurantAccess(), compliance.createScheduledReport);
router.put('/:restaurantId/scheduled-reports/:scheduleId', requireRestaurantAccess(), compliance.updateScheduledReport);
router.delete('/:restaurantId/scheduled-reports/:scheduleId', requireRestaurantAccess(), compliance.deleteScheduledReport);
router.get('/:restaurantId/scheduled-reports/deliveries', requireRestaurantAccess(), compliance.listScheduledReportDeliveries);
router.post('/:restaurantId/scheduled-reports/:scheduleId/run-now', requireRestaurantAccess(), compliance.runScheduledReportNow);
router.get('/:restaurantId/retention-policies', requireRestaurantAccess(), compliance.getRetentionPolicies);
router.put('/:restaurantId/retention-policies', requireRestaurantAccess(), compliance.setRetentionPolicy);
router.get('/:restaurantId/erasure-requests', requireRestaurantAccess(), compliance.listErasureRequests);
router.post('/:restaurantId/erasure-requests', requireRestaurantAccess(), compliance.createErasureRequest);
router.post('/:restaurantId/erasure-requests/:requestId/decide', requireRestaurantAccess(), compliance.decideErasureRequest);
router.post('/:restaurantId/erasure-requests/:requestId/run', requireRestaurantAccess(), compliance.runErasureRequest);
router.post('/:restaurantId/hq/menu/preview', requireRestaurantAccess(), hq.previewMenuOverrides);
router.post('/:restaurantId/hq/menu/publish', requireRestaurantAccess(), hq.publishMenuOverrides);
router.get('/:restaurantId/hq/regions', requireRestaurantAccess(), hq.listRegions);
router.post('/:restaurantId/hq/regions', requireRestaurantAccess(), hq.createRegion);
router.patch('/:restaurantId/hq/regions/:regionId', requireRestaurantAccess(), hq.updateRegion);
// Phase 8 Track A: FX policy (reporting currency, rate source, rate
// date) and stored exchange rates. No live feed: rates are data an
// admin enters or imports.
router.get('/:restaurantId/hq/fx-policy', requireRestaurantAccess(), hq.getFxPolicy);
router.put('/:restaurantId/hq/fx-policy', requireRestaurantAccess(), hq.updateFxPolicy);
router.get('/:restaurantId/hq/fx-rates', requireRestaurantAccess(), hq.listFxRates);
router.post('/:restaurantId/hq/fx-rates', requireRestaurantAccess(), hq.createFxRate);
// Phase 8 Track D: HQ-level pay-run approval (maker-checker, same
// core as the per-restaurant approve) and per-location labor-policy
// administration from HQ.
router.post('/:restaurantId/hq/pay-runs/:payRunId/approve', requireRestaurantAccess(), hq.approvePayRun);
router.get('/:restaurantId/hq/labor-policies', requireRestaurantAccess(), hq.listLaborPolicies);
router.put('/:restaurantId/hq/labor-policies/:locationId', requireRestaurantAccess(), hq.updateStoreLaborPolicy);
// Phase 8 Track D: inter-store labor borrowing and the shared-roster
// read a scheduler uses to place a worker at another store.
const laborBorrows = require('../controllers/restaurantLaborBorrowController');
router.get('/:restaurantId/labor-borrows', requireRestaurantAccess(), laborBorrows.listBorrows);
router.post('/:restaurantId/labor-borrows', requireRestaurantAccess(), laborBorrows.requestBorrow);
router.post('/:restaurantId/labor-borrows/:borrowId/approve', requireRestaurantAccess(), laborBorrows.approveBorrow);
router.post('/:restaurantId/labor-borrows/:borrowId/decline', requireRestaurantAccess(), laborBorrows.declineBorrow);
router.post('/:restaurantId/labor-borrows/:borrowId/cancel', requireRestaurantAccess(), laborBorrows.cancelBorrow);
router.post('/:restaurantId/labor-borrows/:borrowId/complete', requireRestaurantAccess(), laborBorrows.completeBorrow);
router.get('/:restaurantId/shared-roster', requireRestaurantAccess(), laborBorrows.getSharedRoster);
router.get('/:restaurantId/accounting/integrations', requireRestaurantAccess(), accounting.list);
router.get('/:restaurantId/accounting/exports', requireRestaurantAccess(), accounting.listExports);
router.post('/:restaurantId/accounting/:provider/oauth/start', requireRestaurantAccess(), accounting.startOAuth);
router.post('/:restaurantId/accounting/exports/:exportId/reconcile', requireRestaurantAccess(), accounting.reconcileExport);
router.put('/:restaurantId/accounting/integrations/:provider', requireRestaurantAccess(), accounting.upsert);
router.post('/:restaurantId/accounting/integrations/:provider/exports', requireRestaurantAccess(), accounting.queueJournal);
router.patch('/:restaurantId/accounting/exports/:exportId', requireRestaurantAccess(), accounting.updateExport);
// F-02: explicit store-scoped staff assignments. Members without assignments
// retain legacy all-store access until an operator opts them into a boundary.
router.get('/:restaurantId/location-access', requireRestaurantAccess(), locationAccess.list);
router.put('/:restaurantId/location-access/:membershipId', rejectImpersonated, requireRestaurantAccess(), locationAccess.replace);
router.delete('/:restaurantId/location-access/:membershipId', rejectImpersonated, requireRestaurantAccess(), locationAccess.clear);

// Host stand: location-scoped floor plan, reservations, and walk-in queue.
// Every handler still resolves the effective restaurant permission in the
// controller; the route gate provides the canonical tenant boundary.
router.get('/:restaurantId/tables', requireRestaurantAccess(), hosting.listTables);
router.get('/:restaurantId/tables/:tableId', requireRestaurantAccess(), hosting.getTableDetail);
router.post('/:restaurantId/tables', requireRestaurantAccess(), hosting.createTable);
router.post('/:restaurantId/tables/:tableId/seating', requireRestaurantAccess(), hosting.setSeating);
router.patch('/:restaurantId/tables/:tableId', requireRestaurantAccess(), hosting.updateTable);
router.get('/:restaurantId/reservations', requireRestaurantAccess(), hosting.listReservations);
router.post('/:restaurantId/reservations', requireRestaurantAccess(), hosting.createReservation);
router.post('/:restaurantId/reservations/request', strictLimiter, scopeExempt('public-storefront'), hosting.createPublicReservationRequest);
router.post('/:restaurantId/reservations/:reservationId/notify', requireRestaurantAccess(), hosting.notifyReservation);
router.patch('/:restaurantId/reservations/:reservationId', requireRestaurantAccess(), hosting.updateReservation);
router.get('/:restaurantId/waitlist', requireRestaurantAccess(), hosting.listWaitlist);
router.post('/:restaurantId/waitlist', requireRestaurantAccess(), hosting.createWaitlistEntry);
router.patch('/:restaurantId/waitlist/:entryId', requireRestaurantAccess(), hosting.updateWaitlistEntry);
router.post('/:restaurantId/waitlist/:entryId/notify', requireRestaurantAccess(), hosting.notifyWaitlistEntry);

// Display / kiosk / device pairing
router.post('/:restaurantId/devices/pairing-codes', authenticatedLimiter, requireRestaurantAccess(), appFlow.createDevicePairingCode);
router.get('/:restaurantId/devices', requireRestaurantAccess(), appFlow.listRestaurantDevices);
router.post('/:restaurantId/devices/:deviceId/rotate-token', strictLimiter, requireRestaurantAccess(), appFlow.rotateDeviceToken);
router.get('/:restaurantId/devices/:deviceId/config', requireRestaurantAccess(), appFlow.getDeviceConfig);
router.patch('/:restaurantId/devices/:deviceId', requireRestaurantAccess(), appFlow.updateDeviceConfig);

// Checklists (templates)
router.get('/:restaurantId/operations/stores', requireRestaurantAccess(), ops.listOperatingStores);
router.get('/:restaurantId/checklists', requireRestaurantAccess(), ops.listChecklists);
router.post('/:restaurantId/checklists', requireRestaurantAccess(), ops.createChecklist);
router.patch('/:restaurantId/checklists/:checklistId', requireRestaurantAccess(), ops.updateChecklist);
router.delete('/:restaurantId/checklists/:checklistId', requireRestaurantAccess(), ops.deleteChecklist);

// Checklist tasks
router.post('/:restaurantId/checklists/:checklistId/tasks', requireRestaurantAccess(), ops.addTask);
router.patch('/:restaurantId/checklists/:checklistId/tasks/:taskId', requireRestaurantAccess(), ops.updateTask);
router.delete('/:restaurantId/checklists/:checklistId/tasks/:taskId', requireRestaurantAccess(), ops.deleteTask);

// Checklist runs (execution + history)
router.post('/:restaurantId/checklists/:checklistId/runs', requireRestaurantAccess(), ops.startRun);
router.get('/:restaurantId/checklist-runs', requireRestaurantAccess(), ops.listRuns);
router.get('/:restaurantId/runs/:runId', requireRestaurantAccess(), ops.getRun);
router.patch('/:restaurantId/runs/:runId/items/:itemId', requireRestaurantAccess(), ops.toggleRunItem);
router.post('/:restaurantId/runs/:runId/complete', requireRestaurantAccess(), ops.completeRun);

// SOP library
router.get('/:restaurantId/sops', requireRestaurantAccess(), ops.listSops);
router.post('/:restaurantId/sops', requireRestaurantAccess(), ops.createSop);
router.patch('/:restaurantId/sops/:sopId', requireRestaurantAccess(), ops.updateSop);
router.delete('/:restaurantId/sops/:sopId', requireRestaurantAccess(), ops.deleteSop);

// Inventory (Phase 3, App 7): items + stock-adjustment ledger
router.get('/:restaurantId/inventory/dashboard', requireRestaurantAccess(), inventoryOperations.getDashboard);
router.get('/:restaurantId/inventory/reports', requireRestaurantAccess(), inventoryOperations.getReports);
router.get('/:restaurantId/inventory/reports/food-cost', requireRestaurantAccess(), inventoryOperations.foodCostSummary);
router.get('/:restaurantId/inventory/audit-events', requireRestaurantAccess(), inventoryOperations.listAuditEvents);
router.get('/:restaurantId/inventory/hooks/status', requireRestaurantAccess(), appFlow.getInventoryHookStatus);
router.post('/:restaurantId/inventory/hooks/sync', requireRestaurantAccess(), appFlow.syncMenuAvailability);
router.get('/:restaurantId/inventory/items', requireRestaurantAccess(), inventory.listItems);
router.get('/:restaurantId/inventory/items/:itemId/lots', requireRestaurantAccess(), inventory.listItemLots);
router.post('/:restaurantId/inventory/items', requireRestaurantAccess(), inventory.createItem);
router.patch('/:restaurantId/inventory/items/:itemId', requireRestaurantAccess(), inventory.updateItem);
router.delete('/:restaurantId/inventory/items/:itemId', requireRestaurantAccess(), inventory.deleteItem);
router.post('/:restaurantId/inventory/items/:itemId/adjust', requireRestaurantAccess(), inventory.adjustItem);
router.post('/:restaurantId/inventory/items/:itemId/lots/:lotId/quarantine', requireRestaurantAccess(), inventory.quarantineLot);
router.post('/:restaurantId/inventory/items/:itemId/lots/:lotId/release-quarantine', requireRestaurantAccess(), inventory.releaseQuarantineLot);
router.post('/:restaurantId/inventory/items/:itemId/lots/:lotId/write-off', requireRestaurantAccess(), inventory.writeOffLot);
router.post('/:restaurantId/inventory/sync-menu-availability', requireRestaurantAccess(), appFlow.syncMenuAvailability);
router.post('/:restaurantId/menu-items/:itemId/availability', requireRestaurantAccess(), appFlow.setMenuItemAvailability);
router.patch('/:restaurantId/menu-items/:itemId/availability', requireRestaurantAccess(), appFlow.setMenuItemAvailability);
router.post('/:restaurantId/pos/menu-items/:itemId/availability', requireRestaurantAccess(), appFlow.setMenuItemAvailability);
router.post('/:restaurantId/pos/menu-items/:itemId/sold-out', (req, _res, next) => {
  req.body.isAvailable = false;
  next();
}, requireRestaurantAccess(), appFlow.setMenuItemAvailability);
router.get('/:restaurantId/inventory/adjustments', requireRestaurantAccess(), inventory.listAdjustments);
router.get('/:restaurantId/inventory/mappings', requireRestaurantAccess(), inventory.listMappings);
router.post('/:restaurantId/inventory/mappings', requireRestaurantAccess(), inventory.upsertMapping);
router.get('/:restaurantId/inventory/modifier-mappings', requireRestaurantAccess(), inventory.listModifierMappings);
router.get('/:restaurantId/inventory/modifier-options', requireRestaurantAccess(), inventory.listModifierOptions);
router.post('/:restaurantId/inventory/modifier-mappings', requireRestaurantAccess(), inventory.upsertModifierMapping);
router.delete('/:restaurantId/inventory/modifier-mappings/:mappingId', requireRestaurantAccess(), inventory.deleteModifierMapping);
// Phase 6 (gap 10): plate cost / margin. The list route is registered
// before the :itemId route so "food-cost" is not read as an item id.
router.get('/:restaurantId/menu-items/food-cost', requireRestaurantAccess(), inventory.listMenuFoodCosts);
router.get('/:restaurantId/menu-items/:itemId/food-cost', requireRestaurantAccess(), inventory.getMenuItemFoodCost);

// Staff training (franchise system)
router.get('/:restaurantId/training/modules', requireRestaurantAccess(), training.listModules);
router.post('/:restaurantId/training/modules', requireRestaurantAccess(), training.createModule);
router.patch('/:restaurantId/training/modules/:moduleId', requireRestaurantAccess(), training.updateModule);
router.delete('/:restaurantId/training/modules/:moduleId', requireRestaurantAccess(), training.deleteModule);
router.get('/:restaurantId/training/staff', requireRestaurantAccess(), training.listStaff);
router.post('/:restaurantId/training/modules/:moduleId/assign', requireRestaurantAccess(), training.assignModule);
router.get('/:restaurantId/training/assignments', requireRestaurantAccess(), training.listAssignments);
router.post('/:restaurantId/training/assignments/:assignmentId/start', requireRestaurantAccess(), training.startAssignment);
router.post('/:restaurantId/training/assignments/:assignmentId/submit', requireRestaurantAccess(), training.submitQuiz);
router.get('/:restaurantId/training/completions', requireRestaurantAccess(), training.listCompletions);
// Auto-assignment rules (S-12)
router.get('/:restaurantId/training/auto-assign-rules', requireRestaurantAccess(), training.listAutoAssignRules);
router.post('/:restaurantId/training/modules/:moduleId/auto-assign-rules', requireRestaurantAccess(), training.createAutoAssignRule);
router.patch('/:restaurantId/training/auto-assign-rules/:ruleId', requireRestaurantAccess(), training.updateAutoAssignRule);
router.delete('/:restaurantId/training/auto-assign-rules/:ruleId', requireRestaurantAccess(), training.deleteAutoAssignRule);
router.post('/:restaurantId/training/auto-assign-rules/run', requireRestaurantAccess(), training.runAutoAssign);
// Staff compliance document vault (S-14). Signed-URL storage only; no
// public file paths and no tax-form/SSN data by design.
router.get('/:restaurantId/staff-documents', requireRestaurantAccess(), staffDocuments.listDocuments);
router.get('/:restaurantId/staff-documents/:documentId/download', requireRestaurantAccess(), staffDocuments.downloadDocument);
router.post(
  '/:restaurantId/staff-documents',
  authenticate,
  upload.single('file'),
  validateFileUpload,
  requireRestaurantAccess(), staffDocuments.uploadDocument
);
router.patch('/:restaurantId/staff-documents/:documentId', requireRestaurantAccess(), staffDocuments.verifyDocument);
router.delete('/:restaurantId/staff-documents/:documentId', requireRestaurantAccess(), staffDocuments.deleteDocument);
// SOP read-and-sign acknowledgements (S-14). The optional multipart
// `signature` field carries the drawn e-signature image.
router.post('/:restaurantId/sops/:sopId/acknowledge',
  requireRestaurantAccess(),
  upload.single('signature'),
  validateFileUpload,
  staffDocuments.acknowledgeSop);
router.get('/:restaurantId/sop-acknowledgements/:ackId/signature', requireRestaurantAccess(), staffDocuments.downloadSopSignature);
router.get('/:restaurantId/sop-acknowledgements', requireRestaurantAccess(), staffDocuments.listSopAcknowledgements);

// Quality audits (franchise system)
router.get('/:restaurantId/audits/templates', requireRestaurantAccess(), audits.listTemplates);
router.post('/:restaurantId/audits/templates', requireRestaurantAccess(), audits.createTemplate);
router.patch('/:restaurantId/audits/templates/:templateId', requireRestaurantAccess(), audits.updateTemplate);
router.delete('/:restaurantId/audits/templates/:templateId', requireRestaurantAccess(), audits.deleteTemplate);
router.post('/:restaurantId/audits/templates/:templateId/runs', requireRestaurantAccess(), audits.startAudit);
router.get('/:restaurantId/audits/runs', requireRestaurantAccess(), audits.listAudits);
router.get('/:restaurantId/audits/runs/:auditId', requireRestaurantAccess(), audits.getAudit);
router.post('/:restaurantId/audits/runs/:auditId/score', requireRestaurantAccess(), audits.scoreItem);
router.post('/:restaurantId/audits/runs/:auditId/complete', requireRestaurantAccess(), audits.completeAudit);
router.post('/:restaurantId/audits/runs/:auditId/findings', requireRestaurantAccess(), audits.addFinding);
router.post('/:restaurantId/audits/findings/:findingId/actions', requireRestaurantAccess(), audits.createCorrectiveAction);
router.get('/:restaurantId/audits/corrective-actions', requireRestaurantAccess(), audits.listCorrectiveActions);
router.patch('/:restaurantId/audits/corrective-actions/:actionId', requireRestaurantAccess(), audits.updateCorrectiveAction);

// Franchise reports (manager-only)
router.get('/:restaurantId/reports/sales', requireRestaurantAccess(), franchiseReports.salesSummary);
router.get('/:restaurantId/reports/sales/export.csv', requireRestaurantAccess(), franchiseReports.salesExportCsv);
router.get('/:restaurantId/reports/sales/journal.csv', requireRestaurantAccess(), franchiseReports.salesJournalExportCsv);
router.get('/:restaurantId/reports/sales/accounting/:provider.csv', requireRestaurantAccess(), franchiseReports.salesAccountingExportCsv);
router.get('/:restaurantId/reports/sales/bi.ndjson', requireRestaurantAccess(), franchiseReports.salesBiExportNdjson);
router.get('/:restaurantId/reports/sales/locations', requireRestaurantAccess(), franchiseReports.salesLocationComparison);
router.get('/:restaurantId/reports/sales/locations.csv', requireRestaurantAccess(), franchiseReports.salesLocationComparisonCsv);
router.get('/:restaurantId/reports/sales/locations.xlsx', requireRestaurantAccess(), franchiseReports.salesLocationComparisonXlsx);
router.get('/:restaurantId/reports/sales/close', requireRestaurantAccess(), franchiseReports.salesClose);
router.get('/:restaurantId/reports/sales/close.csv', requireRestaurantAccess(), franchiseReports.salesCloseCsv);
router.get('/:restaurantId/reports/inventory', requireRestaurantAccess(), franchiseReports.inventorySummary);
router.get('/:restaurantId/reports/operations', requireRestaurantAccess(), franchiseReports.operationsSummary);
// Loyalty: repeat-order rate + top items (analytics platform, Phase 2 Item 10)
router.get('/:restaurantId/reports/loyalty', requireRestaurantAccess(), franchiseReports.loyaltySummary);
// CRM audience segments are aggregate-only and manager scoped. Campaign sends
// remain disabled until consent, provider, and reconciliation contracts exist.
router.get('/:restaurantId/crm/segments', requireRestaurantAccess(), loyalty.listSegments);
router.post('/:restaurantId/crm/segments', requireRestaurantAccess(), loyalty.createSegment);
router.patch('/:restaurantId/crm/segments/:segmentId', requireRestaurantAccess(), loyalty.updateSegment);
router.delete('/:restaurantId/crm/segments/:segmentId', requireRestaurantAccess(), loyalty.deleteSegment);
router.get('/:restaurantId/crm/segments/:segmentId/audience', requireRestaurantAccess(), loyalty.previewSegment);
router.get('/:restaurantId/crm/campaigns', requireRestaurantAccess(), loyalty.listCampaigns);
router.post('/:restaurantId/crm/campaigns', requireRestaurantAccess(), loyalty.createCampaign);
router.post('/:restaurantId/crm/campaigns/:campaignId/approve', requireRestaurantAccess(), loyalty.approveCampaign);
router.post('/:restaurantId/crm/campaigns/:campaignId/queue', requireRestaurantAccess(), loyalty.queueCampaign);
// Payroll, tips, labor + team activity (S-04/S-15/S-16). Wage-bearing
// endpoints additionally require payroll.view inside the controller
// (fail closed); team activity requires audit.view.
router.get('/:restaurantId/reports/labor', requireRestaurantAccess(), payrollReports.laborSummary);
router.get('/:restaurantId/labor-policy', requireRestaurantAccess(), payrollReports.getLaborPolicy);
router.put('/:restaurantId/labor-policy', requireRestaurantAccess(), payrollReports.updateLaborPolicy);
router.get('/:restaurantId/reports/payroll/export.csv', requireRestaurantAccess(), payrollReports.payrollExportCsv);
router.get('/:restaurantId/reports/exceptions', requireRestaurantAccess(), payrollReports.exceptionsReport);
router.get('/:restaurantId/team/activity', requireRestaurantAccess(), payrollReports.teamActivity);
router.get('/:restaurantId/tip-pool', requireRestaurantAccess(), payrollReports.getTipPoolSettings);
router.put('/:restaurantId/tip-pool', requireRestaurantAccess(), payrollReports.updateTipPoolSettings);
router.post('/:restaurantId/tips/cash-declarations', requireRestaurantAccess(), payrollReports.declareCashTip);
// Phase 3 Track B: employee self-service. Self-scoped reads (tips/mine,
// pay/mine, stubs) need no payroll.view — the controller scopes by
// req.user.id and never reads a client-supplied user id. Self-declared
// cash tips enter manager review as pending; confirm/reject need
// payroll.manage. Draft pay runs never produce a stub.
router.get('/:restaurantId/tips/mine', requireRestaurantAccess(), payrollReports.getMyTips);
router.get('/:restaurantId/pay/mine', requireRestaurantAccess(), payrollReports.getMyPay);
// Portal schedule/pay checkpoint (D-2334): own published-shift contract
// plus idempotent acknowledgement. Impersonated sessions cannot ack.
router.get('/:restaurantId/schedule/mine', requireRestaurantAccess(), payrollReports.getMySchedule);
router.post('/:restaurantId/schedule/mine/:shiftId/acknowledge', rejectImpersonated, requireRestaurantAccess(), payrollReports.acknowledgeMyShift);
router.get('/:restaurantId/schedule/acknowledgements', requireRestaurantAccess(), payrollReports.getScheduleAcknowledgementQueue);
router.get('/:restaurantId/pay/mine/stubs', requireRestaurantAccess(), payrollReports.listMyPayStubs);
router.get('/:restaurantId/pay/mine/stubs/:payRunId', requireRestaurantAccess(), payrollReports.getMyPayStub);
router.get('/:restaurantId/tips/cash-declarations/mine', requireRestaurantAccess(), payrollReports.listMyCashTips);
// Domain 8 #27: manager review queue for pending self-declared cash
// tips (payroll.manage). Registered before the :declarationId routes;
// 'review' is a literal segment, not an id.
router.get('/:restaurantId/tips/cash-declarations/review', requireRestaurantAccess(), payrollReports.listCashTipsForReview);
router.post('/:restaurantId/tips/cash-declarations/mine', requireRestaurantAccess(), payrollReports.declareMyCashTip);
router.post('/:restaurantId/tips/cash-declarations/:declarationId/confirm', requireRestaurantAccess(), payrollReports.confirmCashTip);
router.post('/:restaurantId/tips/cash-declarations/:declarationId/reject', requireRestaurantAccess(), payrollReports.rejectCashTip);
// F-22: pay-run records (immutable payroll snapshots + native CSV export).
// The export route is registered before :payRunId so the .csv suffix wins.
router.post('/:restaurantId/pay-runs', requireRestaurantAccess(), payrollReports.createPayRun);
router.get('/:restaurantId/pay-runs', requireRestaurantAccess(), payrollReports.listPayRuns);
router.get('/:restaurantId/pay-runs/:payRunId/export.csv', requireRestaurantAccess(), payrollReports.exportPayRunCsv);
router.get('/:restaurantId/pay-runs/:payRunId', requireRestaurantAccess(), payrollReports.getPayRun);
router.post('/:restaurantId/pay-runs/:payRunId/rebuild', requireRestaurantAccess(), payrollReports.rebuildPayRun);
router.post('/:restaurantId/pay-runs/:payRunId/finalize', requireRestaurantAccess(), payrollReports.finalizePayRun);
router.post('/:restaurantId/pay-runs/:payRunId/approve', requireRestaurantAccess(), payrollReports.approvePayRun);
router.post('/:restaurantId/pay-runs/:payRunId/void', requireRestaurantAccess(), payrollReports.voidPayRun);
// Finding 41: completing a void of a finalized/approved run needs a
// second payroll manager, distinct from the void requester and the
// finalizer. Draft runs void in one step and never reach this route.
router.post('/:restaurantId/pay-runs/:payRunId/void-approve', requireRestaurantAccess(), payrollReports.approveVoidPayRun);
router.post('/:restaurantId/pay-runs/:payRunId/payout-links', requireRestaurantAccess(), payrollReports.linkPayRunPayout);
// Phase 5: disbursement ledger. Recording is a money release, so it
// needs the same second approver as an export or payout link.
router.get('/:restaurantId/pay-runs/:payRunId/disbursements', requireRestaurantAccess(), payrollReports.listPayRunDisbursements);
router.post('/:restaurantId/pay-runs/:payRunId/disbursements', requireRestaurantAccess(), payrollReports.recordPayRunDisbursement);
// Finding 9: void/reverse a wrongly recorded disbursement. Same
// access + permission checks as recording; the controller adds the
// second-approver and maker-checker gates.
router.post('/:restaurantId/pay-runs/:payRunId/disbursements/:disbursementId/void', requireRestaurantAccess(), payrollReports.voidPayRunDisbursement);
router.delete('/:restaurantId/inventory/mappings/:mappingId', requireRestaurantAccess(), inventory.deleteMapping);
router.post('/:restaurantId/inventory/mappings/bootstrap-defaults', requireRestaurantAccess(), inventory.bootstrapMappings);
router.get('/:restaurantId/inventory/purchase-requests', requireRestaurantAccess(), inventory.listPurchaseRequests);
router.post('/:restaurantId/inventory/purchase-requests', requireRestaurantAccess(), inventory.createPurchaseRequest);
router.post('/:restaurantId/inventory/auto-reorder', requireRestaurantAccess(), inventory.draftAutoReorders);
router.patch('/:restaurantId/inventory/purchase-requests/:requestId', requireRestaurantAccess(), inventory.updatePurchaseRequest);
router.get('/:restaurantId/inventory/supplier-issues', requireRestaurantAccess(), inventory.listSupplierIssues);
router.post('/:restaurantId/inventory/supplier-issues', requireRestaurantAccess(), inventory.createSupplierIssue);
router.patch('/:restaurantId/inventory/supplier-issues/:issueId', requireRestaurantAccess(), inventory.updateSupplierIssue);
router.get('/:restaurantId/inventory/areas', requireRestaurantAccess(), inventoryOperations.listAreas);
router.post('/:restaurantId/inventory/areas', requireRestaurantAccess(), inventoryOperations.createArea);
router.get('/:restaurantId/inventory/suppliers', requireRestaurantAccess(), inventoryOperations.listSuppliers);
router.post('/:restaurantId/inventory/suppliers', requireRestaurantAccess(), inventoryOperations.createSupplier);
router.get('/:restaurantId/inventory/supplier-catalog', requireRestaurantAccess(), inventoryOperations.listSupplierCatalog);
router.put('/:restaurantId/inventory/supplier-catalog', requireRestaurantAccess(), inventoryOperations.upsertSupplierCatalog);
router.get('/:restaurantId/inventory/transfers', requireRestaurantAccess(), inventoryOperations.listTransfers);
router.get('/:restaurantId/inventory/store-rollup', requireRestaurantAccess(), inventoryOperations.getStoreRollup);
router.post('/:restaurantId/inventory/transfers', requireRestaurantAccess(), inventoryOperations.createTransfer);
router.patch('/:restaurantId/inventory/transfers/:transferId', requireRestaurantAccess(), inventoryOperations.updateTransfer);
router.post('/:restaurantId/inventory/transfers/:transferId/receive', requireRestaurantAccess(), inventoryOperations.receiveTransfer);
router.get('/:restaurantId/inventory/receipts', requireRestaurantAccess(), inventoryOperations.listReceipts);
router.get('/:restaurantId/inventory/receipts/export.csv', requireRestaurantAccess(), inventoryOperations.exportReceiptsCsv);
router.post('/:restaurantId/inventory/receipts', requireRestaurantAccess(), inventoryOperations.createReceipt);
router.patch('/:restaurantId/inventory/receipts/:receiptId/invoice-match', requireRestaurantAccess(), inventoryOperations.updateReceiptInvoiceMatch);
// F-23: vendor price history (receipt postings are automatic; manual entries here).
router.get('/:restaurantId/inventory/price-history', requireRestaurantAccess(), inventoryOperations.listVendorPriceHistory);
router.post('/:restaurantId/inventory/price-history', requireRestaurantAccess(), inventoryOperations.recordVendorPrice);
// Inventory depth: count program, expiry safety / recall, replenishment.
router.get('/:restaurantId/inventory/count-due', requireRestaurantAccess(), inventoryDepth.listCountDue);
router.post('/:restaurantId/inventory/count-sessions', requireRestaurantAccess(), inventoryDepth.createCountSession);
router.get('/:restaurantId/inventory/count-sessions', requireRestaurantAccess(), inventoryDepth.listCountSessions);
router.get('/:restaurantId/inventory/count-sessions/:sessionId', requireRestaurantAccess(), inventoryDepth.getCountSession);
router.post('/:restaurantId/inventory/count-sessions/:sessionId/lines/:lineId/count', requireRestaurantAccess(), inventoryDepth.countLine);
router.post('/:restaurantId/inventory/count-sessions/:sessionId/lines/:lineId/recount', requireRestaurantAccess(), inventoryDepth.requestRecount);
router.post('/:restaurantId/inventory/count-sessions/:sessionId/submit', requireRestaurantAccess(), inventoryDepth.submitCountSession);
router.post('/:restaurantId/inventory/count-sessions/:sessionId/approve', requireRestaurantAccess(), inventoryDepth.approveCountSession);
router.post('/:restaurantId/inventory/count-sessions/:sessionId/cancel', requireRestaurantAccess(), inventoryDepth.cancelCountSession);
router.get('/:restaurantId/inventory/expiry-watchlist', requireRestaurantAccess(), inventoryDepth.expiryWatchlist);
router.post('/:restaurantId/inventory/expiry/write-off-expired', requireRestaurantAccess(), inventoryDepth.writeOffExpired);
router.post('/:restaurantId/inventory/recalls', requireRestaurantAccess(), inventoryDepth.createRecall);
router.get('/:restaurantId/inventory/recalls', requireRestaurantAccess(), inventoryDepth.listRecalls);
router.get('/:restaurantId/inventory/recalls/:recallId', requireRestaurantAccess(), inventoryDepth.getRecall);
router.post('/:restaurantId/inventory/recalls/:recallId/lots/:lotId/disposition', requireRestaurantAccess(), inventoryDepth.dispositionRecallLot);
router.post('/:restaurantId/inventory/recalls/:recallId/close', requireRestaurantAccess(), inventoryDepth.closeRecall);
router.get('/:restaurantId/inventory/replenishment/suggestions', requireRestaurantAccess(), inventoryDepth.replenishmentSuggestions);
router.post('/:restaurantId/inventory/replenishment/draft', requireRestaurantAccess(), inventoryDepth.draftReplenishment);
router.patch('/:restaurantId/inventory/items/:itemId/depth-settings', requireRestaurantAccess(), inventoryDepth.updateDepthSettings);

// Crew training / certifications (App 6)
router.get('/:restaurantId/crew/dashboard', requireRestaurantAccess(), crew.getDashboard);
router.post('/:restaurantId/crew/bootstrap-defaults', requireRestaurantAccess(), crew.bootstrapDefaults);
router.post('/:restaurantId/crew/modules', requireRestaurantAccess(), crew.createModule);
router.patch('/:restaurantId/crew/modules/:moduleId', requireRestaurantAccess(), crew.updateModule);
router.post('/:restaurantId/crew/quizzes', requireRestaurantAccess(), crew.createQuizResult);
router.post('/:restaurantId/crew/badges', requireRestaurantAccess(), crew.upsertBadge);
router.patch('/:restaurantId/crew/badges/:badgeId', requireRestaurantAccess(), crew.upsertBadge);
router.get('/:restaurantId/crew/shifts', requireRestaurantAccess(), appFlow.listCrewShifts);
router.post('/:restaurantId/crew/shifts', requireRestaurantAccess(), appFlow.createCrewShift);
router.patch('/:restaurantId/crew/shifts/:shiftId', requireRestaurantAccess(), appFlow.updateCrewShift);
router.get('/:restaurantId/crew/shifts/:shiftId/history', requireRestaurantAccess(), appFlow.getCrewShiftHistory);
router.get('/:restaurantId/crew/tasks', requireRestaurantAccess(), appFlow.listCrewTasks);
router.post('/:restaurantId/crew/tasks', requireRestaurantAccess(), appFlow.createCrewTask);
router.patch('/:restaurantId/crew/tasks/:taskId', requireRestaurantAccess(), appFlow.updateCrewTask);
router.post('/:restaurantId/crew/tasks/:taskId/review', requireRestaurantAccess(), appFlow.reviewCrewTask);
router.get('/:restaurantId/crew/tasks/:taskId/proofs', requireRestaurantAccess(), appFlow.listCrewTaskProofs);
router.post(
  '/:restaurantId/crew/tasks/:taskId/proofs/upload',
  authenticate,
  upload.single('file'),
  validateFileUpload,
  requireRestaurantAccess(), appFlow.uploadCrewTaskProof
);
router.post('/:restaurantId/crew/tasks/:taskId/proofs', requireRestaurantAccess(), appFlow.addCrewTaskProof);
router.get('/:restaurantId/crew/tasks/:taskId/comments', requireRestaurantAccess(), appFlow.listCrewTaskComments);
router.post('/:restaurantId/crew/tasks/:taskId/comments', requireRestaurantAccess(), appFlow.addCrewTaskComment);
router.get('/:restaurantId/crew/tasks/:taskId/events', requireRestaurantAccess(), appFlow.listCrewTaskEvents);

// Team communication (S-17): announcements with acknowledgement + log book.
router.get('/:restaurantId/announcements', requireRestaurantAccess(), teamComms.listAnnouncements);
router.post('/:restaurantId/announcements', requireRestaurantAccess(), teamComms.createAnnouncement);
router.post('/:restaurantId/announcements/:announcementId/acknowledge', requireRestaurantAccess(), teamComms.acknowledgeAnnouncement);
router.get('/:restaurantId/logbook', requireRestaurantAccess(), teamComms.listLogbook);
router.post('/:restaurantId/logbook', requireRestaurantAccess(), teamComms.createLogbookEntry);

// Marketplace Help requests (App 2)
router.get('/:restaurantId/help-requests', requireRestaurantAccess(), help.listHelpRequests);
router.post('/:restaurantId/help-requests', requireRestaurantAccess(), help.createHelpRequest);
router.patch('/:restaurantId/help-requests/:helpRequestId', requireRestaurantAccess(), help.updateHelpRequest);

// Kiosk configuration (App 5)
router.get('/:restaurantId/kiosk-config', requireRestaurantAccess(), kiosk.getKioskConfig);
router.patch('/:restaurantId/kiosk-config', requireRestaurantAccess(), kiosk.upsertKioskConfig);
router.post('/:restaurantId/orders', scopeExempt('public-storefront'), food.createOrder);
router.get('/:restaurantId/orders', requireRestaurantAccess(), food.listRestaurantOrders);

// POS operations (App 3)
router.get('/:restaurantId/pos/discounts', requireRestaurantAccess(), pos.listDiscounts);
router.get('/:restaurantId/pos/discount-definitions', requireRestaurantAccess(), pos.listDiscountDefinitions);
router.post('/:restaurantId/pos/discount-definitions', requireRestaurantAccess(), pos.createDiscountDefinition);
router.patch('/:restaurantId/pos/discount-definitions/:definitionId', requireRestaurantAccess(), pos.updateDiscountDefinition);
router.delete('/:restaurantId/pos/discount-definitions/:definitionId', requireRestaurantAccess(), pos.deactivateDiscountDefinition);
router.post('/:restaurantId/pos/sync/ack', requireRestaurantAccess(), appFlow.ackPendingOperations);
router.post('/:restaurantId/pos/pending-operations/ack', requireRestaurantAccess(), appFlow.ackPendingOperations);
router.post('/:restaurantId/pos/sync/cash-receipt', requireRestaurantAccess(), appFlow.lookupOfflineCashReceipt);
router.post('/:restaurantId/pos/sync/cash-corrections/hold', rejectImpersonated, requireRestaurantAccess(), appFlow.holdOfflineCashForReview);
router.post('/:restaurantId/pos/sync/cash-corrections/preview', rejectImpersonated, requireRestaurantAccess(), appFlow.previewOfflineCashCorrection);
router.post('/:restaurantId/pos/sync/cash-corrections', rejectImpersonated, requireRestaurantAccess(), appFlow.confirmOfflineCashCorrection);
router.get('/:restaurantId/pos/sync/cash-corrections', rejectImpersonated, requireRestaurantAccess(), appFlow.listOfflineCashCorrections);
router.get('/:restaurantId/pos/sync/status', requireRestaurantAccess(), appFlow.getPosSyncStatus);
router.get('/:restaurantId/pos/sync/health', requireRestaurantAccess(), appFlow.getPosSyncStatus);
router.get('/:restaurantId/pos/customer-wallet', requireRestaurantAccess(), appFlow.lookupPosCustomerWallet);
router.get('/:restaurantId/pos/orders', requireRestaurantAccess(), appFlow.listPosOrders);
router.post('/:restaurantId/pos/orders', requireRestaurantAccess(), appFlow.createPosOrder);
router.post('/:restaurantId/pos/orders/create', requireRestaurantAccess(), appFlow.createPosOrder);
router.post('/:restaurantId/pos/tickets', requireRestaurantAccess(), appFlow.createPosOrder);
router.get('/:restaurantId/pos/held-tickets', requireRestaurantAccess(), appFlow.listHeldTickets);
router.get('/:restaurantId/pos/tickets/held', requireRestaurantAccess(), appFlow.listHeldTickets);
router.patch('/:restaurantId/pos/orders/:orderId/ticket', requireRestaurantAccess(), appFlow.updatePosTicket);
router.post('/:restaurantId/pos/orders/:orderId/hold', requireRestaurantAccess(), appFlow.holdPosOrder);
router.post('/:restaurantId/pos/orders/:orderId/reopen', requireRestaurantAccess(), appFlow.reopenPosOrder);
router.post('/:restaurantId/pos/orders/:orderId/void', requireRestaurantAccess(), appFlow.voidPosOrder);
router.post('/:restaurantId/pos/orders/:orderId/split', requireRestaurantAccess(), appFlow.splitPosOrder);
router.post('/:restaurantId/pos/orders/:orderId/merge', requireRestaurantAccess(), appFlow.mergePosOrders);
router.post('/:restaurantId/pos/orders/:orderId/payments', requireRestaurantAccess(), appFlow.recordPosPayment);
router.post('/:restaurantId/pos/orders/:orderId/payment', requireRestaurantAccess(), appFlow.recordPosPayment);
router.post('/:restaurantId/pos/orders/:orderId/refund', requireRestaurantAccess(), appFlow.refundPosOrder);
router.post('/:restaurantId/pos/orders/:orderId/refunds', requireRestaurantAccess(), appFlow.refundPosOrder);
router.post('/:restaurantId/pos/terminal/connection-token', requireRestaurantAccess(), appFlow.createPosTerminalConnectionToken);
router.put('/:restaurantId/locations/:locationId/terminal/offline-policy',requireRestaurantAccess(),strictLimiter,offlineTerminal.policy);
router.post('/:restaurantId/pos/orders/:orderId/offline-permit',requireRestaurantAccess(),strictLimiter,offlineTerminal.permit);
router.post('/:restaurantId/pos/offline-permits/:permitId/reconcile',requireRestaurantAccess(),strictLimiter,offlineTerminal.reconcile);
router.post('/:restaurantId/pos/offline-leases',requireRestaurantAccess(),strictLimiter,offlineTerminal.lease);
router.post('/:restaurantId/pos/offline-leases/:leaseId/close',requireRestaurantAccess(),strictLimiter,offlineTerminal.closeLease);
router.post('/:restaurantId/pos/offline-leases/:leaseId/payments',requireRestaurantAccess(),offlineTerminal.registerPayment);
router.get('/:restaurantId/pos/offline-card/open',requireRestaurantAccess(),offlineTerminal.openQueue);
router.post('/:restaurantId/pos/offline-card/:offlineId/resolve',requireRestaurantAccess(),strictLimiter,offlineTerminal.resolve);
router.post('/:restaurantId/pos/orders/:orderId/card-intents', requireRestaurantAccess(), appFlow.createPosCardIntent);
router.get('/:restaurantId/pos/payments/:paymentId', requireRestaurantAccess(), appFlow.getPosPaymentStatus);
router.post('/:restaurantId/pos/payments/:paymentId/capture', requireRestaurantAccess(), appFlow.capturePosCardPayment);
router.post('/:restaurantId/pos/payments/:paymentId/refund', requireRestaurantAccess(), appFlow.refundPosCardPayment);
router.post('/:restaurantId/pos/orders/:orderId/reprint-receipt', requireRestaurantAccess(), appFlow.reprintReceipt);
// Network receipt printer (ESC/POS) + cash drawer. F-05: prints are queued
// as restaurant_printer_jobs for paired in-store devices; the API server
// does not dial the printer (direct dial only behind
// RESTAURANT_SERVER_PRINTING_ENABLED=true). Printing never writes to
// order/payment tables, so it cannot alter order or payment state.
router.get('/:restaurantId/printer-settings', requireRestaurantAccess(), printer.getPrinterSettings);
router.put('/:restaurantId/printer-settings', requireRestaurantAccess(), printer.updatePrinterSettings);
router.post('/:restaurantId/printer-test', requireRestaurantAccess(), printer.printTestPage);
router.post('/:restaurantId/print-receipt', requireRestaurantAccess(), printer.printReceipt);
router.post('/:restaurantId/print-allergen-labels', requireRestaurantAccess(), printer.printAllergenLabels);
router.get('/:restaurantId/pos/shifts', requireRestaurantAccess(), appFlow.listShifts);
router.post('/:restaurantId/pos/shifts', requireRestaurantAccess(), appFlow.openShift);
router.post('/:restaurantId/pos/shifts/:shiftId/close', requireRestaurantAccess(), appFlow.closeShift);
router.get('/:restaurantId/pos/shifts/:shiftId/drawer-events', requireRestaurantAccess(), appFlow.listDrawerEvents);
router.post('/:restaurantId/pos/shifts/:shiftId/drawer-events', requireRestaurantAccess(), appFlow.recordDrawerEvent);
router.post('/:restaurantId/pos/staff-pins', requireRestaurantAccess(), appFlow.setStaffPin);
// Auth-audit item 10: staff PIN endpoints were the one staff-auth surface
// with no rate limiter, and assertPinNotLocked cannot scope attempts without
// a deviceId, so blind PIN guesses ran at request speed with no lockout.
// strictLimiter (10/hour per IP) plus staffPinAttemptLimiter (30/15min per
// restaurant+IP) bound the account-auth guessing path.
router.post('/:restaurantId/pos/staff-pins/validate', strictLimiter, staffPinAttemptLimiter, requireRestaurantAccess(), appFlow.validateStaffPin);
router.post('/:restaurantId/pos/staff-session', strictLimiter, staffPinAttemptLimiter, requireRestaurantAccess(), appFlow.createStaffSession);
router.get('/:restaurantId/pos/staff-session', requireRestaurantAccess(), appFlow.getStaffSession);
router.delete('/:restaurantId/pos/staff-session', requireRestaurantAccess(), appFlow.endStaffSession);
router.get('/:restaurantId/pos/receipt-events', requireRestaurantAccess(), pos.listReceiptEvents);
router.post('/:restaurantId/pos/receipt-events', requireRestaurantAccess(), pos.createReceiptEvent);

// Kitchen audit / item-level state
router.get('/:restaurantId/kitchen/stations', requireRestaurantAccess(), appFlow.listKitchenStations);
router.post('/:restaurantId/kitchen/stations', requireRestaurantAccess(), appFlow.upsertKitchenStation);
router.post('/:restaurantId/kitchen/station-routes', requireRestaurantAccess(), appFlow.routeMenuItemToStation);
router.post('/:restaurantId/kitchen/devices/:deviceId/feed-ack', requireRestaurantAccess(), appFlow.ackKitchenFeed);
router.post('/:restaurantId/kitchen/feed/ack', requireRestaurantAccess(), appFlow.ackKitchenFeed);
router.get('/:restaurantId/kitchen/events', requireRestaurantAccess(), appFlow.listKitchenEvents);
router.get('/:restaurantId/kitchen/audit-events', requireRestaurantAccess(), appFlow.listKitchenAuditEvents);
router.post('/:restaurantId/kitchen/events', requireRestaurantAccess(), appFlow.recordKitchenEvent);
router.post('/:restaurantId/kitchen/tickets/:orderId/ack', requireRestaurantAccess(), appFlow.ackKitchenTicket);
router.get('/:restaurantId/kitchen/printer-jobs', requireRestaurantAccess(), appFlow.listPrinterJobs);
router.post('/:restaurantId/kitchen/printer-jobs', requireRestaurantAccess(), appFlow.createPrinterJob);
router.post('/:restaurantId/kitchen/printer-jobs/:jobId/claim', requireRestaurantAccess(), appFlow.claimPrinterJob);
router.patch('/:restaurantId/kitchen/printer-jobs/:jobId', requireRestaurantAccess(), appFlow.updatePrinterJob);

// Runner / delivery operations (App 8). Phase 4 (D-2435): runner routes
// resolve the runner actor (member, or independent invitee with store
// opt-in); every other restaurant surface keeps the membership gate.
router.get('/:restaurantId/runner/dashboard', requireRunnerActorAccess(), runner.getDashboard);
router.get('/:restaurantId/runner/context', requireRunnerActorAccess(), runner.getRunnerContext);
router.patch('/:restaurantId/runner/presence', requireRunnerActorAccess(), runner.updateRunnerPresence);
router.get('/:restaurantId/runner/dispatch', requireRunnerActorAccess(), runner.getDispatchBoard);
router.post('/:restaurantId/runner/tasks/:taskId/decline/undo', requireRunnerActorAccess(), runner.undoDecline);
router.patch('/:restaurantId/runner/tasks/:taskId/issue-owner', requireRunnerActorAccess(), runner.assignIssueOwner);
router.get('/:restaurantId/runner/offers', requireRunnerActorAccess(), appFlow.listRunnerOffers);
router.post('/:restaurantId/runner/tasks', requireRunnerActorAccess(), runner.createTask);
router.post('/:restaurantId/runner/contact-rules', requireRunnerActorAccess(), runner.createContactRule);
router.patch('/:restaurantId/runner/tasks/:taskId/dispatch', requireRunnerActorAccess(), appFlow.updateRunnerDispatch);
router.post('/:restaurantId/runner/tasks/:taskId/assign', requireRunnerActorAccess(), appFlow.updateRunnerDispatch);
router.post('/:restaurantId/runner/tasks/:taskId/claim', requireRunnerActorAccess(), appFlow.claimRunnerTask);
router.post('/:restaurantId/runner/tasks/:taskId/decline', requireRunnerActorAccess(), appFlow.declineRunnerTask);
router.post('/:restaurantId/runner/tasks/:taskId/handoff', rejectImpersonated, requireRunnerActorAccess(), appFlow.completeRunnerHandoff);
// P2-4-F05: the handoff endpoint is intentionally API-only. The web runner
// page completes tasks via PATCH .../tasks/:taskId/status + POST .../proofs
// (same transition map, same proof allowlist, same order-completion
// side effects). This one-shot variant is retained for native and
// integration clients that need task completion, proof capture, and linked
// order completion in a single call.
router.post('/:restaurantId/runner/tasks/:taskId/location', requireRunnerActorAccess(), appFlow.logRunnerLocation);
router.post('/:restaurantId/runner/tasks/:taskId/settlements', rejectImpersonated, requireRunnerActorAccess(), appFlow.upsertRunnerSettlement);
router.post('/:restaurantId/runner/location', requireRunnerActorAccess(), appFlow.logRunnerLocation);
router.get('/:restaurantId/runner/settlements', requireRunnerActorAccess(), appFlow.listRunnerSettlements);
// P2-4-F05: the non-task-scoped settlement POST is intentionally API-only.
// The web runner page creates and mutates settlements through the
// task-scoped POST .../tasks/:taskId/settlements (TaskCard + SettlementsSection
// in RestaurantRunnerPage.jsx); this variant serves API/integration clients.
router.post('/:restaurantId/runner/settlements', rejectImpersonated, requireRunnerActorAccess(), appFlow.upsertRunnerSettlement);
router.patch('/:restaurantId/runner/tasks/:taskId/status', requireRunnerActorAccess(), runner.updateTaskStatus);
router.post('/:restaurantId/runner/tasks/:taskId/proofs', requireRunnerActorAccess(), runner.logProof);
router.post('/:restaurantId/runner/tasks/:taskId/issues', requireRunnerActorAccess(), runner.reportIssue);
router.post('/:restaurantId/runner/tasks/:taskId/payment-notes', rejectImpersonated, requireRunnerActorAccess(), runner.logPaymentNote);
// Runner Phase 2 (D-2356..D-2360): append-only cash ledger, proof
// ladder, dispute, correction, and paid reversal. Money/custody
// mutations reject impersonated sessions.
router.get('/:restaurantId/runner/ledger', requireRunnerActorAccess(), runner.getRunnerLedger);
router.post('/:restaurantId/runner/tasks/:taskId/proof-code', rejectImpersonated, requireRunnerActorAccess(), runner.issueProofCode);
router.post('/:restaurantId/runner/proofs/:proofId/dispute', rejectImpersonated, requireRunnerActorAccess(), runner.disputeRunnerProof);
router.post('/:restaurantId/runner/proofs/:proofId/dispute/resolve', rejectImpersonated, requireRunnerActorAccess(), runner.resolveRunnerProofDispute);
router.post('/:restaurantId/runner/settlements/:settlementId/corrections', rejectImpersonated, requireRunnerActorAccess(), runner.correctRunnerSettlement);
router.post('/:restaurantId/runner/settlements/:settlementId/reverse', rejectImpersonated, requireRunnerActorAccess(), runner.reverseRunnerSettlement);
// Runner Phase 3 offline (D-2337): signed custody event sync. Device
// enrollment, sync, revocation, and conflict acknowledgement are
// custody/manager actions, never impersonated sessions.
router.post('/:restaurantId/runner/offline/devices', rejectImpersonated, requireRunnerActorAccess(), runner.registerRunnerDevice);
router.delete('/:restaurantId/runner/offline/devices/:deviceId', rejectImpersonated, requireRunnerActorAccess(), runner.revokeRunnerDevice);
router.post('/:restaurantId/runner/offline/sync', rejectImpersonated, requireRunnerActorAccess(), runner.syncRunnerOfflineEvents);
router.get('/:restaurantId/runner/offline/conflicts', requireRunnerActorAccess(), runner.listRunnerOfflineConflicts);
router.post('/:restaurantId/runner/offline/conflicts/:eventId/acknowledge', rejectImpersonated, requireRunnerActorAccess(), runner.acknowledgeRunnerOfflineConflict);

module.exports = router;
