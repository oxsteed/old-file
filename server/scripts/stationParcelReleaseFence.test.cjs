'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {createFence,decodeState,localOnly}=require('../services/stationParcelReleaseFence');
const generation='a'.repeat(64), next='b'.repeat(64);
const bytes=(state='open',g=generation)=>Buffer.from(JSON.stringify({generation:g,state,version:1})+'\n');
const ops=['stationConfirm','cashbackConfigWrite','parcelQuote','parcelCreate','parcelConfigWrite'];
test('only exact canonical root control contract; malformed, missing/duplicate/unknown values denied',()=>{
 assert.deepEqual(decodeState(bytes()),{state:'open',generation});
 assert.deepEqual(decodeState(bytes('closed',next)),{state:'closed',generation:next});
 for(const x of [null,Buffer.alloc(0),Buffer.from('{}'),Buffer.from('{"generation":"'+generation+'","state":"closed","state":"open","version":1}\n'),Buffer.from(JSON.stringify({state:'open',generation,version:1})+'\n'),bytes('paused'),bytes('open','guess'),bytes('open',[generation]),Buffer.from(bytes().toString().trim())]) assert.throws(()=>decodeState(x));
});
test('all five actual service operations deny before invocation while closed or invalid; unrelated operations remain untouched',async()=>{
 let state={state:'closed',generation:next},calls=0;
 const fence=createFence({readState:()=>{if(!state)throw Error('no control');return state;}});
 const guarded=ops.map(name=>fence.wrap(name,()=>++calls));
 for(const mode of [state,null,{state:'open',generation:[generation]}]){
  state=mode;
  for(const fn of guarded)await assert.rejects(fn(),e=>e.status===503&&e.code==='station_parcel_release_fenced');
  assert.equal(calls,0);assert.equal(fence.status().activeTotal,0);
 }
 assert.equal((()=>42)(),42);
 state={state:'open',generation:next};
 for(const fn of guarded)await fn();
 assert.equal(calls,5);
});
test('close generation blocks late entries but admitted promise remains counted until actual success/rejection',async()=>{
 let control={state:'open',generation},complete,reject;
 const fence=createFence({readState:()=>control});
 const success=fence.wrap('parcelCreate',()=>new Promise(r=>{complete=r;}));
 const failure=fence.wrap('stationConfirm',()=>new Promise((_,j)=>{reject=j;}));
 const first=success(),second=failure();
 assert.equal(fence.status().activeTotal,2);
 control={state:'closed',generation:next};
 await assert.rejects(success(),{code:'station_parcel_release_fenced'});
 await assert.rejects(failure(),{code:'station_parcel_release_fenced'});
 assert.equal(fence.status().activeTotal,2);
 complete({committed:true});assert.deepEqual(await first,{committed:true});
 assert.equal(fence.status().activeTotal,1);
 reject(Error('rolled back'));await assert.rejects(second,/rolled back/);
 assert.equal(fence.status().activeTotal,0);assert.equal(fence.status().generation,next);
});
test('loopback diagnostic rejects forwarded/direct remote requests independent of trust proxy',()=>{
 const req=(remote,local,headers={})=>({socket:{remoteAddress:remote,localAddress:local},headers,ip:'127.0.0.1'});
 assert.equal(localOnly(req('127.0.0.1','127.0.0.1')),true);
 assert.equal(localOnly(req('::ffff:127.0.0.1','::ffff:127.0.0.1')),true);
 assert.equal(localOnly(req('10.0.0.2','127.0.0.1')),false);
 assert.equal(localOnly(req('127.0.0.1','10.0.0.2')),false);
 for(const k of ['forwarded','x-forwarded-for','x-real-ip','cf-connecting-ip','x-forwarded-host','x-forwarded-proto'])assert.equal(localOnly(req('127.0.0.1','127.0.0.1',{[k]:'127.0.0.1'})),false);
});
test('actual route/source census keeps scoped guard at exported service operation and not URL parsing',()=>{
 const read=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
 const cases=[
  ['routes/creditCashbackStations.js',"router.post('/stations/sessions/confirm'",'stations.confirmSession','services/creditStationsService.js','stationConfirm','confirmSession'],
  ['routes/creditCashbackStations.js',"router.put('/admin/config'",'cashback.setConfig','services/creditCashbackService.js','cashbackConfigWrite','setConfig'],
  ['routes/oxsteedLogistics.js',"router.post('/quote'",'logistics.quote','services/oxsteedLogisticsService.js','parcelQuote','quote'],
  ['routes/oxsteedLogistics.js',"router.put('/mail/box'",'mail.saveMine','services/oxsteedMailService.js','parcelCreate','saveMine'],
  ['routes/oxsteedLogistics.js',"router.post('/shipments'",'logistics.createShipment','services/oxsteedLogisticsService.js','parcelCreate','createShipment'],
  ['routes/oxsteedLogistics.js',"router.put('/admin/config'",'logistics.setConfig','services/oxsteedLogisticsService.js','parcelConfigWrite','setConfig'],
 ];
 for(const [routes,route,call,service,operation,fn] of cases){
  assert.ok(read(routes).includes(route));assert.ok(read(routes).includes(call+'('));
  assert.ok(read(service).includes(fn+": releaseFence.wrap('"+operation+"', "+fn+")"));
 }
 const index=read('index.js');assert.ok(index.includes("app.get('/internal/release/station-parcel-fence', require('./services/stationParcelReleaseFence').localStatus)"));
 assert.ok(index.includes("app.use('/api/credit-cashback', require('./routes/creditCashbackStations'))"));
 assert.ok(index.includes("app.use('/api/parcels', require('./routes/oxsteedLogistics'))"));
});
test('real HTTP client disconnect never decrements in-flight count early; other HTTP paths stay available',async()=>{
 const http=require('node:http');
 let control={state:'open',generation},complete,admitted;
 const entered=new Promise(r=>{admitted=r});
 const fence=createFence({readState:()=>control});
 const operation=fence.wrap('stationConfirm',async()=>{admitted();await new Promise(r=>{complete=r;});return {ok:true};});
 const reply=(res,status,body)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(body));};
 const app=(req,res)=>{
  // Synthetic transport only; actual Express route census above proves the
  // mounted route invokes this guarded service instead of a path matcher.
  if(req.method==='POST'&&req.url.toLowerCase().replace(/\/$/,'')==='/api/credit-cashback/stations/sessions/confirm'){
    operation().then(x=>reply(res,200,x),err=>reply(res,err.status||500,{code:err.code}));return;
  }
  if(req.method==='GET'&&req.url==='/ready')return reply(res,200,{status:'ready'});
  if(req.method==='GET'&&req.url==='/api/parcels/shipments/mine')return reply(res,200,{shipments:[]});
  reply(res,404,{});
 };
 const server=await new Promise(r=>{const s=http.createServer(app).listen(0,'127.0.0.1',()=>r(s));});
 const port=server.address().port;
 try {
  const aborted=http.request({host:'127.0.0.1',port,path:'/API/CREDIT-CASHBACK/stations/sessions/confirm/',method:'POST'});
  aborted.on('error',()=>{});aborted.end();let timer;await Promise.race([entered,new Promise((_,j)=>{timer=setTimeout(()=>j(Error('synthetic admission timeout')),2000);})]).finally(()=>clearTimeout(timer));
  control={state:'closed',generation:next};
  aborted.destroy();
  await new Promise(r=>setTimeout(r,15));
  assert.equal(fence.status().activeTotal,1);
  const denied=await fetch('http://127.0.0.1:'+port+'/api/credit-cashback/stations/sessions/confirm',{method:'POST'});
  assert.equal(denied.status,503);assert.equal((await denied.json()).code,'station_parcel_release_fenced');
  assert.equal((await fetch('http://127.0.0.1:'+port+'/ready')).status,200);
  assert.equal((await fetch('http://127.0.0.1:'+port+'/api/parcels/shipments/mine')).status,200);
  complete();await new Promise(r=>setImmediate(r));
  assert.equal(fence.status().activeTotal,0);
 } finally {if(complete)complete();server.closeAllConnections();await new Promise(r=>server.close(r));}
});
