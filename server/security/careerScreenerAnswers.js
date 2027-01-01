'use strict';

// One family only: confirmed application answers. The workflow's separate
// screener_passed column remains operational, and no activation is shipped.
const { types: { isProxy },isDeepStrictEqual } = require('node:util');
const { createHash } = require('node:crypto');
const { MARKER, encryptStrictJsonbPayload, decryptStrictJsonbPayload } = require('./jsonbStrictEncryption');
const { keyringStatus, classifyCiphertext } = require('../utils/encryptionKeyring');
const COMPATIBLE_READ_ACTIVE = false;
const WRITE_ACTIVE = false, STRICT_READ_ACTIVE = false, BACKFILL_ACTIVE = false;
const SCOPED_CUTOVER_APPROVED = false;
const SCOPE_VERSION='opening-v1';
const FIELDS = ['question_id','preset_code','prompt','answer_type','answer','dealbreaker'];
const TYPES = ['yes_no','number','choice','text'];
const fail = () => new Error('Invalid or unauthenticated career screener answers');
const own = (o,k) => Object.prototype.hasOwnProperty.call(o,k);
function id(value) {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) throw fail();
  if (typeof value !== 'string' && typeof value !== 'number') throw fail();
  const s=String(value);
  if (!/^[1-9][0-9]{0,18}$/.test(s) || BigInt(s)>9223372036854775807n) throw fail();
  return s;
}
const context=rowId=>({table:'public.career_applications',column:'screener_answers',rowId:id(rowId)});
function valueOf(o,k) {
  const d=Object.getOwnPropertyDescriptor(o,k);
  if (!d || !d.enumerable || !own(d,'value')) throw fail();
  return d.value;
}
function plainObject(o) {
  return !isProxy(o) && o!==null && typeof o==='object' && Object.getPrototypeOf(o)===Object.prototype;
}
function array(o,max) {
  if (isProxy(o) || !Array.isArray(o) || Object.getPrototypeOf(o)!==Array.prototype ||
      o.length>max || Reflect.ownKeys(o).length!==o.length+1) throw fail();
  return Array.from({length:o.length},(_,i)=>valueOf(o,String(i)));
}
function text(v,max) {
  if (typeof v!=='string' || v.length>max || v.includes('\0') || Buffer.from(v,'utf8').toString('utf8')!==v) throw fail();
  return v;
}
// Explicit schema: encrypt the whole answer snapshot as canonical JSON text
// in the classified content key. No arbitrary nested JSON, marker, secret
// keys, accessor, proxy or inherited serializer can hide inside that string.
function normalize(value) {
  return array(value,10).map(record=>{
    if (!plainObject(record) || Reflect.ownKeys(record).length!==FIELDS.length) throw fail();
    const v=Object.fromEntries(FIELDS.map(k=>[k,valueOf(record,k)]));
    id(v.question_id);
    if (v.preset_code!==null) text(v.preset_code,80);
    text(v.prompt,300);
    if (!TYPES.includes(v.answer_type) || typeof v.dealbreaker!=='boolean') throw fail();
    const a=v.answer;
    if (isProxy(a)) throw fail();
    if (a!==null) {
      if (v.answer_type==='yes_no' && typeof a!=='boolean') throw fail();
      if (v.answer_type==='number' && (typeof a!=='number'||!Number.isFinite(a)||a<0||a>80||Object.is(a,-0))) throw fail();
      if (v.answer_type==='text') text(a,1000);
      if (v.answer_type==='choice') {
        if (Array.isArray(a)) {
          if (v.preset_code!=='shift_availability') throw fail();
          v.answer=array(a,10).map(entry=>text(entry,80));
        } else text(a,80);
      }
    }
    return v;
  });
}
function encode(value,rowId,env=process.env) {
  if (value===null) return null;
  return encryptStrictJsonbPayload({content:JSON.stringify(normalize(value))},context(rowId),env);
}
function isWrapper(value) {
  if (isProxy(value)) throw fail();
  return value && typeof value==='object' && !Array.isArray(value) && own(value,'content');
}
function decode(value,rowId,{strict=false,env=process.env}={}) {
  // Historical null remains absence, not an invented answer.
  if (value===null || value===undefined) return value;
  if (!isWrapper(value)) {
    if (strict) throw fail();
    return value; // byte-compatible legacy shape until independently verified
  }
  try {
    if (!plainObject(value) || Reflect.ownKeys(value).length!==1) throw fail();
    const marker=valueOf(value,'content');
    if (!plainObject(marker) || Reflect.ownKeys(marker).length!==1 || typeof valueOf(marker,MARKER)!=='string') throw fail();
    const decoded=decryptStrictJsonbPayload(value,context(rowId),env);
    if (typeof decoded.content!=='string') throw fail();
    return normalize(JSON.parse(decoded.content));
  } catch { throw fail(); }
}
// New confirmed application wrappers explicitly distinguish the stronger
// opening-bound representation from the original row-only staged codec.
// Mutable user_id is deliberately not in AAD: verified guest claiming can
// attach an account without changing content ownership/application/opening.
// Actor authorization is rechecked under the canonical write transaction;
// read callers perform existing owner/employer access before projection.
const scopedContext=(rowId,openingId)=>({table:'public.career_applications',column:'screener_answers',
 rowId:JSON.stringify([id(rowId),id(openingId)])});
