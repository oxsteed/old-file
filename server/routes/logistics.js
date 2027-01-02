'use strict';
/**
 * OxSteed Logistics — main router
 * Mounted at /api/logistics in server/index.js
 */
const router = require('express').Router();
const crypto = require('crypto');
const { positiveExactRefundUSD } = require('../utils/logisticsMoneyInput');
const { requireAuth } = require('../middleware/auth');
const upload = require('../middleware/logisticsUpload');
const validateFileUpload = require('../middleware/validateFileUpload');

const lanesCtrl     = require('../controllers/logisticsLanesController');
const sourcingCtrl  = require('../controllers/logisticsSourcingController');
const pooledCtrl    = require('../controllers/logisticsPooledOrdersController');
const poCtrl        = require('../controllers/logisticsPurchaseOrdersController');
const shipCtrl      = require('../controllers/logisticsShipmentsController');
const whCtrl        = require('../controllers/logisticsWarehouseController');
const recurringCtrl = require('../controllers/logisticsRecurringProcurementController');
const complianceCtrl= require('../controllers/logisticsComplianceController');
const financeCtrl   = require('../controllers/logisticsFinanceController');
const capabilitiesCtrl = require('../controllers/logisticsCapabilitiesController');
const paymentsCtrl  = require('../controllers/logisticsPaymentController');
const dashboardCountsCtrl = require('../controllers/logisticsDashboardCountsController');
const marketplaceCtrl = require('../controllers/logisticsMarketplaceReturnsRoutesController');
const requireLogisticsPayments = require('../middleware/requireLogisticsPayments');
const { requirePoMoneyReleasePolicy } = require('../middleware/logisticsProcurementGates');
const { requireLogisticsCapability, requireLaneAccess, requireCountryOnFile, requireDeliveryActor } = require('../middleware/requireLogisticsAccess');
// Capability gates. Each resolves the caller's server-derived capabilities
// (the same model served to the UI via GET /api/logistics/capabilities) and
// enforces them on mutations; admins / super_admins always pass. Effective
// permissions match the previous requireLogisticsRole gates.
const requireRequestsManage    = requireLogisticsCapability('requests.manage');
const requireOrdersCreate      = requireLogisticsCapability('orders.create');
const requireOrdersTransition  = requireLogisticsCapability('orders.transition');
const requireCampaignReview    = requireLogisticsCapability('campaigns.review');
const requireShipmentsCreate   = requireLogisticsCapability('shipments.create');
const requireShipmentsMilestones = requireLogisticsCapability('shipments.milestones');
const requireShipmentsManage   = requireLogisticsCapability('shipments.manage');
const requireWarehouseOps      = requireLogisticsCapability('warehouse.manage');
// Read-only warehouse visibility for buyers: any signed-in user may read
// their OWN allocations/deliveries; ownership is enforced per record in the
// controller/service layer. Writes stay behind requireWarehouseOps.
const requireWarehouseRead     = requireLogisticsCapability('warehouse.view');

function publicReference(prefix) {
  return `${prefix}-${new Date().getFullYear()}-${crypto.randomBytes(8).toString('hex').toUpperCase()}`;
}

// ─── Lanes (public read, admin write) ────────────────────────

router.get('/lanes',                   lanesCtrl.listLanes);
router.get('/lanes/:id',               lanesCtrl.getLane);
router.get('/lanes/:id/access-check',  lanesCtrl.checkAccess);
router.get('/trade-rules',             lanesCtrl.listTradeRules);

// ─── Capabilities (server-derived; feeds the permission-aware nav) ──

router.get('/capabilities',             requireAuth, capabilitiesCtrl.getCapabilities);

// ─── Supplier Products (public catalog) ──────────────────────

