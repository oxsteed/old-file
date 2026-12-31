'use strict';
const {Router}=require('express');
const {requireAuth}=require('../middleware/auth');
const {rejectImpersonated}=require('../middleware/rejectImpersonated');
const {requireHubOperations}=require('../services/hubOperationsGate');
const {strictLimiter,authenticatedReadLimiter}=require('../middleware/rateLimiter');
module.exports=()=>{const r=Router();
 r.use(requireHubOperations,requireAuth,rejectImpersonated,(req,res,next)=>(req.method==='GET'?authenticatedReadLimiter:strictLimiter)(req,res,next),require('../services/hubDockRuntime').runtime());return r;
};
