'use strict';

// Source-hard-OFF; no runtime environment or request can enable this slice.
const STAGE_ACCESS_REQUEST_ATTACHMENT = false;
const READ_ACCESS_REQUEST_ATTACHMENT = false;
if (READ_ACCESS_REQUEST_ATTACHMENT && !STAGE_ACCESS_REQUEST_ATTACHMENT)
  throw new Error('access_attachment_read_requires_staged_writer');

const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const keyring = require('../utils/encryptionKeyring');
const dedicatedUploads=require('./mailDigitalUploadsKeyPolicy');
const { AppError } = require('../middleware/errorHandler');

const MAX_FILE_BYTES = 10 * 1024 * 1024; // existing multipart limit
const MAX_ENVELOPE_BYTES = Math.ceil(Math.ceil(MAX_FILE_BYTES / 3) * 4 / 3) * 4 + 4096;
const PREFIX = 'private/encrypted-access-request-attachments/';
const SHADOW_KEY = /^private\/encrypted-access-request-attachments\/[a-f0-9]{64}\.enc$/;
const SOURCE_KEY = /^access-requests\/([1-9][0-9]{0,18})\/[a-f0-9]{32}(\.[a-z0-9]{1,8})?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BIGINT = /^[1-9][0-9]{0,18}$/;
const MIME = new Set(['application/pdf','image/png','image/jpeg','image/webp','image/gif','text/plain','text/csv',
  'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet']);
const FORMAT = 'access-request-attachment-v2';
const PROJECTION = ', encrypted_storage_key, encrypted_payload_format, encrypted_at';
const IO_TIMEOUT_MS = 120000;
let inFlight = 0;

