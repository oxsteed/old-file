'use strict';

// At-rest only, independently staged from the guest child and inbound
// message bodies. No environment setting activates either switch; coverage,
// erasure/retention and deployment/rollback proof remain owner decisions.
const STAGE_GUEST_MESSAGE_QUEUE=false;
const READ_GUEST_MESSAGE_QUEUE=false;
const GUEST_MESSAGE_QUEUE_CUTOVER_APPROVED=false;
if(READ_GUEST_MESSAGE_QUEUE&&(!STAGE_GUEST_MESSAGE_QUEUE||!GUEST_MESSAGE_QUEUE_CUTOVER_APPROVED
  ||!require('./guestProfileMessageEncryption').STAGE_GUEST_PROFILE_MESSAGES))
  throw new Error('guest_message_queue_cutover_not_approved');

const ring=require('../utils/encryptionKeyring');
const AppError=require('../utils/appError');
const TABLE='chat_message_queue';
const VERSION=2;
const MAX_BODY_BYTES=64*1024;
const MAX_ENVELOPE_BYTES=Math.ceil(MAX_BODY_BYTES/3)*4+512;
const MAX_ID=9223372036854775807n;
const ID=/^[1-9][0-9]{0,18}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TYPES=new Set(['guest','helper','system']); // migration 098, not child message enum
const LEGACY_INSERT=`INSERT INTO chat_message_queue
       (session_id, sender_type, sender_id, message)
       VALUES ($1, $2, $3, $4)`;
const LEGACY_PENDING=`SELECT * FROM chat_message_queue
     WHERE session_id = $1 AND processed_at IS NULL
     ORDER BY created_at ASC`;

function failure(code='guest_message_queue_encryption_unavailable'){
  return new AppError('Guest transition message unavailable',503,code);
}
function assert(ok,code){if(!ok)throw failure(code);}
function exactId(value,allowZero=false){
  assert(typeof value==='string'||typeof value==='bigint'||(typeof value==='number'&&Number.isSafeInteger(value)));
  const id=String(value);
  if(allowZero&&id==='0')return id;
  assert(ID.test(id)&&BigInt(id)<=MAX_ID);
  return id;
}
function uuid(value){
  assert(typeof value==='string'&&UUID.test(value));return value.toLowerCase();
}
function nullableUuid(value){return value===null?null:uuid(value);}
function body(value){
  assert(typeof value==='string'&&Buffer.byteLength(value,'utf8')<=MAX_BODY_BYTES);
  return value;
}
function keyId(env){
  const status=ring.keyringStatus(env);
  assert(status.configured&&status.mode==='explicit-wrapped'&&status.kekSource==='OXSTEED_KEK'
    &&status.activeKeyIds?.messaging&&!status.activeKeyIds.messaging.includes('bootstrap')
    &&(!env.ENCRYPTION_KEY||String(env.ENCRYPTION_KEY).trim().toLowerCase()!==String(env.OXSTEED_KEK).trim().toLowerCase()));
  return status.activeKeyIds.messaging;
}
function context(row){
  assert(TYPES.has(row?.sender_type));
  return {purpose:'messaging',table:TABLE,column:'message_encrypted',
    rowId:JSON.stringify([exactId(row.id),uuid(row.session_id),row.sender_type,nullableUuid(row.sender_id)])};
}
function canonical(segment,length,allowEmpty=false){
  assert(typeof segment==='string'&&segment.length<=MAX_ENVELOPE_BYTES&&(allowEmpty||segment.length>0));
  const bytes=Buffer.from(segment,'base64url');
  assert(bytes.toString('base64url')===segment&&(length===undefined||bytes.length===length));
  return bytes;
}
function parts(value){
  assert(typeof value==='string'&&value.length<=MAX_ENVELOPE_BYTES);
  const p=value.split('.');
  assert(p.length===5&&p[0]==='v2'&&/^[a-z][a-z0-9-]{1,63}$/.test(p[1]));
  canonical(p[2],12);assert(canonical(p[3],undefined,true).length<=MAX_BODY_BYTES);canonical(p[4],16);
  return p;
}
function seal(row,env=process.env){
  try{
    const active=keyId(env);
    const encrypted=ring.encryptValue(body(row.message),context(row),env);
    assert(parts(encrypted)[1]===active);return encrypted;
  }catch{throw failure();}
}
function decrypt(row,env=process.env){
  try{
    keyId(env);assert(Number(row.message_encryption_version)===VERSION);parts(row.message_encrypted);
    return body(ring.decryptValue(row.message_encrypted,context(row),env));
  }catch{throw failure();}
}
function sameIdentity(row,other){
  return exactId(row.id)===exactId(other.id)&&uuid(row.session_id)===uuid(other.session_id)
    &&row.sender_type===other.sender_type&&nullableUuid(row.sender_id)===nullableUuid(other.sender_id);
}
function verify(row,expected,env,active=false){
  assert(sameIdentity(row,expected)&&row.message===expected.message&&decrypt(row,env)===expected.message);
  if(active)assert(parts(row.message_encrypted)[1]===keyId(env));
}

