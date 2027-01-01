'use strict';

// Additive derived snapshot only. No runtime read switch, no cutover,
// no external provider, and no maintenance entrypoint while source OFF.
const {MARKER,encryptStrictJsonbPayload,decryptStrictJsonbPayload}=require('./jsonbStrictEncryption');
const {keyringStatus,classifyCiphertext}=require('../utils/encryptionKeyring');
const STAGE_GUEST_INTAKE_JSONB=false;
const STRICT_GUEST_INTAKE_JSONB_READS=false;
const EXACT_GUEST_INTAKE_MAINTENANCE=false;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FIELD_KEYS=['id','label','type','required','options'];
const TYPES=new Set(['text','textarea','number','date','select']);
// The current response controller uses ordinary-object lookup/assignment.
// Every inherited Object.prototype name is ambiguous as an intake ID: a
// missing submitted answer can resolve to an inherited function, then be
// coerced to a nonempty string. Quarantine these historical shapes rather
// than claiming an authenticated shadow proves valid answer semantics.
const RESERVED=new Set([...Object.getOwnPropertyNames(Object.prototype),'prototype']);
const MAX_SOURCE_BYTES=256*1024;
const fail=()=>new Error('Guest intake JSONB protection unavailable');
const requireOk=ok=>{if(!ok)throw fail();};
function uuid(value){requireOk(typeof value==='string'&&UUID.test(value));return value.toLowerCase();}
function context(row,column) {
  requireOk(column==='fields_encrypted'||column==='responses_encrypted');
  requireOk(row.business_id===null||(Number.isSafeInteger(row.business_id)&&row.business_id>0&&row.business_id<=2147483647));
  return {table:'public.guest_intake_jsonb_envelopes',column,rowId:JSON.stringify([uuid(row.id),uuid(row.session_id),uuid(row.helper_id),row.business_id])};
}
function parse(text) {
  requireOk(typeof text==='string'&&Buffer.byteLength(text,'utf8')<=MAX_SOURCE_BYTES);
  try{return JSON.parse(text);}catch{throw fail();}
}
function str(value,max){return typeof value==='string'&&value.length<=max&&!value.includes('\0')&&Buffer.from(value,'utf8').toString('utf8')===value;}
function plain(value){return value!==null&&typeof value==='object'&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype;}
function validate(fieldsText,responsesText){
  // The encrypted representation is original PG text, NOT reserialized JS.
  // Parsing here only validates the known historical shape. Ambiguous dynamic
  // ID/prototype/duplicates and unexpected value types are quarantined.
  const fields=parse(fieldsText);
  requireOk(Array.isArray(fields)&&fields.length>0);
  const known=new Map();
  for(const field of fields){
    requireOk(plain(field)&&Object.keys(field).length===FIELD_KEYS.length&&FIELD_KEYS.every(k=>Object.hasOwn(field,k)));
    requireOk(str(field.id,128)&&/^[A-Za-z0-9_-]+$/.test(field.id)&&!RESERVED.has(field.id)&&!known.has(field.id));
    requireOk(str(field.label,160)&&field.label.length>0&&TYPES.has(field.type)&&typeof field.required==='boolean');
    requireOk(Array.isArray(field.options)&&field.options.length<=20&&field.options.every(x=>str(x,80)&&x.length>0));
    known.set(field.id,field.type);
  }
  // SQL NULL and literal JSON null are distinct authenticated typed values.
  if(responsesText===null)return;
  const responses=parse(responsesText);
  if(responses===null)return;
  requireOk(plain(responses));
  for(const [key,value] of Object.entries(responses)){
    requireOk(known.has(key)&&str(value,known.get(key)==='textarea'?3000:500));
  }
}
function seal(row,env=process.env){
  validate(row.fields_text,row.responses_text);
  return {
    fields_encrypted:encryptStrictJsonbPayload({content:row.fields_text},context(row,'fields_encrypted'),env).content[MARKER],
    responses_encrypted:encryptStrictJsonbPayload({content:row.responses_text},context(row,'responses_encrypted'),env).content[MARKER],
  };
}
function open(row,shadow,env=process.env){
  try{
    const fields_text=decryptStrictJsonbPayload({content:{[MARKER]:shadow.fields_encrypted}},context(row,'fields_encrypted'),env).content;
    const responses_text=decryptStrictJsonbPayload({content:{[MARKER]:shadow.responses_encrypted}},context(row,'responses_encrypted'),env).content;
    validate(fields_text,responses_text);return {fields_text,responses_text};
  }catch{throw fail();}
}
function parity(row,shadow,env){
  const decoded=open(row,shadow,env);
  return decoded.fields_text===row.fields_text&&decoded.responses_text===row.responses_text;
}
// All existing runtime callers already hold parent -> exact intake locks
// within the canonical transaction. This helper must never start a separate
// connection/transaction. Insist on the current parent/provider identity.
async function capture(client,intakeId,sessionId,env=process.env){
  const {rows}=await client.query(
    `SELECT i.id,i.session_id,i.helper_id,i.business_id,i.fields::text AS fields_text,i.responses::text AS responses_text
       FROM public.guest_profile_chat_intakes i JOIN public.guest_profile_chat_inbound g ON g.id=i.session_id
      WHERE i.id=$1 AND i.session_id=$2 AND g.helper_id=i.helper_id AND g.business_id IS NOT DISTINCT FROM i.business_id
      FOR UPDATE OF i`,[uuid(intakeId),uuid(sessionId)]);
  requireOk(rows.length===1);
  const row=rows[0],shadow=seal(row,env);requireOk(parity(row,shadow,env));
  const inserted=await client.query(
    `INSERT INTO public.guest_intake_jsonb_envelopes(intake_id,fields_encrypted,responses_encrypted)
      VALUES($1,$2,$3) ON CONFLICT(intake_id) DO UPDATE SET fields_encrypted=EXCLUDED.fields_encrypted,responses_encrypted=EXCLUDED.responses_encrypted`,
    [row.id,shadow.fields_encrypted,shadow.responses_encrypted]);
  requireOk(inserted.rowCount===1);
  // Compatibility writer first must prove the persisted sidecar before its
  // transaction commits, even while the strict reader remains OFF.
  const activeKeyId=keyringStatus(env).activeKeyIds?.jsonb;
  const {rows:[persisted]}=await client.query(
    'SELECT fields_encrypted,responses_encrypted FROM public.guest_intake_jsonb_envelopes WHERE intake_id=$1',[row.id]);
  requireOk(persisted&&activeKeyId&&currentGeneration(persisted,activeKeyId)&&parity(row,persisted,env));
}
async function captureIfStaged(client,intakeId,sessionId){
  if(STAGE_GUEST_INTAKE_JSONB)await capture(client,intakeId,sessionId);
}
// All callers must already hold the authorized parent lock in their
// transaction. Snapshot current canonical source + shadow in one statement.
async function readCurrent(client,intakeId,sessionId,env=process.env){
 const {rows}=await client.query(`SELECT i.id,i.session_id,i.helper_id,i.business_id,i.fields::text AS fields_text,i.responses::text AS responses_text,
 e.fields_encrypted,e.responses_encrypted
 FROM public.guest_profile_chat_intakes i JOIN public.guest_profile_chat_inbound g ON g.id=i.session_id
 JOIN public.guest_intake_jsonb_envelopes e ON e.intake_id=i.id
 WHERE i.id=$1 AND i.session_id=$2 AND g.helper_id=i.helper_id AND g.business_id IS NOT DISTINCT FROM i.business_id
 FOR UPDATE OF i`,[uuid(intakeId),uuid(sessionId)]);
 requireOk(rows.length===1);
 const row=rows[0],decoded=open(row,row,env);
 requireOk(decoded.fields_text===row.fields_text&&decoded.responses_text===row.responses_text);
 return {row,decoded};
}
async function hydrateIfStrict(client,intake){
 if(!STRICT_GUEST_INTAKE_JSONB_READS)return intake;
 requireOk(STAGE_GUEST_INTAKE_JSONB);
 const {row,decoded}=await readCurrent(client,intake.id,intake.session_id);
 requireOk(uuid(intake.helper_id)===uuid(row.helper_id)&&intake.business_id===row.business_id);
 // Preserve the original DTO, including absence of responses in the
 // create response and SQL versus JSON null behavior at the JS boundary.
 return {...intake,...(Object.hasOwn(intake,'fields')?{fields:parse(decoded.fields_text)}:{}),
 ...(Object.hasOwn(intake,'responses')?{responses:decoded.responses_text===null?null:parse(decoded.responses_text)}:{})};
}
async function verifyIfStrict(client,intakeId,sessionId){
 if(!STRICT_GUEST_INTAKE_JSONB_READS)return;
 requireOk(STAGE_GUEST_INTAKE_JSONB);
 await readCurrent(client,intakeId,sessionId);
}
function currentGeneration(row,activeKeyId){
 return ['fields_encrypted','responses_encrypted'].every(k=>classifyCiphertext(row[k]).keyId===activeKeyId);
}
// One cohort only; exact current-generation proof under maintenance fence.
const EXACT_INTAKE_CENSUS_SQL=`SELECT count(*)::int total,
 count(*) FILTER(WHERE jsonb_typeof(fields)='array' AND jsonb_typeof(responses)='object')::int expected_shape,
 count(*) FILTER(WHERE business_id IS NULL)::int solo,
 count(*) FILTER(WHERE business_id IS NOT NULL)::int business
 FROM public.guest_profile_chat_intakes`;
