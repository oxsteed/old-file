'use strict';

// PROOF ONLY. No product writer, route, schema, storage import or cleanup
// worker calls this module. Private file examples use the explicit synthetic
// adapter injected by tests. A future integration requires the independent
// retained-reference/tombstone/cascade contract documented in the audit.
const STAGE_BUSINESS_LAUNCH_ATTACHMENT = false;
const READ_BUSINESS_LAUNCH_ATTACHMENT = false;
const OWNER_BUSINESS_LAUNCH_ATTACHMENT_PROOF = false;
const { createHash } = require('node:crypto');
const { Readable } = require('node:stream');
const keyring = require('../utils/encryptionKeyring');
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_ENVELOPE_BYTES = Math.ceil(Math.ceil(MAX_FILE_BYTES / 3) * 4 / 3) * 4 + 4096;
const SOURCE = /^business-launch\/private\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/[0-9a-f]{32}(\.[a-z0-9]{1,8})?$/;
const SHADOW = /^private\/encrypted-business-launch-attachments\/[0-9a-f]{64}\.enc$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HASH = /^[a-f0-9]{64}$/;
const FORMAT = 'business-launch-attachment-v2';
const VISIBILITY = new Set(['shared','applicant_only','consultant_only','internal']);
const MIME = new Set(['image/jpeg','image/png','image/gif','image/webp','application/pdf',
  'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'video/webm','video/mp4','video/quicktime','video/x-m4v','video/3gpp','video/3gpp2',
  'audio/mpeg','audio/wav','audio/x-wav','audio/ogg','video/ogg']);