// Caller already owns the existing serializable parent-locked transaction.
// Preserve the original insert/return shape when OFF, and use the actual
// sequence ID for an atomic all-fields insert when staged. No sender name,
// client key or other metadata was persisted by the original queue writer.
async function enqueue(client,sessionId,message,{stage=STAGE_GUEST_MESSAGE_QUEUE,env=process.env}={}){
  const values=[sessionId,message.sender_type,message.sender_id,message.message];
  if(!stage)return client.query(LEGACY_INSERT,values);
  try{
    keyId(env);
    const exactBody=Buffer.from(body(message.message),'utf8').toString('utf8');
    const session=uuid(sessionId),sender=nullableUuid(message.sender_id??null);
    assert(TYPES.has(message.sender_type));
    const {rows:[allocation]}=await client.query("SELECT nextval(pg_get_serial_sequence('chat_message_queue','id'))::text AS id");
    const candidate={id:exactId(allocation?.id),session_id:session,sender_type:message.sender_type,sender_id:sender,message:exactBody};
    const encrypted=seal(candidate,env);
    const result=await client.query(`INSERT INTO chat_message_queue
       (id,session_id,sender_type,sender_id,message,message_encrypted,message_encryption_version)
       VALUES($1,$2,$3,$4,$5,$6,$7)
       RETURNING id::text AS id,session_id,sender_type,sender_id,message,message_encrypted,message_encryption_version`,
      [candidate.id,session,candidate.sender_type,sender,exactBody,encrypted,VERSION]);
    assert(result.rows.length===1);
    verify(result.rows[0],candidate,env,true);
    return {...result,rows:[]}; // original INSERT returned no rows
  }catch{throw failure();}
}

// Strict read is only the existing staff-authorized, parent-locked drain.
// Project no plaintext or over-limit ciphertext. Authenticate every pending
// row and preserve the legacy row fields consumed by the downstream handler.
async function pendingMessages(client,sessionId,{read=READ_GUEST_MESSAGE_QUEUE,stage=STAGE_GUEST_MESSAGE_QUEUE,env=process.env}={}){
  if(!read)return (await client.query(LEGACY_PENDING,[sessionId])).rows;
  try{
    assert(stage);const scope=uuid(sessionId);
    const {rows}=await client.query(`SELECT id::text AS id,session_id,sender_type,sender_id,created_at,processed_at,
      CASE WHEN octet_length(message_encrypted)<=${MAX_ENVELOPE_BYTES} THEN message_encrypted END AS message_encrypted,
      message_encryption_version
      FROM chat_message_queue WHERE session_id=$1 AND processed_at IS NULL ORDER BY created_at ASC`,[scope]);
    return rows.map(row=>{
      assert(uuid(row.session_id)===scope&&row.processed_at===null);
      return {id:exactId(row.id),session_id:row.session_id,sender_type:row.sender_type,sender_id:row.sender_id,
        message:decrypt(row,env),created_at:row.created_at,processed_at:row.processed_at};
    });
  }catch{throw failure();}
}

async function loadBoundedRow(client,id,session){
  const {rows:[row]}=await client.query(`SELECT id::text AS id,session_id,sender_type,sender_id,
    CASE WHEN octet_length(message)<=${MAX_BODY_BYTES} THEN message END AS message,
    octet_length(message)>${MAX_BODY_BYTES} AS oversized,
    CASE WHEN octet_length(message_encrypted)<=${MAX_ENVELOPE_BYTES} THEN message_encrypted END AS message_encrypted,
    COALESCE(octet_length(message_encrypted)>${MAX_ENVELOPE_BYTES},false) AS oversized_cipher,
    message_encryption_version,processed_at
    FROM chat_message_queue WHERE id=$1 AND session_id=$2`,[id,session]);
  assert(row);return row;
}
async function writeExisting(client,row,env){
  const encrypted=seal(row,env);
  const {rows}=await client.query(`UPDATE chat_message_queue
    SET message_encrypted=$6,message_encryption_version=2
    WHERE id=$1 AND session_id=$2 AND sender_type=$3 AND sender_id IS NOT DISTINCT FROM $4::uuid
      AND message=$5 AND message_encrypted IS NOT DISTINCT FROM $7::text
      AND message_encryption_version IS NOT DISTINCT FROM $8::smallint
    RETURNING id::text AS id,session_id,sender_type,sender_id,message,message_encrypted,message_encryption_version,processed_at`,
    [row.id,row.session_id,row.sender_type,row.sender_id,row.message,encrypted,row.message_encrypted,row.message_encryption_version]);
  // A concurrent stale writer or a conflicting trigger may never be treated
  // as a complete proof. The caller rolls the transaction back.
  assert(rows.length===1);verify(rows[0],row,env,true);
  assert(rows[0].processed_at==null?row.processed_at==null:
    row.processed_at!=null&&String(rows[0].processed_at)===String(row.processed_at));
}

