'use strict';
const router=require('express').Router();
const {requireSuperAdmin}=require('../middleware/adminAuth');
const {rejectImpersonated}=require('../middleware/rejectImpersonated');
const {requireSensitiveReauth}=require('../middleware/requireSensitiveReauth');
const {strictLimiter}=require('../middleware/rateLimiter');
const policy=require('../services/supportPlatformSlaPolicy');
const db=require('../db');
const {likeContains}=require('../utils/likeEscape');
const wrap=fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next);
router.use(requireSuperAdmin,rejectImpersonated,(req,res,next)=>{res.set('Cache-Control','no-store');next();});
router.get('/',wrap(async(req,res)=>res.json({policies:await policy.policyGrid(),bounds:policy.bounds,clock:'elapsed',sweepMinutes:15,repeatMinutes:240})));
router.get('/businesses',strictLimiter,wrap(async(req,res)=>{
  const search=typeof req.query.search==='string'?req.query.search.trim():'';
  if(search.length<2||search.length>80)return res.status(400).json({code:'invalid_business_search'});
  const {rows}=await db.query(`SELECT id,business_name FROM businesses
    WHERE deleted_at IS NULL AND is_active IS TRUE AND business_name ILIKE $1 ESCAPE '\\'
    ORDER BY business_name,id LIMIT 20`,[likeContains(search)]);
  res.json({businesses:rows});
}));
router.put('/:area/:priority',strictLimiter,requireSensitiveReauth,wrap(async(req,res)=>{
  res.json({saved:await policy.changePolicy(req,req.params.area,req.params.priority,req.body)});
}));
module.exports=router;
