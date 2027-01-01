'use strict';
const router=require('express').Router();
const pool=require('../db');
const {withTransaction}=require('../utils/transaction');
const {requireAuth}=require('../middleware/auth');
const {rejectImpersonated}=require('../middleware/rejectImpersonated');
const {requireCountryOnFile,requireLogisticsCapability}=require('../middleware/requireLogisticsAccess');
const {authenticatedLimiter,paymentsLimiter,strictLimiter}=require('../middleware/rateLimiter');
const verify=require('../middleware/requireEmailVerified'),terms=require('../middleware/requireTermsAcceptance');
const restriction=require('../middleware/checkRestrictions')('checkout');
const {requireHubOperations}=require('../services/hubOperationsGate');
const service=require('../services/hubMaterialProcurementService');
router.use(requireAuth,requireHubOperations,rejectImpersonated);
const supplier=require('../services/hubSupplierMaterialService');
function generalized(fn){return async(req,res,next)=>{try{res.json({data:await withTransaction(pool,db=>fn(db,{custodyId:req.params.custodyId,sourceId:req.params.sourceId,user:req.user,mode:req.query.mode,businessId:req.query.businessId,body:req.body,requestIp:req.ip}),'hub_supplier_material')});}catch(e){if(['23514','23505','23503'].includes(e?.code))return res.status(409).json({code:'hub_supplier_conflict'});next(e);}};}
router.get('/supplier/inbox',authenticatedLimiter,generalized(supplier.supplierList));
router.post('/supplier/:sourceId/attest',verify,terms,strictLimiter,generalized(supplier.attest));
router.use(requireCountryOnFile(),requireLogisticsCapability('warehouse.view'),authenticatedLimiter);
function haiti(req,res,next){if(req.buyerCountry!=='HT')return res.status(404).json({code:'hub_material_scope'});return next();}
function handle(fn){return async(req,res,next)=>{
  try{const data=await withTransaction(pool,db=>fn(db,{custodyId:req.params.custodyId,actorUserId:req.user.id,mode:req.query.mode,body:req.body}),'hub_material');return res.json({data});}
  catch(e){if(e?.code==='23514'||e?.code==='23505'||e?.code==='23503')return res.status(409).json({code:'hub_material_conflict'});return next(e);}
};}
router.get('/:custodyId/supplier-sources',haiti,generalized(supplier.list));
router.post('/:custodyId/supplier-candidates',haiti,strictLimiter,generalized(supplier.candidates));
router.post('/:custodyId/supplier-propose',haiti,verify,terms,strictLimiter,generalized(supplier.propose));
router.post('/:custodyId/supplier/:sourceId/quote',haiti,strictLimiter,generalized(supplier.quotePreview));
router.post('/:custodyId/procurement-pricing-preview',haiti,strictLimiter,generalized(supplier.pricingPreview));
router.post('/:custodyId/supplier/:sourceId/pricing-preview',haiti,strictLimiter,generalized(supplier.pricingPreview));
router.post('/:custodyId/supplier/:sourceId/live-quote',haiti,verify,terms,restriction,paymentsLimiter,async(req,res,next)=>{
 try{
  const args={custodyId:req.params.custodyId,sourceId:req.params.sourceId,user:req.user};
  const requestId=req.body?.requestId;
  if(typeof requestId!=='string'||!/^[-a-f0-9]{36}$/i.test(requestId))return res.status(400).json({code:'hub_supplier_input'});
  const scope=await withTransaction(pool,db=>supplier.quoteScope(db,args),'hub_supplier_quote_scope');
  const {createLiveRateCurrencyQuote}=require('../services/oxsteedCreditCurrencyConversionService');
  const quote=await createLiveRateCurrencyQuote({sourceCurrency:'HTG',targetCurrency:'USD',exactTargetMinorUnits:scope.targetMinor,
   customerId:req.user.id,actorUserId:req.user.id,reason:'Supplier material invoice exact quote',
   idempotencyKey:'hub-supplier-quote:'+scope.sourceId+':'+requestId,requestIp:req.ip});
  const data=await withTransaction(pool,db=>supplier.quotePreview(db,{...args,body:{quoteId:String(quote.quote.id)}}),'hub_supplier_quote_preview');
  return res.json({data});
 }catch(e){next(e);}
});

router.post('/:custodyId/supplier/:sourceId/fund',haiti,verify,terms,restriction,paymentsLimiter,generalized(supplier.fund));
router.post('/:custodyId/supplier/:sourceId/allocate',haiti,requireLogisticsCapability('warehouse.manage'),strictLimiter,generalized(supplier.allocate));
router.get('/:custodyId/sources',haiti,handle(service.sourceList));
router.get('/:custodyId/eligible-orders',haiti,handle(service.eligibleOrders));
router.post('/:custodyId/bind',haiti,handle(service.bindSource));
router.post('/:custodyId/allocate',haiti,handle(service.allocateReceipt));
module.exports=router;
