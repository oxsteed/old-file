'use strict';
// Mounted after authenticated parcel router.
const router=require('express').Router();
const {rejectImpersonated}=require('../middleware/rejectImpersonated');
const {strictLimiter}=require('../middleware/rateLimiter');
const {requireAdmin,requirePermission}=require('../middleware/adminAuth');
const station=require('../services/oxsteedMailStationService');
const wrap=fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next);
const args=req=>({...req.body,userId:req.user.id,stationId:req.params.stationId});
router.use(rejectImpersonated);
router.get('/',wrap(async(req,res)=>res.json(await station.listStations(req.user.id))));
router.get('/admin/proposals',requireAdmin,requirePermission('manage_operations'),strictLimiter,wrap(async(req,res)=>res.json(await station.listProposals({userId:req.user.id,after:req.query.after||null}))));
router.post('/admin/:stationId/proposals/:proposalId/decision',requireAdmin,requirePermission('manage_operations'),strictLimiter,wrap(async(req,res)=>res.json(await station.decide({...args(req),proposalId:req.params.proposalId}))));
router.get('/:stationId',wrap(async(req,res)=>res.json(await station.desk({stationId:req.params.stationId,userId:req.user.id,after:req.query.after||null}))));
for(const [suffix,fn] of [['proposals',station.propose],['place',station.place],['observe',station.observe],['release',station.release]]){
  router.post('/:stationId/'+suffix,strictLimiter,wrap(async(req,res)=>res.json(await fn(args(req)))));
}
module.exports=router;
