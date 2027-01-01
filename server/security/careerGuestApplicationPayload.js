'use strict';

// Staged per-key protection for the pending guest application only. The
// existing confirmed application record and other payload keys remain debt.
const { encryptJsonbPayload, decryptJsonbPayload, isEncryptedValue } = require('./jsonbEncryption');
const { keyringStatus, classifyCiphertext } = require('../utils/encryptionKeyring');
const { MARKER, encryptStrictJsonbPayload, decryptStrictJsonbPayload }=require('./jsonbStrictEncryption');
const {isDeepStrictEqual}=require('node:util');
const WRITE_ACTIVE = false;
const STRICT_READ_ACTIVE = false;
const BACKFILL_ACTIVE = false;
// Independent pending-application private text scope. Confirmation still
// writes canonical downstream application content; no retirement claim.
const PRIVATE_TEXT_WRITE_ACTIVE = false;
const PRIVATE_TEXT_STRICT_READ_ACTIVE = false;
const PRIVATE_TEXT_CUTOVER_APPROVED = false;
const TARGETS = Object.freeze(['first_name', 'last_name', 'phone', 'resume_url']);
const KEEP = Object.freeze(['city','authorized_to_work','needs_sponsorship','preferred_location_ids','languages',
  'cover_letter','accommodation_requested','ai_notice_shown','screener']);
