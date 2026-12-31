'use strict';
const {Router}=require('express');
const {requireAuth}=require('../middleware/auth');
const {rejectImpersonated}=require('../middleware/rejectImpersonated');
const {requireCountryOnFile,requireLogisticsCapability}=require('../middleware/requireLogisticsAccess');
const {strictLimiter,authenticatedReadLimiter}=require('../middleware/rateLimiter');
const {requireHubOperations}=require('../services/hubOperationsGate');
const svc=require('../services/hubQualityDispositionService');
const {runtime}=require('../services/hubOperationsRuntime');
module.exports=({pool=runtime('operator')}={})=>{const r=Router();
 r.use(requireHubOperations,requireAuth,rejectImpersonated,requireCountryOnFile(),requireLogisticsCapability('warehouse.manage'));
 const wrap=fn=>async(req,res,next)=>{try{res.json({data:await fn(pool,{userId:req.user.id,country:req.buyerCountry},req.params.site,req.body)});}
 catch(e){if(e.code==='42501')return res.status(403).json({code:'hub_quality_scope'});if(['23514','23503','23505','40001','40P01','22P02','22003'].includes(e.code))return res.status(409).json({code:'hub_quality_changed'});return next(e);}};
 r.get('/:site',authenticatedReadLimiter,wrap(svc.list));
 r.post('/:site/decision',strictLimiter,wrap(svc.decide));
 r.post('/:site/execute',strictLimiter,wrap(svc.execute));
 r.post('/:site/recheck',strictLimiter,wrap(svc.recheck));
 return r;
};