router.get('/suppliers',               sourcingCtrl.listSuppliers);
// Supplier bulk marketplace browse: approved listings from approved suppliers only.
router.get('/marketplace/listings',     requireAuth, marketplaceCtrl.listListings);
// Returns with restock disposition. Owner creates/cancels; custody steps are
// warehouse-operator work. No money moves: refund_pending only flags the case.
router.post('/returns',                 requireAuth, marketplaceCtrl.createReturn);
router.get('/returns',                  requireAuth, marketplaceCtrl.listReturns);
router.patch('/returns/:id/status',     requireAuth, marketplaceCtrl.transitionReturn);
router.patch('/returns/:id/custody',    requireAuth, requireWarehouseOps, marketplaceCtrl.transitionReturnOperator);
// Recurring route templates (merchant schedule; no dispatch or payment here).
router.post('/recurring-routes',        requireAuth, marketplaceCtrl.createRecurringRoute);
router.get('/recurring-routes',         requireAuth, marketplaceCtrl.listRecurringRoutes);
router.patch('/recurring-routes/:id/status', requireAuth, marketplaceCtrl.updateRecurringRouteStatus);
router.get('/products/:id',            sourcingCtrl.getSupplierProduct);

// ─── Sourcing Requests ────────────────────────────────────────

router.post('/requests',               requireAuth, sourcingCtrl.createRequest);
router.get('/requests',                requireAuth, sourcingCtrl.listRequests);
router.get('/requests/:id',            requireAuth, sourcingCtrl.getRequest);
router.patch('/requests/:id/status',   requireAuth, requireRequestsManage, sourcingCtrl.updateStatus);

// Quotes (operator / admin posts quotes against a request)
router.post('/requests/:requestId/quotes', requireAuth, requireRequestsManage, sourcingCtrl.createQuote);

// ─── Pooled Orders (campaigns) ───────────────────────────────

router.get('/campaigns',               pooledCtrl.listPooledOrders);
router.get('/campaigns/:id',           pooledCtrl.getPooledOrder);
router.post('/campaigns',              requireAuth, pooledCtrl.createPooledOrder);
router.post('/campaigns/:id/join',     requireAuth, pooledCtrl.joinPooledOrder);
router.get('/my-participation',        requireAuth, pooledCtrl.getMyParticipation);

// ─── Organizer-scoped campaigns (Phase 2 draft lifecycle) ──────
// The organizer's own campaigns including drafts. Drafts are never returned
// by the public /campaigns endpoint above.
router.get('/organizer/campaigns',     requireAuth, pooledCtrl.listOrganizerCampaigns);
// Draft edits (partial update; PATCH matches the recurring-programs update
// convention in this router). Ownership and approval-state guards live in
// the service; editing never changes the approval state.
router.patch('/campaigns/:id',        requireAuth, pooledCtrl.updatePooledOrder);
router.post('/campaigns/:id/rollover', requireAuth, pooledCtrl.rolloverCampaign);
// Draft submission and Operations review (approval state stays separate
// from the fulfillment status; every decision is recorded with history).
router.post('/campaigns/:id/submit',   requireAuth, pooledCtrl.submitForReview);
router.post('/campaigns/:id/withdraw', requireAuth, pooledCtrl.withdrawCampaign);
router.post('/campaigns/:id/review',   requireAuth, requireCampaignReview, pooledCtrl.reviewCampaign);
router.get('/campaigns/:id/approval-history', requireAuth, pooledCtrl.getApprovalHistory);
// Operations records supplier-placement approval (satisfies the locked →
// placed transition guard alongside deposit-funded quantity).
router.post('/campaigns/:id/placement-approval', requireAuth, requireCampaignReview, pooledCtrl.recordPlacementApproval);

// ─── Recurring Procurement Programs ──────────────────────────

router.get('/recurring-programs',               requireAuth, recurringCtrl.listPrograms);
router.get('/recurring-programs/:id',           requireAuth, recurringCtrl.getProgram);
router.post('/recurring-programs',              requireAuth, recurringCtrl.createProgram);
router.patch('/recurring-programs/:id',         requireAuth, recurringCtrl.updateProgram);
router.patch('/recurring-programs/:id/status',  requireAuth, recurringCtrl.updateProgramStatus);

// ─── Purchase Orders ──────────────────────────────────────────

