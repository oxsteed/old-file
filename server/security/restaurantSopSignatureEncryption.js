'use strict';

// Source-hard-OFF; no runtime environment or request can enable this slice.
const STAGE_SOP_SIGNATURE = false;
const READ_SOP_SIGNATURE = false;
if (READ_SOP_SIGNATURE && !STAGE_SOP_SIGNATURE)
  throw new Error('sop_signature_read_requires_staged_writer');

const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const keyring = require('../utils/encryptionKeyring');
const { AppError } = require('../middleware/errorHandler');

const MAX_FILE_BYTES = 2 * 1024 * 1024; // existing multipart limit
const MAX_ENVELOPE_BYTES = Math.ceil(Math.ceil(MAX_FILE_BYTES / 3) * 4 / 3) * 4 + 4096;
const PREFIX = 'private/encrypted-restaurant-sop-signatures/';
const SHADOW_KEY = /^private\/encrypted-restaurant-sop-signatures\/[a-f0-9]{64}\.enc$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SOURCE_KEY = /^restaurants\/([1-9][0-9]*)\/sop-signatures\/([0-9a-f-]{36})\/[a-f0-9]{32}\.png$/i;
const POSITIVE=/^[1-9][0-9]*$/;
const PNG=Buffer.from([137,80,78,71,13,10,26,10]);
const FORMAT='restaurant-sop-signature-v2';
const IO_TIMEOUT_MS = 120000;
let inFlight = 0;

