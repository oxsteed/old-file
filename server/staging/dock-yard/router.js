'use strict';

// Staged composition only. No production mount or rollout flag.
const {Router}=require('express');
const {requireAuth}=require('../../middleware/auth');
const {rejectImpersonated}=require('../../middleware/rejectImpersonated');
const {requireLogisticsCapability,requireCountryOnFile}=require('../../middleware/requireLogisticsAccess');
const schedule=require('../../services/dockScheduling');
const gate=require('../../services/dockGate');
const ops=require('../../services/dockOperations');

module.exports=function dockScheduling(pool,{includeGate=false,includeOperations=false,
  operationReadPool,operationWritePool}={}) {
  const composeOperations=includeGate===true&&includeOperations===true;
  if (composeOperations && (typeof operationReadPool?.connect!=='function'||typeof operationWritePool?.connect!=='function'||
    operationReadPool===operationWritePool||operationReadPool===pool||operationWritePool===pool||
    !ops.verifiedOperationPools(operationReadPool,operationWritePool))) {
    throw Error('Separate restricted dock operation read and write pools with current readiness proof required');
  }
  const router=Router();
  router.use(requireAuth,rejectImpersonated,requireCountryOnFile());
  for (const mode of ['carrier','operator']) {
    const root='/'+mode;
    router.use(root,requireLogisticsCapability(mode==='operator'?'warehouse.manage':'warehouse.view'));
    const handle=(fn,selectedPool=pool)=>async(req,res,next)=>{
      res.set('Cache-Control','private, no-store');
      try {
        const actor={userId:req.user.id,country:req.buyerCountry,mode};
        const data=await fn(selectedPool,actor,req.params.id,req.body);
        return res.status(data?.replay===false?201:200).json({data});
      } catch (err) {
        if (err.constraint==='dock_denied') return res.status(404).json({code:'dock_denied'});
        if (['23505','23514','23503','23P01'].includes(err.code)) return res.status(409).json({code:'dock_changed'});
        if (['42P01','42883','42703','40001','40P01'].includes(err.code)) return res.status(503).json({code:'dock_unavailable'});
        if (err.status===503) return res.status(503).json({code:'dock_unavailable'});
        if (err.status===400 || err.status===403) return res.status(err.status).json({code:'dock_refused'});
        return next(err);
      }
    };
    router.get(root,handle(schedule.listGrants));
    router.post(root+'/:id/board',handle(schedule.board));
    if (mode==='operator') {
      router.post(root+'/:id/floor',handle(schedule.floor));
      if (includeGate===true) {
        router.post(root+'/:id/arrival',handle(gate.recordArrival));
        if (composeOperations) {
          router.post(root+'/:id/operation',handle(ops.recordOperation,operationWritePool));
          router.post(root+'/:id/operation-summary',handle(ops.summary,operationReadPool));
        }
      }
    }
    router.post(root+'/:id/slots',handle(schedule.slots));
    router.post(root+'/:id/commands',handle(schedule.execute));
  }
  return router;
};