function normalizeScoped(value){
 const normalized=normalize(value),seen=new Set();
 for(const record of normalized){
  const q=id(record.question_id);if(seen.has(q)||!record.prompt)throw fail();seen.add(q);
  if(record.preset_code!==null&&!/^[a-z_]{1,64}$/.test(record.preset_code))throw fail();
  if(record.answer!==null&&record.answer_type==='number'&&Math.round(record.answer*10)/10!==record.answer)throw fail();
  if(record.answer_type==='choice'&&Array.isArray(record.answer)&&
    (!record.answer.length||new Set(record.answer).size!==record.answer.length||record.answer.some(v=>!['mornings','afternoons','evenings','overnight','weekends'].includes(v))))throw fail();
 }
 return normalized;
}
const scopedWrapper=value=>!isProxy(value)&&plainObject(value)&&own(value,'scopeVersion');
function encodeScoped(value,rowId,openingId,env=process.env){
 if(value===null)return null;
 const wrapped=encryptStrictJsonbPayload({content:JSON.stringify(normalizeScoped(value))},scopedContext(rowId,openingId),env);
 return {scopeVersion:SCOPE_VERSION,content:wrapped.content};
}
function decodeScoped(value,rowId,openingId,{env=process.env,expectedKeyId=null}={}){
 if(value===null||value===undefined)return value;
 try{
  if(!scopedWrapper(value)||Reflect.ownKeys(value).length!==2||valueOf(value,'scopeVersion')!==SCOPE_VERSION)throw fail();
  const marker=valueOf(value,'content');
  if(!plainObject(marker)||Reflect.ownKeys(marker).length!==1||typeof valueOf(marker,MARKER)!=='string')throw fail();
  if(expectedKeyId!==null&&classifyCiphertext(marker[MARKER]).keyId!==expectedKeyId)throw fail();
  const decoded=decryptStrictJsonbPayload({content:marker},scopedContext(rowId,openingId),env);
  if(typeof decoded.content!=='string')throw fail();
  return normalizeScoped(JSON.parse(decoded.content));
 }catch{throw fail();}
}
function assertRuntimeStage(){
 if(WRITE_ACTIVE&&!COMPATIBLE_READ_ACTIVE || STRICT_READ_ACTIVE&&(!WRITE_ACTIVE||!COMPATIBLE_READ_ACTIVE||!SCOPED_CUTOVER_APPROVED))throw fail();
}
function writeAnswers(value,rowId,scope){
 assertRuntimeStage();
 return WRITE_ACTIVE?encodeScoped(value,rowId,scope?.openingId):value;
}
function readAnswers(value,rowId,scope){
 assertRuntimeStage();
 // Exact previous parser until a distinct reader-first release. An old
 // non-wrapper value with a scopeVersion property is still legacy data;
 // a new-looking wrapper with content retains the previous refusal, not a
 // plaintext fallback. Activation first needs a reserved-marker census.
 if(!COMPATIBLE_READ_ACTIVE)return decode(value,rowId,{strict:false});
 if(scopedWrapper(value)){
  if(scope?.anonymizedAt)throw fail();
  return decodeScoped(value,rowId,scope?.openingId);
 }
 if(STRICT_READ_ACTIVE&&value!==null&&value!==undefined)throw fail();
 return decode(value,rowId,{strict:false});
}
function scopedCurrentKey(env){
 const s=keyringStatus(env),key=s.activeKeyIds?.jsonb;
 if(!s.configured||s.mode!=='explicit-wrapped'||s.kekSource!=='OXSTEED_KEK'||!key||key.includes('bootstrap')||
  (env.ENCRYPTION_KEY&&String(env.ENCRYPTION_KEY).trim().toLowerCase()===String(env.OXSTEED_KEK).trim().toLowerCase()))throw fail();
 return key;
}
const bindingDigest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function decisionSnapshot(screen){
 if(typeof screen?.passed!=='boolean')throw fail();
 const answers=normalizeScoped(screen.answers),failed=array(screen.failed,10).map(v=>text(v,120));
 if(failed.some(v=>!v)||screen.passed!==(failed.length===0))throw fail();
 return {answers,passed:screen.passed,failed};
}
function actorSnapshot(actor){
 if(actor?.kind==='user'&&typeof actor.userId==='string')return {kind:'user',userId:actor.userId};
 if(actor?.kind==='guest'&&typeof actor.tokenHash==='string'&&/^[a-f0-9]{64}$/.test(actor.tokenHash))return {kind:'guest',requestId:id(actor.requestId),tokenHash:actor.tokenHash};
 throw fail();
}
// Transient exact binding only. Neither private response/credential nor
// their digests enter DB rows, public receipts, logs or provider calls.
function confirmedScreenBinding(screen){const d=decisionSnapshot(screen);return bindingDigest([d.answers,d.passed,d.failed]);}
function confirmedActorBinding(actor){return bindingDigest(actorSnapshot(actor));}
const SCOPED_SELECT=`SELECT id,opening_id,user_id,is_guest,anonymized_at,screener_answers,screener_passed,stage,
  created_at::text AS created_text,updated_at::text AS updated_text,pg_current_xact_id()::text AS transaction_id
  FROM public.career_applications WHERE id=$1 AND opening_id=$2 FOR UPDATE`;
