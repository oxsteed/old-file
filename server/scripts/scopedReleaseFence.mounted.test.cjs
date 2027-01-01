'use strict';
// Hosted fixture: actual Express router source and production error handler,
// synthetic authenticated principal and service implementations; no DB,
// provider, real account, money, or application bootstrap.
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),http=require('node:http');
const express=require('express');
const AppError=require('../utils/appError');
const station=require('../services/stationParcelReleaseFence');
const invoice=require('../services/businessInvoiceManualReleaseFence');
const claimOutcome=require('../services/parcelClaimOutcomeGuard');
const G='a'.repeat(64),I='b'.repeat(64);
function load(file,dependencies,env={NODE_ENV:'production'}){
 const code=fs.readFileSync(path.join(__dirname,'..',file),'utf8'),module={exports:{}};
 vm.runInNewContext(code,{module,exports:module.exports,Buffer,process:{env},console,
  require(name){if(!Object.hasOwn(dependencies,name))throw Error('Unexpected synthetic import: '+name);return dependencies[name];}},{filename:file});
 return module.exports;
}
const passthrough=(req,res,next)=>next();
const authenticate=(req,res,next)=>{req.user={id:42,role:'admin'};next();};
const middlewareFactory=()=>passthrough;
const standin=()=>{throw Error('Unexpected synthetic handler');};
// Other registered handlers are deliberately unreachable in this fixture.
const controllerStub=()=>new Proxy({}, {get:(_o,k)=>typeof k==='string'?standin:undefined});
const withFallback=obj=>new Proxy(obj,{get:(o,k)=>Object.hasOwn(o,k)?o[k]:standin});
const common={
 express,'../middleware/auth':{authenticate,optionalAuth:authenticate},
 '../middleware/adminAuth':{requireAdmin:passthrough,requireSuperAdmin:(_req,res)=>res.sendStatus(403),requirePermission:middlewareFactory},
 '../middleware/rejectImpersonated':{rejectImpersonated:passthrough},
 '../middleware/rateLimiter':{strictLimiter:passthrough,authenticatedLimiter:passthrough,generalLimiter:passthrough,vortexRedeemLimiter:passthrough},
 '../middleware/requireSensitiveReauth':{requireSensitiveReauth:passthrough},
 '../services/auditLoggerService':{},'../services/creditBonusNotifications':{},'../services/creditLegsService':{},'../services/marketplaceRetailSettlementReview':{listReviews:standin,propose:standin,decide:standin},'../db':{},
};
test('actual mounted Station, parcel and business invoice router aliases preserve rollout 503 and unrelated reads, scoped independently',{timeout:15000},async()=>{
 // Use the actual dormant claim guard, not a fake gate or broad import fallback.
 assert.equal(claimOutcome.enabled(),false);
 assert.equal(claimOutcome.pendingPredicate(),"status = 'open'");
 let a={state:'closed',generation:G},b={state:'open',generation:I},calls=0;
 const st=station.createFence({readState:()=>a}),iv=invoice.createFence({readState:()=>b});
 const deniedAction=()=>{calls++;return {ok:true};};
 const stations=withFallback({confirmSession:st.wrap('stationConfirm',deniedAction),previewSession:async()=>({preview:true}),finder:async()=>[]});
 const cashback=withFallback({setConfig:st.wrap('cashbackConfigWrite',deniedAction),walletSummary:async()=>({wallet:true})});
 const logistics=withFallback({setConfig:st.wrap('parcelConfigWrite',deniedAction),quote:st.wrap('parcelQuote',deniedAction),createShipment:st.wrap('parcelCreate',deniedAction),trackPublic:async()=>({status:'fixture'}),listMine:async()=>({shipments:[]})});
 const mail=withFallback({saveMine:st.wrap('parcelCreate',deniedAction),getMine:async()=>({box:null,enabled:true,stations:[]})});
 const invoices=withFallback({
  markInvoicePaid:iv.wrap('confirmPayment',(_req,res)=>{calls++;return res.json({ok:true});}),
  submitBusinessInvoicePaymentProof:iv.wrap('submitProof',(_req,res)=>{calls++;return res.json({pendingApproval:true});}),
  listInvoices:(_req,res)=>res.json({invoices:[]}),
 });
 const stRouter=load('routes/creditCashbackStations.js',{...common,'../services/creditCashbackService':cashback,'../services/creditStationsService':stations});
 // The newly added Mail modules have their own actual-router/native
 // suites. Keep this specific release-fence rehearsal scoped to canonical
 // operations; unexpected calls to unrelated Mail routes fail closed.
 const unused=()=>express.Router().use((_q,r)=>r.sendStatus(404));
 const international=unused();international.webhookRouter=unused();
 const parcelRouter=load('routes/oxsteedLogistics.js',{...common,'../services/oxsteedLogisticsService':logistics,'../services/oxsteedMailService':mail,
  '../middleware/errorHandler':{AppError},'../services/parcelClaimOutcomeGuard':claimOutcome,'../pricing/mailRateFields':require('../pricing/mailRateFields'),'./oxsteedMailInternational':international,
  './oxsteedMailCapabilities':unused(),'./oxsteedMailDelivery':unused(),'./oxsteedMailStation':unused(),
  './oxsteedMailAssisted':unused(),'./oxsteedMailBusiness':unused(),'./oxsteedMailDigital':unused()});
 const businessDeps={
  ...common,'../middleware/requireBusinessCalendarAccess':{requireBusinessCalendarAccess:middlewareFactory},
  '../middleware/scopeGates':{scopeExempt:middlewareFactory},'../middleware/requireEmailVerified':passthrough,
  '../middleware/requireBusinessAccess':middlewareFactory,'../middleware/requirePermission':middlewareFactory,
  '../utils/businessOwnership':{FINANCE_READ_CODES:[]},'../middleware/featureFlags':{requireFeatureEnabled:middlewareFactory},
  '../middleware/upload':{fields:middlewareFactory},'../middleware/validateFileUpload':passthrough,
  '../controllers/businessInvoiceController':invoices
 };
 // Exact other controller imports in real router are stubs, never
 // app/bootstrap/DB imports. Unexpected non-controller dependency fails.
 const businessSource=fs.readFileSync(path.join(__dirname,'../routes/businesses.js'),'utf8');
 for(const match of businessSource.matchAll(/require\(['"](\.\.\/controllers\/[^'"]+)['"]\)/g)){
   if(!Object.hasOwn(businessDeps,match[1]))businessDeps[match[1]]=controllerStub();
 }
 const businessRouter=load('routes/businesses.js',businessDeps);
 const {errorHandler}=load('middleware/errorHandler.js',{'../utils/appError':AppError,'../utils/logger':{warn(){},error(){}},'../utils/sensitiveUrl':{redactPath:x=>x}});
 const app=express();
 app.get('/internal/release/station-parcel-fence',station.localStatus);
 app.get('/internal/release/business-invoice-manual-fence',invoice.localStatus);
 const {createOriginLock}=load('middleware/originLock.js',{crypto:require('node:crypto')});
 app.use(createOriginLock({secret:'isolated-synthetic-origin-header',header:'x-origin-auth'}));
 app.use(express.json());app.get('/ready',(_q,r)=>r.json({status:'ready'}));
 app.use('/api/credit-cashback',stRouter);app.use('/api/parcels',parcelRouter);app.use('/api/businesses',businessRouter);app.use(errorHandler);
 const server=await new Promise(r=>{const s=http.createServer(app).listen(0,'127.0.0.1',()=>r(s));});
 const request=(method,p,body={})=>fetch('http://127.0.0.1:'+server.address().port+p,{method,headers:{'Content-Type':'application/json','x-origin-auth':'isolated-synthetic-origin-header'},...(method==='GET'?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(3000)});
 try{
  for(const endpoint of ['/internal/release/station-parcel-fence','/internal/release/business-invoice-manual-fence']){
   const url='http://127.0.0.1:'+server.address().port+endpoint;
   const local=await fetch(url,{signal:AbortSignal.timeout(3000)});
   assert.equal(local.status,200);assert.equal(local.headers.get('cache-control'),'no-store');assert.equal((await local.json()).version,1);
   const forwarded=await fetch(url,{headers:{'x-forwarded-for':'127.0.0.1'},signal:AbortSignal.timeout(3000)});
   assert.equal(forwarded.status,404);
  }
  for(const [method,url] of [['POST','/API/CREDIT-CASHBACK/stations/sessions/confirm/'],['PUT','/api/credit-cashback/admin/config'],['POST','/api/parcels/quote'],['POST','/api/parcels/shipments/'],['PUT','/api/parcels/admin/config'],['PUT','/api/parcels/mail/box']]){
   const r=await request(method,url);assert.equal(r.status,503,url);assert.equal(r.headers.get('cache-control'),'no-store');const body=await r.json();assert.equal(body.code,'station_parcel_release_fenced',url);assert.equal(body.error,'This Station or parcel operation is temporarily unavailable during an update.');
  }
  for(const key of ['base_minor_usd','storage_free_days','storage_fee_per_day_minor_usd','urgent_multiplier_bps']){
   const r=await request('PUT','/api/parcels/admin/config',{key,value:100});assert.equal(r.status,409);assert.equal((await r.json()).code,'mail_pricing_review_required');
  }
  const fencedSwitch=await request('PUT','/api/parcels/admin/config',{key:'enabled',value:false});assert.equal(fencedSwitch.status,503);
  assert.equal(calls,0);
  const pay=await request('POST','/api/businesses/1/invoices/2/pay');assert.equal(pay.status,200);assert.equal(calls,1);
  b={state:'closed',generation:I};
  for(const url of ['/API/BUSINESSES/1/invoices/2/pay/proof/','/api/businesses/1/invoices/2/pay']){
   const r=await request('POST',url);assert.equal(r.status,503,url);assert.equal(r.headers.get('cache-control'),'no-store');assert.equal((await r.json()).code,'business_invoice_manual_release_fenced');
  }
  for(const [method,url] of [['GET','/ready'],['GET','/api/parcels/track/TEST'],['GET','/api/parcels/shipments/mine'],['GET','/api/parcels/mail/box'],['POST','/api/credit-cashback/stations/sessions/preview'],['GET','/api/businesses/1/invoices']])assert.equal((await request(method,url)).status,200,url);
  assert.equal(calls,1);assert.equal(st.status().activeTotal,0);assert.equal(iv.status().activeTotal,0);
  a={state:'open',generation:G};
  assert.equal((await request('POST','/api/parcels/quote')).status,200);assert.equal(calls,2);
  assert.equal((await request('PUT','/api/parcels/mail/box')).status,200);assert.equal(calls,3);
  assert.equal((await request('PUT','/api/parcels/admin/config',{key:'enabled',value:false})).status,200);assert.equal(calls,4);
 }finally{server.closeAllConnections();await new Promise(r=>server.close(r));}
});
