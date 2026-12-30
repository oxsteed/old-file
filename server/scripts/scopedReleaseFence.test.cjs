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

test('production fixed control reader requires root ACL, regular single-link file and canonical scalar; invalid/missing denies',async()=>{
 const vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
 const source=fs.readFileSync(path.join(__dirname,'../services/scopedReleaseFence.js'),'utf8');
 const AppError=require('../utils/appError');
 const control='/app/server/runtime/release-metadata/station-parcel-release-fence.json';
 const cases=[
  {name:'valid',open:true},
  {name:'closed',state:'closed'},
  {name:'array generation',generation:[g]},
  {name:'missing file',missing:true},
  {name:'symlink file',symlink:true},
  {name:'nonroot owner',fileUid:1000},
  {name:'writable file',fileMode:0o666},
  {name:'hardlink',links:2},
  {name:'fifo',regular:false},
  {name:'nonroot dir',dirUid:1000},
  {name:'writable dir',dirMode:0o775},
  {name:'symlink dir',dirSymlink:true},
  {name:'short read',short:true},
 ];
 for(const x of cases){
  const bytes=Buffer.from(JSON.stringify({generation:x.generation??g,state:x.state??'open',version:1})+'\n');
  let reads=0,closed=0,calls=0;
  const fakeFS={constants:fs.constants,
   lstatSync(p){assert.equal(p,path.dirname(control));return {isDirectory:()=>true,isSymbolicLink:()=>Boolean(x.dirSymlink),uid:x.dirUid??0,mode:x.dirMode??0o755};},
   openSync(p,flags){assert.equal(p,control);assert.equal(flags,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);if(x.missing||x.symlink)throw Error('fixture missing/NOFOLLOW');return 9;},
   fstatSync(fd){assert.equal(fd,9);return {isFile:()=>x.regular!==false,uid:x.fileUid??0,nlink:x.links??1,mode:x.fileMode??0o644,size:bytes.length};},
   readSync(fd,buf,offset,len,pos){assert.equal(fd,9);assert.equal(offset,0);assert.equal(len,257);assert.equal(pos,0);reads++;bytes.copy(buf);return bytes.length-(x.short?1:0);},
   closeSync(fd){assert.equal(fd,9);closed++;}
  };
  const module={exports:{}};
  vm.runInNewContext(source,{module,exports:module.exports,Buffer,process:{env:{NODE_ENV:'production'},pid:111},
    require(name){if(name==='node:fs')return fakeFS;if(name==='node:path')return path;if(name==='../utils/appError')return AppError;throw Error('unexpected import');}});
  const fenced=module.exports.forScope('stationParcel');
  const operation=fenced.wrap('stationConfirm',()=>++calls);
  if(x.open){assert.equal(await operation(),1,x.name);assert.equal(closed,1);assert.equal(reads,1);}
  else {await assert.rejects(operation(),{code:'station_parcel_release_fenced'},x.name);assert.equal(calls,0,x.name);}
 }
});

test('actual production error handler exposes only trusted static scoped 503 and no-store; forged code cannot expose message',()=>{
 const vm=require('node:vm'),AppError=require('../utils/appError');
 const src=fs.readFileSync(path.join(__dirname,'../middleware/errorHandler.js'),'utf8');
 const module={exports:{}},logger={warn(){},error(){}};
 vm.runInNewContext(src,{module,exports:module.exports,process:{env:{NODE_ENV:'production'}},require(name){
  if(name==='../utils/logger')return logger;
  if(name==='../utils/appError')return AppError;
  if(name==='../utils/sensitiveUrl')return {redactPath:x=>x};
  throw Error('unexpected import');
 }});
 const req={method:'POST',originalUrl:'/api/credit-cashback/stations/sessions/confirm'};
 const res=()=>({headers:{},set(k,v){this.headers[k]=v;return this;},status(n){this.statusCode=n;return this;},json(x){this.value=x;return this;}});
 const trusted=res();module.exports.errorHandler(new AppError('synthetic private detail',503,'station_parcel_release_fenced',{unsafe:'never'}),req,trusted);
 assert.equal(trusted.statusCode,503);assert.equal(trusted.value.error,'This Station or parcel operation is temporarily unavailable during an update.');
 assert.equal(trusted.value.code,'station_parcel_release_fenced');assert.equal(trusted.headers['Cache-Control'],'no-store');assert.equal(trusted.value.fields,undefined);
 assert.equal(trusted.headers['Retry-After'],undefined);
 const forged=res();const e=Object.assign(Error('synthetic private detail'),{statusCode:503,code:'station_parcel_release_fenced'});
 module.exports.errorHandler(e,req,forged);assert.equal(forged.value.error,'Internal server error');
});