function failure(code = 'sop_signature_encryption_unavailable') {
  return new AppError('Signature file is unavailable', 503, code);
}
function assert(condition, code) { if (!condition) throw failure(code); }
function isShadowKey(key) { return SHADOW_KEY.test(String(key || '')); }
function isSourceKey(key) { return SOURCE_KEY.test(String(key || '')); }
function scope(row){
  const id=String(row?.id||''),restaurant=String(row?.restaurant_id||''),sop=String(row?.sop_id||''),version=String(row?.sop_version||''),user=String(row?.user_id||'');
  const size=Number(row?.signature_size_bytes),source=row?.signature_storage_key,match=SOURCE_KEY.exec(String(source||''));
  assert([id,restaurant,sop,version].every(x=>POSITIVE.test(x))&&UUID.test(user)&&Number.isSafeInteger(size)&&size>=8&&size<=MAX_FILE_BYTES
    &&match&&match[1]===restaurant&&match[2].toLowerCase()===user.toLowerCase());
  return {id,restaurant,sop,version,user:user.toLowerCase(),size,source};
}
function context(row,key){
  const s=scope(row);assert(isShadowKey(key));
  return {purpose:'uploads',table:'restaurant_sop_acknowledgements',column:'encrypted_signature_object_v2',
    rowId:JSON.stringify([s.id,s.restaurant,s.sop,s.version,s.user,s.source,key,s.size,'image/png'])};
}
function activeKey(env) {
  const status=keyring.keyringStatus(env);
  assert(status.configured && status.mode === 'explicit-wrapped' && status.kekSource === 'OXSTEED_KEK' && status.activeKeyIds?.uploads);
  return status.activeKeyIds.uploads;
}
function validateBytes(bytes,row) {
  assert(Buffer.isBuffer(bytes) && bytes.length === scope(row).size && bytes.subarray(0,8).equals(PNG));
}
function seal(bytes,row,key,env=process.env) {
  activeKey(env);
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
  return row && row.signature_encrypted_payload_format===FORMAT && isShadowKey(row.signature_encrypted_storage_key)
    && Boolean(row.signature_encrypted_at)  && Number.isSafeInteger(Number(row.signature_size_bytes)) && Number(row.signature_size_bytes)>=8 && Number(row.signature_size_bytes)<=MAX_FILE_BYTES;
}
function acquire() {
  if(inFlight>=2)throw failure('sop_signature_encryption_busy');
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
  const original=await readBounded(storage,row.signature_storage_key,MAX_FILE_BYTES);
  validateBytes(original,row);
  if(provided!==undefined){validateBytes(provided,row);assert(original.equals(provided));}
  return original;
}
async function lockReservedDocumentKey(client,key,reason) {
  assert((isSourceKey(key)&&reason==='restaurant-sop-signature-staged')
    || (isShadowKey(key)&&reason==='sop-signature-shadow'));
  const {rows}=await client.query(
    `SELECT id FROM storage_deletion_queue
      WHERE storage_key=$1 AND reason=$2 AND deleted_at IS NULL AND not_before>clock_timestamp()
      FOR UPDATE`,[key,reason]);
  return rows.length===1;
}
async function putVerifiedShadow({row,bytes,client,storage,queue,env,oldKey=null}) {
  const key=PREFIX+crypto.randomBytes(32).toString('hex')+'.enc';
  const envelope=seal(bytes,row,key,env);
  assert(await queue(key,'sop-signature-shadow',{graceHours:24})===true);
  if(oldKey!==null) {
    assert(isShadowKey(oldKey) && oldKey!==key);
    assert(await queue(oldKey,'sop-signature-rotated-shadow',{graceHours:24})===true);
  }
  assert(await lockReservedDocumentKey(client,key,'sop-signature-shadow'));
  assert(await boundedProvider(()=>storage.uploadFile(key,envelope,'application/octet-stream'))===key);
  const persisted=await readBounded(storage,key,MAX_ENVELOPE_BYTES);
  assert(open(persisted,row,key,env).equals(bytes) && parseEnvelope(persisted,row).keyId===activeKey(env));
  return key;
}
// Existing writer transaction owns the acknowledgement, including the INSERT/NULL upgrade and
// original pointer. A separate durable compensation queue owns orphan
// cleanup; do not delete objects on an ambiguous COMMIT.
async function stageShadow({row,bytes,client,storage,queue,env=process.env}) {
  return limited(async()=>{
    assert(row.signature_encrypted_storage_key==null && row.signature_encrypted_payload_format==null && row.signature_encrypted_at==null
      && row.signature_size_bytes==null);
    const original=await readBounded(storage,row.signature_storage_key,MAX_FILE_BYTES);
    if(bytes!==undefined)assert(Buffer.isBuffer(bytes)&&original.equals(bytes));
    row={...row,signature_size_bytes:original.length};
    scope(row);
    await client.query("SET LOCAL idle_in_transaction_session_timeout = '5min'");
    const key=await putVerifiedShadow({row,bytes:original,client,storage,queue,env});
    const {rows}=await client.query(
      `UPDATE restaurant_sop_acknowledgements SET signature_encrypted_storage_key=$2,signature_encrypted_payload_format=$3,signature_encrypted_at=NOW(),
          signature_size_bytes=$4
        WHERE id=$1 AND restaurant_id=$5 AND sop_id=$6 AND user_id=$7 AND sop_version=$8 AND signature_storage_key=$9
          AND signature_encrypted_storage_key IS NULL RETURNING *`,
      [row.id,key,FORMAT,row.signature_size_bytes,row.restaurant_id,row.sop_id,row.user_id,row.sop_version,row.signature_storage_key]);
    assert(rows.length===1 && metadataReady(rows[0]) && rows[0].signature_encrypted_storage_key===key);
    return rows[0];
  });
}
async function authenticatedShadow(storage,row,env) {
  assert(metadataReady(row));
  const envelope=await readBounded(storage,row.signature_encrypted_storage_key,MAX_ENVELOPE_BYTES);
  return {bytes:open(envelope,row,row.signature_encrypted_storage_key,env),keyId:parseEnvelope(envelope,row).keyId};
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
async function rotateRow({row,client,storage,queue,env}) {
  const {bytes,keyId}=await authenticatedShadow(storage,row,env);
  const original=await retainedOriginal(storage,row);
  assert(bytes.equals(original));
  if(keyId===activeKey(env))return 'skipped';
  const oldKey=row.signature_encrypted_storage_key, key=await putVerifiedShadow({row,bytes,client,storage,queue,env,oldKey});
  const {rows}=await client.query(
    `UPDATE restaurant_sop_acknowledgements SET signature_encrypted_storage_key=$2,signature_encrypted_at=NOW()
       WHERE id=$1 AND restaurant_id=$3 AND sop_id=$4 AND user_id=$5 AND sop_version=$6 AND signature_storage_key=$7
         AND signature_encrypted_storage_key=$8 AND signature_encrypted_payload_format=$9 RETURNING *`,
    [row.id,key,row.restaurant_id,row.sop_id,row.user_id,row.sop_version,row.signature_storage_key,oldKey,FORMAT]);
  assert(rows.length===1 && metadataReady(rows[0]) && rows[0].signature_encrypted_storage_key===key);
  return 'rotated';
}
async function runBatch({db,transaction,storage,queue,afterId='0',limit=10,mode='backfill',env=process.env}) {
  assert(/^(0|[1-9][0-9]{0,18})$/.test(afterId)&&BigInt(afterId)<=9223372036854775807n && Number.isSafeInteger(limit) && limit>=1 && limit<=10 && ['backfill','verify','rotate'].includes(mode));
  const activeKeyId=activeKey(env);
  const filter=mode==='backfill'?' AND signature_encrypted_storage_key IS NULL':'';
  // Full final verification must
  // start from zero again after writer coverage is established.
  const {rows:[census]}=await db.query('SELECT COUNT(*)::text AS total FROM restaurant_sop_acknowledgements WHERE signature_storage_key IS NOT NULL');
  const {rows}=await db.query(`SELECT id FROM restaurant_sop_acknowledgements WHERE id>$1 AND signature_storage_key IS NOT NULL${filter} ORDER BY id LIMIT $2`,[afterId,limit]);
  const result={totalRetained:census.total,scanned:rows.length,staged:0,verified:0,rotated:0,missing:0,failed:0,skipped:0,activeKeyMismatch:0,nextAfterId:afterId,activeKeyId};
  for(const {id} of rows){
    result.nextAfterId=String(id);
    try {
      const outcome=await transaction(db,async client=>{
        const {rows:[row]}=await client.query(`SELECT * FROM restaurant_sop_acknowledgements WHERE id=$1 AND signature_storage_key IS NOT NULL${filter} ${mode==='verify'?'FOR SHARE':'FOR UPDATE'}`,[id]);
        if(!row)return 'skipped';
        await client.query("SET LOCAL idle_in_transaction_session_timeout = '5min'");
        if(mode==='backfill'){await stageShadow({row,client,storage,queue,env});return 'staged';}
        if(!metadataReady(row))return 'missing';
        return limited(async()=>{
          if(mode==='rotate')return rotateRow({row,client,storage,queue,env});
          const original=await retainedOriginal(storage,row);
          const {bytes,keyId}=await authenticatedShadow(storage,row,env);
          assert(bytes.equals(original));
          return keyId===activeKeyId?'verified':'activeKeyMismatch';
        });
      },'sop_signature_'+mode);
      result[outcome]++;
    }catch{result.failed++;}
  }
  return result;
}
async function ownerBatch(options) {
  assert(STAGE_SOP_SIGNATURE,'sop_signature_encryption_stage_disabled');
  return runBatch(options);
}
module.exports={lockReservedDocumentKey,STAGE_SOP_SIGNATURE,READ_SOP_SIGNATURE,MAX_FILE_BYTES,MAX_ENVELOPE_BYTES,FORMAT,
  isShadowKey,isSourceKey,metadataReady,seal,open,stageShadow,downloadShadow,runBatch,ownerBatch,failure};
