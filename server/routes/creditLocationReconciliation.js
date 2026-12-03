'use strict';

// Group 13 Slice 4h (686-690): the participant/HQ door of the location
// reconciliation surface. User-authenticated behind requireRestaurantAccess:
// an owner/member reads every location of their own restaurant and no
// other restaurant's. Mounted at
// /api/restaurants/:restaurantId/credit-reconciliation.
//
// The admin reconciliation workspace is untouched and stays admin-only
// (D-354). No money moves on any of these routes.

const router = require('express').Router({ mergeParams: true });
const { authenticate } = require('../middleware/auth');
const { requireRestaurantAccess } = require('../middleware/scopeGates');
const { creditExportLimiter } = require('../middleware/rateLimiter');
const controller = require('../controllers/creditLocationReconciliationController');

// RC-5: reconciliation shows cash-out and card activity across a restaurant's
// locations, so the user door is for owners and managers (and audited
// platform admins), not every member who can open the restaurant.
function requireReconciliationRole(req, res, next) {
  if (req.scope?.restaurantViaPlatformAdmin) return next();
  if (['owner', 'manager'].includes(req.restaurantRole)) return next();
  return res.status(403).json({
    error: 'Only the owner or a manager can use Credit reconciliation',
    code: 'reconciliation_role_required',
  });
}

router.use(authenticate, requireRestaurantAccess(), requireReconciliationRole);

// 686: the HQ location picker — every location of the caller's own restaurant.
// 686: the per-location reconciliation summary.
router.get('/locations', controller.userListLocations);
router.get('/summary', controller.userGetSummary);
// 687/688: the location's exceptions, with matched adjustments and
// annotations attached.
router.get('/exceptions', controller.userListExceptions);
router.get('/exceptions/:exceptionId/annotations', controller.userListAnnotations);
// 688: annotate an open/acknowledged exception.
router.post('/exceptions/:exceptionId/annotations', controller.userAddAnnotation);
// 689: the per-location period-close review (read), and recording the
// review (write). Neither approves a settlement.
router.get('/period-close', controller.userGetPeriodClose);
router.post('/period-close', controller.userRecordPeriodClose);
// 690: the authorized reconciliation export (CSV, same columns as the
// summary), server-enforced to the caller's location.
router.get('/export.csv', controller.userExportCsv);
// 709: the derived reconciliation checklist (open -> matched -> closed).
router.get('/checklist', controller.userGetChecklist);
// 710: the closeout evidence package (ZIP over the already-posted
// records), re-authorized on every download.
router.post('/closeout-package', creditExportLimiter, controller.userDownloadCloseoutPackage);

module.exports = router;
module.exports.requireReconciliationRole = requireReconciliationRole;
