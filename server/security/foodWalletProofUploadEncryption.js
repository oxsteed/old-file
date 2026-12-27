'use strict';

// Source-hard-OFF; no runtime environment or request can enable this slice.
const STAGE_FOOD_WALLET_LOAD_PROOF = false;
const READ_FOOD_WALLET_LOAD_PROOF = false;
if (READ_FOOD_WALLET_LOAD_PROOF && !STAGE_FOOD_WALLET_LOAD_PROOF)
  throw new Error('wallet_proof_read_requires_staged_writer');

const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const keyring = require('../utils/encryptionKeyring');
const { AppError } = require('../middleware/errorHandler');

const MAX_FILE_BYTES = 10 * 1024 * 1024; // existing multipart limit
const MAX_ENVELOPE_BYTES = Math.ceil(Math.ceil(MAX_FILE_BYTES / 3) * 4 / 3) * 4 + 4096;
const PREFIX = 'private/encrypted-food-wallet-load-proofs/';
const SHADOW_KEY = /^private\/encrypted-food-wallet-load-proofs\/[a-f0-9]{64}\.enc$/;
const SOURCE_KEY = /^food-wallet-load-proofs\/([1-9][0-9]{0,18})\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/[a-f0-9]{32}(\.[a-z0-9]{1,8})?$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MIME = new Set(['image/jpeg','image/png','image/webp','application/pdf']);
const FORMAT = 'food-wallet-load-proof-v2';
const PROJECTION = ', encrypted_storage_key, encrypted_payload_format, encrypted_at';
const IO_TIMEOUT_MS = 120000;
let inFlight = 0;

