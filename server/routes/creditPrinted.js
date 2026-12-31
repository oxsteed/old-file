'use strict';
const router = require('express').Router();
const pool = require('../db');
const { withTransaction } = require('../utils/transaction');
const { authenticate } = require('../middleware/auth');
const { rejectImpersonated } = require('../middleware/rejectImpersonated');
const { requireSensitiveReauth } = require('../middleware/requireSensitiveReauth');
const rateLimit = require('express-rate-limit');
const { strictLimiter, creditMutationLimiter, authenticatedReadLimiter, createStoreOption } = require('../middleware/rateLimiter');
const { enabled, requireThat, padFor } = require('../services/creditPrint/rules');
const editions = require('../services/creditPrint/editions');
const sales = require('../services/creditPrint/sales');

router.use((req,res,next)=>{
  res.set('Cache-Control','private, no-store');
  if(!enabled()) return res.status(404).json({code:'credit_print_disabled'});
  next();
});
const run = fn => async (req,res,next)=>{
  try {
    const result=await withTransaction(pool,db=>fn(db,req.user?.id || null,req.body || {},req),'credit_print');
    if(result.handoverRefused) return res.status(403).json({code:'credit_print_handover'});
    if(result.refused) return res.status(403).json({code:'credit_print_pin_refused'});
    res.json(result);
  } catch(error) {
    next(error);
  } finally {
    if(req.body) for(const key of ['pin','token','photo','handover']) delete req.body[key];
  }
};
// No cookie fallback and no customer secret via the merchant session.
async function pad(req,db) {
  requireThat(!req.user && !req.headers.cookie && !req.headers.authorization,'terminal',403);
  return padFor(db,req.get('X-Oxsteed-Print-Pad'));
}
// Status recovery uses POST to keep sale references out of URLs. It must
// not exhaust the payment mutation budget during reconnect or queue sync.
// Only the verified gate can supply this key. The application-wide IP
// budget and the transaction's pad authentication still apply.
const pairedReads=rateLimit({
  ...createStoreOption('rl:credit_print_pad_read:'),
  windowMs:15*60*1000,max:1800,standardHeaders:true,legacyHeaders:false,
  keyGenerator:req=>'terminal:'+req.verifiedCreditPadId,
  message:{code:'credit_print_rate_limited'}
});
const padReadLimiter=(req,res,next)=>req.verifiedCreditPadId
  ? pairedReads(req,res,next) : creditMutationLimiter(req,res,next);
// No sale reference, payment, reservation or PIN accepted by readiness.
router.post('/pad/readiness',padReadLimiter,run(async(db,_,body,req)=>{
  requireThat(Object.keys(body).length===0,'terminal',400);
  return sales.padReadiness(db,await pad(req,db));
}));
router.post('/pad/review',padReadLimiter,run(async(db,_,body,req)=>sales.padReview(db,await pad(req,db),body.id)));
router.post('/pad/approve',creditMutationLimiter,run(async(db,_,body,req)=>sales.approve(db,null,body,await pad(req,db))));

router.post('/pad/reserve',creditMutationLimiter,run(async(db,_,body,req)=>sales.approve(db,null,body,await pad(req,db),'reserve')));
router.post('/pad/capture',creditMutationLimiter,run(async(db,_,body,req)=>sales.approve(db,null,body,await pad(req,db),'capture')));
router.use('/assisted',require('./creditPrintAssisted'));
router.use(authenticate,rejectImpersonated);
router.post('/receipt',authenticatedReadLimiter,run(sales.lookup));
router.post('/closeout',authenticatedReadLimiter,run(sales.closeout));
router.get('/',authenticatedReadLimiter,run(async(db,actor)=>({
  ...await editions.list(db,actor),...await sales.history(db,actor)
})));
router.post('/request',strictLimiter,requireSensitiveReauth,run(editions.request));
router.post('/manage',creditMutationLimiter,(req,res,next)=>
  ['approve','activate','print'].includes(req.body?.action)
    ? requireSensitiveReauth(req,res,next) : next(),run(editions.manage));
router.post('/scan',creditMutationLimiter,run(sales.scan));
router.post('/decision',creditMutationLimiter,run(sales.decide));
router.post('/approve',strictLimiter,run((db,actor,body)=>sales.approve(db,actor,body)));
router.post('/refund',strictLimiter,requireSensitiveReauth,run(sales.refund));
module.exports=router;
