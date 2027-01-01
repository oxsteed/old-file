'use strict';
// Staged only; never mounted from the production router.
const {Router}=require('express');
const service=require('./depositorPickup');
module.exports=function depositorPickupRouter(merchantPool,operatorPool,requireAuthenticated){
 const r=Router();r.use(requireAuthenticated);
 for(const kind of ['request','cancel','execute'])r.post('/:site/'+kind,async(req,res,next)=>{
  res.set('Cache-Control','private, no-store');
  try{
   const actor={userId:req.user?.id,country:req.user?.country,impersonated:req.isImpersonated||req.user?.isImpersonated,
    internalAccess:!!(req.internalAccess||req.user?.internalAccess),practice:!!(req.practice||req.user?.practice)};
   const data=await service.execute(kind==='execute'?operatorPool:merchantPool,actor,req.params.site,kind,req.body);
   return res.status(data.replayed?200:201).json({data});
  }catch(e){if(e.code==='hub_depositor_pickup')return res.status(e.status).json({code:e.code});return next(e);}
 });
 return r;
};
