'use strict';
const router=require('express').Router();
const db=require('../db');
const {requireSuperAdmin}=require('../middleware/adminAuth');
const {rejectImpersonated}=require('../middleware/rejectImpersonated');
const {strictLimiter}=require('../middleware/rateLimiter');
const {issueStepupChallenge,verifyStepupChallenge}=require('../services/stepupChallengeService');
const AppError=require('../utils/appError');
const svc=require('../services/marketplaceSlaService');
const wrap=fn=>(req,res,next)=>Promise.resolve(fn(req,res)).catch(next);
const clean=body=>Object.fromEntries(Object.entries(body||{}).filter(([k])=>!['stepupChallengeId','stepupCode','stepup_challenge_id','stepup_code'].includes(k)));
router.get('/',requireSuperAdmin,rejectImpersonated,wrap(async(req,res)=>res.json({data:await svc.list(db,req.user.id)})));
router.post('/drafts',requireSuperAdmin,rejectImpersonated,strictLimiter,wrap(async(req,res)=>res.status(201).json({data:await svc.draft(db,req.user.id,req.body)})));
const actionType='marketplace_sla_policy_approve',subjectType='marketplace_sla_policy';
router.post('/drafts/:id/stepup-challenges',requireSuperAdmin,rejectImpersonated,strictLimiter,wrap(async(req,res)=>{
 const {records}=await svc.list(db,req.user.id),record=records.find(r=>r.id===req.params.id);
 if(!record||record.createdBy===req.user.id||record.approvedBy&&record.approvedBy!==req.user.id)throw new AppError('Policy not available for review',409,'marketplace_sla_review_unavailable');
 const {challenge,delivery}=await issueStepupChallenge({actorUserId:req.user.id,actorEmail:req.user.email,actionType,amountCents:1,subjectType,subjectId:record.id});
 res.status(201).json({challenge:{id:challenge.id,method:challenge.method,expiresAt:challenge.expiresAt},delivery});
}));
router.post('/drafts/:id/approve',requireSuperAdmin,rejectImpersonated,strictLimiter,wrap(async(req,res)=>{
 await verifyStepupChallenge({challengeId:req.body?.stepupChallengeId,actorUserId:req.user.id,actionType,code:req.body?.stepupCode,expectedSubjectType:subjectType,expectedSubjectId:req.params.id});
 res.json({data:await svc.approve(db,req.user.id,req.params.id,clean(req.body))});
}));
module.exports=router;
