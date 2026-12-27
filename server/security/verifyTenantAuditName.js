'use strict';
const {types:{isProxy}}=require('node:util');
const {encryptStrictJsonbPayload,decryptStrictJsonbPayload,MARKER}=require('./jsonbStrictEncryption');
const {loadKeyring,bootstrapKeyId,decryptValue,classifyCiphertext}=require('../utils/encryptionKeyring');
const activation=require('./verifyTenantAuditActivation');
const ACTION='tenant_created';
const TABLE='public.verify_audit_tenant_name_private';
const COLUMN='name_encrypted';
const fail=()=>new Error('Verify tenant audit name unavailable');
function uuid(value){
 if(typeof value!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value))throw fail();
 return value.toLowerCase();
}
function shape(value,keys){
 if(!value||typeof value!=='object'||isProxy(value)||Object.getPrototypeOf(value)!==Object.prototype)throw fail();
 if(Reflect.ownKeys(value).length!==keys.length)throw fail();
 return keys.map(key=>{const d=Object.getOwnPropertyDescriptor(value,key);if(!d||!d.enumerable||!Object.hasOwn(d,'value'))throw fail();return d.value;});
}
function name(value){
 if(typeof value!=='string'||!value.trim()||[...value].length>160||value.includes('\0')||Buffer.from(value,'utf8').toString('utf8')!==value)throw fail();
 return value;
}
function context(id){return {table:TABLE,column:COLUMN,rowId:uuid(id)};}
function explicitKeys(env=process.env){
 let ring;try{ring=loadKeyring(env);}catch{throw fail();}
 const active=ring.activeByPurpose.get('jsonb');
 if(ring.mode!=='explicit-wrapped'||ring.kekSource!=='OXSTEED_KEK'||!active||active.keyId===bootstrapKeyId('jsonb'))throw fail();
 return {active:active.keyId,known:new Set([...ring.keys.values()].filter(k=>k.purpose==='jsonb'&&(k.status==='active'||k.status==='retired')).map(k=>k.keyId))};
}
function segment(s,bytes){if(typeof s!=='string'||!s.length||!/^[A-Za-z0-9_-]+$/.test(s))return false;const b=Buffer.from(s,'base64url');return b.toString('base64url')===s&&(bytes===undefined||b.length===bytes);}
function canonicalLegacy(v,env){
 const [cipher]=shape(v,['$enc']);
 if(typeof cipher!=='string')throw fail();
 const p=cipher.split('.'),keys=explicitKeys(env);
 if(p.length!==5||p[0]!=='v2'||!keys.known.has(p[1])||!segment(p[2],12)||!segment(p[3])||!segment(p[4],16))throw fail();
 return cipher;
}
function legacy(row,env=process.env){
 if(row.action!==ACTION)throw fail();
 const [value,sandbox]=shape(row.detail,['name','sandbox']);
 if(typeof sandbox!=='boolean')throw fail();
 if(typeof value==='string')return {name:name(value),legacyMode:'plaintext'};
 // Original context is EXACT tenant ID for this one action. FK SET NULL
 // makes historical tenant-bound legacy ciphertext unprovable; no fallback.
 if(row.tenant_id===null){const error=fail();error.code='tenant_audit_legacy_binding_missing';throw error;}
 const cipher=canonicalLegacy(value,env);
 try{return {name:name(decryptValue(cipher,{purpose:'jsonb',table:'verify_audit_log',column:'detail:name',rowId:uuid(row.tenant_id)},env)),legacyMode:'tenant-bound-v2'};}catch{throw fail();}
}
function encode(id,value,env=process.env){
 try{explicitKeys(env);return encryptStrictJsonbPayload({name:name(value)},context(id),env);}catch{throw fail();}
}
function decode(id,payload,env=process.env){
 try{explicitKeys(env);const [value]=shape(decryptStrictJsonbPayload(payload,context(id),env),['name']);return name(value);}catch{throw fail();}
}
function fromLiveDetail(detail){
 const [value,sandbox]=shape(detail,['name','sandbox']);if(typeof sandbox!=='boolean')throw fail();return name(value);
}
async function insertShadow(client,id,detail,env=process.env){
 if(!activation.dualWrite)throw fail();
 const value=encode(id,fromLiveDetail(detail),env);
 await client.query('INSERT INTO verify_audit_tenant_name_private(audit_id,name_encrypted) VALUES($1,$2::jsonb)',[uuid(id),JSON.stringify(value)]);
}
const bounded=(v,d,max)=>{const x=v===undefined?d:Number(v);if(!Number.isSafeInteger(x)||x<1||x>max)throw fail();return x;};
function reportCounts(){return{scanned:0,plaintextLegacy:0,tenantBoundLegacy:0,authenticatedShadows:0,activeKeyShadows:0,retiredKeyShadows:0,missingShadows:0,malformedLegacy:0,missingLegacyBinding:0,invalidShadows:0,parityMismatches:0,unprovableParity:0,unexpectedSidecars:0,inserted:0,changedOrConcurrent:0,batches:0,complete:false};}
async function verifyCoverage(db,{limit,maxBatches,env=process.env}={}){
 const keys=explicitKeys(env),size=bounded(limit,100,500),batches=bounded(maxBatches,10,100);
 const client=typeof db.connect==='function'?await db.connect():db;
 const acquired=client!==db;
 const report=reportCounts(),verifiedKeys=new Set();
 try{
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  await client.query('SET LOCAL row_security=off');
  const {rows:[posture]}=await client.query("SELECT current_setting('transaction_read_only') AS ro,current_setting('transaction_isolation') AS iso,current_setting('row_security') AS rls,transaction_timestamp() AS snapshot_as_of");
  const snapshot=new Date(posture.snapshot_as_of);
  if(posture.ro!=='on'||posture.iso!=='repeatable read'||posture.rls!=='off'||!Number.isFinite(snapshot.getTime()))throw fail();
  const bad=await client.query("SELECT COUNT(*)::int AS n FROM verify_audit_tenant_name_private s JOIN verify_audit_log a ON a.id=s.audit_id WHERE a.action<>'tenant_created'");
  report.unexpectedSidecars=bad.rows[0].n;
  let after=null;
  for(let n=0;n<batches;n++){
   const {rows}=await client.query(`SELECT a.id,a.action,a.tenant_id,a.detail,s.name_encrypted
    FROM verify_audit_log a LEFT JOIN verify_audit_tenant_name_private s ON s.audit_id=a.id
    WHERE a.action=$1 AND ($2::uuid IS NULL OR a.id>$2::uuid) ORDER BY a.id LIMIT $3`,[ACTION,after,size+1]);
   if(!rows.length){report.complete=true;break;} report.batches++;
   for(const row of rows.slice(0,size)){
    report.scanned++;let prior,decoded;
    try{prior=legacy(row,env);if(prior.legacyMode==='plaintext')report.plaintextLegacy++;else report.tenantBoundLegacy++;}catch(error){if(error.code==='tenant_audit_legacy_binding_missing')report.missingLegacyBinding++;else report.malformedLegacy++;}
    if(row.name_encrypted===null){report.missingShadows++;continue;}
    try{decoded=decode(row.id,row.name_encrypted,env);const id=classifyCiphertext(row.name_encrypted.name[MARKER]).keyId;report.authenticatedShadows++;verifiedKeys.add(id);if(id===keys.active)report.activeKeyShadows++;else report.retiredKeyShadows++;}catch{report.invalidShadows++;continue;}
    if(!prior)report.unprovableParity++;
    else if(prior.name!==decoded)report.parityMismatches++;
   }
   if(rows.length<=size){report.complete=true;break;}after=rows[size-1].id;
  }
  await client.query('COMMIT');
  return {...report,snapshotAsOf:snapshot.toISOString(),activeJsonbKeyId:keys.active,verifiedShadowKeyIds:[...verifiedKeys].sort(),coverageReady:report.complete&&report.unexpectedSidecars===0&&report.missingShadows===0&&report.malformedLegacy===0&&report.missingLegacyBinding===0&&report.invalidShadows===0&&report.parityMismatches===0&&report.unprovableParity===0&&report.retiredKeyShadows===0};
 }catch(e){try{await client.query('ROLLBACK');}catch{}throw fail();}
 finally{if(acquired)client.release();}
}
async function backfillBatch(db,{afterId=null,limit,env=process.env}={}){
 if(!activation.ownerBackfill)throw fail();
 explicitKeys(env);
 const size=bounded(limit,100,500),after=afterId===null?null:uuid(afterId);
 const {rows}=await db.query(`SELECT a.id,a.action,a.tenant_id,a.actor_user_id,a.identity_id,a.detail,a.created_at::text AS audit_created
 FROM verify_audit_log a LEFT JOIN verify_audit_tenant_name_private s ON s.audit_id=a.id
 WHERE a.action=$1 AND s.audit_id IS NULL AND ($2::uuid IS NULL OR a.id>$2::uuid) ORDER BY a.id LIMIT $3`,[ACTION,after,size+1]);
 const counters={scanned:0,inserted:0,changedOrConcurrent:0,malformedOrUnbound:0,nextAfter:null,complete:rows.length<=size};
 for(const row of rows.slice(0,size)){
  counters.scanned++;counters.nextAfter=row.id;
  let shadow;try{shadow=encode(row.id,legacy(row,env).name,env);}catch{counters.malformedOrUnbound++;continue;}
  // Copy only into the additive table, never UPDATE or DELETE the audit row.
  // Exact source, audit timestamp and current FK metadata fenced under lock.
  const result=await db.query(`INSERT INTO verify_audit_tenant_name_private(audit_id,name_encrypted)
   SELECT a.id,$2::jsonb FROM verify_audit_log a
   WHERE a.id=$1 AND a.action=$3 AND a.detail IS NOT DISTINCT FROM $4::jsonb
     AND a.tenant_id IS NOT DISTINCT FROM $5::uuid AND a.actor_user_id IS NOT DISTINCT FROM $6::uuid
     AND a.identity_id IS NOT DISTINCT FROM $7::uuid AND a.created_at IS NOT DISTINCT FROM $8::timestamptz
   FOR SHARE OF a ON CONFLICT(audit_id) DO NOTHING`,[row.id,JSON.stringify(shadow),ACTION,JSON.stringify(row.detail),row.tenant_id,row.actor_user_id,row.identity_id,row.audit_created]);
  if(result.rowCount===1)counters.inserted++;else counters.changedOrConcurrent++;
 }
 return counters;
}
async function rotateBatch(db,{afterId=null,limit,env=process.env}={}){
 if(!activation.ownerBackfill)throw fail();
 const keys=explicitKeys(env),size=bounded(limit,100,500),after=afterId===null?null:uuid(afterId);
 const {rows}=await db.query(`SELECT a.id,a.action,a.tenant_id,a.actor_user_id,a.identity_id,a.detail,a.created_at::text AS audit_created,s.name_encrypted
 FROM verify_audit_log a JOIN verify_audit_tenant_name_private s ON s.audit_id=a.id
 WHERE a.action=$1 AND ($2::uuid IS NULL OR a.id>$2::uuid) ORDER BY a.id LIMIT $3`,[ACTION,after,size+1]);
 const result={scanned:0,current:0,rotated:0,changedOrConcurrent:0,unprovableOrCorrupt:0,nextAfter:null,complete:rows.length<=size};
 for(const row of rows.slice(0,size)){
  result.scanned++;result.nextAfter=row.id;
  let value,newShadow;
  try{
   value=decode(row.id,row.name_encrypted,env);
   if(value!==legacy(row,env).name)throw fail();
   const oldKeyId=classifyCiphertext(row.name_encrypted.name[MARKER]).keyId;
   if(oldKeyId===keys.active){result.current++;continue;}
   newShadow=encode(row.id,value,env);
  }catch{result.unprovableOrCorrupt++;continue;}
  // Never alter the original audit evidence or any of its timestamps.
  const changed=await db.query(`WITH witness AS (
    SELECT a.id FROM verify_audit_log a WHERE a.id=$1 AND a.action=$3
     AND a.detail IS NOT DISTINCT FROM $4::jsonb AND a.tenant_id IS NOT DISTINCT FROM $5::uuid
     AND a.actor_user_id IS NOT DISTINCT FROM $6::uuid AND a.identity_id IS NOT DISTINCT FROM $7::uuid
     AND a.created_at IS NOT DISTINCT FROM $8::timestamptz FOR SHARE OF a
   ) UPDATE verify_audit_tenant_name_private s SET name_encrypted=$2::jsonb FROM witness w
     WHERE s.audit_id=w.id AND s.name_encrypted IS NOT DISTINCT FROM $9::jsonb`,
    [row.id,JSON.stringify(newShadow),ACTION,JSON.stringify(row.detail),row.tenant_id,row.actor_user_id,row.identity_id,row.audit_created,JSON.stringify(row.name_encrypted)]);
  if(changed.rowCount===1)result.rotated++;else result.changedOrConcurrent++;
 }
 return result;
}
module.exports={ACTION,TABLE,COLUMN,activation,encode,decode,legacy,fromLiveDetail,insertShadow,verifyCoverage,backfillBatch,rotateBatch};
