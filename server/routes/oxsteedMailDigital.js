'use strict';
const router=require('express').Router();
const multer=require('multer');
const {authenticate}=require('../middleware/auth');
const {rejectImpersonated}=require('../middleware/rejectImpersonated');
const {strictLimiter,authenticatedLimiter}=require('../middleware/rateLimiter');
const {requireAdmin,requirePermission}=require('../middleware/adminAuth');
const digital=require('../services/oxsteedMailDigitalService');
const {AppError}=require('../middleware/errorHandler');
const wrap=fn=>(req,res,next)=>Promise.resolve(fn(req,res,next)).catch(next);
const uid=req=>req.user.id;
const singleScan=multer({storage:multer.memoryStorage(),limits:{fileSize:digital.MAX_BYTES,files:1,fields:0,parts:2}}).single('scan');
router.use((req,res,next)=>{res.set('Cache-Control','private, no-store');res.set('Referrer-Policy','no-referrer');next();});
router.use(authenticate,rejectImpersonated,authenticatedLimiter);
router.get('/mine',wrap(async(req,res)=>res.json(await digital.mine(uid(req)))));
router.get('/shipments/:id/quote',strictLimiter,wrap(async(req,res)=>res.json(await digital.quote({userId:uid(req),shipmentId:req.params.id}))));
router.post('/shipments/:id/consent',strictLimiter,wrap(async(req,res)=>res.status(201).json(await digital.consent({
  userId:uid(req),shipmentId:req.params.id,accepted:req.body?.accepted,revision:req.body?.revision,
  amountMinor:req.body?.amountMinor,currency:req.body?.currency,consentVersion:req.body?.consentVersion,
}))));
router.get('/station',wrap(async(req,res)=>res.json(await digital.stationQueue(uid(req)))));
router.post('/scans/:id/upload',strictLimiter,wrap(async(req,res,next)=>{
  // Authorize the Station and current consent before allocating a multipart buffer.
  await digital.authorizeUpload({userId:uid(req),scanId:req.params.id});
  next();
}),(req,res,next)=>singleScan(req,res,err=>{
  if(err)return next(new AppError('Invalid or oversized scan file',400,'mail_digital_file_invalid'));
  next();
}),wrap(async(req,res)=>{
  try{return res.status(201).json(await digital.upload({userId:uid(req),scanId:req.params.id,file:req.file}));}
  finally{req.file?.buffer?.fill?.(0);}
}));
router.post('/scans/:id/ticket',strictLimiter,wrap(async(req,res)=>res.json(await digital.issueTicket({userId:uid(req),scanId:req.params.id}))));
router.post('/scans/:id/download',strictLimiter,wrap(async(req,res)=>{
  const file=await digital.download({userId:uid(req),scanId:req.params.id,token:req.body?.token});
  res.set('Content-Type',file.mime);
  res.set('Content-Disposition',`attachment; filename="${file.filename}"`);
  res.set('X-Content-Type-Options','nosniff');
  res.set('Content-Security-Policy',"default-src 'none'; sandbox");
  res.set('Content-Length',String(file.buffer.length));
  // Express writes asynchronously; clear our copy only after finish/close.
  const clear=()=>file.buffer.fill(0);res.once('finish',clear);res.once('close',clear);
  return res.send(file.buffer);
}));
router.get('/scans/:id/audit',strictLimiter,wrap(async(req,res)=>res.json(await digital.ownerAudit({userId:uid(req),scanId:req.params.id}))));
router.post('/scans/:id/revoke',strictLimiter,wrap(async(req,res)=>res.json(await digital.revoke({userId:uid(req),scanId:req.params.id}))));
const admin=[requireAdmin,requirePermission('manage_operations')];
router.get('/admin/review',...admin,wrap(async(req,res)=>res.json(await digital.reviewQueue())));
router.get('/admin/review/:id/audit',...admin,strictLimiter,wrap(async(req,res)=>res.json(await digital.adminAudit(req.params.id))));
router.post('/admin/review/:id',...admin,strictLimiter,wrap(async(req,res)=>res.json(await digital.review({adminId:uid(req),scanId:req.params.id,decision:req.body?.decision}))));
module.exports=router;
