'use strict';

// Not mounted by any application and never enabled by an environment flag.
// A future owner-reviewed integration must supply the real trusted auth,
// restricted transaction executor, approved provisioner and site policy.
const ENABLED=false;
const fixtureSocket=/^\/tmp\/oxsteed-staffed\.[a-zA-Z0-9]{8}$/;
const {verifiedDesk,verifiedReview}=require('./desk');
function createFixtureRouter({pool,authenticate,policyReaders=null}) {
  if (process.env.NODE_ENV!=='test'||!fixtureSocket.test(process.env.STATION_TEST_SOCKET||'')||
      typeof authenticate!=='function') throw Error('Station fixture unavailable');
  const express=require('express'), router=express.Router();
  router.use((req,res,next)=>{res.set('Cache-Control','no-store');next();});
  const handler=(write,reviewAction=null)=>async(req,res)=>{
    try {
      if(Object.keys(req.query).length!==0|| (write&&(!req.body||typeof req.body!=='object'||Array.isArray(req.body))))
        return res.status(400).json({error:'Station evidence unavailable',code:'input'});
      // The actual platform credential header is separate from the user
      // session; reject ambiguous repeats rather than parsing combined values.
      const headers=req.rawHeaders.filter((v,i)=>i%2===0&&v.toLowerCase()==='x-device-token');
      if(headers.length!==1) return res.status(403).json({error:'Station evidence unavailable',code:'scope'});
      const selectors={linkId:req.params.linkId,dutyId:req.params.dutyId},token=req.get('X-Device-Token');
      // Separate fixed review routes; no body action can switch lanes or
      // reach the other fixture-only dispatch operations.
      if(reviewAction&&write&&req.body.action!==reviewAction)
        return res.status(400).json({error:'Station evidence unavailable',code:'input'});
      const result=reviewAction
        ? await verifiedReview(pool,req,selectors,token,write?req.body:{action:reviewAction},policyReaders)
        : await verifiedDesk(pool,req,selectors,token,write?req.body:null);
      res.set('Cache-Control','no-store').json(result);
    }catch(err){
      // No details from the credential, DB, actor, custody or guest state.
      const code=err.code;
      const status=code==='input'?400:['conflict','stale','sequence','inventory_changed'].includes(code)?409:403;
      res.set('Cache-Control','no-store').status(status).json({error:'Station evidence unavailable',code:status===400?'input':status===409?'conflict':'scope'});
    }
  };
  const path='/links/:linkId/duties/:dutyId/desk';
  router.get(path,authenticate,handler(false));
  router.post(path,authenticate,handler(true));
  router.get(path+'/availability',authenticate,handler(false,'availability'));
  router.get(path+'/queue',authenticate,handler(false,'queue'));
  router.post(path+'/reassign',authenticate,handler(true,'reassign'));
  return router;
}
module.exports=Object.freeze({enabled:()=>ENABLED,createFixtureRouter});
