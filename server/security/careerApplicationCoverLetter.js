'use strict';

// Exact confirmed Career cover_letter TEXT only. All source gates OFF.
// The staged sidecar remains an alternative, not a required active migration.
const {MARKER,encryptStrictJsonbPayload,decryptStrictJsonbPayload}=require('./jsonbStrictEncryption');
const {keyringStatus,classifyCiphertext}=require('../utils/encryptionKeyring');
const COMPATIBLE_READ_ACTIVE=false;
const WRITE_ACTIVE=false;
const STRICT_READ_ACTIVE=false;
const CUTOVER_APPROVED=false;
const PREFIX='oxsteed-cover-letter-v1:';
const RESERVED_PREFIX='oxsteed-cover-letter-';
const fail=()=>new Error('Invalid or unauthenticated career cover letter');
function id(v){
 if(typeof v!=='string'&&!(typeof v==='number'&&Number.isSafeInteger(v)))throw fail();
 const s=String(v);if(!/^[1-9][0-9]{0,18}$/.test(s)||BigInt(s)>9223372036854775807n)throw fail();return s;
}
function text(v){
 if(v===null||v===undefined)return null;
 if(typeof v!=='string'||v.length>5000||v.includes('\0')||Buffer.from(v,'utf8').toString('utf8')!==v)throw fail();
 return v;
}
const context=(rowId,openingId)=>({table:'public.career_applications',column:'cover_letter',rowId:JSON.stringify([id(rowId),id(openingId)])});
function currentKey(env){
 const s=keyringStatus(env),key=s.activeKeyIds?.jsonb;
 if(!s.configured||s.mode!=='explicit-wrapped'||s.kekSource!=='OXSTEED_KEK'||!key||key.includes('bootstrap')||
  (env.ENCRYPTION_KEY&&String(env.ENCRYPTION_KEY).trim().toLowerCase()===String(env.OXSTEED_KEK).trim().toLowerCase()))throw fail();
 return key;
}
function encode(value,rowId,openingId,env=process.env){
 try{
  const v=text(value),ctx=context(rowId,openingId),key=currentKey(env);
  if(v===null||v===undefined)return null;
  const encoded=encryptStrictJsonbPayload({content:v},ctx,env).content[MARKER];
  if(classifyCiphertext(encoded).keyId!==key)throw fail();
  return PREFIX+encoded;
 }catch{throw fail();}
}
function decode(value,rowId,openingId,{compatible=false,strict=false,anonymizedAt=null,env=process.env,expectedKey=null}={}){
 // Literal compatibility OFF: preserve previously accepted arbitrary text,
 // even a historical reserved-prefix collision. No conversion is permitted
 // until a count-only collision census and the compatible image are approved.
 if(!compatible){if(strict)throw fail();return value;}
 if(value===null||value===undefined)return value;
 if(anonymizedAt)throw fail();
 if(typeof value!=='string')throw fail();
 if(!value.startsWith(RESERVED_PREFIX)){if(strict)throw fail();return value;}
 try{
  if(!value.startsWith(PREFIX))throw fail();
  const cipher=value.slice(PREFIX.length);
  if(expectedKey!==null&&classifyCiphertext(cipher).keyId!==expectedKey)throw fail();
  const decoded=decryptStrictJsonbPayload({content:{[MARKER]:cipher}},context(rowId,openingId),env);
  if(typeof decoded.content!=='string')throw fail();
  return text(decoded.content);
 }catch{throw fail();}
}
function assertRuntimeStage(){
 if(WRITE_ACTIVE&&!COMPATIBLE_READ_ACTIVE||STRICT_READ_ACTIVE&&(!WRITE_ACTIVE||!COMPATIBLE_READ_ACTIVE||!CUTOVER_APPROVED))throw fail();
}
function initialValue(value){
 assertRuntimeStage();
 if(!WRITE_ACTIVE)return value;
 text(value);return null;
}
function readCoverLetter(value,rowId,{openingId,anonymizedAt}={}){
 assertRuntimeStage();
 return decode(value,rowId,openingId,{compatible:COMPATIBLE_READ_ACTIVE,strict:STRICT_READ_ACTIVE,anonymizedAt});
}
function assertPendingWriterCompatible(pending){
 // Pending protected writes/read cutover must never be enabled while the
 // confirmation sink would reconstruct canonical plaintext.
 if((pending?.PRIVATE_TEXT_WRITE_ACTIVE||pending?.PRIVATE_TEXT_STRICT_READ_ACTIVE)&&
  (!WRITE_ACTIVE||!COMPATIBLE_READ_ACTIVE))throw fail();
 assertRuntimeStage();
}
// The caller already holds its application transaction and opening lock.
// A PostgreSQL transaction fingerprint fences against accidental autocommit
// between owner/actor proof and the only private write. No private plaintext
// is ever passed to SQL by the protected new-app path.
async function writeNewCoverLetter(db,{application,opening,actor,value,env=process.env}){
 const appId=id(application?.id),openingId=id(opening?.id),expected=text(value),keyId=currentKey(env);
 if(id(application?.opening_id)!==openingId)throw fail();
 const {rows:[current]}=await db.query(`SELECT id,opening_id,user_id,is_guest,anonymized_at,cover_letter,stage,created_at::text AS created_text,updated_at::text AS updated_text,pg_current_xact_id()::text AS transaction_id
   FROM public.career_applications WHERE id=$1 AND opening_id=$2 FOR UPDATE`,[appId,openingId]);
 if(!current||id(current.id)!==appId||id(current.opening_id)!==openingId||current.anonymized_at||
    current.user_id!==application.user_id||current.is_guest!==application.is_guest||current.stage!=='received'||!/^\d+$/.test(current.transaction_id))throw fail();
 const lockedOpening=await db.query('SELECT id FROM public.career_openings WHERE id=$1 FOR SHARE',[openingId]);
 if(lockedOpening.rowCount!==1)throw fail();
 if(actor?.kind==='user'){
  if(current.is_guest!==false||!current.user_id||current.user_id!==actor.userId)throw fail();
  const user=await db.query(`SELECT 1 FROM public.users WHERE id=$1 AND is_active=TRUE AND deleted_at IS NULL
    AND pseudonymized_at IS NULL FOR SHARE`,[actor.userId]);
  if(user.rowCount!==1)throw fail();
 }else if(actor?.kind==='guest'){
  if(current.is_guest!==true||current.user_id!==null||typeof actor.tokenHash!=='string'||!/^[a-f0-9]{64}$/.test(actor.tokenHash))throw fail();
  const request=await db.query(`SELECT 1 FROM public.career_guest_apply_requests WHERE id=$1 AND opening_id=$2
    AND application_id=$3 AND token_hash=$4 AND confirmed_at IS NOT NULL AND expires_at>=NOW() FOR SHARE`,
   [id(actor.requestId),openingId,appId,actor.tokenHash]);
  if(request.rowCount!==1)throw fail();
 }else throw fail();
 if(current.cover_letter!==null){
  // Existing typed current retry is idempotent; never overwrite existing
  // plaintext or a different/retired/tampered scoped value through this path.
  if(expected===null||decode(current.cover_letter,appId,openingId,{compatible:true,strict:true,env,expectedKey:keyId})!==expected)throw fail();
  const {rows:[fence]}=await db.query('SELECT pg_current_xact_id()::text AS transaction_id');
  if(fence?.transaction_id!==current.transaction_id)throw fail();
  return current.cover_letter;
 }
 if(expected===null){
  const {rows:[fence]}=await db.query('SELECT pg_current_xact_id()::text AS transaction_id');
  if(fence?.transaction_id!==current.transaction_id)throw fail();
  return null;
 }
 const encoded=encode(expected,appId,openingId,env);
 if(decode(encoded,appId,openingId,{compatible:true,strict:true,env,expectedKey:keyId})!==expected)throw fail();
 const {rows,rowCount}=await db.query(`UPDATE public.career_applications SET cover_letter=$3
   WHERE id=$1 AND opening_id=$2 AND user_id IS NOT DISTINCT FROM $4::uuid AND is_guest=$5
   AND anonymized_at IS NULL AND cover_letter IS NULL AND stage='received' AND pg_current_xact_id()::text=$6
   RETURNING id,opening_id,user_id,is_guest,anonymized_at,cover_letter,stage,created_at::text AS created_text,updated_at::text AS updated_text,pg_current_xact_id()::text AS transaction_id`,
  [appId,openingId,encoded,current.user_id,current.is_guest,current.transaction_id]);
 const saved=rows?.[0];
 if(rowCount!==1||!saved||id(saved.id)!==appId||id(saved.opening_id)!==openingId||
  saved.user_id!==current.user_id||saved.is_guest!==current.is_guest||saved.anonymized_at||saved.stage!==current.stage||
  saved.created_text!==current.created_text||saved.updated_text!==current.updated_text||saved.transaction_id!==current.transaction_id||
  saved.cover_letter!==encoded||
  decode(saved.cover_letter,appId,openingId,{compatible:true,strict:true,env,expectedKey:keyId})!==expected)throw fail();
 return saved.cover_letter;
}
async function writeNewCoverLetterIfActive(db,options){
 assertRuntimeStage();
 if(!WRITE_ACTIVE)return false;
 await writeNewCoverLetter(db,options);
 // The existing returned row carries authorized logical text in memory,
 // never the private wire marker. No plaintext is rebound to SQL.
 options.application.cover_letter=text(options.value);
 return true;
}
module.exports={COMPATIBLE_READ_ACTIVE,WRITE_ACTIVE,STRICT_READ_ACTIVE,CUTOVER_APPROVED,initialValue,readCoverLetter,
 assertPendingWriterCompatible,writeNewCoverLetterIfActive,
 ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({encode,decode,writeNewCoverLetter,PREFIX,RESERVED_PREFIX})}:{})};
