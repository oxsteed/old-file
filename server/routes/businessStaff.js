const express = require('express');
const router = express.Router();
const { requireAuth } = require('../middleware/auth');
const requireBusinessAccess = require('../middleware/requireBusinessAccess');
const requirePermission = require('../middleware/requirePermission');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const ctrl = require('../controllers/businessStaffScheduleController');

router.get('/:businessId/staff/locations', requireAuth, requireBusinessAccess({ minRole: 'any' }), requirePermission(['calendar.view_all','calendar.view_self']), ctrl.listStaffLocations);
router.get   ('/:businessId/staff/shifts',               requireAuth, requireBusinessAccess({ minRole: 'any' }), requirePermission(['calendar.view_all', 'calendar.view_self']),     ctrl.listShifts);
router.post  ('/:businessId/staff/shifts',               requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requirePermission('calendar.manage_all'), ctrl.createShift);
router.put   ('/:businessId/staff/shifts/:shiftId',      requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requirePermission('calendar.manage_all'), ctrl.updateShift);
router.delete('/:businessId/staff/shifts/:shiftId',      requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requirePermission('calendar.manage_all'), ctrl.deleteShift);
// S-04: schedule publishing — drafts go live and notify assigned staff.
router.post  ('/:businessId/staff/shifts/publish',       requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requirePermission('calendar.manage_all'), ctrl.publishShifts);
// S-20: native labor-law jurisdiction rules per location.
router.get   ('/:businessId/staff/labor-jurisdiction',    requireAuth, requireBusinessAccess({ minRole: 'any' }), requirePermission('business.view'),     ctrl.getLaborJurisdiction);
router.put   ('/:businessId/staff/labor-jurisdiction',    requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requirePermission('settings.general'), ctrl.setLaborJurisdiction);
// Portal Phase 5: franchise rule-pack rollout report (manager, read-only).
router.get   ('/:businessId/staff/labor-jurisdiction/rollout', requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('payroll.view'), ctrl.getLaborJurisdictionRollout);
router.get   ('/:businessId/staff/members/:userId/labor-profile', requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('payroll.view'), ctrl.getLaborProfile);
router.put   ('/:businessId/staff/members/:userId/labor-profile', requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requirePermission('payroll.view'), ctrl.setLaborProfile);
router.get   ('/:businessId/staff/schedule-changes',      requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission(['calendar.view_all', 'calendar.view_self']), ctrl.listScheduleChanges);
// S-04: time-off / PTO requests.
router.get   ('/:businessId/staff/time-off',             requireAuth, requireBusinessAccess({ minRole: 'any' }), requirePermission('calendar.view_self'),     ctrl.listTimeOffRequests);
router.post  ('/:businessId/staff/time-off',             requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'any' }), requirePermission('calendar.manage_self'),     ctrl.createTimeOffRequest);
router.post  ('/:businessId/staff/time-off/:requestId/decide', requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requirePermission('calendar.manage_all'), ctrl.decideTimeOffRequest);
router.post  ('/:businessId/staff/time-off/:requestId/cancel', requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'any' }), requirePermission('calendar.manage_self'),     ctrl.cancelTimeOffRequest);
// Phase 4 Track B: PTO balances + accrual (manager-set policies,
// manager-triggered grants; balances shown to the employee too).
router.get   ('/:businessId/staff/time-off/balances',    requireAuth, requireBusinessAccess({ minRole: 'any' }), requirePermission('calendar.view_self'),     ctrl.listTimeOffBalances);
router.put   ('/:businessId/staff/members/:userId/time-off-policy', requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requirePermission('calendar.manage_all'), ctrl.setTimeOffPolicy);
router.post  ('/:businessId/staff/time-off/accrue',      requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requirePermission('calendar.manage_all'), ctrl.grantTimeOffAccrual);
// Phase 4 Track B: copy-week, shift templates, scheduled-cost forecast.
router.post  ('/:businessId/staff/shifts/copy-week',     requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requirePermission('calendar.manage_all'), ctrl.copyWeek);
router.get   ('/:businessId/staff/shift-templates',      requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission(['calendar.view_all', 'calendar.view_self']), ctrl.listShiftTemplates);
router.post  ('/:businessId/staff/shift-templates',      requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requirePermission('calendar.manage_all'), ctrl.saveShiftTemplate);
router.post  ('/:businessId/staff/shift-templates/:templateId/apply', requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requirePermission('calendar.manage_all'), ctrl.applyShiftTemplate);
router.delete('/:businessId/staff/shift-templates/:templateId', requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requirePermission('calendar.manage_all'), ctrl.deleteShiftTemplate);
router.get   ('/:businessId/staff/shifts/forecast',      requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission(['calendar.view_all', 'calendar.view_self']), ctrl.getScheduleForecast);
router.get   ('/:businessId/staff/availability',          requireAuth, requireBusinessAccess({ minRole: 'any' }), requirePermission('calendar.view_self'),     ctrl.listAvailability);
router.put   ('/:businessId/staff/availability',          requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'any' }), requirePermission('calendar.manage_self'),     ctrl.replaceAvailability);
router.get   ('/:businessId/staff/swap-targets',         requireAuth, requireBusinessAccess({ minRole: 'any' }), requirePermission('calendar.view_self'),     ctrl.listSwapTargets);
router.get   ('/:businessId/staff/shift-swaps',           requireAuth, requireBusinessAccess({ minRole: 'any' }), requirePermission('calendar.view_self'),     ctrl.listShiftSwapRequests);
router.post  ('/:businessId/staff/shifts/:shiftId/swap-requests', requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'any' }), requirePermission('calendar.manage_self'), ctrl.createShiftSwapRequest);
// Phase 3 Track C: the named target accepts or declines before a
// manager can approve. Only the target may call this endpoint.
router.post  ('/:businessId/staff/shift-swaps/:requestId/respond', requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'any' }), requirePermission('calendar.manage_self'), ctrl.respondShiftSwapRequest);
router.post  ('/:businessId/staff/shift-swaps/:requestId/approve', requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requirePermission('calendar.manage_all'), ctrl.approveShiftSwapRequest);
router.post  ('/:businessId/staff/shift-swaps/:requestId/reject', requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requirePermission('calendar.manage_all'), ctrl.rejectShiftSwapRequest);

