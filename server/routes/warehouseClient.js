'use strict';
const {Router}=require('express');
const portal=require('../services/warehouseClient');
const {rejectImpersonated}=require('../middleware/rejectImpersonated');
const {requireLogisticsCapability,requireCountryOnFile}=require('../middleware/requireLogisticsAccess');

module.exports=function warehouseClient(pool, guard){
  const router=Router();
  router.use(rejectImpersonated,requireLogisticsCapability('warehouse.view'),requireCountryOnFile());
  if (guard) router.use(guard);
  const handle=fn=>async(req,res,next)=>{
    res.set('Cache-Control','private, no-store');
    try{
      const actor={userId:req.user.id,country:req.buyerCountry};
      const data=await fn(pool,actor,req.params.custodyId,req.body);
      return res.status(data?.replay===false?201:200).json({data});
    }catch(err){
      if(err.constraint==='wms_client_denied')return res.status(404).json({code:'wms_scope'});
      if(['23503','23505','23514'].includes(err.code))return res.status(409).json({code:'wms_changed'});
      if(['42P01','42703','42883','42501','wms_pending'].includes(err.code))return res.status(503).json({code:'wms_pending'});
      return next(err);
    }
  };
  router.get('/',handle(portal.list));
  router.post('/:custodyId/search',handle(portal.search));
  router.post('/:custodyId/windows',handle(portal.requestWindow));
  return router;
};
