'use strict';
// Source-only, explicit injected operator boundary. No CLI, env, credentials,
// network, actual host control or provider. Never wire into ordinary release.
const crypto=require('node:crypto');
const FILE='20261229124900_pricing_scope_publication_fence.sql';
const CHECKSUM='0888ffdc9a78fdcdc447a09b4eea95535c23025a00d657d5a0c099548c8538dd';
const SHA=/^[a-f0-9]{40}$/,HASH=/^[a-f0-9]{64}$/,DIGEST=/^sha256:[a-f0-9]{64}$/;
const INGRESS=['website','api','cloud-edge','mac-edge','cloud-direct','mac-direct','worker-direct'];
const TABLES=['public._migrations','public.pricing_quotes','public.pricing_rule_audit','public.pricing_rules'];
const LOCK_SQL='LOCK TABLE '+TABLES.join(', ')+' IN ACCESS EXCLUSIVE MODE NOWAIT';
const SETTINGS="SET LOCAL lock_timeout='1s'; SET LOCAL statement_timeout='10s'; SET LOCAL idle_in_transaction_session_timeout='30s'; SET LOCAL TimeZone='UTC'; SET LOCAL DateStyle='ISO, YMD'";
const MARKERS='SELECT filename,status,checksum FROM public._migrations ORDER BY filename';
const CARDINALITY="SELECT (SELECT count(*)::text FROM public.pricing_rules) rules,(SELECT count(*)::text FROM public.pricing_rule_audit) audits,(SELECT count(*)::text FROM public.pricing_quotes) quotes,(SELECT max(id)::text FROM public.pricing_quotes) quote_max,(SELECT count(*)::text FROM public.pricing_rules WHERE (country IS NOT NULL OR currency IS NOT NULL) AND status IN ('active','superseded')) scoped";
const DIGESTS="SELECT (SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.id)::text,'[]'),'UTF8')),'hex') FROM public.pricing_rules r) rule_digest,(SELECT encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.id)::text,'[]'),'UTF8')),'hex') FROM public.pricing_rule_audit a) audit_digest";
const CATALOG=`SELECT t.tgenabled::text,t.tgtype::int,p.prosecdef,n.nspname,p.proname,p.proconfig,
  NOT EXISTS(SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
    WHERE a.grantee=0 AND a.privilege_type='EXECUTE') public_execute_revoked,
  encode(sha256(convert_to(pg_get_functiondef(p.oid),'UTF8')),'hex') function_digest
 FROM pg_trigger t JOIN pg_proc p ON p.oid=t.tgfoid JOIN pg_namespace n ON n.oid=p.pronamespace
 WHERE t.tgrelid='public.pricing_rules'::regclass AND t.tgname='pricing_scope_publication_fence' AND NOT t.tgisinternal`;
