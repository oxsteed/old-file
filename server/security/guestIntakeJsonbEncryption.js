'use strict';

// Additive derived snapshot only. No runtime read switch, no cutover,
// no external provider, and no maintenance entrypoint while source OFF.
const {MARKER,encryptStrictJsonbPayload,decryptStrictJsonbPayload}=require('./jsonbStrictEncryption');
const STAGE_GUEST_INTAKE_JSONB=false;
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
}
async function captureIfStaged(client,intakeId,sessionId){
  if(STAGE_GUEST_INTAKE_JSONB)await capture(client,intakeId,sessionId);
}
// An offline synthetic seam only. A future owner-approved maintenance runner
// must lock parent then intake, verify authorized scope and report counts.
module.exports={STAGE_GUEST_INTAKE_JSONB,captureIfStaged,
  ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({capture,seal,open,parity,validate})}:{})};
