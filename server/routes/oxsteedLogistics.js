'use strict';
// OxSteed Logistics parcel API (approved spec 2026-12-15, section 17).
// Mounted at /api/parcels. Station plus person is the address;
// drivers never carry cash, so no route accepts a cash mode.
// Public tracking returns status and custody timeline only.
const router = require('express').Router();
const { authenticate } = require('../middleware/auth');
const { requireAdmin, requirePermission } = require('../middleware/adminAuth');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const { strictLimiter, authenticatedLimiter } = require('../middleware/rateLimiter');
const logistics = require('../services/oxsteedLogisticsService');
const claimOutcome = require('../services/parcelClaimOutcomeGuard');
const mail = require('../services/oxsteedMailService');
const {AppError}=require('../middleware/errorHandler');
const mailInternational=require('./oxsteedMailInternational');


const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const uid = (req) => req.user && req.user.id;
const isAdmin = (req) => Boolean(req.user
  && ['admin', 'super_admin'].includes(req.user.role));
router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

router.get('/track/:trackingCode', strictLimiter, wrap(async (req, res) =>
  res.json(await logistics.trackPublic({ trackingCode: req.params.trackingCode }))));

// Carrier events are signed, timestamp-bounded and replay-fenced by the
// dedicated adapter, not by a customer session. No carrier event can
// create a funded parcel or change canonical delivery state.
router.use('/mail/international/webhooks', strictLimiter, mailInternational.webhookRouter);
router.use(authenticate);
router.use(authenticatedLimiter);
router.use('/mail/capabilities', require('./oxsteedMailCapabilities'));
router.use('/mail/delivery', require('./oxsteedMailDelivery'));
router.use('/mail/station', require('./oxsteedMailStation'));
router.use('/mail/assisted', require('./oxsteedMailAssisted'));
router.use('/mail/business', require('./oxsteedMailBusiness'));
router.use('/mail/international', mailInternational);
router.use('/mail/digital', require('./oxsteedMailDigital'));


router.get('/mail/box',rejectImpersonated,wrap(async(req,res)=>res.json(await mail.getMine(uid(req)))));
router.put('/mail/box',rejectImpersonated,strictLimiter,wrap(async(req,res)=>res.json(await mail.saveMine({
  userId:uid(req),stationId:req.body?.stationId,revision:req.body?.revision
}))));
router.get('/stations', wrap(async (req, res) =>
  res.json(await logistics.listStations({ countryCode: req.query.country }))));
router.post('/quote', (req,res,next)=>req.body?.mailBoxCode!=null?rejectImpersonated(req,res,()=>strictLimiter(req,res,next)):next(), wrap(async (req, res) =>
  res.json({ quote: await logistics.quote(req.body || {}, uid(req)) })));
router.post('/shipments', rejectImpersonated, wrap(async (req, res) => {
  const input=req.body||{};
  const key=input.idempotencyKey||req.get('Idempotency-Key');
  // Internal business/partner workflows call the canonical service only
  // after their own approved, scoped intent; a public body cannot forge
  // that authority or seize its reserved idempotency namespace.
  if((typeof key==='string'&&(key.startsWith('mail-forward:')||key.startsWith('mail-business-')))
    || input.businessMailItemId!=null || input.mailForwardManifestId!=null)
    throw new AppError('Use the authorized Mail workflow','mail_internal_intent_required',403);
  return res.status(201).json(await logistics.createShipment({...input,senderUserId:uid(req),idempotencyKey:key}));
}));
router.get('/shipments/mine', wrap(async (req, res) =>
  res.json(await logistics.listMine({ userId: uid(req), mailRole:req.query.mailRole??null, cursor:req.query.cursor??null }))));
router.get('/shipments/:id', wrap(async (req, res) =>
  res.json(await logistics.getShipment({
    shipmentId: req.params.id, userId: uid(req), isAdmin: isAdmin(req),
  }))));
const action = (path, fn) => router.post(path, rejectImpersonated, wrap(async (req, res) =>
  res.json(await fn({
    ...(req.body || {}), shipmentId: req.params.id,
    userId: uid(req), isAdmin: isAdmin(req),
  }))));
