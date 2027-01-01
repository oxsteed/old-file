'use strict';
// Mounted native fixtures: actual service and route handlers, fixed synthetic
// authenticated actor, actual impersonation middleware. All unrelated routes
// and provider/admin middleware are denied/unreachable (not mock-success).
const fs=require('node:fs');
const vm=require('node:vm');
const path=require('node:path');
const express=require('express');
const request=require('supertest');
const AppError=require('../utils/appError');
const {rejectImpersonated}=require('../middleware/rejectImpersonated');
const pass=(req,res,next)=>next();
const deny=(req,res)=>res.sendStatus(403);
const unavailable=()=>{throw Error('fixture unrelated dependency');};
function mountStationEligibility(file,prefix,actor,services,impersonated=false){
 const auth=(req,res,next)=>{req.user={id:actor,role:'customer'};req.isImpersonated=impersonated;next();};
 const absent=express.Router().use(deny);
 const international=express.Router().use(deny);international.webhookRouter=absent;
 const dependencies={
  express,'../middleware/auth':{authenticate:auth},'../middleware/adminAuth':{requireAdmin:deny,requireSuperAdmin:deny,requirePermission:()=>deny},
  '../middleware/rejectImpersonated':{rejectImpersonated},'../middleware/rateLimiter':{strictLimiter:pass,authenticatedLimiter:pass,generalLimiter:pass},
  '../middleware/errorHandler':{AppError},'../middleware/requireSensitiveReauth':{requireSensitiveReauth:deny},
  '../services/auditLoggerService':{logSecurityEvent:unavailable,extractRequestDetails:unavailable},
  '../services/creditBonusNotifications':{},'../services/creditLegsService':{},'../services/parcelClaimOutcomeGuard':{},
  '../services/marketplaceRetailSettlementReview':{listReviews:unavailable,propose:unavailable,decide:unavailable},
  '../services/oxsteedMailService':{},'../db':{},'./oxsteedMailInternational':international,...services,
 };
 for(const name of ['Capabilities','Delivery','Station','Assisted','Business','Digital'])dependencies['./oxsteedMail'+name]=absent;
 const filename=path.join(__dirname,'../routes',file+'.js'),mod={exports:{}};
 vm.runInThisContext('(function(require,module,exports){'+fs.readFileSync(filename,'utf8')+'\n})',{filename})(
  id=>{if(!Object.hasOwn(dependencies,id))throw Error('fixture unexpected dependency '+id);return dependencies[id];},mod,mod.exports);
 const app=express();app.use(express.json());app.use(prefix,mod.exports);
 app.use((err,req,res,next)=>{if(!(err instanceof AppError))return res.status(500).json({code:'unexpected_fixture_error'});res.status(err.status).json({code:err.code});});
 return request(app);
}
module.exports={mountStationEligibility};
