'use strict';
const router = require('express').Router();
const db = require('../db');
const registry = require('../pricing/pricingRegistry');
const service = require('../pricing/pricingService');
const { authenticate } = require('../middleware/auth');
const { requireSuperAdmin } = require('../middleware/adminAuth');
const { generalLimiter, strictLimiter } = require('../middleware/rateLimiter');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const { issueAdminActionStepup, requireAdminActionStepup } = require('../middleware/adminActionStepup');

function fail(res, err) {
  const status = err.code === 'pricing_two_admin_required' ? 403
    : ['pricing_schedule_conflict','pricing_scope_charge_parity_pending'].includes(err.code) ? 409
    : err.code === 'pricing_registry_unavailable' ? 503
    : /missing|not_draft|no_rollback/.test(err.code || '') ? 404 : 400;
  return res.status(status).json({ error: err.message, code: err.code || 'pricing_error' });
}

// Public registry: exact published rates, invite-only and unpriced
// channels omitted, only rules effective right now.
router.get('/', generalLimiter, async (req, res) => {
  try {
    const rules = await service.loadRules(db);
    res.json(registry.publicRegistry(rules));
  } catch (err) { fail(res, err); }
});

// Public calculator quote. No snapshot: a preview is not a transaction.
router.post('/quote', generalLimiter, async (req, res) => {
  try {
    const { channel, amountMinor, currency, country, paymentMethod } = req.body || {};
    res.json(await service.quoteWithDb(db, { channel, amountMinor, currency, country, paymentMethod }));
  } catch (err) { fail(res, err); }
});

// Checkout preview is the same quote engine, named for checkout callers.
router.post('/checkout-preview', generalLimiter, async (req, res) => {
  try {
    const { channel, amountMinor, currency, country, paymentMethod } = req.body || {};
    res.json(await service.quoteWithDb(db, { channel, amountMinor, currency, country, paymentMethod }));
  } catch (err) { fail(res, err); }
});

const SNAPSHOT_SUBJECT_TYPES = new Set([
  'booking', 'order', 'food_order', 'retail_order', 'verification',
  'station_transaction', 'consulting_session', 'delivery', 'qr_payment',
]);

// Immutable snapshot for a real subject. Authenticated, rate-limited,
// subject type allowlisted, quote always recomputed server-side so a
// client cannot snapshot a price OxSteed never quoted.
router.post('/quotes', authenticate, strictLimiter, rejectImpersonated, async (req, res) => {
  try {
    const { channel, amountMinor, currency, country, paymentMethod, subjectType, subjectId } = req.body || {};
    if (!SNAPSHOT_SUBJECT_TYPES.has(subjectType) || !subjectId || String(subjectId).length > 128) {
      return res.status(400).json({ error: 'A valid subjectType and subjectId are required', code: 'pricing_invalid_subject' });
    }
    const quote = await service.quoteWithDb(db, { channel, amountMinor, currency, country, paymentMethod });
    const row = await service.snapshotQuote(db, {
      quote, subjectType, subjectId: String(subjectId), createdBy: req.user && req.user.id,
    });
    return res.status(201).json({ id: row.id, quote });
  } catch (err) { return fail(res, err); }
});

// Admin registry: draft, two-admin approval, rollback draft, audit,
// impact. Mutations carry the same bar as fee_config changes: super
// admin, no impersonation, fresh fee_config_update step-up, plus a
// second admin approver for activation.
router.get('/admin/rules', requireSuperAdmin, rejectImpersonated, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const status = ['active', 'draft', 'superseded'].includes(req.query.status)
      ? req.query.status : null;
    res.json({ rules: await service.loadRules(db, { status }) });
  } catch (err) { fail(res, err); }
});
router.post('/admin/stepup-challenges', requireSuperAdmin, strictLimiter, rejectImpersonated,
  issueAdminActionStepup('fee_config_update'));
// Warehouse contract terms remain private to the authorized site reviewers.
const warehouseRates=require('../pricing/warehouseRates');
const ratePath='/admin/warehouse-rates/:custodyId';
const rateHandler=fn=>async(req,res,next)=>{
  res.set('Cache-Control','private, no-store');
  try{
    const body=req.body&&typeof req.body==='object'&&!Array.isArray(req.body)
      ? Object.fromEntries(Object.entries(req.body).filter(([k])=>!['stepupChallengeId','stepupCode','stepup_challenge_id','stepup_code'].includes(k))) : req.body;
    const data=await fn(db,req.user.id,req.params.custodyId,body,req.params.id);
    return res.status(data.replay===false?201:200).json({data});
  }catch(err){
    if(err.constraint==='wms_client_denied')return res.status(403).json({code:'wms_permission'});
    if(['23503','23514','23505'].includes(err.code))return res.status(409).json({code:'wms_conflict'});
    if(['42P01','42703','42883'].includes(err.code))return res.status(503).json({code:'wms_pending'});
    return next(err);
  }
};
router.get('/admin/warehouse-rates/sites',requireSuperAdmin,rejectImpersonated,rateHandler(warehouseRates.sites));
router.get(ratePath,requireSuperAdmin,rejectImpersonated,rateHandler(warehouseRates.list));
router.post(ratePath+'/drafts',requireSuperAdmin,strictLimiter,rejectImpersonated,
  requireAdminActionStepup('fee_config_update'),rateHandler(warehouseRates.draft));
