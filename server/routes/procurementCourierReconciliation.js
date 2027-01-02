'use strict';
const router=require('express').Router();
const db=require('../db');
const svc=require('../services/procurementCourierReconciliation');
const {requireLogisticsCapability}=require('../middleware/requireLogisticsAccess');
const {requireSuperAdmin}=require('../middleware/adminAuth');
const {requireSensitiveReauth}=require('../middleware/requireSensitiveReauth');
const {strictLimiter}=require('../middleware/rateLimiter');
const AppError=require('../utils/appError');
router.use((_req,_res,next)=>svc.enabled()?next():next(new AppError('Procurement courier reconciliation not found',404,'procurement_reconciliation_not_found')));
const ops=requireLogisticsCapability('warehouse.manage');
const actor=req=>({deliveryId:req.params.id,actor:req.user.id});
const wrap=fn=>async(req,res,next)=>{try{res.json({success:true,data:await fn(req)});}catch(e){next(e);}};
router.get('/:id',ops,wrap(req=>svc.read(db,actor(req))));
router.post('/:id/prepare',ops,strictLimiter,requireSensitiveReauth,wrap(req=>svc.prepare(db,{
 ...actor(req),custodyId:req.body?.custodyId,wmsOrderId:req.body?.wmsOrderId,receiptLineId:req.body?.receiptLineId,
 packageCode:req.body?.packageCode,confirmed:req.body?.confirmed,
})));
router.post('/:id/review',requireSuperAdmin,strictLimiter,requireSensitiveReauth,wrap(req=>svc.review(db,{
 ...actor(req),wmsOrderId:req.body?.wmsOrderId,receiptLineId:req.body?.receiptLineId,confirmed:req.body?.confirmed,
})));
module.exports=router;