const KNOWN = new Set([...TARGETS, ...KEEP]);
const own = (o,k) => Object.prototype.hasOwnProperty.call(o,k);
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
function bigintId(value) {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) throw new Error('Invalid guest application binding');
  const id = String(value);
  if (!/^[1-9][0-9]{0,18}$/.test(id) || BigInt(id) > 9223372036854775807n) throw new Error('Invalid guest application binding');
  return id;
}
function context(rowId) { return { table:'career_guest_apply_requests',column:'payload',rowId:bigintId(rowId) }; }
function requireExplicitKeyring(env) {
  const status=keyringStatus(env);
  const keyId=status.activeKeyIds?.jsonb;
  if (!status.configured || status.mode !== 'explicit-wrapped' || status.kekSource !== 'OXSTEED_KEK'
      || !keyId || keyId.includes('bootstrap') || (env.ENCRYPTION_KEY &&
      String(env.ENCRYPTION_KEY).trim().toLowerCase() === String(env.OXSTEED_KEK).trim().toLowerCase())) {
    throw new Error('Explicit guest application payload keyring required');
  }
  return keyId;
}
function validateShape(payload) {
  if (!object(payload) || Object.keys(payload).some(k=>!KNOWN.has(k))) throw new Error('Unknown guest application payload shape');
  const nullableText = x => x === null || typeof x === 'string';
  const stringList = x => Array.isArray(x) && x.every(v=>typeof v==='string');
  const scalar = x => x===null || ['string','number','boolean'].includes(typeof x);
  const shaped = (x,keys) => object(x) && Object.keys(x).every(k=>keys.includes(k));
  const validators={
    city:nullableText,cover_letter:nullableText,
    authorized_to_work:x=>typeof x==='boolean',needs_sponsorship:x=>typeof x==='boolean',
    accommodation_requested:x=>typeof x==='boolean',ai_notice_shown:x=>typeof x==='boolean',
    preferred_location_ids:x=>Array.isArray(x)&&x.every(v=>Number.isSafeInteger(v)&&v>0),
    languages:stringList,
    screener:x=>x===null||(shaped(x,['answers','passed','failed'])&&
      (x.passed===null||typeof x.passed==='boolean')&&stringList(x.failed)&&
      Array.isArray(x.answers)&&x.answers.every(a=>shaped(a,['question_id','preset_code','prompt','answer_type','answer','dealbreaker'])
        && (typeof a.question_id==='string'||Number.isSafeInteger(a.question_id))
        && nullableText(a.preset_code)&&typeof a.prompt==='string'&&typeof a.answer_type==='string'
        && (scalar(a.answer)||stringList(a.answer))&&typeof a.dealbreaker==='boolean')),
  };
  for (const key of KEEP) {
    if (own(payload,key)&&!validators[key](payload[key])) throw new Error('Unknown guest application payload shape');
  }
}
function marker(value) {
  return object(value) && (own(value,'$enc') || own(value,'$encJson'));
}
function authenticate(key,value,rowId,env) {
  if (!isEncryptedValue(value) || typeof value.$enc !== 'string' || !value.$enc.startsWith('v2.')) {
    throw new Error('Malformed guest application payload envelope');
  }
  try {
    const decoded=decryptJsonbPayload({[key]:value},context(rowId),env)[key];
    if (typeof decoded !== 'string') throw new Error();
    return decoded;
  } catch { throw new Error('Cannot authenticate guest application payload'); }
}
function encodePayload(payload,rowId,{active=false,env=process.env}={}) {
  if (!active) return payload;
  const keyId=requireExplicitKeyring(env);
  validateShape(payload);
  const out={...payload};
  for (const key of TARGETS) {
    if (!own(payload,key) || payload[key]===null || payload[key]==='') continue;
    if (typeof payload[key] !== 'string') throw new Error('Invalid guest application payload value');
    const encrypted=encryptJsonbPayload({[key]:payload[key]},context(rowId),env)[key];
    if (!isEncryptedValue(encrypted) || classifyCiphertext(encrypted.$enc).keyId!==keyId) throw new Error('Guest application payload generation mismatch');
    out[key]=encrypted;
  }
  return out;
}
function decodePayload(payload,rowId,{strict=false,env=process.env}={}) {
  if (strict) { requireExplicitKeyring(env); validateShape(payload); }
  if (!object(payload)) return payload;
  const out={...payload};
  for (const key of TARGETS) {
    if (!own(payload,key) || payload[key]===null || payload[key]==='') continue;
    if (marker(payload[key])) out[key]=authenticate(key,payload[key],rowId,env);
    else if (strict) throw new Error('Unencrypted or invalid guest application payload');
  }
  return out;
}
// Exact private pending-application leaves only: cover letter and each
// current canonical screener question's prompt/answer. Preserve question
// IDs, order, outcome, type, and all other operational fields unchanged.
const privateFail=()=>new Error('Guest application private text protection unavailable');
const needPrivate=x=>{if(!x)throw privateFail();};
const privateMarker=value=>object(value)&&[MARKER,'$enc','$encJson'].some(k=>own(value,k));
const nonemptyCover=value=>value!==null&&value!=='';
function privateBinding(rowId,scope){
 try{
  const id=bigintId(rowId),opening=bigintId(scope?.openingId),hash=scope?.tokenHash;
  needPrivate(typeof hash==='string'&&/^[a-f0-9]{64}$/.test(hash));
  return [id,opening,hash];
 }catch{throw privateFail();}
}
function leafContext(binding,path){
 return {table:'public.career_guest_apply_requests',column:'payload',rowId:JSON.stringify([...binding,path])};
}
function privateMarkerPresent(payload){
 if(!object(payload))return false;
 if(privateMarker(payload.cover_letter))return true;
 return Array.isArray(payload.screener?.answers)&&payload.screener.answers.some(a=>object(a)&&(privateMarker(a.answer)||privateMarker(a.prompt)));
}
function textValue(v,max){
 return typeof v==='string'&&v.length<=max&&!v.includes('\0')&&Buffer.from(v,'utf8').toString('utf8')===v;
}
function exactAnswer(value,question){
 if(value===null)return true;
 switch(question.answer_type){
  case 'yes_no':return typeof value==='boolean';
  case 'number':return typeof value==='number'&&Number.isFinite(value)&&!Object.is(value,-0)&&value>=0&&value<=80&&Math.round(value*10)/10===value;
  case 'text':return textValue(value,1000);
  case 'choice':
    if(question.preset_code==='shift_availability')return Array.isArray(value)&&value.length>0&&value.length<=5&&new Set(value).size===value.length&&value.every(v=>['mornings','afternoons','evenings','overnight','weekends'].includes(v));
    return textValue(value,80)&&value!=='';
  default:return false;
 }
}
function transformPrivateText(payload,rowId,scope,{mode='decode',strict=false,env=process.env,expectedKeyId=null}={}){
 const marked=privateMarkerPresent(payload),encode=mode==='encode';
 // Literal OFF compatibility preserves existing plain/old four-leaf
 // payloads exactly, and only authenticates new-format marker candidates.
 if(!encode&&!strict&&!marked)return payload;
 try{
  const binding=privateBinding(rowId,scope),keyId=requireExplicitKeyring(env);
  needPrivate(object(payload)&&Object.keys(payload).every(k=>KNOWN.has(k)));
  if(encode)validateShape(payload);
  const out={...payload};
  const transform=(value,path,validator)=>{
   if(encode){
    needPrivate(validator(value)&&!privateMarker(value));
    const m=encryptStrictJsonbPayload({content:value},leafContext(binding,path),env).content;
    needPrivate(object(m)&&Object.keys(m).length===1&&typeof m[MARKER]==='string'&&classifyCiphertext(m[MARKER]).keyId===keyId);
    return m;
   }
   needPrivate(object(value)&&Object.keys(value).length===1&&typeof value[MARKER]==='string');
   if(expectedKeyId!==null)needPrivate(classifyCiphertext(value[MARKER]).keyId===expectedKeyId);
   const opened=decryptStrictJsonbPayload({content:value},leafContext(binding,path),env).content;
   needPrivate(validator(opened));return opened;
  };
  if(own(payload,'cover_letter')&&nonemptyCover(payload.cover_letter))
   out.cover_letter=transform(payload.cover_letter,['cover_letter'],v=>textValue(v,5000)&&v!=='');
  if(own(payload,'screener')&&payload.screener!==null){
   const s=payload.screener;
   needPrivate(object(s)&&Object.keys(s).length===3&&['answers','passed','failed'].every(k=>own(s,k))&&Array.isArray(s.answers)&&s.answers.length<=10);
   const seen=new Set();
   out.screener={...s,answers:s.answers.map((a,index)=>{
    needPrivate(object(a)&&Object.keys(a).length===6&&['question_id','preset_code','prompt','answer_type','answer','dealbreaker'].every(k=>own(a,k)));
    const q=bigintId(a.question_id);needPrivate(!seen.has(q)&&['yes_no','number','choice','text'].includes(a.answer_type)&&
      (a.preset_code===null||typeof a.preset_code==='string'&&/^[a-z_]{1,64}$/.test(a.preset_code))&&typeof a.dealbreaker==='boolean');seen.add(q);
    // Both the exact array position and immutable question identity/type
    // are bound; a swapped question, reordered row, or cross-leaf copy
    // cannot authenticate. Values retain original JSON scalar/array types.
    const path=['screener','answers',index,a.question_id,a.answer_type,a.preset_code,a.dealbreaker];
    return {...a,prompt:transform(a.prompt,[...path,'prompt'],v=>textValue(v,300)&&v!==''),
      answer:transform(a.answer,[...path,'answer'],v=>exactAnswer(v,a))};
   })};
  }
  if(!encode)validateShape(out);
  return out;
 }catch{throw privateFail();}
}
function encodePrivateText(payload,rowId,scope,env=process.env){
 return transformPrivateText(payload,rowId,scope,{mode:'encode',env});
}
function decodePrivateText(payload,rowId,scope,{strict=false,env=process.env,expectedKeyId=null}={}){
 return transformPrivateText(payload,rowId,scope,{strict,env,expectedKeyId});
}
function readPayload(payload,rowId,scope){
 if(PRIVATE_TEXT_STRICT_READ_ACTIVE&&(!PRIVATE_TEXT_WRITE_ACTIVE||!PRIVATE_TEXT_CUTOVER_APPROVED))throw privateFail();
 const compatible=decodePrivateText(payload,rowId,scope,{strict:PRIVATE_TEXT_STRICT_READ_ACTIVE});
 return decodePayload(compatible,rowId,{strict:STRICT_READ_ACTIVE});
}
async function insertPrivateTextGuestRequest(db,{openingId,email,tokenHash,ipHash,payload,locale,ttlHours,env=process.env},{legacy=false}={}){
 const keyId=requireExplicitKeyring(env);
 // Sequence identity is allocated before private content is bound to any
 // SQL write. The actual caller holds its existing guest-start transaction.
 const {rows:[allocated]}=await db.query("SELECT nextval(pg_get_serial_sequence('career_guest_apply_requests','id')) AS id");
 const id=bigintId(allocated?.id),scope={openingId,tokenHash};
 const before=legacy?encodePayload(payload,id,{active:true,env}):payload;
 const encoded=encodePrivateText(before,id,scope,env);
 const result=await db.query(`INSERT INTO career_guest_apply_requests (opening_id,email,token_hash,ip_hash,payload,locale,expires_at,id)
   VALUES ($1,$2,$3,$4,$5,$6,NOW()+make_interval(hours=>$7::int),$8)
   RETURNING id,opening_id,token_hash,payload`,[openingId,email,tokenHash,ipHash,JSON.stringify(encoded),locale,ttlHours,id]);
 const saved=result.rows?.[0];
 needPrivate(result.rowCount===1&&saved&&isDeepStrictEqual(privateBinding(saved.id,{openingId:saved.opening_id,tokenHash:saved.token_hash}),privateBinding(id,scope))&&
  isDeepStrictEqual(saved.payload,encoded)&&isDeepStrictEqual(decodePrivateText(saved.payload,id,scope,{strict:true,env,expectedKeyId:keyId}),before));
 // Do not project any private contents out of the write helper.
 return {rowCount:1};
}
async function insertGuestRequest(db,{openingId,email,tokenHash,ipHash,payload,locale,ttlHours}) {
  if(PRIVATE_TEXT_WRITE_ACTIVE)return insertPrivateTextGuestRequest(db,{openingId,email,tokenHash,ipHash,payload,locale,ttlHours},{legacy:WRITE_ACTIVE});
  // Keep the legacy query byte-for-byte and avoid sequence preallocation
  // until separately reviewed write activation. No token or raw payload log.
  if (!WRITE_ACTIVE) {
    const params=[openingId,email,tokenHash,ipHash,JSON.stringify(payload),locale,ttlHours];
    return db.query(
      `INSERT INTO career_guest_apply_requests (opening_id, email, token_hash, ip_hash, payload, locale, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, NOW() + make_interval(hours => $7::int))`,params);
  }
  return insertEncryptedGuestRequest(db,{openingId,email,tokenHash,ipHash,payload,locale,ttlHours});
}
async function insertEncryptedGuestRequest(db,{openingId,email,tokenHash,ipHash,payload,locale,ttlHours,env=process.env}) {
  requireExplicitKeyring(env);
  const {rows:[row]}=await db.query("SELECT nextval(pg_get_serial_sequence('career_guest_apply_requests','id')) AS id");
  const id=bigintId(row.id);
  const encoded=encodePayload(payload,id,{active:true,env});
  return db.query(
    `INSERT INTO career_guest_apply_requests (opening_id, email, token_hash, ip_hash, payload, locale, expires_at, id)
      VALUES ($1, $2, $3, $4, $5, $6, NOW() + make_interval(hours => $7::int), $8)`,
    [openingId,email,tokenHash,ipHash,JSON.stringify(encoded),locale,ttlHours,id]);
}

