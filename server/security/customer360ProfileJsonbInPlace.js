'use strict';
// Exact source-known private profile path pair, existing JSONB column only.
// Independent from the earlier sidecar rehearsal. All runtime switches OFF.
const {MARKER,encryptStrictJsonbPayload,decryptStrictJsonbPayload}=require('./jsonbStrictEncryption');
const {validateProfilePathText}=require('./customer360ProfileJsonbEncryption');
const {loadKeyring,deriveBootstrapDek,bootstrapKeyId,PURPOSES,classifyCiphertext}=require('../utils/encryptionKeyring');
const {timingSafeEqual}=require('node:crypto');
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
 // Dedicated current generation means independent material, not just its
 // label. Compare against all retained purposes and both key roots and
 // their derived bootstrap candidates. Never modify shared cached keys.
 let ring;const candidates=[];
 try{
  ring=loadKeyring(env);const key=ring.activeByPurpose.get('jsonb');
  ok(ring.mode==='explicit-wrapped'&&ring.kekSource==='OXSTEED_KEK'&&key?.purpose==='jsonb'&&key.keyId!==bootstrapKeyId('jsonb')&&!key.keyId.includes('bootstrap')&&Buffer.isBuffer(key.dek)&&key.dek.length===32);
  const legacy=String(env.ENCRYPTION_KEY||'').trim(),kek=String(env.OXSTEED_KEK||'').trim();
  ok(/^[a-f0-9]{64}$/i.test(kek)&&(!legacy||/^[a-f0-9]{64}$/i.test(legacy)&&legacy.toLowerCase()!==kek.toLowerCase()));
  for(const other of ring.keys.values())if(other.keyId!==key.keyId)ok(!timingSafeEqual(key.dek,other.dek));
  for(const value of [kek,legacy].filter(Boolean)){
   const raw=Buffer.from(value,'hex');candidates.push(raw);
   for(const purpose of PURPOSES)candidates.push(deriveBootstrapDek(raw,purpose));
  }
  ok(!candidates.some(candidate=>timingSafeEqual(key.dek,candidate)));
  return key.keyId;
 }catch{throw fail();}
 finally{for(const candidate of candidates)candidate.fill(0);if(ring)for(const key of ring.keys.values())key.dek.fill(0);}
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
async function provePersistedProfileWrite(client,row,prepared,env=process.env){
 proveProfileWrite(row,prepared,env);
 // RETURNING is not proof of the persisted value after AFTER triggers.
 // Re-read within the same row-locked transaction before COMMIT.
 const {rows:[saved]}=await client.query('SELECT *,extract(epoch FROM computed_at)::text AS computed_epoch FROM public.customer360_summaries WHERE customer_id=$1 FOR UPDATE',[prepared.row.customer_id]);
 proveProfileWrite(saved,prepared,env);
 ok(['compute_ms','dirty_since','claimed_until','failed_sources'].every(k=>isDeepStrictEqual(saved[k],row[k])));
 return saved;
}
async function writeIfStaged(client,row,prepared){
 if(!WRITE_PROFILE_PATHS_ACTIVE)return row;
 return provePersistedProfileWrite(client,row,prepared);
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
 if(strict)ok(currentGeneration(summary,activeKey(env)));
 const health=JSON.parse(decoded.health),lifecycle=JSON.parse(decoded.lifecycle);
 // Mirror the dedicated customer360Health route visibility. Previously
 // summary cache returned payment/support bands even without those grants.
 if(health){
  if(!(await can(paymentsSource)))delete health.paymentBand;
  if(!(await can(ticketsSource)))delete health.supportBand;
 }
 return {health,lifecycle};
}
// Operational maintenance is deliberately absent from this runtime.
// The literal-OFF compatibility export never accepts an owner cohort.
async function exactProfileMaintenance(){throw fail();}
module.exports={WRITE_PROFILE_PATHS_ACTIVE,STRICT_PROFILE_PATHS_READS,EXACT_PROFILE_MAINTENANCE,
 watermark,lockActorIfStaged,prepareWriteIfStaged,writeIfStaged,privateProfile,exactProfileMaintenance,
 ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({seal,openText,currentGeneration,isTyped,lockProfileActor,prepareProfileWrite,proveProfileWrite,provePersistedProfileWrite,activeKey})}:{})};
