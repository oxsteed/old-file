'use strict';
const router=require('express').Router();
const {requireAdmin,requirePermission}=require('../middleware/adminAuth');
const {rejectImpersonated}=require('../middleware/rejectImpersonated');
const {strictLimiter}=require('../middleware/rateLimiter');
const capabilities=require('../services/oxsteedMailCapabilities');
const wrap=fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next);
const admin=[requireAdmin,requirePermission('manage_operations'),rejectImpersonated];
router.get('/',rejectImpersonated,wrap(async(req,res)=>res.json(await capabilities.getCapabilities())));
router.get('/admin',...admin,wrap(async(req,res)=>res.json(await capabilities.getCapabilities(undefined,{admin:true}))));
router.put('/admin/:key',...admin,strictLimiter,wrap(async(req,res)=>res.json(await capabilities.setCapability({
  key:req.params.key,enabled:req.body?.enabled,revision:req.body?.revision,readinessRef:req.body?.readinessRef,
  confirmedRequirements:req.body?.confirmedRequirements,actorUserId:req.user.id,
}))));
module.exports=router;
