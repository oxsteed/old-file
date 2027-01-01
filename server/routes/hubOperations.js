'use strict';
const {Router}=require('express');
const {requireAuth}=require('../middleware/auth');
const {rejectImpersonated}=require('../middleware/rejectImpersonated');
const {requireLogisticsCapability,requireCountryOnFile}=require('../middleware/requireLogisticsAccess');
const {strictLimiter,authenticatedReadLimiter}=require('../middleware/rateLimiter');
const {requireHubOperations}=require('../services/hubOperationsGate');
const svc=require('../services/hubOperationsService');
const recall=require('../services/hubRecallService');
const {runtime}=require('../services/hubOperationsRuntime');
function router(){
 const r=Router(),pools={merchant:runtime('merchant'),operator:runtime('operator')};
 r.use(requireHubOperations,requireAuth,rejectImpersonated,requireCountryOnFile());
 const actor=req=>({userId:req.user.id,country:req.buyerCountry});
 const wrap=fn=>async(req,res,next)=>{try{res.json({data:await fn(req)});}catch(e){next(e);}};
 const onboarding=require('../services/hubOnboarding'),appPool=require('../db');
 const {requireAdmin,requirePermission}=require('../middleware/adminAuth');
 const {requireFreshAuth}=require('../middleware/requireFreshAuth');
 r.get('/onboarding',requireLogisticsCapability('warehouse.view'),authenticatedReadLimiter,wrap(req=>onboarding.merchant(appPool,actor(req))));
 r.post('/onboarding',requireLogisticsCapability('warehouse.view'),strictLimiter,wrap(req=>onboarding.request(appPool,actor(req),req.body)));
 r.get('/admin/onboarding',requireAdmin,requirePermission('manage_operations'),authenticatedReadLimiter,wrap(()=>onboarding.pending(appPool)));
 r.post('/admin/onboarding/:id',requireAdmin,requirePermission('manage_operations'),strictLimiter,requireFreshAuth('hub_onboarding_review'),wrap(req=>onboarding.decide(appPool,actor(req),req.params.id,req.body)));
 r.post('/admin/stepup',requireAdmin,requirePermission('manage_operations'),strictLimiter,(req,res,next)=>{
   if(req.body?.purpose!=='hub_onboarding_review')return res.status(400).json({code:'hub_onboarding_refused'});
   return require('../controllers/logisticsRefundsController').verifyStepUp(req,res,next);
 });
 for(const mode of ['merchant','operator']){
  const role=mode==='merchant'?'warehouse.view':'warehouse.manage';
  r.use('/'+mode,requireLogisticsCapability(role));
  r.get('/'+mode,authenticatedReadLimiter,wrap(req=>svc.sites(pools[mode],actor(req),mode)));
  r.get('/'+mode+'/:site',authenticatedReadLimiter,wrap(req=>svc.workspace(pools[mode],actor(req),req.params.site,mode)));
  if(mode==='merchant')r.post('/merchant/:site/availability',authenticatedReadLimiter,wrap(req=>svc.availability(pools[mode],actor(req),req.params.site,req.body)));
  if(mode==='operator')r.post('/operator/:site/recall-impact',strictLimiter,wrap(req=>recall.impact(pools.operator,actor(req),req.params.site,req.body)));
  r.post('/'+mode+'/:site/commands',strictLimiter,async(req,res,next)=>{
   try{if(svc.roleFor(req.body?.kind)!==mode)return res.status(403).json({code:'hub_scope'});
    res.json({data:await svc.execute(pools[mode],actor(req),req.params.site,req.body)});
   }catch(e){next(e);}
  });
 }
 return r;
}
module.exports=router;