// Maintenance operator scope is a specific opening (guest has no user UUID).
// No query executes without an explicit dedicated keyring even on dry run.
async function planOpeningBackfill(db,{openingId,afterId=null,limit=50,apply=false,env=process.env}={}) {
  const opening=bigintId(openingId), cursor=afterId===null?null:bigintId(afterId);
  if (!Number.isSafeInteger(limit)||limit<1||limit>200) throw new Error('Invalid guest application backfill scope');
  const activeKeyId=requireExplicitKeyring(env);
  const {rows}=await db.query(
    `SELECT id,payload FROM career_guest_apply_requests
      WHERE opening_id=$1 AND ($2::bigint IS NULL OR id>$2::bigint)
      ORDER BY id LIMIT $3`,[opening,cursor,limit]);
  const result={scanned:rows.length,pending:0,encrypted:0,skipped:0,raced:0,quarantined:0,
    activeKeyId,activeGeneration:0,retiredGeneration:0,plaintextKeys:0,absentKeys:0,emptyKeys:0,nullKeys:0,
    nullPayload:0,unknownShapes:0,malformed:0,nextId:rows.length===limit?String(rows.at(-1).id):null};
  for (const row of rows) {
    if (row.payload===null) { result.nullPayload++;result.quarantined++;continue; }
    try { validateShape(row.payload); } catch {
      result.unknownShapes++;result.quarantined++;continue;
    }
    const out={...row.payload};
    let pending=false;
    const counts={activeGeneration:0,retiredGeneration:0,plaintextKeys:0,absentKeys:0,emptyKeys:0,nullKeys:0};
    try {
      for (const key of TARGETS) {
        if (!own(out,key)) { counts.absentKeys++;continue; }
        if (out[key]===null) { counts.nullKeys++;continue; }
        if (out[key]==='') { counts.emptyKeys++;continue; }
        if (marker(out[key])) {
          authenticate(key,out[key],row.id,env);
          if (classifyCiphertext(out[key].$enc).keyId===activeKeyId) counts.activeGeneration++;
          else counts.retiredGeneration++;
          continue;
        }
        if (typeof out[key]!=='string') throw new Error();
        counts.plaintextKeys++;pending=true;
        out[key]=encodePayload({[key]:out[key]},row.id,{active:true,env})[key];
      }
    } catch { result.malformed++;result.quarantined++;continue; }
    for (const key of Object.keys(counts)) result[key]+=counts[key];
    if (!pending) { result.skipped++;continue; }
    result.pending++;
    if (!apply) continue;
    const changed=await db.query(
      `UPDATE career_guest_apply_requests SET payload=$3::jsonb
       WHERE id=$1 AND opening_id=$2 AND payload=$4::jsonb`,
      [bigintId(row.id),opening,JSON.stringify(out),JSON.stringify(row.payload)]);
    if (changed.rowCount===1) result.encrypted++;
    else result.raced++;
  }
  return result;
}
async function backfillOpeningPayload(db,options) {
  if (!BACKFILL_ACTIVE) throw new Error('Guest application payload backfill is inactive');
  return planOpeningBackfill(db,options);
}
module.exports={WRITE_ACTIVE,STRICT_READ_ACTIVE,BACKFILL_ACTIVE,PRIVATE_TEXT_WRITE_ACTIVE,PRIVATE_TEXT_STRICT_READ_ACTIVE,PRIVATE_TEXT_CUTOVER_APPROVED,insertGuestRequest,readPayload,backfillOpeningPayload,
  ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({encodePayload,decodePayload,insertEncryptedGuestRequest,planOpeningBackfill,encodePrivateText,decodePrivateText,insertPrivateTextGuestRequest})}:{})};
