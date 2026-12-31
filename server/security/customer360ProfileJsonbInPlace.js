'use strict';
// Exact source-known private profile path pair, existing JSONB column only.
// Independent from the earlier sidecar rehearsal. All runtime switches OFF.
const {MARKER,encryptStrictJsonbPayload,decryptStrictJsonbPayload}=require('./jsonbStrictEncryption');
const {validateProfilePathText}=require('./customer360ProfileJsonbEncryption');
const {keyringStatus,classifyCiphertext}=require('../utils/encryptionKeyring');
const {isDeepStrictEqual}=require('node:util');
const WRITE_PROFILE_PATHS_ACTIVE=false;
const STRICT_PROFILE_PATHS_READS=false;
const EXACT_PROFILE_MAINTENANCE=false;
const FIELDS=['health','lifecycle'];
const fail=()=>new Error('Customer summary profile protection unavailable');
const ok=x=>{if(!x)throw fail();};
function watermark(value){
 ok(typeof value==='string'||typeof value==='number'&&Number.isSafeInteger(value)||typeof value==='bigint');
 const s=String(value);ok(/^(0|[1-9][0-9]{0,18})$/.test(s)&&BigInt(s)<=9223372036854775807n);return s;
}
function context(row,field){
 ok(FIELDS.includes(field)&&typeof row.customer_id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(row.customer_id));
 ok(row.model_version==='c360-summary-v1'&&typeof row.computed_epoch==='string'&&/^-?\d+\.\d{6}$/.test(row.computed_epoch));
 return {table:'public.customer360_summaries',column:'summary',
 rowId:JSON.stringify([row.customer_id.toLowerCase(),row.model_version,watermark(row.event_watermark),row.computed_epoch,field])};
}
function marker(v){return !!(v&&typeof v==='object'&&!Array.isArray(v)&&Object.hasOwn(v,MARKER));}
function seal(row,env){
 const out={};
 for(const field of FIELDS){
  const text=row[field+'_text'];validateProfilePathText(text,field);
  out[field]=encryptStrictJsonbPayload({content:text},context(row,field),env).content;
 }
 return out;
}
function openText(row,summary,env){
 try{
  const out={};
  for(const field of FIELDS){
   const value=summary?.[field];
   ok(marker(value)&&Object.keys(value).length===1);
   const text=decryptStrictJsonbPayload({content:value},context(row,field),env).content;
   validateProfilePathText(text,field);out[field]=text;
  }
  return out;
 }catch{throw fail();}
}
function isTyped(summary){return FIELDS.some(f=>marker(summary?.[f]));}
function currentGeneration(summary,id){return FIELDS.every(f=>marker(summary?.[f])&&classifyCiphertext(summary[f][MARKER]).keyId===id);}
function activeKey(env){
 const s=keyringStatus(env),id=s.activeKeyIds?.jsonb;
 ok(s.configured&&s.mode==='explicit-wrapped'&&s.kekSource==='OXSTEED_KEK'&&id&&!id.includes('bootstrap')&&
 (!env.ENCRYPTION_KEY||String(env.ENCRYPTION_KEY).trim().toLowerCase()!==String(env.OXSTEED_KEK).trim().toLowerCase()));
 return id;
}
const exactSelect=`SELECT *, extract(epoch FROM computed_at)::text AS computed_epoch,
 (summary->'health')::text AS health_text,(summary->'lifecycle')::text AS lifecycle_text,
 (summary - 'health' - 'lifecycle')::text AS operational_text,summary::text AS canonical_text
 FROM public.customer360_summaries WHERE customer_id=$1 FOR UPDATE`;
