'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const {createPad,createQueue,createLocalServer,createRemote}=require('./printed-credit-pad-gui.cjs');
const TERM='fixture-pad',ID='11111111-1111-4111-8111-111111111111',ED='22222222-2222-4222-8222-222222222222';
const {publicKey,privateKey}=crypto.generateKeyPairSync('ed25519');
const exact={id:ID,editionId:ED,merchant:'Fixture merchant',amountMinor:1250,currencyCode:'HTG',terminal:TERM,last4:'1234',state:'confirm',reserveAvailable:true};
const signed=(s={...exact,state:'reserved'})=>{
 const p={iss:'oxsteed-credit',purpose:'reserved-checkout-v1',sale:s.id,ref:s.editionId,terminal:TERM,merchant:s.merchant,amount:s.amountMinor,currency:s.currencyCode,exp:new Date(Date.now()+300000).toISOString()};
 const b=Buffer.from(JSON.stringify(p)).toString('base64url');return {...s,ticket:b+'.'+crypto.sign(null,Buffer.from(b),privateKey).toString('base64url')};
};
const err=code=>Object.assign(Error(code),{code});
const setup=t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pad-gui-'));fs.chmodSync(dir,0o700);t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 return {dir,queue:createQueue(dir)};
};
const paid=()=>({...exact,state:'paid',transactionId:'fixture-journal',paidAt:new Date().toISOString()});
test('lost reservation response survives restart; reconnection captures exactly once with signed ticket, never stored PIN',async t=>{
 const {dir,queue}=setup(t);let s=exact,offline=false,charges=0;const calls=[];
 const call=async(action,data)=>{
  calls.push({action,data});
  if(offline)throw err('offline');
  if(action==='review')return s;
  if(action==='reserve'){s=signed();offline=true;throw err('offline');}
  if(action==='capture'){charges++;assert.equal(data.pin,undefined);assert.equal(data.ticket,s.ticket);s=paid();return s;}
 };
 let pad=createPad({terminal:TERM,call,queue,verifyKey:publicKey});
 await assert.rejects(pad.approve({reviewed:await pad.review(ID),operation:'reserve',pin:'654321'}),{code:'offline'});
 const persisted=JSON.parse(fs.readFileSync(path.join(dir,ID+'.json'),'utf8'));assert.equal(persisted.kind,'reserve');assert.equal(persisted.pin,undefined);assert.ok(!JSON.stringify(persisted).includes('654321'));
 await pad.sync();assert.equal(charges,0);assert.equal(queue.list().length,1);
 offline=false;pad=createPad({terminal:TERM,call,queue:createQueue(dir),verifyKey:publicKey});
 await Promise.all([pad.sync(),pad.sync()]);assert.equal(charges,1);assert.equal(queue.list().length,0);assert.equal((await pad.review(ID)).state,'paid');
 assert.equal(calls.filter(c=>c.action==='reserve').length,1);
});
test('uncertain online payment never auto-approves and only matching posted receipt clears intent',async t=>{
 const {queue}=setup(t);let state=exact,approvals=0,online=true;
 const pad=createPad({terminal:TERM,queue,call:async(action)=>{
  if(!online)throw err('offline');
  if(action==='review')return state;
  if(action==='approve'){approvals++;online=false;throw err('offline');}
  throw Error('Unexpected action');
 }});
 await assert.rejects(pad.approve({reviewed:await pad.review(ID),operation:'pay',pin:'654321'}),{code:'offline'});
 online=true;await pad.sync();assert.equal(approvals,1);assert.equal(queue.list().length,1);
 state={...paid(),amountMinor:500};await pad.sync();assert.equal(queue.list().length,1);
 state={...paid(),transactionId:null};await pad.sync();assert.equal(queue.list().length,1);
 state=paid();await pad.sync();assert.equal(queue.list().length,0);assert.equal(approvals,1);
});
test('forged/expired ticket never captures; terminal cancellation clears queue only after remote confirmation',async t=>{
 const {queue}=setup(t);let s={...signed(),ticket:'fake.signature'},captures=0;
 queue.put({...exact,kind:'reserve'});
 const pad=createPad({terminal:TERM,queue,verifyKey:publicKey,call:async(action)=>{if(action==='review')return s;captures++;throw Error('Unexpected capture');}});
 await pad.sync();assert.equal(captures,0);assert.equal(queue.list().length,1);
 s={...exact,state:'cancelled'};await pad.sync();assert.equal(queue.list().length,0);
});
test('local server refuses cross-origin/DNS rebinding and exposes only reviewed terms, not device secrets or tickets',async t=>{
 const {queue}=setup(t);let state=exact,calls=0;
 const pad=createPad({terminal:TERM,queue,verifyKey:publicKey,call:async(action,input)=>{
  if(action==='review')return state;
  assert.equal(action,'reserve');assert.equal(input.pin,'654321');calls++;state=signed();return state;
 }});
 const local=createLocalServer({pad,port:0,nonce:'fixture-local-session'});const origin=await local.listen();t.after(()=>local.close());
 const response=await fetch(origin);assert.equal(response.status,200);assert.ok((await response.text()).includes('fixture-local-session'));assert.match(response.headers.get('content-security-policy'),/frame-ancestors 'none'/);
 const post=(route,body,headers={})=>fetch(origin+'/local/'+route,{method:'POST',headers:{'Content-Type':'application/json',Origin:origin,'X-Pad-Session':'fixture-local-session',...headers},body:JSON.stringify(body)});
 assert.equal((await post('review',{id:ID},{Origin:'https://evil.invalid'})).status,403);
 assert.equal((await post('review',{id:ID},{'X-Pad-Session':'wrong'})).status,403);
 assert.equal(await new Promise((resolve,reject)=>{const req=require('node:http').request(origin+'/local/review',{method:'POST',headers:{Host:'evil.invalid','Content-Type':'application/json',Origin:origin,'X-Pad-Session':'fixture-local-session'}},res=>{res.resume();resolve(res.statusCode);});req.on('error',reject);req.end(JSON.stringify({id:ID}));}),403);
 const r=await (await post('review',{id:ID})).json();assert.equal(r.sale.amountMinor,1250);assert.equal(r.sale.editionId,undefined);assert.equal(r.sale.ticket,undefined);
 assert.equal((await post('approve',{id:ID,grant:r.grant,operation:'reserve',pin:'654321',confirmed:false})).status,409);assert.equal(calls,0);
 const approved=await (await post('approve',{id:ID,grant:r.grant,operation:'reserve',pin:'654321',confirmed:true,amountMinor:1})).json();
 assert.equal(approved.sale.state,'reserved');assert.equal(approved.sale.amountMinor,1250);assert.equal(approved.sale.ticket,undefined);assert.equal(calls,1);
});
test('HTTPS remote adapter sends only dedicated token, omits cookies, and checks terminal and posted receipt',async()=>{
 const secret='s'.repeat(43);let terminal=TERM;
 const call=createRemote({origin:'https://example.invalid',terminal:TERM,secret,fetchImpl:async(url,options)=>{
  assert.equal(url.href,'https://example.invalid/api/oxsteed-credit/printed/pad/review');assert.equal(options.redirect,'error');assert.equal(options.credentials,'omit');
  assert.equal(options.headers['X-Oxsteed-Print-Pad'],secret);assert.equal(options.headers.Authorization,undefined);assert.equal(options.headers.Cookie,undefined);
  return {ok:true,json:async()=>({...paid(),terminal})};
 }});
 await call('review',{id:ID});terminal='wrong';await assert.rejects(call('review',{id:ID}),{code:'invalid_receipt'});
 assert.throws(()=>createRemote({origin:'http://example.invalid',terminal:TERM,secret}),{code:'configuration'});
});
test('private device diagnostics are read-only, reject unsafely configured or corrupt queues, and never expose pending sale details',async t=>{
 const {dir,queue}=setup(t);const actions=[];
 queue.put({...exact,kind:'pay'});
 const pad=createPad({terminal:TERM,queue,verifyKey:publicKey,call:async(action,input)=>{
   actions.push(action);assert.equal(action,'readiness');assert.deepEqual(input,{});
   return {paired:true,currencyCode:'HTG',reservationConfigured:true};
 }});
 assert.deepEqual(await pad.diagnostics(),{queueReadable:true,pending:1,connection:'paired',currencyCode:'HTG',reservationConfigured:true,reservationKeyAvailable:true});
 assert.deepEqual(fs.readdirSync(dir),[ID+'.json']);
 const local=createLocalServer({pad,port:0,nonce:'fixture-setup'});const origin=await local.listen();t.after(()=>local.close());
 const endpoint=origin+'/local/diagnostics',headers={'Content-Type':'application/json',Origin:origin,'X-Pad-Session':'fixture-setup'};
 assert.equal((await fetch(endpoint,{method:'POST',headers:{...headers,'X-Pad-Session':'bad'},body:'{}'})).status,403);
 assert.equal((await fetch(endpoint,{method:'POST',headers,body:JSON.stringify({id:ID,pin:'654321'})})).status,409);
 const result=await (await fetch(endpoint,{method:'POST',headers,body:'{}'})).json();
 assert.equal(result.pending,1);assert.equal(JSON.stringify(result).includes(ID),false);
 fs.writeFileSync(path.join(dir,ID+'.json'),'corrupt pending record');
 assert.equal((await pad.diagnostics()).queueReadable,false);
 assert.equal(fs.readFileSync(path.join(dir,ID+'.json'),'utf8'),'corrupt pending record');
 assert.deepEqual(actions,['readiness','readiness','readiness']);
});
test('remote readiness validates exact terminal and uses only paired token and empty read-only body',async()=>{
 let terminal=TERM;
 const call=createRemote({origin:'https://example.invalid',terminal:TERM,secret:'x'.repeat(43),fetchImpl:async(url,opt)=>{
  assert.equal(url.pathname,'/api/oxsteed-credit/printed/pad/readiness');assert.equal(opt.body,'{}');assert.equal(opt.credentials,'omit');
  return {ok:true,json:async()=>({terminal,paired:true,currencyCode:'HTG',reservationConfigured:false,ignored:'private'})};
 }});
 assert.deepEqual(await call('readiness',{}),{paired:true,currencyCode:'HTG',reservationConfigured:false});
 terminal='wrong';await assert.rejects(call('readiness',{}),{code:'configuration'});
});

