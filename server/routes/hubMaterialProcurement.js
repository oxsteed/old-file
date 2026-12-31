'use strict';
const router=require('express').Router();
const pool=require('../db');
const {withTransaction}=require('../utils/transaction');
const {requireAuth}=require('../middleware/auth');
const {rejectImpersonated}=require('../middleware/rejectImpersonated');
const {requireCountryOnFile,requireLogisticsCapability}=require('../middleware/requireLogisticsAccess');
const {authenticatedLimiter}=require('../middleware/rateLimiter');
const {requireHubOperations}=require('../services/hubOperationsGate');
const service=require('../services/hubMaterialProcurementService');
router.use(requireAuth,requireHubOperations,rejectImpersonated,requireCountryOnFile(),requireLogisticsCapability('warehouse.view'),authenticatedLimiter);
function haiti(req,res,next){if(req.buyerCountry!=='HT')return res.status(404).json({code:'hub_material_scope'});return next();}
function handle(fn){return async(req,res,next)=>{
  try{const data=await withTransaction(pool,db=>fn(db,{custodyId:req.params.custodyId,actorUserId:req.user.id,mode:req.query.mode,body:req.body}),'hub_material');return res.json({data});}
  catch(e){if(e?.code==='23514'||e?.code==='23505'||e?.code==='23503')return res.status(409).json({code:'hub_material_conflict'});return next(e);}
};}
router.get('/:custodyId/sources',haiti,handle(service.sourceList));
router.get('/:custodyId/eligible-orders',haiti,handle(service.eligibleOrders));
router.post('/:custodyId/bind',haiti,handle(service.bindSource));
router.post('/:custodyId/allocate',haiti,handle(service.allocateReceipt));
module.exports=router;