router.get('/orders',                  requireAuth, poCtrl.listPurchaseOrders);
router.get('/orders/:id',              requireAuth, poCtrl.getPurchaseOrder);
router.post('/orders',                 requireAuth, requireOrdersCreate, poCtrl.createPurchaseOrder);
router.patch('/orders/:id/status',     requireAuth, requireOrdersTransition, requirePoMoneyReleasePolicy, poCtrl.transitionStatus);
router.post('/pricing/preview',        requireAuth, poCtrl.previewLandedCost);

// ─── Shipments ────────────────────────────────────────────────

router.get('/shipments',                requireAuth, shipCtrl.listShipments);
router.get('/shipments/:id',            requireAuth, shipCtrl.getShipment);
router.post('/shipments',               requireAuth, requireShipmentsCreate, shipCtrl.createShipment);
router.post('/shipments/:id/milestone', requireAuth, requireShipmentsMilestones, shipCtrl.addMilestone);
router.patch('/shipments/:id/tracking', requireAuth, requireShipmentsManage, shipCtrl.updateTracking);
router.post('/shipments/:id/documents', requireAuth, requireShipmentsManage, upload.single('file'), validateFileUpload, shipCtrl.uploadDocument);
// Review P3-6-F02: documents were write-only. Anyone who can view the
// shipment (buyer / organizer / participant / coordinator / admin, per
// getShipment) can download its documents via a short-lived signed URL.
router.get('/shipments/:id/documents/:docId/download', requireAuth, shipCtrl.downloadDocument);

// ─── Warehouses / Receiving / Allocations / Delivery ─────────

// Isolated local integration only. Never load trial schemas on the primary service.
if (['development','test'].includes(process.env.NODE_ENV) && process.env.OXSTEED_HUB_TRIAL==='true') {
  require('../staging/hub/router').mount(router,process.env);
}

// Operational entrepreneur workflows are separately gated and use the real
// app's scoped repositories and canonical payment ledger. The trial router
// above never serves these paths, nor can the two flags coexist.
const { requireHubOperations, hubOperationsEnabled } = require('../services/hubOperationsGate');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
router.use('/hub-operations', requireAuth, requireHubOperations, rejectImpersonated, require('./hubOperations')());
router.use('/hub-commerce', requireAuth, requireHubOperations, rejectImpersonated, require('./hubCommerce'));
router.use('/hub-finance', requireAuth, requireHubOperations, rejectImpersonated, require('./hubFinance'));
router.use('/hub-materials', requireAuth, requireHubOperations, rejectImpersonated, require('./hubMaterialProcurement'));
// For existing money obligations the feature pause may not strand disputes or refunds.
// Meter and deposit routers enforce the new-obligation flag at their own route boundary.
router.use('/hub-meter-invoices', requireAuth, rejectImpersonated, require('./hubMeterInvoice'));
router.use('/hub-deposits', requireAuth, rejectImpersonated, require('./hubRentalDeposits'));
router.use('/hub-quality', requireAuth, requireHubOperations, rejectImpersonated, require('./hubQualityDisposition')());
router.use('/hub-rework', requireAuth, requireHubOperations, rejectImpersonated, require('./hubRework')());
router.use('/hub-fees', requireAuth, requireHubOperations, rejectImpersonated, require('./hubMerchantFees'));
// The DockScheduling screen retains its established route only in operational
// mode. Test trial and real role-verified Dock mounts cannot coexist.
if (hubOperationsEnabled()) {
  router.use('/dock-scheduling', requireAuth, requireHubOperations, rejectImpersonated, require('./hubDockOperations')());
}

const { createWarehouseRuntime } = require('../services/warehouseRuntime');
const warehouseClientRuntime = createWarehouseRuntime('client');
const warehouseOperatorRuntime = createWarehouseRuntime('operator');
router.use('/warehouse-clients', requireAuth,
  require('./warehouseClient')(warehouseClientRuntime.pool, warehouseClientRuntime.guard));
router.use('/warehouse-custody', requireAuth,
  require('./warehouseCustody')(warehouseOperatorRuntime.pool, warehouseOperatorRuntime.guard));