router.post(ratePath+'/drafts/:id/approve',requireSuperAdmin,strictLimiter,rejectImpersonated,
  requireAdminActionStepup('fee_config_update'),rateHandler(warehouseRates.approve));

// Mail pricing reviews use the canonical parcel config release fence. HTG
// pilot drafts are never read as live charges. Strip only the four step-up
// transport fields after verification, leaving all other validation strict.
const mailRates=require('../pricing/mailRates');
const mailRatePath='/admin/mail-rates';
const pricingReviewHandler=(fn,mutation=false)=>async(req,res,next)=>{

  res.set('Cache-Control','private, no-store');
  try{
    const body=req.body&&typeof req.body==='object'&&!Array.isArray(req.body)
      ? Object.fromEntries(Object.entries(req.body).filter(([k])=>!['stepupChallengeId','stepupCode','stepup_challenge_id','stepup_code'].includes(k))) : req.body;
    const data=await fn(db,req.user.id,body,req.params.id);
    return res.status(mutation&&data.replay===false?201:200).json({data});
  }catch(err){return next(err);}
};
router.get(mailRatePath,requireSuperAdmin,rejectImpersonated,pricingReviewHandler(mailRates.list));
router.post(mailRatePath+'/drafts',requireSuperAdmin,strictLimiter,rejectImpersonated,
  requireAdminActionStepup('fee_config_update'),pricingReviewHandler(mailRates.draft,true));
router.post(mailRatePath+'/drafts/:id/approve',requireSuperAdmin,strictLimiter,rejectImpersonated,
  requireAdminActionStepup('fee_config_update'),pricingReviewHandler(mailRates.approve,true));

// The Haiti pilot worksheet is explicitly planning-only. None of these
// rows is consumed by a customer quote, payment, or canonical fee writer.
const pilotPlans=require('../pricing/pilotPlans');
const pilotPath='/admin/pilot-plans';
router.get(pilotPath,requireSuperAdmin,rejectImpersonated,pricingReviewHandler(pilotPlans.list));
router.post(pilotPath+'/drafts',requireSuperAdmin,strictLimiter,rejectImpersonated,
  requireAdminActionStepup('fee_config_update'),pricingReviewHandler(pilotPlans.draft,true));
router.post(pilotPath+'/drafts/:id/approve',requireSuperAdmin,strictLimiter,rejectImpersonated,
  requireAdminActionStepup('fee_config_update'),pricingReviewHandler(pilotPlans.approve,true));

// The operational book uses the same authenticated and step-up guarded review transport.
const operationalPricing=require('../pricing/operationalPolicies');
const operationalPath='/admin/operational-policies';
router.get(operationalPath,requireSuperAdmin,rejectImpersonated,pricingReviewHandler(operationalPricing.list));
router.post(operationalPath+'/preview',requireSuperAdmin,strictLimiter,rejectImpersonated,pricingReviewHandler(operationalPricing.preview));
router.post(operationalPath+'/drafts',requireSuperAdmin,strictLimiter,rejectImpersonated,
  requireAdminActionStepup('fee_config_update'),pricingReviewHandler(operationalPricing.draft,true));
router.post(operationalPath+'/drafts/:id/approve',requireSuperAdmin,strictLimiter,rejectImpersonated,
  requireAdminActionStepup('fee_config_update'),pricingReviewHandler(operationalPricing.approve,true));


router.post('/admin/drafts', requireSuperAdmin, strictLimiter, rejectImpersonated,
  requireAdminActionStepup('fee_config_update'), async (req, res) => {
    try {
      const { channel, changes, effectiveFrom } = req.body || {};
      const draft = await service.createDraft(db, {
        channel, changes, effectiveFrom, createdBy: req.user && req.user.id,
      });
      const impact = service.impactPreview({
        currentRules: await service.loadRules(db), draftRule: draft,
      });
      res.status(201).json({ draft, impact });
    } catch (err) { fail(res, err); }
  });
router.post('/admin/drafts/:id/approve', requireSuperAdmin, strictLimiter, rejectImpersonated,
  requireAdminActionStepup('fee_config_update'), async (req, res) => {
    try {
      res.json({ rule: await service.approveDraft(db, {
        ruleId: req.params.id, approvedBy: req.user && req.user.id,
      }) });
    } catch (err) { fail(res, err); }
  });
router.post('/admin/rollback', requireSuperAdmin, strictLimiter, rejectImpersonated,
  requireAdminActionStepup('fee_config_update'), async (req, res) => {
    try {
      const { channel, country, currency } = req.body || {};
      res.status(201).json({ draft: await service.rollback(db, {
        channel, country: country || null, currency: currency || null,
        actorId: req.user && req.user.id,
      }) });
    } catch (err) { fail(res, err); }
  });
router.get('/admin/audit', requireSuperAdmin, rejectImpersonated, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  try {
    const { rows } = await db.query(
      'SELECT * FROM pricing_rule_audit ORDER BY created_at DESC LIMIT 100');
    res.json({ audit: rows });
  } catch {
    // Never render a false-empty audit log for a money registry.
    res.status(503).json({ error: 'Pricing audit log is unavailable', code: 'pricing_audit_unavailable' });
  }
});

module.exports = router;