function failure(code = 'wallet_proof_encryption_unavailable') {
  return new AppError('Receipt file is unavailable', 503, code);
}
function assert(condition, code) { if (!condition) throw failure(code); }
function isShadowKey(key) { return SHADOW_KEY.test(String(key || '')); }
function isSourceKey(key) { return SOURCE_KEY.test(String(key || '')); }
function scope(row) {
  const id=String(row?.id||''), restaurant=String(row?.restaurant_id||''), customer=String(row?.customer_id||'');
  const size=Number(row?.size_bytes),type=row?.mime_type,source=row?.storage_key,digest=row?.sha256,name=row?.file_name;
  const match=SOURCE_KEY.exec(String(source||''));
  assert(UUID.test(id)&&/^[1-9][0-9]{0,18}$/.test(restaurant)&&UUID.test(customer)
    && Number.isSafeInteger(size)&&size>0&&size<=MAX_FILE_BYTES&&MIME.has(type)
    && match&&match[1]===restaurant&&match[2]===customer.toLowerCase()
    && typeof digest==='string'&&/^[a-f0-9]{64}$/.test(digest)
    && (name===null||typeof name==='string'&&name.length<=200));
  return {id:id.toLowerCase(),restaurant,customer:customer.toLowerCase(),size,type,source,digest,name};
}
function context(row,key) {
  const s=scope(row);assert(isShadowKey(key));
  // request_id is intentionally not AAD: an uploaded receipt is later
  // bound exactly once by the atomic claim, and the FK can be released.
  return {purpose:'uploads',table:'food_wallet_load_proofs',column:'encrypted_object_v2',
    rowId:JSON.stringify([s.id,s.restaurant,s.customer,s.source,key,s.size,s.type,s.digest,s.name])};
}
function activeKey(env) {
  const status=keyring.keyringStatus(env);
  assert(status.configured && status.mode === 'explicit-wrapped' && status.kekSource === 'OXSTEED_KEK' && status.activeKeyIds?.uploads);
  return status.activeKeyIds.uploads;
}
function validateBytes(bytes,row) {
  const {size,digest}=scope(row);
  assert(Buffer.isBuffer(bytes)&&bytes.length===size&&crypto.createHash('sha256').update(bytes).digest('hex')===digest);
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
  return row && row.encrypted_payload_format===FORMAT && isShadowKey(row.encrypted_storage_key)
    && Boolean(row.encrypted_at);
}
function acquire() {
  if(inFlight>=2)throw failure('wallet_proof_encryption_busy');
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
  const original=await readBounded(storage,row.storage_key,MAX_FILE_BYTES);
  validateBytes(original,row);
  const detected=await require('file-type').fileTypeFromBuffer(original);
  assert(detected?.mime===row.mime_type);
  if(provided!==undefined){validateBytes(provided,row);assert(original.equals(provided));}
  return original;
}
async function lockReservedProofKey(client,key,reason) {
  assert((isSourceKey(key)&&reason==='food-wallet-load-proof-upload')
    || (isShadowKey(key)&&reason==='food-wallet-load-proof-shadow'));
  const {rows}=await client.query(
    `SELECT id FROM storage_deletion_queue
      WHERE storage_key=$1 AND reason=$2 AND deleted_at IS NULL AND not_before>clock_timestamp()
      FOR UPDATE`,[key,reason]);
  return rows.length===1;
}
async function putVerifiedShadow({row,bytes,client,storage,queue,env,oldKey=null}) {
  const key=PREFIX+crypto.randomBytes(32).toString('hex')+'.enc';
  const envelope=seal(bytes,row,key,env);
  assert(await queue(key,'food-wallet-load-proof-shadow',{graceHours:24})===true);
  if(oldKey!==null) {
    assert(isShadowKey(oldKey) && oldKey!==key);
    assert(await queue(oldKey,'food-wallet-load-proof-rotated-shadow',{graceHours:24})===true);
  }
  assert(await lockReservedProofKey(client,key,'food-wallet-load-proof-shadow'));
  assert(await boundedProvider(()=>storage.uploadFile(key,envelope,'application/octet-stream'))===key);
  const persisted=await readBounded(storage,key,MAX_ENVELOPE_BYTES);
  assert(open(persisted,row,key,env).equals(bytes) && parseEnvelope(persisted,row).keyId===activeKey(env));
  return key;
}
// Existing writer transaction owns the row, including the INSERT and
// original pointer. A separate durable compensation queue owns orphan
// cleanup; do not delete objects on an ambiguous COMMIT.
async function stageShadow({row,bytes,client,storage,queue,env=process.env}) {
  return limited(async()=>{
    scope(row);
    assert(row.encrypted_storage_key==null && row.encrypted_payload_format==null && row.encrypted_at==null);
    await client.query("SET LOCAL idle_in_transaction_session_timeout = '5min'");
    const original=await retainedOriginal(storage,row,bytes);
    const key=await putVerifiedShadow({row,bytes:original,client,storage,queue,env});
    const {rows}=await client.query(
      `UPDATE food_wallet_load_proofs
         SET encrypted_storage_key=$2,encrypted_payload_format=$3,encrypted_at=NOW()
       WHERE id=$1 AND restaurant_id=$4 AND customer_id=$5 AND storage_key=$6
         AND encrypted_storage_key IS NULL RETURNING *`,
      [row.id,key,FORMAT,row.restaurant_id,row.customer_id,row.storage_key]);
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
async function rotateRow({row,client,storage,queue,env}) {
  const {bytes,keyId}=await authenticatedShadow(storage,row,env);
  const original=await retainedOriginal(storage,row);
  assert(bytes.equals(original));
  if(keyId===activeKey(env))return 'skipped';
  const oldKey=row.encrypted_storage_key, key=await putVerifiedShadow({row,bytes,client,storage,queue,env,oldKey});
  const {rows}=await client.query(
    `UPDATE food_wallet_load_proofs SET encrypted_storage_key=$2,encrypted_at=NOW()
       WHERE id=$1 AND restaurant_id=$3 AND customer_id=$4 AND storage_key=$5
         AND encrypted_storage_key=$6 AND encrypted_payload_format=$7 RETURNING *`,
    [row.id,key,row.restaurant_id,row.customer_id,row.storage_key,oldKey,FORMAT]);
  assert(rows.length===1 && metadataReady(rows[0]) && rows[0].encrypted_storage_key===key);
  return 'rotated';
}
async function runBatch({db,transaction,storage,queue,afterId='00000000-0000-0000-0000-000000000000',limit=10,mode='backfill',env=process.env}) {
  assert(UUID.test(afterId) && Number.isSafeInteger(limit) && limit>=1 && limit<=10 && ['backfill','verify','rotate'].includes(mode));
  const activeKeyId=activeKey(env);
  const filter=mode==='backfill'?' AND encrypted_storage_key IS NULL':'';
  // UUIDs are not monotonically assigned. Full final verification must
  // start from zero again after writer coverage is established.
  const {rows:[census]}=await db.query('SELECT COUNT(*)::text AS total FROM food_wallet_load_proofs');
  const {rows}=await db.query(`SELECT id FROM food_wallet_load_proofs WHERE id>$1${filter} ORDER BY id LIMIT $2`,[afterId,limit]);
  const result={totalRetained:census.total,scanned:rows.length,staged:0,verified:0,rotated:0,missing:0,failed:0,skipped:0,activeKeyMismatch:0,nextAfterId:afterId,activeKeyId};
  for(const {id} of rows){
    result.nextAfterId=String(id);
    try {
      const outcome=await transaction(db,async client=>{
        const {rows:[row]}=await client.query(`SELECT * FROM food_wallet_load_proofs WHERE id=$1${filter} ${mode==='verify'?'FOR SHARE':'FOR UPDATE'}`,[id]);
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
      },'food_wallet_load_proof_'+mode);
      result[outcome]++;
    }catch{result.failed++;}
  }
  return result;
}
async function ownerBatch(options) {
  assert(STAGE_FOOD_WALLET_LOAD_PROOF,'wallet_proof_encryption_stage_disabled');
  return runBatch(options);
}
module.exports={lockReservedProofKey,STAGE_FOOD_WALLET_LOAD_PROOF,READ_FOOD_WALLET_LOAD_PROOF,MAX_FILE_BYTES,MAX_ENVELOPE_BYTES,FORMAT,PROJECTION,
  isShadowKey,isSourceKey,metadataReady,seal,open,stageShadow,downloadShadow,runBatch,ownerBatch,failure};
