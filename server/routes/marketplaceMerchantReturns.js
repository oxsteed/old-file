'use strict';
const router=require('express').Router({mergeParams:true});
const pool=require('../db');
const {requireAuth}=require('../middleware/auth');
const requireBusinessAccess=require('../middleware/requireBusinessAccess');
const requirePermission=require('../middleware/requirePermission');
const {rejectImpersonated}=require('../middleware/rejectImpersonated');
const {strictLimiter}=require('../middleware/rateLimiter');
const {sendNotification}=require('../services/notificationService');
const logger=require('../utils/logger');
const svc=require('../services/affiliateSupplierReturns');
const wrap=fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next);
const validId=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function id(req){if(!validId.test(String(req.params.returnId||'')))throw Object.assign(new Error('Return not found'),{statusCode:404});return req.params.returnId;}
const publicDetail=({buyerId,...detail})=>detail;
const notify=async(result,outcome)=>{
 if(result.replayed||!result.buyerId)return;
 try{await sendNotification({userId:result.buyerId,type:'supplier_return_resolved',
  data:{order_id:result.orderId,return_id:result.return.id,params:{orderId:result.orderId,outcome}},
  action_url:`/marketplace/orders/${result.orderId}`,idempotencyKey:`supplier-return-resolved:${outcome}:${result.return.id}`});}
 catch(e){logger.warn('Marketplace return buyer notice failed',{returnId:result.return.id,error:e.message});}
};
router.get('/:businessId/marketplace-returns',requireAuth,requireBusinessAccess({minRole:'any'}),requirePermission('products.view'),wrap(async(req,res)=>{
 const status=svc.RETURN_STATUSES.has(req.query.status)?req.query.status:null;
 const data=await svc.listMerchantReturns(pool,req.business.id,{status,
  limit:Math.min(100,Math.max(1,parseInt(req.query.limit,10)||50)),offset:Math.max(0,parseInt(req.query.offset,10)||0)});
 res.json({success:true,data:data.rows,pagination:{total:data.total}});
}));
router.get('/:businessId/marketplace-returns/:returnId',requireAuth,requireBusinessAccess({minRole:'any'}),requirePermission('products.view'),wrap(async(req,res)=>{
 const detail=await svc.getMerchantReturnDetail(pool,req.business.id,id(req));
 if(!detail)return res.status(404).json({error:'Return not found'});
 res.json({success:true,data:publicDetail(detail)});
}));
router.post('/:businessId/marketplace-returns/:returnId/decision',requireAuth,rejectImpersonated,strictLimiter,requireBusinessAccess({minRole:'manager'}),requirePermission('products.manage'),wrap(async(req,res)=>{
 const result=await svc.decideSupplierReturn({pool,program:{businessId:req.business.id},returnId:id(req),userId:req.user.id,decision:req.body?.decision,note:req.body?.note});
 res.json({success:true,data:result.return});await notify(result,result.return.status);
}));
router.post('/:businessId/marketplace-returns/:returnId/receive',requireAuth,rejectImpersonated,strictLimiter,requireBusinessAccess({minRole:'manager'}),requirePermission('products.manage'),wrap(async(req,res)=>{
 const result=await svc.receiveSupplierReturn({pool,program:{businessId:req.business.id},returnId:id(req),userId:req.user.id,
   receiptId:req.body?.receiptId,lines:req.body?.lines,note:req.body?.note});
 res.json({success:true,data:result.return});
 if(result.return.status==='received')await notify(result,'received');
}));
module.exports=router;