async function ownerRun({db,transaction,afterId='0',limit=50,mode='backfill',env=process.env}){
  const cursor=exactId(afterId,true);
  assert(Number.isSafeInteger(limit)&&limit>=1&&limit<=100&&['backfill','verify','rotate'].includes(mode));
  const activeKeyId=keyId(env);
  // All canonical sequence IDs are positive. Report malformed historical
  // nonpositive IDs rather than silently losing them to cursor pagination.
  const {rows:[idCensus]}=await db.query("SELECT count(*)::text AS blocked FROM chat_message_queue WHERE id<=0");
  assert(typeof idCensus?.blocked==='string'&&/^\d+$/.test(idCensus.blocked));
  const filter=mode==='backfill'?' AND message_encryption_version IS NULL':'';
  const {rows}=await db.query(`SELECT id::text AS id,session_id FROM chat_message_queue
      WHERE id>$1${filter} ORDER BY id LIMIT $2`,[cursor,limit]);
  const report={scanned:rows.length,staged:0,verified:0,rotated:0,missing:0,failed:0,skipped:0,activeKeyMismatch:0,
    oversizeBlocked:0,erasedBlocked:0,nonpositiveIdBlocked:idCensus.blocked,nextAfterId:cursor,activeKeyId};
  for(const candidate of rows){
    const id=exactId(candidate.id),session=uuid(candidate.session_id);
    report.nextAfterId=id;
    try{
      const outcome=await transaction(db,async client=>{
        try{
          // Existing guest send/claim operations lock the parent first.
          // Preserve that lock order; never read a body's raw data before
          // checking current parent+row scope and known linked identities.
          const {rows:[parent]}=await client.query(
            'SELECT id,guest_id,claimed_user_id FROM guest_profile_chat_inbound WHERE id=$1 FOR SHARE',[session]);
          if(!parent)return 'skipped';assert(uuid(parent.id)===session);
          const {rows:[identity]}=await client.query(`SELECT id::text AS id,session_id,sender_type,sender_id
              FROM chat_message_queue WHERE id=$1 AND session_id=$2 ${mode==='verify'?'FOR SHARE':'FOR UPDATE'}`,[id,session]);
          if(!identity)return 'skipped';
          assert(exactId(identity.id)===id&&uuid(identity.session_id)===session&&TYPES.has(identity.sender_type));
          const sender=nullableUuid(identity.sender_id);
          const owners=[...new Set([parent.guest_id,parent.claimed_user_id,sender].filter(value=>value!==null).map(uuid))];
          if(owners.length){
            const {rows:known}=await client.query('SELECT id,pseudonymized_at FROM users WHERE id=ANY($1::uuid[]) FOR SHARE',[owners]);
            if(known.length!==owners.length||known.some(owner=>owner.pseudonymized_at!=null))return 'erasedBlocked';
            assert(known.every(owner=>owners.includes(uuid(owner.id))));
          }
          const row=await loadBoundedRow(client,id,session);
          assert(sameIdentity(row,identity));
          if(row.oversized||row.oversized_cipher)return 'oversizeBlocked';
          body(row.message);
          if(mode==='backfill'){
            if(row.message_encryption_version!=null)return 'skipped';
            assert(row.message_encrypted===null);
            await writeExisting(client,row,env);return 'staged';
          }
          if(row.message_encryption_version===null&&row.message_encrypted===null)return 'missing';
          assert(decrypt(row,env)===row.message);
          const current=parts(row.message_encrypted)[1]===activeKeyId;
          if(mode==='verify')return current?'verified':'activeKeyMismatch';
          if(current)return 'skipped';
          await writeExisting(client,row,env);return 'rotated';
        }catch{throw failure();}
      },'guest_message_queue_'+mode);
      report[outcome]++;
    }catch{report.failed++;}
  }
  return report;
}

async function ownerBatch(options){
  assert(STAGE_GUEST_MESSAGE_QUEUE,'guest_message_queue_encryption_stage_disabled');
  return ownerRun(options);
}
module.exports={STAGE_GUEST_MESSAGE_QUEUE,READ_GUEST_MESSAGE_QUEUE,GUEST_MESSAGE_QUEUE_CUTOVER_APPROVED,
  VERSION,MAX_BODY_BYTES,seal,decrypt,enqueue,pendingMessages,ownerRun,ownerBatch};
