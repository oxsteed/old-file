'use strict';
const router=require('express').Router();
const {requireAdmin,requirePermission}=require('../middleware/adminAuth');
const {rejectImpersonated}=require('../middleware/rejectImpersonated');
const {requireSensitiveReauth}=require('../middleware/requireSensitiveReauth');
const {strictLimiter,authenticatedReadLimiter}=require('../middleware/rateLimiter');
const terminals=require('../services/creditPrint/terminalRegistry');
router.use((req,res,next)=>{res.set('Cache-Control','private, no-store');next();});
router.use(requireAdmin,rejectImpersonated,requirePermission('manage_financials'));
router.get('/',authenticatedReadLimiter,async(req,res,next)=>{
  try{res.json(await terminals.list({actor:req.user.id,after:req.query.after||null}));}catch(e){next(e);}
});
router.post('/',strictLimiter,requireSensitiveReauth,async(req,res,next)=>{
  try{res.json(await terminals.manage({actor:req.user.id,input:req.body||{}}));}catch(e){next(e);}
  finally{if(req.body)delete req.body.padHash;}
});
module.exports=router;
