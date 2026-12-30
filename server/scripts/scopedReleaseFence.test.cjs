'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const core=require('../services/scopedReleaseFence');
const station=require('../services/stationParcelReleaseFence');
const invoice=require('../services/businessInvoiceManualReleaseFence');
const g='a'.repeat(64),h='b'.repeat(64);
const response=()=>({statusCode:200,status(n){this.statusCode=n;return this;},json(x){this.value=x;return this;}});
test('fixed two independent scopes: private generations and active counters never cross',async()=>{
 let a={state:'open',generation:g},b={state:'open',generation:h},done;
 const s=station.createFence({readState:()=>a}),i=invoice.createFence({readState:()=>b});
 const ongoing=s.wrap('stationConfirm',()=>new Promise(r=>done=r))();
 a={state:'closed',generation:g};
 await assert.rejects(s.wrap('parcelCreate',()=>{throw Error('must not invoke');})(),{code:'station_parcel_release_fenced'});
 assert.equal(await i.wrap('submitProof',()=>42)({},response()),42);
 b={state:'closed',generation:h};
 const denied=response();await i.wrap('confirmPayment',()=>{throw Error('must not invoke');})({},denied);
 assert.equal(denied.statusCode,503);assert.equal(denied.value.code,'business_invoice_manual_release_fenced');
 assert.equal(s.status().activeTotal,1);assert.equal(i.status().activeTotal,0);
 assert.equal(s.status().generation,g);assert.equal(i.status().generation,h);
 done();await ongoing;assert.equal(s.status().activeTotal,0);
 for(const unknown of ['__proto__','constructor','../invoice','messaging',null])assert.throws(()=>core.forScope(unknown),/unknown fenced scope/);
 assert.throws(()=>s.wrap('confirmPayment',()=>{}),/unknown fenced operation/);
 assert.throws(()=>i.wrap('parcelCreate',()=>{}),/unknown fenced operation/);
});
test('both fixed local diagnostics mounted before origin lock; no generic scope route or readiness bypass',()=>{
 const s=fs.readFileSync(path.join(__dirname,'../index.js'),'utf8');
 const lock=s.indexOf("app.use(require('./middleware/originLock').createOriginLock())");
 for(const route of ['/internal/release/station-parcel-fence','/internal/release/business-invoice-manual-fence']){
  const i=s.indexOf("app.get('"+route+"'");assert.ok(i>=0&&i<lock);
 }
 assert.equal((s.match(/app\.get\('\/internal\/release\//g)||[]).length,2);
});