router.get('/warehouses',                     requireAuth, whCtrl.listWarehouses);
router.get('/inventory-receipts',             requireAuth, requireWarehouseOps, whCtrl.listReceipts);
router.post('/inventory-receipts',            requireAuth, requireWarehouseOps, whCtrl.createReceipt);
router.post('/inventory-receipts/:id/receive',requireAuth, requireWarehouseOps, whCtrl.receiveInventory);
router.post('/inventory-receipts/:id/reconcile', requireAuth, requireWarehouseOps, whCtrl.reconcileReceipt);
router.get('/allocations',                    requireAuth, requireWarehouseRead, whCtrl.listAllocations);
router.get('/allocations/:id',               requireAuth, requireWarehouseRead, whCtrl.getAllocation);
router.post('/allocations',                   requireAuth, requireWarehouseOps, whCtrl.createAllocation);
router.post('/allocations/:id/release',       requireAuth, requireWarehouseOps, whCtrl.releaseAllocation);
router.get('/deliveries',                     requireAuth, requireWarehouseRead, whCtrl.listDeliveryOrders);
router.post('/deliveries',                    requireAuth, requireWarehouseOps, whCtrl.createDeliveryOrder);
router.get('/deliveries/:id',                 requireAuth, requireWarehouseRead, whCtrl.getDeliveryOrder);
router.patch('/deliveries/:id/status',        requireAuth, requireDeliveryActor(), whCtrl.updateDeliveryStatus);
router.use('/procurement-courier-reconciliation',requireAuth,rejectImpersonated,require('./procurementCourierReconciliation'));

// ─── Dashboard counts ──────────────────────────────────────────
// Lightweight authoritative counters for the workspace dashboards; see
// server/controllers/logisticsDashboardCountsController.js for the
// visibility rules. Additive and backward compatible: existing list
// endpoints keep their shape; /allocations, /deliveries and
// /inventory-receipts additionally return `total`.
router.get('/dashboard/counts', requireAuth, dashboardCountsCtrl.getDashboardCounts);
router.get('/dashboard/warehouse-counts', requireAuth, requireWarehouseOps, dashboardCountsCtrl.getWarehouseDashboardCounts);


// ─── Claims ───────────────────────────────────────────────────

