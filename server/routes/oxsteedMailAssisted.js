'use strict';
const router=require('express').Router();
const { authenticate }=require('../middleware/auth');
const { rejectImpersonated }=require('../middleware/rejectImpersonated');
const { strictLimiter, authenticatedLimiter }=require('../middleware/rateLimiter');
const { requireSensitiveReauth }=require('../middleware/requireSensitiveReauth');
const assisted=require('../services/oxsteedMailAssistedService');
const wrap=fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next);
router.use((req,res,next)=>{res.set('Cache-Control','no-store');next();});
router.use(authenticate,rejectImpersonated,authenticatedLimiter);
router.get('/',wrap(async(req,res)=>res.json(await assisted.mine(req.user.id))));
router.post('/sessions',strictLimiter,wrap(async(req,res)=>res.status(201).json(await assisted.start({
  userId:req.user.id,stationId:req.body?.stationId,purpose:req.body?.purpose,trackingCode:req.body?.trackingCode
}))));
router.post('/review',strictLimiter,wrap(async(req,res)=>res.json(await assisted.review({userId:req.user.id,claimCode:req.body?.claimCode}))));
router.post('/claim',strictLimiter,requireSensitiveReauth,wrap(async(req,res)=>res.json(await assisted.claim({
  userId:req.user.id,claimCode:req.body?.claimCode,reviewId:req.body?.reviewId,consent:req.body?.consent
}))));
router.post('/sessions/:id/complete-enrollment',strictLimiter,wrap(async(req,res)=>res.json(await assisted.completeEnrollment({id:req.params.id,userId:req.user.id}))));
router.post('/sessions/:id/revoke',strictLimiter,wrap(async(req,res)=>res.json(await assisted.revoke({id:req.params.id,userId:req.user.id}))));
router.post('/sessions/:id/pickup-code',strictLimiter,wrap(async(req,res)=>res.json(await assisted.pickupCode({id:req.params.id,userId:req.user.id}))));
module.exports=router;
