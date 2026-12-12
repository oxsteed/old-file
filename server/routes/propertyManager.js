'use strict';
// Group 7 (items 301-350): property manager console. Mounted at
// /api/businesses (business-scoped) and /api/me/property (owner/occupant).
// Owner/manager members administer; other members act only through an
// active property assignment, re-checked in the service on every call.
const express = require('express');
const { authenticate } = require('../middleware/auth');
const requireBusinessAccess = require('../middleware/requireBusinessAccess');
const requirePermission = require('../middleware/requirePermission');
const { requireFinanceRead, FINANCE_READ_CODES } = require('../middleware/requireBusinessFinance');
const permissionsService = require('../services/permissionsService');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const portfolio = require('../services/propertyManager/portfolioService');
const work = require('../services/propertyManager/workService');
const upkeep = require('../services/propertyManager/upkeepService');

const h = fn => async (req, res, next) => { res.set('Cache-Control', 'no-store'); try { const out = await fn(req, res); if (!res.headersSent) res.status(req.method === 'POST' && req.created ? 201 : 200).json(out); } catch (e) { next(e); } };
const member = [authenticate, requireBusinessAccess({ minRole: 'employee' })];
const memberW = [authenticate, rejectImpersonated, requireBusinessAccess({ minRole: 'employee' })];
const admin = [authenticate, requireBusinessAccess({ minRole: 'manager' })];
const adminW = [authenticate, rejectImpersonated, requireBusinessAccess({ minRole: 'manager' })];
// BT-1: route-layer permission gates ride on the shared member/admin
// spreads; perm(code) appends the gate after business access.
const perm = (code) => [requirePermission(code)];
const B = req => req.business.id; const U = req => req.user.id; const R = req => req.businessRole;
const made = fn => async (req, res) => { req.created = true; return fn(req, res); };
// B-6 / F-A6 (G7 slice 3): caller finance state for service-side finance
// strips (portfolio/profile/export). Derived only from the resolved
// permission set requireBusinessAccess attached, never from the query
// string; owners hold every code. Fail closed when permissions are absent.
const hasFinanceRead = req => req.businessRole === 'owner'
  || (!!req.permissions && permissionsService.hasAny(req.permissions, FINANCE_READ_CODES));