action('/shipments/:id/recipient-consent', logistics.recipientConsent);
action('/shipments/:id/sender-consent', logistics.senderConsent);
router.post('/shipments/:id/pickup-code', rejectImpersonated, strictLimiter,
  wrap(async (req, res) => res.json(await logistics.issuePickupCode({
    shipmentId: req.params.id, userId: uid(req),
  }))));
action('/shipments/:id/intake', logistics.intake);
action('/shipments/:id/driver-accept', logistics.driverAccept);
router.post('/shipments/:id/mail-release-driver', rejectImpersonated, strictLimiter, wrap(async(req,res)=>
  res.json(await logistics.releaseMailDriver({shipmentId:req.params.id,userId:uid(req),expectedAssignment:req.body?.expectedAssignment,confirmSplit:req.body?.confirmSplit,expectedLinehaulMinor:req.body?.expectedLinehaulMinor,expectedLastMileMinor:req.body?.expectedLastMileMinor}))));
action('/shipments/:id/arrive', logistics.arriveDest);
action('/shipments/:id/out-for-delivery', logistics.outForDelivery);
action('/shipments/:id/confirm-handoff', logistics.confirmHandoff);
action('/shipments/:id/exception', logistics.markException);
action('/shipments/:id/resume-exception', logistics.resumeException);
action('/shipments/:id/return', logistics.returnShipment);
action('/shipments/:id/deliver', logistics.deliver);
action('/shipments/:id/pay-storage', logistics.payStorageFee);
action('/shipments/:id/cancel', logistics.cancel);
router.post('/shipments/:id/claims', rejectImpersonated, wrap(async (req, res) =>
  res.status(201).json(await logistics.openClaim({
    ...(req.body || {}), shipmentId: req.params.id, userId: uid(req),
  }))));

router.post('/driver/register', rejectImpersonated, wrap(async (req, res) =>
  res.json(await logistics.registerDriver({
    ...(req.body || {}), userId: uid(req),
    idempotencyKey: (req.body && req.body.idempotencyKey)
      || req.get('Idempotency-Key') || null,
  }))));
router.get('/driver/offers', wrap(async (req, res) =>
  res.json(await logistics.driverOffers({ userId: uid(req) }))));

const admin = [requireAdmin, requirePermission('manage_operations')];
router.get('/admin/overview', ...admin, wrap(async (req, res) =>
  res.json(await logistics.adminOverview())));
router.put('/admin/config', ...admin, rejectImpersonated, wrap(async (req, res) => {
  // Price/holding edits require the existing super-admin pricing review
  // workflow. Operational switches and unrelated custody configuration
  // continue through their established path.
  if (Object.hasOwn(require('../pricing/mailRateFields').SHARED, req.body?.key)) {
    return res.status(409).json({code:'mail_pricing_review_required',action:'pricing_admin_mail_rates'});
  }
  return res.json({ config: await logistics.setConfig({
    key: req.body?.key, value: req.body?.value, actorUserId: uid(req),
  }) });
}));
router.post('/admin/shipments/:id/confirm-prepaid', ...admin, rejectImpersonated,
  wrap(async (req, res) => res.json(await logistics.confirmPrepaidFunding({
    shipmentId: req.params.id, adminUserId: uid(req),
    partnerReference: req.body.partnerReference,
    amountMinor: req.body.amountMinor,
  }))));
router.post('/admin/shipments/:id/resolve-escrow', ...admin, rejectImpersonated,
  wrap(async (req, res) => res.json(await logistics.resolveEscrow({
    shipmentId: req.params.id, adminUserId: uid(req),
    note: req.body && req.body.note,
  }))));
router.post('/admin/claims/:id/decide', ...admin, rejectImpersonated, wrap(async (req, res) => {
  if (claimOutcome.enabled() && typeof req.body?.approve !== 'boolean') {
    throw new AppError('Select an explicit claim decision', 400, 'parcel_claim_decision_invalid');
  }
  return res.json(await logistics.decideClaim({
    claimId: req.params.id, adminUserId: uid(req),
    approve: Boolean(req.body.approve), note: req.body.note,
    attribution: req.body.attribution || null,
  }));
}));

module.exports = router;