async function convertCurrent(client,customerId,env=process.env){
 const id=activeKey(env),{rows:[row]}=await client.query(exactSelect,[customerId]);
 ok(row&&String(row.customer_id)===String(customerId));
 if(isTyped(row.summary)){
  openText(row,row.summary,env);ok(currentGeneration(row.summary,id));return {row,converted:false};
 }
 const encoded=seal(row,env),decoded=openText(row,encoded,env);
 ok(decoded.health===row.health_text&&decoded.lifecycle===row.lifecycle_text&&currentGeneration(encoded,id));
 // Native JSONB updates only these two exact paths; retain every operational
 // key and all row metadata. Existing size CHECK still applies, fail closed.
 const changed=await client.query(`UPDATE public.customer360_summaries SET
 summary=jsonb_set(jsonb_set(summary,'{health}',$5::jsonb,false),'{lifecycle}',$6::jsonb,false)
 WHERE customer_id=$1 AND model_version=$2 AND event_watermark=$3::bigint
 AND extract(epoch FROM computed_at)::text=$4 AND summary=$7::jsonb`,
 [row.customer_id,row.model_version,watermark(row.event_watermark),row.computed_epoch,JSON.stringify(encoded.health),JSON.stringify(encoded.lifecycle),row.canonical_text]);
 ok(changed.rowCount===1);
 const {rows:[after]}=await client.query(exactSelect,[customerId]);
 ok(after&&after.operational_text===row.operational_text&&after.model_version===row.model_version&&
 watermark(after.event_watermark)===watermark(row.event_watermark)&&after.computed_epoch===row.computed_epoch&&
 ['compute_ms','dirty_since','claimed_until','failed_sources'].every(k=>JSON.stringify(after[k])===JSON.stringify(row[k])));
 const decodedAfter=openText(after,after.summary,env);
 ok(decodedAfter.health===decoded.health&&decodedAfter.lifecycle===decoded.lifecycle&&currentGeneration(after.summary,id));
 return {row:after,converted:true};
}
// New runtime writer never binds plaintext private leaves to an INSERT or
// UPDATE (even a subsequently overwritten tuple can appear in WAL/audit).
// Lock the authoritative user first, then existing summary; all runtime
// producers follow this lock order. The owner-only conversion stays separate.
async function lockProfileActor(client,customerId){
 const {rows}=await client.query(`SELECT 1 FROM public.users WHERE id=$1 AND deleted_at IS NULL
   AND pseudonymized_at IS NULL FOR UPDATE`,[customerId]);
 return rows.length===1;
}
async function lockActorIfStaged(client,customerId){
 if(!WRITE_PROFILE_PATHS_ACTIVE)return null;
 return lockProfileActor(client,customerId);
}
async function prepareProfileWrite(client,customerId,model,summary,eventId,env=process.env){
 const id=activeKey(env);
 const {rows:[prior]}=await client.query('SELECT event_watermark::text FROM public.customer360_summaries WHERE customer_id=$1 FOR UPDATE',[customerId]);
 const incoming=watermark(eventId),previous=watermark(prior?.event_watermark??0);
 const event_watermark=BigInt(previous)>BigInt(incoming)?previous:incoming;
 const {rows:[clock]}=await client.query('SELECT extract(epoch FROM NOW())::text AS computed_epoch');
 const row={customer_id:customerId,model_version:model,event_watermark,computed_epoch:clock?.computed_epoch};
 // This is new producer content, not an existing JSONB archival value:
 // preserve the producer JSON representation before writing to storage.
 const texts=Object.fromEntries(FIELDS.map(field=>[field,JSON.stringify(summary[field])]));
 const encoded=seal({...row,health_text:texts.health,lifecycle_text:texts.lifecycle},env);
 const payload={...summary,...encoded};
 const decoded=openText(row,payload,env);
 ok(decoded.health===texts.health&&decoded.lifecycle===texts.lifecycle&&currentGeneration(payload,id));
 return {row,payload,texts,activeKeyId:id};
}
async function prepareWriteIfStaged(client,customerId,model,summary,eventId){
 if(!WRITE_PROFILE_PATHS_ACTIVE)return null;
 return prepareProfileWrite(client,customerId,model,summary,eventId);
}
function proveProfileWrite(row,prepared,env=process.env){
 ok(row&&prepared&&row.customer_id===prepared.row.customer_id&&row.model_version===prepared.row.model_version&&
   watermark(row.event_watermark)===prepared.row.event_watermark&&row.computed_epoch===prepared.row.computed_epoch&&
   activeKey(env)===prepared.activeKeyId&&isDeepStrictEqual(row.summary,prepared.payload)&&currentGeneration(row.summary,prepared.activeKeyId));
 const decoded=openText(row,row.summary,env);
 ok(decoded.health===prepared.texts.health&&decoded.lifecycle===prepared.texts.lifecycle);
 return row;
}
async function writeIfStaged(client,row,prepared){
 if(!WRITE_PROFILE_PATHS_ACTIVE)return row;
 return proveProfileWrite(row,prepared);
}
// Caller is the already-authorized customer summary presentation. Legacy
// plaintext stays exact in OFF; typed compatibility mode authenticates both
// independently and fails closed on any mixed/invalid pair.
async function privateProfile(row,{can,paymentsSource,ticketsSource,env=process.env,strict=STRICT_PROFILE_PATHS_READS}){
 ok(!STRICT_PROFILE_PATHS_READS||WRITE_PROFILE_PATHS_ACTIVE);
 const summary=row?.summary||{};
 if(!isTyped(summary)){
  if(strict)throw fail();
  return {health:summary.health||null,lifecycle:summary.lifecycle||null};
 }
 const decoded=openText(row,summary,env);
 const health=JSON.parse(decoded.health),lifecycle=JSON.parse(decoded.lifecycle);
 // Mirror the dedicated customer360Health route visibility. Previously
 // summary cache returned payment/support bands even without those grants.
 if(health){
  if(!(await can(paymentsSource)))delete health.paymentBand;
  if(!(await can(ticketsSource)))delete health.supportBand;
 }
 return {health,lifecycle};
}
// Type/shape census only, no customer identity or leaf values emitted.
const PROFILE_CENSUS_SQL=`SELECT count(*)::int total,
 count(*) FILTER(WHERE model_version='c360-summary-v1')::int current_model,
 count(*) FILTER(WHERE summary ? 'health' AND summary ? 'lifecycle')::int paired,
 count(*) FILTER(WHERE jsonb_typeof(summary->'health')='object')::int health_object,
 count(*) FILTER(WHERE jsonb_typeof(summary->'lifecycle')='object')::int lifecycle_object,
 count(*) FILTER(WHERE summary->'health'='null'::jsonb)::int health_null,
 count(*) FILTER(WHERE summary->'lifecycle'='null'::jsonb)::int lifecycle_null,
 count(*) FILTER(WHERE jsonb_typeof(summary->'health')='object' AND jsonb_typeof(summary->'lifecycle')='object'
   AND (summary->'health') ? '$encPath' AND (summary->'lifecycle') ? '$encPath')::int typed_pair,
 count(*) FILTER(WHERE pg_column_size(summary)>14000)::int near_size_limit
 FROM public.customer360_summaries`;