router.post('/claims', requireAuth, async (req, res, next) => {
  try {
    const pool = require('../db');
    const { claim_type, description, purchase_order_id, shipment_id, pooled_order_id, claimed_amount_usd } = req.body;
    const referenceIds = [purchase_order_id, shipment_id, pooled_order_id].filter(
      value => value !== undefined && value !== null && String(value).trim() !== ''
    );
    const claimedAmount = claimed_amount_usd === undefined || claimed_amount_usd === null || claimed_amount_usd === ''
      ? null
      : Number(claimed_amount_usd);
    if (!claim_type || !description || !referenceIds.length
      || (claimedAmount !== null && (!Number.isFinite(claimedAmount) || claimedAmount <= 0))) {
      return next(new (require('../utils/appError'))('claim_type and description required', 400, 'validation_failed'));
    }

    if (purchase_order_id !== undefined && purchase_order_id !== null) {
      const result = await pool.query(
        `SELECT 1 FROM purchase_orders po
         WHERE po.id = $1 AND (po.buyer_user_id = $2 OR EXISTS (
           SELECT 1 FROM pooled_order_participants pp
           WHERE pp.pooled_order_id = po.pooled_order_id AND pp.user_id = $2
         ))`,
        [purchase_order_id, req.user.id]
      );
      if (!result.rows.length) return next(new (require('../utils/appError'))('Purchase order not found', 404, 'not_found'));
    }
    if (shipment_id !== undefined && shipment_id !== null) {
      const result = await pool.query(
        `SELECT 1 FROM shipment_records sr
         LEFT JOIN purchase_orders po ON po.id = sr.purchase_order_id
         WHERE sr.id = $1 AND (
           po.buyer_user_id = $2
           OR EXISTS (SELECT 1 FROM pooled_order_participants pp WHERE pp.pooled_order_id = COALESCE(sr.pooled_order_id, po.pooled_order_id) AND pp.user_id = $2)
         )`,
        [shipment_id, req.user.id]
      );
      if (!result.rows.length) return next(new (require('../utils/appError'))('Shipment not found', 404, 'not_found'));
    }
    if (pooled_order_id !== undefined && pooled_order_id !== null) {
      const result = await pool.query(
        `SELECT 1 FROM pooled_orders po
         WHERE po.id = $1 AND (po.organizer_user_id = $2 OR EXISTS (
           SELECT 1 FROM pooled_order_participants pp
           WHERE pp.pooled_order_id = po.id AND pp.user_id = $2
         ))`,
        [pooled_order_id, req.user.id]
      );
      if (!result.rows.length) return next(new (require('../utils/appError'))('Pooled order not found', 404, 'not_found'));
    }
    const reference = publicReference('CLM');
    const result = await pool.query(
      `INSERT INTO logistics_claims (reference,claim_type,purchase_order_id,shipment_id,pooled_order_id,claimant_user_id,description,claimed_amount_usd)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [reference,claim_type,purchase_order_id,shipment_id,pooled_order_id,req.user.id,description,claimedAmount]
    );
    res.status(201).json({ success: true, data: result.rows[0] });
  } catch (err) { next(err); }
});

router.get('/claims', requireAuth, async (req, res, next) => {
  try {
    const pool = require('../db');
    const result = await pool.query(
      `SELECT * FROM logistics_claims WHERE claimant_user_id = $1 ORDER BY created_at DESC`,
      [req.user.id]
    );
    res.json({ success: true, data: result.rows });
  } catch (err) { next(err); }
});

router.post('/refund-cases', requireAuth, async (req, res, next) => {
  try {
    const pool = require('../db');
    const { claim_id, purchase_order_id, pooled_order_id, participant_id, refund_reason, requested_amount_usd, notes } = req.body;
    const referenceIds = [claim_id, purchase_order_id, pooled_order_id, participant_id].filter(
      value => value !== undefined && value !== null && String(value).trim() !== ''
    );
    const amount = positiveExactRefundUSD(requested_amount_usd);
    if (!refund_reason || !referenceIds.length) {
      return next(new (require('../utils/appError'))('refund_reason and requested_amount_usd required', 400, 'validation_failed'));
    }

    // A refund case must be tied to an object the requester can actually access.
    if (claim_id !== undefined && claim_id !== null) {
      const result = await pool.query(
        'SELECT 1 FROM logistics_claims WHERE id = $1 AND claimant_user_id = $2',
        [claim_id, req.user.id]
      );
      if (!result.rows.length) return next(new (require('../utils/appError'))('Claim not found', 404, 'not_found'));
    }
    if (purchase_order_id !== undefined && purchase_order_id !== null) {
      const result = await pool.query(
        `SELECT 1 FROM purchase_orders po
         WHERE po.id = $1 AND (po.buyer_user_id = $2 OR EXISTS (
           SELECT 1 FROM pooled_order_participants pp
           WHERE pp.pooled_order_id = po.pooled_order_id AND pp.user_id = $2
         ))`,
        [purchase_order_id, req.user.id]
      );
      if (!result.rows.length) return next(new (require('../utils/appError'))('Purchase order not found', 404, 'not_found'));
    }
    if (pooled_order_id !== undefined && pooled_order_id !== null) {
      const result = await pool.query(
        `SELECT 1 FROM pooled_orders po
         WHERE po.id = $1 AND (po.organizer_user_id = $2 OR EXISTS (
           SELECT 1 FROM pooled_order_participants pp
           WHERE pp.pooled_order_id = po.id AND pp.user_id = $2
         ))`,
        [pooled_order_id, req.user.id]
      );
      if (!result.rows.length) return next(new (require('../utils/appError'))('Pooled order not found', 404, 'not_found'));
    }
    if (participant_id !== undefined && participant_id !== null) {
      const result = await pool.query(
        'SELECT 1 FROM pooled_order_participants WHERE id = $1 AND user_id = $2',
        [participant_id, req.user.id]
      );
      if (!result.rows.length) return next(new (require('../utils/appError'))('Participation not found', 404, 'not_found'));
    }
    const reference = publicReference('RFC');
    const result = await pool.query(
      `INSERT INTO logistics_refund_cases
         (reference,claim_id,purchase_order_id,pooled_order_id,participant_id,user_id,refund_reason,requested_amount_usd,notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       RETURNING *`,
      [reference, claim_id, purchase_order_id, pooled_order_id, participant_id, req.user.id, refund_reason, amount, notes]
    );
    res.status(201).json({ success: true, data: result.rows[0] });
  } catch (err) { next(err); }
});

// ─── Compliance / Restrictions ───────────────────────────────

router.get('/compliance/access',        requireAuth, complianceCtrl.evaluateAccess);
router.get('/compliance/restrictions',  requireAuth, complianceCtrl.getRestrictionsForUser);
router.get('/compliance/review-queue',  requireAuth, complianceCtrl.listReviewQueue);
router.post('/compliance/approve-po/:id', requireAuth, complianceCtrl.approveRestrictedPO);
router.get('/compliance/shipments/:id/docs', requireAuth, complianceCtrl.getShipmentDocChecklist);

// ─── Finance / Profitability ─────────────────────────────────

router.get('/finance/my-schedule',         requireAuth, financeCtrl.getMyPaymentSchedule);
router.get('/finance/po/:id/breakdown',    requireAuth, financeCtrl.getPoLandedCostBreakdown);
router.get('/finance/profitability',       requireAuth, financeCtrl.getProfitabilitySummary);

router.get('/refund-cases', requireAuth, async (req, res, next) => {
  try {
    const pool = require('../db');
    const result = await pool.query(
      `SELECT rc.*, c.reference AS claim_reference
       FROM logistics_refund_cases rc
       LEFT JOIN logistics_claims c ON c.id = rc.claim_id
       WHERE rc.user_id = $1
       ORDER BY rc.created_at DESC`,
      [req.user.id]
    );
    res.json({ success: true, data: result.rows });
  } catch (err) { next(err); }
});

// ─── Checkout / Payments (Phase 3) ──────────────────────────
// New payment automation is gated on LOGISTICS_PAYMENTS_ENABLED (default
// off): every route below answers 503 while disabled. Existing read
// endpoints above are unaffected.

router.post('/checkout/attempt',                    requireAuth, requireLogisticsPayments, requireCountryOnFile(), paymentsCtrl.createAttempt);
router.get('/checkout/attempt/:id',                  requireAuth, requireLogisticsPayments, paymentsCtrl.getAttempt);
router.get('/checkout/reconciliation',               requireAuth, requireLogisticsPayments, paymentsCtrl.listReconciliation);
router.patch('/checkout/reconciliation/:id',         requireAuth, requireLogisticsPayments, paymentsCtrl.resolveReconciliation);
router.post('/checkout/reconciliation/sweep',        requireAuth, requireLogisticsPayments, paymentsCtrl.sweepStuck);

// ─── Checkout context / quotes / payment history (Phase 3) ───
// Same LOGISTICS_PAYMENTS_ENABLED gate: quote lifecycle and checkout
// context are payment automation and stay disabled until merchant
// configuration and reconciliation checks pass.
router.get('/finance/checkout-context',              requireAuth, requireLogisticsPayments, paymentsCtrl.getCheckoutContext);
router.post('/finance/quotes',                       requireAuth, requireLogisticsPayments, paymentsCtrl.createQuote);
router.post('/finance/quotes/:id/publish',            requireAuth, requireLogisticsPayments, paymentsCtrl.publishQuote);
router.post('/finance/quotes/:id/accept',             requireAuth, requireLogisticsPayments, paymentsCtrl.acceptQuote);
router.get('/finance/payment-history',               requireAuth, requireLogisticsPayments, paymentsCtrl.getPaymentHistory);

router.get('/checkout/exceptions',requireAuth,requireLogisticsPayments,paymentsCtrl.listExceptions);
router.post('/checkout/exceptions/:id/resolve',requireAuth,requireLogisticsPayments,paymentsCtrl.resolveException);
router.get('/finance/quotes',requireAuth,requireLogisticsPayments,paymentsCtrl.listStaffQuotes);
router.post('/checkout/attempt/:id/cancel',requireAuth,requireLogisticsPayments,paymentsCtrl.cancelAttempt);
module.exports = router;
