'use strict';

// Source-only stages. Neither request nor environment may activate them.
const STAGE_SUPPORT_ATTACHMENT_ENCRYPTION=false;
const READ_SUPPORT_ATTACHMENT_ENCRYPTION=false;
if(READ_SUPPORT_ATTACHMENT_ENCRYPTION&&!STAGE_SUPPORT_ATTACHMENT_ENCRYPTION)throw new Error('support_attachment_encryption_read_requires_writer');
const crypto=require('node:crypto');
const keyring=require('../utils/encryptionKeyring');
const PREFIX='private/encrypted-restaurant-support-attachments/';
const SOURCE=/^restaurant-support-cases\/[a-f0-9]{32}(\.[a-z0-9]{1,8})?$/;
const SHADOW=/^private\/encrypted-restaurant-support-attachments\/[a-f0-9]{64}\.enc$/;
const FORMAT='restaurant-support-attachment-v2';
const MAX_BYTES=10*1024*1024;
const MAX_ENVELOPE=Math.ceil(Math.ceil(MAX_BYTES/3)*4/3)*4+4096;
const MIME=/^[a-z0-9][a-z0-9!#$&^_.+\-]*\/[a-z0-9][a-z0-9!#$&^_.+\-]*$/;
let inFlight=0;
function failure(code='support_attachment_encryption_unavailable'){return Object.assign(new Error(code),{code});}
function assert(ok,code){if(!ok)throw failure(code);}
function numericId(value){
  if(typeof value==='number'&&!Number.isSafeInteger(value))throw failure();
  const text=typeof value==='string'||typeof value==='number'?String(value):'';
  assert(/^[1-9][0-9]{0,18}$/.test(text)&&BigInt(text)<=9223372036854775807n);
  return text;
}
function scope(row){
  const id=numericId(row?.id),caseId=numericId(row?.case_id),restaurant=numericId(row?.restaurant_id);
  const size=row?.file_size,type=row?.file_type,source=row?.file_key,kind=row?.attachment_type;
  assert(typeof source==='string'&&SOURCE.test(source)
    &&typeof type==='string'&&type.length<=120&&MIME.test(type)
    &&Number.isSafeInteger(size)&&size>0&&size<=MAX_BYTES
    &&['photo','receipt','document','proof'].includes(kind));
  return {id,caseId,restaurant,size,type,source,kind};
}
function isShadowKey(key){return typeof key==='string'&&SHADOW.test(key);}
function isShadowPrefix(key){return typeof key==='string'&&key.startsWith(PREFIX);}
function sameScope(a,b){
  try{return JSON.stringify(scope(a))===JSON.stringify(scope(b));}catch{return false;}
}
function context(row,key){
  const s=scope(row);assert(isShadowKey(key));
  // uploader account may be nulled for retention; case archive marker
  // changes legitimately. Neither belongs to the immutable object identity.
  return {purpose:'uploads',table:'restaurant_support_case_attachments',column:'encrypted_object_v2',
    rowId:JSON.stringify([s.id,s.caseId,s.restaurant,s.source,key,s.size,s.type,s.kind])};
}
function explicitKey(env=process.env){
  const s=keyring.keyringStatus(env);
  assert(s.configured&&s.mode==='explicit-wrapped'&&s.kekSource==='OXSTEED_KEK'&&s.activeKeyIds?.uploads);
  return s.activeKeyIds.uploads;
}
function validateBytes(bytes,row){
  const s=scope(row);assert(Buffer.isBuffer(bytes)&&bytes.length===s.size);
}
function seal(bytes,row,key,env=process.env){
  explicitKey(env);validateBytes(bytes,row);
  try{const value=Buffer.from(keyring.encryptValue(bytes.toString('base64'),context(row,key),env),'ascii');
    assert(value.length<=MAX_ENVELOPE);return value;}catch{throw failure();}
}
function canonicalSegment(segment,length){
  assert(typeof segment==='string'&&segment.length&&segment.length<=MAX_ENVELOPE);
  const bytes=Buffer.from(segment,'base64url');
  assert(bytes.length===length&&bytes.toString('base64url')===segment);
}
function open(bytes,row,key,env=process.env){
  explicitKey(env);const s=scope(row);
  assert(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=MAX_ENVELOPE);
  const value=bytes.toString('ascii');assert(Buffer.from(value,'ascii').equals(bytes));
  const parts=value.split('.');
  assert(parts.length===5&&parts[0]==='v2'&&/^[a-z][a-z0-9-]{1,63}$/.test(parts[1]));
  canonicalSegment(parts[2],12);canonicalSegment(parts[3],Math.ceil(s.size/3)*4);canonicalSegment(parts[4],16);
  try{
    const plaintext=keyring.decryptValue(value,context(row,key),env);
    const result=Buffer.from(plaintext,'base64');
    assert(result.length===s.size&&result.toString('base64')===plaintext);return result;
  }catch{throw failure();}
}
async function limited(work){
  if(inFlight>=2)throw failure('support_attachment_encryption_busy');
  inFlight++;try{return await work();}finally{inFlight--;}
}
async function readBounded(storage,key,max){
  const abort=new AbortController();let stream;
  const timer=setTimeout(()=>{abort.abort();stream?.destroy?.(failure());},120000);
  try{
    stream=await storage.getObjectStream(key,{abortSignal:abort.signal});
    assert(!abort.signal.aborted&&stream&&typeof stream[Symbol.asyncIterator]==='function');
    const buffer=Buffer.allocUnsafe(max);let length=0;
    for await(const chunk of stream){
      assert(!abort.signal.aborted&&(Buffer.isBuffer(chunk)||chunk instanceof Uint8Array)&&length+chunk.length<=max);
      buffer.set(chunk,length);length+=chunk.length;
    }
    assert(!abort.signal.aborted&&length>0);return buffer.subarray(0,length);
  }catch{throw failure();}
  finally{clearTimeout(timer);stream?.destroy?.();}
}
async function putBounded(storage,key,bytes,type,options={}){
  const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),120000);
  try{const stored=await storage.uploadFile(key,bytes,type,{...options,abortSignal:abort.signal});
    assert(!abort.signal.aborted&&stored===key);return stored;
  }catch{throw failure();}
  finally{clearTimeout(timer);}
}

