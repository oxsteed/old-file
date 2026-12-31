'use strict';

// Unmounted source-only prerequisite. Never process legacy attachment URLs
// as object authority. A future authorized fresh upload writer must supply
// the exact key, validated bytes and independently verified fresh mint.
const STAGE_SUPPORT_CONVERSATION_ATTACHMENTS = false;
const READ_SUPPORT_CONVERSATION_ATTACHMENTS = false;
const SUPPORT_CONVERSATION_ATTACHMENT_CUTOVER_APPROVED = false;
if (READ_SUPPORT_CONVERSATION_ATTACHMENTS && (!STAGE_SUPPORT_CONVERSATION_ATTACHMENTS || !SUPPORT_CONVERSATION_ATTACHMENT_CUTOVER_APPROVED)) {
  throw Error('support_conversation_attachment_cutover_not_approved');
}
const crypto = require('node:crypto');
const ring = require('../utils/encryptionKeyring');
const {readBounded,putBounded} = require('./restaurantSupportAttachmentEncryption');
const PREFIX = 'private/encrypted-support-conversation-attachments/';
const SOURCE = /^support-conversations\/[a-f0-9]{32}(?:\.[a-z0-9]{1,12})?$/;
const SHADOW = /^private\/encrypted-support-conversation-attachments\/[a-f0-9]{64}\.enc$/;
const FORMAT = 'support-conversation-attachment-v2';
const VERSION = 2;
const MAX_BYTES = 10 * 1024 * 1024;
const MAX_ENVELOPE = Math.ceil(Math.ceil(MAX_BYTES / 3) * 4 / 3) * 4 + 4096;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EPOCH = /^-?\d{1,16}\.\d{6}$/;
const DIGEST = /^[a-f0-9]{64}$/;
const MIME = /^[a-z0-9][a-z0-9!#$&^_.+\-]*\/[a-z0-9][a-z0-9!#$&^_.+\-]*$/;
const REASON = 'support-conversation-attachment-shadow-staged';
function fail(code = 'support_conversation_attachment_unavailable') { return Object.assign(new Error('Support attachment unavailable'),{code,status:503}); }
function assert(ok,code){if(!ok)throw fail(code);}
function id(value,nullable=false){assert((nullable&&value===null)||(typeof value==='string'&&UUID.test(value)));return value===null?null:value.toLowerCase();}
function digest(value){return crypto.createHash('sha256').update(value).digest('hex');}
function metaText(value,max){assert(value===null||(typeof value==='string'&&Buffer.byteLength(value,'utf8')<=max));return value;}
function nullableBool(value){assert(value===null||typeof value==='boolean');return value;}
function activeKey(env){
  const s=ring.keyringStatus(env);
  assert(s.configured&&s.mode==='explicit-wrapped'&&s.kekSource==='OXSTEED_KEK'&&s.activeKeyIds?.uploads
    &&!s.activeKeyIds.uploads.includes('bootstrap')
    &&(!env.ENCRYPTION_KEY||String(env.ENCRYPTION_KEY).trim().toLowerCase()!==String(env.OXSTEED_KEK).trim().toLowerCase()));
  return s.activeKeyIds.uploads;
}
function canonical(value,length,empty=false){
  assert(typeof value==='string'&&value.length<=MAX_ENVELOPE&&(empty||value.length));
  const b=Buffer.from(value,'base64url');
  assert(b.toString('base64url')===value&&(length===undefined||b.length===length));return b;
}
function context(row,meta){
  assert(row?.retained===true&&row.redacted_at===null);
  assert(typeof row.attachment_url==='string'&&row.attachment_url.length>0&&Buffer.byteLength(row.attachment_url,'utf8')<=16384);
  assert(typeof meta.source_key==='string'&&SOURCE.test(meta.source_key)
    &&typeof meta.shadow_key==='string'&&SHADOW.test(meta.shadow_key)
    &&DIGEST.test(meta.source_sha256)&&DIGEST.test(meta.source_url_sha256)
    &&digest(row.attachment_url)===meta.source_url_sha256
    &&Number.isSafeInteger(meta.size_bytes)&&meta.size_bytes>0&&meta.size_bytes<=MAX_BYTES
    &&typeof meta.mime==='string'&&meta.mime.length<=120&&MIME.test(meta.mime)
    &&meta.encryption_version===VERSION&&meta.format===FORMAT);
  assert(typeof row.created_epoch==='string'&&EPOCH.test(row.created_epoch)&&typeof row.expiry_epoch==='string'&&EPOCH.test(row.expiry_epoch));
  const name=metaText(row.attachment_name,1020);
  return {purpose:'uploads',table:'support_conversation_attachment_envelopes',column:'encrypted_object_v2',
    rowId:JSON.stringify([id(row.id),id(row.conversation_id),id(row.sender_id,true),
      metaText(row.message_type,80),metaText(row.channel,80),nullableBool(row.is_agent),nullableBool(row.is_ai),
      row.created_epoch,row.expiry_epoch,name===null?null:digest(name),
      meta.source_key,meta.shadow_key,meta.source_url_sha256,meta.source_sha256,meta.size_bytes,meta.mime])};
}
function verifyBytes(bytes,meta){
  assert(Buffer.isBuffer(bytes)&&bytes.length===meta.size_bytes&&digest(bytes)===meta.source_sha256);
}
function parts(value,size){
  assert(typeof value==='string'&&value.length<=MAX_ENVELOPE);
  const p=value.split('.');
  assert(p.length===5&&p[0]==='v2'&&/^[a-z][a-z0-9-]{1,63}$/.test(p[1]));
  canonical(p[2],12);canonical(p[3],Math.ceil(size/3)*4);canonical(p[4],16);return p;
}
function seal(bytes,row,meta,env=process.env){
  const active=activeKey(env);verifyBytes(bytes,meta);
  const value=ring.encryptValue(bytes.toString('base64'),context(row,meta),env);
  assert(parts(value,meta.size_bytes)[1]===active);
  return Buffer.from(value,'ascii');
}
function open(bytes,row,meta,env=process.env){
  activeKey(env);
  assert(Buffer.isBuffer(bytes)&&bytes.length>0&&bytes.length<=MAX_ENVELOPE);
  const text=bytes.toString('ascii');assert(Buffer.from(text,'ascii').equals(bytes));parts(text,meta.size_bytes);
  try{
    const plain=ring.decryptValue(text,context(row,meta),env);
    const decoded=Buffer.from(plain,'base64');assert(decoded.toString('base64')===plain);verifyBytes(decoded,meta);return decoded;
  }catch{throw fail();}
}
const META = `m.id,m.conversation_id,m.sender_id,m.message_type,m.channel,m.is_agent,m.is_ai,m.attachment_url,m.attachment_name,m.redacted_at,
  EXTRACT(EPOCH FROM m.created_at)::numeric(24,6)::text AS created_epoch,
  EXTRACT(EPOCH FROM m.expires_at)::numeric(24,6)::text AS expiry_epoch,
  (m.redacted_at IS NULL AND m.expires_at>clock_timestamp()) AS retained`;
const SCOPE = 'm.id=$1 AND m.conversation_id=$2 AND m.redacted_at IS NULL AND m.expires_at>clock_timestamp() AND m.attachment_url IS NOT NULL AND m.attachment_url<>\'\'';
const SHADOW_COLUMNS='source_key,shadow_key,source_url_sha256,source_sha256,size_bytes,mime,encryption_version,format';
function scopeValues(scope){return[id(scope?.messageId),id(scope?.conversationId)];}
let inFlight=0;
async function bounded(fn){assert(inFlight<2,'support_conversation_attachment_busy');inFlight++;try{return await fn();}finally{inFlight--;}}
async function reserve(db,key){
  assert(SHADOW.test(key));
  const {rows}=await db.query(`INSERT INTO storage_deletion_queue(storage_key,reason,not_before)
    VALUES($1,$2,clock_timestamp()+INTERVAL '24 hours') ON CONFLICT(storage_key) DO NOTHING RETURNING id`,[key,REASON]);
  assert(rows.length===1);
}
async function lockReservation(client,key){
  const {rows}=await client.query(`SELECT id FROM storage_deletion_queue
    WHERE storage_key=$1 AND reason=$2 AND deleted_at IS NULL AND not_before>clock_timestamp() FOR UPDATE`,[key,REASON]);
  assert(rows.length===1);
}
async function refresh(db,key){
  try{await db.query(`UPDATE storage_deletion_queue SET not_before=clock_timestamp()+INTERVAL '24 hours'
     WHERE storage_key=$1 AND reason=$2 AND deleted_at IS NULL`,[key,REASON]);}catch{/* durable reservation remains */}
}
// The current application does NOT implement this fresh-mint verifier or
// a durable raw-key receipt. It is an explicit future trusted-writer
// dependency; all executions here are synthetic. No URL parsing/fetching.
async function stageFreshAttachment(db,scope,binding,{
  stage=STAGE_SUPPORT_CONVERSATION_ATTACHMENTS,storage,verifyFreshMint,transaction,env=process.env,
}= {}){
  assert(stage===true,'support_conversation_attachment_stage_disabled');
  const values=scopeValues(scope);
  assert(storage&&typeof verifyFreshMint==='function'&&typeof transaction==='function','support_conversation_attachment_authority_unavailable');
  assert(binding&&id(binding.messageId)===values[0]&&id(binding.conversationId)===values[1]
    &&typeof binding.sourceKey==='string'&&SOURCE.test(binding.sourceKey)&&Buffer.isBuffer(binding.bytes)&&binding.bytes.length>0&&binding.bytes.length<=MAX_BYTES
    &&typeof binding.mintedUrl==='string'&&typeof binding.mime==='string'&&MIME.test(binding.mime));
  activeKey(env);
  return bounded(async()=>{
    const key=PREFIX+crypto.randomBytes(32).toString('hex')+'.enc';
    let reserved=false;
    try{
      await reserve(db,key);reserved=true;
      return await transaction(db,async client=>{
        await client.query("SET LOCAL lock_timeout='5s'");
        await client.query("SET LOCAL idle_in_transaction_session_timeout='5min'");
        await lockReservation(client,key);
        const {rows}=await client.query(`SELECT ${META} FROM support_conversation_messages m WHERE ${SCOPE} FOR UPDATE OF m`,values);
        assert(rows.length===1&&rows[0].attachment_url===binding.mintedUrl);
        const row=rows[0];
        // Independent fresh mint + canonical upload authority must be
        // supplied by a trusted caller. A matching URL alone never passes.
        assert(await verifyFreshMint({key:binding.sourceKey,url:binding.mintedUrl,messageId:values[0],conversationId:values[1]})===true,
          'support_conversation_attachment_authority_unavailable');
        assert(!(await client.query('SELECT 1 FROM support_conversation_attachment_envelopes WHERE message_id=$1',[row.id])).rows.length,
          'support_conversation_attachment_already_staged');
        const meta={source_key:binding.sourceKey,shadow_key:key,source_url_sha256:digest(binding.mintedUrl),
          source_sha256:digest(binding.bytes),size_bytes:binding.bytes.length,mime:binding.mime,encryption_version:VERSION,format:FORMAT};
        context(row,meta);
        // The only object read inputs are exact approved private keys, not
        // attachment URLs. Verify original bytes after the actual object put.
        const source=await readBounded(storage,meta.source_key,MAX_BYTES);verifyBytes(source,meta);assert(source.equals(binding.bytes));
        const cipher=seal(source,row,meta,env);
        await putBounded(storage,key,cipher,'application/octet-stream');
        const persisted=await readBounded(storage,key,MAX_ENVELOPE);
        assert(open(persisted,row,meta,env).equals(source));
        assert(parts(persisted.toString('ascii'),meta.size_bytes)[1]===activeKey(env));
        const {rows:inserted}=await client.query(`INSERT INTO support_conversation_attachment_envelopes
          (message_id,${SHADOW_COLUMNS}) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)
          RETURNING ${SHADOW_COLUMNS}`,[row.id,meta.source_key,meta.shadow_key,meta.source_url_sha256,meta.source_sha256,meta.size_bytes,meta.mime,meta.encryption_version,meta.format]);
        assert(inserted.length===1);
        const returned={...inserted[0],size_bytes:Number(inserted[0].size_bytes)};
        assert(Object.keys(meta).every(k=>returned[k]===meta[k]));
        return {staged:true,verified:true};
      },'staged_support_conversation_attachment');
    }catch(e){if(reserved)await refresh(db,key);throw e;}
  });
}
async function readAfterAuthorization(client,scope,{strict=READ_SUPPORT_CONVERSATION_ATTACHMENTS,storage,env=process.env}={}){
  assert(strict===true,'support_conversation_attachment_read_disabled');assert(storage);
  return bounded(async()=>{
    const {rows}=await client.query(`SELECT ${META},e.${SHADOW_COLUMNS.split(',').join(',e.')}
      FROM support_conversation_messages m JOIN support_conversation_attachment_envelopes e ON e.message_id=m.id
      WHERE ${SCOPE}`,scopeValues(scope));
    assert(rows.length===1);
    const row=rows[0];const meta={...row,size_bytes:Number(row.size_bytes)};
    context(row,meta);activeKey(env); // fail closed before touching storage
    const cipher=await readBounded(storage,meta.shadow_key,MAX_ENVELOPE);
    return {bytes:open(cipher,row,meta,env),mime:meta.mime,size:meta.size_bytes};
  });
}
module.exports={STAGE_SUPPORT_CONVERSATION_ATTACHMENTS,READ_SUPPORT_CONVERSATION_ATTACHMENTS,
  SUPPORT_CONVERSATION_ATTACHMENT_CUTOVER_APPROVED,PREFIX,FORMAT,VERSION,REASON,seal,open,stageFreshAttachment,readAfterAuthorization};
