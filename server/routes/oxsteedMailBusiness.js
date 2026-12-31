'use strict';
const router=require('express').Router();
const {authenticate}=require('../middleware/auth');
const {rejectImpersonated}=require('../middleware/rejectImpersonated');
const {authenticatedLimiter,strictLimiter}=require('../middleware/rateLimiter');
const requireBusinessAccess=require('../middleware/requireBusinessAccess');
const service=require('../services/oxsteedMailBusinessService');
// Mounted by authenticated Mail router behind business capability.
const wrap=fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next);
const base=req=>({businessId:req.params.businessId,userId:req.user.id});
// Keep the child router itself authenticated before every tenant gate.
router.use(authenticate,rejectImpersonated,authenticatedLimiter,(req,res,next)=>{res.set('Cache-Control','no-store');next();});
router.get('/',wrap(async(req,res)=>res.json({businesses:await service.listBusinesses(req.user.id)})));
router.get('/:businessId/box',requireBusinessAccess.member(),wrap(async(req,res)=>res.json(await service.getBox(req.params.businessId,req.user.id))));
router.put('/:businessId/box',requireBusinessAccess.owner(),strictLimiter,wrap(async(req,res)=>res.json(await service.saveBox({...base(req),stationId:req.body.stationId,recipientUserId:req.body.recipientUserId,revision:req.body.revision}))));
router.post('/:businessId/box/accept',requireBusinessAccess.member(),strictLimiter,wrap(async(req,res)=>res.json(await service.acceptBox({...base(req),revision:req.body.revision}))));
router.get('/:businessId/batches',requireBusinessAccess.manager(),wrap(async(req,res)=>res.json(await service.listBatches(base(req)))));
router.post('/:businessId/batches',requireBusinessAccess.manager(),strictLimiter,wrap(async(req,res)=>res.status(201).json(await service.createBatch({...base(req),requestId:req.body.requestId,kind:req.body.kind,items:req.body.items,plan:req.body.plan,confirmed:req.body.confirmed}))));
router.post('/:businessId/items/:itemId/quote',requireBusinessAccess.manager(),strictLimiter,wrap(async(req,res)=>res.json(await service.quoteItem({...base(req),itemId:req.params.itemId}))));
router.post('/:businessId/submit',requireBusinessAccess.owner(),strictLimiter,wrap(async(req,res)=>res.json(await service.submitBatch({...base(req),approvals:req.body.approvals}))));
module.exports=router;