function failure(code = 'access_attachment_encryption_unavailable') {
  return new AppError('Attachment file is unavailable', 503, code);
}
function assert(condition, code) { if (!condition) throw failure(code); }
function isShadowKey(key) { return SHADOW_KEY.test(String(key || '')); }
function isSourceKey(key) { return SOURCE_KEY.test(String(key || '')); }
function scope(row) {
  const id=String(row?.id || ''), request=String(row?.request_id || ''), uploader=String(row?.uploaded_by || '');
  const size=Number(row?.size_bytes), type=row?.mime_type, source=row?.storage_key, name=row?.file_name;
  assert(BIGINT.test(id) && BIGINT.test(request) && UUID.test(uploader)
    && Number.isSafeInteger(size) && size>0 && size<=MAX_FILE_BYTES && MIME.has(type)
    && isSourceKey(source) && SOURCE_KEY.exec(source)[1]===request
    && typeof name==='string' && /^[A-Za-z0-9_-][A-Za-z0-9._-]{0,199}$/.test(name));
  return {id,request,uploader:uploader.toLowerCase(),size,type,source,name};
}
function context(row,key) {
  const s=scope(row); assert(isShadowKey(key));
  return {purpose:'uploads',table:'access_request_attachments',column:'encrypted_object_v2',
    rowId:JSON.stringify([s.id,s.request,s.uploader,s.source,key,s.size,s.type,s.name])};
}
function activeKey(env) {
  const status=keyring.keyringStatus(env);
  assert(status.configured && status.mode === 'explicit-wrapped' && status.kekSource === 'OXSTEED_KEK' && status.activeKeyIds?.uploads);
  return status.activeKeyIds.uploads;
}
function dedicatedKey(env){try{return dedicatedUploads.requireDedicatedUploadsGeneration(env);}catch{throw failure();}}
function requireConditionalStorage(storage,env=process.env) {
  dedicatedKey(env);
  assert(typeof storage?.putObjectIfAbsent==='function' && typeof storage?.readExact==='function','access_attachment_conditional_storage_unavailable');
}
const CONDITIONAL_HOLD='access-request-attachment-conditional-unverified';
// Durable exclusive reservation on an independent autocommit pool. An
// unproved write or collision never becomes an automatic deletion claim.
async function reserveConditionalKey(db,key){
  assert(isSourceKey(key)||isShadowKey(key));
  const {rows}=await db.query(`INSERT INTO storage_deletion_queue(storage_key,reason,not_before)
    VALUES($1,$2,'infinity'::timestamptz) ON CONFLICT(storage_key) DO NOTHING RETURNING id`,[key,CONDITIONAL_HOLD]);
  return rows.length===1;
}
async function promoteConditionalReservation(client,key,reason){
  assert((isSourceKey(key)&&reason==='access-request-attachment-upload')||(isShadowKey(key)&&reason==='access-request-attachment-shadow'));
  const {rows}=await client.query(`UPDATE storage_deletion_queue SET reason=$2,not_before=NOW()+INTERVAL '24 hours'
    WHERE storage_key=$1 AND reason=$3 AND not_before='infinity'::timestamptz AND deleted_at IS NULL RETURNING id`,[key,reason,CONDITIONAL_HOLD]);
  assert(rows.length===1);
}
function validateBytes(bytes,row) {
  assert(Buffer.isBuffer(bytes) && bytes.length === scope(row).size);
}
function seal(bytes,row,key,env=process.env) {
  dedicatedKey(env);
  validateBytes(bytes,row);
  const envelope=Buffer.from(keyring.encryptValue(bytes.toString('base64'),context(row,key),env),'ascii');
  assert(envelope.length <= MAX_ENVELOPE_BYTES);
  return envelope;
}
function canonical(segment,length) {
  // Same native decoder + exact canonical roundtrip as staff documents;
  // do not use stack-heavy regex on potentially multi-megabyte segments.
  assert(typeof segment === 'string' && segment.length > 0 && segment.length <= MAX_ENVELOPE_BYTES);
  const bytes=Buffer.from(segment,'base64url');
  assert(bytes.toString('base64url') === segment && bytes.length === length);
}
function parseEnvelope(bytes,row) {
  const { size }=scope(row);
  assert(Buffer.isBuffer(bytes) && bytes.length>0 && bytes.length<=MAX_ENVELOPE_BYTES);
  const value=bytes.toString('ascii');
  assert(Buffer.from(value,'ascii').equals(bytes));
  const parts=value.split('.');
  assert(parts.length===5 && parts[0]==='v2' && /^[a-z][a-z0-9-]{1,63}$/.test(parts[1]));
  canonical(parts[2],12);
  canonical(parts[3],Math.ceil(size/3)*4);
  canonical(parts[4],16);
  return {value,keyId:parts[1]};
}
function open(bytes,row,key,env=process.env) {
  activeKey(env);
  const {value}=parseEnvelope(bytes,row);
  try {
    const encoded=keyring.decryptValue(value, context(row,key),env);
    const result=Buffer.from(encoded,'base64');
    validateBytes(result,row);
    assert(result.toString('base64')===encoded);
    return result;
  } catch { throw failure(); }
}
function metadataReady(row) {
  return row && row.encrypted_payload_format===FORMAT && isShadowKey(row.encrypted_storage_key)
    && Boolean(row.encrypted_at);
}
function acquire() {
  if(inFlight>=2)throw failure('access_attachment_encryption_busy');
  inFlight++;
  let done=false;
  return ()=>{if(!done){done=true;inFlight--;}};
}
async function limited(work) {
  const release=acquire();
  try{return await work();}finally{release();}
}
async function boundedProvider(operation,lateResult) {
  let expired=false, timer;
  const pending=Promise.resolve().then(operation).then(value=>{
    if(expired) { lateResult?.(value); throw failure(); }
    return value;
  });
  try {
    return await Promise.race([pending,new Promise((_,reject)=>{
      timer=setTimeout(()=>{expired=true;reject(failure());},IO_TIMEOUT_MS);
      timer.unref?.();
    })]);
  } finally {clearTimeout(timer);}
}
// Only an independently proven conditional provider adapter may satisfy
// staged writes. The production storage utility has no such export, so
// changing the literal gate alone still refuses. No legacy PUT fallback or
// GET-then-PUT; uncertain acknowledgement retains the reserved object.
async function putExactConditional({storage,key,bytes,contentType,env=process.env,originalName}) {
  requireConditionalStorage(storage,env);
  assert((isSourceKey(key)||isShadowKey(key))&&Buffer.isBuffer(bytes)&&bytes.length>0
    && bytes.length<=(isShadowKey(key)?MAX_ENVELOPE_BYTES:MAX_FILE_BYTES));
  const snapshot=Buffer.from(bytes),sha256=crypto.createHash('sha256').update(snapshot).digest('hex');
  const options={signal:AbortSignal.timeout(IO_TIMEOUT_MS),contentType,...(originalName?{originalName}:{})};
  try{
    const receipt=await boundedProvider(()=>storage.putObjectIfAbsent(key,snapshot,options));
    assert(receipt?.stored===true,'access_attachment_conditional_collision_or_uncertain');
    const persisted=await boundedProvider(()=>storage.readExact(key,{size:snapshot.length,sha256,signal:AbortSignal.timeout(IO_TIMEOUT_MS)}));
    assert(Buffer.isBuffer(persisted)&&persisted.length===snapshot.length&&crypto.createHash('sha256').update(persisted).digest('hex')===sha256&&persisted.equals(snapshot));
    return persisted;
  }finally{snapshot.fill(0);}
}
async function readBounded(storage,key,max) {
  const stream=await boundedProvider(()=>storage.getObjectStream(key),value=>value?.destroy?.());
  assert(stream && typeof stream[Symbol.asyncIterator]==='function');
  const bytes=Buffer.allocUnsafe(max);
  let length=0;
  const timer=setTimeout(()=>stream.destroy?.(failure()),IO_TIMEOUT_MS);
  timer.unref?.();
  try {
    for await(const chunk of stream){
      assert(Buffer.isBuffer(chunk)||chunk instanceof Uint8Array);
      assert(length+chunk.length<=max);
      bytes.set(chunk,length);length+=chunk.length;
    }
    assert(length>0);
    return bytes.subarray(0,length);
  } finally {clearTimeout(timer);stream.destroy?.();}
}
async function retainedOriginal(storage,row,provided) {
  const original=await readBounded(storage,row.storage_key,MAX_FILE_BYTES);
  validateBytes(original,row);
  const extension=row.file_name.split('.').pop().toLowerCase();
  assert(await require('../services/access/requestAttachments')._internal.sniffMime(original,extension)===row.mime_type);
  if(provided!==undefined){validateBytes(provided,row);assert(original.equals(provided));}
  return original;
}
async function lockReservedAttachmentKey(client,key,reason) {
  assert((isSourceKey(key)&&reason==='access-request-attachment-upload')
    || (isShadowKey(key)&&reason==='access-request-attachment-shadow')
    || ((isSourceKey(key)||isShadowKey(key))&&reason===CONDITIONAL_HOLD));
  const {rows}=await client.query(
    `SELECT id FROM storage_deletion_queue
      WHERE storage_key=$1 AND reason=$2 AND deleted_at IS NULL AND not_before>clock_timestamp()
      FOR UPDATE`,[key,reason]);
  return rows.length===1;
}
async function putVerifiedShadow({row,bytes,client,storage,queue,reserve,env,oldKey=null}) {
  requireConditionalStorage(storage,env);
  const generation=dedicatedKey(env),key=PREFIX+crypto.randomBytes(32).toString('hex')+'.enc';
  const envelope=seal(bytes,row,key,env);
  try{
  assert(typeof reserve==='function'&&await reserve(key)===true);
  if(oldKey!==null) {
    assert(isShadowKey(oldKey) && oldKey!==key);
    assert(await queue(oldKey,'access-request-attachment-rotated-shadow',{graceHours:24})===true);
  }
  assert(await lockReservedAttachmentKey(client,key,CONDITIONAL_HOLD));
  const persisted=await putExactConditional({storage,key,bytes:envelope,contentType:'application/octet-stream',env});
  try{
    assert(open(persisted,row,key,env).equals(bytes));
    dedicatedUploads.requireCurrentUploadEnvelope(persisted.toString('ascii'),generation,context(row,key),bytes.toString('base64'),env);
  }catch{throw failure();}
  await promoteConditionalReservation(client,key,'access-request-attachment-shadow');
  return key;
  }finally{envelope.fill(0);}
}
// Existing writer transaction owns the row, including the INSERT and
// original pointer. A separate durable compensation queue owns orphan
// cleanup; do not delete objects on an ambiguous COMMIT.
async function stageShadow({row,bytes,client,storage,queue,reserve,env=process.env}) {
  return limited(async()=>{
    requireConditionalStorage(storage,env);
    scope(row);
    assert(row.encrypted_storage_key==null && row.encrypted_payload_format==null && row.encrypted_at==null);
    await client.query("SET LOCAL idle_in_transaction_session_timeout = '5min'");
    const original=await retainedOriginal(storage,row,bytes);
    const key=await putVerifiedShadow({row,bytes:original,client,storage,queue,reserve,env});
    const {rows}=await client.query(
      `UPDATE access_request_attachments
         SET encrypted_storage_key=$2,encrypted_payload_format=$3,encrypted_at=NOW()
       WHERE id=$1 AND request_id=$4 AND uploaded_by=$5 AND storage_key=$6
         AND encrypted_storage_key IS NULL RETURNING *`,
      [row.id,key,FORMAT,row.request_id,row.uploaded_by,row.storage_key]);
    assert(rows.length===1 && metadataReady(rows[0]) && rows[0].encrypted_storage_key===key);
    return rows[0];
  });
}
async function authenticatedShadow(storage,row,env) {
  assert(metadataReady(row));
  const envelope=await readBounded(storage,row.encrypted_storage_key,MAX_ENVELOPE_BYTES);
  return {bytes:open(envelope,row,row.encrypted_storage_key,env),keyId:parseEnvelope(envelope,row).keyId};
}
// Hold a process-wide slot through actual stream consumption; timeout and
// abort release exactly once. Authorization/audit callback resolves
// before a Readable exists, so no bytes can escape on failure.
async function downloadShadow({row,storage,authorizeRelease,env=process.env}) {
  const release=acquire();
  let timer;
  try {
    const {bytes}=await authenticatedShadow(storage,row,env);
    assert(typeof authorizeRelease==='function');
    await authorizeRelease();
    const stream=Readable.from([bytes]);
    const finish=()=>{clearTimeout(timer);release();};
    stream.once('end',finish);stream.once('close',finish);stream.once('error',finish);
    timer=setTimeout(()=>stream.destroy(failure()),IO_TIMEOUT_MS);
    timer.unref?.();
    return stream;
  }catch(error){clearTimeout(timer);release();throw error;}
}
async function rotateRow({row,client,storage,queue,reserve,env}) {
  const {bytes,keyId}=await authenticatedShadow(storage,row,env);
  const original=await retainedOriginal(storage,row);
  assert(bytes.equals(original));
  if(keyId===dedicatedKey(env))return 'skipped';
  const oldKey=row.encrypted_storage_key, key=await putVerifiedShadow({row,bytes,client,storage,queue,reserve,env,oldKey});
  const {rows}=await client.query(
    `UPDATE access_request_attachments SET encrypted_storage_key=$2,encrypted_at=NOW()
       WHERE id=$1 AND request_id=$3 AND uploaded_by=$4 AND storage_key=$5
         AND encrypted_storage_key=$6 AND encrypted_payload_format=$7 RETURNING *`,
    [row.id,key,row.request_id,row.uploaded_by,row.storage_key,oldKey,FORMAT]);
  assert(rows.length===1 && metadataReady(rows[0]) && rows[0].encrypted_storage_key===key);
  return 'rotated';
}
async function runBatch({db,transaction,storage,queue,reserve=key=>reserveConditionalKey(db,key),afterId='0',limit=10,mode='backfill',env=process.env}) {
  assert((afterId==='0'||BIGINT.test(afterId)) && Number.isSafeInteger(limit) && limit>=1 && limit<=10 && ['backfill','verify','rotate'].includes(mode));
  const activeKeyId=dedicatedKey(env);
  const filter=mode==='backfill'?' AND encrypted_storage_key IS NULL':'';
  // Final proof must start from zero after writer coverage is established.
  const {rows:[census]}=await db.query('SELECT COUNT(*)::text AS total, COALESCE(MAX(id),0)::text AS high_water FROM access_request_attachments');
  const {rows}=await db.query(`SELECT id FROM access_request_attachments WHERE id>$1${filter} ORDER BY id LIMIT $2`,[afterId,limit]);
  const result={totalRetained:census.total,highWater:census.high_water,scanned:rows.length,staged:0,verified:0,rotated:0,missing:0,failed:0,skipped:0,activeKeyMismatch:0,nextAfterId:afterId,activeKeyId};
  for(const {id} of rows){
    result.nextAfterId=String(id);
    try {
      const outcome=await transaction(db,async client=>{
        const {rows:[row]}=await client.query(`SELECT * FROM access_request_attachments WHERE id=$1${filter} ${mode==='verify'?'FOR SHARE':'FOR UPDATE'}`,[id]);
        if(!row)return 'skipped';
        await client.query("SET LOCAL idle_in_transaction_session_timeout = '5min'");
        if(mode==='backfill'){await stageShadow({row,client,storage,queue,reserve,env});return 'staged';}
        if(!metadataReady(row))return 'missing';
        return limited(async()=>{
          if(mode==='rotate')return rotateRow({row,client,storage,queue,reserve,env});
          const original=await retainedOriginal(storage,row);
          const {bytes,keyId}=await authenticatedShadow(storage,row,env);
          assert(bytes.equals(original));
          return keyId===activeKeyId?'verified':'activeKeyMismatch';
        });
      },'access_request_attachment_'+mode);
      result[outcome]++;
    }catch{result.failed++;}
  }
  return result;
}
async function ownerBatch(options) {
  assert(STAGE_ACCESS_REQUEST_ATTACHMENT,'access_attachment_encryption_stage_disabled');
  return runBatch(options);
}
module.exports={CONDITIONAL_HOLD,reserveConditionalKey,promoteConditionalReservation,requireConditionalStorage,putExactConditional,lockReservedAttachmentKey,STAGE_ACCESS_REQUEST_ATTACHMENT,READ_ACCESS_REQUEST_ATTACHMENT,MAX_FILE_BYTES,MAX_ENVELOPE_BYTES,FORMAT,PROJECTION,
  isShadowKey,isSourceKey,metadataReady,seal,open,stageShadow,downloadShadow,runBatch,ownerBatch,failure};
