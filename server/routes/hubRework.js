'use strict';
const {Router}=require('express');
const {requireAuth}=require('../middleware/auth');
const {rejectImpersonated}=require('../middleware/rejectImpersonated');
const {requireCountryOnFile,requireLogisticsCapability}=require('../middleware/requireLogisticsAccess');
const {strictLimiter,authenticatedReadLimiter}=require('../middleware/rateLimiter');
const {requireHubOperations}=require('../services/hubOperationsGate');
const {runtime}=require('../services/hubOperationsRuntime');
const svc=require('../services/hubReworkService');
module.exports=({pools={merchant:runtime('merchant'),operator:runtime('operator')}}={})=>{
 const r=Router();
 r.use(requireHubOperations,requireAuth,rejectImpersonated,requireCountryOnFile());
 const wrap=(mode,fn)=>async(req,res,next)=>{try{res.json({data:await fn(pools[mode],{userId:req.user.id,country:req.buyerCountry},req.params.site,req.body)});}
 catch(e){if(e.code==='42501')return res.status(403).json({code:'hub_rework_scope'});if(['23514','23503','23505','40001','40P01','22P02','22003'].includes(e.code))return res.status(409).json({code:'hub_rework_changed'});return next(e);}};
 for(const mode of ['merchant','operator']){
  r.use('/'+mode,requireLogisticsCapability(mode==='merchant'?'warehouse.view':'warehouse.manage'));
  r.get('/'+mode+'/:site',authenticatedReadLimiter,wrap(mode,(pool,a,site)=>svc.list(pool,a,site,mode)));
 }
 r.post('/merchant/:site/plan',strictLimiter,wrap('merchant',svc.plan));
 r.post('/merchant/:site/cancel',strictLimiter,wrap('merchant',svc.cancel));
 r.post('/operator/:site/execute',strictLimiter,wrap('operator',svc.execute));
 return r;
};
