'use strict';
const router=require('express').Router();
const rateLimit=require('express-rate-limit');
const pool=require('../db');
const {withTransaction}=require('../utils/transaction');
const {authenticate}=require('../middleware/auth');
const {rejectImpersonated}=require('../middleware/rejectImpersonated');
const {requireSensitiveReauth}=require('../middleware/requireSensitiveReauth');
const {authenticatedReadLimiter,createStoreOption}=require('../middleware/rateLimiter');
const assisted=require('../services/creditPrint/assisted');
const limit=(name,max)=>rateLimit({
  ...createStoreOption('rl:credit_print_assist_'+name+':'),windowMs:60*60*1000,max,
  // Authenticated actors share a physical Station/network without sharing
  // authentication or rate buckets. Every sensitive action is bounded.
  keyGenerator:req=>'user:'+req.user.id,standardHeaders:true,legacyHeaders:false,
  message:{code:'credit_print_assisted_rate_limited'}
});
const run=fn=>async(req,res,next)=>{
  try{res.json(await withTransaction(pool,db=>fn(db,req.user.id,req.body||{}),'credit_print_assisted'));}
  catch(err){next(err);}
  finally{if(req.body)delete req.body.code;}
};
router.use((req,res,next)=>{res.set('Cache-Control','private, no-store');next();});
router.use(authenticate,rejectImpersonated);
router.get('/',authenticatedReadLimiter,run(assisted.list));
router.post('/start',limit('start',20),requireSensitiveReauth,run(assisted.start));
router.post('/review',limit('review',10),run(assisted.review));
router.post('/claim',limit('claim',10),requireSensitiveReauth,run(assisted.claim));
router.post('/retire-lost',limit('retire',10),requireSensitiveReauth,run(assisted.retireLost));
router.post('/complete',limit('complete',10),run(assisted.complete));
router.post('/revoke',limit('revoke',20),run(assisted.revoke));
module.exports=router;
