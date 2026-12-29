'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {FILE,CHECKSUM,capturePricingBaseline,applyPricingFence,verifyRetainedRollbackSchema}=require('./pricing-scope-schema-bridge.cjs');
const migrationBytes=fs.readFileSync(path.join(__dirname,'../server/migrations',FILE));
const sha='a'.repeat(40),targetSha='b'.repeat(40),tree='c'.repeat(40),image=x=>'sha256:'+x.repeat(64),h=x=>x.repeat(64);
const base={sha,digest:image('a'),schema:2},target={sha:targetSha,digest:image('b'),schema:3};
const checks={ok:true,sha:targetSha,required:21,passed:21,failed:[],waiting:[]};
const plan={kind:'reviewed_additive_schema_bridge',base,target,tree,migrations:{[FILE]:CHECKSUM},checks};
const approval={scope:'pricing-publication-fence',ownerApproved:true,completeOldStop:true,retainFenceOnRollback:true,base,target,tree,migrationChecksum:CHECKSUM,controllerSha:'d'.repeat(40)};
const baseCatalog=[{filename:'001_core.sql',checksum:h('a')},{filename:'026b_old.sql',checksum:h('b')}];
const targetCatalog=[...baseCatalog,{filename:FILE,checksum:CHECKSUM}];
const baseline={rules:'16',audits:'4',quotes:'7',quoteMax:'9',scoped:'2',ruleDigest:h('c'),auditDigest:h('d')};
const fDigest=h('e');
function fixture(fault={}){
 const state={applied:false,trigger:false,committed:false};let staged=null,gateCalls=0;
 const trace=[],journals=[];
 const okGate={defaultSha:targetSha,tree,checks,ordinaryInhibited:true,allIngressClosed:true,oldListenersStopped:true,oldPoolsDrained:true,
  unknownSessions:0,queuedWrites:0,soleWorkerStopped:true,noCompetingMigrations:true,backupAndRestoreVerified:true,rollbackBridgeVerified:true,providerDrainVerified:true,
  ingress:Object.fromEntries(['website','api','cloud-edge','mac-edge','cloud-direct','mac-direct','worker-direct'].map(k=>[k,true])),rollbackOldCodeSha:base.sha,rollbackBridgeDigest:image('c'),rollbackCompatibilityManifest:{[FILE]:CHECKSUM}};
 function client(pid,readOnly){
  let tx=false;
  return {pid,async query(sql,args){
   trace.push({pid,sql});
   if(sql.startsWith('BEGIN')){tx=true;if(!readOnly)staged={...state};return{rows:[]};}
   if(sql.startsWith('SET LOCAL '))return {rows:[]};
   if(sql.startsWith('SELECT pg_try_advisory'))return{rows:[{locked:!fault.advisory}]};
   if(sql.startsWith('LOCK TABLE')){if(fault.lock)throw Error('private locked diagnostic');return{rows:[]};}
   if(sql.includes('pg_current_xact_id'))return{rows:[{pid,xid:fault.lockLost&&trace.filter(x=>x.sql.includes('pg_current_xact_id')).length>1?'94':'93',held:4}]};
   if(sql==='SELECT pg_backend_pid() AS pid')return{rows:[{pid}]};
   if(sql.startsWith('SELECT filename,status,checksum')){
    const s=readOnly?state:staged,c=s.applied?targetCatalog:baseCatalog;
    const rows=c.map(r=>({...r,status:'applied'}));
    if(fault.marker&&!readOnly&&!s.applied)rows[0].checksum=h('f');
    return {rows};
   }
   if(sql.startsWith('SELECT (SELECT count(*)::text')){
    return {rows:[{rules:baseline.rules,audits:baseline.audits,quotes:baseline.quotes,quote_max:baseline.quoteMax,scoped:baseline.scoped}]};
   }
   if(sql.startsWith('SELECT (SELECT encode(sha256')){
    const s=readOnly?state:staged;
    let rule_digest=baseline.ruleDigest;
    if(fault.baseline&&!s.applied||fault.changed&&s.applied&&!readOnly||fault.postChanged&&readOnly&&s.applied)rule_digest=h('f');
    return {rows:[{rule_digest,audit_digest:baseline.auditDigest}]};
   }
   if(sql.includes('FROM pg_trigger t JOIN pg_proc')){
    const s=readOnly?state:staged;
    return {rows:s.trigger?[{tgenabled:'O',tgtype:fault.trigger?23:31,prosecdef:false,nspname:'public',
      proname:'guard_pricing_scope_publication',proconfig:['search_path=pg_catalog, public, pg_temp'],
      public_execute_revoked:true,function_digest:fDigest}]:[]};
   }
   if(sql.startsWith('SELECT count(*)::int n FROM pg_proc'))return{rows:[{n:(readOnly?state:staged).trigger?1:0}]};
   if(sql.includes('CREATE OR REPLACE FUNCTION public.guard_pricing_scope_publication')){
    assert.equal(readOnly,false);assert.equal(tx,true);assert.equal(sql.includes('BEGIN;'),false);
    if(fault.ddl)throw Error('mock private DB error');
    staged.trigger=true;return{rows:[]};
   }
   if(sql.startsWith('INSERT INTO public._migrations')){
    assert.equal(readOnly,false);assert.deepEqual(args,[FILE,CHECKSUM]);assert.equal(staged.trigger,true);
    staged.applied=true;if(fault.markerInsert)throw Error('mock private marker fault');return{rows:[]};
   }
   if(sql==='COMMIT'){
    if(!readOnly){Object.assign(state,staged,{committed:true});if(fault.commitAck)throw Error('mock secret ack failure');}
    tx=false;return{rows:[]};
   }
   if(sql==='ROLLBACK'){if(!readOnly)staged=null;tx=false;return{rows:[]};}
   throw Error('Unexpected synthetic query');
  },async release(){trace.push({pid,sql:'RELEASE'});}};
 }
 const writer=client(111,false),ops={
  async proveGate(p,context){gateCalls++;assert.equal(p.target.sha,targetSha);assert.equal(context.phase,['before_transaction','under_lock','after_commit'][gateCalls-1]);assert.equal(context.schemaBackendPid,gateCalls===1?null:111);if(fault.gate===gateCalls)return {...okGate,challenge:context.challenge,operationNonce:context.operationNonce,observedAt:new Date().toISOString(),ordinaryInhibited:false};return {...okGate,challenge:context.challenge,operationNonce:context.operationNonce,observedAt:new Date().toISOString()};},
  async record(r){journals.push(r);return r.status!==fault.journal;},
  async openIndependentReadClient(){return client(fault.samePid?111:222,true);}
 };
 return {state,trace,journals,writer,ops,read:()=>client(333,true),args:{client:writer,plan,approval,baseCatalog,targetCatalog,migrationBytes,expectedBaseline:baseline,operationNonce:'f'.repeat(64),ops}};
}
function statuses(x){return x.journals.map(r=>r.status);}
test('exact rule/audit digests, marker and installed trigger commit together under verified table+advisory lock; independent postflight',async()=>{
 const x=fixture();const receipt=await applyPricingFence(x.args);
 assert.equal(receipt.ok,true);assert.deepEqual(receipt.base,base);assert.deepEqual(receipt.target,target);assert.equal(receipt.tree,tree);assert.equal(receipt.operationNonce,x.args.operationNonce);assert.deepEqual(receipt.baselineProof,baseline);assert.equal(receipt.observerResumeAuthorized,false);assert.equal(x.state.applied,true);assert.equal(x.state.trigger,true);
 const writer=x.trace.filter(q=>q.pid===111).map(q=>q.sql);
 assert.ok(writer[0]==='BEGIN');assert.ok(writer.findIndex(q=>q.startsWith('LOCK TABLE'))<writer.findIndex(q=>q.startsWith('SELECT filename')));
 assert.ok(writer.findIndex(q=>q.includes('CREATE OR REPLACE FUNCTION'))<writer.findIndex(q=>q.startsWith('INSERT INTO public._migrations')));
 assert.ok(writer.filter(q=>q.includes('pg_current_xact_id')).length===2);
 assert.equal(writer.at(-1),'COMMIT');
 const independent=x.trace.filter(q=>q.pid===222).map(q=>q.sql);
 assert.equal(independent[0],'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');assert.equal(independent.at(-1),'RELEASE');
 assert.deepEqual(statuses(x),['schema_transaction_pending','schema_commit_pending','schema_postflight_pending','schema_verified_keep_closed']);
 const r=await verifyRetainedRollbackSchema({client:x.read(),plan,baseCatalog,targetCatalog,expectedBaseline:baseline,functionDigest:fDigest,
  rollbackProof:{oldCodeSha:base.sha,bridgeImageDigest:image('c'),compatibilityManifest:{[FILE]:CHECKSUM},compatibilityVerified:true,observerInhibited:true}});
 assert.deepEqual(r,{ok:true,retainedSchemaVerified:true,oldImageRuntimeNotAttested:true,observerResumeAuthorized:false});
 assert.equal(x.state.applied,true);
 assert.ok(x.trace.filter(q=>q.pid===333).every(q=>/^(BEGIN|SET LOCAL|SELECT|COMMIT|ROLLBACK)/.test(q.sql)));
});
test('independent baseline is read-only and requires exact old catalog and no fence',async()=>{
 const x=fixture();const r=await capturePricingBaseline({client:x.read(),plan,baseCatalog,targetCatalog});
 assert.deepEqual(r,baseline);assert.ok(x.trace.every(q=>/^(BEGIN|SET LOCAL|SELECT|COMMIT|ROLLBACK)/.test(q.sql)));
 assert.equal(x.state.applied,false);
});
test('refuse stale default/approval, wrong hash/catalog or absent gate before any DDL',async()=>{
 for(const override of [
  {approval:{...approval,ownerApproved:false}},
  {plan:{...plan,checks:{...checks,sha}}},
  {migrationBytes:Buffer.from('wrong')},
  {targetCatalog:[...targetCatalog.slice(0,2),{filename:FILE,checksum:h('f')}]}
 ]){
  const x=fixture();await assert.rejects(applyPricingFence({...x.args,...override}),/Pricing schema bridge refused/);assert.equal(x.trace.length,0);
 }
 const x=fixture({gate:1});await assert.rejects(applyPricingFence(x.args),{code:'pricing_bridge_gate'});
 assert.equal(x.trace.length,0);assert.equal(statuses(x).at(-1),'schema_refused_keep_closed');
});
test('NOWAIT/advisory, drift, old marker, DDL/marker failure, trigger mismatch, gate/lock loss roll back exact uncommitted changes',async()=>{
 for(const fault of [{lock:true},{advisory:true},{baseline:true},{marker:true},{ddl:true},{markerInsert:true},{changed:true},{trigger:true},{gate:2},{lockLost:true},{journal:'schema_commit_pending'}]){
  const x=fixture(fault);await assert.rejects(applyPricingFence(x.args),/Pricing schema bridge refused/);
  assert.equal(x.state.applied,false);assert.equal(x.state.trigger,false);assert.equal(x.state.committed,false);
  assert.equal(x.trace.filter(q=>q.pid===111).at(-1).sql,'ROLLBACK');
  assert.notEqual(statuses(x).at(-1),'schema_verified_keep_closed');
 }
});
test('lost commit acknowledgment or independent postflight failure remains fenced, never auto-rolls back/retries',async()=>{
 for(const fault of [{commitAck:true},{samePid:true},{postChanged:true},{gate:3},{journal:'schema_postflight_pending'}]){
  const x=fixture(fault);await assert.rejects(applyPricingFence(x.args),{code:'pricing_bridge_commit_or_postflight_uncertain'});
  assert.equal(x.state.committed,true);assert.equal(x.state.trigger,true);assert.equal(x.state.applied,true);
  assert.equal(x.trace.filter(q=>q.pid===111&&q.sql==='COMMIT').length,1);
  // same-pid injected reader may end its own read-only tx, but writer did
  // not attempt automatic rollback after uncertain commit.
  if(!fault.samePid)assert.equal(x.trace.some(q=>q.pid===111&&q.sql==='ROLLBACK'),false);
  assert.equal(statuses(x).at(-1),'schema_reconciliation_required');
  assert.ok(x.journals.every(r=>r.observerResumeAuthorized===false));
 }
});

test('native transaction refuses malformed operation nonce, stale/replayed gate proof before DDL',async()=>{
 const invalid=fixture();await assert.rejects(applyPricingFence({...invalid.args,operationNonce:'bad'}),{code:'pricing_bridge_input'});assert.equal(invalid.state.applied,false);
 for(const fault of ['challenge','operationNonce','observedAt']){
  const x=fixture(),fn=x.ops.proveGate;
  x.ops.proveGate=async(p,c)=>{const proof=await fn(p,c);return {...proof,[fault]:fault==='observedAt'?'2020-01-01T00:00:00Z':'0'.repeat(64)};};
  await assert.rejects(applyPricingFence(x.args),{code:'pricing_bridge_gate'});assert.equal(x.state.applied,false);
 }
});