async function verifyScopedPersistedAnswers(db,{application,opening,screen,actor,proof,stage='received',env=process.env,exact=null}){
 const appId=id(application?.id),openingId=id(opening?.id),decision=decisionSnapshot(screen),custody=actorSnapshot(actor),keyId=scopedCurrentKey(env);
 if(id(application?.opening_id)!==openingId||!proof||proof.applicationId!==appId||proof.openingId!==openingId||
  proof.passed!==decision.passed||proof.actorBinding!==bindingDigest(custody)||proof.decisionBinding!==bindingDigest([decision.answers,decision.passed,decision.failed])||
  !['received','rejected'].includes(stage))throw fail();
 const {rows}=await db.query(SCOPED_SELECT,[appId,openingId]),row=rows?.[0];
 if(rows?.length!==1||!row||id(row.id)!==appId||id(row.opening_id)!==openingId||row.anonymized_at||
  row.user_id!==application.user_id||row.is_guest!==application.is_guest||row.stage!==stage||row.transaction_id!==proof.transactionId||
  row.screener_passed!==decision.passed||!isDeepStrictEqual(decodeScoped(row.screener_answers,appId,openingId,{env,expectedKeyId:keyId}),decision.answers))throw fail();
 if(custody.kind==='user'){
  if(row.is_guest!==false||row.user_id!==custody.userId)throw fail();
  const user=await db.query(`SELECT 1 FROM public.users WHERE id=$1 AND is_active=TRUE AND deleted_at IS NULL AND pseudonymized_at IS NULL FOR SHARE`,[custody.userId]);
  if(user.rowCount!==1)throw fail();
 }else{
  if(row.is_guest!==true||row.user_id!==null)throw fail();
  const request=await db.query(`SELECT 1 FROM public.career_guest_apply_requests WHERE id=$1 AND opening_id=$2
   AND application_id=$3 AND token_hash=$4 AND confirmed_at IS NOT NULL AND expires_at>=clock_timestamp() FOR SHARE`,[custody.requestId,openingId,appId,custody.tokenHash]);
  if(request.rowCount!==1)throw fail();
 }
 if(exact&&(!isDeepStrictEqual(row.screener_answers,exact.wire)||row.created_text!==exact.created||row.updated_text!==exact.updated))throw fail();
 return true;
}
async function verifyScopedPersistedAnswersIfActive(db,options){
 assertRuntimeStage();if(!WRITE_ACTIVE)throw fail();
 return verifyScopedPersistedAnswers(db,options);
}
async function writeScopedApplicationAnswers(db,{application,opening,screen,actor,env=process.env}){
 const appId=id(application?.id),openingId=id(opening?.id);
 if(id(application?.opening_id)!==openingId)throw fail();
 const decision=decisionSnapshot(screen),expected=decision.answers,passed=decision.passed,keyId=scopedCurrentKey(env),custody=actorSnapshot(actor);
 const actorBinding=bindingDigest(custody),decisionBinding=bindingDigest([decision.answers,passed,decision.failed]);
 const {rows}=await db.query(SCOPED_SELECT,[appId,openingId]);
 const current=rows?.[0];
 if(rows?.length!==1||!current||id(current.id)!==appId||id(current.opening_id)!==openingId||current.anonymized_at||
   current.user_id!==application.user_id||current.is_guest!==application.is_guest||current.stage!=='received'||!/^\d+$/.test(current.transaction_id))throw fail();
 const lockedOpening=await db.query('SELECT id FROM public.career_openings WHERE id=$1 FOR SHARE',[openingId]);
 if(lockedOpening.rowCount!==1||id(lockedOpening.rows?.[0]?.id)!==openingId)throw fail();
 if(custody.kind==='user'){
  if(current.is_guest!==false||!current.user_id||current.user_id!==custody.userId)throw fail();
  const user=await db.query(`SELECT 1 FROM public.users WHERE id=$1 AND is_active=TRUE AND deleted_at IS NULL
    AND pseudonymized_at IS NULL FOR SHARE`,[custody.userId]);
  if(user.rowCount!==1)throw fail();
 }else if(custody.kind==='guest'){
  if(current.is_guest!==true||current.user_id!==null)throw fail();
  const request=await db.query(`SELECT 1 FROM public.career_guest_apply_requests WHERE id=$1 AND opening_id=$2
   AND application_id=$3 AND token_hash=$4 AND confirmed_at IS NOT NULL AND expires_at>=clock_timestamp() FOR SHARE`,[custody.requestId,openingId,appId,custody.tokenHash]);
  if(request.rowCount!==1)throw fail();
 }else throw fail();
 const proof=Object.freeze({transactionId:current.transaction_id,applicationId:appId,openingId,passed,actorBinding,decisionBinding});
 // An authenticated current-generation exact retry is read-only. Any
 // previous legacy/plain/retired/different answer or half-present decision
 // refuses; this confirmed-new-app path is not an owner migration.
 if(current.screener_answers!==null){
  if(current.screener_passed!==passed||!isDeepStrictEqual(decodeScoped(current.screener_answers,appId,openingId,{env,expectedKeyId:keyId}),expected))throw fail();
  const fence=await db.query('SELECT pg_current_xact_id()::text AS transaction_id');
  if(fence.rows?.length!==1||fence.rows[0].transaction_id!==current.transaction_id)throw fail();
  return proof;
 }
 if(current.screener_passed!==null)throw fail();
 const encoded=encodeScoped(expected,appId,openingId,env);
 if(!isDeepStrictEqual(decodeScoped(encoded,appId,openingId,{env,expectedKeyId:keyId}),expected))throw fail();
 // The original lock/actor proof must still be this exact transaction.
 // Under autocommit a new XID cannot satisfy the only mutating statement.
 const result=await db.query(`UPDATE public.career_applications SET screener_answers=$3::jsonb,screener_passed=$4
   WHERE id=$1 AND opening_id=$2 AND user_id IS NOT DISTINCT FROM $5::uuid AND is_guest=$6 AND anonymized_at IS NULL
    AND stage='received' AND screener_answers IS NULL AND screener_passed IS NULL AND pg_current_xact_id()::text=$7
   RETURNING id,opening_id,user_id,is_guest,anonymized_at,screener_answers,screener_passed,stage,
    created_at::text AS created_text,updated_at::text AS updated_text,pg_current_xact_id()::text AS transaction_id`,
   [appId,openingId,JSON.stringify(encoded),passed,current.user_id,current.is_guest,current.transaction_id]);
 const saved=result.rows?.[0];
 if(result.rowCount!==1||result.rows?.length!==1||!saved||id(saved.id)!==appId||id(saved.opening_id)!==openingId||saved.user_id!==current.user_id||
  saved.is_guest!==current.is_guest||saved.anonymized_at||saved.stage!==current.stage||saved.created_text!==current.created_text||
  saved.updated_text!==current.updated_text||saved.transaction_id!==current.transaction_id||saved.screener_passed!==passed||
  !isDeepStrictEqual(saved.screener_answers,encoded)||!isDeepStrictEqual(decodeScoped(saved.screener_answers,appId,openingId,{env,expectedKeyId:keyId}),expected))throw fail();
 // UPDATE RETURNING may precede AFTER-trigger mutation; prove the
 // actual row and exact encoded pair in the same transaction.
 await verifyScopedPersistedAnswers(db,{application,opening,screen,actor,proof,env,exact:{wire:encoded,created:current.created_text,updated:current.updated_text}});
 return proof;
}
async function writeApplicationAnswersIfActive(db,options){
 assertRuntimeStage();
 if(!WRITE_ACTIVE)return false;
 return writeScopedApplicationAnswers(db,options);
}
async function planOpeningBackfill(db,{openingId,afterId=null,limit=50,apply=false,env=process.env}={}) {
  const opening=id(openingId), cursor=afterId===null?null:id(afterId);
  if (!Number.isSafeInteger(limit)||limit<1||limit>200) throw fail();
  // Prove the explicit keyring using the actual strict codec before query.
  encode([], '1', env);
  const activeKeyId=keyringStatus(env).activeKeyIds.jsonb;
  const {rows}=await db.query(
    'SELECT id::text AS id, screener_answers FROM career_applications WHERE opening_id=$1 AND ($2::bigint IS NULL OR id>$2::bigint) ORDER BY id LIMIT $3',
    [opening,cursor,limit]);
  const report={scanned:rows.length,absent:0,active:0,retired:0,pending:0,quarantined:0,converted:0,raced:0,
    activeKeyId,nextId:rows.length===limit?id(rows.at(-1).id):null};
  for(const row of rows) {
    const old=row.screener_answers;
    if(old===null){report.absent++;continue;}
    let encoded;
    try {
      if(isWrapper(old)) {
        decode(old,row.id,{strict:true,env});
        const key=classifyCiphertext(old.content[MARKER]).keyId;
        if(key===activeKeyId) report.active++; else report.retired++;
        continue;
      }
      encoded=encode(old,row.id,env);
    } catch {report.quarantined++;continue;}
    report.pending++;
    if(!apply) continue;
    const changed=await db.query(
      'UPDATE career_applications SET screener_answers=$3::jsonb WHERE id=$1 AND opening_id=$2 AND screener_answers=$4::jsonb',
      [id(row.id),opening,JSON.stringify(encoded),JSON.stringify(old)]);
    if(changed.rowCount===1) report.converted++; else report.raced++;
  }
  return report;
}
async function backfillOpeningAnswers(db,options) {
  if(!BACKFILL_ACTIVE) throw new Error('Career screener backfill is inactive');
  // The original row-only sweep is synthetic-only; a real opening-bound
  // maintenance artifact needs separate cohort, role/current-key and retention proof.
  throw new Error('Opening-bound career screener maintenance is not prepared');
}
module.exports={COMPATIBLE_READ_ACTIVE,WRITE_ACTIVE,STRICT_READ_ACTIVE,BACKFILL_ACTIVE,SCOPED_CUTOVER_APPROVED,writeAnswers,readAnswers,writeApplicationAnswersIfActive,confirmedScreenBinding,confirmedActorBinding,verifyScopedPersistedAnswersIfActive,backfillOpeningAnswers,
  ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({encode,decode,normalize,planOpeningBackfill,encodeScoped,decodeScoped,normalizeScoped,writeScopedApplicationAnswers})}:{})};