function hasShadow(row){
  return Boolean(row&&row.encrypted_payload_format===FORMAT&&row.encrypted_at&&isShadowKey(row.encrypted_storage_key));
}
function shadowAbsent(row){return row.encrypted_storage_key==null&&row.encrypted_payload_format==null&&row.encrypted_at==null;}
function createShadowKey(){return PREFIX+crypto.randomBytes(32).toString('hex')+'.enc';}
const REASON='restaurant-support-attachment-staged';
async function reserve(storageKey,queue){assert(await queue(storageKey,REASON,{graceHours:24})===true);}
async function lockReservations(client,keys){
  for(const key of [...new Set(keys)].sort()){
    const {rows}=await client.query(`SELECT id FROM storage_deletion_queue
      WHERE storage_key = $1 AND reason = $2 AND deleted_at IS NULL AND not_before > clock_timestamp() FOR UPDATE`,[key,REASON]);
    assert(rows.length===1);
  }
}
// Caller allocates/reserves all fresh key(s) before object I/O. Returns
// only after exact read-back and full authenticated verification.
async function prepareShadow({row,bytes,key,storage,env=process.env}){
  return limited(async()=>{
    explicitKey(env);scope(row);assert(shadowAbsent(row)&&isShadowKey(key));
    const original=await readBounded(storage,row.file_key,MAX_BYTES);
    validateBytes(original,row);
    if(bytes!==undefined){validateBytes(bytes,row);assert(original.equals(bytes));}
    const envelope=seal(original,row,key,env);
    await putBounded(storage,key,envelope,'application/octet-stream');
    const persisted=await readBounded(storage,key,MAX_ENVELOPE);
    assert(open(persisted,row,key,env).equals(original));
  });
}
async function readShadow({row,storage,env=process.env},consume=bytes=>bytes){
  return limited(async()=>{
    assert(hasShadow(row));const envelope=await readBounded(storage,row.encrypted_storage_key,MAX_ENVELOPE);
    return consume(open(envelope,row,row.encrypted_storage_key,env));
  });
}
// No scope or object source returned to a caller. Legacy mode retains its
// exact pre-stage DTO; strict mode emits no bearer URL or storage location.
function presentAttachment(row,{strict=READ_SUPPORT_ATTACHMENT_ENCRYPTION,restaurantId}={}){
  const {encrypted_storage_key,encrypted_payload_format,encrypted_at,...safe}=row;
  if(!strict)return safe;
  let available=false;
  try{scope({...row,restaurant_id:restaurantId??row.restaurant_id});available=hasShadow(row);}catch{}
  delete safe.file_key;safe.file_url=null;safe.download_authenticated=available;
  return safe;
}
module.exports={STAGE_SUPPORT_ATTACHMENT_ENCRYPTION,READ_SUPPORT_ATTACHMENT_ENCRYPTION,PREFIX,FORMAT,MAX_BYTES,MAX_ENVELOPE,REASON,
 numericId,scope,sameScope,explicitKey,isShadowKey,isShadowPrefix,hasShadow,shadowAbsent,seal,open,limited,readBounded,
 createShadowKey,reserve,lockReservations,prepareShadow,readShadow,presentAttachment,putBounded};