async function proveExactProfileCohort(pool,{apply=false,env=process.env}={}){
 const id=activeKey(env);ok(typeof apply==='boolean'&&typeof pool?.connect==='function');
 const client=await pool.connect();
 try{
  await client.query('BEGIN');
  await client.query("SET LOCAL row_security=off; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='30s'");
  const {rows:[visibility]}=await client.query("SELECT row_security_active('public.customer360_summaries'::regclass) AS filtered");
  ok(visibility?.filtered===false);
  await client.query('LOCK TABLE public.customer360_summaries IN SHARE ROW EXCLUSIVE MODE');
  const {rows:[census]}=await client.query(PROFILE_CENSUS_SQL);
  ok(census.total===12&&census.current_model===12&&census.paired===12);
  const {rows}=await client.query('SELECT customer_id FROM public.customer360_summaries ORDER BY customer_id FOR UPDATE');
  ok(rows.length===12);
  let converted=0,authenticatedCurrent=0,pending=0;
  for(const {customer_id} of rows){
   const user=await client.query('SELECT 1 FROM public.users WHERE id=$1 AND deleted_at IS NULL AND pseudonymized_at IS NULL FOR SHARE',[customer_id]);
   ok(user.rowCount===1);
   const {rows:[current]}=await client.query(exactSelect,[customer_id]);
   if(isTyped(current.summary)){
    openText(current,current.summary,env);ok(currentGeneration(current.summary,id));authenticatedCurrent++;continue;
   }
   const candidate=seal(current,env),decoded=openText(current,candidate,env);
   ok(decoded.health===current.health_text&&decoded.lifecycle===current.lifecycle_text&&currentGeneration(candidate,id));
   if(!apply){pending++;continue;}
   const saved=await convertCurrent(client,customer_id,env);ok(saved.converted);converted++;authenticatedCurrent++;
  }
  if(apply){
   const {rows:[after]}=await client.query(PROFILE_CENSUS_SQL);
   ok(after.total===12&&after.typed_pair===12&&authenticatedCurrent===12);
  }
  await client.query('COMMIT');
  return {total:12,converted,pending,authenticatedCurrent,activeKeyId:id,strictReady:authenticatedCurrent===12};
 }catch{await client.query('ROLLBACK').catch(()=>{});throw fail();}
 finally{client.release();}
}
async function exactProfileMaintenance(pool,options){
 if(!EXACT_PROFILE_MAINTENANCE)throw fail();
 return proveExactProfileCohort(pool,options);
}
module.exports={WRITE_PROFILE_PATHS_ACTIVE,STRICT_PROFILE_PATHS_READS,EXACT_PROFILE_MAINTENANCE,
 watermark,lockActorIfStaged,prepareWriteIfStaged,writeIfStaged,privateProfile,PROFILE_CENSUS_SQL,exactProfileMaintenance,
 ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({seal,openText,convertCurrent,proveExactProfileCohort,lockProfileActor,prepareProfileWrite,proveProfileWrite})}:{})};