const fail = () => new Error('Business Launch attachment proof unavailable');
function assert(value) { if(!value)throw fail(); }
function scope(row) {
  assert(row && typeof row.id === 'string' && UUID.test(row.id)
    && typeof row.request_id === 'string' && UUID.test(row.request_id)
    && typeof row.uploaded_by === 'string' && UUID.test(row.uploaded_by));
  const size=Number(row.size_bytes), source=SOURCE.exec(row.storage_key || '');
  assert(source && source[1]===row.request_id && typeof row.storage_key==='string'
    && Number.isSafeInteger(size)&&size>0&&size<=MAX_FILE_BYTES
    && typeof row.sha256==='string'&&HASH.test(row.sha256)
    && typeof row.content_type==='string'&&MIME.has(row.content_type)
    && typeof row.original_name==='string'&&row.original_name.length>0&&Array.from(row.original_name).length<=255
    && !row.original_name.includes('\0')&&Buffer.from(row.original_name,'utf8').toString('utf8')===row.original_name);
  return {id:row.id,request:row.request_id,uploader:row.uploaded_by,source:row.storage_key,size,type:row.content_type,digest:row.sha256,name:row.original_name};
}
function context(row,key) {
  const s=scope(row);
  assert(typeof key==='string'&&SHADOW.test(key));
  // visibility, current assigned consultant, deletion status and current
  // applicant/admin authorization are mutable and MUST be checked at release,
  // not embedded as immutable encryption context. Uploader remains RESTRICT
  // under current canonical DDL.
  return {purpose:'uploads',table:'business_launch_attachments',column:'encrypted_object_v2',
    rowId:JSON.stringify([s.id,s.request,s.uploader,s.source,key,s.size,s.type,s.digest,s.name])};
}
function activeKey(env) {
  const ring=keyring.loadKeyring(env),active=ring.activeByPurpose.get('uploads');
  assert(ring.mode==='explicit-wrapped'&&ring.kekSource==='OXSTEED_KEK'&&active&&!active.keyId.includes('bootstrap'));
  const kek=Buffer.from(env.OXSTEED_KEK.trim(),'hex');
  const legacy=env.ENCRYPTION_KEY?(/^[a-f0-9]{64}$/i.test(env.ENCRYPTION_KEY.trim())?Buffer.from(env.ENCRYPTION_KEY.trim(),'hex'):null):null;
  assert((!env.ENCRYPTION_KEY||legacy)&&(!legacy||!legacy.equals(kek))&&!active.dek.equals(kek)
    && !active.dek.equals(keyring.deriveBootstrapDek(kek,'uploads'))
    && (!legacy||!active.dek.equals(legacy)&&!active.dek.equals(keyring.deriveBootstrapDek(legacy,'uploads'))));
  const distinct=new Set();
  for(const entry of ring.keys.values()){
    const hex=entry.dek.toString('hex');assert(!distinct.has(hex));distinct.add(hex);
  }
  return active.keyId;
}
function validateBytes(bytes,row) {
  const s=scope(row);
  assert(Buffer.isBuffer(bytes)&&bytes.length===s.size&&createHash('sha256').update(bytes).digest('hex')===s.digest);
}
function canonical(segment,length) {
  assert(typeof segment==='string'&&segment.length>0&&segment.length<=MAX_ENVELOPE_BYTES);
  const bytes=Buffer.from(segment,'base64url');
  assert(bytes.length===length&&bytes.toString('base64url')===segment);
}
function parseEnvelope(bytes,row) {
  const s=scope(row);
  assert(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=MAX_ENVELOPE_BYTES);
  const value=bytes.toString('ascii');
  assert(Buffer.from(value,'ascii').equals(bytes));
  const parts=value.split('.');
  assert(parts.length===5&&parts[0]==='v2'&&/^[a-z][a-z0-9-]{1,63}$/.test(parts[1]));
  canonical(parts[2],12);canonical(parts[3],Math.ceil(s.size/3)*4);canonical(parts[4],16);
  return {value,keyId:parts[1]};
}
function seal(bytes,row,key,env) {
  activeKey(env);validateBytes(bytes,row);
  const envelope=Buffer.from(keyring.encryptValue(bytes.toString('base64'),context(row,key),env),'ascii');
  parseEnvelope(envelope,row);return envelope;
}
function open(envelope,row,key,env) {
  try {
    activeKey(env);
    const parsed=parseEnvelope(envelope,row);
    const ring=keyring.loadKeyring(env);
    assert(ring.keys.get(parsed.keyId)?.purpose==='uploads');
    const encoded=keyring.decryptValue(parsed.value,context(row,key),env);
    const bytes=Buffer.from(encoded,'base64');
    validateBytes(bytes,row);assert(bytes.toString('base64')===encoded);
    return {bytes,keyId:parsed.keyId};
  }catch{throw fail();}
}
function metadataReady(row) {
  return row?.encrypted_payload_format===FORMAT&&typeof row.encrypted_storage_key==='string'
    && SHADOW.test(row.encrypted_storage_key)&&Number.isFinite(Date.parse(row.encrypted_at));
}
async function readBounded(adapter,key,max,{timeoutMs=5000}={}) {
  assert(adapter&&typeof adapter.getObjectStream==='function'&&Number.isSafeInteger(timeoutMs)&&timeoutMs>0&&timeoutMs<=5000);
  const controller=new AbortController();
  let stream,timer;
  const expired=new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();stream?.destroy?.();reject(fail());},timeoutMs);});
  try {
    // If adapter opens after timeout, destroy that late stream without using it.
    stream=await Promise.race([Promise.resolve().then(()=>adapter.getObjectStream(key,{signal:controller.signal})).then(value=>{
      if(controller.signal.aborted){value?.destroy?.();throw fail();}return value;
    }),expired]);
    assert(stream&&typeof stream[Symbol.asyncIterator]==='function');
    const result=await Promise.race([(async()=>{
      const chunks=[];let bytes=0;
      for await(const chunk of stream){
        assert(Buffer.isBuffer(chunk)||chunk instanceof Uint8Array);
        bytes+=chunk.length;assert(bytes<=max);chunks.push(Buffer.from(chunk));
      }
      assert(bytes>0);return Buffer.concat(chunks,bytes);
    })(),expired]);
    return result;
  }catch{throw fail();}
  finally{clearTimeout(timer);stream?.destroy?.();}
}
async function verifyRow({row,adapter,env}) {
  try {
    scope(row);
    // Retention/erasure decision is not established by source inspection.
    // Never infer tombstoned files should be fetched or destroyed.
    if(row.deleted_at!=null)return {state:'retentionUnresolved',activationReady:false};
    if(!metadataReady(row))return {state:'missing',activationReady:false};
    const source=await readBounded(adapter,row.storage_key,MAX_FILE_BYTES);
    validateBytes(source,row);
    const envelope=await readBounded(adapter,row.encrypted_storage_key,MAX_ENVELOPE_BYTES);
    const result=open(envelope,row,row.encrypted_storage_key,env);
    assert(result.bytes.equals(source));
    return {state:result.keyId===activeKey(env)?'authenticatedCurrent':'authenticatedRetired',activationReady:false};
  } catch{return {state:'invalid',activationReady:false};}
}
function canRead(row,request,actor) {
  try {
    scope(row);
    assert(request&&request.id===row.request_id&&row.deleted_at==null&&VISIBILITY.has(row.visibility)
      && actor&&typeof actor.id==='string'&&UUID.test(actor.id));
    // Pure mirror of the existing controller boundary for fixture tests.
    // A future product route must enforce authoritative server grants; never
    // use these values from a request body or claim they replace middleware.
    if(actor.isAdmin===true)return true;
    if(actor.id===request.user_id)return ['shared','applicant_only'].includes(row.visibility);
    if(actor.id===request.consultant_assigned_id)return ['shared','consultant_only'].includes(row.visibility);
    return false;
  }catch{return false;}
}
// Proof-only authenticated content contract. The callback loads the current
// authoritative row, request and actor from a trusted synthetic repo, before
// and after the bounded read. No stream exists until the second authorization.
async function authorizedFixtureContent({attachmentId,loadCurrent,adapter,env}) {
  try{
    assert(typeof attachmentId==='string'&&UUID.test(attachmentId)&&typeof loadCurrent==='function');
    const loaded=await loadCurrent(attachmentId);
    assert(loaded?.row&&loaded.request&&loaded.actor);
    const initial={row:{...loaded.row},request:{...loaded.request},actor:{...loaded.actor}};
    assert(initial.row.id===attachmentId&&canRead(initial.row,initial.request,initial.actor)&&metadataReady(initial.row));
    const originalContext=JSON.stringify(context(initial.row,initial.row.encrypted_storage_key));
    const envelope=await readBounded(adapter,initial.row.encrypted_storage_key,MAX_ENVELOPE_BYTES);
    const result=open(envelope,initial.row,initial.row.encrypted_storage_key,env);
    const final=await loadCurrent(attachmentId);
    assert(final?.row?.id===attachmentId&&final.actor.id===initial.actor.id&&canRead(final.row,final.request,final.actor)
      && metadataReady(final.row)&&originalContext===JSON.stringify(context(final.row,final.row.encrypted_storage_key))
      && final.row.encrypted_at===initial.row.encrypted_at);
    return Readable.from([result.bytes]);
  }catch{throw fail();}
}
async function ownerProof() { assert(OWNER_BUSINESS_LAUNCH_ATTACHMENT_PROOF); }

module.exports={STAGE_BUSINESS_LAUNCH_ATTACHMENT,READ_BUSINESS_LAUNCH_ATTACHMENT,OWNER_BUSINESS_LAUNCH_ATTACHMENT_PROOF,ownerProof,
  ...(process.env.NODE_ENV==='test'?{testOnly:Object.freeze({scope,context,seal,open,parseEnvelope,verifyRow,readBounded,canRead,authorizedFixtureContent,FORMAT,MAX_FILE_BYTES})}:{})};