const router = express.Router();
const P = '/:businessId/properties';
// 301-305 portfolio
router.get(`${P}`, ...member, ...perm('business.view'), h(req => portfolio.portfolio(B(req), U(req), R(req), { archived: req.query.archived === '1', hasFinanceRead: hasFinanceRead(req) })));
router.get(`${P}/mine`, ...member, ...perm('business.view'), h(req => portfolio.mine(B(req), U(req))));
router.post(`${P}`, ...adminW, ...perm('business.edit_profile'), h(made(req => portfolio.createProperty(B(req), U(req), req.body, R(req)))));
router.get(`${P}/p/:propertyId`, ...member, ...perm('business.view'), h(req => portfolio.profile(B(req), req.params.propertyId, U(req), R(req), { ...req.query, hasFinanceRead: hasFinanceRead(req) })));
router.patch(`${P}/p/:propertyId`, ...adminW, ...perm('business.edit_profile'), h(req => portfolio.updateProperty(B(req), req.params.propertyId, req.body, U(req), R(req))));
router.post(`${P}/p/:propertyId/archive`, ...adminW, ...perm('business.edit_profile'), h(req => portfolio.archive(B(req), req.params.propertyId, U(req), req.body)));
router.post(`${P}/p/:propertyId/restore`, ...adminW, ...perm('business.edit_profile'), h(req => portfolio.restore(B(req), req.params.propertyId)));
router.post(`${P}/p/:propertyId/reinstate-assignments`, ...adminW, ...perm('business.edit_profile'), h(req => portfolio.reinstateAssignments(B(req), req.params.propertyId, U(req))));
router.delete(`${P}/p/:propertyId`, ...adminW, ...perm('business.edit_profile'), h(req => portfolio.deleteProperty(B(req), req.params.propertyId)));
router.post(`${P}/p/:propertyId/units`, ...adminW, ...perm('business.edit_profile'), h(made(req => portfolio.addUnit(B(req), req.params.propertyId, req.body))));
router.post(`${P}/p/:propertyId/common-areas`, ...adminW, ...perm('business.edit_profile'), h(made(req => portfolio.addArea(B(req), req.params.propertyId, req.body))));
router.delete(`${P}/common-areas/:areaId`, ...adminW, ...perm('business.edit_profile'), h(req => portfolio.archiveArea(B(req), req.params.areaId)));
// 306-310 delegation
router.post(`${P}/p/:propertyId/assignments`, ...adminW, ...perm('jobs.assign'), h(made(req => portfolio.assign(B(req), req.params.propertyId, U(req), req.body))));
router.delete(`${P}/assignments/:assignmentId`, ...adminW, ...perm('jobs.assign'), h(req => portfolio.endAssignment(B(req), req.params.assignmentId, U(req))));
router.get(`${P}/access-review`, ...admin, ...perm('business.view'), h(req => portfolio.accessReview(B(req))));
router.post(`${P}/assignments/:assignmentId/review`, ...adminW, ...perm('jobs.assign'), h(req => portfolio.reviewAssignment(B(req), req.params.assignmentId, U(req), req.body)));
// 314 duplicates, 316-320 approvals / quotes / vendors / work orders.
// F-A6 (G7 slice 3): quote amounts and work-order NTE/invoiced figures are
// finance data, so both reads need finance read like costs; the vendor
// directory (contacts, licence, notes) is admin-only, not any employee.
router.get(`${P}/requests/:requestId/duplicates`, ...member, ...perm('business.view'), h(req => work.duplicates(B(req), req.params.requestId, U(req), R(req))));
router.post(`${P}/requests/:requestId/duplicate`, ...memberW, ...perm('jobs.change_status'), h(req => work.linkDuplicate(B(req), req.params.requestId, U(req), R(req), req.body)));
router.post(`${P}/requests/:requestId/approval`, ...adminW, ...perm('jobs.assign'), h(req => work.requestApproval(B(req), req.params.requestId, U(req), R(req), req.body)));
router.get(`${P}/requests/:requestId/quotes`, ...admin, requireFinanceRead(), ...perm('business.view'), h(req => work.quotes(B(req), req.params.requestId, U(req), R(req))));
router.post(`${P}/requests/:requestId/quotes`, ...adminW, ...perm('quotes.create'), h(made(req => work.addQuote(B(req), req.params.requestId, U(req), R(req), req.body))));
router.post(`${P}/quotes/:quoteId/select`, ...adminW, ...perm('jobs.assign'), h(req => work.selectQuote(B(req), req.params.quoteId, U(req))));
router.get(`${P}/vendors`, ...admin, ...perm('business.view'), h(req => work.vendors(B(req), req.query)));
router.post(`${P}/vendors`, ...adminW, ...perm('business.edit_profile'), h(made(req => work.createVendor(B(req), U(req), req.body))));
router.patch(`${P}/vendors/:vendorId`, ...adminW, ...perm('business.edit_profile'), h(req => work.updateVendor(B(req), req.params.vendorId, req.body)));
router.get(`${P}/work-orders`, ...admin, requireFinanceRead(), ...perm('business.view'), h(req => work.workOrders(B(req), req.query)));
router.post(`${P}/requests/:requestId/work-orders`, ...adminW, ...perm('jobs.assign'), h(made(req => work.issueWorkOrder(B(req), req.params.requestId, U(req), R(req), req.body))));
router.post(`${P}/work-orders/:workOrderId/close`, ...adminW, ...perm('jobs.change_status'), h(req => work.closeWorkOrder(B(req), req.params.workOrderId, U(req), req.body)));
// 321-325 entry + keys
router.get(`${P}/requests/:requestId/entry`, ...member, ...perm('business.view'), h(req => work.getEntry(B(req), req.params.requestId, U(req), R(req))));
router.put(`${P}/requests/:requestId/entry`, ...memberW, ...perm('jobs.change_status'), h(req => work.saveEntry(B(req), req.params.requestId, U(req), R(req), req.body)));
router.post(`${P}/requests/:requestId/entry/notify`, ...memberW, ...perm('messages.reply'), h(req => work.notifyOccupant(B(req), req.params.requestId, U(req), R(req))));
router.get(`${P}/p/:propertyId/keys`, ...member, ...perm('business.view'), h(req => work.keys(B(req), req.params.propertyId, U(req), R(req))));
router.post(`${P}/p/:propertyId/keys`, ...adminW, ...perm('business.edit_profile'), h(made(req => work.addKey(B(req), req.params.propertyId, req.body))));
for (const action of ['check_out', 'return', 'lost']) router.post(`${P}/keys/:keyId/${action.replace('_', '-')}`, ...memberW, ...perm('jobs.change_status'), h(req => work.keyAction(B(req), req.params.keyId, U(req), R(req), action, req.body)));
// 326-330 prevention
router.get(`${P}/calendar`, ...member, ...perm(['calendar.view_all', 'calendar.view_self']), h(req => upkeep.calendar(B(req), U(req), R(req), req.query)));
router.post(`${P}/p/:propertyId/schedules`, ...adminW, ...perm('calendar.manage_all'), h(made(req => upkeep.createSchedule(B(req), req.params.propertyId, U(req), req.body))));
router.patch(`${P}/schedules/:scheduleId`, ...adminW, ...perm('calendar.manage_all'), h(req => upkeep.updateSchedule(B(req), req.params.scheduleId, U(req), R(req), req.body)));
router.post(`${P}/schedules/:scheduleId/done`, ...memberW, ...perm('jobs.change_status'), h(req => upkeep.completeSchedule(B(req), req.params.scheduleId, U(req), R(req), req.body)));
router.post(`${P}/schedules/:scheduleId/book`, ...memberW, ...perm('jobs.change_status'), h(req => upkeep.bookOccurrence(B(req), req.params.scheduleId, U(req), R(req))));
router.get(`${P}/alerts`, ...member, ...perm('business.view'), h(req => upkeep.alerts(B(req), U(req), R(req))));
router.post(`${P}/alerts/notify`, ...adminW, ...perm('business.edit_profile'), h(req => upkeep.alerts(B(req), U(req), R(req), { notifyNow: true })));
// 341 emergency triage: open emergency/urgent requests, emergencies first.
router.get(`${P}/emergencies`, ...member, ...perm('business.view'), h(req => upkeep.emergencies(B(req), U(req), R(req))));
// D-515: manager re-alerts one already-alerted SLA breach (never auto).
router.post(`${P}/requests/:requestId/re-alert`, ...adminW, ...perm('business.edit_profile'), h(req => upkeep.realertSlaBreach(B(req), req.params.requestId, U(req), R(req))));
// 331-335 turnover
router.get(`${P}/turnovers`, ...member, ...perm('business.view'), h(req => upkeep.turnoverBoard(B(req), U(req), R(req))));
router.post(`${P}/p/:propertyId/turnovers`, ...adminW, ...perm('business.edit_profile'), h(made(req => upkeep.startTurnover(B(req), req.params.propertyId, U(req), req.body))));
router.post(`${P}/turnovers/:turnoverId/steps/:step`, ...memberW, ...perm('jobs.change_status'), h(req => upkeep.updateStep(B(req), req.params.turnoverId, req.params.step, U(req), R(req), req.body)));
router.post(`${P}/turnovers/:turnoverId/close`, ...adminW, ...perm('jobs.change_status'), h(req => upkeep.closeTurnover(B(req), req.params.turnoverId, U(req), R(req), req.body)));
// 336-340 costs
// G6-R42 (D-1822): spend figures are finance data; the totals and the
// per-unit breakdown need finance read, not just business view. The
// alerts POST stays ungated: it returns only counts, no spend figures.
router.get(`${P}/costs`, ...admin, requireFinanceRead(), ...perm('business.view'), h(req => upkeep.costs(B(req), req.query)));
router.post(`${P}/costs/alerts`, ...adminW, ...perm('business.edit_profile'), h(req => upkeep.budgetAlerts(B(req), req.query)));
router.get(`${P}/p/:propertyId/unit-spend`, ...admin, requireFinanceRead(), ...perm('business.view'), h(req => upkeep.unitSpend(B(req), req.params.propertyId, U(req), R(req), req.query)));
// 340 reserve ledger (G6-R29, D-1818, D-1853): admin + finance read, like
// costs (B-6: the earlier comment claimed this gate; it was not wired).
router.get(`${P}/p/:propertyId/reserve`, ...admin, requireFinanceRead(), ...perm('business.view'), h(req => upkeep.reserveMovements(B(req), req.params.propertyId, U(req), R(req))));
router.post(`${P}/p/:propertyId/reserve`, ...adminW, requireFinanceRead(), ...perm('business.edit_profile'), h(made(req => upkeep.addReserveMovement(B(req), req.params.propertyId, U(req), req.body))));
router.get(`${P}/invoices`, ...admin, ...perm('invoices.view'), h(req => upkeep.invoices(B(req), req.query, U(req), R(req))));
router.post(`${P}/invoices`, ...adminW, ...perm('invoices.create'), h(made(req => upkeep.addInvoice(B(req), U(req), req.body))));
router.post(`${P}/invoices/:invoiceId/decision`, ...adminW, ...perm('invoices.create'), h(req => upkeep.decideInvoice(B(req), req.params.invoiceId, U(req), req.body)));
// 341-345 incidents
router.post(`${P}/requests/:requestId/emergency`, ...memberW, ...perm('jobs.change_status'), h(req => work.routeEmergency(B(req), req.params.requestId, U(req), R(req))));
router.get(`${P}/p/:propertyId/incidents`, ...member, ...perm('business.view'), h(req => work.incidents(B(req), req.params.propertyId, U(req), R(req))));
router.post(`${P}/p/:propertyId/incidents`, ...memberW, ...perm('jobs.change_status'), h(made(req => work.createIncident(B(req), req.params.propertyId, U(req), R(req), req.body))));
router.patch(`${P}/incidents/:incidentId`, ...memberW, ...perm('jobs.change_status'), h(req => work.updateIncident(B(req), req.params.incidentId, U(req), R(req), req.body)));
router.post(`${P}/incidents/:incidentId/evidence`, ...memberW, ...perm('jobs.change_status'), h(req => work.addEvidence(B(req), req.params.incidentId, U(req), R(req), req.body)));
router.get(`${P}/incidents/:incidentId/case`, ...member, ...perm('business.view'), h(req => work.caseFolder(B(req), req.params.incidentId, U(req), R(req))));
router.post(`${P}/incidents/:incidentId/share`, ...adminW, ...perm('business.edit_profile'), h(req => work.shareWithOwner(B(req), req.params.incidentId, U(req), R(req))));
// 346-350 transfer
router.get(`${P}/export`, ...admin, requireFinanceRead(), ...perm('business.view'), async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  try {
    const out = await portfolio.portfolioExport(B(req), { ...req.query, userId: U(req), canReadFinance: hasFinanceRead(req) });
    if (out.contentType === 'text/csv') {
      res.set('Content-Disposition', `attachment; filename="${out.filename}"`).type('text/csv').send(out.body);
    } else res.status(200).json(out.body);
  } catch (e) { next(e); }
});
router.get(`${P}/p/:propertyId/handover`, ...admin, requireFinanceRead(), ...perm('business.view'), h(req => portfolio.handoverExport(B(req), req.params.propertyId, { userId: U(req), canReadFinance: hasFinanceRead(req) })));
router.post(`${P}/p/:propertyId/transfer`, ...adminW, ...perm('business.edit_profile'), h(req => portfolio.transferProperty(B(req), req.params.propertyId, U(req), req.body)));
router.post(`${P}/p/:propertyId/reassign`, ...adminW, ...perm('jobs.assign'), h(req => portfolio.reassign(B(req), req.params.propertyId, U(req), req.body)));
router.post(`${P}/p/:propertyId/notify-occupants`, ...adminW, ...perm('messages.reply'), h(req => portfolio.notifyOccupants(B(req), req.params.propertyId, U(req))));
router.post(`${P}/p/:propertyId/revoke`, ...adminW, ...perm('business.edit_profile'), h(req => portfolio.revokeAccess(B(req), req.params.propertyId, U(req), req.body)));

// Property owner (317, 345) and occupant (323) surfaces; scoped to req.user.
const meRouter = express.Router();
meRouter.get('/approvals', authenticate, h(req => work.approvalInbox(U(req))));
meRouter.get('/approvals/:requestId/events', authenticate, h(req => work.approvalEvents(U(req), req.params.requestId)));
meRouter.post('/approvals/:requestId', authenticate, rejectImpersonated, h(req => work.decideApproval(U(req), req.params.requestId, req.body)));
meRouter.get('/incidents', authenticate, h(req => work.ownerIncidents(U(req))));
meRouter.get('/entry/:requestId', authenticate, h(req => work.occupantEntry(U(req), req.params.requestId)));
meRouter.post('/entry/:requestId/window', authenticate, rejectImpersonated, h(req => work.selectWindow(U(req), req.params.requestId, req.body)));

module.exports = { router, meRouter };