router.get   ('/:businessId/staff/time-entries',         requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('calendar.view_all'), ctrl.listTimeEntries);
router.post  ('/:businessId/staff/time-entries',         requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requirePermission('calendar.manage_all'), ctrl.createManualTimeEntry);
router.get   ('/:businessId/staff/time-entries/mine',    requireAuth, requireBusinessAccess({ minRole: 'any' }), requirePermission('calendar.view_self'),     ctrl.listMyTimeEntries);
router.post  ('/:businessId/staff/clock-in',             requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'any' }), requirePermission('calendar.manage_self'),     ctrl.clockIn);
router.post  ('/:businessId/staff/clock-out/:entryId',   requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'any' }), requirePermission('calendar.manage_self'),     ctrl.clockOut);
router.post  ('/:businessId/staff/time-entries/:entryId/break', requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'any' }), requirePermission('calendar.manage_self'),     ctrl.punchBreak);
// Phase 7 (gap 17): file or correct a break attestation after clock-out.
router.post  ('/:businessId/staff/time-entries/:entryId/break-attestation', requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'any' }), requirePermission('calendar.manage_self'), ctrl.recordBreakAttestation);
router.patch ('/:businessId/staff/time-entries/:entryId',       requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requirePermission('calendar.manage_all'), ctrl.editTimeEntry);
router.post  ('/:businessId/staff/time-entries/:entryId/void',  requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requirePermission('calendar.manage_all'), ctrl.voidTimeEntry);
// Phase 2: close-of-day check for forgotten punches (manager runs the
// same sweep the nightly job runs) and the employee punch-correction
// flow (request -> manager approve/reject; nothing changes while pending).
router.post  ('/:businessId/staff/time-entries/close-stale',   requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requirePermission('calendar.manage_all'), ctrl.closeStaleTimeEntries);
// Portal Phase 2 offline clock (D-2345..D-2348): signed punch queue.
// Device registration/sync are own-punch actions (manage_self);
// conflicts read own for employees, all for managers (controller
// scopes); acknowledgement is manager-only in the controller.
router.post  ('/:businessId/staff/offline-punch/devices', requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'any' }), requirePermission('calendar.manage_self'), ctrl.registerOfflinePunchDevice);
router.delete('/:businessId/staff/offline-punch/devices/:deviceId', requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'any' }), requirePermission('calendar.manage_self'), ctrl.revokeOfflinePunchDevice);
router.post  ('/:businessId/staff/offline-punch/sync',    requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'any' }), requirePermission('calendar.manage_self'), ctrl.syncOfflinePunches);
router.get   ('/:businessId/staff/offline-punch/conflicts', requireAuth, requireBusinessAccess({ minRole: 'any' }), requirePermission('calendar.view_self'), ctrl.listOfflinePunchConflicts);
router.post  ('/:businessId/staff/offline-punch/conflicts/:eventId/acknowledge', requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requirePermission('calendar.manage_all'), ctrl.acknowledgeOfflinePunchConflict);
// Portal Phase 1 shift ledger (D-2385..D-2388): own timeline for
// employees, store-scoped timeline/export/dispute queue for managers
// (controller scopes), dispute open is own-event only.
router.get   ('/:businessId/staff/shift-ledger/mine',    requireAuth, requireBusinessAccess({ minRole: 'any' }), requirePermission('calendar.view_self'),     ctrl.listMyShiftLedger);
router.get   ('/:businessId/staff/shift-ledger',         requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('calendar.view_all'), ctrl.listShiftLedger);
router.get   ('/:businessId/staff/shift-ledger/export',  requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('payroll.view'),      ctrl.exportShiftLedger);
router.post  ('/:businessId/staff/shift-ledger/:eventId/disputes', requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'any' }), requirePermission('calendar.manage_self'), ctrl.createShiftLedgerDispute);
router.get   ('/:businessId/staff/shift-ledger-disputes', requireAuth, requireBusinessAccess({ minRole: 'any' }), requirePermission('calendar.view_self'),     ctrl.listShiftLedgerDisputes);
router.post  ('/:businessId/staff/shift-ledger-disputes/:disputeId/resolve', requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requirePermission('calendar.manage_all'), ctrl.resolveShiftLedgerDispute);
router.post  ('/:businessId/staff/time-entries/:entryId/corrections', requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'any' }), requirePermission('calendar.manage_self'), ctrl.requestTimeEntryCorrection);
router.get   ('/:businessId/staff/time-entry-corrections',     requireAuth, requireBusinessAccess({ minRole: 'manager' }), requirePermission('calendar.view_all'), ctrl.listTimeEntryCorrections);
router.get   ('/:businessId/staff/time-entry-corrections/mine', requireAuth, requireBusinessAccess({ minRole: 'any' }), requirePermission('calendar.view_self'), ctrl.listMyTimeEntryCorrections);
router.post  ('/:businessId/staff/time-entry-corrections/:correctionId/decide', requireAuth, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' }), requirePermission('calendar.manage_all'), ctrl.decideTimeEntryCorrection);

module.exports = router;