async function proveExactOneIntake(pool,{apply=false,env=process.env}={}){
 const status=keyringStatus(env),activeKeyId=status.activeKeyIds?.jsonb;
 requireOk(status.configured&&status.mode==='explicit-wrapped'&&status.kekSource==='OXSTEED_KEK'&&activeKeyId&&!activeKeyId.includes('bootstrap')&&(!env.ENCRYPTION_KEY||String(env.ENCRYPTION_KEY).trim().toLowerCase()!==String(env.OXSTEED_KEK).trim().toLowerCase()));
 requireOk(typeof apply==='boolean'&&pool&&typeof pool.connect==='function');
 const client=await pool.connect();
 try{
  await client.query('BEGIN');
  await client.query("SET LOCAL row_security=off; SET LOCAL lock_timeout='5s'; SET LOCAL statement_timeout='10s'");
  const {rows:[visibility]}=await client.query(`SELECT row_security_active('public.guest_profile_chat_inbound'::regclass)
    OR row_security_active('public.guest_profile_chat_intakes'::regclass)
    OR row_security_active('public.guest_intake_jsonb_envelopes'::regclass) AS filtered`);
  requireOk(visibility?.filtered===false);
  // Existing operational lock order parent -> intake -> sidecar. This
  // single-row maintenance requires all application writers drained.
  await client.query('LOCK TABLE public.guest_profile_chat_inbound, public.guest_profile_chat_intakes, public.guest_intake_jsonb_envelopes IN SHARE ROW EXCLUSIVE MODE');
  const {rows:[census]}=await client.query(EXACT_INTAKE_CENSUS_SQL);
  requireOk(census.total===1&&census.expected_shape===1&&census.solo+census.business===1);
  const {rows}=await client.query(`SELECT i.id,i.session_id,i.helper_id,i.business_id,i.fields::text AS fields_text,i.responses::text AS responses_text,
   i.status,i.created_at::text,i.completed_at::text,i.updated_at::text
   FROM public.guest_profile_chat_intakes i JOIN public.guest_profile_chat_inbound g ON g.id=i.session_id
   WHERE g.helper_id=i.helper_id AND g.business_id IS NOT DISTINCT FROM i.business_id FOR UPDATE OF i,g`);
  requireOk(rows.length===1);
  const row=rows[0];
  // A known active helper is required. Business delegates need a separately
  // reviewed historical assignment proof; exact one-shot conservatively
  // accepts a solo helper or that business's current owner, never guesses.
  const helper=await client.query('SELECT 1 FROM public.users WHERE id=$1 AND is_active=TRUE AND deleted_at IS NULL AND pseudonymized_at IS NULL FOR SHARE',[row.helper_id]);
  requireOk(helper.rowCount===1);
  if(row.business_id!==null){
   const business=await client.query('SELECT 1 FROM public.businesses WHERE id=$1 AND user_id=$2 AND is_active=TRUE AND deleted_at IS NULL FOR SHARE',[row.business_id,row.helper_id]);
   requireOk(business.rowCount===1);
  }
  validate(row.fields_text,row.responses_text);
  const {rows:[scopeCount]}=await client.query('SELECT count(*)::int n FROM public.guest_intake_jsonb_envelopes');
  requireOk(scopeCount.n===0||scopeCount.n===1);
  let converted=0,authenticatedCurrent=0;
  if(scopeCount.n===1){
   const current=await readCurrent(client,row.id,row.session_id,env);
   requireOk(currentGeneration(current.row,activeKeyId));authenticatedCurrent=1;
  }else{
   const synthetic=seal(row,env);requireOk(parity(row,synthetic,env)&&currentGeneration(synthetic,activeKeyId));
   if(apply){
    await capture(client,row.id,row.session_id,env);converted=1;
    const current=await readCurrent(client,row.id,row.session_id,env);
    requireOk(currentGeneration(current.row,activeKeyId));authenticatedCurrent=1;
   }
  }
  const {rows:[after]}=await client.query(`SELECT id,session_id,helper_id,business_id,fields::text AS fields_text,responses::text AS responses_text,
   status,created_at::text,completed_at::text,updated_at::text FROM public.guest_profile_chat_intakes WHERE id=$1`,[row.id]);
  requireOk(after&&Object.keys(row).every(k=>after[k]===row[k]));
  const {rows:[finalCount]}=await client.query('SELECT count(*)::int n FROM public.guest_intake_jsonb_envelopes');
  requireOk(finalCount.n===authenticatedCurrent);
  await client.query('COMMIT');
  return {total:1,converted,authenticatedCurrent,pending:authenticatedCurrent?0:1,activeKeyId,strictReady:authenticatedCurrent===1};
 }catch{
  await client.query('ROLLBACK').catch(()=>{});
  throw fail();
 }finally{client.release();}
}
async function exactGuestIntakeMaintenance(pool,options){
 if(!EXACT_GUEST_INTAKE_MAINTENANCE)throw fail();
 return proveExactOneIntake(pool,options);
}
module.exports={STAGE_GUEST_INTAKE_JSONB,STRICT_GUEST_INTAKE_JSONB_READS,EXACT_GUEST_INTAKE_MAINTENANCE,
 captureIfStaged,hydrateIfStrict,verifyIfStrict,EXACT_INTAKE_CENSUS_SQL,exactGuestIntakeMaintenance,
 ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({capture,seal,open,parity,validate,readCurrent,proveExactOneIntake})}:{})};