// Simulate the durable queue boundary for receipt transitions on any OS.
// POSIX permission, restart and fsync tests above exercise the disk adapter.
function pendingIntent(){
 let pending={...exact,kind:'pay'};
 return {get:()=>pending,remove:()=>{pending=null;},list:()=>pending?[ID]:[],
  put:()=>assert.fail('A pending payment must never be resubmitted')};
}
test('partial and full external refunds recover an interrupted payment without a second debit',async()=>{
 for(const total of [325,1250]){
  const queue=pendingIntent(),actions=[];
  const adjusted={...paid(),state:total===1250?'refunded':'partially_refunded',reconciliationRequired:false,
   totalRefundMinor:total,externalRefundMinor:total,merchantNetMinor:1250-total,refundId:null};
  const pad=createPad({terminal:TERM,queue,call:async action=>{actions.push(action);return adjusted;}});
  await pad.sync();
  assert.deepEqual(actions,['review']);assert.equal(pad.pending(),0);
  const shown=require('./printed-credit-pad-gui.cjs').publicReceipt(await pad.review(ID));
  assert.equal(shown.state,adjusted.state);assert.equal(shown.totalRefundMinor,total);
  assert.equal(shown.transactionId,undefined);
 }
});
test('inconsistent journal evidence stays pending and review never resubmits a PIN',async()=>{
 const queue=pendingIntent(),actions=[];
 let state=exact;
 const pad=createPad({terminal:TERM,queue,call:async action=>{actions.push(action);return state;}});
 await assert.rejects(pad.approve({reviewed:exact,operation:'pay',pin:'654321'}),{code:'unknown'});
 const full={...paid(),state:'refunded',totalRefundMinor:1250,merchantNetMinor:0,externalRefundMinor:1250,reconciliationRequired:false};
 for(const change of [{merchantNetMinor:1},{externalRefundMinor:0},{state:'partially_refunded'},
  {state:'reconciliation_required',reconciliationRequired:true},{reconciliationRequired:true},{paidAt:null},{transactionId:null},{id:ED}]){
  state={...full,...change};await pad.sync();assert.equal(pad.pending(),1);
 }
 state={...full,refundId:'terminal-refund',externalRefundMinor:0};
 await pad.sync();assert.equal(pad.pending(),0);
 assert.ok(actions.every(action=>action==='review'));
});
test('a definitive reserve cap refusal leaves no uncertain authorization',async()=>{
 let pending=null;
 const queue={get:()=>pending,put:s=>{pending=s;},remove:()=>{pending=null;},list:()=>pending?[ID]:[]};
 const call=createRemote({origin:'https://example.invalid',terminal:TERM,secret:'z'.repeat(43),
  fetchImpl:async url=>url.pathname.endsWith('/review')?{ok:true,json:async()=>exact}:
    {ok:false,status:409,json:async()=>({code:'credit_print_reserve_limit'})}});
 const pad=createPad({terminal:TERM,queue,call,verifyKey:publicKey});
 await assert.rejects(pad.approve({reviewed:exact,operation:'reserve',pin:'123456'}),{code:'reservation'});
 assert.equal(pad.pending(),0);
});
test('a terminal policy change during review blocks reserve before PIN submission',async()=>{
 const calls=[],queue=pendingIntent();queue.remove();
 const pad=createPad({terminal:TERM,queue,verifyKey:publicKey,call:async action=>{
  calls.push(action);return {...exact,reserveAvailable:false};
 }});
 await assert.rejects(pad.approve({reviewed:exact,operation:'reserve',pin:'123456'}),{code:'reservation'});
 assert.deepEqual(calls,['review']);assert.equal(pad.pending(),0);
});