const FUNCTION_COUNT="SELECT count(*)::int n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname='public' AND p.proname='guard_pricing_scope_publication' AND p.pronargs=0";
function fail(code){throw Object.assign(Error('Pricing schema bridge refused'),{code:'pricing_bridge_'+code});}
function identity(x){return x&&SHA.test(x.sha)&&DIGEST.test(x.digest)&&Number.isSafeInteger(x.schema)&&x.schema>0;}
function same(a,b){return identity(a)&&identity(b)&&a.sha===b.sha&&a.digest===b.digest&&a.schema===b.schema;}
function exact(obj,keys){return obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).sort().join(',')===[...keys].sort().join(',');}
function approvedChecks(p,sha){return p?.ok===true&&p.sha===sha&&Number.isInteger(p.required)&&p.required>=21&&p.passed===p.required&&Array.isArray(p.failed)&&!p.failed.length&&Array.isArray(p.waiting)&&!p.waiting.length;}
function requirePlan(plan,approval){
 if(!plan||plan.kind!=='reviewed_additive_schema_bridge'||!identity(plan.base)||!identity(plan.target)||
   plan.target.sha===plan.base.sha||plan.target.schema!==plan.base.schema+1||!SHA.test(plan.tree)||
   !exact(plan.migrations,[FILE])||plan.migrations[FILE]!==CHECKSUM||!approvedChecks(plan.checks,plan.target.sha))fail('plan');
 if(!approval||approval.ownerApproved!==true||approval.completeOldStop!==true||approval.retainFenceOnRollback!==true||
   approval.scope!=='pricing-publication-fence'||!same(approval.base,plan.base)||!same(approval.target,plan.target)||
   approval.tree!==plan.tree||approval.migrationChecksum!==CHECKSUM||!SHA.test(approval.controllerSha))fail('approval');
}
function normalizeCatalog(rows,n){
 if(!Array.isArray(rows)||rows.length!==n)fail('catalog');
 const result=new Map();
 for(const r of rows){
  if(!exact(r,['filename','checksum'])||typeof r.filename!=='string'||!/^\d{1,14}[a-z]*_[a-zA-Z0-9_\-]+\.sql$/.test(r.filename)||
    !HASH.test(r.checksum)||result.has(r.filename))fail('catalog');
  result.set(r.filename,r.checksum);
 }
 return result;
}
function requiredCatalogs(plan,baseCatalog,targetCatalog){
 const a=normalizeCatalog(baseCatalog,plan.base.schema),b=normalizeCatalog(targetCatalog,plan.target.schema);
 if(a.has(FILE)||b.get(FILE)!==CHECKSUM||[...a].some(([f,h])=>b.get(f)!==h))fail('catalog_delta');
 return {base:a,target:b};
}
function reviewedSql(bytes){
 if(!Buffer.isBuffer(bytes)||crypto.createHash('sha256').update(bytes).digest('hex')!==CHECKSUM)fail('sql_checksum');
 // The exact allowlisted file is transaction-wrapped. No arbitrary SQL
 // accepted; marker and stripped body will share ONE dedicated transaction.
 const result=/^(?:\s|--[^\n]*\n)*BEGIN;([\s\S]+)\nCOMMIT;\s*$/i.exec(bytes.toString('utf8'));
 if(!result)fail('sql_wrapper');
 const executable=result[1].replace(/--[^\n]*/g,'').replace(/\$\$[\s\S]*?\$\$/g,'');
 if(/(?:^|;)\s*(?:BEGIN|START\s+TRANSACTION|COMMIT|END|ROLLBACK|ABORT|PREPARE\s+TRANSACTION)\b/i.test(executable))fail('sql_wrapper');
 return result[1];
}
async function only(client,query,params){
 const r=await client.query(query,params);
 if(!Array.isArray(r?.rows)||r.rows.length!==1)fail('readback');
 return r.rows[0];
}
function numeric(value,max){return typeof value==='string'&&/^(0|[1-9]\d*)$/.test(value)&&Number.isSafeInteger(Number(value))&&Number(value)<=max;}
function validSnapshot(s){
 return exact(s,['rules','audits','quotes','quoteMax','scoped','ruleDigest','auditDigest'])&&numeric(s.rules,10000)&&
 numeric(s.audits,100000)&&numeric(s.quotes,Number.MAX_SAFE_INTEGER)&&numeric(s.scoped,Number(s.rules))&&
 (s.quoteMax===null||typeof s.quoteMax==='string'&&/^[1-9]\d{0,18}$/.test(s.quoteMax))&&((s.quotes==='0')===(s.quoteMax===null))&&
 HASH.test(s.ruleDigest)&&HASH.test(s.auditDigest);
}
function equalSnapshot(a,b){return validSnapshot(a)&&validSnapshot(b)&&Object.keys(a).every(k=>a[k]===b[k]);}
async function snapshot(client){
 const c=await only(client,CARDINALITY);
 // Bound expensive aggregate sizes before digesting. No rows returned to
 // controller, only count, max and SHA-256 digests of deterministic JSONB.
 if(!numeric(c.rules,10000)||!numeric(c.audits,100000)||!numeric(c.quotes,Number.MAX_SAFE_INTEGER)||!numeric(c.scoped,Number(c.rules)))fail('snapshot_bound');
 const d=await only(client,DIGESTS);
 const s={rules:c.rules,audits:c.audits,quotes:c.quotes,quoteMax:c.quote_max,scoped:c.scoped,ruleDigest:d.rule_digest,auditDigest:d.audit_digest};
 if(!validSnapshot(s))fail('snapshot');
 return s;
}
async function verifyMarkers(client,expected){
 const {rows}=await client.query(MARKERS);
 if(!Array.isArray(rows)||rows.length!==expected.size)fail('marker_count');
 const seen=new Set();
 for(const row of rows){
  if(!exact(row,['filename','status','checksum'])||row.status!=='applied'||seen.has(row.filename)||!HASH.test(row.checksum)||expected.get(row.filename)!==row.checksum)fail('marker_identity');
  seen.add(row.filename);
 }
}
async function verifyAbsent(client){
 const {rows}=await client.query(CATALOG);
 if(!Array.isArray(rows)||rows.length!==0||(await only(client,FUNCTION_COUNT)).n!==0)fail('preexisting_fence');
}
async function verifyInstalled(client){
 const t=await only(client,CATALOG);
 if(!exact(t,['tgenabled','tgtype','prosecdef','nspname','proname','proconfig','public_execute_revoked','function_digest'])||
   t.tgenabled!=='O'||t.tgtype!==31||t.prosecdef!==false||t.nspname!=='public'||t.proname!=='guard_pricing_scope_publication'||
   !Array.isArray(t.proconfig)||t.proconfig.length!==1||t.proconfig[0]!=='search_path=pg_catalog, public, pg_temp'||
   t.public_execute_revoked!==true||!HASH.test(t.function_digest)||(await only(client,FUNCTION_COUNT)).n!==1)fail('catalog_fence');
 return t.function_digest;
}
async function lockIdentity(client){
 const r=await only(client,`SELECT pg_backend_pid() AS pid,pg_current_xact_id()::text AS xid,
  (SELECT count(*)::int FROM pg_locks WHERE pid=pg_backend_pid() AND locktype='relation'
    AND mode='AccessExclusiveLock' AND granted AND relation=ANY($1::regclass[])) AS held`,[TABLES]);
 if(!Number.isInteger(r.pid)||r.pid<=0||typeof r.xid!=='string'||! /^[1-9]\d{0,19}$/.test(r.xid)||r.held!==TABLES.length)fail('lock_identity');
 return r;
}
async function gate(ops,plan,phase,operationNonce,schemaBackendPid=null){
 // This callback must be independently measured by a pinned owner controller;
 // a boolean or matching object from an untrusted caller is not authorization.
 const challenge=crypto.randomBytes(32).toString('hex'),started=Date.now();
 let p;try{p=await ops.proveGate(plan,Object.freeze({phase,schemaBackendPid,operationNonce,challenge}));}catch{fail('gate');}
 const observed=Date.parse(p?.observedAt);
 if(!p||p.challenge!==challenge||p.operationNonce!==operationNonce||!Number.isFinite(observed)||observed<started||observed>Date.now()||Date.now()-observed>10000||p.defaultSha!==plan.target.sha||p.tree!==plan.tree||!approvedChecks(p.checks,plan.target.sha)||
  p.ordinaryInhibited!==true||p.allIngressClosed!==true||!exact(p.ingress,INGRESS)||INGRESS.some(k=>p.ingress[k]!==true)||p.oldListenersStopped!==true||p.oldPoolsDrained!==true||
  p.unknownSessions!==0||p.queuedWrites!==0||p.soleWorkerStopped!==true||p.noCompetingMigrations!==true||
  p.backupAndRestoreVerified!==true||p.rollbackBridgeVerified!==true||p.rollbackOldCodeSha!==plan.base.sha||
  !DIGEST.test(p.rollbackBridgeDigest)||!exact(p.rollbackCompatibilityManifest,[FILE])||p.rollbackCompatibilityManifest[FILE]!==CHECKSUM||p.providerDrainVerified!==true)fail('gate');
}
async function durable(ops,record){try{if(await ops.record(record)!==true)fail('journal');}catch{fail('journal');}}
async function readPostflight(client,expectedCatalog,expectedSnapshot,expectedFunction,applyPid){
 let begun=false;
 try{
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');begun=true;
  await client.query(SETTINGS);
  const {pid}=await only(client,'SELECT pg_backend_pid() AS pid');
  if(!Number.isInteger(pid)||pid<=0||(applyPid&&pid===applyPid))fail('independent_readback');
  await verifyMarkers(client,expectedCatalog);
  const s=await snapshot(client),f=await verifyInstalled(client);
  if(!equalSnapshot(s,expectedSnapshot)||f!==expectedFunction)fail('postflight_mismatch');
  await client.query('COMMIT');begun=false;
  return {verified:true,independent:true};
 }catch(e){if(begun)await client.query('ROLLBACK').catch(()=>{});throw e;}
}
async function capturePricingBaseline({client,plan,baseCatalog,targetCatalog}){
 // Independently authenticated owner/recovery operator supplies client and
 // pinned catalog. No write query is available in this function.
 if(!plan||plan.kind!=='reviewed_additive_schema_bridge'||!identity(plan.base)||!identity(plan.target)||plan.target.schema!==plan.base.schema+1||
   !exact(plan.migrations,[FILE])||plan.migrations[FILE]!==CHECKSUM)fail('plan');
 const catalogs=requiredCatalogs(plan,baseCatalog,targetCatalog);
 let begun=false;
 try{
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');begun=true;
  await client.query(SETTINGS);
  await verifyMarkers(client,catalogs.base);await verifyAbsent(client);
  const s=await snapshot(client);
  await client.query('COMMIT');begun=false;
  return Object.freeze(s);
 }catch(e){if(begun)await client.query('ROLLBACK').catch(()=>{});fail('baseline');}
}
async function applyPricingFence({client,plan,approval,baseCatalog,targetCatalog,migrationBytes,expectedBaseline,operationNonce,ops}){
 requirePlan(plan,approval);
 // No callback may mutate source/target/approval identities after validation.
 plan=Object.freeze({...plan,base:Object.freeze({...plan.base}),target:Object.freeze({...plan.target}),
   migrations:Object.freeze({...plan.migrations}),checks:Object.freeze({...plan.checks,failed:Object.freeze([]),waiting:Object.freeze([])})});
 approval=Object.freeze({...approval,base:plan.base,target:plan.target});
 const catalogs=requiredCatalogs(plan,baseCatalog,targetCatalog),sql=reviewedSql(migrationBytes);
 if(!HASH.test(operationNonce)||!validSnapshot(expectedBaseline)||!ops||typeof ops.proveGate!=='function'||typeof ops.record!=='function'||
    typeof ops.openIndependentReadClient!=='function')fail('input');
 expectedBaseline=Object.freeze({...expectedBaseline});
 // Only journal explicit metadata, never SQL errors, row contents, env or keys.
 const metadata={scope:approval.scope,base:plan.base,target:plan.target,tree:plan.tree,migration:FILE,checksum:CHECKSUM,retainFenceOnRollback:true,baselineProof:expectedBaseline,operationNonce};
 let begun=false,commitAttempted=false,oldLock,functionDigest,readClient;
 try{
  await gate(ops,plan,'before_transaction',operationNonce);
  await durable(ops,{...metadata,status:'schema_transaction_pending',observerResumeAuthorized:false});
  await client.query('BEGIN');begun=true;
  await client.query(SETTINGS);
  if((await only(client,'SELECT pg_try_advisory_xact_lock(88421931::bigint) AS locked')).locked!==true)fail('advisory_lock');
  await client.query(LOCK_SQL);
  oldLock=await lockIdentity(client);
  await verifyMarkers(client,catalogs.base);await verifyAbsent(client);
  const before=await snapshot(client);
  if(!equalSnapshot(before,expectedBaseline))fail('baseline_changed');
  await client.query(sql);
  await client.query("INSERT INTO public._migrations(filename,status,checksum,started_at,applied_at,error) VALUES($1,'applied',$2,now(),now(),NULL)",[FILE,CHECKSUM]);
  await verifyMarkers(client,catalogs.target);
  functionDigest=await verifyInstalled(client);
  if(!equalSnapshot(await snapshot(client),before))fail('changed_data');
  await gate(ops,plan,'under_lock',operationNonce,oldLock.pid);
  const lock=await lockIdentity(client);
  if(lock.pid!==oldLock.pid||lock.xid!==oldLock.xid)fail('lock_lost');
  await durable(ops,{...metadata,status:'schema_commit_pending',functionDigest,observerResumeAuthorized:false});
  commitAttempted=true;
  await client.query('COMMIT');begun=false;
  // Failed/lost commit ACK is uncertainty, not permission to retry or undo.
  await durable(ops,{...metadata,status:'schema_postflight_pending',functionDigest,observerResumeAuthorized:false});
  await gate(ops,plan,'after_commit',operationNonce,oldLock.pid);
  readClient=await ops.openIndependentReadClient();
  if(!readClient||readClient===client||typeof readClient.release!=='function')fail('independent_readback');
  await readPostflight(readClient,catalogs.target,expectedBaseline,functionDigest,oldLock.pid);
  await readClient.release();readClient=null;
  await durable(ops,{...metadata,status:'schema_verified_keep_closed',functionDigest,observerResumeAuthorized:false});
  return Object.freeze({ok:true,schemaVerified:true,ruleAndAuditHistoryUnchanged:true,quoteCountUnchanged:true,
    migrationChecksum:CHECKSUM,functionDigest,base:plan.base,target:plan.target,tree:plan.tree,operationNonce,baselineProof:expectedBaseline,retainedSchemaRollbackRequired:true,observerResumeAuthorized:false});
 }catch(e){
  let uncertain=commitAttempted;
  if(begun&&!commitAttempted){try{await client.query('ROLLBACK');begun=false;}catch{uncertain=true;}}
  // Do not run automatic rollback after an attempted COMMIT. Durable external
  // maintenance remains closed; inspect exact schema with independent owner.
  try{await durable(ops,{...metadata,status:uncertain?'schema_reconciliation_required':'schema_refused_keep_closed',...(functionDigest?{functionDigest}:{}),observerResumeAuthorized:false});}
  catch{fail('journal_uncertain');}
  if(uncertain)fail('commit_or_postflight_uncertain');
  if(typeof e?.code==='string'&&/^pricing_bridge_[a-z_]+$/.test(e.code))throw e;
  fail('transaction_refused');
 }finally{if(readClient&&readClient!==client)try{await readClient.release();}catch{}}
}
async function verifyRetainedRollbackSchema({client,plan,baseCatalog,targetCatalog,expectedBaseline,functionDigest,rollbackProof}){
 // Metadata proof only; does not restart an old image or change schema.
 const catalogs=requiredCatalogs(plan,baseCatalog,targetCatalog);
 if(!validSnapshot(expectedBaseline)||!HASH.test(functionDigest)||!rollbackProof||rollbackProof.oldCodeSha!==plan.base.sha||
  !DIGEST.test(rollbackProof.bridgeImageDigest)||rollbackProof.compatibilityVerified!==true||
  !exact(rollbackProof.compatibilityManifest,[FILE])||rollbackProof.compatibilityManifest[FILE]!==CHECKSUM||
  rollbackProof.observerInhibited!==true)fail('rollback_proof');
 try{
  await readPostflight(client,catalogs.target,expectedBaseline,functionDigest,null);
  return Object.freeze({ok:true,retainedSchemaVerified:true,oldImageRuntimeNotAttested:true,observerResumeAuthorized:false});
 }catch{fail('rollback_schema_mismatch');}
}
module.exports={FILE,CHECKSUM,capturePricingBaseline,applyPricingFence,verifyRetainedRollbackSchema};
